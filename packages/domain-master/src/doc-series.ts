import type { DbHandle } from "@libreconta/db";

export interface DocSeriesRow {
  id: number;
  doc_type: string;
  series: string;
  branch: string;
  start_no: number;
  end_no: number;
  current_no: number;
  active: number;
}

/**
 * Document numbering series per document type & branch.
 */
export class DocSeriesRepo {
  constructor(private readonly db: DbHandle) {}

  list(docType?: string): DocSeriesRow[] {
    if (docType?.trim()) {
      return this.db
        .query<DocSeriesRow, [string]>(
          `SELECT id, doc_type, series, branch, start_no, end_no, current_no, active
           FROM doc_series WHERE doc_type = ? ORDER BY branch, series, id`
        )
        .all(docType.trim().toUpperCase());
    }
    return this.db
      .query<DocSeriesRow, []>(
        `SELECT id, doc_type, series, branch, start_no, end_no, current_no, active
         FROM doc_series ORDER BY doc_type, branch, series, id`
      )
      .all();
  }

  create(input: {
    doc_type: string;
    series: string;
    branch?: string;
    start_no?: number;
    end_no?: number;
    current_no?: number;
    active?: boolean;
  }): DocSeriesRow {
    const docType = input.doc_type.trim().toUpperCase();
    if (!docType) throw new Error("Document type is required");
    const startNo = Math.max(1, Math.trunc(input.start_no ?? 1));
    const endNo = Math.max(startNo, Math.trunc(input.end_no ?? 999999));
    const currentNo = Math.max(0, Math.trunc(input.current_no ?? startNo - 1));
    const res = this.db
      .query(
        `INSERT INTO doc_series (doc_type, series, branch, start_no, end_no, current_no, active)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        docType,
        input.series.trim().toUpperCase(),
        (input.branch ?? "").trim(),
        startNo,
        endNo,
        currentNo,
        input.active === false ? 0 : 1
      );
    const id = Number(res.lastInsertRowid);
    return this.db.query<DocSeriesRow, [number]>(`SELECT * FROM doc_series WHERE id = ?`).get(id)!;
  }

  update(
    id: number,
    patch: {
      series?: string;
      branch?: string;
      start_no?: number;
      end_no?: number;
      current_no?: number;
      active?: boolean;
    }
  ): DocSeriesRow {
    const existing = this.db.query<DocSeriesRow, [number]>(`SELECT * FROM doc_series WHERE id = ?`).get(id);
    if (!existing) throw new Error(`Document series #${id} not found`);
    this.db
      .query(
        `UPDATE doc_series
         SET series = ?, branch = ?, start_no = ?, end_no = ?, current_no = ?, active = ?
         WHERE id = ?`
      )
      .run(
        patch.series !== undefined ? patch.series.trim().toUpperCase() : existing.series,
        patch.branch !== undefined ? patch.branch.trim() : existing.branch,
        patch.start_no !== undefined ? Math.trunc(patch.start_no) : existing.start_no,
        patch.end_no !== undefined ? Math.trunc(patch.end_no) : existing.end_no,
        patch.current_no !== undefined ? Math.trunc(patch.current_no) : existing.current_no,
        patch.active !== undefined ? (patch.active ? 1 : 0) : existing.active,
        id
      );
    return this.db.query<DocSeriesRow, [number]>(`SELECT * FROM doc_series WHERE id = ?`).get(id)!;
  }

  delete(id: number): { deleted: boolean } {
    const res = this.db.query(`DELETE FROM doc_series WHERE id = ?`).run(id);
    return { deleted: res.changes > 0 };
  }

  /** Atomically increment and allocate the next formatted document number for `doc_type` (+ optional `branch`). */
  allocateNext(docType: string, branch = ""): { id: number; series: string; number: number; formatted: string } {
    const type = docType.trim().toUpperCase();
    const br = branch.trim();
    const tx = this.db.transaction(() => {
      const row =
        this.db
          .query<DocSeriesRow, [string, string]>(
            `SELECT * FROM doc_series WHERE doc_type = ? AND branch = ? AND active = 1 ORDER BY id LIMIT 1`
          )
          .get(type, br) ??
        this.db
          .query<DocSeriesRow, [string]>(
            `SELECT * FROM doc_series WHERE doc_type = ? AND active = 1 ORDER BY id LIMIT 1`
          )
          .get(type);
      if (!row) throw new Error(`No active numbering series configured for '${type}'`);
      const nextNum = Math.max(row.start_no, row.current_no + 1);
      if (nextNum > row.end_no) {
        throw new Error(`Numbering series '${row.series}' for '${type}' exhausted (max ${row.end_no})`);
      }
      this.db.query(`UPDATE doc_series SET current_no = ? WHERE id = ?`).run(nextNum, row.id);
      const formatted = row.series ? `${row.series}-${String(nextNum).padStart(4, "0")}` : String(nextNum);
      return { id: row.id, series: row.series, number: nextNum, formatted };
    });
    return tx();
  }
}
