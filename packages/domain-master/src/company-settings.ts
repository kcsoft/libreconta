import type { DbHandle } from "@libreconta/db";
import { quoteIdent } from "@libreconta/db";

/** Company `SOCIET` configuration row (general info & settings). */
export interface SocietConfig {
  cap_soc: string;
  cod_caen: string;
  localitate: string;
  judet: string;
  a_jud: string;
  strada: string;
  nr: string;
  bl: string;
  sc: string;
  et: string;
  ap: string;
  sect: string;
  cod_post: string;
  telefon: string;
  email: string;
  df: string;
  plata_tva: number; // 1 = Lunar, 2 = Trimestrial, 3 = Neplatitor
  is_tvai: number;
  micro: number;
  is_ong: number;
  tip_desc: number; // 1 = FIFO, 2 = LIFO, 3 = CMP, 4 = Manual, 5 = Inventar intermitent
  casa_m: string;
  b1: string;
  f1: string;
  c1: string;
  b2: string;
  f2: string;
  c2: string;
  t_inch: number;
  tip_scad: number;
  neintegrat: number;
  isdatarap: number;
  is_gv_cum: number;
  indice: string;
  indice_fur: number;
  indice_cli: number;
  indice_gest: number;
  indice_art: number;
  ncas_data: number;
  ncas_tran: number;
  is_on_g: number;
  is_on_s: number;
  is_pfur: number;
  is_filiale: number;
  is_loturi: number;
  is_pr_av: number;
  is_pr_com: number;
  nc_int: number;
  nc_ies: number;
  // Extended Phase 1 fields (Domiciliu fiscal, Legal Representative, Bank accounts list)
  df_localitate: string;
  df_judet: string;
  df_strada: string;
  df_nr: string;
  df_cod_post: string;
  admin_nume: string;
  admin_functie: string;
  admin_cnp: string;
  bank_accounts_json: string;
  logo_data_url: string;
  invoice_footer: string;
}

/** Company `C_CONF` automatic accounts row (43 accounts). */
export interface AutoAccountsConfig {
  fur: string;
  fur_cred: string;
  furimob: string;
  cli: string;
  cli_deb: string;
  casa: string;
  banca: string;
  banca2: string;
  banca3: string;
  dec: string;
  dec2: string;
  dec3: string;
  casav: string;
  bancav: string;
  bancav2: string;
  bancav3: string;
  decv: string;
  decv2: string;
  decv3: string;
  tvapl: string;
  tvare: string;
  tvane: string;
  tvanem: string;
  tvanep: string;
  tvanei: string;
  tvade: string;
  tvaco: string;
  marfuri: string;
  c121: string;
  c121_sec: string;
  c6: string;
  c7: string;
  c403: string;
  c413: string;
  cheltdc: string;
  vendc: string;
  impp: string;
  impv: string;
  cheltimpp: string;
  cheltimpv: string;
  cheltprot: string;
  cheltspon: string;
  cheltned50: string;
}

export const DEFAULT_SOCIET_CONFIG: SocietConfig = {
  cap_soc: "200.00",
  cod_caen: "",
  localitate: "",
  judet: "",
  a_jud: "B",
  strada: "",
  nr: "",
  bl: "",
  sc: "",
  et: "",
  ap: "",
  sect: "",
  cod_post: "",
  telefon: "",
  email: "",
  df: "",
  plata_tva: 1,
  is_tvai: 0,
  micro: 0,
  is_ong: 0,
  tip_desc: 1,
  casa_m: "",
  b1: "",
  f1: "",
  c1: "",
  b2: "",
  f2: "",
  c2: "",
  t_inch: 1,
  tip_scad: 1,
  neintegrat: 0,
  isdatarap: 0,
  is_gv_cum: 0,
  indice: "",
  indice_fur: 0,
  indice_cli: 0,
  indice_gest: 0,
  indice_art: 0,
  ncas_data: 0,
  ncas_tran: 0,
  is_on_g: 0,
  is_on_s: 0,
  is_pfur: 0,
  is_filiale: 0,
  is_loturi: 0,
  is_pr_av: 0,
  is_pr_com: 0,
  nc_int: 0,
  nc_ies: 0,
  df_localitate: "",
  df_judet: "",
  df_strada: "",
  df_nr: "",
  df_cod_post: "",
  admin_nume: "",
  admin_functie: "Administrator",
  admin_cnp: "",
  bank_accounts_json: "[]",
  logo_data_url: "",
  invoice_footer: "",
};

