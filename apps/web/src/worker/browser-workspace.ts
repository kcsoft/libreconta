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

export type BrowserStorageMode = "tauri-fs" | "opfs" | "indexeddb" | "memory";

/**
 * Pluggable native disk persistence backend (backed by Tauri Rust filesystem commands
 * in single-binary desktop mode). Stores real `.db` files in the OS app data folder.
 */
export interface NativeDiskBackend {
  listDbs(): Promise<string[]>;
  readDb(key: string): Promise<Uint8Array>;
  writeDb(key: string, bytes: Uint8Array): Promise<void>;
  deleteDb(key: string): Promise<boolean>;
  writeBackup(filename: string, bytes: Uint8Array): Promise<string>;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Runtime-agnostic `WorkspaceLike` backed by `@sqlite.org/sqlite-wasm`.
 * Persistence tiers:
 *  1. `tauri-fs`: Real `.db` files on disk in the OS AppData folder via Tauri binary IPC (single-binary desktop)
 *  2. `opfs`: OPFS `opfs-sahpool` VFS (fast static browser mode, zero COOP/COEP headers)
 *  3. `indexeddb`: IndexedDB binary blob persistence (`libreconta-sqlite-v1`) when OPFS is unavailable
 *  4. `memory`: Pure `:memory:` fallback only if all persistent stores are unavailable
 */
export class BrowserWorkspaceManager implements WorkspaceLike {
  readonly configDriver: SqliteWasmDriver;
  readonly storageMode: BrowserStorageMode;
  readonly persistent: boolean;
  private readonly companyPool = new Map<string, SqliteWasmDriver>();
  private readonly pendingWrites = new Set<string>();
  private readonly pendingDeletes = new Set<string>();
  private lastBackupArtifact: BrowserBackupArtifact | null = null;
  private pendingDiskBackup: BrowserBackupArtifact | null = null;

  private constructor(
    private readonly sqlite3: Sqlite3Static,
    private readonly diskBackend: NativeDiskBackend | null,
    private readonly poolUtil: SAHPoolUtil | null,
    private readonly idbStore: IdbBlobStore | null,
    private readonly blobCache: Map<string, Uint8Array>
  ) {
    this.storageMode = diskBackend
      ? "tauri-fs"
      : poolUtil
        ? "opfs"
        : idbStore
          ? "indexeddb"
          : "memory";
    this.persistent = this.storageMode !== "memory";

    const hadConfig = (this.blobCache.get("/config.db")?.byteLength ?? 0) > 0;
    this.configDriver = this.openRawDb("/config.db");
    this.configDriver.exec("PRAGMA foreign_keys = ON;");
    this.configDriver.exec(CONFIG_DB_DDL);
    this.ensureConfigColumns();
    this.configDriver
      .query(`INSERT OR IGNORE INTO app_meta (key, value) VALUES ('schema_version', '2')`)
      .run();
    if (hadConfig) {
      // Schema bootstrap uses IF NOT EXISTS; only flush if actually modified or brand-new
      this.configDriver.markClean();
    } else {
      this.configDriver.markDirty();
    }

    const hadFreetab = (this.blobCache.get("/freetab.db")?.byteLength ?? 0) > 0;
    const refDriver = this.openRawDb("/freetab.db");
    ensureFreetabSchema(refDriver);
    if (!this.poolUtil) {
      this.blobCache.set("/freetab.db", refDriver.exportBytes());
      if (!hadFreetab) {
        this.pendingWrites.add("/freetab.db");
      }
    }
    refDriver.close();
  }

