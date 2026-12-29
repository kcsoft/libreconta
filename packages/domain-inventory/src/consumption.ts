import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { nextRecno } from "@libreconta/domain-master";
import { JournalRepo, PeriodLockService, type PostJournalLine } from "@libreconta/domain-accounting";
import { StockLedgerService, type ValuationMethod } from "./stock.ts";

export interface ConsumptionLineInput {
  cod_art: string;
  denumire: string;
  um?: string;
  cantitate: string;
  cont_che?: string;
  cont_stoc?: string;
}

export interface ConsumptionVoucherRow {
  id: number;
  nr: string;
  data: string;
  gestiune: string;
  explicatie: string;
  valoare: string;
  validat: string;
}

/**
 * Reversible Consumption Vouchers (`bonuri` + `bon_det`).
 * Uses `journal_batches` (`BON_CONSUM`) and `stock_lot_allocations` so `unvalidate()`
 * cleanly restores both stock lots and General Ledger postings!
 */
export class ConsumptionService {
  private readonly stock: StockLedgerService;
  private readonly journal: JournalRepo;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.stock = new StockLedgerService(db);
    this.journal = new JournalRepo(db);
    this.periodLock = new PeriodLockService(db);
  }

  private nextId(): number {
    const r = this.db.query<{ m: number | null }>(`SELECT MAX(id) as m FROM bonuri`).get();
    return (r?.m ?? 0) + 1;
  }

  createAndValidate(input: {
    nr: string;
    data: string;
    gestiune: string;
    explicatie?: string;
    method?: ValuationMethod;
    lines: ConsumptionLineInput[];
  }): { voucher: ConsumptionVoucherRow; id_nota: number } {
    this.periodLock.assertDateOpen(input.data, "Consumption voucher");
    if (input.lines.length === 0) throw new Error("Consumption voucher requires at least one line");

    const tx = this.db.transaction(() => {
      const id = this.nextId();
      let totalVal = Decimal.ZERO;
      let nextDetId =
        (this.db.query<{ m: number | null }>(`SELECT MAX(id_u) as m FROM bon_det`).get()?.m ?? 0) + 1;
      const postings: PostJournalLine[] = [];

      for (const l of input.lines) {
        const costRes = this.stock.consumeStock({
          doc_id: id,
          data: input.data,
          cod_art: l.cod_art,
          gestiune: input.gestiune,
          cantitate: l.cantitate,
          method: input.method ?? "FIFO",
          tip_doc: "BC",
          nr_doc: input.nr,
        });
        totalVal = totalVal.add(costRes.total_cost);

        this.db
          .query(
            `INSERT INTO bon_det (_recno, id, id_u, validat, data, gestiune, cod, denumire, um, cantitate, pret)
             VALUES (?, ?, ?, 'V', ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            nextRecno(this.db, "bon_det"),
            id,
            nextDetId++,
            input.data,
            input.gestiune,
            l.cod_art,
            l.denumire,
            l.um ?? "BUC",
            costRes.quantity,
            costRes.unit_cost
          );

        postings.push({
          data: input.data,
          cont_d: l.cont_che ?? "601",
          cont_c: l.cont_stoc ?? "301",
          suma: costRes.total_cost,
          explicatie: `Bon consum ${input.nr} - ${l.denumire}`,
          ndp: input.nr,
          fel_d: "BC",
          tip: "N",
        });
      }

      this.db
        .query(
          `INSERT INTO bonuri (_recno, id, nr, data, gestiune, explicatie, valoare, validat)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'V')`
        )
        .run(
          nextRecno(this.db, "bonuri"),
          id,
          input.nr.trim(),
          input.data,
          input.gestiune,
          input.explicatie ?? `Bon consum ${input.nr}`,
          totalVal.toFixed(2)
        );

      const idNota = this.journal.postSourceBatch({
        source_type: "BON_CONSUM",
        source_id: id,
        posted_date: input.data,
        lines: postings,
      });
      const voucher = this.db
        .query<ConsumptionVoucherRow, [number]>(
          `SELECT id, nr, data, gestiune, explicatie, valoare, validat FROM bonuri WHERE id = ?`
        )
        .get(id)!;
      return { voucher, id_nota: idNota };
    });

    return tx();
  }

  list(filter?: { fromDate?: string; toDate?: string; gestiune?: string }): ConsumptionVoucherRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter?.fromDate) {
      clauses.push("data >= ?");
      params.push(filter.fromDate);
    }
    if (filter?.toDate) {
      clauses.push("data <= ?");
      params.push(filter.toDate);
    }
    if (filter?.gestiune?.trim()) {
      clauses.push("gestiune = ?");
      params.push(filter.gestiune.trim());
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<ConsumptionVoucherRow, string[]>(
        `SELECT id, nr, data, gestiune, explicatie, valoare, validat FROM bonuri ${where} ORDER BY data DESC, id DESC`
      )
      .all(...params);
  }

  /** Atomically unvalidate a consumption voucher, restoring consumed stock lots and reversing GL postings! */
  unvalidate(voucherId: number): ConsumptionVoucherRow {
    const v = this.db
      .query<ConsumptionVoucherRow, [number]>(
        `SELECT id, nr, data, gestiune, explicatie, valoare, validat FROM bonuri WHERE id = ?`
      )
      .get(voucherId);
    if (!v) throw new Error(`Consumption voucher ${voucherId} not found`);
    this.periodLock.assertDateOpen(v.data, "Unvalidate consumption voucher");

    const tx = this.db.transaction(() => {
      this.stock.reverseOutboundByDocument("BC", voucherId);
      this.journal.deleteSourceBatch("BON_CONSUM", voucherId);
      this.db.query(`UPDATE bonuri SET validat = '' WHERE id = ?`).run(voucherId);
      this.db.query(`UPDATE bon_det SET validat = '' WHERE id = ?`).run(voucherId);
      return this.db
        .query<ConsumptionVoucherRow, [number]>(
          `SELECT id, nr, data, gestiune, explicatie, valoare, validat FROM bonuri WHERE id = ?`
        )
        .get(voucherId)!;
    });
    return tx();
  }
}
