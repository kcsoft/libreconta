import type { Database as BunDatabase } from "bun:sqlite";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { hashPassword, verifyPasswordHash } from "./auth.ts";
import { ensureFreetabSchema } from "./company-schema.ts";
import {
  BunSqliteDriver,
  defaultBunSqliteFactory,
  type SqliteDriver,
  type SqliteDriverFactory,
} from "./driver.ts";
import { runCompanyMigrations } from "./migrations.ts";
import { CONFIG_DB_DDL, quoteIdent } from "./schema.ts";

export interface CompanyRecord {
  cod: string;
  nume: string;
  cod_fiscal: string;
  reg_com: string;
  cale: string;
  adresa: string;
  localitate: string;
  judet: string;
  tara: string;
  caen: string;
  iban: string;
  banca: string;
  is_tva: number;
  is_tvai: number;
  preluat: number;
  blocat: number;
  archived?: number;
  has_password?: boolean;
  created_at: string;
}

export interface CreateCompanyInput {
  cod: string;
  nume: string;
  cod_fiscal?: string;
  reg_com?: string;
  adresa?: string;
  localitate?: string;
  judet?: string;
  tara?: string;
  caen?: string;
  iban?: string;
  banca?: string;
  is_tva?: boolean;
  is_tvai?: boolean;
}

export interface UpdateCompanyProfileInput {
  nume?: string;
  cod_fiscal?: string;
  reg_com?: string;
  adresa?: string;
  localitate?: string;
  judet?: string;
  tara?: string;
  caen?: string;
  iban?: string;
  banca?: string;
  is_tva?: boolean;
  is_tvai?: boolean;
}

export interface WorkspaceOptions {
  driverFactory?: SqliteDriverFactory;
  maxOpenCompanies?: number;
}

interface PooledCompanyEntry {
  cod: string;
  driver: SqliteDriver;
  lastUsed: number;
}

/**
 * Multi-company local-first SQLite workspace manager with an LRU connection pool.
 * Layout:
 *   <rootDir>/config.db
 *   <rootDir>/freetab.db
 *   <rootDir>/companies/<COD>/company.db
 */
export class WorkspaceManager {
  readonly rootDir: string;
  readonly configDbPath: string;
  readonly freetabDbPath: string;
  readonly companiesDir: string;
  readonly configDriver: SqliteDriver;
  private readonly driverFactory: SqliteDriverFactory;
  private readonly maxOpenCompanies: number;
  private readonly companyPool = new Map<string, PooledCompanyEntry>();
  private lastOpenedCod: string | null = null;

  constructor(rootDir: string, options?: WorkspaceOptions) {
    this.rootDir = rootDir;
    this.configDbPath = join(rootDir, "config.db");
    this.freetabDbPath = join(rootDir, "freetab.db");
    this.companiesDir = join(rootDir, "companies");
    this.driverFactory = options?.driverFactory ?? defaultBunSqliteFactory;
    this.maxOpenCompanies = Math.max(1, options?.maxOpenCompanies ?? 16);

    mkdirSync(this.rootDir, { recursive: true });
    mkdirSync(this.companiesDir, { recursive: true });

    this.configDriver = this.driverFactory(this.configDbPath);
    this.configDriver.exec("PRAGMA journal_mode = WAL;");
    this.configDriver.exec("PRAGMA synchronous = NORMAL;");
    this.configDriver.exec("PRAGMA foreign_keys = ON;");
    this.configDriver.exec(CONFIG_DB_DDL);
    this.ensureConfigColumns();
    this.configDriver
      .query(`INSERT OR IGNORE INTO app_meta (key, value) VALUES ('schema_version', '2')`)
      .run();

    // Ensure freetab.db exists and has baseline reference + statutory tables so ATTACH + ref.* queries always succeed
    const refDriver = this.driverFactory(this.freetabDbPath);
    refDriver.exec("PRAGMA journal_mode = WAL;");
    ensureFreetabSchema(refDriver);
    refDriver.close();
  }

  /** Backward-compatible handle for callers expecting `workspace.configDb` (`DbHandle`). */
  get configDb(): SqliteDriver {
    return this.configDriver;
  }

