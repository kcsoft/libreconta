import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { nextRecno } from "@libreconta/domain-master";
import { PeriodLockService, type StockMovementPort } from "@libreconta/domain-accounting";

export type ValuationMethod = "FIFO" | "CMP";

export interface StockLotRow {
  id_u: number;
  id: number;
  data: string;
  cod_art: string;
  gestiune: string;
  cantitate: string;
  cant_milli: number;
  cant_nesti: string;
  cant_nesti_milli: number;
  pret: string;
  pret_micro: number;
  tip_doc: string;
  nr_doc: string;
}

export interface StockBalance {
  cod_art: string;
  gestiune: string;
  quantity: string;
  total_value: string;
  avg_cost: string;
}

export interface ConsumptionCostResult {
  out_id_u: number;
  quantity: string;
  total_cost: string;
  unit_cost: string;
  lots_used: Array<{ id_u: number; qty: string; unit_cost: string; cost: string }>;
}

/**
 * Reversible Stock Ledger & Valuation Engine over `miscari` + `stock_lot_allocations`.
 * Uses 64-bit scaled integer units (`cant_milli` = ×1000, `pret_micro` = ×10000, `suma_desc_bani` = ×100)
 * for exact native SQL comparisons (`WHERE cant_nesti_milli > 0`), full unvalidation reversal,
 * and chronological FIFO/CMP replay (`recalculateItemStock`) after back-dated NIRs.
 */
export class StockLedgerService {
  constructor(private readonly db: DbHandle) {}

  private nextIdU(): number {
    const r = this.db.query<{ m: number | null }>(`SELECT MAX(id_u) as m FROM miscari`).get();
    return (r?.m ?? 0) + 1;
  }

  /** Receive goods into warehouse stock (NIR / Production Receipt / Transfer In). */
  receiveGoods(input: {
    doc_id: number;
    data: string;
    cod_art: string;
    gestiune: string;
    cantitate: string;
    pret: string;
    tip_doc?: string; // 'I' = NIR, 'P' = Production, 'TI' = Transfer In
    nr_doc?: string;
  }): number {
    const qty = Decimal.from(input.cantitate);
    const qtyMilli = qty.toMinorUnits(3);
    const price = Decimal.from(input.pret);
    const priceMicro = price.toMinorUnits(4);
    if (qtyMilli <= 0) throw new Error("Receipt quantity must be positive");

    const idU = this.nextIdU();
    this.db
      .query(
        `INSERT INTO miscari (
           _recno, id_u, id, data, cod_art, gestiune, cantitate, cant_milli,
           cant_nesti, cant_nesti_milli, pret, pret_micro, tip_doc, nr_doc, suma_desc, suma_desc_bani
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '0.00', 0)`
      )
      .run(
        nextRecno(this.db, "miscari"),
        idU,
        input.doc_id,
        input.data,
        input.cod_art.trim(),
        input.gestiune.trim(),
        qty.toFixed(3),
        qtyMilli,
        qty.toFixed(3),
        qtyMilli,
        price.toFixed(4),
        priceMicro,
        input.tip_doc ?? "I",
        input.nr_doc ?? ""
      );
    return idU;
  }

  /** Return open (unconsumed) stock lots ordered chronologically for FIFO using indexed `cant_nesti_milli > 0`. */
  getOpenLots(codArt: string, gestiune: string): StockLotRow[] {
    return this.db
      .query<StockLotRow, [string, string]>(
        `SELECT id_u, id, data, cod_art, gestiune, cantitate, COALESCE(cant_milli, 0) as cant_milli,
                cant_nesti, COALESCE(cant_nesti_milli, 0) as cant_nesti_milli,
                pret, COALESCE(pret_micro, 0) as pret_micro, tip_doc, nr_doc
         FROM miscari
         WHERE cod_art = ? AND gestiune = ? AND cant_nesti_milli > 0
         ORDER BY data ASC, id_u ASC`
      )
      .all(codArt.trim(), gestiune.trim());
  }

