# LibreConta

Cross-platform, local-first TypeScript + SQLite accounting, inventory, payroll, and Romanian fiscal compliance engine.

Native app (Tauri) run on macOS, Linux, and Windows and can also be hosted as a web application.

**Live Demo:** [https://kcsoft.github.io/libreconta/](https://kcsoft.github.io/libreconta/)  
*Documentație în limba română: [README.md](README.md)*

---

## Download

Latest desktop builds (macOS ARM64/x64 `.dmg`, Windows x64 `.zip`, Linux x64 `.deb`) are available on **[GitHub Releases](https://github.com/kcsoft/libreconta/releases/latest)**.

- **Windows (`.zip`):** Extract `LibreConta.exe` and run it directly — the desktop app is a single standalone executable with embedded SQLite (no separate server process required).
- **macOS (`.dmg`):** The app is not signed with an Apple Developer ID certificate (ad-hoc signed). After dragging `LibreConta.app` to `/Applications`, remove the quarantine attribute in Terminal:
  ```bash
  xattr -dr com.apple.quarantine /Applications/LibreConta.app
  ```
  Then open the app normally.

---

## Packages

| Package | Path | Description |
|---|---|---|
| `@libreconta/shared` | `packages/shared/` | `BigInt`-backed base-10 `Decimal` (half-away-from-zero rounding + scaled minor units), Windows-1250 (`cp1250`) decoder, Romanian CUI/CNP/IBAN validators |
| `@libreconta/contracts` | `packages/contracts/` | Shared zero-dependency RPC command contracts, DTOs, error taxonomy (`400`/`403`/`409`), and runtime envelope validator shared across server & frontend |
| `@libreconta/db` | `packages/db/` | Runtime-agnostic `SqliteDriver` / `DbHandle`, versioned SQL migrations, LRU-pooled `WorkspaceManager` (`config.db` + `freetab.db` + per-company `company.db`), browser-safe `@libreconta/db/browser`, portable PBKDF2 `AuthService`, TTL sessions & RBAC |
| `@libreconta/dbf-import` | `packages/dbf-import/` | Pure-TypeScript VFP9 `.dbf` + `.fpt` binary reader, lossless SQLite migrator, and CLI |
| `@libreconta/domain-master` | `packages/domain-master/` | Chart of Accounts (`conturi`), Suppliers (`furnizori`), Customers (`clienti`), Items (`articole`), Warehouses (`gestiuni`), Employees (`salariati`), `FreeTab` lookups (`ref.*`) |
| `@libreconta/domain-accounting` | `packages/domain-accounting/` | Source-scoped General Ledger (`registru` + `journal_batches`), SQL-aggregated 10-column Trial Balance (`Balanta`), Purchases (`intrari`), Sales (`iesiri`), Cash/Bank Treasury (with `TVAI` 4428 settlement & FX `665`/`765`), Month-End Closing & Period Locks |
| `@libreconta/domain-inventory` | `packages/domain-inventory/` | Reversible FIFO/CMP Stock Ledger (`miscari` + `stock_lot_allocations`), back-dated NIR replay (`recalculateItemStock`), Consumption (`bonuri`), Transfers (`transferuri`), BOM Recipes & Production, retail `K`/378 markup |
| `@libreconta/domain-payroll` | `packages/domain-payroll/` | Romanian gross-to-net payroll engine (CAS 25%, CASS 10%, Tax 10%, CAM 2.25%, 300 RON facility, OG 16/2022 personal deduction, leaves, meal vouchers), D112 XML, Revisal XML |
| `@libreconta/domain-fiscal` | `packages/domain-fiscal/` | VAT Journals (`jcump`/`jvanz`), ANAF D300 & D394 XML, RO e-Factura CIUS-RO UBL 2.1 XML + SPV client, ANAF SAF-T (D406) XML + consistency checks, ANAF CUI / EU VIES / BNR FX clients |
| `@libreconta/reporting` | `packages/reporting/` | Print-ready A4 `@page` HTML/CSS reports (Trial Balance, VAT Journals, Payroll Sheet, Account Ledger), UTF-8 BOM CSV, multi-sheet Excel SpreadsheetML |
| `@libreconta/app-server` | `packages/app-server/` | Use-case boundary enforcing `DR_F` company access & RBAC (`PDRA`/`PDRE`/`PDRS`/`PDRVAL`/`PDRDEVAL`/`PDRPL`), cross-domain Accounting↔Inventory wiring, transactional `audit_log`, and hardened local JSON-RPC/HTTP server (`127.0.0.1:4310`) |

---

## Prerequisites & Installation

Requires **[Bun](https://bun.sh/) `>= 1.4`** (uses built-in TypeScript execution, `bun:sqlite`, workspace resolution, and `bun test` — zero third-party runtime npm packages needed):

```bash
# macOS (Homebrew)
brew install oven-sh/bun/bun

# Verify
bun --version
```

Enter the workspace directory:

```bash
cd src
```

*(Optional: if you add external frontend/tooling dependencies later, run `bun install`.)*

---

## Build, Test & Typecheck

```bash
# Run all 9 test suites (28 tests, 412 assertions: unit, real DBF migration, parity, hardening & v2 architecture)
bun test

# Run a single suite
bun test tests/milestone7-parity.test.ts
bun test tests/phase5-hardening.test.ts
bun test tests/architecture-v2.test.ts

# Typecheck the workspace (requires TypeScript installed or online `bunx`)
bun run typecheck
```

### Bundling Standalone Executables (Optional)

Bun can compile either CLI entrypoint into a single self-contained native binary:

```bash
# Standalone DBF -> SQLite migration binary
bun build packages/dbf-import/src/cli.ts --compile --outfile dist/libreconta-import

# Standalone local RPC/HTTP server binary (for Tauri 2 sidecar or local web UI)
bun build packages/app-server/src/cli.ts --compile --outfile dist/libreconta-server
```

---

## Migrating Legacy SAGA C.3.0 Data

Import `FreeTab/` and a company folder (`clona/` or an existing SAGA company code directory) into `./data`:

```bash
bun run import-saga \
  --source ../win/sc \
  --target ./data \
  --company 0001 \
  --company-dir clona
```

Output layout under `./data`:
- `config.db` — companies (`firme`), users (`oameni`), permissions (`dr_f`, `dr_m`, `uspa`)
- `freetab.db` — 129 shared Romanian tax & nomenclature tables (attached as `ref`)
- `companies/0001/company.db` — 195 company tables + versioned migrations + scaled integer columns + relational indexes

---

## Running the Local API / RPC Server

Start the local JSON-RPC server (defaults to `127.0.0.1:4310` and `./data`):

```bash
LIBRECONTA_DATA_DIR=./data LIBRECONTA_PORT=4310 bun run dev:server
```

### Endpoints

- `GET /health` — server liveness & registered company count
- `POST /auth/login` — `{ "username": "ADMIN", "password": "" }` → `{ "ok": true, "token": "...", "expires_at": "...", "user": ... }` (persisted in `config.db` `sessions`)
- `POST /auth/logout` — revokes the current Bearer token
- `POST /rpc` — header `Authorization: Bearer <token>`, body `{ "companyCod": "0001", "command": { "type": "trialBalance.generate", "payload": { "fromDate": "2026-01-01", "toDate": "2026-12-31", "syntheticOnly": true } } }`

Optional security environment variables:
- `LIBRECONTA_ALLOWED_ORIGINS` — comma-separated CORS allowlist (defaults to local Vite & Tauri origins; untrusted browser `Origin` headers are rejected with `403`)
- `LIBRECONTA_IPC_SECRET` — shared secret required in the `X-LibreConta-Secret` header (automatically generated per launch by the Tauri desktop app)

---

## Running the Web UI, Desktop App (Tauri 2) & Static Browser Build

```bash
# 1. Start the local RPC server (127.0.0.1:4310)
LIBRECONTA_DATA_DIR=./data LIBRECONTA_PORT=4310 bun run dev:server

# 2. Start the React/Vite Web UI in dev mode (http://127.0.0.1:5173)
bun run dev:web

# Or run the Tauri 2 desktop app in development mode (requires Rust/Cargo; no local server needed)
bun run dev:desktop

# Build the single-binary standalone desktop bundle (React UI + embedded SQLite-WASM + Tauri 2)
bun run build:desktop
```

The desktop app lives in `apps/desktop/` and runs as a **single self-contained executable** (no separate sidecar or TCP server). It executes `LibreContaApplication` directly in-process via a Dedicated Web Worker + SQLite-WASM, persists real `.db` files atomically in the OS application data directory (`config.db`, `freetab.db`, `companies/<cod>/company.db`), and bridges outbound ANAF/BNR/VIES HTTP, legacy SAGA `.dbf` folder imports, and SMTP directly through Tauri Rust commands.

### Static Browser Build (100% Client-Side, No Backend Server, for testing and demo purposes)

Build a self-contained static web bundle powered by **`@sqlite.org/sqlite-wasm`** + persistent **OPFS (`opfs-sahpool` VFS)** running inside a Dedicated Web Worker:

```bash
# Build self-contained static bundle -> apps/web/dist-static/
bun run build:static

# Preview locally on http://127.0.0.1:4174
bun run preview:static
```

- **Zero backend required**: all accounting, inventory, payroll, fiscal XML (D300, D394, D112, Revisal, e-Factura UBL 2.1, SAF-T D406), and A4 HTML/CSV reports run locally in the browser.
- **Plain static hosting**: `opfs-sahpool` persists SQLite files client-side without requiring `SharedArrayBuffer` or `COOP`/`COEP` HTTP headers, so `apps/web/dist-static/` can be served from nginx, GitHub Pages, S3, Cloudflare Pages, or any static host.
- **Backups**: triggering **Backup** in static mode exports the company SQLite database directly as a `.db` file download.

---

## Docker

LibreConta ships with a multi-stage **Alpine Linux** `Dockerfile` and `docker-compose.yml` for a small, self-contained production deployment:

- **`api`** (`oven/bun:1-alpine`, non-root `bun` user): runs `@libreconta/app-server` with zero runtime npm dependencies and persists SQLite databases (`config.db`, `freetab.db`, `companies/*/company.db`) in the `libreconta_data` volume (`/data`).
- **`web`** (`nginx:1.27-alpine`): serves the compiled React/Vite UI and reverse-proxies `/api/*` directly to `http://api:4310/*`.

### Quick Start

```bash
cd src

# Build and start in detached mode (Web UI on http://localhost:8080)
docker compose up -d --build

# Check container health & logs
docker compose ps
docker compose logs -f api
```

Open **http://localhost:8080** in your browser and sign in as `ADMIN` (default password is empty unless `LIBRECONTA_ADMIN_PASSWORD` is set).

### Configuration (Environment Variables)

| Variable | Default | Description |
|---|---|---|
| `LIBRECONTA_WEB_PORT` | `8080` | Host port mapped to the Nginx web UI |
| `LIBRECONTA_ADMIN_PASSWORD` | `""` | Initial password for the default `ADMIN` user (applied on first bootstrap) |
| `LIBRECONTA_ALLOWED_ORIGINS` | `http://localhost:8080,http://127.0.0.1:8080` | Comma-separated CORS `Origin` allowlist when accessing behind a custom domain |
| `LIBRECONTA_HOST` | `0.0.0.0` (in Docker) / `127.0.0.1` (local) | Bind address for `@libreconta/app-server` |
| `LIBRECONTA_DATA_DIR` | `/data` (in Docker) / `./data` (local) | Directory storing SQLite workspace databases |

Example with a custom domain and port:

```bash
LIBRECONTA_WEB_PORT=80 \
LIBRECONTA_ADMIN_PASSWORD="strong-password" \
LIBRECONTA_ALLOWED_ORIGINS="https://conta.example.ro" \
docker compose up -d --build
```

### Persistence, Backups & Stopping

```bash
# Back up the SQLite data volume to a tarball
docker run --rm -v libreconta_libreconta_data:/data -v "$PWD":/backup alpine \
  tar czf /backup/libreconta-data-backup.tar.gz -C /data .

# Stop containers (keeps data volume intact)
docker compose down

# Stop and remove containers + data volume (destructive)
docker compose down -v
```

---

## License

Licensed under the [MIT License](LICENSE).
