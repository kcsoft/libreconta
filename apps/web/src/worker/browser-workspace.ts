import sqlite3InitModule, { type Database, type SAHPoolUtil, type Sqlite3Static } from "@sqlite.org/sqlite-wasm";
import {
  CONFIG_DB_DDL,
  ensureFreetabSchema,
  hashPassword,
  quoteIdent,
  runCompanyMigrations,
  verifyPasswordHash,
  type CompanyRecord,
  type CreateCompanyInput,
  type SqliteDriver,
  type UpdateCompanyProfileInput,
  type WorkspaceLike,
} from "@libreconta/db/browser";
import { IdbBlobStore } from "./idb-store.ts";
import { SqliteWasmDriver } from "./sqlite-wasm-driver.ts";

export interface BrowserBackupArtifact {
  filename: string;
  bytes: Uint8Array;
}

export type BrowserStorageMode = "opfs" | "indexeddb" | "memory";

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Browser-native `WorkspaceLike` backed by `@sqlite.org/sqlite-wasm`.
 * Persistence tiers:
 *  1. OPFS `opfs-sahpool` VFS (fast, zero COOP/COEP headers, retried on reload lock contention)
 *  2. IndexedDB binary blob persistence (`libreconta-sqlite-v1`) when OPFS is unavailable
 *  3. Pure `:memory:` fallback only if both OPFS and IndexedDB are blocked
 */
export class BrowserWorkspaceManager implements WorkspaceLike {
  readonly configDriver: SqliteWasmDriver;
  readonly storageMode: BrowserStorageMode;
  readonly persistent: boolean;
  private readonly companyPool = new Map<string, SqliteWasmDriver>();
  private lastBackupArtifact: BrowserBackupArtifact | null = null;

  private constructor(
    private readonly sqlite3: Sqlite3Static,
    private readonly poolUtil: SAHPoolUtil | null,
    private readonly idbStore: IdbBlobStore | null,
    private readonly idbCache: Map<string, Uint8Array>
  ) {
    this.storageMode = poolUtil ? "opfs" : idbStore ? "indexeddb" : "memory";
    this.persistent = this.storageMode !== "memory";

    this.configDriver = this.openRawDb("/config.db");
    this.configDriver.exec("PRAGMA foreign_keys = ON;");
    this.configDriver.exec(CONFIG_DB_DDL);
    this.ensureConfigColumns();
    this.configDriver
      .query(`INSERT OR IGNORE INTO app_meta (key, value) VALUES ('schema_version', '2')`)
      .run();

    const refDriver = this.openRawDb("/freetab.db");
    ensureFreetabSchema(refDriver);
    if (!this.poolUtil && this.idbStore) {
      this.idbCache.set("/freetab.db", refDriver.exportBytes());
    }
    refDriver.close();
  }

