import sqlite3WasmUrl from "@sqlite.org/sqlite-wasm/sqlite3.wasm?url";
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
  validateRpcEnvelope,
  type CommandPayload,
  type CommandType,
  type UserRecord,
} from "@libreconta/contracts";
import {
  applyCoreIndexes,
  buildCreateTableSql,
  quoteIdent,
  runCompanyMigrations,
  userFields,
} from "@libreconta/db/browser";
import { parseDbfBuffer } from "@libreconta/dbf-import/parser";
import { LibreContaApplication, type LibreContaRuntimeHooks } from "@libreconta/app-server/application";
import { BrowserWorkspaceManager, type NativeDiskBackend } from "./browser-workspace.ts";
import type { SqliteWasmDriver } from "./sqlite-wasm-driver.ts";

interface TauriInternals {
  invoke?: <T>(
    cmd: string,
    args?: Record<string, unknown> | Uint8Array | ArrayBuffer,
    options?: { headers?: Record<string, string> }
  ) => Promise<T>;
}

function getTauriInvoke(): NonNullable<TauriInternals["invoke"]> {
  const internals = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (typeof internals?.invoke !== "function") {
    throw new Error("Tauri IPC invoke is unavailable");
  }
  return internals.invoke.bind(internals);
}

function toUint8Array(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (Array.isArray(raw)) return new Uint8Array(raw);
  return new Uint8Array(0);
}

function createTauriDiskBackend(): NativeDiskBackend {
  const invoke = getTauriInvoke();
  return {
    listDbs: () => invoke<string[]>("storage_list_dbs"),
    readDb: async (key: string) => {
      const raw = await invoke<ArrayBuffer | Uint8Array>("storage_read_db", { key });
      return toUint8Array(raw);
    },
    writeDb: async (key: string, bytes: Uint8Array) => {
      await invoke<void>("storage_write_db", bytes, {
        headers: { "x-db-key": key },
      });
    },
    deleteDb: (key: string) => invoke<boolean>("storage_delete_db", { key }),
    writeBackup: async (filename: string, bytes: Uint8Array) => {
      return await invoke<string>("storage_backup_db", bytes, {
        headers: { "x-backup-filename": filename },
      });
    },
  };
}

let externalFetchInstalled = false;

function installTauriExternalFetch(): void {
  if (externalFetchInstalled) return;
  externalFetchInstalled = true;
  const origFetch = globalThis.fetch.bind(globalThis);
  const invoke = getTauriInvoke();

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let parsed: URL;
    try {
      parsed = new URL(urlStr, window.location.href);
    } catch {
      return origFetch(input, init);
    }

    const isHttp = parsed.protocol === "https:" || parsed.protocol === "http:";
    const isSameOrigin = parsed.origin === window.location.origin;
    const isLocalHost =
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname.endsWith(".localhost");

    if (!isHttp || isSameOrigin || isLocalHost) {
      return origFetch(input, init);
    }

    const headersObj: Record<string, string> = {};
    const mergedHeaders = new Headers(input instanceof Request ? input.headers : undefined);
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => mergedHeaders.set(k, v));
    }
    mergedHeaders.forEach((v, k) => {
      headersObj[k] = v;
    });

    const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
    let bodyStr: string | undefined;
    if (init?.body !== undefined && init.body !== null) {
      bodyStr = typeof init.body === "string" ? init.body : String(init.body);
    } else if (input instanceof Request && method !== "GET" && method !== "HEAD") {
      bodyStr = await input.clone().text();
    }

    const res = await invoke<{ status: number; headers: Record<string, string>; body: string }>(
      "native_fetch",
      {
        req: {
          url: parsed.toString(),
          method,
          headers: headersObj,
          body: bodyStr,
        },
      }
    );

    return new Response(res.body, {
      status: res.status,
      headers: res.headers,
    });
  };
}

