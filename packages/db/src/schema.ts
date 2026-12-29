import type { DbHandle } from "./driver-types.ts";

export interface VfpFieldDef {
  name: string;
  type: string;
  length: number;
  decimals: number;
  flags?: number;
}

export interface VfpTableSchema {
  tableName: string;
  fields: VfpFieldDef[];
}

/** Root control database schema (config.db) — FIRME, OAMENI, DR_F, DR_M, USPA. */
export const CONFIG_DB_DDL = `
CREATE TABLE IF NOT EXISTS app_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS firme (
  cod TEXT PRIMARY KEY,
  nume TEXT NOT NULL DEFAULT '',
  cod_fiscal TEXT NOT NULL DEFAULT '',
  reg_com TEXT NOT NULL DEFAULT '',
  cale TEXT NOT NULL DEFAULT '',
  adresa TEXT NOT NULL DEFAULT '',
  localitate TEXT NOT NULL DEFAULT '',
  judet TEXT NOT NULL DEFAULT 'B',
  tara TEXT NOT NULL DEFAULT 'RO',
  caen TEXT NOT NULL DEFAULT '',
  iban TEXT NOT NULL DEFAULT '',
  banca TEXT NOT NULL DEFAULT '',
  is_tva INTEGER NOT NULL DEFAULT 1,
  is_tvai INTEGER NOT NULL DEFAULT 0,
  preluat INTEGER NOT NULL DEFAULT 0,
  blocat INTEGER NOT NULL DEFAULT 0,
  archived INTEGER NOT NULL DEFAULT 0,
  password_hash TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS oameni (
  cod TEXT PRIMARY KEY,
  utilizator TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nume TEXT NOT NULL DEFAULT '',
  prenume TEXT NOT NULL DEFAULT '',
  parola_hash TEXT NOT NULL DEFAULT '',
  legacy_parola TEXT NOT NULL DEFAULT '',
  bi TEXT NOT NULL DEFAULT '',
  cnp TEXT NOT NULL DEFAULT '',
  dra INTEGER NOT NULL DEFAULT 1,
  dre INTEGER NOT NULL DEFAULT 1,
  drs INTEGER NOT NULL DEFAULT 1,
  drval INTEGER NOT NULL DEFAULT 1,
  drdeval INTEGER NOT NULL DEFAULT 1,
  drpl INTEGER NOT NULL DEFAULT 1,
  dr1 INTEGER NOT NULL DEFAULT 1,
  dr2 INTEGER NOT NULL DEFAULT 1,
  tip TEXT NOT NULL DEFAULT 'Utilizator',
  cod_f TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS dr_f (
  cod_om TEXT NOT NULL,
  cod_f TEXT NOT NULL,
  PRIMARY KEY (cod_om, cod_f),
  FOREIGN KEY (cod_om) REFERENCES oameni(cod) ON DELETE CASCADE,
  FOREIGN KEY (cod_f) REFERENCES firme(cod) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS dr_m (
  cod_om TEXT NOT NULL,
  cod_m TEXT NOT NULL,
  itemnum INTEGER NOT NULL DEFAULT 0,
  cod_f TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (cod_om, cod_m, itemnum, cod_f),
  FOREIGN KEY (cod_om) REFERENCES oameni(cod) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS uspa (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user TEXT NOT NULL DEFAULT '',
  pasw TEXT NOT NULL DEFAULT '',
  data_c TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_cod TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL,
  FOREIGN KEY (user_cod) REFERENCES oameni(cod) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_cod);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);
`;

/** Quote a SQLite identifier safely. */
export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Map a VFP9 DBF field definition to a SQLite column type. */
export function vfpFieldToSqliteType(f: VfpFieldDef): string {
  switch (f.type.toUpperCase()) {
    case "C":
    case "V":
    case "M":
    case "D":
    case "T":
      return "TEXT";
    case "I":
    case "L":
      return "INTEGER";
    case "N":
    case "F":
      return f.decimals === 0 ? "INTEGER" : "TEXT"; // canonical decimal string for exact accounting precision
    case "Y":
      return "TEXT"; // VFP Currency (4 decimal places) -> canonical decimal string
    case "B":
      return "REAL"; // IEEE double
    case "G":
    case "W":
    case "Q":
      return "BLOB";
    default:
      return "TEXT";
  }
}

