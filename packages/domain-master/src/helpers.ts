import { quoteIdent, type SqliteDriver } from "@libreconta/db";

type DbLike = Pick<SqliteDriver, "query">;

/**
 * SQL-native MAXCOD(table, field, padChar, width, prefix) code generator helper.
 * Computes the next zero-padded sequential code in SQLite C without loading table rows into JS.
 */
export function nextCode(
  db: DbLike,
  table: string,
  col = "cod",
  width = 5,
  prefix = ""
): string {
  const qCol = quoteIdent(col);
  const qTbl = quoteIdent(table);
  const startPos = prefix.length + 1;
  const sql = prefix
    ? `SELECT MAX(CAST(SUBSTR(TRIM(${qCol}), ${startPos}) AS INTEGER)) as m
       FROM ${qTbl}
       WHERE SUBSTR(TRIM(${qCol}), 1, ${prefix.length}) = ?
         AND TRIM(SUBSTR(TRIM(${qCol}), ${startPos})) GLOB '[0-9]*'
         AND TRIM(SUBSTR(TRIM(${qCol}), ${startPos})) NOT GLOB '*[^0-9]*'`
    : `SELECT MAX(CAST(TRIM(${qCol}) AS INTEGER)) as m
       FROM ${qTbl}
       WHERE TRIM(${qCol}) GLOB '[0-9]*'
         AND TRIM(${qCol}) NOT GLOB '*[^0-9]*'`;
  const row = prefix
    ? db.query<{ m: number | null }>(sql).get(prefix)
    : db.query<{ m: number | null }>(sql).get();
  const maxNum = row?.m ?? 0;
  const numWidth = Math.max(1, width - prefix.length);
  return prefix + String(maxNum + 1).padStart(numWidth, "0");
}

export function nextRecno(db: DbLike, table: string): number {
  const row = db
    .query<{ m: number | null }>(`SELECT MAX("_recno") as m FROM ${quoteIdent(table)}`)
    .get();
  return (row?.m ?? 0) + 1;
}