function createTauriRuntimeHooks(ws: BrowserWorkspaceManager): LibreContaRuntimeHooks {
  const invoke = getTauriInvoke();
  return {
    async sendSmtp(cfg, msg) {
      return await invoke<{ ok: boolean; response: string }>("send_smtp", {
        cfg: {
          host: cfg.host,
          port: Number(cfg.port) || 587,
          secure: Boolean(cfg.secure),
          username: cfg.username,
          password: cfg.password,
          from_email: cfg.from_email,
          from_name: cfg.from_name,
        },
        msg,
      });
    },
    async runDbfMigration(companyCod, { source_path, dry_run }) {
      const info = await invoke<{
        exists: boolean;
        abs_path: string;
        files: Array<{ table_name: string; dbf_name: string; fpt_name: string | null }>;
      }>("dbf_inspect_dir", { sourcePath: source_path });

      if (!info.exists) {
        return {
          tables_imported: 0,
          rows_imported: 0,
          status: "EROARE_CALE",
          details: `Directorul '${info.abs_path}' nu există.`,
        };
      }

      if (dry_run) {
        return {
          tables_imported: info.files.length,
          rows_imported: 0,
          status: "VALIDAT_DRY_RUN",
          details: `Găsite ${info.files.length} fișiere .dbf valide în ${info.abs_path}.`,
        };
      }

      try {
        await ws.ensureCompanyLoaded(companyCod);
        const drv = ws.openCompanyDriver(companyCod) as SqliteWasmDriver;
        let totalRows = 0;

        for (const entry of info.files) {
          const rawDbf = await invoke<ArrayBuffer | Uint8Array>("dbf_read_file", {
            dirPath: info.abs_path,
            fileName: entry.dbf_name,
          });
          const rawFpt = entry.fpt_name
            ? await invoke<ArrayBuffer | Uint8Array>("dbf_read_file", {
                dirPath: info.abs_path,
                fileName: entry.fpt_name,
              })
            : null;

          const parsed = parseDbfBuffer(
            toUint8Array(rawDbf),
            rawFpt ? toUint8Array(rawFpt) : null
          );
          const cols = userFields(parsed.fields);
          const tableName = entry.table_name.toLowerCase();

          const importTable = drv.transaction(() => {
            drv.exec(`DROP TABLE IF EXISTS ${quoteIdent(tableName)};`);
            drv.exec(buildCreateTableSql(tableName, cols));

            if (parsed.rows.length > 0) {
              const colNames = [`"_recno"`];
              const seen = new Set<string>(["_recno"]);
              for (const c of cols) {
                let cname = c.name.toLowerCase();
                if (seen.has(cname)) cname = `${cname}_dup`;
                seen.add(cname);
                colNames.push(quoteIdent(cname));
              }
              const placeholders = colNames.map(() => "?").join(", ");
              const stmt = drv.prepare(
                `INSERT INTO ${quoteIdent(tableName)} (${colNames.join(", ")}) VALUES (${placeholders})`
              );
              for (const row of parsed.rows) {
                stmt.run(...row);
              }
            }
          });
          importTable();
          totalRows += parsed.rows.length;
        }

        applyCoreIndexes(drv);
        runCompanyMigrations(drv, true);
        drv.markDirty();
        await ws.persistIfNeeded();

        return {
          tables_imported: info.files.length,
          rows_imported: totalRows,
          status: "IMPORTAT_OK",
          details: `Importate ${info.files.length} tabele (${totalRows} rânduri) din ${info.abs_path}.`,
        };
      } catch (e) {
        return {
          tables_imported: info.files.length,
          rows_imported: 0,
          status: "EROARE_IMPORT",
          details: e instanceof Error ? e.message : String(e),
        };
      }
    },
  };
}

let bootPromise: Promise<{ ws: BrowserWorkspaceManager; app: LibreContaApplication }> | null = null;
let opQueue: Promise<unknown> = Promise.resolve();

function ensureBooted(): Promise<{ ws: BrowserWorkspaceManager; app: LibreContaApplication }> {
  if (!bootPromise) {
    bootPromise = (async () => {
      installTauriExternalFetch();
      const wasmResp = await fetch(sqlite3WasmUrl);
      if (!wasmResp.ok) {
        throw new Error(`Nu s-a putut încărca sqlite3.wasm (${wasmResp.status})`);
      }
      const wasmBinary = await wasmResp.arrayBuffer();
      const ws = await BrowserWorkspaceManager.create({
        diskBackend: createTauriDiskBackend(),
        wasmBinary,
      });
      const app = new LibreContaApplication(ws, createTauriRuntimeHooks(ws));
      app.auth.ensureDefaultAdmin("");
      await ws.persistIfNeeded();
      return { ws, app };
    })().catch((err) => {
      bootPromise = null;
      throw err;
    });
  }
  return bootPromise;
}

function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const next = opQueue.then(fn, fn);
  opQueue = next.then(
    () => undefined,
    () => undefined
  );
  return next;
}

function mapErrorStatus(err: unknown): number {
  if (err instanceof AuthorizationError) return 403;
  if (err instanceof ConflictError) return 409;
  if (err instanceof ValidationError) return 400;
  return 400;
}

export async function tauriCheckHealth(): Promise<{
  ok: boolean;
  companies: number;
  persistent: boolean;
  storage: "tauri-fs";
}> {
  return enqueue(async () => {
    const { ws } = await ensureBooted();
    return {
      ok: true,
      companies: ws.listCompanies().length,
      persistent: ws.persistent,
      storage: "tauri-fs" as const,
    };
  });
}

export async function tauriLogin(
  username: string,
  password: string
): Promise<{ token: string; user: UserRecord }> {
  return enqueue(async () => {
    const { ws, app } = await ensureBooted();
    const user = app.auth.authenticate(username, password);
    if (!user) {
      throw Object.assign(new Error("Invalid credentials"), { status: 401 });
    }
    const session = app.auth.createSession(user.cod);
    await ws.persistIfNeeded();
    return { token: session.token, user };
  });
}

export async function tauriLogout(token: string): Promise<void> {
  return enqueue(async () => {
    const { ws, app } = await ensureBooted();
    if (token) app.auth.revokeSession(token);
    await ws.persistIfNeeded();
  });
}

export async function tauriRpcCall<T = unknown, C extends CommandType = CommandType>(
  token: string,
  companyCod: string,
  type: C,
  payload?: CommandPayload<C>
): Promise<T> {
  return enqueue(async () => {
    const { ws, app } = await ensureBooted();
    const actor = app.auth.resolveSession(token);
    if (!actor) {
      throw Object.assign(new Error("Unauthorized"), { status: 401 });
    }
    try {
      const command = payload === undefined ? { type } : { type, payload };
      const validated = validateRpcEnvelope({ companyCod, command });
      if (validated.companyCod) {
        await ws.ensureCompanyLoaded(validated.companyCod);
      }
      const data = await app.dispatch(actor, validated.companyCod, validated.command);
      const nativeBackupPath = await ws.flushDiskBackup();
      if (nativeBackupPath && data && typeof data === "object" && "path" in data) {
        (data as { path: string }).path = nativeBackupPath;
      }
      await ws.persistIfNeeded();
      return data as T;
    } catch (err) {
      const status = mapErrorStatus(err);
      const msg = err instanceof Error ? err.message : String(err);
      throw Object.assign(new Error(msg), { status });
    }
  });
}
