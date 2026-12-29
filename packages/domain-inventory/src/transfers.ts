import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { nextRecno } from "@libreconta/domain-master";
import { PeriodLockService } from "@libreconta/domain-accounting";
import { StockLedgerService, type ValuationMethod } from "./stock.ts";

export interface TransferResult {
  id: number;
  nr: string;
  from_warehouse: string;
  to_warehouse: string;
  total_value: string;
}

export interface TransferRow {
  id: number;
  nr: string;
  data: string;
  gestiune1: string;
  gestiune2: string;
  valoare: string;
  explicatie: string;
  validat: string;
}

export class TransferService {
  private readonly stock: StockLedgerService;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.stock = new StockLedgerService(db);
    this.periodLock = new PeriodLockService(db);
  }

  private nextId(): number {
    const r = this.db.query<{ m: number | null }>(`SELECT MAX(id) as m FROM transferuri`).get();
    return (r?.m ?? 0) + 1;
  }

  transfer(input: {
    nr: string;
    data: string;
    from_warehouse: string;
    to_warehouse: string;
    method?: ValuationMethod;
    explicatie?: string;
    lines: Array<{ cod_art: string; cantitate: string }>;
  }): TransferResult {
    this.periodLock.assertDateOpen(input.data, "Warehouse transfer");
    if (input.from_warehouse === input.to_warehouse) {
      throw new Error("Source and destination warehouses must differ");
    }
    const tx = this.db.transaction(() => {
      const id = this.nextId();
      let totalVal = Decimal.ZERO;

      for (const l of input.lines) {
        const out = this.stock.consumeStock({
          doc_id: id,
          data: input.data,
          cod_art: l.cod_art,
          gestiune: input.from_warehouse,
          cantitate: l.cantitate,
          method: input.method ?? "FIFO",
          tip_doc: "TO",
          nr_doc: input.nr,
        });
        this.stock.receiveGoods({
          doc_id: id,
          data: input.data,
          cod_art: l.cod_art,
          gestiune: input.to_warehouse,
          cantitate: out.quantity,
          pret: out.unit_cost,
          tip_doc: "TI",
          nr_doc: input.nr,
        });
        totalVal = totalVal.add(out.total_cost);
      }

      this.db
        .query(
          `INSERT INTO transferuri (_recno, id, nr, data, gestiune1, gestiune2, is_gv, valoare, explicatie, validat)
           VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, 'V')`
        )
        .run(
          nextRecno(this.db, "transferuri"),
          id,
          input.nr.trim(),
          input.data,
          input.from_warehouse,
          input.to_warehouse,
          totalVal.toFixed(2),
          input.explicatie ?? `Transfer ${input.from_warehouse} -> ${input.to_warehouse}`
        );

      return {
        id,
        nr: input.nr.trim(),
        from_warehouse: input.from_warehouse,
        to_warehouse: input.to_warehouse,
        total_value: totalVal.toFixed(2),
      };
    });
    return tx();
  }

  list(filter?: { fromDate?: string; toDate?: string }): TransferRow[] {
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
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<TransferRow, string[]>(
        `SELECT id, nr, data, gestiune1, gestiune2, valoare, explicatie, validat
         FROM transferuri ${where} ORDER BY data DESC, id DESC`
      )
      .all(...params);
  }

  /** Atomically reverse a warehouse transfer (removes destination inbound lot & restores source lot). */
  unvalidate(id: number): TransferRow {
    const row = this.db
      .query<TransferRow, [number]>(
        `SELECT id, nr, data, gestiune1, gestiune2, valoare, explicatie, validat
         FROM transferuri WHERE id = ? LIMIT 1`
      )
      .get(id);
    if (!row) throw new Error(`Transfer #${id} not found`);
    if (row.validat !== "V") throw new Error(`Transfer #${id} is not validated`);
    this.periodLock.assertDateOpen(row.data, "Unvalidate warehouse transfer");

    const tx = this.db.transaction(() => {
      this.stock.removeInboundByDocument("TI", id);
      this.stock.reverseOutboundByDocument("TO", id);
      this.db.query(`UPDATE transferuri SET validat = '' WHERE id = ?`).run(id);
    });
    tx();
    return { ...row, validat: "" };
  }
}
