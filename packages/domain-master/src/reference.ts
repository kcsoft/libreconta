import type { DbHandle } from "@libreconta/db";

export interface RefAccountRow {
  cont: string;
  denumire: string;
  tip: string;
}

export interface RefCountyRow {
  cod: string;
  denjud: string;
  oasp: string;
}

export interface RefCurrencyRow {
  cod: string;
  denumire: string;
  curs_an: string;
}

export interface RefUnitRow {
  cod: string;
  cod_ro: string;
  denumire: string;
}

export interface StatutoryVatRateRow {
  code: string;
  rate_percent: string;
  label: string;
  valid_from: string;
  valid_to: string;
}

export interface StatutoryPayrollRateRow {
  valid_from: string;
  valid_to: string;
  min_wage: number;
  min_wage_tax_free: number;
  cas_rate: string;
  cass_rate: string;
  income_tax_rate: string;
  cam_rate: string;
}

/**
 * Read-only access to shared Romanian tax & nomenclature tables in `ref.*` (`freetab.db`).
 * Requires a company DB handle opened via `WorkspaceManager.openCompany()` (which ATTACHes `freetab.db` as `ref`).
 */
export class ReferenceRepo {
  constructor(private readonly db: DbHandle) {}

  listStandardAccounts(search?: string): RefAccountRow[] {
    if (search?.trim()) {
      const q = `%${search.trim()}%`;
      return this.db
        .query<RefAccountRow, [string, string]>(
          `SELECT cont, denumire, tip FROM ref.pcsc WHERE cont LIKE ? OR denumire LIKE ? ORDER BY cont`
        )
        .all(q, q);
    }
    return this.db.query<RefAccountRow, []>(`SELECT cont, denumire, tip FROM ref.pcsc ORDER BY cont`).all();
  }

  listCounties(): RefCountyRow[] {
    return this.db.query<RefCountyRow, []>(`SELECT cod, denjud, oasp FROM ref.judete ORDER BY denjud`).all();
  }

  listCurrencies(): RefCurrencyRow[] {
    return this.db.query<RefCurrencyRow, []>(`SELECT cod, denumire, curs_an FROM ref.valute ORDER BY cod`).all();
  }

  upsertCurrencyRate(cod: string, cursAn: string, denumire?: string): RefCurrencyRow {
    const cleanCod = cod.trim().toUpperCase();
    if (!cleanCod || cleanCod.length > 10) {
      throw new Error(`Invalid currency code: '${cod}'`);
    }
    const num = Number(cursAn);
    if (!Number.isFinite(num) || num <= 0) {
      throw new Error(`Invalid exchange rate for ${cleanCod}: '${cursAn}'`);
    }
    const formattedRate = num.toFixed(4);
    const existing = this.db
      .query<RefCurrencyRow, [string]>(`SELECT cod, denumire, curs_an FROM ref.valute WHERE UPPER(cod) = ? LIMIT 1`)
      .get(cleanCod);

    if (existing) {
      const nextDen = denumire?.trim() ? denumire.trim() : existing.denumire;
      this.db
        .query(`UPDATE ref.valute SET curs_an = ?, denumire = ? WHERE UPPER(cod) = ?`)
        .run(formattedRate, nextDen, cleanCod);
      return { cod: existing.cod, denumire: nextDen, curs_an: formattedRate };
    }

    const den = denumire?.trim() || cleanCod;
    this.db
      .query(`INSERT INTO ref.valute (cod, denumire, curs_an) VALUES (?, ?, ?)`)
      .run(cleanCod, den, formattedRate);
    return { cod: cleanCod, denumire: den, curs_an: formattedRate };
  }

  listUnits(): RefUnitRow[] {
    return this.db.query<RefUnitRow, []>(`SELECT cod, cod_ro, denumire FROM ref.um ORDER BY cod`).all();
  }

  /** Map a Romanian unit code (e.g. `BUC`, `KG`, `ORE`) to its UN/ECE Rec 20 code (`H87`, `KGM`, `HUR`). */
  resolveUneceUnitCode(umRo: string): string {
    const clean = umRo.trim().toUpperCase();
    if (!clean) return "H87";
    try {
      const hit = this.db
        .query<{ cod: string }, [string, string]>(
          `SELECT cod FROM ref.um WHERE UPPER(TRIM(cod_ro)) = ? OR UPPER(TRIM(cod)) = ? LIMIT 1`
        )
        .get(clean, clean);
      if (hit?.cod) return hit.cod.trim();
    } catch {
      // `ref.um` unavailable in standalone DBs
    }
    return "H87";
  }

  /** Return effective-dated statutory VAT rates from `ref.statutory_vat_rates`. */
  getEffectiveVatRates(asOfDate = new Date().toISOString().slice(0, 10)): StatutoryVatRateRow[] {
    try {
      return this.db
        .query<StatutoryVatRateRow, [string, string]>(
          `SELECT code, rate_percent, label, valid_from, valid_to
           FROM ref.statutory_vat_rates
           WHERE valid_from <= ? AND (valid_to = '' OR valid_to >= ?)
           ORDER BY CAST(rate_percent AS REAL) DESC`
        )
        .all(asOfDate, asOfDate);
    } catch {
      return [];
    }
  }

  /** Return effective-dated Romanian statutory payroll rates from `ref.statutory_payroll_rates`. */
  getEffectivePayrollRates(asOfDate = new Date().toISOString().slice(0, 10)): StatutoryPayrollRateRow | null {
    try {
      return (
        this.db
          .query<StatutoryPayrollRateRow, [string, string]>(
            `SELECT valid_from, valid_to, min_wage, min_wage_tax_free, cas_rate, cass_rate, income_tax_rate, cam_rate
             FROM ref.statutory_payroll_rates
             WHERE valid_from <= ? AND (valid_to = '' OR valid_to >= ?)
             ORDER BY valid_from DESC LIMIT 1`
          )
          .get(asOfDate, asOfDate) ?? null
      );
    } catch {
      return null;
    }
  }
}
