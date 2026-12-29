import type { DbHandle } from "@libreconta/db";

export interface TaxRegimeRow {
  id: number;
  valid_from: string;
  valid_to: string;
  vat_regime: "LUNAR" | "TRIMESTRIAL" | "NEPLATITOR";
  is_tvai: number;
  profit_tax_regime: "MICRO" | "PROFIT" | "ONG";
  notes: string;
}

/**
 * Period-based fiscal regime history:
 * tracks VAT payer / TVAI / periodicity and micro vs. profit tax transitions over time.
 */
export class TaxRegimeRepo {
  constructor(private readonly db: DbHandle) {}

  list(): TaxRegimeRow[] {
    return this.db
      .query<TaxRegimeRow, []>(
        `SELECT id, valid_from, valid_to, vat_regime, is_tvai, profit_tax_regime, notes
         FROM tax_regime_history ORDER BY valid_from DESC, id DESC`
      )
      .all();
  }

  getEffective(asOfDate: string): TaxRegimeRow | null {
    return (
      this.db
        .query<TaxRegimeRow, [string, string]>(
          `SELECT id, valid_from, valid_to, vat_regime, is_tvai, profit_tax_regime, notes
           FROM tax_regime_history
           WHERE valid_from <= ? AND (valid_to = '' OR valid_to >= ?)
           ORDER BY valid_from DESC, id DESC LIMIT 1`
        )
        .get(asOfDate, asOfDate) ?? null
    );
  }

  create(input: {
    valid_from: string;
    valid_to?: string;
    vat_regime: "LUNAR" | "TRIMESTRIAL" | "NEPLATITOR";
    is_tvai?: boolean;
    profit_tax_regime: "MICRO" | "PROFIT" | "ONG";
    notes?: string;
  }): TaxRegimeRow {
    if (!input.valid_from.trim()) throw new Error("valid_from date is required");
    const res = this.db
      .query(
        `INSERT INTO tax_regime_history (valid_from, valid_to, vat_regime, is_tvai, profit_tax_regime, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.valid_from.trim(),
        (input.valid_to ?? "").trim(),
        input.vat_regime,
        input.is_tvai ? 1 : 0,
        input.profit_tax_regime,
        (input.notes ?? "").trim()
      );
    const id = Number(res.lastInsertRowid);
    return this.db.query<TaxRegimeRow, [number]>(`SELECT * FROM tax_regime_history WHERE id = ?`).get(id)!;
  }

  update(
    id: number,
    patch: {
      valid_from?: string;
      valid_to?: string;
      vat_regime?: "LUNAR" | "TRIMESTRIAL" | "NEPLATITOR";
      is_tvai?: boolean;
      profit_tax_regime?: "MICRO" | "PROFIT" | "ONG";
      notes?: string;
    }
  ): TaxRegimeRow {
    const existing = this.db.query<TaxRegimeRow, [number]>(`SELECT * FROM tax_regime_history WHERE id = ?`).get(id);
    if (!existing) throw new Error(`Tax regime period #${id} not found`);
    this.db
      .query(
        `UPDATE tax_regime_history
         SET valid_from = ?, valid_to = ?, vat_regime = ?, is_tvai = ?, profit_tax_regime = ?, notes = ?
         WHERE id = ?`
      )
      .run(
        patch.valid_from?.trim() || existing.valid_from,
        patch.valid_to !== undefined ? patch.valid_to.trim() : existing.valid_to,
        patch.vat_regime ?? existing.vat_regime,
        patch.is_tvai !== undefined ? (patch.is_tvai ? 1 : 0) : existing.is_tvai,
        patch.profit_tax_regime ?? existing.profit_tax_regime,
        patch.notes !== undefined ? patch.notes.trim() : existing.notes,
        id
      );
    return this.db.query<TaxRegimeRow, [number]>(`SELECT * FROM tax_regime_history WHERE id = ?`).get(id)!;
  }

  delete(id: number): { deleted: boolean } {
    const res = this.db.query(`DELETE FROM tax_regime_history WHERE id = ?`).run(id);
    return { deleted: res.changes > 0 };
  }
}
