/// <reference lib="webworker" />
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
  validateRpcEnvelope,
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
import {
  BrowserWorkspaceManager,
  type BrowserBackupArtifact,
  type BrowserStorageMode,
  type NativeDiskBackend,
} from "./browser-workspace.ts";
import type { SqliteWasmDriver } from "./sqlite-wasm-driver.ts";

export interface WorkerRequest {
  id: number;
  kind: "configure" | "health" | "login" | "logout" | "rpc";
  isTauri?: boolean;
  username?: string;
  password?: string;
  token?: string;
  companyCod?: string;
  command?: unknown;
}

export interface WorkerResponse {
  id: number;
  ok: boolean;
  status: number;
  data?: unknown;
  error?: string;
  backupDownload?: BrowserBackupArtifact;
}

export type HostCallOp =
  | { type: "storage_list_dbs" }
  | { type: "storage_read_db"; key: string }
  | { type: "storage_write_db"; key: string; bytes: Uint8Array }
  | { type: "storage_delete_db"; key: string }
  | { type: "storage_backup_db"; filename: string; bytes: Uint8Array }
  | {
      type: "native_fetch";
      req: { url: string; method?: string; headers?: Record<string, string>; body?: string };
    }
  | { type: "dbf_inspect_dir"; sourcePath: string }
  | { type: "dbf_read_file"; dirPath: string; fileName: string }
  | {
      type: "send_smtp";
      cfg: {
        host: string;
        port: number;
        secure?: boolean;
        username?: string;
        password?: string;
        from_email: string;
        from_name?: string;
      };
      msg: { to_email: string; subject: string; body: string; html_body?: string };
    };

export interface WorkerHostCall {
  __hostCallId: number;
  op: HostCallOp;
}

export interface WorkerHostResult {
  __hostResultId: number;
  ok: boolean;
  data?: unknown;
  error?: string;
}

let isTauriMode = false;
let nextHostCallId = 1;
const pendingHostCalls = new Map<
  number,
  { resolve: (data: any) => void; reject: (err: Error) => void }
>();

function callHost<T = unknown>(op: HostCallOp, transfer: Transferable[] = []): Promise<T> {
  const id = nextHostCallId++;
  return new Promise<T>((resolve, reject) => {
    pendingHostCalls.set(id, { resolve, reject });
    const msg: WorkerHostCall = { __hostCallId: id, op };
    self.postMessage(msg, transfer);
  });
}

function toUint8Array(raw: unknown): Uint8Array {
  if (raw instanceof Uint8Array) return raw;
  if (raw instanceof ArrayBuffer) return new Uint8Array(raw);
  if (Array.isArray(raw)) return new Uint8Array(raw);
  return new Uint8Array(0);
}

function createTauriDiskBackend(): NativeDiskBackend {
  return {
    listDbs: () => callHost<string[]>({ type: "storage_list_dbs" }),
    readDb: async (key: string) => {
      const raw = await callHost<ArrayBuffer | Uint8Array>({ type: "storage_read_db", key });
      return toUint8Array(raw);
    },
    writeDb: async (key: string, bytes: Uint8Array) => {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      await callHost<void>({ type: "storage_write_db", key, bytes: copy }, [copy.buffer]);
    },
    deleteDb: (key: string) => callHost<boolean>({ type: "storage_delete_db", key }),
    writeBackup: async (filename: string, bytes: Uint8Array) => {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      return await callHost<string>({ type: "storage_backup_db", filename, bytes: copy }, [copy.buffer]);
    },
  };
}

let fetchInterceptorInstalled = false;

function installTauriExternalFetchInterceptor(): void {
  if (fetchInterceptorInstalled) return;
  fetchInterceptorInstalled = true;
  const origFetch = globalThis.fetch.bind(globalThis);

  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const urlStr =
      typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    let parsed: URL | null = null;
    try {
      parsed = new URL(urlStr, self.location.href);
    } catch {
      return origFetch(input, init);
    }

    const isHttp = parsed.protocol === "https:" || parsed.protocol === "http:";
    const isSameOrigin = parsed.origin === self.location.origin;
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

    const res = await callHost<{ status: number; headers: Record<string, string>; body: string }>({
      type: "native_fetch",
      req: {
        url: parsed.toString(),
        method,
        headers: headersObj,
        body: bodyStr,
      },
    });

    return new Response(res.body, {
      status: res.status,
      headers: res.headers,
    });
  };
}

