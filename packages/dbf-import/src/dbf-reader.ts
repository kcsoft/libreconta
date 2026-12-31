import { existsSync, readFileSync } from "node:fs";
import { parseDbfBuffer, type DbfFieldInternal, type ParsedDbf } from "./dbf-parser.ts";

export { parseDbfBuffer, type DbfFieldInternal, type ParsedDbf };

/** Find matching `.fpt` memo file (case-insensitive on extension). */
function findMemoFile(dbfPath: string): string | null {
  const base = dbfPath.replace(/\.dbf$/i, "");
  for (const ext of [".fpt", ".FPT", ".Fpt"]) {
    if (existsSync(base + ext)) return base + ext;
  }
  return null;
}

export function readDbfFile(
  dbfPath: string,
  options?: { includeDeleted?: boolean; normalizeRomanian?: boolean }
): ParsedDbf {
  const buf = readFileSync(dbfPath);
  const memoPath = findMemoFile(dbfPath);
  const fpt = memoPath ? readFileSync(memoPath) : null;
  return parseDbfBuffer(buf, fpt, options);
}
