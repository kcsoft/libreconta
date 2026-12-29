import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";

export interface StockSituationRow {
  gestiune: string;
  cod_art: string;
  denumire: string;
  um: string;
  grupa: string;
  quantity: string;
  avg_cost: string;
  total_value: string;
  stoc_min: string;
  stoc_max: string;
  alert: "OK" | "SUB_MIN" | "PESTE_MAX";
  last_move_date: string;
}

export interface StockCardLine {
  id_u: number;
  data: string;
  tip_doc: string;
  nr_doc: string;
  gestiune: string;
  intrari_qty: string;
  iesiri_qty: string;
  pret: string;
  valoare: string;
  stoc_qty: string;
}

export interface WarehouseManagementReport {
  gestiune: string;
  fromDate: string;
  toDate: string;
  sold_initial: string;
  total_intrari: string;
  total_iesiri: string;
  sold_final: string;
  lines: Array<{
    data: string;
    tip_doc: string;
    nr_doc: string;
    cod_art: string;
    intrare_val: string;
    iesire_val: string;
  }>;
}

export interface SalesAnalysisRow {
  partner_name: string;
  cod_art: string;
  denumire: string;
  qty_sold: string;
  revenue_net: string;
  estimated_cost: string;
  margin: string;
}

export interface SgrPackagingRow {
  cod_art: string;
  denumire: string;
  sgr_unit: string;
  qty_in: string;
  qty_out: string;
  net_qty: string;
  net_sgr_value: string;
}

const INBOUND_TYPES = new Set(["I", "P", "TI", "SI", "INV+", "IMP"]);

/**
 * Comprehensive Inventory Reports (`s_situatie`, `s_fise`, `stoc_rgest`, `s_intrari`, `s_iesiri`, `s_ambalaje`).
 */
export class StockReportsService {
  constructor(private readonly db: DbHandle) {}

  /** Enhanced Stock Situation (`s_situatie`) with valuation, grouping, min/max alerts, and last-movement date. */
  stockSituation(filter?: { gestiune?: string; grupa?: string; asOfDate?: string }): StockSituationRow[] {
    const clauses = ["m.cant_nesti_milli > 0"];
    const params: string[] = [];
    if (filter?.gestiune?.trim()) {
      clauses.push("m.gestiune = ?");
      params.push(filter.gestiune.trim());
    }
    if (filter?.asOfDate?.trim()) {
      clauses.push("m.data <= ?");
      params.push(filter.asOfDate.trim());
    }

    const raw = this.db
      .query<
        {
          gestiune: string;
          cod_art: string;
          cant_nesti_milli: number;
          pret_micro: number;
          data: string;
          denumire: string | null;
          um: string | null;
          grupa: string | null;
          stoc_min: string | null;
          stoc_max: string | null;
        },
        string[]
      >(
        `SELECT m.gestiune, m.cod_art, COALESCE(m.cant_nesti_milli, 0) as cant_nesti_milli,
                COALESCE(m.pret_micro, 0) as pret_micro, m.data,
                a.denumire, a.um, a.grupa, a.stoc_min, a.stoc_max
         FROM miscari m
         LEFT JOIN articole a ON a.cod = m.cod_art
         WHERE ${clauses.join(" AND ")}
         ORDER BY m.gestiune, m.cod_art`
      )
      .all(...params);

    const grouped = new Map<
      string,
      {
        gestiune: string;
        cod_art: string;
        denumire: string;
        um: string;
        grupa: string;
        qtyMilli: number;
        val: Decimal;
        stocMin: string;
        stocMax: string;
        lastDate: string;
      }
    >();

    for (const r of raw) {
      const grp = (r.grupa ?? "").trim();
      if (filter?.grupa?.trim() && grp.toLowerCase() !== filter.grupa.trim().toLowerCase()) continue;
      const key = `${r.gestiune}::${r.cod_art}`;
      const cur = grouped.get(key) ?? {
        gestiune: r.gestiune,
        cod_art: r.cod_art,
        denumire: r.denumire ?? r.cod_art,
        um: r.um ?? "BUC",
        grupa: grp,
        qtyMilli: 0,
        val: Decimal.ZERO,
        stocMin: r.stoc_min ?? "0",
        stocMax: r.stoc_max ?? "0",
        lastDate: r.data,
      };
      cur.qtyMilli += r.cant_nesti_milli;
      const q = Decimal.fromMinorUnits(r.cant_nesti_milli, 3);
      const p = Decimal.fromMinorUnits(r.pret_micro, 4);
      cur.val = cur.val.add(q.mul(p));
      if (r.data > cur.lastDate) cur.lastDate = r.data;
      grouped.set(key, cur);
    }

    return [...grouped.values()].map((g) => {
      const qtyDec = Decimal.fromMinorUnits(g.qtyMilli, 3);
      const avg = g.qtyMilli > 0 ? g.val.div(qtyDec, 4) : Decimal.ZERO;
      const minNum = Number(g.stocMin) || 0;
      const maxNum = Number(g.stocMax) || 0;
      const qNum = Number(qtyDec.toFixed(3));
      const alert: StockSituationRow["alert"] =
        minNum > 0 && qNum < minNum ? "SUB_MIN" : maxNum > 0 && qNum > maxNum ? "PESTE_MAX" : "OK";
      return {
        gestiune: g.gestiune,
        cod_art: g.cod_art,
        denumire: g.denumire,
        um: g.um,
        grupa: g.grupa,
        quantity: qtyDec.toFixed(3),
        avg_cost: avg.toFixed(4),
        total_value: g.val.round(2).toFixed(2),
        stoc_min: g.stocMin,
        stoc_max: g.stocMax,
        alert,
        last_move_date: g.lastDate,
      };
    });
  }

