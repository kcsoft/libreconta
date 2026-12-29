import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { JournalRepo, type PostJournalLine } from "./journal.ts";
import { PeriodLockService } from "./period-guard.ts";

export interface DeferredItemRow {
  id: number;
  tip: "CHELTUIALA" | "VENIT";
  descriere: string;
  nr_doc: string;
  data_start: string;
  nr_luni: number;
  valoare_totala: string;
  valoare_lunara: string;
  valoare_alocata: string;
  cont_avans: string;
  cont_coresp: string;
  stare: "ACTIV" | "FINALIZAT";
}

export interface DeferredAllocationResult {
  year: number;
  month: number;
  items_allocated: number;
  total_expenses_471: string;
  total_income_472: string;
  id_nota: number;
}

function monthEndIso(year: number, month: number): string {
  const mm = String(month).padStart(2, "0");
  const ld = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${mm}-${String(ld).padStart(2, "0")}`;
}

/**
 * Deferred Expenses (471) & Deferred Income (472) monthly allocation engine.
 */
export class DeferredService {
  private readonly journal: JournalRepo;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.journal = new JournalRepo(db);
    this.periodLock = new PeriodLockService(db);
  }

  list(filter?: { tip?: "CHELTUIALA" | "VENIT"; stare?: string; search?: string }): DeferredItemRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter?.tip) {
      clauses.push("tip = ?");
      params.push(filter.tip);
    }
    if (filter?.stare?.trim()) {
      clauses.push("stare = ?");
      params.push(filter.stare.trim().toUpperCase());
    }
    if (filter?.search?.trim()) {
      const q = `%${filter.search.trim()}%`;
      clauses.push("(descriere LIKE ? OR nr_doc LIKE ? OR cont_coresp LIKE ?)");
      params.push(q, q, q);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<DeferredItemRow, string[]>(`SELECT * FROM cv_avans ${where} ORDER BY data_start DESC, id DESC`)
      .all(...params);
  }

  create(input: {
    tip: "CHELTUIALA" | "VENIT";
    descriere: string;
    nr_doc?: string;
    data_start: string;
    nr_luni: number;
    valoare_totala: string;
    cont_avans?: string;
    cont_coresp: string;
  }): DeferredItemRow {
    if (!input.descriere.trim()) throw new Error("Description is required");
    const total = Decimal.from(input.valoare_totala).round(2);
    if (total.toMinorUnits(2) <= 0) throw new Error("Total amount must be positive");
    const luni = Math.max(1, Math.trunc(input.nr_luni));
    const lunara = total.div(luni, 2);
    const contAvans = input.cont_avans?.trim() || (input.tip === "CHELTUIALA" ? "471" : "472");

    const res = this.db
      .query(
        `INSERT INTO cv_avans (
           tip, descriere, nr_doc, data_start, nr_luni,
           valoare_totala, valoare_lunara, valoare_alocata, cont_avans, cont_coresp, stare
         ) VALUES (?, ?, ?, ?, ?, ?, ?, '0.00', ?, ?, 'ACTIV')`
      )
      .run(
        input.tip,
        input.descriere.trim(),
        input.nr_doc?.trim() ?? "",
        input.data_start,
        luni,
        total.toFixed(2),
        lunara.toFixed(2),
        contAvans,
        input.cont_coresp.trim()
      );
    return this.db.query<DeferredItemRow, [number]>(`SELECT * FROM cv_avans WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  delete(id: number): { deleted: boolean } {
    const tx = this.db.transaction(() => {
      this.db.query(`DELETE FROM cv_avans_aloc WHERE cv_id = ?`).run(id);
      const res = this.db.query(`DELETE FROM cv_avans WHERE id = ?`).run(id);
      return res.changes > 0;
    });
    return { deleted: tx() };
  }

  /** Idempotently allocate monthly 471/472 installments for `(year, month)`. */
  runMonthlyAllocation(year: number, month: number): DeferredAllocationResult {
    const toDate = monthEndIso(year, month);
    const periodKey = `${year}-${String(month).padStart(2, "0")}`;
    this.periodLock.assertDateOpen(toDate, "Deferred 471/472 allocation");

    const tx = this.db.transaction(() => {
      // Revert any prior allocation for this period
      const prior = this.db
        .query<{ cv_id: number; valoare: string }, [number, number]>(
          `SELECT cv_id, valoare FROM cv_avans_aloc WHERE an = ? AND luna = ?`
        )
        .all(year, month);
      for (const p of prior) {
        const row = this.db.query<DeferredItemRow, [number]>(`SELECT * FROM cv_avans WHERE id = ?`).get(p.cv_id);
        if (!row) continue;
        const prevAlloc = Decimal.from(row.valoare_alocata).sub(p.valoare);
        this.db
          .query(`UPDATE cv_avans SET valoare_alocata = ?, stare = 'ACTIV' WHERE id = ?`)
          .run((prevAlloc.cmp(Decimal.ZERO) > 0 ? prevAlloc : Decimal.ZERO).toFixed(2), row.id);
      }
      this.db.query(`DELETE FROM cv_avans_aloc WHERE an = ? AND luna = ?`).run(year, month);
      this.journal.deleteSourceBatch("CV_AVANS", periodKey);

      const items = this.db
        .query<DeferredItemRow, [string]>(
          `SELECT * FROM cv_avans WHERE stare = 'ACTIV' AND data_start <= ? ORDER BY id`
        )
        .all(toDate);

      const postings: PostJournalLine[] = [];
      let totExp = Decimal.ZERO;
      let totInc = Decimal.ZERO;
      let count = 0;

      for (const item of items) {
        const rem = Decimal.from(item.valoare_totala).sub(item.valoare_alocata);
        if (rem.toMinorUnits(2) <= 0) continue;
        let alloc = Decimal.from(item.valoare_lunara);
        if (alloc.cmp(rem) > 0) alloc = rem;
        if (alloc.toMinorUnits(2) <= 0) continue;

        const nextAlloc = Decimal.from(item.valoare_alocata).add(alloc);
        const nextRem = Decimal.from(item.valoare_totala).sub(nextAlloc);
        const nextStare = nextRem.toMinorUnits(2) <= 0 ? "FINALIZAT" : "ACTIV";

        this.db
          .query(`UPDATE cv_avans SET valoare_alocata = ?, stare = ? WHERE id = ?`)
          .run(nextAlloc.toFixed(2), nextStare, item.id);
        this.db
          .query(`INSERT INTO cv_avans_aloc (cv_id, an, luna, valoare, id_nota) VALUES (?, ?, ?, ?, 0)`)
          .run(item.id, year, month, alloc.toFixed(2));

        if (item.tip === "CHELTUIALA") {
          totExp = totExp.add(alloc);
          postings.push({
            data: toDate,
            cont_d: item.cont_coresp,
            cont_c: item.cont_avans || "471",
            suma: alloc.toFixed(2),
            explicatie: `Scadenta chelt. in avans ${periodKey} — ${item.descriere}`,
            ndp: item.nr_doc || `CV-${item.id}`,
            fel_d: "INCH",
            tip: "Z",
          });
        } else {
          totInc = totInc.add(alloc);
          postings.push({
            data: toDate,
            cont_d: item.cont_avans || "472",
            cont_c: item.cont_coresp,
            suma: alloc.toFixed(2),
            explicatie: `Scadenta venit in avans ${periodKey} — ${item.descriere}`,
            ndp: item.nr_doc || `CV-${item.id}`,
            fel_d: "INCH",
            tip: "Z",
          });
        }
        count++;
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "CV_AVANS",
        source_id: periodKey,
        posted_date: toDate,
        lines: postings,
      });
      if (idNota > 0) {
        this.db
          .query(`UPDATE cv_avans_aloc SET id_nota = ? WHERE an = ? AND luna = ?`)
          .run(idNota, year, month);
      }

      return {
        year,
        month,
        items_allocated: count,
        total_expenses_471: totExp.toFixed(2),
        total_income_472: totInc.toFixed(2),
        id_nota: idNota,
      };
    });
    return tx();
  }
}
