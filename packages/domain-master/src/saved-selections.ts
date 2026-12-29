import type { DbHandle } from "@libreconta/db";

export interface SavedSelectionRow {
  id: number;
  screen: string;
  name: string;
  filters_json: string;
  created_at: string;
}

/**
 * Saved multi-field filter presets for reports & tables.
 */
export class SavedSelectionsRepo {
  constructor(private readonly db: DbHandle) {}

  list(screen?: string): SavedSelectionRow[] {
    if (screen?.trim()) {
      return this.db
        .query<SavedSelectionRow, [string]>(
          `SELECT id, screen, name, filters_json, created_at
           FROM saved_selections WHERE screen = ? ORDER BY name, id`
        )
        .all(screen.trim());
    }
    return this.db
      .query<SavedSelectionRow, []>(
        `SELECT id, screen, name, filters_json, created_at
         FROM saved_selections ORDER BY screen, name, id`
      )
      .all();
  }

  save(input: { screen: string; name: string; filters: Record<string, string> }): SavedSelectionRow {
    const screen = input.screen.trim();
    const name = input.name.trim();
    if (!screen || !name) throw new Error("Screen and selection name are required");
    const json = JSON.stringify(input.filters ?? {});
    const existing = this.db
      .query<SavedSelectionRow, [string, string]>(
        `SELECT * FROM saved_selections WHERE screen = ? AND name = ? LIMIT 1`
      )
      .get(screen, name);
    if (existing) {
      this.db
        .query(`UPDATE saved_selections SET filters_json = ? WHERE id = ?`)
        .run(json, existing.id);
      return this.db.query<SavedSelectionRow, [number]>(`SELECT * FROM saved_selections WHERE id = ?`).get(existing.id)!;
    }
    const res = this.db
      .query(`INSERT INTO saved_selections (screen, name, filters_json) VALUES (?, ?, ?)`)
      .run(screen, name, json);
    const id = Number(res.lastInsertRowid);
    return this.db.query<SavedSelectionRow, [number]>(`SELECT * FROM saved_selections WHERE id = ?`).get(id)!;
  }

  delete(id: number): { deleted: boolean } {
    const res = this.db.query(`DELETE FROM saved_selections WHERE id = ?`).run(id);
    return { deleted: res.changes > 0 };
  }
}