  /** Item Stock Card (`s_fise` — Fișa de magazie). */
  itemStockCard(input: { cod_art: string; gestiune?: string; fromDate?: string; toDate?: string }): StockCardLine[] {
    const clauses = ["cod_art = ?"];
    const params: string[] = [input.cod_art.trim()];
    if (input.gestiune?.trim()) {
      clauses.push("gestiune = ?");
      params.push(input.gestiune.trim());
    }
    if (input.toDate?.trim()) {
      clauses.push("data <= ?");
      params.push(input.toDate.trim());
    }

    const rows = this.db
      .query<{ id_u: number; data: string; tip_doc: string; nr_doc: string; gestiune: string; cantitate: string; pret: string; suma_desc: string }, string[]>(
        `SELECT id_u, data, tip_doc, nr_doc, gestiune, cantitate, pret, suma_desc
         FROM miscari WHERE ${clauses.join(" AND ")} ORDER BY data ASC, id_u ASC`
      )
      .all(...params);

    const fromFilter = input.fromDate?.trim() || "";
    let running = Decimal.ZERO;
    const result: StockCardLine[] = [];

    for (const r of rows) {
      const isIn = INBOUND_TYPES.has(r.tip_doc.toUpperCase());
      const rawQ = Decimal.from(r.cantitate);
      const absQ = rawQ.cmp(Decimal.ZERO) < 0 ? Decimal.ZERO.sub(rawQ) : rawQ;
      running = isIn ? running.add(absQ) : running.sub(absQ);

      if (fromFilter && r.data < fromFilter) continue;

      const val = isIn
        ? absQ.mul(r.pret).round(2)
        : Number(r.suma_desc) > 0
          ? Decimal.from(r.suma_desc).round(2)
          : absQ.mul(r.pret).round(2);
      result.push({
        id_u: r.id_u,
        data: r.data,
        tip_doc: r.tip_doc,
        nr_doc: r.nr_doc,
        gestiune: r.gestiune,
        intrari_qty: isIn ? absQ.toFixed(3) : "0.000",
        iesiri_qty: isIn ? "0.000" : absQ.toFixed(3),
        pret: Decimal.from(r.pret).toFixed(4),
        valoare: val.toFixed(2),
        stoc_qty: running.toFixed(3),
      });
    }
    return result;
  }

  /** Retail Warehouse Management Report (`stoc_rgest` — Raport de gestiune). */
  warehouseManagementReport(input: { gestiune: string; fromDate: string; toDate: string }): WarehouseManagementReport {
    const all = this.db
      .query<{ data: string; tip_doc: string; nr_doc: string; cod_art: string; cantitate: string; pret: string; suma_desc: string }, [string, string]>(
        `SELECT data, tip_doc, nr_doc, cod_art, cantitate, pret, suma_desc
         FROM miscari WHERE gestiune = ? AND data <= ? ORDER BY data ASC, id_u ASC`
      )
      .all(input.gestiune.trim(), input.toDate);

    let soldInit = Decimal.ZERO;
    let totIn = Decimal.ZERO;
    let totOut = Decimal.ZERO;
    const lines: WarehouseManagementReport["lines"] = [];

    for (const r of all) {
      const isIn = INBOUND_TYPES.has(r.tip_doc.toUpperCase());
      const rawQ = Decimal.from(r.cantitate);
      const absQ = rawQ.cmp(Decimal.ZERO) < 0 ? Decimal.ZERO.sub(rawQ) : rawQ;
      const val = isIn
        ? absQ.mul(r.pret).round(2)
        : Number(r.suma_desc) > 0
          ? Decimal.from(r.suma_desc).round(2)
          : absQ.mul(r.pret).round(2);

      if (r.data < input.fromDate) {
        soldInit = isIn ? soldInit.add(val) : soldInit.sub(val);
      } else {
        if (isIn) totIn = totIn.add(val);
        else totOut = totOut.add(val);
        lines.push({
          data: r.data,
          tip_doc: r.tip_doc,
          nr_doc: r.nr_doc,
          cod_art: r.cod_art,
          intrare_val: isIn ? val.toFixed(2) : "0.00",
          iesire_val: isIn ? "0.00" : val.toFixed(2),
        });
      }
    }

    return {
      gestiune: input.gestiune,
      fromDate: input.fromDate,
      toDate: input.toDate,
      sold_initial: soldInit.toFixed(2),
      total_intrari: totIn.toFixed(2),
      total_iesiri: totOut.toFixed(2),
      sold_final: soldInit.add(totIn).sub(totOut).toFixed(2),
      lines,
    };
  }

