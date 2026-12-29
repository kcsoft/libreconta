import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { nextRecno } from "@libreconta/domain-master";
import { PeriodLockService } from "./period-guard.ts";

export type JournalSourceType =
  | "MANUAL"
  | "INTRARE"
  | "IESIRE"
  | "TREZORERIE"
  | "BON_CONSUM"
  | "PRODUCTIE"
  | "SALARII"
  | "AMORTIZARE"
  | "CV_AVANS"
  | "IMPOZIT"
  | "DESC_371"
  | "INCH_TVA"
  | "INCH_CV"
  | "INCH_AN"
  | "REEVAL_VALUTA";

export interface JournalEntryRow {
  _recno: number;
  batch_id: number;
  id_nota: number;
  validat: string;
  cont_d: string;
  cont_c: string;
  suma: string;
  suma_bani: number;
  cod_valuta: string;
  curs: string;
  suma_val: string;
  explicatie: string;
  data: string;
  id_cont_d: string;
  id_cont_c: string;
  ndp: string;
  fel_d: string;
  tip: string;
  cod: string;
  source_type?: string;
}

export interface PostJournalLine {
  id_nota?: number;
  batch_id?: number;
  data: string; // YYYY-MM-DD
  cont_d: string;
  cont_c: string;
  suma: string;
  cod_valuta?: string;
  curs?: string;
  suma_val?: string;
  explicatie?: string;
  ndp?: string;   // document number
  fel_d?: string; // document kind (FF, CH, OP, NC, INCH)
  tip?: string;   // I=intrare, E=iesire, C=casa, B=banca, N=nota contabila, Z=inchidere
  cod?: string;   // partner code
  validat?: boolean;
}

export interface LedgerLine {
  data: string;
  id_nota: number;
  ndp: string;
  fel_d: string;
  explicatie: string;
  corespondent: string;
  debit: string;
  credit: string;
  sold_d: string;
  sold_c: string;
}

export class JournalRepo {
  constructor(private readonly db: DbHandle) {}

  nextNotaId(): number {
    const r1 = this.db.query<{ m: number | null }>(`SELECT MAX(id_nota) as m FROM registru`).get()?.m ?? 0;
    const r2 = this.db.query<{ m: number | null }>(`SELECT MAX(id) as m FROM journal_batches`).get()?.m ?? 0;
    return Math.max(r1, r2) + 1;
  }

  /**
   * Allocate or replace an idempotent, source-scoped journal batch (`journal_batches`).
   * Guarantees zero `id_nota` collisions across Purchases, Sales, Treasury, Stock, Payroll, and Closing!
   */
  postSourceBatch(input: {
    source_type: JournalSourceType;
    source_id: string | number;
    posted_date: string;
    actor_cod?: string;
    lines: PostJournalLine[];
  }): number {
    const srcId = String(input.source_id);
    const tx = this.db.transaction(() => {
      // Remove any prior batch for this exact (source_type, source_id)
      this.deleteSourceBatch(input.source_type, srcId);

      const nonZero = input.lines.filter((l) => Decimal.from(l.suma).toMinorUnits(2) !== 0);
      if (nonZero.length === 0) return 0;

      const ins = this.db
        .query(
          `INSERT INTO journal_batches (source_type, source_id, posted_date, actor_cod)
           VALUES (?, ?, ?, ?)`
        )
        .run(input.source_type, srcId, input.posted_date, input.actor_cod ?? "");

      let batchId = Number(ins.lastInsertRowid);
      const maxExisting = this.db.query<{ m: number | null }>(`SELECT MAX(id_nota) as m FROM registru`).get()?.m ?? 0;
      const idNota = Math.max(batchId, maxExisting + 1);
      if (idNota !== batchId) {
        // Advance journal_batches sequence so future batch IDs stay >= id_nota
        this.db.query(`UPDATE journal_batches SET id = ? WHERE id = ?`).run(idNota, batchId);
        batchId = idNota;
      }

      for (const l of nonZero) {
        this.insertLineRaw(l, idNota, batchId);
      }
      return idNota;
    });
    return tx();
  }

  /** Delete ONLY the `registru` lines belonging to `(source_type, source_id)`. */
  deleteSourceBatch(sourceType: JournalSourceType, sourceId: string | number): number {
    const srcId = String(sourceId);
    const existing = this.db
      .query<{ id: number }, [string, string]>(
        `SELECT id FROM journal_batches WHERE source_type = ? AND source_id = ? LIMIT 1`
      )
      .get(sourceType, srcId);
    if (!existing) return 0;

    const tx = this.db.transaction(() => {
      const res = this.db
        .query(`DELETE FROM registru WHERE batch_id = ? OR (batch_id = 0 AND id_nota = ?)`)
        .run(existing.id, existing.id);
      this.db.query(`DELETE FROM journal_batches WHERE id = ?`).run(existing.id);
      return res.changes;
    });
    return tx();
  }