function createTauriRuntimeHooks(ws: BrowserWorkspaceManager): LibreContaRuntimeHooks {
  return {
    async sendSmtp(cfg, msg) {
      return await callHost<{ ok: boolean; response: string }>({
        type: "send_smtp",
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
      const info = await callHost<{
        exists: boolean;
        abs_path: string;
        files: Array<{ table_name: string; dbf_name: string; fpt_name: string | null }>;
      }>({
        type: "dbf_inspect_dir",
        sourcePath: source_path,
      });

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
          const rawDbf = await callHost<ArrayBuffer | Uint8Array>({
            type: "dbf_read_file",
            dirPath: info.abs_path,
            fileName: entry.dbf_name,
          });
          const rawFpt = entry.fpt_name
            ? await callHost<ArrayBuffer | Uint8Array>({
                type: "dbf_read_file",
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

function ensureBooted(): Promise<{ ws: BrowserWorkspaceManager; app: LibreContaApplication }> {
  if (!bootPromise) {
    bootPromise = (async () => {
      if (isTauriMode) {
        installTauriExternalFetchInterceptor();
      }
      const ws = await BrowserWorkspaceManager.create({
        diskBackend: isTauriMode ? createTauriDiskBackend() : undefined,
      });
      const hooks = isTauriMode ? createTauriRuntimeHooks(ws) : undefined;
      const app = new LibreContaApplication(ws, hooks);
      app.auth.ensureDefaultAdmin("");
      await ws.persistIfNeeded();
      return { ws, app };
    })();
  }
  return bootPromise;
}

async function handleClientRequest(req: WorkerRequest): Promise<void> {
  if (req.kind === "configure") {
    isTauriMode = Boolean(req.isTauri);
    return;
  }

  try {
    const { ws, app } = await ensureBooted();

    if (req.kind === "health") {
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        status: 200,
        data: {
          ok: true,
          companies: ws.listCompanies().length,
          persistent: ws.persistent,
          storage: ws.storageMode satisfies BrowserStorageMode,
        },
      };
      self.postMessage(reply);
      return;
    }

    if (req.kind === "login") {
      const user = app.auth.authenticate(req.username ?? "", req.password ?? "");
      if (!user) {
        self.postMessage({
          id: req.id,
          ok: false,
          status: 401,
          error: "Invalid credentials",
        } satisfies WorkerResponse);
        return;
      }
      const session = app.auth.createSession(user.cod);
      await ws.persistIfNeeded();
      self.postMessage({
        id: req.id,
        ok: true,
        status: 200,
        data: { token: session.token, expires_at: session.expires_at, user },
      } satisfies WorkerResponse);
      return;
    }

    if (req.kind === "logout") {
      if (req.token) app.auth.revokeSession(req.token);
      await ws.persistIfNeeded();
      self.postMessage({
        id: req.id,
        ok: true,
        status: 200,
        data: { ok: true },
      } satisfies WorkerResponse);
      return;
    }

    if (req.kind === "rpc") {
      const actor = app.auth.resolveSession(req.token ?? "");
      if (!actor) {
        self.postMessage({
          id: req.id,
          ok: false,
          status: 401,
          error: "Unauthorized",
        } satisfies WorkerResponse);
        return;
      }
      const { companyCod, command } = validateRpcEnvelope({
        companyCod: req.companyCod ?? "",
        command: req.command,
      });
      if (companyCod) {
        await ws.ensureCompanyLoaded(companyCod);
      }
      const data = await app.dispatch(actor, companyCod, command);
      const nativeBackupPath = await ws.flushDiskBackup();
      if (nativeBackupPath && data && typeof data === "object" && "path" in data) {
        (data as { path: string }).path = nativeBackupPath;
      }
      await ws.persistIfNeeded();
      const backupDownload = ws.consumeLastBackupArtifact() ?? undefined;
      const reply: WorkerResponse = {
        id: req.id,
        ok: true,
        status: 200,
        data,
        backupDownload,
      };
      if (backupDownload) {
        self.postMessage(reply, [backupDownload.bytes.buffer]);
      } else {
        self.postMessage(reply);
      }
      return;
    }

    self.postMessage({
      id: req.id,
      ok: false,
      status: 404,
      error: "Unknown worker message",
    } satisfies WorkerResponse);
  } catch (err) {
    const status =
      err instanceof AuthorizationError
        ? 403
        : err instanceof ConflictError
          ? 409
          : err instanceof ValidationError
            ? 400
            : 400;
    const msg = err instanceof Error ? err.message : String(err);
    self.postMessage({ id: req.id, ok: false, status, error: msg } satisfies WorkerResponse);
  }
}

let requestQueue: Promise<void> = Promise.resolve();

self.onmessage = (event: MessageEvent<WorkerRequest | WorkerHostResult>) => {
  const msg = event.data;
  if (msg && typeof msg === "object" && "__hostResultId" in msg) {
    const pending = pendingHostCalls.get(msg.__hostResultId);
    if (pending) {
      pendingHostCalls.delete(msg.__hostResultId);
      if (msg.ok) {
        pending.resolve(msg.data);
      } else {
        pending.reject(new Error(msg.error ?? "Host bridge call failed"));
      }
    }
    return;
  }

  requestQueue = requestQueue.then(() => handleClientRequest(msg as WorkerRequest));
};