  /** Supply Report (`s_intrari` — Situație aprovizionări). */
  supplyReport(fromDate: string, toDate: string): Array<{
    data: string;
    nr_intrare: string;
    supplier: string;
    cod_art: string;
    denumire: string;
    cantitate: string;
    pret: string;
    valoare: string;
  }> {
    return this.db
      .query<any, [string, string]>(
        `SELECT h.data, h.nr_intrare, h.denumire as supplier, d.cod as cod_art, d.denumire,
                d.cantitate, d.pret_unita as pret, d.valoare
         FROM intrari h JOIN intr_det d ON d.id_intrare = h.id_intrare
         WHERE h.validat = 'V' AND h.data >= ? AND h.data <= ?
         ORDER BY h.data, h.id_intrare`
      )
      .all(fromDate, toDate);
  }

  /** Sales Analysis Report (`s_iesiri` — Situație vânzări cu marjă). */
  salesAnalysisReport(fromDate: string, toDate: string): SalesAnalysisRow[] {
    const rows = this.db
      .query<{ partner_name: string; cod_art: string; denumire: string; qty: number; rev: number }, [string, string]>(
        `SELECT h.denumire as partner_name, d.cod as cod_art, d.denumire,
                SUM(CAST(d.cantitate AS REAL)) as qty, SUM(CAST(d.valoare AS REAL)) as rev
         FROM iesiri h JOIN ies_det d ON d.id_iesire = h.id_iesire
         WHERE h.validat = 'V' AND h.data >= ? AND h.data <= ?
         GROUP BY h.denumire, d.cod, d.denumire
         ORDER BY rev DESC`
      )
      .all(fromDate, toDate);

    // Total sold quantity per item across all customers so COGS is allocated proportionally without double-counting
    const totQtyByItem = new Map<string, number>();
    for (const r of rows) {
      totQtyByItem.set(r.cod_art, (totQtyByItem.get(r.cod_art) ?? 0) + r.qty);
    }

    return rows.map((r) => {
      const costRow = this.db
        .query<{ c: number }, [string, string, string]>(
          `SELECT COALESCE(SUM(CAST(suma_desc AS REAL)), 0) as c FROM miscari
           WHERE cod_art = ? AND tip_doc = 'E' AND data >= ? AND data <= ?`
        )
        .get(r.cod_art, fromDate, toDate);
      const totalItemQty = totQtyByItem.get(r.cod_art) ?? 0;
      const share = totalItemQty > 0 ? r.qty / totalItemQty : 0;
      const rev = Decimal.from(r.rev.toFixed(2));
      const cost = Decimal.from(((costRow?.c ?? 0) * share).toFixed(2));
      return {
        partner_name: r.partner_name,
        cod_art: r.cod_art,
        denumire: r.denumire,
        qty_sold: r.qty.toFixed(3),
        revenue_net: rev.toFixed(2),
        estimated_cost: cost.toFixed(2),
        margin: rev.sub(cost).toFixed(2),
      };
    });
  }

  /** SGR Deposit-Return Packaging Report (`s_ambalaje`). */
  sgrPackagingReport(fromDate: string, toDate: string): SgrPackagingRow[] {
    const sgrItems = this.db
      .query<{ cod: string; denumire: string; sgr_valoare: string }, []>(
        `SELECT cod, denumire, COALESCE(sgr_valoare, '0.50') as sgr_valoare FROM articole WHERE COALESCE(is_sgr, 0) = 1 OR UPPER(denumire) LIKE '%SGR%'`
      )
      .all();

    return sgrItems.map((it) => {
      const qIn =
        this.db
          .query<{ s: number }, [string, string, string]>(
            `SELECT COALESCE(SUM(ABS(CAST(cantitate AS REAL))), 0) as s FROM miscari
             WHERE cod_art = ? AND tip_doc IN ('I','SI','P') AND data >= ? AND data <= ?`
          )
          .get(it.cod, fromDate, toDate)?.s ?? 0;
      const qOut =
        this.db
          .query<{ s: number }, [string, string, string]>(
            `SELECT COALESCE(SUM(ABS(CAST(cantitate AS REAL))), 0) as s FROM miscari
             WHERE cod_art = ? AND tip_doc IN ('E','BC','DM') AND data >= ? AND data <= ?`
          )
          .get(it.cod, fromDate, toDate)?.s ?? 0;
      const net = Decimal.from((qIn - qOut).toFixed(3));
      const val = net.mul(it.sgr_valoare).round(2);
      return {
        cod_art: it.cod,
        denumire: it.denumire,
        sgr_unit: it.sgr_valoare,
        qty_in: qIn.toFixed(3),
        qty_out: qOut.toFixed(3),
        net_qty: net.toFixed(3),
        net_sgr_value: val.toFixed(2),
      };
    });
  }
}
