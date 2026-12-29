import { Database as BunDatabase } from "bun:sqlite";
import type { DbHandle, SqlParam, SqlStatement, SqliteDriver, SqliteDriverFactory } from "./driver-types.ts";

export type { DbHandle, SqlParam, SqlStatement, SqliteDriver, SqliteDriverFactory };

export const defaultBunSqliteFactory: SqliteDriverFactory = (filename: string) =>
  new BunSqliteDriver(filename);

/** Adapter wrapping `bun:sqlite` `Database` as a `SqliteDriver` (also structurally compatible with existing `.query/.run/.prepare/.transaction` calls). */
export class BunSqliteDriver implements SqliteDriver {
  readonly raw: BunDatabase;

  constructor(filenameOrDb: string | BunDatabase) {
    this.raw = typeof filenameOrDb === "string" ? new BunDatabase(filenameOrDb) : filenameOrDb;
  }

  exec(sql: string): void {
    this.raw.run(sql);
  }

  run(sql: string, ...params: SqlParam[]): { changes: number; lastInsertRowid: number | bigint } {
    if (params.length === 0) {
      this.raw.run(sql);
      return { changes: 0, lastInsertRowid: 0 };
    }
    const res = this.raw.query(sql).run(...(params as any[]));
    return { changes: res.changes, lastInsertRowid: res.lastInsertRowid };
  }

  query<TRow = unknown, _TParams extends SqlParam[] = SqlParam[]>(sql: string): SqlStatement<TRow> {
    const q = this.raw.query(sql);
    return {
      all: (...p: SqlParam[]) => q.all(...(p as any[])) as TRow[],
      get: (...p: SqlParam[]) => (q.get(...(p as any[])) as TRow | null) ?? null,
      run: (...p: SqlParam[]) => {
        const r = q.run(...(p as any[]));
        return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
      },
    };
  }

  prepare<TRow = unknown>(sql: string): SqlStatement<TRow> {
    const st = this.raw.prepare(sql);
    return {
      all: (...p: SqlParam[]) => st.all(...(p as any[])) as TRow[],
      get: (...p: SqlParam[]) => (st.get(...(p as any[])) as TRow | null) ?? null,
      run: (...p: SqlParam[]) => {
        const r = st.run(...(p as any[]));
        return { changes: r.changes, lastInsertRowid: r.lastInsertRowid };
      },
    };
  }

  transaction<TArgs extends unknown[], TResult>(fn: (...args: TArgs) => TResult): (...args: TArgs) => TResult {
    return this.raw.transaction(fn) as (...args: TArgs) => TResult;
  }

  close(): void {
    this.raw.close();
  }
}