  private insertLineRaw(line: PostJournalLine, idNota: number, batchId: number): void {
    const suma = Decimal.from(line.suma).round(2);
    const sumaBani = suma.toMinorUnits(2);
    if (sumaBani === 0) return;

    const sumaVal = Decimal.from(line.suma_val ?? "0").round(2);
    const curs = Decimal.from(line.curs ?? "0").round(4);
    const recno = nextRecno(this.db, "registru");
    const contD = line.cont_d.trim();
    const contC = line.cont_c.trim();

    this.db
      .query(
        `INSERT INTO registru (
           _recno, batch_id, id_nota, validat, ip, cont_d, cont_c, suma, suma_bani,
           cod_valuta, curs, curs_micro, suma_val, suma_val_bani, tva,
           explicatie, data, id_cont_d, id_cont_c, categorie, ndp, fel_d, tip, cod
         ) VALUES (?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, '0.00', ?, ?, ?, ?, '', ?, ?, ?, ?)`
      )
      .run(
        recno,
        batchId,
        idNota,
        line.validat === false ? "" : "V",
        contD,
        contC,
        suma.toFixed(2),
        sumaBani,
        (line.cod_valuta ?? "").trim(),
        curs.toFixed(4),
        curs.toMinorUnits(4),
        sumaVal.toFixed(2),
        sumaVal.toMinorUnits(2),
        (line.explicatie ?? "").trim(),
        line.data,
        contD,
        contC,
        (line.ndp ?? "").trim(),
        (line.fel_d ?? "NC").trim(),
        (line.tip ?? "N").trim(),
        (line.cod ?? "").trim()
      );
  }

  postLine(line: PostJournalLine): number {
    const sumaBani = Decimal.from(line.suma).toMinorUnits(2);
    if (sumaBani === 0) return line.id_nota ?? 0;
    if (line.id_nota !== undefined) {
      this.insertLineRaw(line, line.id_nota, line.batch_id ?? 0);
      return line.id_nota;
    }
    const uniqueKey = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return this.postSourceBatch({
      source_type: "MANUAL",
      source_id: uniqueKey,
      posted_date: line.data,
      lines: [line],
    });
  }

