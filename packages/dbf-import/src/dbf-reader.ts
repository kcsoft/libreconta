import { existsSync, readFileSync } from "node:fs";
import { decodeCp1250 } from "@libreconta/shared";
import type { VfpFieldDef } from "@libreconta/db";

export interface DbfFieldInternal extends VfpFieldDef {
  offset: number;
  nullBitIndex: number; // >= 0 if nullable (flags & 2)
}

export interface ParsedDbf {
  version: number;
  recordCount: number;
  headerLength: number;
  recordLength: number;
  fields: VfpFieldDef[];
  /** Active (non-deleted) rows as arrays of values aligned with `userFields(fields)`, prefixed by 1-based `_recno`. */
  rows: (string | number | Uint8Array | null)[][];
  deletedCount: number;
}

/** Convert Julian Day Number (VFP DateTime day part) to YYYY-MM-DD. */
function julianDayToIsoDate(jdn: number): string | null {
  if (jdn <= 0) return null;
  const a = jdn + 32044;
  const b = Math.floor((4 * a + 3) / 146097);
  const c = a - Math.floor((146097 * b) / 4);
  const d = Math.floor((4 * c + 3) / 1461);
  const e = c - Math.floor((1461 * d) / 4);
  const m = Math.floor((5 * e + 2) / 153);
  const day = e - Math.floor((153 * m + 2) / 5) + 1;
  const month = m + 3 - 12 * Math.floor(m / 10);
  const year = 100 * b + d - 4800 + Math.floor(m / 10);
  if (year < 1 || year > 9999) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** Format a 64-bit VFP Currency integer (scaled by 10000) into a canonical decimal string. */
function formatCurrency(raw: bigint): string {
  const neg = raw < 0n;
  const abs = (neg ? -raw : raw).toString().padStart(5, "0");
  const i = abs.length - 4;
  return (neg ? "-" : "") + abs.slice(0, i) + "." + abs.slice(i);
}

/** Find matching `.fpt` memo file (case-insensitive on extension). */
function findMemoFile(dbfPath: string): string | null {
  const base = dbfPath.replace(/\.dbf$/i, "");
  for (const ext of [".fpt", ".FPT", ".Fpt"]) {
    if (existsSync(base + ext)) return base + ext;
  }
  return null;
}

export function readDbfFile(dbfPath: string, options?: { includeDeleted?: boolean; normalizeRomanian?: boolean }): ParsedDbf {
  const buf = readFileSync(dbfPath);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const version = buf[0]!;
  const recordCount = dv.getUint32(4, true);
  const headerLength = dv.getUint16(8, true);
  const recordLength = dv.getUint16(10, true);

  const memoPath = findMemoFile(dbfPath);
  const fpt = memoPath ? readFileSync(memoPath) : null;
  const fptDv = fpt ? new DataView(fpt.buffer, fpt.byteOffset, fpt.byteLength) : null;
  const fptBlockSize = fptDv && fpt!.length >= 8 ? (fptDv.getUint16(6, false) || 64) : 64;

  const allFields: DbfFieldInternal[] = [];
  let pos = 32;
  let recOffset = 1;
  let nullBitCounter = 0;
  let nullFlagsField: DbfFieldInternal | null = null;

  while (pos + 32 <= headerLength && buf[pos] !== 0x0d) {
    let nameEnd = pos;
    while (nameEnd < pos + 11 && buf[nameEnd] !== 0) nameEnd++;
    const name = Buffer.from(buf.subarray(pos, nameEnd)).toString("latin1");
    const type = String.fromCharCode(buf[pos + 11]!);
    const length = buf[pos + 16]!;
    const decimals = buf[pos + 17]!;
    const flags = buf[pos + 18]!;

    const isNullFlags = type === "0" || name.toLowerCase() === "_nullflags";
    // VFP nullable bit: flags & 0x02; Varchar/Varbinary also consume a length bit before null bit if not nullable
    let nullBitIndex = -1;
    if (!isNullFlags && (flags & 0x02) !== 0) {
      if (type === "V" || type === "Q") {
        // Varbinary/Varchar length-flag bit precedes null bit in _NullFlags
        nullBitCounter++;
      }
      nullBitIndex = nullBitCounter++;
    } else if (!isNullFlags && (type === "V" || type === "Q")) {
      nullBitCounter++;
    }

    const fieldDef: DbfFieldInternal = {
      name,
      type,
      length,
      decimals,
      flags,
      offset: recOffset,
      nullBitIndex,
    };
    if (isNullFlags) {
      nullFlagsField = fieldDef;
    } else {
      allFields.push(fieldDef);
    }
    recOffset += length;
    pos += 32;
  }

  const readMemo = (blk: number, binary: boolean): string | Uint8Array | null => {
    if (blk === 0 || !fpt || !fptDv) return binary ? null : "";
    const moff = blk * fptBlockSize;
    if (moff + 8 > fpt.length) return binary ? null : "";
    const mlen = fptDv.getUint32(moff + 4, false);
    if (moff + 8 + mlen > fpt.length) return binary ? null : "";
    const slice = fpt.subarray(moff + 8, moff + 8 + mlen);
    return binary ? new Uint8Array(slice) : decodeCp1250(slice, options?.normalizeRomanian);
  };

  const rows: (string | number | Uint8Array | null)[][] = [];
  let deletedCount = 0;
  const includeDeleted = Boolean(options?.includeDeleted);
  const normRo = Boolean(options?.normalizeRomanian);

  for (let r = 0; r < recordCount; r++) {
    const rStart = headerLength + r * recordLength;
    if (rStart + recordLength > buf.length) break;
    const delFlag = buf[rStart]!;
    if (delFlag === 0x1a) break; // EOF marker
    if (delFlag === 0x2a) {
      deletedCount++;
      if (!includeDeleted) continue;
    }

    const row: (string | number | Uint8Array | null)[] = [r + 1]; // 1-based _recno

    for (const f of allFields) {
      if (nullFlagsField && f.nullBitIndex >= 0) {
        const byteIdx = Math.floor(f.nullBitIndex / 8);
        const bitIdx = f.nullBitIndex % 8;
        if (byteIdx < nullFlagsField.length) {
          const nfByte = buf[rStart + nullFlagsField.offset + byteIdx]!;
          if ((nfByte & (1 << bitIdx)) !== 0) {
            row.push(null);
            continue;
          }
        }
      }

      const fStart = rStart + f.offset;
      const raw = buf.subarray(fStart, fStart + f.length);
      const t = f.type.toUpperCase();

      switch (t) {
        case "C":
        case "V": {
          const s = decodeCp1250(raw, normRo).replace(/\0+$/, "").trimEnd();
          row.push(s);
          break;
        }
        case "M": {
          const blk = f.length === 4 ? dv.getUint32(fStart, true) : Number(Buffer.from(raw).toString("latin1").trim()) || 0;
          const isBin = ((f.flags ?? 0) & 0x04) !== 0;
          row.push(readMemo(blk, isBin));
          break;
        }
        case "G":
        case "W":
        case "Q": {
          if (f.length === 4 && (t === "G" || t === "W")) {
            const blk = dv.getUint32(fStart, true);
            row.push(readMemo(blk, true));
          } else {
            row.push(new Uint8Array(raw));
          }
          break;
        }
        case "I": {
          row.push(dv.getInt32(fStart, true));
          break;
        }
        case "Y": {
          const v = dv.getBigInt64(fStart, true);
          row.push(formatCurrency(v));
          break;
        }
        case "B": {
          row.push(dv.getFloat64(fStart, true));
          break;
        }
        case "N":
        case "F": {
          const s = Buffer.from(raw).toString("latin1").trim();
          if (!s || s === "." || s === "-") {
            row.push(f.decimals === 0 ? 0 : "0." + "0".repeat(f.decimals));
          } else if (f.decimals === 0) {
            const n = Number.parseInt(s, 10);
            row.push(Number.isNaN(n) ? 0 : n);
          } else {
            row.push(s);
          }
          break;
        }
        case "D": {
          const s = Buffer.from(raw).toString("latin1").trim();
          if (s.length === 8 && /^\d{8}$/.test(s) && s !== "00000000") {
            row.push(`${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`);
          } else {
            row.push(null);
          }
          break;
        }
        case "T": {
          const jdn = dv.getInt32(fStart, true);
          const ms = dv.getInt32(fStart + 4, true);
          const isoDate = julianDayToIsoDate(jdn);
          if (!isoDate) {
            row.push(null);
          } else {
            const totalSec = Math.max(0, Math.floor(ms / 1000));
            const hh = String(Math.floor(totalSec / 3600) % 24).padStart(2, "0");
            const mm = String(Math.floor((totalSec % 3600) / 60)).padStart(2, "0");
            const ss = String(totalSec % 60).padStart(2, "0");
            row.push(`${isoDate}T${hh}:${mm}:${ss}`);
          }
          break;
        }
        case "L": {
          const c = String.fromCharCode(raw[0]!).toUpperCase();
          row.push(c === "T" || c === "Y" ? 1 : 0);
          break;
        }
        default: {
          row.push(decodeCp1250(raw, normRo).trimEnd());
        }
      }
    }
    rows.push(row);
  }

  return {
    version,
    recordCount,
    headerLength,
    recordLength,
    fields: allFields.map(({ name, type, length, decimals, flags }) => ({ name, type, length, decimals, flags })),
    rows,
    deletedCount,
  };
}
