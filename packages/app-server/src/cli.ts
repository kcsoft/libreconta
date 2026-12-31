#!/usr/bin/env bun
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication } from "./application.ts";
import { startLibreContaHttpServer } from "./http-server.ts";
import { sendSmtpEmail } from "./smtp-client.ts";

const dataDir = resolve(process.env.LIBRECONTA_DATA_DIR ?? "./data");
const port = Number(process.env.LIBRECONTA_PORT ?? "4310");
const hostname = process.env.LIBRECONTA_HOST ?? "127.0.0.1";
const ipcSecret = process.env.LIBRECONTA_IPC_SECRET;
const allowedOriginsEnv = process.env.LIBRECONTA_ALLOWED_ORIGINS;
const allowedOrigins = allowedOriginsEnv
  ? allowedOriginsEnv.split(",").map((s) => s.trim()).filter(Boolean)
  : undefined;

const ws = new WorkspaceManager(dataDir);
const app = new LibreContaApplication(ws, {
  sendSmtp: sendSmtpEmail,
  async runDbfMigration(companyCod, { source_path, dry_run }) {
    const absPath = resolve(source_path);
    if (!existsSync(absPath)) {
      return {
        tables_imported: 0,
        rows_imported: 0,
        status: "EROARE_CALE",
        details: `Directorul '${absPath}' nu există pe server.`,
      };
    }
    const dbfFiles = readdirSync(absPath).filter((f) => f.toLowerCase().endsWith(".dbf"));
    if (dry_run) {
      return {
        tables_imported: dbfFiles.length,
        rows_imported: 0,
        status: "VALIDAT_DRY_RUN",
        details: `Găsite ${dbfFiles.length} fișiere .dbf valide în ${absPath}.`,
      };
    }
    try {
      const mod = await import("@libreconta/dbf-import");
      const targetDbPath = ws.companyDbPath(companyCod);
      const summary = mod.importDbfDirectory(absPath, targetDbPath, { applyCompanyIndexes: true });
      return {
        tables_imported: summary.tablesImported,
        rows_imported: summary.totalRowsImported,
        status: "IMPORTAT_OK",
        details: `Importate ${summary.tablesImported} tabele (${summary.totalRowsImported} rânduri) din ${absPath}.`,
      };
    } catch (e) {
      return {
        tables_imported: dbfFiles.length,
        rows_imported: 0,
        status: "EROARE_IMPORT",
        details: e instanceof Error ? e.message : String(e),
      };
    }
  },
});
app.auth.ensureDefaultAdmin(process.env.LIBRECONTA_ADMIN_PASSWORD ?? "");

const server = startLibreContaHttpServer(app, port, { hostname, ipcSecret, allowedOrigins });
console.log(`LIBRECONTA_READY ${JSON.stringify({ port: server.port, hostname: server.hostname })}`);
console.log(`LibreConta RPC server listening on http://${server.hostname}:${server.port}`);
console.log(`  Data directory : ${dataDir}`);
console.log(`  Companies      : ${ws.listCompanies().length}`);