  static async create(): Promise<BrowserWorkspaceManager> {
    const sqlite3 = await sqlite3InitModule();

    // 1. Try OPFS SAHPool (with short retries in case a fast page refresh is still releasing locks)
    let poolUtil: SAHPoolUtil | null = null;
    if (typeof sqlite3.installOpfsSAHPoolVfs === "function") {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          poolUtil = await sqlite3.installOpfsSAHPoolVfs({
            name: "libreconta-opfs",
            directory: "/libreconta-data",
            initialCapacity: 12,
          });
          break;
        } catch (err) {
          if (attempt < 2) {
            await sleep(150);
          } else {
            console.warn("[LibreConta] OPFS SAHPool unavailable, falling back to IndexedDB:", err);
          }
        }
      }
    }

    // 2. If OPFS unavailable, load persisted SQLite files from IndexedDB
    let idbStore: IdbBlobStore | null = null;
    let idbCache = new Map<string, Uint8Array>();
    if (!poolUtil) {
      idbStore = await IdbBlobStore.open();
      if (idbStore) {
        try {
          idbCache = await idbStore.loadAll();
        } catch (err) {
          console.warn("[LibreConta] Failed to load IndexedDB cache:", err);
        }
      }
    }

    const ws = new BrowserWorkspaceManager(sqlite3, poolUtil, idbStore, idbCache);
    await ws.persistIfNeeded();
    return ws;
  }

  private deserializeInto(db: Database, schema: string, bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    const p = this.sqlite3.wasm.allocFromTypedArray(bytes);
    const flags =
      this.sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE |
      this.sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE;
    const rc = this.sqlite3.capi.sqlite3_deserialize(
      db.pointer!,
      schema,
      p,
      bytes.byteLength,
      bytes.byteLength,
      flags
    );
    if (rc !== 0) {
      throw new Error(`sqlite3_deserialize(${schema}) failed with code ${rc}`);
    }
  }

  private openRawDb(filename: string): SqliteWasmDriver {
    let db: Database;
    if (this.poolUtil) {
      db = new this.poolUtil.OpfsSAHPoolDb(filename);
    } else {
      db = new this.sqlite3.oo1.DB(":memory:", "ct");
      const saved = this.idbCache.get(filename);
      if (saved && saved.byteLength > 0) {
        this.deserializeInto(db, "main", saved);
      }
    }
    return new SqliteWasmDriver(db, this.sqlite3);
  }

  /** Flush open SQLite databases to IndexedDB when running in `indexeddb` persistence mode. */
  async persistIfNeeded(): Promise<void> {
    if (this.storageMode !== "indexeddb" || !this.idbStore) return;
    const batch: Array<readonly [string, Uint8Array]> = [];

    const cfgBytes = this.configDriver.exportBytes();
    this.idbCache.set("/config.db", cfgBytes);
    batch.push(["/config.db", cfgBytes]);

    let capturedRef = false;
    for (const [cod, drv] of this.companyPool.entries()) {
      const key = `/company-${cod}.db`;
      const bytes = drv.exportBytes();
      this.idbCache.set(key, bytes);
      batch.push([key, bytes]);

      if (!capturedRef) {
        try {
          const refBytes = this.sqlite3.capi.sqlite3_js_db_export(drv.raw, "ref");
          this.idbCache.set("/freetab.db", refBytes);
          batch.push(["/freetab.db", refBytes]);
          capturedRef = true;
        } catch {
          // ignore if ref not attached
        }
      }
    }

    if (!capturedRef) {
      const cachedRef = this.idbCache.get("/freetab.db");
      if (cachedRef) batch.push(["/freetab.db", cachedRef]);
    }

    await this.idbStore.saveBatch(batch);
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

    // Bootstrap schema immediately
    this.openCompanyDriver(cod);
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

  openCompanyDriver(cod: string): SqliteDriver {
    const rec = this.getCompany(cod);
    if (!rec) throw new Error(`Company '${cod}' not found in config.db`);
    if (rec.blocat) throw new Error(`Company '${cod}' (${rec.nume}) is locked (blocat=1)`);

    const existing = this.companyPool.get(cod);
    if (existing) return existing;

    const drv = this.openRawDb(`/company-${cod}.db`);
    drv.exec("PRAGMA foreign_keys = ON;");
    if (this.poolUtil) {
      drv.exec(`ATTACH DATABASE '/freetab.db' AS ref;`);
    } else {
      drv.exec(`ATTACH DATABASE ':memory:' AS ref;`);
      const refBytes = this.idbCache.get("/freetab.db");
      if (refBytes && refBytes.byteLength > 0) {
        this.deserializeInto(drv.raw, "ref", refBytes);
      } else {
        drv.exec(`
          CREATE TABLE IF NOT EXISTS ref.pcsc (_recno INTEGER PRIMARY KEY AUTOINCREMENT, cont TEXT NOT NULL DEFAULT '', denumire TEXT NOT NULL DEFAULT '', tip TEXT NOT NULL DEFAULT 'B');
          CREATE TABLE IF NOT EXISTS ref.judete (_recno INTEGER PRIMARY KEY AUTOINCREMENT, cod TEXT NOT NULL DEFAULT '', denjud TEXT NOT NULL DEFAULT '', oasp TEXT NOT NULL DEFAULT '');
          CREATE TABLE IF NOT EXISTS ref.valute (_recno INTEGER PRIMARY KEY AUTOINCREMENT, cod TEXT NOT NULL DEFAULT '', denumire TEXT NOT NULL DEFAULT '', curs_an TEXT NOT NULL DEFAULT '1.0000');
          CREATE TABLE IF NOT EXISTS ref.um (_recno INTEGER PRIMARY KEY AUTOINCREMENT, cod TEXT NOT NULL DEFAULT '', cod_ro TEXT NOT NULL DEFAULT '', denumire TEXT NOT NULL DEFAULT '');
          CREATE TABLE IF NOT EXISTS ref.statutory_vat_rates (code TEXT PRIMARY KEY, rate_percent TEXT NOT NULL, label TEXT NOT NULL, valid_from TEXT NOT NULL, valid_to TEXT NOT NULL DEFAULT '');
          CREATE TABLE IF NOT EXISTS ref.statutory_payroll_rates (valid_from TEXT PRIMARY KEY, valid_to TEXT NOT NULL DEFAULT '', min_wage INTEGER NOT NULL, min_wage_tax_free INTEGER NOT NULL, cas_rate TEXT NOT NULL, cass_rate TEXT NOT NULL, income_tax_rate TEXT NOT NULL, cam_rate TEXT NOT NULL);
        `);
        drv.exec(`
          INSERT OR IGNORE INTO ref.valute (cod, denumire, curs_an) VALUES ('RON','Leu românesc','1.0000'),('EUR','Euro','4.9770'),('USD','Dolar SUA','4.6500');
          INSERT OR IGNORE INTO ref.um (cod, cod_ro, denumire) VALUES ('H87','BUC','Bucată'),('KGM','KG','Kilogram'),('HUR','ORE','Oră');
          INSERT OR IGNORE INTO ref.statutory_vat_rates VALUES
            ('STD_21','21','Cota standard 21% (Legea 141/2025)','2025-08-01',''),
            ('RED_11','11','Cota redusa 11% (Legea 141/2025)','2025-08-01',''),
            ('EXEMPT_0','0','Scutit / Neimpozabil 0%','2017-01-01',''),
            ('STD_19','19','Cota standard 19% (istoric)','2017-01-01','2025-07-31'),
            ('RED_9','9','Cota redusa 9% (istoric)','2017-01-01','2025-07-31'),
            ('RED_5','5','Cota redusa 5% (istoric)','2017-01-01','2025-07-31');
          INSERT OR IGNORE INTO ref.statutory_payroll_rates VALUES ('2025-01-01','',4050,300,'0.25','0.10','0.10','0.0225');
        `);
      }
    }

    runCompanyMigrations(drv);
    this.companyPool.set(cod, drv);
    return drv;
  }

  backupCompany(cod: string): string {
    const drv = this.openCompanyDriver(cod) as SqliteWasmDriver;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `company-${cod}-${stamp}.db`;
    const bytes = drv.exportBytes();
    this.lastBackupArtifact = { filename, bytes };
    return `download://${filename}`;
  }

  archiveCompany(cod: string, archived: boolean): CompanyRecord {
    const existing = this.getCompany(cod);
    if (!existing) throw new Error(`Company '${cod}' not found in config.db`);
    this.configDriver
      .query(`UPDATE firme SET archived = ?, blocat = ? WHERE cod = ?`)
      .run(archived ? 1 : 0, archived ? 1 : 0, cod);
    if (archived) {
      const drv = this.companyPool.get(cod);
      if (drv) {
        drv.close();
        this.companyPool.delete(cod);
      }
    }
    return this.getCompany(cod)!;
  }

  deleteCompany(cod: string): { deleted: boolean } {
    const existing = this.getCompany(cod);
    if (!existing) throw new Error(`Company '${cod}' not found in config.db`);
    const drv = this.companyPool.get(cod);
    if (drv) {
      drv.close();
      this.companyPool.delete(cod);
    }
    const res = this.configDriver.query(`DELETE FROM firme WHERE cod = ?`).run(cod);
    this.idbCache.delete(`/company-${cod}.db`);
    return { deleted: res.changes > 0 };
  }

  copyCompany(sourceCod: string, targetCod: string, targetName: string): CompanyRecord {
    const srcRec = this.getCompany(sourceCod);
    if (!srcRec) throw new Error(`Source company '${sourceCod}' not found`);
    const cleanTarget = targetCod.trim().padStart(4, "0");
    if (this.getCompany(cleanTarget)) {
      throw new Error(`Target company '${cleanTarget}' already exists`);
    }
    const srcDrv = this.openCompanyDriver(sourceCod) as SqliteWasmDriver;
    const bytes = srcDrv.exportBytes();
    if (!this.poolUtil) {
      this.idbCache.set(`/company-${cleanTarget}.db`, bytes);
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

  consumeLastBackupArtifact(): BrowserBackupArtifact | null {
    const art = this.lastBackupArtifact;
    this.lastBackupArtifact = null;
    return art;
  }

  close(): void {
    for (const d of this.companyPool.values()) d.close();
    this.companyPool.clear();
    this.configDriver.close();
    this.idbStore?.close();
  }
}
