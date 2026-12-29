import { Decimal } from "@libreconta/shared";
import { ensureBaseCompanySchema } from "./company-schema.ts";
import type { SqliteDriver } from "./driver-types.ts";
import { quoteIdent } from "./schema.ts";

interface Migration {
  version: number;
  name: string;
  up: (db: SqliteDriver) => void;
}

function tableExists(db: SqliteDriver, table: string): boolean {
  const r = db
    .query<{ ok: number }>(`SELECT 1 as ok FROM sqlite_master WHERE type = 'table' AND LOWER(name) = LOWER(?) LIMIT 1`)
    .get(table);
  return Boolean(r);
}

function hasColumn(db: SqliteDriver, table: string, column: string): boolean {
  if (!tableExists(db, table)) return false;
  const cols = db.query<{ name: string }>(`PRAGMA table_info(${quoteIdent(table)})`).all();
  return cols.some((c) => c.name.toLowerCase() === column.toLowerCase());
}

/** Add an INTEGER minor-unit column if missing, and backfill it losslessly from an existing TEXT decimal column. */
function ensureScaledColumn(
  db: SqliteDriver,
  table: string,
  intCol: string,
  srcTextCol: string,
  scale: number
): void {
  if (!tableExists(db, table)) return;
  if (hasColumn(db, table, intCol)) return;

  db.exec(`ALTER TABLE ${quoteIdent(table)} ADD COLUMN ${quoteIdent(intCol)} INTEGER NOT NULL DEFAULT 0;`);

  if (!hasColumn(db, table, srcTextCol)) return;
  const rows = db
    .query<{ _recno: number; val: string | number | null }>(
      `SELECT "_recno", ${quoteIdent(srcTextCol)} as val FROM ${quoteIdent(table)} WHERE ${quoteIdent(srcTextCol)} IS NOT NULL`
    )
    .all();
  if (rows.length === 0) return;

  const upd = db.prepare(`UPDATE ${quoteIdent(table)} SET ${quoteIdent(intCol)} = ? WHERE "_recno" = ?`);
  for (const r of rows) {
    if (r.val === null || r.val === "") continue;
    const units = Decimal.from(String(r.val)).toMinorUnits(scale);
    if (units !== 0) upd.run(units, r._recno);
  }
}

function ensureColumn(db: SqliteDriver, table: string, col: string, defSql: string): void {
  if (!tableExists(db, table) || hasColumn(db, table, col)) return;
  db.exec(`ALTER TABLE ${quoteIdent(table)} ADD COLUMN ${quoteIdent(col)} ${defSql};`);
}

function ensureScaledColumnsAndIndexes(db: SqliteDriver): void {
  // General Ledger & Chart of Accounts (bani = scale 2, FX rate = scale 4)
  ensureColumn(db, "registru", "batch_id", "INTEGER NOT NULL DEFAULT 0");
  ensureScaledColumn(db, "registru", "suma_bani", "suma", 2);
  ensureScaledColumn(db, "registru", "suma_val_bani", "suma_val", 2);
  ensureScaledColumn(db, "registru", "curs_micro", "curs", 4);
  if (tableExists(db, "registru")) {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_registru_batch ON registru(batch_id);`);
  }

  ensureScaledColumn(db, "conturi", "deb_init_bani", "deb_init", 2);
  ensureScaledColumn(db, "conturi", "cred_init_bani", "cred_init", 2);

  // Purchases (intrari + intr_det) — add TVAI unsettled VAT tracking & FX columns
  ensureScaledColumn(db, "intrari", "baza_bani", "baza_tva", 2);
  ensureScaledColumn(db, "intrari", "tva_bani", "tva", 2);
  ensureScaledColumn(db, "intrari", "total_bani", "total", 2);
  ensureScaledColumn(db, "intrari", "neachitat_bani", "neachitat", 2);
  ensureColumn(db, "intrari", "tva_neexigibil_bani", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "intrari", "cod_valuta", "TEXT NOT NULL DEFAULT 'RON'");
  ensureColumn(db, "intrari", "curs_micro", "INTEGER NOT NULL DEFAULT 10000");
  ensureScaledColumn(db, "intr_det", "valoare_bani", "valoare", 2);
  ensureScaledColumn(db, "intr_det", "tva_bani", "tva_ded", 2);

  // Sales (iesiri + ies_det) — add TVAI unsettled VAT tracking & FX columns
  ensureScaledColumn(db, "iesiri", "baza_bani", "baza_tva", 2);
  ensureScaledColumn(db, "iesiri", "tva_bani", "tva", 2);
  ensureScaledColumn(db, "iesiri", "total_bani", "total", 2);
  ensureScaledColumn(db, "iesiri", "neachitat_bani", "neachitat", 2);
  ensureColumn(db, "iesiri", "tva_neexigibil_bani", "INTEGER NOT NULL DEFAULT 0");
  ensureColumn(db, "iesiri", "cod_valuta", "TEXT NOT NULL DEFAULT 'RON'");
  ensureColumn(db, "iesiri", "curs_micro", "INTEGER NOT NULL DEFAULT 10000");
  ensureScaledColumn(db, "ies_det", "valoare_bani", "valoare", 2);
  ensureScaledColumn(db, "ies_det", "tva_bani", "tva_ded", 2);

  // Stock Ledger (miscari): qty = milli (scale 3), price = micro (scale 4), cost = bani (scale 2)
  ensureScaledColumn(db, "miscari", "cant_milli", "cantitate", 3);
  ensureScaledColumn(db, "miscari", "cant_nesti_milli", "cant_nesti", 3);
  ensureScaledColumn(db, "miscari", "pret_micro", "pret", 4);
  ensureScaledColumn(db, "miscari", "suma_desc_bani", "suma_desc", 2);
  if (tableExists(db, "miscari")) {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_miscari_open_lots ON miscari(cod_art, gestiune, cant_nesti_milli);`);
  }
}

