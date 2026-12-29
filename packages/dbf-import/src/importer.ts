import { Database } from "bun:sqlite";
import { readdirSync } from "node:fs";
import { basename, join } from "node:path";
import { applyCoreIndexes, buildCreateTableSql, BunSqliteDriver, quoteIdent, runCompanyMigrations, userFields } from "@libreconta/db";
import { readDbfFile } from "./dbf-reader.ts";

export interface TableImportReport {
  table: string;
  sourceFile: string;
  dbfRecords: number;
  deletedSkipped: number;
  importedRows: number;
  sqliteRowCount: number;
  columns: number;
  verified: boolean;
}

export interface DirectoryImportReport {
  sourceDir: string;
  targetDb: string;
  tablesImported: number;
  totalRowsImported: number;
  indexesCreated: number;
  allVerified: boolean;
  durationMs: number;
  tables: TableImportReport[];
}

/**
 * Losslessly import all `.dbf` (+ `.fpt`) files from a SAGA folder (`FreeTab/`, `clona/`, or a company dir)
 * into a target SQLite database, then verify row counts for every single table.
 */
export function importDbfDirectory(
  sourceDir: string,
  targetDbPath: string,
  options?: { applyCompanyIndexes?: boolean; normalizeRomanian?: boolean }
): DirectoryImportReport {
  const t0 = performance.now();
  const dbfFiles = readdirSync(sourceDir)
    .filter((f) => f.toLowerCase().endsWith(".dbf"))
    .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()));

  const db = new Database(targetDbPath);
  db.run("PRAGMA journal_mode = WAL;");
  db.run("PRAGMA synchronous = OFF;");
  db.run("PRAGMA temp_store = MEMORY;");

  const tables: TableImportReport[] = [];
  let totalRowsImported = 0;

  for (const file of dbfFiles) {
    const fullPath = join(sourceDir, file);
    const tableName = basename(file, file.slice(-4)).toLowerCase();
    const parsed = readDbfFile(fullPath, { normalizeRomanian: options?.normalizeRomanian });
    const cols = userFields(parsed.fields);

    db.run(`DROP TABLE IF EXISTS ${quoteIdent(tableName)};`);
    db.run(buildCreateTableSql(tableName, cols));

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
      const insertStmt = db.prepare(
        `INSERT INTO ${quoteIdent(tableName)} (${colNames.join(", ")}) VALUES (${placeholders})`
      );
      const tx = db.transaction((rows: (string | number | Uint8Array | null)[][]) => {
        for (const row of rows) {
          insertStmt.run(...row);
        }
      });
      tx(parsed.rows);
    }

    const rowCountRow = db
      .query<{ cnt: number }, []>(`SELECT COUNT(*) as cnt FROM ${quoteIdent(tableName)}`)
      .get()!;
    const verified = rowCountRow.cnt === parsed.rows.length;
    totalRowsImported += parsed.rows.length;

    tables.push({
      table: tableName,
      sourceFile: file,
      dbfRecords: parsed.recordCount,
      deletedSkipped: parsed.deletedCount,
      importedRows: parsed.rows.length,
      sqliteRowCount: rowCountRow.cnt,
      columns: cols.length,
      verified,
    });
  }

  const indexesCreated = options?.applyCompanyIndexes ? applyCoreIndexes(db) : 0;
  if (options?.applyCompanyIndexes) {
    runCompanyMigrations(new BunSqliteDriver(db), true);
  }
  db.run("PRAGMA synchronous = NORMAL;");
  db.close();

  return {
    sourceDir,
    targetDb: targetDbPath,
    tablesImported: tables.length,
    totalRowsImported,
    indexesCreated,
    allVerified: tables.every((t) => t.verified),
    durationMs: Math.round(performance.now() - t0),
    tables,
  };
}
