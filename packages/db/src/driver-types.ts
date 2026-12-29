export type SqlParam = string | number | bigint | boolean | Uint8Array | null;

export interface SqlStatement<TRow = unknown> {
  all(...params: SqlParam[]): TRow[];
  get(...params: SqlParam[]): TRow | null;
  run(...params: SqlParam[]): { changes: number; lastInsertRowid: number | bigint };
}

/**
 * Runtime-agnostic synchronous SQLite driver port.
 * Decouples all domain packages from `bun:sqlite` so the domain layer can run unchanged
 * on Bun (`bun:sqlite`), Node 24+ (`node:sqlite`), or SQLite-WASM (`@sqlite.org/sqlite-wasm`).
 */
export interface SqliteDriver {
  exec(sql: string): void;
  run(sql: string, ...params: SqlParam[]): { changes: number; lastInsertRowid: number | bigint };
  query<TRow = unknown, TParams extends SqlParam[] = SqlParam[]>(sql: string): SqlStatement<TRow>;
  prepare<TRow = unknown>(sql: string): SqlStatement<TRow>;
  transaction<TArgs extends unknown[], TResult>(fn: (...args: TArgs) => TResult): (...args: TArgs) => TResult;
  close(): void;
}

/**
 * Runtime-agnostic DB handle accepted by all domain repositories & services.
 * Satisfied by any `SqliteDriver` (Bun, Node 24, SQLite-WASM) as well as raw `bun:sqlite` `Database`.
 */
export type DbHandle = {
  query<TRow = any, TParams extends any[] = any[]>(sql: string): {
    all(...params: any[]): TRow[];
    get(...params: any[]): TRow | null;
    run(...params: any[]): { changes: number; lastInsertRowid: number | bigint };
  };
  prepare<TRow = any>(sql: string): {
    all(...params: any[]): TRow[];
    get(...params: any[]): TRow | null;
    run(...params: any[]): { changes: number; lastInsertRowid: number | bigint };
  };
  transaction<TArgs extends any[], TResult>(fn: (...args: TArgs) => TResult): (...args: TArgs) => TResult;
};

export type SqliteDriverFactory = (filename: string) => SqliteDriver;