  postBatch(lines: PostJournalLine[], idNota?: number): number {
    if (idNota !== undefined) {
      const tx = this.db.transaction(() => {
        for (const l of lines) this.insertLineRaw(l, idNota, l.batch_id ?? 0);
        return idNota;
      });
      return tx();
    }
    const firstDate = lines[0]?.data ?? new Date().toISOString().slice(0, 10);
    const uniqueKey = `batch-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return this.postSourceBatch({
      source_type: "MANUAL",
      source_id: uniqueKey,
      posted_date: firstDate,
      lines,
    });
  }

  deleteByNota(idNota: number): number {
    const res = this.db.query(`DELETE FROM registru WHERE id_nota = ?`).run(idNota);
    this.db.query(`DELETE FROM journal_batches WHERE id = ?`).run(idNota);
    return res.changes;
  }

  private getSingleEntryByNota(idNota: number): JournalEntryRow | null {
    return (
      this.db
        .query<JournalEntryRow, [number]>(
          `SELECT r._recno, COALESCE(r.batch_id, 0) as batch_id, r.id_nota, r.validat, r.cont_d, r.cont_c, r.suma,
                  COALESCE(r.suma_bani, 0) as suma_bani, r.cod_valuta, r.curs, r.suma_val,
                  r.explicatie, r.data, r.id_cont_d, r.id_cont_c, r.ndp, r.fel_d, r.tip, r.cod,
                  COALESCE(b.source_type, '') as source_type
           FROM registru r
           LEFT JOIN journal_batches b ON b.id = r.batch_id
           WHERE r.id_nota = ?
           ORDER BY r._recno LIMIT 1`
        )
        .get(idNota) ?? null
    );
  }

  /** Create a validated manual journal entry (`MANUAL` provenance) with period-lock enforcement. */
  createManualEntry(input: {
    data: string;
    cont_d: string;
    cont_c: string;
    suma: string;
    explicatie?: string;
    ndp?: string;
    fel_d?: string;
    cod_valuta?: string;
    curs?: string;
    suma_val?: string;
    cod?: string;
  }): JournalEntryRow {
    const contD = input.cont_d.trim();
    const contC = input.cont_c.trim();
    if (!contD || !contC) throw new Error("Debit and credit accounts are required");
    if (contD === contC) throw new Error("Debit and credit accounts must differ");
    const suma = Decimal.from(input.suma).round(2);
    if (suma.toMinorUnits(2) <= 0) throw new Error("Journal entry amount must be positive");
    new PeriodLockService(this.db).assertDateOpen(input.data, "Manual journal entry");

    const idNota = this.postLine({
      data: input.data,
      cont_d: contD,
      cont_c: contC,
      suma: suma.toFixed(2),
      explicatie: input.explicatie ?? "",
      ndp: input.ndp ?? "",
      fel_d: input.fel_d || "NC",
      tip: "N",
      cod_valuta: input.cod_valuta,
      curs: input.curs,
      suma_val: input.suma_val,
      cod: input.cod,
    });
    const row = this.getSingleEntryByNota(idNota);
    if (!row) throw new Error("Failed to read created manual journal entry");
    return row;
  }

  /** Update an existing `MANUAL` journal entry (refuses system-generated batches). */
  updateManualEntry(
    idNota: number,
    patch: {
      data: string;
      cont_d: string;
      cont_c: string;
      suma: string;
      explicatie?: string;
      ndp?: string;
      fel_d?: string;
      cod_valuta?: string;
      curs?: string;
      suma_val?: string;
      cod?: string;
    }
  ): JournalEntryRow {
    const existing = this.getSingleEntryByNota(idNota);
    if (!existing) throw new Error(`Journal entry #${idNota} not found`);
    if (existing.source_type !== "MANUAL") {
      throw new Error(`Journal entry #${idNota} is system-generated (${existing.source_type || "auto"}) and cannot be edited manually`);
    }
    const contD = patch.cont_d.trim();
    const contC = patch.cont_c.trim();
    if (!contD || !contC) throw new Error("Debit and credit accounts are required");
    if (contD === contC) throw new Error("Debit and credit accounts must differ");
    const suma = Decimal.from(patch.suma).round(2);
    if (suma.toMinorUnits(2) <= 0) throw new Error("Journal entry amount must be positive");

    const lock = new PeriodLockService(this.db);
    lock.assertDateOpen(existing.data, "Edit manual journal entry");
    lock.assertDateOpen(patch.data, "Edit manual journal entry");

    const sumaVal = Decimal.from(patch.suma_val ?? "0").round(2);
    const curs = Decimal.from(patch.curs ?? "0").round(4);
    const tx = this.db.transaction(() => {
      this.db
        .query(
          `UPDATE registru
           SET data = ?, cont_d = ?, cont_c = ?, id_cont_d = ?, id_cont_c = ?,
               suma = ?, suma_bani = ?, cod_valuta = ?, curs = ?, curs_micro = ?,
               suma_val = ?, suma_val_bani = ?, explicatie = ?, ndp = ?, fel_d = ?, cod = ?
           WHERE id_nota = ?`
        )
        .run(
          patch.data,
          contD,
          contC,
          contD,
          contC,
          suma.toFixed(2),
          suma.toMinorUnits(2),
          (patch.cod_valuta ?? "").trim(),
          curs.toFixed(4),
          curs.toMinorUnits(4),
          sumaVal.toFixed(2),
          sumaVal.toMinorUnits(2),
          (patch.explicatie ?? "").trim(),
          (patch.ndp ?? "").trim(),
          (patch.fel_d || "NC").trim(),
          (patch.cod ?? "").trim(),
          idNota
        );
      this.db.query(`UPDATE journal_batches SET posted_date = ? WHERE id = ?`).run(patch.data, existing.batch_id);
    });
    tx();
    return this.getSingleEntryByNota(idNota)!;
  }

  /** Delete an existing `MANUAL` journal entry (refuses system-generated batches). */
  deleteManualEntry(idNota: number): { deleted: number } {
    const existing = this.getSingleEntryByNota(idNota);
    if (!existing) throw new Error(`Journal entry #${idNota} not found`);
    if (existing.source_type !== "MANUAL") {
      throw new Error(`Journal entry #${idNota} is system-generated (${existing.source_type || "auto"}) and cannot be deleted manually`);
    }
    new PeriodLockService(this.db).assertDateOpen(existing.data, "Delete manual journal entry");
    return { deleted: this.deleteByNota(idNota) };
  }

