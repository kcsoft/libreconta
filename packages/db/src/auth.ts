import {
  bytesToHex,
  constantTimeEqual,
  hexToBytes,
  pbkdf2Sha256,
  randomHex,
  randomUuid,
} from "./crypto-portable.ts";
import type { DbHandle } from "./driver-types.ts";

export type UserRole = "Admin" | "Utilizator" | "Agent";

export interface UserPermissions {
  dra: boolean;      // Add
  dre: boolean;      // Edit
  drs: boolean;      // Delete
  drval: boolean;    // Validate document
  drdeval: boolean;  // Unvalidate document
  drpl: boolean;     // Payments
  dr1: boolean;
  dr2: boolean;
}

export interface UserRecord {
  cod: string;
  utilizator: string;
  nume: string;
  prenume: string;
  tip: UserRole;
  cod_f: string;
  permissions: UserPermissions;
}

interface RawUserRow {
  cod: string;
  utilizator: string;
  nume: string;
  prenume: string;
  parola_hash: string;
  legacy_parola: string;
  tip: string;
  cod_f: string;
  dra: number;
  dre: number;
  drs: number;
  drval: number;
  drdeval: number;
  drpl: number;
  dr1: number;
  dr2: number;
}

const PBKDF2_ITERS = 100_000;
const PBKDF2_LEN = 32;

export function hashPassword(password: string): string {
  const salt = randomHex(16);
  const dk = bytesToHex(pbkdf2Sha256(password, salt, PBKDF2_ITERS, PBKDF2_LEN));
  return `pbkdf2$${PBKDF2_ITERS}$${salt}$${dk}`;
}

export function verifyPasswordHash(password: string, stored: string): boolean {
  const parts = stored.split("$");
  if (parts.length !== 4 || parts[0] !== "pbkdf2") return false;
  const iters = Number(parts[1]);
  const salt = parts[2]!;
  const expected = hexToBytes(parts[3]!);
  const actual = pbkdf2Sha256(password, salt, iters, expected.length);
  return constantTimeEqual(actual, expected);
}

function toUserRecord(row: RawUserRow): UserRecord {
  return {
    cod: row.cod,
    utilizator: row.utilizator,
    nume: row.nume,
    prenume: row.prenume,
    tip: (row.tip === "Admin" || row.tip === "Agent" ? row.tip : "Utilizator") as UserRole,
    cod_f: row.cod_f,
    permissions: {
      dra: Boolean(row.dra),
      dre: Boolean(row.dre),
      drs: Boolean(row.drs),
      drval: Boolean(row.drval),
      drdeval: Boolean(row.drdeval),
      drpl: Boolean(row.drpl),
      dr1: Boolean(row.dr1),
      dr2: Boolean(row.dr2),
    },
  };
}

export interface SessionRecord {
  token: string;
  user_cod: string;
  expires_at: string;
}

const DEFAULT_SESSION_TTL_SECONDS = 12 * 60 * 60; // 12 hours

/**
 * Authentication & RBAC service over OAMENI, DR_F, and DR_M tables,
 * plus persistent, revocable sessions with TTL in `config.db`.
 */
export class AuthService {
  constructor(private readonly configDb: DbHandle) {}

  /** Ensure default ADMIN user exists. */
  ensureDefaultAdmin(initialPassword = ""): UserRecord {
    const existing = this.configDb
      .query<RawUserRow, []>(`SELECT * FROM oameni WHERE cod = '0001' OR UPPER(utilizator) = 'ADMIN' LIMIT 1`)
      .get();
    if (existing) return toUserRecord(existing);
    return this.createUser({
      cod: "0001",
      utilizator: "ADMIN",
      password: initialPassword,
      tip: "Admin",
    });
  }

