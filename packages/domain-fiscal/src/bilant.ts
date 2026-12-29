import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { TrialBalanceService, type TrialBalanceReport } from "@libreconta/domain-accounting";
import type { FiscalCompanyInfo } from "./vat-journals.ts";

function xmlEsc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export type BilantFormCode = "F10" | "F20" | "F30" | "F40";

export interface BilantFormulaRow {
  id: number;
  form: BilantFormCode;
  row_code: string;
  label: string;
  formula: string;
}

export interface BilantComputedRow {
  id: number;
  form: BilantFormCode;
  row_code: string;
  label: string;
  formula: string;
  prev_year: string;
  curr_year: string;
}

/**
 * Evaluate a Bilanț formula like `SF_D(21)-SF_C(281)+SF_D(30)` against a TrialBalanceReport.
 */
function evalFormula(formula: string, tb: TrialBalanceReport): Decimal {
  const tokenRe = /([+-]?)\s*(SF_D|SF_C|TS_D|TS_C|SI_D|SI_C)\(([^)]+)\)/gi;
  let total = Decimal.ZERO;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(formula)) !== null) {
    const sign = m[1] === "-" ? -1 : 1;
    const fn = m[2]!.toUpperCase();
    const prefix = m[3]!.trim();
    let sum = Decimal.ZERO;
    for (const l of tb.lines) {
      if (l.cont === prefix || l.cont.startsWith(prefix)) {
        const val =
          fn === "SF_D"
            ? l.sf_d
            : fn === "SF_C"
              ? l.sf_c
              : fn === "TS_D"
                ? l.ts_d
                : fn === "TS_C"
                  ? l.ts_c
                  : fn === "SI_D"
                    ? l.si_d
                    : l.si_c;
        sum = sum.add(val);
      }
    }
    total = sign < 0 ? total.sub(sum) : total.add(sum);
  }
  return total.round(0);
}

/** Annual Financial Statements engine (F10, F20, F30, F40). */
export class BilantService {
  private readonly tb: TrialBalanceService;

  constructor(private readonly db: DbHandle) {
    this.tb = new TrialBalanceService(db);
  }

  listFormulas(form?: BilantFormCode): BilantFormulaRow[] {
    if (form) {
      return this.db
        .query<BilantFormulaRow, [string]>(`SELECT id, form, row_code, label, formula FROM bilant_formulas WHERE form = ? ORDER BY row_code, id`)
        .all(form);
    }
    return this.db
      .query<BilantFormulaRow, []>(`SELECT id, form, row_code, label, formula FROM bilant_formulas ORDER BY form, row_code, id`)
      .all();
  }

  saveFormula(input: { form: BilantFormCode; row_code: string; label: string; formula: string }): BilantFormulaRow {
    this.db
      .query(
        `INSERT INTO bilant_formulas (form, row_code, label, formula)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(form, row_code) DO UPDATE SET
           label = excluded.label,
           formula = excluded.formula`
      )
      .run(input.form, input.row_code.trim(), input.label.trim(), input.formula.trim());
    return this.db
      .query<BilantFormulaRow, [string, string]>(
        `SELECT id, form, row_code, label, formula FROM bilant_formulas WHERE form = ? AND row_code = ?`
      )
      .get(input.form, input.row_code.trim())!;
  }

  deleteFormula(id: number): { deleted: boolean } {
    const res = this.db.query(`DELETE FROM bilant_formulas WHERE id = ?`).run(id);
    return { deleted: res.changes > 0 };
  }

  compute(form: BilantFormCode, year: number): BilantComputedRow[] {
    const formulas = this.listFormulas(form);
    const prevTb = this.tb.generate(`${year - 1}-01-01`, `${year - 1}-12-31`, { syntheticOnly: true });
    const currTb = this.tb.generate(`${year}-01-01`, `${year}-12-31`, { syntheticOnly: true });
    return formulas.map((f) => ({
      ...f,
      prev_year: evalFormula(f.formula, prevTb).toFixed(0),
      curr_year: evalFormula(f.formula, currTb).toFixed(0),
    }));
  }

  /** Export full ANAF Annual Financial Statements XML (F10 + F20 + F30 + F40). */
  generateXml(company: FiscalCompanyInfo, year: number): string {
    const cui = company.cui.replace(/^RO/i, "").trim();
    const forms: BilantFormCode[] = ["F10", "F20", "F30", "F40"];
    const out = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<bilant xmlns="mfp:anaf:dgti:s1002:declaratie:v1" an="${year}" cui="${xmlEsc(cui)}" den="${xmlEsc(company.name)}" caen="${xmlEsc(company.caen || "6201")}">`,
    ];
    for (const form of forms) {
      const rows = this.compute(form, year);
      out.push(`  <formular cod="${form}">`);
      for (const r of rows) {
        out.push(
          `    <rand cod="${xmlEsc(r.row_code)}" den="${xmlEsc(r.label)}" anPrecedent="${r.prev_year}" anCurent="${r.curr_year}"/>`
        );
      }
      out.push(`  </formular>`);
    }
    out.push(`</bilant>`);
    return out.join("\n") + "\n";
  }
}
