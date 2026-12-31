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
 * Pluggable transport abstraction for `@libreconta/app-server`:
 *  - `TauriDirectTransport`: In-process SQLite-WASM engine on the Tauri main frame (no Worker / no TCP / no sidecar),
 *    persisting real `.db` files atomically in OS AppData + native Rust HTTP/DBF/SMTP bridge.
 *  - `WorkerRpcTransport`: Dedicated Web Worker engine for Static Browser Demo (`VITE_STATIC_MODE=true`) using OPFS / IndexedDB.
 *  - `HttpRpcTransport`: JSON-RPC over HTTP for local Web dev (`dev:web`) and Docker / self-hosted multi-user deployments.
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

export interface HealthStatus {
  ok: boolean;
  companies: number;
  persistent?: boolean;
  storage?: "tauri-fs" | "opfs" | "indexeddb" | "memory";
}

export interface RpcTransport {
  checkHealth(): Promise<HealthStatus>;
  login(username: string, password: string): Promise<{ token: string; user: UserRecord }>;
  logout(token: string): Promise<void>;
  rpcCall<T = unknown, C extends CommandType = CommandType>(
    token: string,
    companyCod: string,
    type: C,
    payload?: CommandPayload<C>
  ): Promise<T>;
}

export const IS_TAURI = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
export const IS_STATIC_MODE = import.meta.env.VITE_STATIC_MODE === "true";
const EXPLICIT_API_URL = import.meta.env.VITE_LIBRECONTA_API_URL as string | undefined;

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

class TauriDirectTransport implements RpcTransport {
  private enginePromise: Promise<typeof import("../worker/tauri-engine")> | null = null;

  private loadEngine(): Promise<typeof import("../worker/tauri-engine")> {
    if (!this.enginePromise) {
      this.enginePromise = import("../worker/tauri-engine");
    }
    return this.enginePromise;
  }

  private toRpcError(err: unknown, fallback: string): RpcError {
    if (err instanceof RpcError) return err;
    const status =
      typeof err === "object" && err !== null && "status" in err && typeof (err as { status: unknown }).status === "number"
        ? (err as { status: number }).status
        : 500;
    const msg = err instanceof Error ? err.message : String(err || fallback);
    return new RpcError(msg, status);
  }

  async checkHealth(): Promise<HealthStatus> {
    try {
      const mod = await this.loadEngine();
      return await mod.tauriCheckHealth();
    } catch (err) {
      throw this.toRpcError(err, "Eroare inițializare bază de date locală");
    }
  }

  async login(username: string, password: string): Promise<{ token: string; user: UserRecord }> {
    try {
      const mod = await this.loadEngine();
      return await mod.tauriLogin(username, password);
    } catch (err) {
      throw this.toRpcError(err, "Autentificare eșuată");
    }
  }

  async logout(token: string): Promise<void> {
    const mod = await this.loadEngine();
    await mod.tauriLogout(token).catch(() => {});
  }

  async rpcCall<T = unknown, C extends CommandType = CommandType>(
    token: string,
    companyCod: string,
    type: C,
    payload?: CommandPayload<C>
  ): Promise<T> {
    try {
      const mod = await this.loadEngine();
      return await mod.tauriRpcCall<T, C>(token, companyCod, type, payload);
    } catch (err) {
      throw this.toRpcError(err, "Eroare RPC");
    }
  }
}

