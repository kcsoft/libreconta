import type { DbHandle, UserRecord } from "@libreconta/db";

export interface AuditLogRow {
  id: number;
  created_at: string;
  actor_cod: string;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details_json: string;
}

/**
 * Append-only audit trail (`audit_log` table in `company.db`).
 */
export class AuditLogger {
  constructor(private readonly db: DbHandle) {}

  record(
    actor: Pick<UserRecord, "cod" | "utilizator">,
    action: string,
    entityType: string,
    entityId: string | number,
    details: Record<string, unknown> = {}
  ): number {
    const res = this.db
      .query(
        `INSERT INTO audit_log (actor_cod, actor_name, action, entity_type, entity_id, details_json)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(actor.cod, actor.utilizator, action, entityType, String(entityId), JSON.stringify(details));
    return Number(res.lastInsertRowid);
  }

  listRecent(limit = 100): AuditLogRow[] {
    return this.db
      .query<AuditLogRow, [number]>(`SELECT * FROM audit_log ORDER BY id DESC LIMIT ?`)
      .all(limit);
  }

  listFiltered(filter?: {
    actor?: string;
    action?: string;
    entityType?: string;
    entityId?: string;
    fromDate?: string;
    toDate?: string;
    limit?: number;
  }): AuditLogRow[] {
    const clauses: string[] = [];
    const params: (string | number)[] = [];
    if (filter?.actor?.trim()) {
      clauses.push("LOWER(actor_name) LIKE LOWER(?)");
      params.push(`%${filter.actor.trim()}%`);
    }
    if (filter?.action?.trim()) {
      clauses.push("LOWER(action) LIKE LOWER(?)");
      params.push(`%${filter.action.trim()}%`);
    }
    if (filter?.entityType?.trim()) {
      clauses.push("LOWER(entity_type) LIKE LOWER(?)");
      params.push(`%${filter.entityType.trim()}%`);
    }
    if (filter?.entityId?.trim()) {
      clauses.push("entity_id LIKE ?");
      params.push(`%${filter.entityId.trim()}%`);
    }
    if (filter?.fromDate?.trim()) {
      clauses.push("substr(created_at, 1, 10) >= ?");
      params.push(filter.fromDate.trim());
    }
    if (filter?.toDate?.trim()) {
      clauses.push("substr(created_at, 1, 10) <= ?");
      params.push(filter.toDate.trim());
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const limit = Math.min(1000, Math.max(1, filter?.limit ?? 200));
    params.push(limit);
    return this.db
      .query<AuditLogRow, (string | number)[]>(`SELECT * FROM audit_log ${where} ORDER BY id DESC LIMIT ?`)
      .all(...params);
  }
}
