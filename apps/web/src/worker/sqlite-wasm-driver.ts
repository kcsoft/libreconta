import type { Database, Sqlite3Static, SqlValue } from "@sqlite.org/sqlite-wasm";
import type { SqlParam, SqlStatement, SqliteDriver } from "@libreconta/db/browser";

function normalizeParams(params: SqlParam[]): SqlValue[] {
  return params.map((p) => {
    if (typeof p === "boolean") return p ? 1 : 0;
    return p as SqlValue;
  });
}

/**
 * Synchronous `SqliteDriver` adapter over `@sqlite.org/sqlite-wasm` OO1 `Database`.
 * Supports nested transactions via SQLite `SAVEPOINT`s so all domain services and
 * transactional Unit-of-Work mutations work identically to `bun:sqlite`.
 */
export class SqliteWasmDriver implements SqliteDriver {
  private txDepth = 0;

  constructor(
    readonly raw: Database,
    private readonly sqlite3: Sqlite3Static
  ) {}

  exec(sql: string): void {
    this.raw.exec(sql);
  }

  run(sql: string, ...params: SqlParam[]): { changes: number; lastInsertRowid: number | bigint } {
    if (params.length === 0) {
      this.raw.exec(sql);
    } else {
      this.raw.exec({ sql, bind: normalizeParams(params) });
    }
    return {
      changes: this.raw.changes(),
      lastInsertRowid: this.sqlite3.capi.sqlite3_last_insert_rowid(this.raw),
    };
  }

  private makeStatement<TRow>(sql: string): SqlStatement<TRow> {
    return {
      all: (...params: SqlParam[]): TRow[] => {
        const rows: TRow[] = [];
        this.raw.exec({
          sql,
          bind: params.length ? normalizeParams(params) : undefined,
          rowMode: "object",
          callback: (row: unknown) => {
            rows.push(row as TRow);
          },
        });
        return rows;
      },
      get: (...params: SqlParam[]): TRow | null => {
        let first: TRow | null = null;
        this.raw.exec({
          sql,
          bind: params.length ? normalizeParams(params) : undefined,
          rowMode: "object",
          callback: (row: unknown): false => {
            if (first === null) first = row as TRow;
            return false; // stop after first row
          },
        });
        return first;
      },
      run: (...params: SqlParam[]): { changes: number; lastInsertRowid: number | bigint } => {
        return this.run(sql, ...params);
      },
    };
  }

  query<TRow = unknown, _TParams extends SqlParam[] = SqlParam[]>(sql: string): SqlStatement<TRow> {
    return this.makeStatement<TRow>(sql);
  }

  prepare<TRow = unknown>(sql: string): SqlStatement<TRow> {
    return this.makeStatement<TRow>(sql);
  }

  transaction<TArgs extends unknown[], TResult>(fn: (...args: TArgs) => TResult): (...args: TArgs) => TResult {
    return (...args: TArgs): TResult => {
      const depth = this.txDepth++;
      const sp = `sp_${depth}`;
      if (depth === 0) {
        this.raw.exec("BEGIN IMMEDIATE;");
      } else {
        this.raw.exec(`SAVEPOINT ${sp};`);
      }
      try {
        const res = fn(...args);
        if (depth === 0) {
          this.raw.exec("COMMIT;");
        } else {
          this.raw.exec(`RELEASE SAVEPOINT ${sp};`);
        }
        return res;
      } catch (err) {
        try {
          if (depth === 0) {
            this.raw.exec("ROLLBACK;");
          } else {
            this.raw.exec(`ROLLBACK TO SAVEPOINT ${sp}; RELEASE SAVEPOINT ${sp};`);
          }
        } catch {
          // ignore secondary rollback errors
        }
        throw err;
      } finally {
        this.txDepth = depth;
      }
    };
  }

  exportBytes(): Uint8Array {
    return this.sqlite3.capi.sqlite3_js_db_export(this.raw);
  }

  close(): void {
    this.raw.close();
  }
}