export const DEFAULT_AUTO_ACCOUNTS: AutoAccountsConfig = {
  fur: "401",
  fur_cred: "462",
  furimob: "404",
  cli: "4111",
  cli_deb: "461",
  casa: "5311",
  banca: "5121",
  banca2: "",
  banca3: "",
  dec: "542",
  dec2: "",
  dec3: "",
  casav: "5314",
  bancav: "5124",
  bancav2: "",
  bancav3: "",
  decv: "",
  decv2: "",
  decv3: "",
  tvapl: "4423",
  tvare: "4424",
  tvane: "4428",
  tvanem: "4428",
  tvanep: "4428",
  tvanei: "4428",
  tvade: "4426",
  tvaco: "4427",
  marfuri: "371",
  c121: "121",
  c121_sec: "",
  c6: "6",
  c7: "7",
  c403: "403",
  c413: "413",
  cheltdc: "665",
  vendc: "765",
  impp: "4411",
  impv: "4418",
  cheltimpp: "691",
  cheltimpv: "698",
  cheltprot: "623",
  cheltspon: "6582",
  cheltned50: "635",
};

/**
 * Reads & writes `societ` and `c_conf` in `company.db`.
 * Handles both greenfield SQLite tables and legacy DBF-imported tables gracefully
 * by intersecting patch keys with actual `PRAGMA table_info` columns.
 */
export class CompanySettingsRepo {
  constructor(private readonly db: DbHandle) {}

  private tableColumns(table: string): Set<string> {
    const rows = this.db.query<{ name: string }>(`PRAGMA table_info(${quoteIdent(table)})`).all();
    return new Set(rows.map((r) => r.name.toLowerCase()));
  }

  private ensureSingletonRow(table: string): number {
    const first = this.db.query<{ _recno: number }>(`SELECT "_recno" FROM ${quoteIdent(table)} ORDER BY "_recno" LIMIT 1`).get();
    if (first) return first._recno;
    const res = this.db.query(`INSERT INTO ${quoteIdent(table)} DEFAULT VALUES`).run();
    return Number(res.lastInsertRowid);
  }

  getSociet(): SocietConfig {
    const cols = this.tableColumns("societ");
    if (cols.size === 0) return { ...DEFAULT_SOCIET_CONFIG };
    const row = this.db.query<Record<string, unknown>>(`SELECT * FROM societ ORDER BY "_recno" LIMIT 1`).get();
    if (!row) return { ...DEFAULT_SOCIET_CONFIG };
    const out: Record<string, unknown> = { ...DEFAULT_SOCIET_CONFIG };
    for (const key of Object.keys(DEFAULT_SOCIET_CONFIG)) {
      const val = row[key];
      if (val !== undefined && val !== null) {
        out[key] = typeof (DEFAULT_SOCIET_CONFIG as unknown as Record<string, unknown>)[key] === "number"
          ? Number(val) || 0
          : String(val).trim();
      }
    }
    return out as unknown as SocietConfig;
  }

  saveSociet(patch: Partial<SocietConfig>): SocietConfig {
    const cols = this.tableColumns("societ");
    if (cols.size === 0) return { ...DEFAULT_SOCIET_CONFIG, ...patch };
    const recno = this.ensureSingletonRow("societ");
    const sets: string[] = [];
    const params: (string | number)[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || !cols.has(k.toLowerCase())) continue;
      sets.push(`${quoteIdent(k)} = ?`);
      params.push(typeof v === "boolean" ? (v ? 1 : 0) : (v as string | number));
    }
    if (sets.length > 0) {
      this.db.query(`UPDATE societ SET ${sets.join(", ")} WHERE "_recno" = ?`).run(...params, recno);
    }
    return this.getSociet();
  }

  getAutoAccounts(): AutoAccountsConfig {
    const cols = this.tableColumns("c_conf");
    if (cols.size === 0) return { ...DEFAULT_AUTO_ACCOUNTS };
    const row = this.db.query<Record<string, unknown>>(`SELECT * FROM c_conf ORDER BY "_recno" LIMIT 1`).get();
    if (!row) return { ...DEFAULT_AUTO_ACCOUNTS };
    const out: Record<string, string> = { ...DEFAULT_AUTO_ACCOUNTS };
    for (const key of Object.keys(DEFAULT_AUTO_ACCOUNTS)) {
      const val = row[key];
      if (val !== undefined && val !== null) {
        const s = String(val).trim();
        if (s !== "" || key in row) out[key] = s;
      }
    }
    return out as unknown as AutoAccountsConfig;
  }

  saveAutoAccounts(patch: Partial<AutoAccountsConfig>): AutoAccountsConfig {
    const cols = this.tableColumns("c_conf");
    if (cols.size === 0) return { ...DEFAULT_AUTO_ACCOUNTS, ...patch };
    const recno = this.ensureSingletonRow("c_conf");
    const sets: string[] = [];
    const params: string[] = [];
    for (const [k, v] of Object.entries(patch)) {
      if (v === undefined || !cols.has(k.toLowerCase())) continue;
      sets.push(`${quoteIdent(k)} = ?`);
      params.push(String(v).trim());
    }
    if (sets.length > 0) {
      this.db.query(`UPDATE c_conf SET ${sets.join(", ")} WHERE "_recno" = ?`).run(...params, recno);
    }
    return this.getAutoAccounts();
  }

  resetAutoAccounts(): AutoAccountsConfig {
    return this.saveAutoAccounts(DEFAULT_AUTO_ACCOUNTS);
  }
}
