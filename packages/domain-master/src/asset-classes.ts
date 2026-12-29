import type { DbHandle } from "@libreconta/db";

export interface AssetClassRow {
  cod: string;
  denumire: string;
  durata_min_ani: number;
  durata_max_ani: number;
  cont_imob: string;
  cont_amort: string;
}

/** HG 2139 fixed-asset classification catalogue. */
export class AssetClassesRepo {
  constructor(private readonly db: DbHandle) {}

  list(search?: string): AssetClassRow[] {
    if (search?.trim()) {
      const q = `%${search.trim()}%`;
      return this.db
        .query<AssetClassRow, [string, string]>(
          `SELECT cod, denumire, durata_min_ani, durata_max_ani, cont_imob, cont_amort
           FROM imobilizari_clase WHERE cod LIKE ? OR denumire LIKE ? ORDER BY cod`
        )
        .all(q, q);
    }
    return this.db
      .query<AssetClassRow, []>(
        `SELECT cod, denumire, durata_min_ani, durata_max_ani, cont_imob, cont_amort
         FROM imobilizari_clase ORDER BY cod`
      )
      .all();
  }

  create(input: AssetClassRow): AssetClassRow {
    const cod = input.cod.trim();
    if (!cod || !input.denumire.trim()) throw new Error("Code and name are required");
    this.db
      .query(
        `INSERT INTO imobilizari_clase (cod, denumire, durata_min_ani, durata_max_ani, cont_imob, cont_amort)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        cod,
        input.denumire.trim(),
        Math.max(1, Math.trunc(input.durata_min_ani || 1)),
        Math.max(1, Math.trunc(input.durata_max_ani || 5)),
        input.cont_imob.trim() || "2131",
        input.cont_amort.trim() || "2813"
      );
    return this.db.query<AssetClassRow, [string]>(`SELECT * FROM imobilizari_clase WHERE cod = ?`).get(cod)!;
  }

  update(cod: string, patch: Partial<Omit<AssetClassRow, "cod">>): AssetClassRow {
    const existing = this.db.query<AssetClassRow, [string]>(`SELECT * FROM imobilizari_clase WHERE cod = ?`).get(cod.trim());
    if (!existing) throw new Error(`Asset class '${cod}' not found`);
    this.db
      .query(
        `UPDATE imobilizari_clase
         SET denumire = ?, durata_min_ani = ?, durata_max_ani = ?, cont_imob = ?, cont_amort = ?
         WHERE cod = ?`
      )
      .run(
        patch.denumire?.trim() || existing.denumire,
        patch.durata_min_ani !== undefined ? Math.max(1, Math.trunc(patch.durata_min_ani)) : existing.durata_min_ani,
        patch.durata_max_ani !== undefined ? Math.max(1, Math.trunc(patch.durata_max_ani)) : existing.durata_max_ani,
        patch.cont_imob?.trim() || existing.cont_imob,
        patch.cont_amort?.trim() || existing.cont_amort,
        existing.cod
      );
    return this.db.query<AssetClassRow, [string]>(`SELECT * FROM imobilizari_clase WHERE cod = ?`).get(existing.cod)!;
  }

  delete(cod: string): { deleted: boolean } {
    const res = this.db.query(`DELETE FROM imobilizari_clase WHERE cod = ?`).run(cod.trim());
    return { deleted: res.changes > 0 };
  }
}