  private ensureConfigColumns(): void {
    const cols = new Set(
      this.configDriver
        .query<{ name: string }>(`PRAGMA table_info(firme)`)
        .all()
        .map((c) => c.name.toLowerCase())
    );
    const additions: ReadonlyArray<readonly [string, string]> = [
      ["adresa", "TEXT NOT NULL DEFAULT ''"],
      ["localitate", "TEXT NOT NULL DEFAULT ''"],
      ["judet", "TEXT NOT NULL DEFAULT 'B'"],
      ["tara", "TEXT NOT NULL DEFAULT 'RO'"],
      ["caen", "TEXT NOT NULL DEFAULT ''"],
      ["iban", "TEXT NOT NULL DEFAULT ''"],
      ["banca", "TEXT NOT NULL DEFAULT ''"],
      ["is_tva", "INTEGER NOT NULL DEFAULT 1"],
      ["is_tvai", "INTEGER NOT NULL DEFAULT 0"],
      ["archived", "INTEGER NOT NULL DEFAULT 0"],
      ["password_hash", "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [col, def] of additions) {
      if (!cols.has(col)) {
        this.configDriver.exec(`ALTER TABLE firme ADD COLUMN ${quoteIdent(col)} ${def};`);
      }
    }
  }

  companyDir(cod: string): string {
    return join(this.companiesDir, cod);
  }

  companyDbPath(cod: string): string {
    return join(this.companyDir(cod), "company.db");
  }

  listCompanies(): CompanyRecord[] {
    const rows = this.configDriver.query<CompanyRecord & { password_hash?: string }, []>(`SELECT * FROM firme ORDER BY cod`).all();
    return rows.map(({ password_hash, ...rest }) => ({
      ...rest,
      archived: rest.archived ?? 0,
      has_password: Boolean(password_hash),
    }));
  }

  getCompany(cod: string): CompanyRecord | null {
    const row = this.configDriver
      .query<CompanyRecord & { password_hash?: string }, [string]>(`SELECT * FROM firme WHERE cod = ?`)
      .get(cod);
    if (!row) return null;
    const { password_hash, ...rest } = row;
    return {
      ...rest,
      archived: rest.archived ?? 0,
      has_password: Boolean(password_hash),
    };
  }

  createCompany(input: CreateCompanyInput): CompanyRecord {
    const cod = input.cod.trim().padStart(4, "0");
    mkdirSync(this.companyDir(cod), { recursive: true });
    mkdirSync(join(this.companyDir(cod), "attachments"), { recursive: true });
    mkdirSync(join(this.companyDir(cod), "backups"), { recursive: true });

    this.configDriver
      .query(
        `INSERT INTO firme (
           cod, nume, cod_fiscal, reg_com, cale, adresa, localitate, judet, tara, caen, iban, banca, is_tva, is_tvai
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(cod) DO UPDATE SET
           nume=excluded.nume,
           cod_fiscal=excluded.cod_fiscal,
           reg_com=excluded.reg_com,
           adresa=CASE WHEN excluded.adresa != '' THEN excluded.adresa ELSE firme.adresa END,
           localitate=CASE WHEN excluded.localitate != '' THEN excluded.localitate ELSE firme.localitate END,
           judet=CASE WHEN excluded.judet != '' THEN excluded.judet ELSE firme.judet END,
           tara=CASE WHEN excluded.tara != '' THEN excluded.tara ELSE firme.tara END,
           caen=CASE WHEN excluded.caen != '' THEN excluded.caen ELSE firme.caen END,
           iban=CASE WHEN excluded.iban != '' THEN excluded.iban ELSE firme.iban END,
           banca=CASE WHEN excluded.banca != '' THEN excluded.banca ELSE firme.banca END,
           is_tva=excluded.is_tva,
           is_tvai=excluded.is_tvai`
      )
      .run(
        cod,
        input.nume.trim(),
        (input.cod_fiscal ?? "").trim(),
        (input.reg_com ?? "").trim(),
        cod,
        (input.adresa ?? "").trim(),
        (input.localitate ?? "").trim(),
        (input.judet ?? "B").trim(),
        (input.tara ?? "RO").trim().toUpperCase() || "RO",
        (input.caen ?? "").trim(),
        (input.iban ?? "").replace(/\s+/g, "").toUpperCase(),
        (input.banca ?? "").trim(),
        input.is_tva === false ? 0 : 1,
        input.is_tvai ? 1 : 0
      );

    const dbPath = this.companyDbPath(cod);
    if (!existsSync(dbPath)) {
      const drv = this.driverFactory(dbPath);
      drv.exec("PRAGMA journal_mode = WAL;");
      runCompanyMigrations(drv);
      drv.close();
    }
    return this.getCompany(cod)!;
  }

  updateCompanyProfile(cod: string, patch: UpdateCompanyProfileInput): CompanyRecord {
    const existing = this.getCompany(cod);
    if (!existing) throw new Error(`Company '${cod}' not found in config.db`);
    this.configDriver
      .query(
        `UPDATE firme SET
           nume = ?, cod_fiscal = ?, reg_com = ?, adresa = ?, localitate = ?,
           judet = ?, tara = ?, caen = ?, iban = ?, banca = ?, is_tva = ?, is_tvai = ?
         WHERE cod = ?`
      )
      .run(
        patch.nume?.trim() ?? existing.nume,
        patch.cod_fiscal?.trim() ?? existing.cod_fiscal,
        patch.reg_com?.trim() ?? existing.reg_com,
        patch.adresa?.trim() ?? existing.adresa,
        patch.localitate?.trim() ?? existing.localitate,
        patch.judet?.trim() ?? existing.judet,
        (patch.tara?.trim().toUpperCase() || existing.tara) || "RO",
        patch.caen?.trim() ?? existing.caen,
        patch.iban !== undefined ? patch.iban.replace(/\s+/g, "").toUpperCase() : existing.iban,
        patch.banca?.trim() ?? existing.banca,
        patch.is_tva !== undefined ? (patch.is_tva ? 1 : 0) : existing.is_tva,
        patch.is_tvai !== undefined ? (patch.is_tvai ? 1 : 0) : existing.is_tvai,
        cod
      );
    return this.getCompany(cod)!;
  }

  private evictIfNeeded(): void {
    if (this.companyPool.size < this.maxOpenCompanies) return;
    let oldestKey: string | null = null;
    let oldestTs = Number.POSITIVE_INFINITY;
    for (const [k, entry] of this.companyPool.entries()) {
      if (entry.lastUsed < oldestTs) {
        oldestTs = entry.lastUsed;
        oldestKey = k;
      }
    }
    if (oldestKey) {
      this.closeCompany(oldestKey);
    }
  }

  /**
   * Open (or return pooled) runtime-agnostic `SqliteDriver` for `cod`,
   * with `config.db` attached as `cfg` and `freetab.db` attached as `ref`.
   */
  openCompanyDriver(cod: string): SqliteDriver {
    const rec = this.getCompany(cod);
    if (!rec) throw new Error(`Company '${cod}' not found in config.db`);
    if (rec.blocat) throw new Error(`Company '${cod}' (${rec.nume}) is locked (blocat=1)`);

    const existing = this.companyPool.get(cod);
    if (existing) {
      existing.lastUsed = Date.now();
      this.lastOpenedCod = cod;
      return existing.driver;
    }

    this.evictIfNeeded();

    const dbPath = this.companyDbPath(cod);
    const driver = this.driverFactory(dbPath);
    driver.exec("PRAGMA journal_mode = WAL;");
    driver.exec("PRAGMA synchronous = NORMAL;");
    driver.exec("PRAGMA foreign_keys = ON;");
    driver.exec(`ATTACH DATABASE '${this.configDbPath.replace(/'/g, "''")}' AS cfg;`);
    driver.exec(`ATTACH DATABASE '${this.freetabDbPath.replace(/'/g, "''")}' AS ref;`);

    runCompanyMigrations(driver);
    this.companyPool.set(cod, { cod, driver, lastUsed: Date.now() });
    this.lastOpenedCod = cod;
    return driver;
  }

  /**
   * Open a company's raw `bun:sqlite` Database handle (backward-compatible helper).
   * Prefer `openCompanyDriver(cod)` in application and domain code.
   */
  openCompany(cod: string): BunDatabase {
    const driver = this.openCompanyDriver(cod);
    if (driver instanceof BunSqliteDriver) return driver.raw;
    throw new Error("openCompany() requires BunSqliteDriver; use openCompanyDriver() for custom drivers");
  }

  /** Return list of currently pooled company codes. */
  getOpenCompanyCodes(): string[] {
    return [...this.companyPool.keys()];
  }

  getActiveCompany(): { cod: string; driver: SqliteDriver; db: BunDatabase | null } | null {
    if (!this.lastOpenedCod) return null;
    const entry = this.companyPool.get(this.lastOpenedCod);
    if (!entry) return null;
    return {
      cod: entry.cod,
      driver: entry.driver,
      db: entry.driver instanceof BunSqliteDriver ? entry.driver.raw : null,
    };
  }

  /** Create a timestamped backup copy of a company's SQLite database. */
  backupCompany(cod: string): string {
    const src = this.companyDbPath(cod);
    if (!existsSync(src)) throw new Error(`Company database not found: ${src}`);
    const backupDir = join(this.companyDir(cod), "backups");
    mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const dest = join(backupDir, `company-${cod}-${stamp}.db`);
    const pooled = this.companyPool.get(cod);
    if (pooled) {
      pooled.driver.exec("PRAGMA wal_checkpoint(TRUNCATE);");
    }
    copyFileSync(src, dest);
    return dest;
  }

  archiveCompany(cod: string, archived: boolean): CompanyRecord {
    const existing = this.getCompany(cod);
    if (!existing) throw new Error(`Company '${cod}' not found in config.db`);
    this.configDriver
      .query(`UPDATE firme SET archived = ?, blocat = ? WHERE cod = ?`)
      .run(archived ? 1 : 0, archived ? 1 : 0, cod);
    if (archived) this.closeCompany(cod);
    return this.getCompany(cod)!;
  }

  deleteCompany(cod: string): { deleted: boolean } {
    const existing = this.getCompany(cod);
    if (!existing) throw new Error(`Company '${cod}' not found in config.db`);
    this.closeCompany(cod);
    const res = this.configDriver.query(`DELETE FROM firme WHERE cod = ?`).run(cod);
    const dir = this.companyDir(cod);
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
    return { deleted: res.changes > 0 };
  }

  copyCompany(sourceCod: string, targetCod: string, targetName: string): CompanyRecord {
    const srcRec = this.getCompany(sourceCod);
    if (!srcRec) throw new Error(`Source company '${sourceCod}' not found`);
    const cleanTarget = targetCod.trim().padStart(4, "0");
    if (this.getCompany(cleanTarget)) {
      throw new Error(`Target company '${cleanTarget}' already exists`);
    }
    const pooled = this.companyPool.get(sourceCod);
    if (pooled) pooled.driver.exec("PRAGMA wal_checkpoint(TRUNCATE);");

    const srcDb = this.companyDbPath(sourceCod);
    const destDir = this.companyDir(cleanTarget);
    mkdirSync(destDir, { recursive: true });
    if (existsSync(srcDb)) {
      copyFileSync(srcDb, this.companyDbPath(cleanTarget));
    }
    return this.createCompany({
      cod: cleanTarget,
      nume: targetName.trim() || `${srcRec.nume} (Copie)`,
      cod_fiscal: srcRec.cod_fiscal,
      reg_com: srcRec.reg_com,
      adresa: srcRec.adresa,
      localitate: srcRec.localitate,
      judet: srcRec.judet,
      tara: srcRec.tara,
      caen: srcRec.caen,
      iban: srcRec.iban,
      banca: srcRec.banca,
      is_tva: Boolean(srcRec.is_tva),
      is_tvai: Boolean(srcRec.is_tvai),
    });
  }

  setCompanyPassword(cod: string, password: string): void {
    const existing = this.getCompany(cod);
    if (!existing) throw new Error(`Company '${cod}' not found in config.db`);
    const hash = password ? hashPassword(password) : "";
    this.configDriver.query(`UPDATE firme SET password_hash = ? WHERE cod = ?`).run(hash, cod);
  }

  verifyCompanyPassword(cod: string, password: string): boolean {
    const row = this.configDriver
      .query<{ password_hash: string }, [string]>(`SELECT password_hash FROM firme WHERE cod = ? LIMIT 1`)
      .get(cod);
    if (!row) return false;
    if (!row.password_hash) return true;
    return verifyPasswordHash(password, row.password_hash);
  }

  closeCompany(cod: string): void {
    const entry = this.companyPool.get(cod);
    if (entry) {
      entry.driver.close();
      this.companyPool.delete(cod);
      if (this.lastOpenedCod === cod) {
        this.lastOpenedCod = null;
      }
    }
  }

  closeActiveCompany(): void {
    if (this.lastOpenedCod) {
      this.closeCompany(this.lastOpenedCod);
    }
  }

  close(): void {
    for (const entry of this.companyPool.values()) {
      entry.driver.close();
    }
    this.companyPool.clear();
    this.lastOpenedCod = null;
    this.configDriver.close();
  }
}
