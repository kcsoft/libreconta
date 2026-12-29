import type {
  CommandPayload,
  CommandType,
  CompanyRecord,
  UserPermissions,
  UserRecord,
} from "@libreconta/contracts";
import type { WorkerRequest, WorkerResponse } from "../worker/libreconta.worker";

export type { CommandPayload, CommandType, CompanyRecord, UserPermissions, UserRecord };

/**
 * Typed JSON-RPC client for `@libreconta/app-server`:
 *  - Standard Web dev: Vite proxy `/api` -> `http://127.0.0.1:4310`
 *  - Tauri Desktop: ephemeral localhost sidecar + per-launch IPC secret
 *  - Static Browser build (`VITE_STATIC_MODE=true`): Dedicated Web Worker running `@sqlite.org/sqlite-wasm` + OPFS
 */

export class RpcError extends Error {
  constructor(
    message: string,
    public readonly status: number
  ) {
    super(message);
    this.name = "RpcError";
  }
}

export const IS_STATIC_MODE = import.meta.env.VITE_STATIC_MODE === "true";

// --- Static Browser Web Worker Transport ---
let staticWorker: Worker | null = null;
let nextReqId = 1;
const pendingWorkerReqs = new Map<
  number,
  { resolve: (res: WorkerResponse) => void; reject: (err: Error) => void }
>();

function triggerBrowserDownload(filename: string, bytes: Uint8Array): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: "application/x-sqlite3" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function getStaticWorker(): Worker {
  if (!staticWorker) {
    staticWorker = new Worker(new URL("../worker/libreconta.worker.ts", import.meta.url), {
      type: "module",
    });
    staticWorker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const res = event.data;
      if (res.backupDownload) {
        triggerBrowserDownload(res.backupDownload.filename, res.backupDownload.bytes);
      }
      const pending = pendingWorkerReqs.get(res.id);
      if (pending) {
        pendingWorkerReqs.delete(res.id);
        pending.resolve(res);
      }
    };
    staticWorker.onerror = (err) => {
      const msg = err.message || "SQLite-WASM worker error";
      for (const p of pendingWorkerReqs.values()) {
        p.reject(new RpcError(msg, 500));
      }
      pendingWorkerReqs.clear();
    };
  }
  return staticWorker;
}

function callWorker(req: Omit<WorkerRequest, "id">): Promise<WorkerResponse> {
  const worker = getStaticWorker();
  const id = nextReqId++;
  return new Promise((resolve, reject) => {
    pendingWorkerReqs.set(id, { resolve, reject });
    worker.postMessage({ ...req, id } satisfies WorkerRequest);
  });
}

// --- HTTP / Tauri Sidecar Transport ---
interface TauriInternals {
  invoke?: <T>(cmd: string, args?: Record<string, unknown>) => Promise<T>;
}

const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

let cachedRuntimeConfig: Promise<{ apiBase: string; ipcSecret: string | null }> | null = null;

function resolveRuntimeConfig(): Promise<{ apiBase: string; ipcSecret: string | null }> {
  if (cachedRuntimeConfig) return cachedRuntimeConfig;
  const envUrl = import.meta.env.VITE_LIBRECONTA_API_URL as string | undefined;
  if (!IS_TAURI) {
    cachedRuntimeConfig = Promise.resolve({ apiBase: envUrl ?? "/api", ipcSecret: null });
    return cachedRuntimeConfig;
  }
  const internals = (window as unknown as { __TAURI_INTERNALS__?: TauriInternals }).__TAURI_INTERNALS__;
  if (typeof internals?.invoke === "function") {
    cachedRuntimeConfig = internals
      .invoke<{ apiUrl: string; ipcSecret: string }>("get_sidecar_config")
      .then((cfg) => ({ apiBase: envUrl ?? cfg.apiUrl, ipcSecret: cfg.ipcSecret || null }))
      .catch(() => ({ apiBase: envUrl ?? "http://127.0.0.1:4310", ipcSecret: null }));
  } else {
    cachedRuntimeConfig = Promise.resolve({ apiBase: envUrl ?? "http://127.0.0.1:4310", ipcSecret: null });
  }
  return cachedRuntimeConfig;
}

function buildHeaders(ipcSecret: string | null, extra?: Record<string, string>): Record<string, string> {
  const headers: Record<string, string> = { ...extra };
  if (ipcSecret) headers["X-LibreConta-Secret"] = ipcSecret;
  return headers;
}

export async function checkHealth(): Promise<{
  ok: boolean;
  companies: number;
  persistent?: boolean;
  storage?: "opfs" | "indexeddb" | "memory";
}> {
  if (IS_STATIC_MODE) {
    const res = await callWorker({ kind: "health" });
    if (!res.ok) throw new RpcError(res.error ?? "Worker init failed", res.status);
    return res.data as {
      ok: boolean;
      companies: number;
      persistent?: boolean;
      storage?: "opfs" | "indexeddb" | "memory";
    };
  }
  const { apiBase } = await resolveRuntimeConfig();
  const res = await fetch(`${apiBase}/health`);
  if (!res.ok) throw new RpcError(`Server unreachable (${res.status})`, res.status);
  return res.json();
}

export async function login(
  username: string,
  password: string
): Promise<{ token: string; user: UserRecord }> {
  if (IS_STATIC_MODE) {
    const res = await callWorker({ kind: "login", username, password });
    const data = res.data as { token?: string; user?: UserRecord } | undefined;
    if (!res.ok || !data?.token || !data?.user) {
      throw new RpcError(res.error ?? "Autentificare eșuată", res.status);
    }
    return { token: data.token, user: data.user };
  }
  const { apiBase, ipcSecret } = await resolveRuntimeConfig();
  const res = await fetch(`${apiBase}/auth/login`, {
    method: "POST",
    headers: buildHeaders(ipcSecret, { "Content-Type": "application/json" }),
    body: JSON.stringify({ username, password }),
  });
  const body = (await res.json()) as { ok: boolean; token?: string; user?: UserRecord; error?: string };
  if (!res.ok || !body.ok || !body.token || !body.user) {
    throw new RpcError(body.error ?? "Autentificare eșuată", res.status);
  }
  return { token: body.token, user: body.user };
}

export async function logout(token: string): Promise<void> {
  if (IS_STATIC_MODE) {
    await callWorker({ kind: "logout", token }).catch(() => {});
    return;
  }
  const { apiBase, ipcSecret } = await resolveRuntimeConfig();
  await fetch(`${apiBase}/auth/logout`, {
    method: "POST",
    headers: buildHeaders(ipcSecret, { Authorization: `Bearer ${token}` }),
  }).catch(() => {});
}

export async function rpcCall<T = unknown, C extends CommandType = CommandType>(
  token: string,
  companyCod: string,
  type: C,
  payload?: CommandPayload<C>
): Promise<T> {
  const command = payload === undefined ? { type } : { type, payload };
  if (IS_STATIC_MODE) {
    const res = await callWorker({ kind: "rpc", token, companyCod, command });
    if (!res.ok) throw new RpcError(res.error ?? `RPC error (${res.status})`, res.status);
    return res.data as T;
  }
  const { apiBase, ipcSecret } = await resolveRuntimeConfig();
  const res = await fetch(`${apiBase}/rpc`, {
    method: "POST",
    headers: buildHeaders(ipcSecret, {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    }),
    body: JSON.stringify({ companyCod, command }),
  });
  const body = (await res.json()) as { ok: boolean; data?: T; error?: string };
  if (!res.ok || !body.ok) {
    throw new RpcError(body.error ?? `RPC error (${res.status})`, res.status);
  }
  return body.data as T;
}
