#!/usr/bin/env bun
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { AuthService, WorkspaceManager } from "@libreconta/db";
import { importDbfDirectory } from "./importer.ts";

function parseArgs(argv: string[]) {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (k.startsWith("--") && i + 1 < argv.length) {
      args[k.slice(2)] = argv[++i]!;
    }
  }
  return args;
}

const args = parseArgs(process.argv.slice(2));
const sourceRoot = resolve(args.source ?? "../win/sc");
const targetRoot = resolve(args.target ?? "./data");
const companyCod = (args.company ?? "0001").padStart(4, "0");
const companyDirName = args["company-dir"] ?? "clona";

console.log(`SAGA -> SQLite Migration`);
console.log(`  Source SAGA dir : ${sourceRoot}`);
console.log(`  Target data dir : ${targetRoot}`);

const ws = new WorkspaceManager(targetRoot);
const auth = new AuthService(ws.configDb);
auth.ensureDefaultAdmin("");

const freetabDir = join(sourceRoot, "FreeTab");
if (existsSync(freetabDir)) {
  const ftReport = importDbfDirectory(freetabDir, ws.freetabDbPath, { applyCompanyIndexes: false });
  console.log(
    `  FreeTab         : ${ftReport.tablesImported} tables, ${ftReport.totalRowsImported.toLocaleString()} rows in ${ftReport.durationMs}ms (verified=${ftReport.allVerified})`
  );
}

const companySourceDir = join(sourceRoot, companyDirName);
if (existsSync(companySourceDir)) {
  ws.createCompany({ cod: companyCod, nume: `Imported (${companyDirName})` });
  const coReport = importDbfDirectory(companySourceDir, ws.companyDbPath(companyCod), {
    applyCompanyIndexes: true,
  });
  console.log(
    `  Company ${companyCod}    : ${coReport.tablesImported} tables, ${coReport.totalRowsImported.toLocaleString()} rows, ${coReport.indexesCreated} indexes in ${coReport.durationMs}ms (verified=${coReport.allVerified})`
  );
}

ws.close();
