import {
  AuthorizationError,
  ConflictError,
  ValidationError,
  validateRpcEnvelope,
  type AppCommand,
} from "@libreconta/contracts";
import { LibreContaApplication } from "./application.ts";

export interface RpcRequestBody {
  companyCod: string;
  command: AppCommand;
}

export interface LibreContaRpcHandlerOptions {
  /** Bind hostname (defaults to `127.0.0.1`; set `0.0.0.0` in Docker containers). */
  hostname?: string;
  /** Allowed browser `Origin` headers (rejects unlisted browser origins with 403). */
  allowedOrigins?: string[];
  /** Optional per-launch shared IPC secret required in `X-LibreConta-Secret` header. */
  ipcSecret?: string;
  /** Session lifetime in seconds (defaults to 12 hours). */
  sessionTtlSeconds?: number;
}

const DEFAULT_ALLOWED_ORIGINS = [
  "http://127.0.0.1:5173",
  "http://localhost:5173",
  "http://127.0.0.1:4173",
  "http://localhost:4173",
  "tauri://localhost",
  "http://tauri.localhost",
  "https://tauri.localhost",
];

/**
 * Local JSON-RPC / HTTP API handler for Tauri 2 Desktop sidecar and React Web UI.
 * Security hardening:
 *  - Strict CORS allowlist (never `*`; rejects untrusted browser `Origin` with `403`)
 *  - Optional per-launch `X-LibreConta-Secret` IPC header for Tauri desktop sidecars
 *  - Persistent, revocable `config.db` sessions with TTL and live RBAC lookup
 *  - Runtime RPC envelope validation (`@libreconta/contracts`) and structured error status codes
 */
export class LibreContaRpcHandler {
  private readonly allowedOrigins: Set<string>;
  private readonly ipcSecret: string | null;
  private readonly sessionTtlSeconds?: number;

  constructor(
    private readonly app: LibreContaApplication,
    options?: LibreContaRpcHandlerOptions
  ) {
    this.allowedOrigins = new Set(options?.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS);
    this.ipcSecret = options?.ipcSecret?.trim() || null;
    this.sessionTtlSeconds = options?.sessionTtlSeconds;
  }

  private buildHeaders(origin: string | null): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "Vary": "Origin",
    };
    if (origin && this.allowedOrigins.has(origin)) {
      headers["Access-Control-Allow-Origin"] = origin;
      headers["Access-Control-Allow-Headers"] = "Authorization, Content-Type, X-LibreConta-Secret";
      headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    }
    return headers;
  }

  private checkIpcSecret(req: Request): boolean {
    if (!this.ipcSecret) return true;
    const provided = req.headers.get("X-LibreConta-Secret") ?? "";
    return provided === this.ipcSecret;
  }

  async handleRequest(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const origin = req.headers.get("Origin");

    // Block cross-origin browser requests from untrusted origins (prevents localhost CSRF/exfiltration)
    if (origin && !this.allowedOrigins.has(origin)) {
      return new Response(JSON.stringify({ ok: false, error: `Origin '${origin}' is not allowed` }), {
        status: 403,
        headers: { "Content-Type": "application/json", "Vary": "Origin" },
      });
    }

    const headers = this.buildHeaders(origin);

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers });
    }

    if (req.method === "GET" && url.pathname === "/health") {
      return new Response(JSON.stringify({ ok: true, companies: this.app.workspace.listCompanies().length }), {
        status: 200,
        headers,
      });
    }

    if (!this.checkIpcSecret(req)) {
      return new Response(JSON.stringify({ ok: false, error: "Invalid or missing IPC secret" }), {
        status: 401,
        headers,
      });
    }

    if (req.method === "POST" && url.pathname === "/auth/login") {
      let body: { username?: string; password?: string };
      try {
        body = (await req.json()) as { username?: string; password?: string };
      } catch {
        return new Response(JSON.stringify({ ok: false, error: "Invalid JSON body" }), { status: 400, headers });
      }
      const user = this.app.auth.authenticate(body.username ?? "", body.password ?? "");
      if (!user) {
        return new Response(JSON.stringify({ ok: false, error: "Invalid credentials" }), {
          status: 401,
          headers,
        });
      }
      const session = this.app.auth.createSession(user.cod, this.sessionTtlSeconds);
      return new Response(
        JSON.stringify({ ok: true, token: session.token, expires_at: session.expires_at, user }),
        { status: 200, headers }
      );
    }

    if (req.method === "POST" && url.pathname === "/auth/logout") {
      const authHdr = req.headers.get("Authorization") ?? "";
      const token = authHdr.startsWith("Bearer ") ? authHdr.slice(7).trim() : "";
      if (token) this.app.auth.revokeSession(token);
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    }

    if (req.method === "POST" && url.pathname === "/rpc") {
      const authHdr = req.headers.get("Authorization") ?? "";
      const token = authHdr.startsWith("Bearer ") ? authHdr.slice(7).trim() : "";
      const actor = this.app.auth.resolveSession(token);
      if (!actor) {
        return new Response(JSON.stringify({ ok: false, error: "Unauthorized" }), { status: 401, headers });
      }

      try {
        let rawBody: unknown;
        try {
          rawBody = await req.json();
        } catch {
          throw new ValidationError("Invalid JSON request body");
        }
        const { companyCod, command } = validateRpcEnvelope(rawBody);
        const data = await this.app.dispatch(actor, companyCod, command);
        return new Response(JSON.stringify({ ok: true, data }), { status: 200, headers });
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
        return new Response(JSON.stringify({ ok: false, error: msg }), { status, headers });
      }
    }

    return new Response(JSON.stringify({ ok: false, error: "Not found" }), { status: 404, headers });
  }
}

export function startLibreContaHttpServer(
  app: LibreContaApplication,
  port = 4310,
  options?: LibreContaRpcHandlerOptions
) {
  const handler = new LibreContaRpcHandler(app, options);
  return Bun.serve({
    port,
    hostname: options?.hostname ?? "127.0.0.1",
    fetch: (req) => handler.handleRequest(req),
  });
}