  static async create(options?: {
    diskBackend?: NativeDiskBackend;
    wasmBinary?: ArrayBuffer | Uint8Array;
  }): Promise<BrowserWorkspaceManager> {
    const initSqlite = sqlite3InitModule as (cfg?: Record<string, unknown>) => Promise<Sqlite3Static>;
    const sqlite3 = await initSqlite(
      options?.wasmBinary ? { wasmBinary: options.wasmBinary } : undefined
    );
    const diskBackend = options?.diskBackend ?? null;

    // 1. Desktop single-binary mode: load real SQLite `.db` files from OS AppData folder via Tauri
    if (diskBackend) {
      const blobCache = new Map<string, Uint8Array>();
      const keys = await diskBackend.listDbs();
      await Promise.all(
        keys.map(async (key) => {
          const bytes = await diskBackend.readDb(key);
          if (bytes.byteLength > 0) {
            blobCache.set(key, bytes);
          }
        })
      );
      const ws = new BrowserWorkspaceManager(sqlite3, diskBackend, null, null, blobCache);
      await ws.persistIfNeeded();
      return ws;
    }

    // 2. Static browser mode: try OPFS SAHPool (with short retries on page reload lock contention)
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

    // 3. If OPFS unavailable, load persisted SQLite files from IndexedDB
    let idbStore: IdbBlobStore | null = null;
    let blobCache = new Map<string, Uint8Array>();
    if (!poolUtil) {
      idbStore = await IdbBlobStore.open();
      if (idbStore) {
        try {
          blobCache = await idbStore.loadAll();
        } catch (err) {
          console.warn("[LibreConta] Failed to load IndexedDB cache:", err);
        }
      }
    }

    const ws = new BrowserWorkspaceManager(sqlite3, null, poolUtil, idbStore, blobCache);
    await ws.persistIfNeeded();
    return ws;
  }

  private deserializeInto(db: Database, schema: string, bytes: Uint8Array): void {
    if (bytes.byteLength === 0) return;
    // SQLite `:memory:` cannot open WAL-mode databases (header bytes 18 & 19 == 2 -> SQLITE_CANTOPEN).
    // Normalize WAL header version bytes to rollback journal mode (1) on a copy before deserializing.
    let buf = bytes;
    if (buf.byteLength >= 100 && (buf[18] === 2 || buf[19] === 2)) {
      buf = new Uint8Array(bytes);
      buf[18] = 1;
      buf[19] = 1;
    }
    const p = this.sqlite3.wasm.allocFromTypedArray(buf);
    const flags =
      this.sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE |
      this.sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE;
    const rc = this.sqlite3.capi.sqlite3_deserialize(
      db.pointer!,
      schema,
      p,
      buf.byteLength,
      buf.byteLength,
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
      db = new this.sqlite3.oo1.DB(":memory:", "c");
      const saved = this.blobCache.get(filename);
      if (saved && saved.byteLength > 0) {
        this.deserializeInto(db, "main", saved);
      }
    }
    return new SqliteWasmDriver(db, this.sqlite3);
  }

  /** Ensure a company DB file is loaded into `blobCache` on demand (in case it wasn't preloaded). */
  async ensureCompanyLoaded(cod: string): Promise<void> {
    if (!this.diskBackend || !cod) return;
    const clean = cod.trim();
    if (!clean) return;
    const key = `/company-${clean}.db`;
    if (this.companyPool.has(clean) || this.blobCache.has(key)) return;
    const bytes = await this.diskBackend.readDb(key);
    if (bytes.byteLength > 0) {
      this.blobCache.set(key, bytes);
    }
  }