  listEntries(filter?: { fromDate?: string; toDate?: string; onlyValidated?: boolean }): JournalEntryRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter?.onlyValidated !== false) clauses.push("r.validat = 'V'");
    if (filter?.fromDate) {
      clauses.push("r.data >= ?");
      params.push(filter.fromDate);
    }
    if (filter?.toDate) {
      clauses.push("r.data <= ?");
      params.push(filter.toDate);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<JournalEntryRow, string[]>(
        `SELECT r._recno, COALESCE(r.batch_id, 0) as batch_id, r.id_nota, r.validat, r.cont_d, r.cont_c, r.suma,
                COALESCE(r.suma_bani, 0) as suma_bani, r.cod_valuta, r.curs, r.suma_val,
                r.explicatie, r.data, r.id_cont_d, r.id_cont_c, r.ndp, r.fel_d, r.tip, r.cod,
                COALESCE(b.source_type, '') as source_type
         FROM registru r
         LEFT JOIN journal_batches b ON b.id = r.batch_id
         ${where} ORDER BY r.data, r.id_nota, r._recno`
      )
      .all(...params);
  }

  /**
   * Account ledger (Fisa de cont) using integer `suma_bani` arithmetic.
   * Seeds running balance from `conturi` opening balances (`deb_init_bani - cred_init_bani`)
   * plus prior-period validated movements (`yearStart <= data < fromDate`) so ending balances
   * reconcile 100% with `TrialBalanceService`.
   */
  accountLedger(cont: string, fromDate: string, toDate: string): LedgerLine[] {
    const trimmed = cont.trim();
    const prefix = `${trimmed}.%`;
    const yearStart = `${fromDate.slice(0, 4)}-01-01`;

    // 1. Opening balance from Chart of Accounts (`conturi`)
    const initRow = this.db
      .query<{ deb: number; cred: number }, [string, string]>(
        `SELECT COALESCE(SUM(deb_init_bani), 0) as deb, COALESCE(SUM(cred_init_bani), 0) as cred
         FROM conturi WHERE cont = ? OR cont LIKE ?`
      )
      .get(trimmed, prefix);

    // 2. Prior-period validated movements inside the same fiscal year (`yearStart <= data < fromDate`)
    const priorDeb =
      this.db
        .query<{ s: number }, [string, string, string, string]>(
          `SELECT COALESCE(SUM(suma_bani), 0) as s FROM registru
           WHERE validat = 'V' AND data >= ? AND data < ? AND (id_cont_d = ? OR id_cont_d LIKE ?)`
        )
        .get(yearStart, fromDate, trimmed, prefix)?.s ?? 0;
    const priorCred =
      this.db
        .query<{ s: number }, [string, string, string, string]>(
          `SELECT COALESCE(SUM(suma_bani), 0) as s FROM registru
           WHERE validat = 'V' AND data >= ? AND data < ? AND (id_cont_c = ? OR id_cont_c LIKE ?)`
        )
        .get(yearStart, fromDate, trimmed, prefix)?.s ?? 0;

    let runningBani = (initRow?.deb ?? 0) - (initRow?.cred ?? 0) + priorDeb - priorCred;

    const rows = this.db
      .query<JournalEntryRow, [string, string, string, string, string, string]>(
        `SELECT _recno, COALESCE(batch_id, 0) as batch_id, id_nota, validat, cont_d, cont_c, suma,
                COALESCE(suma_bani, 0) as suma_bani, cod_valuta, curs, suma_val,
                explicatie, data, id_cont_d, id_cont_c, ndp, fel_d, tip, cod
         FROM registru
         WHERE validat = 'V' AND data >= ? AND data <= ?
           AND (id_cont_d = ? OR id_cont_d LIKE ? OR id_cont_c = ? OR id_cont_c LIKE ?)
         ORDER BY data, id_nota, _recno`
      )
      .all(fromDate, toDate, trimmed, prefix, trimmed, prefix);

    const out: LedgerLine[] = [];
    for (const r of rows) {
      const isD = r.id_cont_d === trimmed || r.id_cont_d.startsWith(`${trimmed}.`);
      const isC = r.id_cont_c === trimmed || r.id_cont_c.startsWith(`${trimmed}.`);
      const amtBani = r.suma_bani || Decimal.from(r.suma).toMinorUnits(2);
      const debBani = isD ? amtBani : 0;
      const credBani = isC ? amtBani : 0;
      runningBani += debBani - credBani;
      out.push({
        data: r.data,
        id_nota: r.id_nota,
        ndp: r.ndp,
        fel_d: r.fel_d,
        explicatie: r.explicatie,
        corespondent: isD ? r.id_cont_c : r.id_cont_d,
        debit: Decimal.fromMinorUnits(debBani, 2).toFixed(2),
        credit: Decimal.fromMinorUnits(credBani, 2).toFixed(2),
        sold_d: runningBani > 0 ? Decimal.fromMinorUnits(runningBani, 2).toFixed(2) : "0.00",
        sold_c: runningBani < 0 ? Decimal.fromMinorUnits(-runningBani, 2).toFixed(2) : "0.00",
      });
    }
    return out;
  }
}