/** Filter out VFP's hidden `_NullFlags` system field. */
export function userFields(fields: VfpFieldDef[]): VfpFieldDef[] {
  return fields.filter((f) => f.type !== "0" && f.name.toLowerCase() !== "_nullflags");
}

/** Build a CREATE TABLE statement for a VFP table in SQLite (adding surrogate `_rowid` PK). */
export function buildCreateTableSql(tableName: string, fields: VfpFieldDef[]): string {
  const cols = userFields(fields);
  const defs = [`"_recno" INTEGER PRIMARY KEY`];
  const seen = new Set<string>(["_recno"]);
  for (const f of cols) {
    let col = f.name.toLowerCase();
    if (seen.has(col)) col = `${col}_dup`;
    seen.add(col);
    defs.push(`${quoteIdent(col)} ${vfpFieldToSqliteType(f)}`);
  }
  return `CREATE TABLE IF NOT EXISTS ${quoteIdent(tableName.toLowerCase())} (\n  ${defs.join(",\n  ")}\n);`;
}

/** Key relational & lookup indexes derived from clona/*.cdx and core accounting queries. */
export const CORE_COMPANY_INDEXES: ReadonlyArray<{ table: string; name: string; columns: string[] }> = [
  { table: "furnizori", name: "idx_furnizori_cod", columns: ["cod"] },
  { table: "furnizori", name: "idx_furnizori_cf", columns: ["cod_fiscal"] },
  { table: "clienti", name: "idx_clienti_cod", columns: ["cod"] },
  { table: "clienti", name: "idx_clienti_cf", columns: ["cod_fiscal"] },
  { table: "clienti", name: "idx_clienti_analitic", columns: ["analitic"] },
  { table: "intrari", name: "idx_intrari_id", columns: ["id_intrare"] },
  { table: "intrari", name: "idx_intrari_cod", columns: ["cod"] },
  { table: "intrari", name: "idx_intrari_data", columns: ["data"] },
  { table: "intrd", name: "idx_intrd_id", columns: ["id_intrare"] },
  { table: "iesiri", name: "idx_iesiri_id", columns: ["id_iesire"] },
  { table: "iesiri", name: "idx_iesiri_cod", columns: ["cod"] },
  { table: "iesiri", name: "idx_iesiri_data", columns: ["data"] },
  { table: "iesird", name: "idx_iesird_id", columns: ["id_iesire"] },
  { table: "registru", name: "idx_registru_data", columns: ["data"] },
  { table: "registru", name: "idx_registru_nota", columns: ["id_nota"] },
  { table: "registru", name: "idx_registru_cont_d", columns: ["id_cont_d"] },
  { table: "registru", name: "idx_registru_cont_c", columns: ["id_cont_c"] },
  { table: "salariati", name: "idx_salariati_cod", columns: ["cod"] },
  { table: "salariati", name: "idx_salariati_cn", columns: ["cn"] },
  { table: "calcule", name: "idx_calcule_cod", columns: ["cod"] },
  { table: "calcule", name: "idx_calcule_id", columns: ["id"] },
  { table: "efact_ist", name: "idx_efact_id_factura", columns: ["id_factura"] },
  { table: "efact_ist", name: "idx_efact_id_u", columns: ["id_u"] },
  { table: "revisal_ist", name: "idx_revisal_cod_sal", columns: ["cod_sal"] },
];

/** Apply all core indexes whose table and columns exist in `db`. */
export function applyCoreIndexes(
  db: Pick<DbHandle, "query"> & { exec?: (sql: string) => void; run?: (sql: string) => unknown }
): number {
  let created = 0;
  for (const idx of CORE_COMPANY_INDEXES) {
    const cols = db
      .query<{ name: string }, []>(`PRAGMA table_info(${quoteIdent(idx.table)})`)
      .all()
      .map((r) => r.name.toLowerCase());
    if (cols.length === 0) continue;
    if (idx.columns.every((c) => cols.includes(c.toLowerCase()))) {
      const ddl = `CREATE INDEX IF NOT EXISTS ${quoteIdent(idx.name)} ON ${quoteIdent(idx.table)} (${idx.columns.map(quoteIdent).join(", ")})`;
      if (typeof db.exec === "function") db.exec(ddl);
      else if (typeof db.run === "function") db.run(ddl);
      else db.query(ddl).run();
      created++;
    }
  }
  return created;
}