const COMPANY_MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: "001_journal_batches_stock_allocations_audit_log",
    up: (db) => {
      ensureBaseCompanySchema(db);
      db.exec(`
        CREATE TABLE IF NOT EXISTS journal_batches (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_type TEXT NOT NULL,
          source_id TEXT NOT NULL,
          posted_date TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          actor_cod TEXT NOT NULL DEFAULT ''
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_journal_batches_source
          ON journal_batches(source_type, source_id);

        CREATE TABLE IF NOT EXISTS stock_lot_allocations (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          out_id_u INTEGER NOT NULL,
          in_id_u INTEGER NOT NULL,
          qty_milli INTEGER NOT NULL,
          unit_cost_micro INTEGER NOT NULL,
          cost_bani INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_stock_alloc_out ON stock_lot_allocations(out_id_u);
        CREATE INDEX IF NOT EXISTS idx_stock_alloc_in ON stock_lot_allocations(in_id_u);

        CREATE TABLE IF NOT EXISTS audit_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          actor_cod TEXT NOT NULL,
          actor_name TEXT NOT NULL,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT NOT NULL,
          details_json TEXT NOT NULL DEFAULT '{}'
        );
        CREATE INDEX IF NOT EXISTS idx_audit_log_entity ON audit_log(entity_type, entity_id);
      `);
    },
  },
  {
    version: 2,
    name: "002_scaled_integer_minor_units_and_fx_tvai_columns",
    up: (db) => {
      ensureScaledColumnsAndIndexes(db);
    },
  },
  {
    version: 3,
    name: "003_ensure_base_company_schema_and_reconcile",
    up: (db) => {
      ensureBaseCompanySchema(db);
      ensureScaledColumnsAndIndexes(db);
    },
  },
  {
    version: 4,
    name: "004_reconcile_calcule_columns_and_unique_business_indexes",
    up: (db) => {
      // Ensure greenfield `calcule` has the same columns as VFP9 `calcule.dbf`
      ensureColumn(db, "calcule", "sal_real", "TEXT NOT NULL DEFAULT '0.00'");
      ensureColumn(db, "calcule", "c_odihna", "TEXT NOT NULL DEFAULT '0.00'");
      ensureColumn(db, "calcule", "fs", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "calcule", "ass", "INTEGER NOT NULL DEFAULT 0");

      // Enforce unique business keys where existing data permits (cleanly handles legacy duplicates)
      const uniqueSpecs: ReadonlyArray<readonly [string, string, string]> = [
        ["conturi", "idx_conturi_cont_uniq", "cont"],
        ["intrari", "idx_intrari_id_uniq", "id_intrare"],
        ["iesiri", "idx_iesiri_id_uniq", "id_iesire"],
        ["miscari", "idx_miscari_idu_uniq", "id_u"],
      ];
      for (const [table, idxName, col] of uniqueSpecs) {
        if (!tableExists(db, table) || !hasColumn(db, table, col)) continue;
        const dup = db
          .query<{ c: number }>(
            `SELECT COUNT(*) as c FROM (SELECT ${quoteIdent(col)} FROM ${quoteIdent(table)} GROUP BY ${quoteIdent(col)} HAVING COUNT(*) > 1)`
          )
          .get();
        if ((dup?.c ?? 0) === 0) {
          db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS ${quoteIdent(idxName)} ON ${quoteIdent(table)}(${quoteIdent(col)});`);
        }
      }
    },
  },
  {
    version: 5,
    name: "005_ensure_societ_and_c_conf_settings_tables",
    up: (db) => {
      ensureBaseCompanySchema(db);
      if (tableExists(db, "societ") && (db.query<{ c: number }>(`SELECT COUNT(*) as c FROM societ`).get()?.c ?? 0) === 0) {
        db.query(`INSERT INTO societ (cap_soc, a_jud, plata_tva, tip_desc, t_inch, tip_scad) VALUES ('200.00', 'B', 1, 1, 1, 1)`).run();
      }
      if (tableExists(db, "c_conf") && (db.query<{ c: number }>(`SELECT COUNT(*) as c FROM c_conf`).get()?.c ?? 0) === 0) {
        db.query(`INSERT INTO c_conf (fur, cli, casa, banca) VALUES ('401', '4111', '5311', '5121')`).run();
      }
    },
  },
  {
    version: 6,
    name: "006_phase1_doc_series_tax_regime_selections_and_societ_ext",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS doc_series (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          doc_type TEXT NOT NULL,
          series TEXT NOT NULL DEFAULT '',
          branch TEXT NOT NULL DEFAULT '',
          start_no INTEGER NOT NULL DEFAULT 1,
          end_no INTEGER NOT NULL DEFAULT 999999,
          current_no INTEGER NOT NULL DEFAULT 0,
          active INTEGER NOT NULL DEFAULT 1
        );
        CREATE INDEX IF NOT EXISTS idx_doc_series_type ON doc_series(doc_type, active);

        CREATE TABLE IF NOT EXISTS tax_regime_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          valid_from TEXT NOT NULL,
          valid_to TEXT NOT NULL DEFAULT '',
          vat_regime TEXT NOT NULL DEFAULT 'LUNAR',
          is_tvai INTEGER NOT NULL DEFAULT 0,
          profit_tax_regime TEXT NOT NULL DEFAULT 'MICRO',
          notes TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_tax_regime_from ON tax_regime_history(valid_from);

        CREATE TABLE IF NOT EXISTS saved_selections (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          screen TEXT NOT NULL,
          name TEXT NOT NULL,
          filters_json TEXT NOT NULL DEFAULT '{}',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        CREATE INDEX IF NOT EXISTS idx_saved_sel_screen ON saved_selections(screen);
      `);

      ensureColumn(db, "societ", "df_localitate", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "societ", "df_judet", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "societ", "df_strada", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "societ", "df_nr", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "societ", "df_cod_post", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "societ", "admin_nume", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "societ", "admin_functie", "TEXT NOT NULL DEFAULT 'Administrator'");
      ensureColumn(db, "societ", "admin_cnp", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "societ", "bank_accounts_json", "TEXT NOT NULL DEFAULT '[]'");
    },
  },
  {
    version: 7,
    name: "007_phase2_fixed_assets_and_deferred_471_472",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS imobilizari_clase (
          cod TEXT PRIMARY KEY,
          denumire TEXT NOT NULL,
          durata_min_ani INTEGER NOT NULL DEFAULT 1,
          durata_max_ani INTEGER NOT NULL DEFAULT 5,
          cont_imob TEXT NOT NULL DEFAULT '2131',
          cont_amort TEXT NOT NULL DEFAULT '2813'
        );

        INSERT OR IGNORE INTO imobilizari_clase (cod, denumire, durata_min_ani, durata_max_ani, cont_imob, cont_amort) VALUES
          ('1.1.1', 'Clădiri industriale (HG 2139)', 40, 60, '212', '2812'),
          ('1.6.2', 'Construcții administrative și sociale', 40, 60, '212', '2812'),
          ('2.1.1', 'Echipamente tehnologice (mașini, utilaje)', 8, 12, '2131', '2813'),
          ('2.2.9', 'Calculatoare electronice și echipamente periferice', 2, 4, '214', '2814'),
          ('2.3.2.1.1', 'Autoturisme', 4, 6, '2133', '2813'),
          ('2.3.2.2', 'Autovehicule pentru transport mărfuri', 4, 8, '2133', '2813'),
          ('3.1.1', 'Mobilier (inclusiv mobilier comercial și birou)', 9, 15, '214', '2814'),
          ('3.2.1', 'Aparatură birotică', 3, 5, '214', '2814'),
          ('0.208', 'Programe informatice / Licențe (imobilizări necorporale)', 3, 3, '208', '2808');

        CREATE TABLE IF NOT EXISTS imobilizari (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cod TEXT NOT NULL UNIQUE,
          denumire TEXT NOT NULL,
          clasa_cod TEXT NOT NULL DEFAULT '2.2.9',
          data_achizitie TEXT NOT NULL,
          data_punere TEXT NOT NULL,
          valoare_intrare TEXT NOT NULL DEFAULT '0.00',
          amortizare_cumulata TEXT NOT NULL DEFAULT '0.00',
          valoare_ramasa TEXT NOT NULL DEFAULT '0.00',
          durata_luni INTEGER NOT NULL DEFAULT 36,
          metoda TEXT NOT NULL DEFAULT 'LINIARA',
          cont_imob TEXT NOT NULL DEFAULT '2131',
          cont_amort TEXT NOT NULL DEFAULT '2813',
          cont_chelt TEXT NOT NULL DEFAULT '6811',
          stare TEXT NOT NULL DEFAULT 'ACTIV',
          data_iesire TEXT NOT NULL DEFAULT '',
          observatii TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS imobilizari_amort (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          asset_id INTEGER NOT NULL,
          an INTEGER NOT NULL,
          luna INTEGER NOT NULL,
          valoare TEXT NOT NULL DEFAULT '0.00',
          id_nota INTEGER NOT NULL DEFAULT 0,
          UNIQUE(asset_id, an, luna)
        );

        CREATE TABLE IF NOT EXISTS cv_avans (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tip TEXT NOT NULL DEFAULT 'CHELTUIALA',
          descriere TEXT NOT NULL,
          nr_doc TEXT NOT NULL DEFAULT '',
          data_start TEXT NOT NULL,
          nr_luni INTEGER NOT NULL DEFAULT 12,
          valoare_totala TEXT NOT NULL DEFAULT '0.00',
          valoare_lunara TEXT NOT NULL DEFAULT '0.00',
          valoare_alocata TEXT NOT NULL DEFAULT '0.00',
          cont_avans TEXT NOT NULL DEFAULT '471',
          cont_coresp TEXT NOT NULL DEFAULT '612',
          stare TEXT NOT NULL DEFAULT 'ACTIV'
        );

        CREATE TABLE IF NOT EXISTS cv_avans_aloc (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cv_id INTEGER NOT NULL,
          an INTEGER NOT NULL,
          luna INTEGER NOT NULL,
          valoare TEXT NOT NULL DEFAULT '0.00',
          id_nota INTEGER NOT NULL DEFAULT 0,
          UNIQUE(cv_id, an, luna)
        );
      `);
    },
  },
  {
    version: 8,
    name: "008_phase3_spv_saft_bilant_etransport",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS spv_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          access_token TEXT NOT NULL DEFAULT '',
          refresh_token TEXT NOT NULL DEFAULT '',
          sandbox INTEGER NOT NULL DEFAULT 1,
          cert_thumbprint TEXT NOT NULL DEFAULT '',
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT OR IGNORE INTO spv_config (id, sandbox) VALUES (1, 1);

        CREATE TABLE IF NOT EXISTS saft_tax_codes (
          code TEXT PRIMARY KEY,
          tax_type TEXT NOT NULL DEFAULT '300',
          description TEXT NOT NULL,
          rate_percent TEXT NOT NULL DEFAULT '19',
          direction TEXT NOT NULL DEFAULT 'BOTH'
        );
        INSERT OR IGNORE INTO saft_tax_codes (code, tax_type, description, rate_percent, direction) VALUES
          ('301101', '300', 'Achiziții taxabile cota standard 19%', '19', 'PURCHASE'),
          ('301102', '300', 'Achiziții taxabile cota redusă 9%', '9', 'PURCHASE'),
          ('301103', '300', 'Achiziții taxabile cota redusă 5%', '5', 'PURCHASE'),
          ('301100', '300', 'Achiziții scutite / neimpozabile 0%', '0', 'PURCHASE'),
          ('307101', '300', 'Achiziții cu taxare inversă', '19', 'PURCHASE'),
          ('310301', '300', 'Livrări taxabile cota standard 19%', '19', 'SALE'),
          ('310302', '300', 'Livrări taxabile cota redusă 9%', '9', 'SALE'),
          ('310303', '300', 'Livrări taxabile cota redusă 5%', '5', 'SALE'),
          ('310300', '300', 'Livrări scutite / export 0%', '0', 'SALE');

        CREATE TABLE IF NOT EXISTS saft_settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          variant TEXT NOT NULL DEFAULT 'L',
          include_assets INTEGER NOT NULL DEFAULT 1,
          include_stock INTEGER NOT NULL DEFAULT 1,
          third_party_owner TEXT NOT NULL DEFAULT '',
          excise_json TEXT NOT NULL DEFAULT '[]'
        );
        INSERT OR IGNORE INTO saft_settings (id) VALUES (1);

        CREATE TABLE IF NOT EXISTS bilant_formulas (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          form TEXT NOT NULL,
          row_code TEXT NOT NULL,
          label TEXT NOT NULL,
          formula TEXT NOT NULL,
          UNIQUE(form, row_code)
        );
        INSERT OR IGNORE INTO bilant_formulas (form, row_code, label, formula) VALUES
          ('F10', '01', 'Imobilizări necorporale', 'SF_D(20)-SF_C(280)'),
          ('F10', '02', 'Imobilizări corporale', 'SF_D(21)-SF_C(281)'),
          ('F10', '03', 'Stocuri', 'SF_D(30)+SF_D(34)+SF_D(37)-SF_C(378)'),
          ('F10', '04', 'Creanțe (Clienți și alți debitori)', 'SF_D(4111)+SF_D(409)+SF_D(461)'),
          ('F10', '05', 'Casa și conturi la bănci', 'SF_D(5121)+SF_D(5124)+SF_D(5311)+SF_D(5314)'),
          ('F10', '06', 'Cheltuieli în avans', 'SF_D(471)'),
          ('F10', '07', 'Datorii pe termen scurt (Furnizori, Taxe, Salarii)', 'SF_C(401)+SF_C(421)+SF_C(4315)+SF_C(4316)+SF_C(4411)+SF_C(4418)+SF_C(4423)+SF_C(444)'),
          ('F10', '08', 'Venituri în avans', 'SF_C(472)'),
          ('F10', '09', 'Capital subscris vărsat & Rezerve', 'SF_C(1012)+SF_C(105)+SF_C(106)'),
          ('F10', '10', 'Rezultat reportat & Exercițiu curent', 'SF_C(1171)-SF_D(1171)+SF_C(121)-SF_D(121)'),
          ('F20', '01', 'Cifra de afaceri netă', 'TS_C(70)-TS_D(70)'),
          ('F20', '02', 'Alte venituri din exploatare', 'TS_C(75)+TS_C(711)'),
          ('F20', '03', 'Cheltuieli cu materii prime și mărfuri', 'TS_D(601)+TS_D(602)+TS_D(607)'),
          ('F20', '04', 'Cheltuieli cu personalul', 'TS_D(641)+TS_D(646)'),
          ('F20', '05', 'Cheltuieli cu amortizarea', 'TS_D(6811)'),
          ('F20', '06', 'Alte cheltuieli de exploatare', 'TS_D(61)+TS_D(62)+TS_D(65)'),
          ('F20', '07', 'Venituri financiare', 'TS_C(76)'),
          ('F20', '08', 'Cheltuieli financiare', 'TS_D(66)'),
          ('F20', '09', 'Impozit pe profit / micro', 'TS_D(691)+TS_D(698)'),
          ('F30', '01', 'Număr mediu salariați (estimat din 641)', 'TS_D(641)'),
          ('F30', '02', 'Plăți restante către furnizori (401)', 'SF_C(401)'),
          ('F30', '03', 'Creanțe restante clienți (4111)', 'SF_D(4111)'),
          ('F40', '01', 'Active imobilizate — Valoare brută (20+21)', 'SF_D(20)+SF_D(21)'),
          ('F40', '02', 'Amortizare cumulată (280+281)', 'SF_C(280)+SF_C(281)'),
          ('F40', '03', 'Valoare contabilă netă imobilizări', 'SF_D(20)+SF_D(21)-SF_C(280)-SF_C(281)');

        CREATE TABLE IF NOT EXISTS etransport_uit (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cod_uit TEXT NOT NULL,
          data TEXT NOT NULL,
          tip_operatiune TEXT NOT NULL DEFAULT 'AIC',
          partener TEXT NOT NULL,
          cui_partener TEXT NOT NULL DEFAULT '',
          nr_vehicul TEXT NOT NULL,
          greutate_bruta_kg TEXT NOT NULL DEFAULT '0.00',
          valoare_ron TEXT NOT NULL DEFAULT '0.00',
          cod_nc TEXT NOT NULL DEFAULT '',
          stare TEXT NOT NULL DEFAULT 'GENERAT',
          xml_payload TEXT NOT NULL DEFAULT ''
        );
      `);
    },
  },
  {
    version: 9,
    name: "009_phase4_inventory_oi_serials_pv_physical_inventory",
    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS obiecte_inventar (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nr_bon TEXT NOT NULL,
          data TEXT NOT NULL,
          gestiune TEXT NOT NULL,
          cod_art TEXT NOT NULL,
          denumire TEXT NOT NULL,
          cantitate TEXT NOT NULL DEFAULT '1.000',
          pret TEXT NOT NULL DEFAULT '0.0000',
          valoare TEXT NOT NULL DEFAULT '0.00',
          gestionar TEXT NOT NULL DEFAULT '',
          stare TEXT NOT NULL DEFAULT 'IN_FOLOSINTA',
          id_nota INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS stock_serials (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          cod_art TEXT NOT NULL,
          gestiune TEXT NOT NULL,
          lot TEXT NOT NULL DEFAULT '',
          serial_no TEXT NOT NULL DEFAULT '',
          data_intrare TEXT NOT NULL,
          data_expirare TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'IN_STOC',
          nr_doc_in TEXT NOT NULL DEFAULT '',
          nr_doc_out TEXT NOT NULL DEFAULT ''
        );
        CREATE INDEX IF NOT EXISTS idx_stock_serials_art ON stock_serials(cod_art, gestiune, status);

        CREATE TABLE IF NOT EXISTS pv_repricing (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nr_pv TEXT NOT NULL,
          data TEXT NOT NULL,
          gestiune TEXT NOT NULL,
          cod_art TEXT NOT NULL,
          cantitate TEXT NOT NULL DEFAULT '0.000',
          pret_vechi TEXT NOT NULL DEFAULT '0.00',
          pret_nou TEXT NOT NULL DEFAULT '0.00',
          dif_adaos_378 TEXT NOT NULL DEFAULT '0.00',
          dif_tva_4428 TEXT NOT NULL DEFAULT '0.00',
          id_nota INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS inventar_fizic (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nr_inv TEXT NOT NULL,
          data TEXT NOT NULL,
          gestiune TEXT NOT NULL,
          cod_art TEXT NOT NULL,
          denumire TEXT NOT NULL DEFAULT '',
          stoc_scriptic TEXT NOT NULL DEFAULT '0.000',
          stoc_faptic TEXT NOT NULL DEFAULT '0.000',
          diferenta TEXT NOT NULL DEFAULT '0.000',
          pret_unitar TEXT NOT NULL DEFAULT '0.0000',
          valoare_diferenta TEXT NOT NULL DEFAULT '0.00',
          id_nota INTEGER NOT NULL DEFAULT 0
        );
      `);
      ensureColumn(db, "articole", "stoc_min", "TEXT NOT NULL DEFAULT '0'");
      ensureColumn(db, "articole", "stoc_max", "TEXT NOT NULL DEFAULT '0'");
      ensureColumn(db, "articole", "is_sgr", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "articole", "sgr_valoare", "TEXT NOT NULL DEFAULT '0.50'");
    },
  },
  {
    version: 10,
    name: "010_phase5_master_ext_commercial_orders_dvi_cheques_monetar",
    up: (db) => {
      ensureColumn(db, "articole", "cod_nc", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "articole", "accize", "TEXT NOT NULL DEFAULT '0.00'");
      ensureColumn(db, "articole", "um_sec", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "articole", "factor_um", "TEXT NOT NULL DEFAULT '1'");
      ensureColumn(db, "articole", "pret_lista2", "TEXT NOT NULL DEFAULT '0.00'");
      ensureColumn(db, "articole", "pret_lista3", "TEXT NOT NULL DEFAULT '0.00'");
      ensureColumn(db, "articole", "cont_default", "TEXT NOT NULL DEFAULT '371'");

      ensureColumn(db, "intrari", "doc_kind", "TEXT NOT NULL DEFAULT 'FACTURA'");
      ensureColumn(db, "intrari", "taxare_inversa", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "iesiri", "doc_kind", "TEXT NOT NULL DEFAULT 'FACTURA'");
      ensureColumn(db, "iesiri", "delivery_address", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "iesiri", "delegate_name", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "iesiri", "vehicle_no", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "iesiri", "discount_pct", "TEXT NOT NULL DEFAULT '0'");

      db.exec(`
        CREATE TABLE IF NOT EXISTS art_tip (
          cod TEXT PRIMARY KEY,
          denumire TEXT NOT NULL,
          cont_stoc TEXT NOT NULL DEFAULT '371',
          cont_venit TEXT NOT NULL DEFAULT '707',
          cont_chelt TEXT NOT NULL DEFAULT '607'
        );
        INSERT OR IGNORE INTO art_tip (cod, denumire, cont_stoc, cont_venit, cont_chelt) VALUES
          ('MARFA', 'Mărfuri', '371', '707', '607'),
          ('MP', 'Materii prime', '301', '701', '601'),
          ('PF', 'Produse finite', '345', '701', '711'),
          ('SERV', 'Servicii', '', '704', '628'),
          ('OI', 'Obiecte de inventar', '303', '708', '603'),
          ('AMB', 'Ambalaje / SGR', '381', '708', '608');

        CREATE TABLE IF NOT EXISTS art_cl (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          client_cod TEXT NOT NULL,
          item_cod TEXT NOT NULL,
          client_item_cod TEXT NOT NULL,
          pret_special TEXT NOT NULL DEFAULT '0.00',
          UNIQUE(client_cod, item_cod)
        );

        CREATE TABLE IF NOT EXISTS cl_adr (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          client_cod TEXT NOT NULL,
          denumire TEXT NOT NULL,
          adresa TEXT NOT NULL,
          localitate TEXT NOT NULL DEFAULT '',
          judet TEXT NOT NULL DEFAULT '',
          tara TEXT NOT NULL DEFAULT 'RO'
        );

        CREATE TABLE IF NOT EXISTS grupe (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tip TEXT NOT NULL DEFAULT 'ARTICOLE',
          cod TEXT NOT NULL,
          denumire TEXT NOT NULL,
          UNIQUE(tip, cod)
        );

        CREATE TABLE IF NOT EXISTS agenti (
          cod TEXT PRIMARY KEY,
          nume TEXT NOT NULL,
          telefon TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          comision_pct TEXT NOT NULL DEFAULT '0.00'
        );

        CREATE TABLE IF NOT EXISTS filiale (
          cod TEXT PRIMARY KEY,
          denumire TEXT NOT NULL,
          adresa TEXT NOT NULL DEFAULT '',
          localitate TEXT NOT NULL DEFAULT '',
          responsabil TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS masini (
          nr_inmatr TEXT PRIMARY KEY,
          marca TEXT NOT NULL DEFAULT '',
          sofer TEXT NOT NULL DEFAULT '',
          consum_normat TEXT NOT NULL DEFAULT '0.00'
        );

        CREATE TABLE IF NOT EXISTS norme (
          cod TEXT PRIMARY KEY,
          denumire TEXT NOT NULL,
          um TEXT NOT NULL DEFAULT 'BUC',
          cantitate_norma TEXT NOT NULL DEFAULT '1.000'
        );

        CREATE TABLE IF NOT EXISTS actionari (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nume TEXT NOT NULL,
          cnp_cui TEXT NOT NULL DEFAULT '',
          procent_parti TEXT NOT NULL DEFAULT '100.00',
          valoare_aport TEXT NOT NULL DEFAULT '0.00',
          iban TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS contracte (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nr TEXT NOT NULL,
          tip TEXT NOT NULL DEFAULT 'CLIENT',
          partner_cod TEXT NOT NULL,
          partner_name TEXT NOT NULL,
          data_start TEXT NOT NULL,
          data_end TEXT NOT NULL DEFAULT '',
          frecventa TEXT NOT NULL DEFAULT 'LUNAR',
          zi_facturare INTEGER NOT NULL DEFAULT 1,
          valoare TEXT NOT NULL DEFAULT '0.00',
          tva_pct TEXT NOT NULL DEFAULT '19',
          cont TEXT NOT NULL DEFAULT '704',
          descriere TEXT NOT NULL DEFAULT '',
          activ INTEGER NOT NULL DEFAULT 1,
          last_invoiced TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS comenzi (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tip TEXT NOT NULL DEFAULT 'COMANDA_CLIENT',
          nr TEXT NOT NULL,
          data TEXT NOT NULL,
          partner_cod TEXT NOT NULL,
          partner_name TEXT NOT NULL,
          stare TEXT NOT NULL DEFAULT 'DESCHISA',
          total TEXT NOT NULL DEFAULT '0.00',
          lines_json TEXT NOT NULL DEFAULT '[]',
          observatii TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS dvi_import (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nr_dvi TEXT NOT NULL,
          data TEXT NOT NULL,
          id_intrare INTEGER NOT NULL DEFAULT 0,
          taxe_vamale TEXT NOT NULL DEFAULT '0.00',
          comision_vamal TEXT NOT NULL DEFAULT '0.00',
          transport_extern TEXT NOT NULL DEFAULT '0.00',
          tva_vama TEXT NOT NULL DEFAULT '0.00',
          pozitii_json TEXT NOT NULL DEFAULT '[]',
          facturi_asociate_json TEXT NOT NULL DEFAULT '[]'
        );

        CREATE TABLE IF NOT EXISTS cecuri (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          tip TEXT NOT NULL DEFAULT 'PRIMIT',
          instrument TEXT NOT NULL DEFAULT 'BO',
          serie_nr TEXT NOT NULL,
          data_emitere TEXT NOT NULL,
          data_scadenta TEXT NOT NULL,
          partner_cod TEXT NOT NULL DEFAULT '',
          partner_name TEXT NOT NULL,
          banca TEXT NOT NULL DEFAULT '',
          suma TEXT NOT NULL DEFAULT '0.00',
          stare TEXT NOT NULL DEFAULT 'IN_PORTOFOLIU',
          id_nota INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS monetar (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          data TEXT NOT NULL,
          gestiune TEXT NOT NULL DEFAULT 'CASA',
          total TEXT NOT NULL DEFAULT '0.00',
          denominations_json TEXT NOT NULL DEFAULT '{}'
        );
      `);
    },
  },
  {
    version: 11,
    name: "011_phase6_payroll_depth_reges",
    up(db) {
      // Extended employee master columns (`salariati`)
      ensureColumn(db, "salariati", "cor", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "salariati", "functie", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "salariati", "contract_nr", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "salariati", "contract_data", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "salariati", "norma_ore", "INTEGER NOT NULL DEFAULT 8");
      ensureColumn(db, "salariati", "iban", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "salariati", "banca", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "salariati", "grupa_cod", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "salariati", "categorie_d112", "TEXT NOT NULL DEFAULT '1'");
      ensureColumn(db, "salariati", "nr_intretinuti", "INTEGER NOT NULL DEFAULT 0");

      db.exec(`
        CREATE TABLE IF NOT EXISTS sal_grupe (
          cod TEXT PRIMARY KEY,
          denumire TEXT NOT NULL,
          cont_chelt TEXT NOT NULL DEFAULT '641'
        );

        CREATE TABLE IF NOT EXISTS sal_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          min_wage REAL NOT NULL DEFAULT 4050,
          min_wage_tax_free REAL NOT NULL DEFAULT 300,
          cas_rate TEXT NOT NULL DEFAULT '0.25',
          cass_rate TEXT NOT NULL DEFAULT '0.10',
          income_tax_rate TEXT NOT NULL DEFAULT '0.10',
          cam_rate TEXT NOT NULL DEFAULT '0.0225',
          meal_voucher_value TEXT NOT NULL DEFAULT '40.00',
          cont_salarii TEXT NOT NULL DEFAULT '641',
          cont_cam TEXT NOT NULL DEFAULT '646'
        );
        INSERT OR IGNORE INTO sal_config (id) VALUES (1);

        CREATE TABLE IF NOT EXISTS sal_pontaj (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          year INTEGER NOT NULL,
          month INTEGER NOT NULL,
          emp_cod TEXT NOT NULL,
          zile_lucrate INTEGER NOT NULL DEFAULT 21,
          ore_lucrate REAL NOT NULL DEFAULT 168,
          ore_supl REAL NOT NULL DEFAULT 0,
          ore_noapte REAL NOT NULL DEFAULT 0,
          zile_co INTEGER NOT NULL DEFAULT 0,
          zile_cm INTEGER NOT NULL DEFAULT 0,
          zile_cfs INTEGER NOT NULL DEFAULT 0,
          observatii TEXT NOT NULL DEFAULT '',
          UNIQUE(year, month, emp_cod)
        );

        CREATE TABLE IF NOT EXISTS sal_concedii (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          emp_cod TEXT NOT NULL,
          tip TEXT NOT NULL DEFAULT 'CO',
          data_start TEXT NOT NULL,
          data_end TEXT NOT NULL,
          zile INTEGER NOT NULL DEFAULT 1,
          cod_indemnizatie TEXT NOT NULL DEFAULT '01',
          baza_zilnica TEXT NOT NULL DEFAULT '0.00',
          suma_angajator TEXT NOT NULL DEFAULT '0.00',
          suma_fnuass TEXT NOT NULL DEFAULT '0.00',
          certificat_nr TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS sal_sporuri_retineri (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          emp_cod TEXT NOT NULL,
          kind TEXT NOT NULL DEFAULT 'SPOR',
          denumire TEXT NOT NULL,
          mod TEXT NOT NULL DEFAULT 'SUMA',
          valoare TEXT NOT NULL DEFAULT '0.00',
          activ INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS sal_plati (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          year INTEGER NOT NULL,
          month INTEGER NOT NULL,
          emp_cod TEXT NOT NULL,
          tip TEXT NOT NULL DEFAULT 'LICHIDARE',
          data TEXT NOT NULL,
          suma TEXT NOT NULL DEFAULT '0.00',
          iban TEXT NOT NULL DEFAULT '',
          id_nota INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS reges_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          api_url TEXT NOT NULL DEFAULT 'https://reges.inspectiamuncii.ro/api/v1',
          cui_angajator TEXT NOT NULL DEFAULT '',
          token TEXT NOT NULL DEFAULT '',
          auto_sync INTEGER NOT NULL DEFAULT 0
        );
        INSERT OR IGNORE INTO reges_config (id) VALUES (1);

        CREATE TABLE IF NOT EXISTS reges_mesaje (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          tip TEXT NOT NULL DEFAULT 'TRANSMITERE',
          emp_cod TEXT NOT NULL DEFAULT '',
          payload_xml TEXT NOT NULL DEFAULT '',
          status TEXT NOT NULL DEFAULT 'PREGATIT',
          response_msg TEXT NOT NULL DEFAULT ''
        );
      `);
    },
  },
  {
    version: 12,
    name: "012_phase7_maintenance_alarms_smtp_migrations",
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS alarme (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          titlu TEXT NOT NULL,
          categorie TEXT NOT NULL DEFAULT 'GENERAL',
          data_scadenta TEXT NOT NULL,
          stare TEXT NOT NULL DEFAULT 'ACTIVA',
          observatii TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS smtp_config (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          host TEXT NOT NULL DEFAULT '',
          port INTEGER NOT NULL DEFAULT 587,
          secure INTEGER NOT NULL DEFAULT 0,
          username TEXT NOT NULL DEFAULT '',
          password TEXT NOT NULL DEFAULT '',
          from_email TEXT NOT NULL DEFAULT '',
          from_name TEXT NOT NULL DEFAULT 'LibreConta'
        );
        INSERT OR IGNORE INTO smtp_config (id) VALUES (1);

        CREATE TABLE IF NOT EXISTS mail_log (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          sent_at TEXT NOT NULL DEFAULT (datetime('now')),
          to_email TEXT NOT NULL,
          subject TEXT NOT NULL,
          status TEXT NOT NULL DEFAULT 'PREGATIT',
          error_msg TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS migration_jobs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          source_path TEXT NOT NULL,
          mode TEXT NOT NULL DEFAULT 'DBF_IMPORT',
          tables_imported INTEGER NOT NULL DEFAULT 0,
          rows_imported INTEGER NOT NULL DEFAULT 0,
          status TEXT NOT NULL DEFAULT 'OK',
          details TEXT NOT NULL DEFAULT ''
        );
      `);
    },
  },
  {
    version: 13,
    name: "013_law_141_2025_vat_rates_21_11",
    up(db) {
      // Seed SAF-T tax codes for Law No. 141/2025 VAT rates (21% standard, 11% reduced, effective 2025-08-01)
      db.exec(`
        INSERT OR IGNORE INTO saft_tax_codes (code, tax_type, description, rate_percent, direction) VALUES
          ('301121', '300', 'Achiziții taxabile cota standard 21% (Legea 141/2025)', '21', 'PURCHASE'),
          ('301111', '300', 'Achiziții taxabile cota redusă 11% (Legea 141/2025)', '11', 'PURCHASE'),
          ('307121', '300', 'Achiziții cu taxare inversă 21%', '21', 'PURCHASE'),
          ('310321', '300', 'Livrări taxabile cota standard 21% (Legea 141/2025)', '21', 'SALE'),
          ('310311', '300', 'Livrări taxabile cota redusă 11% (Legea 141/2025)', '11', 'SALE');
      `);
    },
  },
  {
    version: 14,
    name: "014_wave1_partner_doc_ext_fields",
    up(db) {
      ensureColumn(db, "furnizori", "grupa", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "furnizori", "agent_cod", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "clienti", "grupa", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "clienti", "agent_cod", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "clienti", "limita_credit", "TEXT NOT NULL DEFAULT '0.00'");
      ensureColumn(db, "intrari", "doc_kind", "TEXT NOT NULL DEFAULT 'FACTURA'");
      ensureColumn(db, "intrari", "taxare_inversa", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "intrari", "agent_cod", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "iesiri", "doc_kind", "TEXT NOT NULL DEFAULT 'FACTURA'");
      ensureColumn(db, "iesiri", "delivery_address", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "iesiri", "delegate_name", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "iesiri", "vehicle_no", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "iesiri", "agent_cod", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "intr_det", "discount_pct", "TEXT NOT NULL DEFAULT '0'");
      ensureColumn(db, "intr_det", "nedeductibil", "INTEGER NOT NULL DEFAULT 0");
      ensureColumn(db, "ies_det", "discount_pct", "TEXT NOT NULL DEFAULT '0'");
    },
  },
  {
    version: 15,
    name: "015_wave2_company_branding",
    up(db) {
      ensureColumn(db, "societ", "logo_data_url", "TEXT NOT NULL DEFAULT ''");
      ensureColumn(db, "societ", "invoice_footer", "TEXT NOT NULL DEFAULT ''");
    },
  },
  {
    version: 16,
    name: "016_wave3_operational_depth",
    up(db) {
      ensureColumn(db, "sal_pontaj", "days_json", "TEXT NOT NULL DEFAULT '{}'");
      db.exec(`
        CREATE TABLE IF NOT EXISTS sal_intretinuti (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          emp_cod TEXT NOT NULL,
          nume TEXT NOT NULL,
          cnp TEXT NOT NULL DEFAULT '',
          relatie TEXT NOT NULL DEFAULT 'COPIL',
          activ INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE IF NOT EXISTS sal_acte_aditionale (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          emp_cod TEXT NOT NULL,
          nr_act TEXT NOT NULL,
          data_act TEXT NOT NULL,
          data_efect TEXT NOT NULL,
          descriere TEXT NOT NULL DEFAULT '',
          salariu_nou TEXT NOT NULL DEFAULT '',
          functie_noua TEXT NOT NULL DEFAULT ''
        );

        CREATE TABLE IF NOT EXISTS deconturi_542 (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          nr TEXT NOT NULL,
          data TEXT NOT NULL,
          titular TEXT NOT NULL,
          scop TEXT NOT NULL DEFAULT '',
          avans_primit TEXT NOT NULL DEFAULT '0.00',
          total_cheltuit TEXT NOT NULL DEFAULT '0.00',
          rest_de_reglat TEXT NOT NULL DEFAULT '0.00',
          lines_json TEXT NOT NULL DEFAULT '[]',
          id_nota INTEGER NOT NULL DEFAULT 0
        );
      `);
    },
  },
  {
    version: 17,
    name: "017_wave4_bilant_statutory_rows",
    up(db) {
      db.exec(`
        INSERT OR IGNORE INTO bilant_formulas (form, row_code, label, formula) VALUES
          ('F10', '11', 'Imobilizări financiare (26)', 'SF_D(26)-SF_C(296)'),
          ('F10', '12', 'Total Active Imobilizate (A)', 'SF_D(20)+SF_D(21)+SF_D(26)-SF_C(280)-SF_C(281)'),
          ('F10', '13', 'Investiții pe termen scurt (50)', 'SF_D(50)-SF_C(59)'),
          ('F10', '14', 'Total Active Circulante (B)', 'SF_D(30)+SF_D(34)+SF_D(37)-SF_C(378)+SF_D(4111)+SF_D(409)+SF_D(461)+SF_D(50)+SF_D(5121)+SF_D(5124)+SF_D(5311)+SF_D(5314)'),
          ('F10', '15', 'Datorii pe termen lung (> 1 an) (16)', 'SF_C(16)'),
          ('F10', '16', 'Provizioane (151)', 'SF_C(151)'),
          ('F10', '17', 'Total Capitaluri Proprii (J)', 'SF_C(1012)+SF_C(105)+SF_C(106)+SF_C(1171)-SF_D(1171)+SF_C(121)-SF_D(121)'),
          ('F20', '10', 'Producția vândută (701–706, 708)', 'TS_C(701)+TS_C(702)+TS_C(703)+TS_C(704)+TS_C(705)+TS_C(706)+TS_C(708)'),
          ('F20', '11', 'Venituri din vânzarea mărfurilor (707)', 'TS_C(707)'),
          ('F20', '12', 'Cheltuieli cu prestațiile externe (61+62)', 'TS_D(61)+TS_D(62)'),
          ('F20', '13', 'Cheltuieli cu alte impozite și taxe (635)', 'TS_D(635)'),
          ('F20', '14', 'Rezultatul din exploatare (Profit/Pierdere)', 'TS_C(70)+TS_C(75)+TS_C(711)-TS_D(60)-TS_D(61)-TS_D(62)-TS_D(63)-TS_D(64)-TS_D(65)-TS_D(68)'),
          ('F20', '15', 'Rezultatul financiar', 'TS_C(76)-TS_D(66)'),
          ('F20', '16', 'Rezultatul net al exercițiului', 'TS_C(70)+TS_C(75)+TS_C(711)+TS_C(76)-TS_D(60)-TS_D(61)-TS_D(62)-TS_D(63)-TS_D(64)-TS_D(65)-TS_D(66)-TS_D(68)-TS_D(69)'),
          ('F30', '04', 'Datorii fiscale restante (44)', 'SF_C(44)'),
          ('F30', '05', 'Avansuri acordate furnizorilor (409)', 'SF_D(409)'),
          ('F30', '06', 'Avansuri încasate de la clienți (419)', 'SF_C(419)'),
          ('F30', '07', 'Salarii de plată la sfârșitul perioadei (421)', 'SF_C(421)'),
          ('F40', '04', 'Intrări imobilizări în exercițiul curent', 'TS_D(20)+TS_D(21)'),
          ('F40', '05', 'Ieșiri imobilizări în exercițiul curent', 'TS_C(20)+TS_C(21)'),
          ('F40', '06', 'Amortizare înregistrată în exercițiul curent (6811)', 'TS_D(6811)');
      `);
    },
  },
];

/** Run all pending versioned migrations on a company SQLite database. Idempotent. */
export function runCompanyMigrations(db: SqliteDriver, forceReconcileScaled = false): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied = new Set(
    db.query<{ version: number }>(`SELECT version FROM schema_migrations`).all().map((r) => r.version)
  );

  let ran = 0;
  const tx = db.transaction(() => {
    for (const m of COMPANY_MIGRATIONS) {
      if (!applied.has(m.version) || (forceReconcileScaled && m.version === 2)) {
        m.up(db);
        db.query(`INSERT OR IGNORE INTO schema_migrations (version, name) VALUES (?, ?)`).run(m.version, m.name);
        if (!applied.has(m.version)) ran++;
      }
    }
  });
  tx();
  return ran;
}
