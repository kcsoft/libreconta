import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { PurchasesService, SalesService } from "./documents.ts";
import { JournalRepo } from "./journal.ts";
import { PeriodLockService } from "./period-guard.ts";

export interface UnpaidInvoiceAgingRow {
  doc_id: number;
  nr: string;
  data: string;
  scadent: string;
  partner_cod: string;
  partner_name: string;
  total: string;
  neachitat: string;
  days_overdue: number;
  bucket: "current" | "1-30" | "31-60" | "61-90" | "90+";
}

export interface PartnerAgingSummary {
  partner_cod: string;
  partner_name: string;
  invoice_count: number;
  current: string;
  d1_30: string;
  d31_60: string;
  d61_90: string;
  d90_plus: string;
  total_unpaid: string;
}

export interface PartnerAgingReport {
  kind: "supplier" | "customer";
  asOfDate: string;
  partners: PartnerAgingSummary[];
  invoices: UnpaidInvoiceAgingRow[];
  totals: {
    current: string;
    d1_30: string;
    d31_60: string;
    d61_90: string;
    d90_plus: string;
    total_unpaid: string;
  };
}

function diffDays(laterIso: string, earlierIso: string): number {
  const a = Date.parse(`${laterIso}T00:00:00Z`);
  const b = Date.parse(`${earlierIso}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.floor((a - b) / 86_400_000);
}

/**
 * Partner balance aging (`fur_sit`), advance matching (`fur_sit_avans` — 409 / 419),
 * and residual balance write-off (`fur_sit_sr` — 6588 / 7588).
 */
export class PartnerBalancesService {
  private readonly journal: JournalRepo;
  private readonly purchases: PurchasesService;
  private readonly sales: SalesService;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.journal = new JournalRepo(db);
    this.purchases = new PurchasesService(db);
    this.sales = new SalesService(db);
    this.periodLock = new PeriodLockService(db);
  }

  getAgingReport(input: {
    kind: "supplier" | "customer";
    asOfDate: string;
    partner_cod?: string;
  }): PartnerAgingReport {
    const isSup = input.kind === "supplier";
    const table = isSup ? "intrari" : "iesiri";
    const idCol = isSup ? "id_intrare" : "id_iesire";
    const nrCol = isSup ? "nr_intrare" : "nr_iesire";

    const clauses = [
      "validat = 'V'",
      "(neachitat_bani > 0 OR CAST(neachitat AS REAL) > 0)",
      "data <= ?",
    ];
    const params: string[] = [input.asOfDate];
    if (input.partner_cod?.trim()) {
      clauses.push("cod = ?");
      params.push(input.partner_cod.trim());
    }

    const raw = this.db
      .query<
        {
          doc_id: number;
          nr: string;
          data: string;
          scadent: string;
          cod: string;
          denumire: string;
          total: string;
          neachitat: string;
          neachitat_bani: number;
        },
        string[]
      >(
        `SELECT ${idCol} as doc_id, ${nrCol} as nr, data, scadent, cod, denumire,
                total, neachitat, COALESCE(neachitat_bani, 0) as neachitat_bani
         FROM ${table}
         WHERE ${clauses.join(" AND ")}
         ORDER BY cod, data, ${idCol}`
      )
      .all(...params);

    const invoices: UnpaidInvoiceAgingRow[] = [];
    const byPartner = new Map<
      string,
      {
        cod: string;
        name: string;
        count: number;
        current: number;
        d1_30: number;
        d31_60: number;
        d61_90: number;
        d90_plus: number;
        total: number;
      }
    >();

    const totals = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90_plus: 0, total: 0 };

    for (const r of raw) {
      const unpaidBani = r.neachitat_bani || Decimal.from(r.neachitat).toMinorUnits(2);
      if (unpaidBani <= 0) continue;
      const dueDate = r.scadent?.trim() || r.data;
      const days = diffDays(input.asOfDate, dueDate);
      const bucket: UnpaidInvoiceAgingRow["bucket"] =
        days <= 0 ? "current" : days <= 30 ? "1-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+";

      invoices.push({
        doc_id: r.doc_id,
        nr: r.nr,
        data: r.data,
        scadent: dueDate,
        partner_cod: r.cod,
        partner_name: r.denumire,
        total: r.total,
        neachitat: Decimal.fromMinorUnits(unpaidBani, 2).toFixed(2),
        days_overdue: Math.max(0, days),
        bucket,
      });

      let p = byPartner.get(r.cod);
      if (!p) {
        p = {
          cod: r.cod,
          name: r.denumire,
          count: 0,
          current: 0,
          d1_30: 0,
          d31_60: 0,
          d61_90: 0,
          d90_plus: 0,
          total: 0,
        };
        byPartner.set(r.cod, p);
      }
      p.count++;
      p.total += unpaidBani;
      totals.total += unpaidBani;

      if (bucket === "current") {
        p.current += unpaidBani;
        totals.current += unpaidBani;
      } else if (bucket === "1-30") {
        p.d1_30 += unpaidBani;
        totals.d1_30 += unpaidBani;
      } else if (bucket === "31-60") {
        p.d31_60 += unpaidBani;
        totals.d31_60 += unpaidBani;
      } else if (bucket === "61-90") {
        p.d61_90 += unpaidBani;
        totals.d61_90 += unpaidBani;
      } else {
        p.d90_plus += unpaidBani;
        totals.d90_plus += unpaidBani;
      }
    }

    const fmt = (b: number) => Decimal.fromMinorUnits(b, 2).toFixed(2);
    const partners: PartnerAgingSummary[] = [...byPartner.values()].map((p) => ({
      partner_cod: p.cod,
      partner_name: p.name,
      invoice_count: p.count,
      current: fmt(p.current),
      d1_30: fmt(p.d1_30),
      d31_60: fmt(p.d31_60),
      d61_90: fmt(p.d61_90),
      d90_plus: fmt(p.d90_plus),
      total_unpaid: fmt(p.total),
    }));

    return {
      kind: input.kind,
      asOfDate: input.asOfDate,
      partners,
      invoices,
      totals: {
        current: fmt(totals.current),
        d1_30: fmt(totals.d1_30),
        d31_60: fmt(totals.d31_60),
        d61_90: fmt(totals.d61_90),
        d90_plus: fmt(totals.d90_plus),
        total_unpaid: fmt(totals.total),
      },
    };
  }

  /** Match/offset an advance account (`4091` supplier / `419` customer) against an unpaid invoice (`fur_sit_avans`). */
  settleAdvance(input: {
    kind: "supplier" | "customer";
    doc_id: number;
    data: string;
    suma: string;
    nr_doc?: string;
    advance_account?: string;
    explicatie?: string;
  }): { id_nota: number; remaining_unpaid: string } {
    this.periodLock.assertDateOpen(input.data, "Advance settlement");
    const amt = Decimal.from(input.suma).round(2);
    const amtBani = amt.toMinorUnits(2);
    if (amtBani <= 0) throw new Error("Advance settlement amount must be positive");

    const tx = this.db.transaction(() => {
      if (input.kind === "supplier") {
        const doc = this.purchases.getById(input.doc_id);
        if (!doc) throw new Error(`Purchase ${input.doc_id} not found`);
        const prevBani = doc.neachitat_bani || Decimal.from(doc.neachitat).toMinorUnits(2);
        const appliedBani = Math.min(amtBani, prevBani);
        if (appliedBani <= 0) throw new Error("Invoice is already settled");

        const advAcct = input.advance_account?.trim() || "4091";
        const idNota = this.journal.postSourceBatch({
          source_type: "TREZORERIE",
          source_id: `ADV-SUP-${doc.id_intrare}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          posted_date: input.data,
          lines: [
            {
              data: input.data,
              cont_d: doc.cont_fur,
              cont_c: advAcct,
              suma: Decimal.fromMinorUnits(appliedBani, 2).toFixed(2),
              explicatie: input.explicatie?.trim() || `Reglare avans factura ${doc.nr_intrare} - ${doc.denumire}`,
              ndp: input.nr_doc?.trim() || doc.nr_intrare,
              fel_d: "NC",
              tip: "N",
              cod: doc.cod,
            },
          ],
        });
        const remBani = prevBani - appliedBani;
        const remStr = Decimal.fromMinorUnits(remBani, 2).toFixed(2);
        this.db
          .query(`UPDATE intrari SET neachitat = ?, neachitat_bani = ? WHERE id_intrare = ?`)
          .run(remStr, remBani, doc.id_intrare);
        return { id_nota: idNota, remaining_unpaid: remStr };
      } else {
        const doc = this.sales.getById(input.doc_id);
        if (!doc) throw new Error(`Sale ${input.doc_id} not found`);
        const prevBani = doc.neachitat_bani || Decimal.from(doc.neachitat).toMinorUnits(2);
        const appliedBani = Math.min(amtBani, prevBani);
        if (appliedBani <= 0) throw new Error("Invoice is already settled");

        const advAcct = input.advance_account?.trim() || "419";
        const idNota = this.journal.postSourceBatch({
          source_type: "TREZORERIE",
          source_id: `ADV-CLI-${doc.id_iesire}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          posted_date: input.data,
          lines: [
            {
              data: input.data,
              cont_d: advAcct,
              cont_c: doc.cont_cli,
              suma: Decimal.fromMinorUnits(appliedBani, 2).toFixed(2),
              explicatie: input.explicatie?.trim() || `Reglare avans factura ${doc.nr_iesire} - ${doc.denumire}`,
              ndp: input.nr_doc?.trim() || doc.nr_iesire,
              fel_d: "NC",
              tip: "N",
              cod: doc.cod,
            },
          ],
        });
        const remBani = prevBani - appliedBani;
        const remStr = Decimal.fromMinorUnits(remBani, 2).toFixed(2);
        this.db
          .query(`UPDATE iesiri SET neachitat = ?, neachitat_bani = ? WHERE id_iesire = ?`)
          .run(remStr, remBani, doc.id_iesire);
        return { id_nota: idNota, remaining_unpaid: remStr };
      }
    });
    return tx();
  }

  /** Write off a residual unpaid balance (`fur_sit_sr`: supplier `401=7588`, customer `6588=4111`). */
  writeOffResidual(input: {
    kind: "supplier" | "customer";
    doc_id: number;
    data: string;
    nr_doc?: string;
    counterpart_account?: string;
    explicatie?: string;
  }): { id_nota: number; written_off: string } {
    this.periodLock.assertDateOpen(input.data, "Residual balance write-off");

    const tx = this.db.transaction(() => {
      if (input.kind === "supplier") {
        const doc = this.purchases.getById(input.doc_id);
        if (!doc) throw new Error(`Purchase ${input.doc_id} not found`);
        const remBani = doc.neachitat_bani || Decimal.from(doc.neachitat).toMinorUnits(2);
        if (remBani <= 0) throw new Error("Invoice has no residual unpaid balance");
        const amtStr = Decimal.fromMinorUnits(remBani, 2).toFixed(2);
        const other = input.counterpart_account?.trim() || "7588";
        const idNota = this.journal.postSourceBatch({
          source_type: "TREZORERIE",
          source_id: `SR-SUP-${doc.id_intrare}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          posted_date: input.data,
          lines: [
            {
              data: input.data,
              cont_d: doc.cont_fur,
              cont_c: other,
              suma: amtStr,
              explicatie: input.explicatie?.trim() || `Inchidere sold rezidual ${doc.nr_intrare} - ${doc.denumire}`,
              ndp: input.nr_doc?.trim() || doc.nr_intrare,
              fel_d: "NC",
              tip: "N",
              cod: doc.cod,
            },
          ],
        });
        this.db
          .query(`UPDATE intrari SET neachitat = '0.00', neachitat_bani = 0 WHERE id_intrare = ?`)
          .run(doc.id_intrare);
        return { id_nota: idNota, written_off: amtStr };
      } else {
        const doc = this.sales.getById(input.doc_id);
        if (!doc) throw new Error(`Sale ${input.doc_id} not found`);
        const remBani = doc.neachitat_bani || Decimal.from(doc.neachitat).toMinorUnits(2);
        if (remBani <= 0) throw new Error("Invoice has no residual unpaid balance");
        const amtStr = Decimal.fromMinorUnits(remBani, 2).toFixed(2);
        const other = input.counterpart_account?.trim() || "6588";
        const idNota = this.journal.postSourceBatch({
          source_type: "TREZORERIE",
          source_id: `SR-CLI-${doc.id_iesire}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          posted_date: input.data,
          lines: [
            {
              data: input.data,
              cont_d: other,
              cont_c: doc.cont_cli,
              suma: amtStr,
              explicatie: input.explicatie?.trim() || `Inchidere sold rezidual ${doc.nr_iesire} - ${doc.denumire}`,
              ndp: input.nr_doc?.trim() || doc.nr_iesire,
              fel_d: "NC",
              tip: "N",
              cod: doc.cod,
            },
          ],
        });
        this.db
          .query(`UPDATE iesiri SET neachitat = '0.00', neachitat_bani = 0 WHERE id_iesire = ?`)
          .run(doc.id_iesire);
        return { id_nota: idNota, written_off: amtStr };
      }
    });
    return tx();
  }
}
