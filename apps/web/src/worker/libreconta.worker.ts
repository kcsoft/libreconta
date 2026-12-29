/// <reference lib="webworker" />
import {
  AuthorizationError,
  ConflictError,
  ValidationError,
  validateRpcEnvelope,
} from "@libreconta/contracts";
import { LibreContaApplication } from "@libreconta/app-server/application";
import { BrowserWorkspaceManager, type BrowserBackupArtifact } from "./browser-workspace.ts";

export interface WorkerRequest {
  id: number;
  kind: "health" | "login" | "logout" | "rpc";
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

let bootPromise: Promise<{ ws: BrowserWorkspaceManager; app: LibreContaApplication }> | null = null;

function ensureBooted(): Promise<{ ws: BrowserWorkspaceManager; app: LibreContaApplication }> {
  if (!bootPromise) {
    bootPromise = BrowserWorkspaceManager.create().then(async (ws) => {
      const app = new LibreContaApplication(ws);
      app.auth.ensureDefaultAdmin("");
      await ws.persistIfNeeded();
      return { ws, app };
    });
  }
  return bootPromise;
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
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
          storage: ws.storageMode,
        },
      };
      self.postMessage(reply);
      return;
    }

    if (req.kind === "login") {
      const user = app.auth.authenticate(req.username ?? "", req.password ?? "");
      if (!user) {
        self.postMessage({ id: req.id, ok: false, status: 401, error: "Invalid credentials" } satisfies WorkerResponse);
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
      self.postMessage({ id: req.id, ok: true, status: 200, data: { ok: true } } satisfies WorkerResponse);
      return;
    }

    if (req.kind === "rpc") {
      const actor = app.auth.resolveSession(req.token ?? "");
      if (!actor) {
        self.postMessage({ id: req.id, ok: false, status: 401, error: "Unauthorized" } satisfies WorkerResponse);
        return;
      }
      const { companyCod, command } = validateRpcEnvelope({
        companyCod: req.companyCod ?? "",
        command: req.command,
      });
      const data = await app.dispatch(actor, companyCod, command);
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

    self.postMessage({ id: req.id, ok: false, status: 404, error: "Unknown worker message" } satisfies WorkerResponse);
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
};