  createUser(input: {
    cod: string;
    utilizator: string;
    password: string;
    nume?: string;
    prenume?: string;
    tip?: UserRole;
    permissions?: Partial<UserPermissions>;
  }): UserRecord {
    const p = input.permissions ?? {};
    const hash = hashPassword(input.password);
    this.configDb
      .query(
        `INSERT INTO oameni (cod, utilizator, nume, prenume, parola_hash, tip, dra, dre, drs, drval, drdeval, drpl, dr1, dr2)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.cod.padStart(4, "0"),
        input.utilizator.trim(),
        input.nume ?? "",
        input.prenume ?? "",
        hash,
        input.tip ?? "Utilizator",
        p.dra === false ? 0 : 1,
        p.dre === false ? 0 : 1,
        p.drs === false ? 0 : 1,
        p.drval === false ? 0 : 1,
        p.drdeval === false ? 0 : 1,
        p.drpl === false ? 0 : 1,
        p.dr1 === false ? 0 : 1,
        p.dr2 === false ? 0 : 1
      );
    return this.getUserByUsername(input.utilizator)!;
  }

  getUserByUsername(username: string): UserRecord | null {
    const row = this.configDb
      .query<RawUserRow, [string]>(`SELECT * FROM oameni WHERE utilizator = ? COLLATE NOCASE`)
      .get(username.trim());
    return row ? toUserRecord(row) : null;
  }

  getUserByCod(cod: string): UserRecord | null {
    const row = this.configDb
      .query<RawUserRow, [string]>(`SELECT * FROM oameni WHERE cod = ? LIMIT 1`)
      .get(cod.trim());
    return row ? toUserRecord(row) : null;
  }

  createSession(userCod: string, ttlSeconds = DEFAULT_SESSION_TTL_SECONDS): SessionRecord {
    this.revokeExpiredSessions();
    const token = randomUuid();
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    this.configDb
      .query(`INSERT INTO sessions (token, user_cod, expires_at) VALUES (?, ?, ?)`)
      .run(token, userCod, expiresAt);
    return { token, user_cod: userCod, expires_at: expiresAt };
  }

  /**
   * Resolve a session token to a LIVE UserRecord from `oameni` so RBAC permission changes
   * take effect immediately and expired sessions are rejected.
   */
  resolveSession(token: string): UserRecord | null {
    if (!token) return null;
    const sess = this.configDb
      .query<{ user_cod: string; expires_at: string }, [string]>(
        `SELECT user_cod, expires_at FROM sessions WHERE token = ? LIMIT 1`
      )
      .get(token);
    if (!sess) return null;
    if (Date.parse(sess.expires_at) <= Date.now()) {
      this.revokeSession(token);
      return null;
    }
    return this.getUserByCod(sess.user_cod);
  }

  revokeSession(token: string): void {
    this.configDb.query(`DELETE FROM sessions WHERE token = ?`).run(token);
  }

  revokeExpiredSessions(): void {
    this.configDb.query(`DELETE FROM sessions WHERE expires_at <= ?`).run(new Date().toISOString());
  }

  /**
   * Authenticate a user. Supports both modern PBKDF2 hashes and legacy `#`-padded passwords
   * (automatically upgrading legacy passwords to PBKDF2 on first successful login).
   */
  authenticate(username: string, password: string): UserRecord | null {
    const row = this.configDb
      .query<RawUserRow, [string]>(`SELECT * FROM oameni WHERE utilizator = ? COLLATE NOCASE`)
      .get(username.trim());
    if (!row) return null;

    if (row.parola_hash) {
      return verifyPasswordHash(password, row.parola_hash) ? toUserRecord(row) : null;
    }
    // Legacy OAMENI password: right-padded with '#' to 20 chars
    const legacyClean = row.legacy_parola.replace(/#+$/, "");
    if (password === legacyClean) {
      this.configDb
        .query(`UPDATE oameni SET parola_hash = ?, legacy_parola = '' WHERE cod = ?`)
        .run(hashPassword(password), row.cod);
      return toUserRecord(row);
    }
    return null;
  }

  grantCompanyAccess(userCod: string, companyCod: string): void {
    this.configDb
      .query(`INSERT OR IGNORE INTO dr_f (cod_om, cod_f) VALUES (?, ?)`)
      .run(userCod, companyCod);
  }

  canAccessCompany(user: UserRecord, companyCod: string): boolean {
    if (user.tip === "Admin") return true;
    const hit = this.configDb
      .query<{ ok: number }, [string, string]>(`SELECT 1 as ok FROM dr_f WHERE cod_om = ? AND cod_f = ?`)
      .get(user.cod, companyCod);
    return Boolean(hit);
  }

  hasPermission(user: UserRecord, perm: keyof UserPermissions): boolean {
    if (user.tip === "Admin") return true;
    return user.permissions[perm];
  }

  listUsers(): UserRecord[] {
    const rows = this.configDb
      .query<RawUserRow, []>(`SELECT * FROM oameni ORDER BY cod`)
      .all();
    return rows.map(toUserRecord);
  }

  nextUserCode(): string {
    const rows = this.configDb.query<{ cod: string }, []>(`SELECT cod FROM oameni`).all();
    let max = 0;
    for (const r of rows) {
      const n = Number.parseInt(r.cod, 10);
      if (!Number.isNaN(n) && n > max) max = n;
    }
    return String(max + 1).padStart(4, "0");
  }

  updateUser(
    cod: string,
    patch: {
      utilizator?: string;
      nume?: string;
      prenume?: string;
      tip?: UserRole;
      password?: string;
      permissions?: Partial<UserPermissions>;
    }
  ): UserRecord {
    const existing = this.configDb
      .query<RawUserRow, [string]>(`SELECT * FROM oameni WHERE cod = ? LIMIT 1`)
      .get(cod.trim());
    if (!existing) throw new Error(`User '${cod}' not found`);
    const p = patch.permissions ?? {};
    const nextHash =
      patch.password !== undefined ? hashPassword(patch.password) : existing.parola_hash;
    this.configDb
      .query(
        `UPDATE oameni
         SET utilizator = ?, nume = ?, prenume = ?, tip = ?, parola_hash = ?,
             dra = ?, dre = ?, drs = ?, drval = ?, drdeval = ?, drpl = ?, dr1 = ?, dr2 = ?
         WHERE cod = ?`
      )
      .run(
        patch.utilizator?.trim() || existing.utilizator,
        patch.nume !== undefined ? patch.nume.trim() : existing.nume,
        patch.prenume !== undefined ? patch.prenume.trim() : existing.prenume,
        patch.tip ?? existing.tip,
        nextHash,
        p.dra !== undefined ? (p.dra ? 1 : 0) : existing.dra,
        p.dre !== undefined ? (p.dre ? 1 : 0) : existing.dre,
        p.drs !== undefined ? (p.drs ? 1 : 0) : existing.drs,
        p.drval !== undefined ? (p.drval ? 1 : 0) : existing.drval,
        p.drdeval !== undefined ? (p.drdeval ? 1 : 0) : existing.drdeval,
        p.drpl !== undefined ? (p.drpl ? 1 : 0) : existing.drpl,
        p.dr1 !== undefined ? (p.dr1 ? 1 : 0) : existing.dr1,
        p.dr2 !== undefined ? (p.dr2 ? 1 : 0) : existing.dr2,
        existing.cod
      );
    return this.getUserByCod(existing.cod)!;
  }

  deleteUser(cod: string): { deleted: boolean } {
    const clean = cod.trim();
    if (clean === "0001") {
      throw new Error("Default ADMIN user (0001) cannot be deleted");
    }
    const res = this.configDb.query(`DELETE FROM oameni WHERE cod = ?`).run(clean);
    return { deleted: res.changes > 0 };
  }

  listUserCompanies(userCod: string): string[] {
    return this.configDb
      .query<{ cod_f: string }, [string]>(`SELECT cod_f FROM dr_f WHERE cod_om = ? ORDER BY cod_f`)
      .all(userCod.trim())
      .map((r) => r.cod_f);
  }

  setUserCompanies(userCod: string, companyCodes: string[]): string[] {
    const clean = userCod.trim();
    const tx = this.configDb.transaction(() => {
      this.configDb.query(`DELETE FROM dr_f WHERE cod_om = ?`).run(clean);
      for (const c of companyCodes) {
        this.configDb
          .query(`INSERT OR IGNORE INTO dr_f (cod_om, cod_f) VALUES (?, ?)`)
          .run(clean, c.trim());
      }
    });
    tx();
    return this.listUserCompanies(clean);
  }
}