class WorkerRpcTransport implements RpcTransport {
  private worker: Worker | null = null;
  private nextReqId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (res: WorkerResponse) => void; reject: (err: Error) => void }
  >();

  private getWorker(): Worker {
    if (!this.worker) {
      const w = new Worker(new URL("../worker/libreconta.worker.ts", import.meta.url), {
        type: "module",
      });
      w.onmessage = (event: MessageEvent<WorkerResponse>) => {
        const res = event.data;
        if (res.backupDownload) {
          triggerBrowserDownload(res.backupDownload.filename, res.backupDownload.bytes);
        }
        const pending = this.pending.get(res.id);
        if (pending) {
          this.pending.delete(res.id);
          pending.resolve(res);
        }
      };
      w.onerror = (err) => {
        const errMsg = err.message || "SQLite-WASM worker error";
        for (const p of this.pending.values()) {
          p.reject(new RpcError(errMsg, 500));
        }
        this.pending.clear();
      };
      this.worker = w;
    }
    return this.worker;
  }

  private call(req: Omit<WorkerRequest, "id">): Promise<WorkerResponse> {
    const worker = this.getWorker();
    const id = this.nextReqId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      worker.postMessage({ ...req, id } satisfies WorkerRequest);
    });
  }

  async checkHealth(): Promise<HealthStatus> {
    const res = await this.call({ kind: "health" });
    if (!res.ok) throw new RpcError(res.error ?? "Worker init failed", res.status);
    return res.data as HealthStatus;
  }

  async login(username: string, password: string): Promise<{ token: string; user: UserRecord }> {
    const res = await this.call({ kind: "login", username, password });
    const data = res.data as { token?: string; user?: UserRecord } | undefined;
    if (!res.ok || !data?.token || !data?.user) {
      throw new RpcError(res.error ?? "Autentificare eșuată", res.status);
    }
    return { token: data.token, user: data.user };
  }

  async logout(token: string): Promise<void> {
    await this.call({ kind: "logout", token }).catch(() => {});
  }

  async rpcCall<T = unknown, C extends CommandType = CommandType>(
    token: string,
    companyCod: string,
    type: C,
    payload?: CommandPayload<C>
  ): Promise<T> {
    const command = payload === undefined ? { type } : { type, payload };
    const res = await this.call({ kind: "rpc", token, companyCod, command });
    if (!res.ok) throw new RpcError(res.error ?? `RPC error (${res.status})`, res.status);
    return res.data as T;
  }
}

class HttpRpcTransport implements RpcTransport {
  constructor(private readonly apiBase: string) {}

  async checkHealth(): Promise<HealthStatus> {
    const res = await fetch(`${this.apiBase}/health`);
    if (!res.ok) throw new RpcError(`Server unreachable (${res.status})`, res.status);
    return res.json();
  }

  async login(username: string, password: string): Promise<{ token: string; user: UserRecord }> {
    const res = await fetch(`${this.apiBase}/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    const body = (await res.json()) as { ok: boolean; token?: string; user?: UserRecord; error?: string };
    if (!res.ok || !body.ok || !body.token || !body.user) {
      throw new RpcError(body.error ?? "Autentificare eșuată", res.status);
    }
    return { token: body.token, user: body.user };
  }

  async logout(token: string): Promise<void> {
    await fetch(`${this.apiBase}/auth/logout`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }).catch(() => {});
  }

  async rpcCall<T = unknown, C extends CommandType = CommandType>(
    token: string,
    companyCod: string,
    type: C,
    payload?: CommandPayload<C>
  ): Promise<T> {
    const command = payload === undefined ? { type } : { type, payload };
    const res = await fetch(`${this.apiBase}/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ companyCod, command }),
    });
    const body = (await res.json()) as { ok: boolean; data?: T; error?: string };
    if (!res.ok || !body.ok) {
      throw new RpcError(body.error ?? `RPC error (${res.status})`, res.status);
    }
    return body.data as T;
  }
}

export const activeTransport: RpcTransport =
  !EXPLICIT_API_URL && IS_TAURI
    ? new TauriDirectTransport()
    : !EXPLICIT_API_URL && IS_STATIC_MODE
      ? new WorkerRpcTransport()
      : new HttpRpcTransport(EXPLICIT_API_URL ?? "/api");

export function checkHealth(): Promise<HealthStatus> {
  return activeTransport.checkHealth();
}

export function login(username: string, password: string): Promise<{ token: string; user: UserRecord }> {
  return activeTransport.login(username, password);
}

export function logout(token: string): Promise<void> {
  return activeTransport.logout(token);
}

export function rpcCall<T = unknown, C extends CommandType = CommandType>(
  token: string,
  companyCod: string,
  type: C,
  payload?: CommandPayload<C>
): Promise<T> {
  return activeTransport.rpcCall<T, C>(token, companyCod, type, payload);
}