  /** Compute current stock quantity, value, and weighted-average cost (CMP). */
  getStockBalance(codArt: string, gestiune: string): StockBalance {
    const lots = this.getOpenLots(codArt, gestiune);
    let qtyMilli = 0;
    let val = Decimal.ZERO;
    for (const lot of lots) {
      qtyMilli += lot.cant_nesti_milli;
      const q = Decimal.fromMinorUnits(lot.cant_nesti_milli, 3);
      const p = Decimal.fromMinorUnits(lot.pret_micro, 4);
      val = val.add(q.mul(p));
    }
    const qtyDec = Decimal.fromMinorUnits(qtyMilli, 3);
    const avg = qtyMilli > 0 ? val.div(qtyDec, 4) : Decimal.ZERO;
    return {
      cod_art: codArt.trim(),
      gestiune: gestiune.trim(),
      quantity: qtyDec.toFixed(3),
      total_value: val.round(2).toFixed(2),
      avg_cost: avg.toFixed(4),
    };
  }

  /**
   * Consume stock from a warehouse using FIFO or CMP, recording every lot draw in `stock_lot_allocations`
   * so unvalidation / reversal is 100% lossless!
   */
  consumeStock(input: {
    doc_id: number;
    data: string;
    cod_art: string;
    gestiune: string;
    cantitate: string;
    method?: ValuationMethod;
    tip_doc?: string; // 'BC' = Bon consum, 'E' = Sale COGS, 'TO' = Transfer Out, 'PR' = Production
    nr_doc?: string;
  }): ConsumptionCostResult {
    const method: ValuationMethod = input.method ?? "FIFO";
    const need = Decimal.from(input.cantitate);
    const needMilli = need.toMinorUnits(3);
    if (needMilli <= 0) throw new Error("Consumption quantity must be positive");

    const tx = this.db.transaction(() => {
      const lots = this.getOpenLots(input.cod_art, input.gestiune);
      const totalAvailMilli = lots.reduce((s, l) => s + l.cant_nesti_milli, 0);
      if (totalAvailMilli < needMilli) {
        throw new Error(
          `Insufficient stock for '${input.cod_art}' in warehouse '${input.gestiune}': have ${Decimal.fromMinorUnits(totalAvailMilli, 3).toFixed(3)}, need ${need.toFixed(3)}`
        );
      }

      const bal = this.getStockBalance(input.cod_art, input.gestiune);
      const cmpUnit = Decimal.from(bal.avg_cost);
      const outIdU = this.nextIdU();

      let remainingMilli = needMilli;
      let totalCost = Decimal.ZERO;
      const lotsUsed: Array<{ id_u: number; qty: string; unit_cost: string; cost: string }> = [];

      for (const lot of lots) {
        if (remainingMilli <= 0) break;
        const takeMilli = Math.min(lot.cant_nesti_milli, remainingMilli);
        const newAvailMilli = lot.cant_nesti_milli - takeMilli;
        const takeDec = Decimal.fromMinorUnits(takeMilli, 3);

        this.db
          .query(`UPDATE miscari SET cant_nesti = ?, cant_nesti_milli = ? WHERE id_u = ?`)
          .run(Decimal.fromMinorUnits(newAvailMilli, 3).toFixed(3), newAvailMilli, lot.id_u);

        const unitCost = method === "CMP" ? cmpUnit : Decimal.fromMinorUnits(lot.pret_micro, 4);
        const lineCost = takeDec.mul(unitCost).round(2);
        totalCost = totalCost.add(lineCost);
        remainingMilli -= takeMilli;

        this.db
          .query(
            `INSERT INTO stock_lot_allocations (out_id_u, in_id_u, qty_milli, unit_cost_micro, cost_bani)
             VALUES (?, ?, ?, ?, ?)`
          )
          .run(outIdU, lot.id_u, takeMilli, unitCost.toMinorUnits(4), lineCost.toMinorUnits(2));

        lotsUsed.push({
          id_u: lot.id_u,
          qty: takeDec.toFixed(3),
          unit_cost: unitCost.toFixed(4),
          cost: lineCost.toFixed(2),
        });
      }

      const avgUnit = totalCost.div(need, 4);
      const negQty = Decimal.ZERO.sub(need);
      this.db
        .query(
          `INSERT INTO miscari (
             _recno, id_u, id, data, cod_art, gestiune, cantitate, cant_milli,
             cant_nesti, cant_nesti_milli, pret, pret_micro, tip_doc, nr_doc, suma_desc, suma_desc_bani
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, '0.000', 0, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          nextRecno(this.db, "miscari"),
          outIdU,
          input.doc_id,
          input.data,
          input.cod_art.trim(),
          input.gestiune.trim(),
          negQty.toFixed(3),
          -needMilli,
          avgUnit.toFixed(4),
          avgUnit.toMinorUnits(4),
          input.tip_doc ?? "BC",
          input.nr_doc ?? "",
          totalCost.toFixed(2),
          totalCost.toMinorUnits(2)
        );

      return {
        out_id_u: outIdU,
        quantity: need.toFixed(3),
        total_cost: totalCost.toFixed(2),
        unit_cost: avgUnit.toFixed(4),
        lots_used: lotsUsed,
      };
    });
    return tx();
  }

  /**
   * Atomically reverse all outbound stock consumptions for `(tipDoc, docId)`,
   * restoring exact `cant_nesti` & `cant_nesti_milli` on each source lot from `stock_lot_allocations`!
   */
  reverseOutboundByDocument(tipDoc: string, docId: number): number {
    const tx = this.db.transaction(() => {
      const outs = this.db
        .query<{ id_u: number }, [string, number]>(
          `SELECT id_u FROM miscari WHERE tip_doc = ? AND id = ? AND cant_milli < 0`
        )
        .all(tipDoc, docId);

      for (const out of outs) {
        const allocs = this.db
          .query<{ in_id_u: number; qty_milli: number }, [number]>(
            `SELECT in_id_u, qty_milli FROM stock_lot_allocations WHERE out_id_u = ?`
          )
          .all(out.id_u);

        for (const a of allocs) {
          const lot = this.db
            .query<{ cant_nesti_milli: number }, [number]>(
              `SELECT cant_nesti_milli FROM miscari WHERE id_u = ?`
            )
            .get(a.in_id_u);
          if (lot) {
            const restored = lot.cant_nesti_milli + a.qty_milli;
            this.db
              .query(`UPDATE miscari SET cant_nesti = ?, cant_nesti_milli = ? WHERE id_u = ?`)
              .run(Decimal.fromMinorUnits(restored, 3).toFixed(3), restored, a.in_id_u);
          }
        }
        this.db.query(`DELETE FROM stock_lot_allocations WHERE out_id_u = ?`).run(out.id_u);
        this.db.query(`DELETE FROM miscari WHERE id_u = ?`).run(out.id_u);
      }
      return outs.length;
    });
    return tx();
  }

  /** Remove inbound stock lots created by `(tipDoc, docId)`, verifying none have been consumed yet. */
  removeInboundByDocument(tipDoc: string, docId: number): number {
    const tx = this.db.transaction(() => {
      const ins = this.db
        .query<{ id_u: number; cant_milli: number; cant_nesti_milli: number }, [string, number]>(
          `SELECT id_u, cant_milli, cant_nesti_milli FROM miscari WHERE tip_doc = ? AND id = ? AND cant_milli > 0`
        )
        .all(tipDoc, docId);
      for (const lot of ins) {
        if (lot.cant_nesti_milli < lot.cant_milli) {
          throw new Error(`Cannot reverse inbound lot ${lot.id_u}: already partially consumed by downstream documents`);
        }
        this.db.query(`DELETE FROM miscari WHERE id_u = ?`).run(lot.id_u);
      }
      return ins.length;
    });
    return tx();
  }

  /**
   * Chronological FIFO/CMP replay for `(codArt, gestiune)` (`Recalculare stocuri`).
   * Re-allocates all historical outbound movements in `(data ASC, id_u ASC)` order after back-dated NIRs!
   */
  recalculateItemStock(
    codArt: string,
    gestiune: string,
    method: ValuationMethod = "FIFO"
  ): Array<{ out_id_u: number; tip_doc: string; doc_id: number; old_cost: string; new_cost: string }> {
    const trimmedArt = codArt.trim();
    const trimmedGest = gestiune.trim();

    const tx = this.db.transaction(() => {
      const allMoves = this.db
        .query<
          { id_u: number; id: number; data: string; cant_milli: number; pret_micro: number; tip_doc: string; suma_desc_bani: number },
          [string, string]
        >(
          `SELECT id_u, id, data, cant_milli, pret_micro, tip_doc, COALESCE(suma_desc_bani, 0) as suma_desc_bani
           FROM miscari
           WHERE cod_art = ? AND gestiune = ?
           ORDER BY data ASC, CASE WHEN cant_milli > 0 THEN 0 ELSE 1 END ASC, id_u ASC`
        )
        .all(trimmedArt, trimmedGest);

      // Reset all inbound lots to unconsumed (`cant_nesti = cantitate`) and wipe existing allocations for outbound moves
      for (const m of allMoves) {
        if (m.cant_milli > 0) {
          this.db
            .query(`UPDATE miscari SET cant_nesti = ?, cant_nesti_milli = ? WHERE id_u = ?`)
            .run(Decimal.fromMinorUnits(m.cant_milli, 3).toFixed(3), m.cant_milli, m.id_u);
        } else if (m.cant_milli < 0) {
          this.db.query(`DELETE FROM stock_lot_allocations WHERE out_id_u = ?`).run(m.id_u);
        }
      }

      // Replay chronologically in memory & persist updated allocations + costs
      const openInbounds: Array<{ id_u: number; availMilli: number; pretMicro: number }> = [];
      const deltas: Array<{ out_id_u: number; tip_doc: string; doc_id: number; old_cost: string; new_cost: string }> = [];

      for (const m of allMoves) {
        if (m.cant_milli > 0) {
          openInbounds.push({ id_u: m.id_u, availMilli: m.cant_milli, pretMicro: m.pret_micro });
        } else if (m.cant_milli < 0) {
          const needMilli = -m.cant_milli;
          const totalAvail = openInbounds.reduce((s, l) => s + l.availMilli, 0);
          if (totalAvail < needMilli) {
            throw new Error(`Stock recalculation failed at movement ${m.id_u} (${m.data}): negative stock`);
          }

          let cmpUnit = Decimal.ZERO;
          if (method === "CMP") {
            let val = Decimal.ZERO;
            for (const l of openInbounds) {
              if (l.availMilli > 0) {
                val = val.add(Decimal.fromMinorUnits(l.availMilli, 3).mul(Decimal.fromMinorUnits(l.pretMicro, 4)));
              }
            }
            cmpUnit = val.div(Decimal.fromMinorUnits(totalAvail, 3), 4);
          }

          let rem = needMilli;
          let totalCost = Decimal.ZERO;
          for (const lot of openInbounds) {
            if (rem <= 0) break;
            if (lot.availMilli <= 0) continue;
            const take = Math.min(lot.availMilli, rem);
            lot.availMilli -= take;
            rem -= take;

            const unitCost = method === "CMP" ? cmpUnit : Decimal.fromMinorUnits(lot.pretMicro, 4);
            const cost = Decimal.fromMinorUnits(take, 3).mul(unitCost).round(2);
            totalCost = totalCost.add(cost);

            this.db
              .query(
                `INSERT INTO stock_lot_allocations (out_id_u, in_id_u, qty_milli, unit_cost_micro, cost_bani)
                 VALUES (?, ?, ?, ?, ?)`
              )
              .run(m.id_u, lot.id_u, take, unitCost.toMinorUnits(4), cost.toMinorUnits(2));
          }

          const newBani = totalCost.toMinorUnits(2);
          const avgUnit = totalCost.div(Decimal.fromMinorUnits(needMilli, 3), 4);
          this.db
            .query(`UPDATE miscari SET pret = ?, pret_micro = ?, suma_desc = ?, suma_desc_bani = ? WHERE id_u = ?`)
            .run(avgUnit.toFixed(4), avgUnit.toMinorUnits(4), totalCost.toFixed(2), newBani, m.id_u);

          if (newBani !== m.suma_desc_bani) {
            // Enforce period lock before mutating historical GL costs
            new PeriodLockService(this.db).assertDateOpen(m.data, `Recalculate stock cost (${m.tip_doc} #${m.id})`);

            // Synchronize GL `registru` & voucher totals with the recalculated stock cost
            if (m.tip_doc === "BC") {
              const batch = this.db
                .query<{ id: number }, [string]>(`SELECT id FROM journal_batches WHERE source_type = 'BON_CONSUM' AND source_id = ? LIMIT 1`)
                .get(String(m.id));
              if (batch) {
                this.db
                  .query(`UPDATE registru SET suma = ?, suma_bani = ? WHERE batch_id = ? AND suma_bani = ?`)
                  .run(totalCost.toFixed(2), newBani, batch.id, m.suma_desc_bani);
              }
              const voucherSum = this.db
                .query<{ s: number }, [number]>(`SELECT COALESCE(SUM(suma_desc_bani), 0) as s FROM miscari WHERE tip_doc = 'BC' AND id = ? AND cant_milli < 0`)
                .get(m.id)?.s ?? newBani;
              this.db
                .query(`UPDATE bonuri SET valoare = ? WHERE id = ?`)
                .run(Decimal.fromMinorUnits(voucherSum, 2).toFixed(2), m.id);
            } else if (m.tip_doc === "E") {
              const batch = this.db
                .query<{ id: number }, [string]>(`SELECT id FROM journal_batches WHERE source_type = 'IESIRE' AND source_id = ? LIMIT 1`)
                .get(String(m.id));
              if (batch) {
                this.db
                  .query(
                    `UPDATE registru SET suma = ?, suma_bani = ?
                     WHERE batch_id = ? AND suma_bani = ? AND (cont_c = '371' OR cont_c = '345')`
                  )
                  .run(totalCost.toFixed(2), newBani, batch.id, m.suma_desc_bani);
              }
            }

            deltas.push({
              out_id_u: m.id_u,
              tip_doc: m.tip_doc,
              doc_id: m.id,
              old_cost: Decimal.fromMinorUnits(m.suma_desc_bani, 2).toFixed(2),
              new_cost: totalCost.toFixed(2),
            });
          }
        }
      }

      for (const lot of openInbounds) {
        this.db
          .query(`UPDATE miscari SET cant_nesti = ?, cant_nesti_milli = ? WHERE id_u = ?`)
          .run(Decimal.fromMinorUnits(lot.availMilli, 3).toFixed(3), lot.availMilli, lot.id_u);
      }

      return deltas;
    });
    return tx();
  }

  static computeRetailMarkupK(params: {
    si378: string;
    rc378: string;
    si371: string;
    si4428: string;
    rd371: string;
    rc4428: string;
    sales707: string;
  }): { k: string; markup378: string; cogs607: string } {
    const num = Decimal.from(params.si378).add(params.rc378);
    const den = Decimal.from(params.si371)
      .sub(params.si4428)
      .add(params.rd371)
      .sub(params.rc4428);
    if (den.cmp(Decimal.ZERO) <= 0) {
      return { k: "0.000000", markup378: "0.00", cogs607: Decimal.from(params.sales707).toFixed(2) };
    }
    const k = num.div(den, 6);
    const sales = Decimal.from(params.sales707);
    const markup = sales.mul(k).round(2);
    const cogs = sales.sub(markup).round(2);
    return {
      k: k.toFixed(6),
      markup378: markup.toFixed(2),
      cogs607: cogs.toFixed(2),
    };
  }
}