  /** Flush only dirty SQLite databases (and pending deletes) to Tauri disk or IndexedDB. */
  async persistIfNeeded(): Promise<void> {
    if (this.storageMode === "opfs" || this.storageMode === "memory") return;

    const dirtyEntries: Array<readonly [string, Uint8Array]> = [];

    if (this.configDriver.isDirty() || this.pendingWrites.has("/config.db")) {
      const cfgBytes = this.configDriver.exportBytes();
      this.blobCache.set("/config.db", cfgBytes);
      dirtyEntries.push(["/config.db", cfgBytes]);
      this.configDriver.markClean();
      this.pendingWrites.delete("/config.db");
    }

    for (const [cod, drv] of this.companyPool.entries()) {
      const key = `/company-${cod}.db`;
      if (drv.isDirty() || this.pendingWrites.has(key)) {
        const bytes = drv.exportBytes();
        this.blobCache.set(key, bytes);
        dirtyEntries.push([key, bytes]);
        drv.markClean();
        this.pendingWrites.delete(key);
      }
    }

    for (const key of Array.from(this.pendingWrites)) {
      const cached = this.blobCache.get(key);
      if (cached) {
        dirtyEntries.push([key, cached]);
      }
      this.pendingWrites.delete(key);
    }

    if (this.diskBackend) {
      for (const delKey of Array.from(this.pendingDeletes)) {
        await this.diskBackend.deleteDb(delKey);
        this.pendingDeletes.delete(delKey);
      }
      for (const [key, bytes] of dirtyEntries) {
        await this.diskBackend.writeDb(key, bytes);
      }
      return;
    }

    if (this.storageMode === "indexeddb" && this.idbStore && dirtyEntries.length > 0) {
      await this.idbStore.saveBatch(dirtyEntries);
    }
  }

  /** Write queued backup artifact to native disk when running in Tauri desktop mode. */
  async flushDiskBackup(): Promise<string | null> {
    if (!this.diskBackend || !this.pendingDiskBackup) return null;
    const art = this.pendingDiskBackup;
    this.pendingDiskBackup = null;
    return await this.diskBackend.writeBackup(art.filename, art.bytes);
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
    const rows = this.configDriver
      .query<CompanyRecord & { password_hash?: string }, []>(`SELECT * FROM firme ORDER BY cod`)
      .all();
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
    this.pendingDeletes.delete(`/company-${cod}.db`);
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

    const drv = this.openCompanyDriver(cod) as SqliteWasmDriver;
    drv.markDirty();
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

    const key = `/company-${cod}.db`;
    const hadCompanyBytes = (this.blobCache.get(key)?.byteLength ?? 0) > 0;
    const drv = this.openRawDb(key);
    drv.exec("PRAGMA foreign_keys = ON;");
    if (this.poolUtil) {
      drv.exec(`ATTACH DATABASE '/freetab.db' AS ref;`);
    } else {
      drv.exec(`ATTACH DATABASE ':memory:' AS ref;`);
      const refBytes = this.blobCache.get("/freetab.db");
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

    const userVerBefore =
      drv.query<{ user_version: number }>(`PRAGMA user_version`).get()?.user_version ?? 0;
    runCompanyMigrations(drv);
    const userVerAfter =
      drv.query<{ user_version: number }>(`PRAGMA user_version`).get()?.user_version ?? 0;
    if (hadCompanyBytes && userVerBefore === userVerAfter) {
      drv.markClean();
    } else {
      drv.markDirty();
    }

    this.companyPool.set(cod, drv);
    return drv;
  }

  backupCompany(cod: string): string {
    const drv = this.openCompanyDriver(cod) as SqliteWasmDriver;
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const filename = `company-${cod}-${stamp}.db`;
    const bytes = drv.exportBytes();
    if (this.diskBackend) {
      this.pendingDiskBackup = { filename, bytes };
      return `backups/${filename}`;
    }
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
    const key = `/company-${cod}.db`;
    this.blobCache.delete(key);
    this.pendingWrites.delete(key);
    this.pendingDeletes.add(key);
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
    const targetKey = `/company-${cleanTarget}.db`;
    if (!this.poolUtil) {
      this.blobCache.set(targetKey, bytes);
      this.pendingWrites.add(targetKey);
    }
    const created = this.createCompany({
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
    if (this.poolUtil) {
      const dstDrv = this.openCompanyDriver(cleanTarget) as SqliteWasmDriver;
      this.deserializeInto(dstDrv.raw, "main", bytes);
    }
    return created;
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