/**
 * Adapter bridging `@libreconta/domain-inventory` (`StockLedgerService`) into `@libreconta/domain-accounting`'s
 * `StockMovementPort` for atomic invoice validation (NIR receipts & sales COGS discharge).
 */
export function createInventoryStockPort(db: DbHandle): StockMovementPort {
  const stock = new StockLedgerService(db);
  return {
    receiveForPurchase(input) {
      return stock.receiveGoods({
        doc_id: input.doc_id,
        data: input.data,
        nr_doc: input.nr_doc,
        cod_art: input.cod_art,
        gestiune: input.gestiune,
        cantitate: input.cantitate,
        pret: input.pret,
        tip_doc: "I",
      });
    },
    reversePurchaseReceipts(docId) {
      return stock.removeInboundByDocument("I", docId);
    },
    consumeForSale(input) {
      const res = stock.consumeStock({
        doc_id: input.doc_id,
        data: input.data,
        nr_doc: input.nr_doc,
        cod_art: input.cod_art,
        gestiune: input.gestiune,
        cantitate: input.cantitate,
        method: input.method ?? "FIFO",
        tip_doc: "E",
      });
      return { total_cost: res.total_cost, unit_cost: res.unit_cost };
    },
    reverseSaleConsumptions(docId) {
      return stock.reverseOutboundByDocument("E", docId);
    },
  };
}
