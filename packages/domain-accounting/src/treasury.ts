import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { JournalRepo, type PostJournalLine } from "./journal.ts";
import { PurchasesService, SalesService } from "./documents.ts";
import { PeriodLockService } from "./period-guard.ts";

export type TreasuryKind = "cash" | "bank";

export interface SettlementResult {
  id_nota: number;
  remaining_unpaid: string;
  tvai_settled: string;      // VAT transferred from 4428 -> 4426/4427 (`RepartizareTVAI`)
  fx_difference_ron: string; // positive = FX gain (765), negative = FX loss (665)
}

export interface TreasuryRegisterLine {
  id_nota: number;
  data: string;
  fel_d: string;
  ndp: string;
  explicatie: string;
  corespondent: string;
  cod_valuta: string;
  curs: string;
  suma_val: string;
  incasari: string;
  plati: string;
  sold: string;
}

export interface TreasuryRegisterReport {
  account: string;
  fromDate: string;
  toDate: string;
  opening_balance: string;
  total_incasari: string;
  total_plati: string;
  closing_balance: string;
  lines: TreasuryRegisterLine[];
}

export interface FifoAllocationItem {
  doc_id: number;
  nr: string;
  allocated: string;
  remaining_unpaid: string;
  id_nota: number;
  tvai_settled: string;
  fx_difference_ron: string;
}

export interface FifoSettlementResult {
  total_allocated: string;
  unallocated_remainder: string;
  settled_invoices: FifoAllocationItem[];
}

/**
 * Compute proportional Cash-Accounting VAT (`TVA la incasare`)
 * to transfer out of `4428` upon partial or full invoice settlement.
 */
function computeTvaiToSettle(
  payBookBani: number,
  prevUnpaidBani: number,
  remainingDeferredVatBani: number
): number {
  if (remainingDeferredVatBani <= 0 || payBookBani <= 0 || prevUnpaidBani <= 0) return 0;
  if (payBookBani >= prevUnpaidBani) return remainingDeferredVatBani;
  const proportional = Math.round((remainingDeferredVatBani * payBookBani) / prevUnpaidBani);
  return Math.min(remainingDeferredVatBani, Math.max(0, proportional));
}

/**
 * Cash Register (`5311` / `5314`) and Bank Journal (`5121` / `5124`) treasury operations.
 * Atomically:
 *  1. Enforces fiscal period locks (`PeriodLockService`)
 *  2. Posts settlement to `registru` via `journal_batches` (`TREZORERIE`)
 *  3. Transfers proportional Cash-Accounting VAT (`4428 -> 4426/4427`) when `tvai = 1`
 *  4. Computes & posts realized FX gain (`765`) or loss (`665`) on foreign-currency settlements
 *  5. Updates `neachitat` + `neachitat_bani` + `tva_neexigibil_bani` on `intrari` / `iesiri`
 */
export class TreasuryService {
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

  /**
   * Pay a supplier purchase invoice via Cash or Bank.
   * `suma` is the book RON liability settled (or if `settlement_curs` is passed on an FX invoice,
   * `suma` is still the invoice book RON settled while actual bank outflow is scaled by `settlement_curs / invoice_curs`).
   */
  paySupplierInvoice(input: {
    id_intrare: number;
    data: string;
    suma: string;
    nr_doc: string;
    kind: TreasuryKind;
    treasury_account?: string;
    settlement_curs?: string; // optional FX settlement rate (triggers 665/765 realized FX difference)
    explicatie?: string;
  }): SettlementResult {
    this.periodLock.assertDateOpen(input.data, "Supplier payment");
    const doc = this.purchases.getById(input.id_intrare);
    if (!doc) throw new Error(`Purchase ${input.id_intrare} not found`);

    const bookAmount = Decimal.from(input.suma).round(2);
    const bookBani = bookAmount.toMinorUnits(2);
    if (bookBani <= 0) throw new Error("Payment amount must be positive");

    const isFx = doc.cod_valuta !== "RON" && input.settlement_curs !== undefined;
    const defaultAcct = isFx
      ? input.kind === "cash" ? "5314" : "5124"
      : input.kind === "cash" ? "5311" : "5121";
    const acct = input.treasury_account ?? defaultAcct;
    const felD = input.kind === "cash" ? "CH" : "OP";
    const tip = input.kind === "cash" ? "C" : "B";

    let fxGainLossBani = 0; // >0 = gain (765), <0 = loss (665)
    let actualCashOutBani = bookBani;
    if (isFx && doc.curs_micro > 0) {
      const settleMicro = Decimal.from(input.settlement_curs!).toMinorUnits(4);
      actualCashOutBani = Math.round((bookBani * settleMicro) / doc.curs_micro);
      // Paying MORE RON than book liability -> FX loss (negative); paying LESS RON -> FX gain (positive)
      fxGainLossBani = bookBani - actualCashOutBani;
    }

    const prevUnpaidBani = doc.neachitat_bani || Decimal.from(doc.neachitat).toMinorUnits(2);
    const tvaiBani = doc.tvai
      ? computeTvaiToSettle(bookBani, prevUnpaidBani, doc.tva_neexigibil_bani)
      : 0;

    const postings: PostJournalLine[] = [];
    if (fxGainLossBani >= 0) {
      // Actual cash out <= book liability settled
      postings.push({
        data: input.data,
        cont_d: doc.cont_fur,
        cont_c: acct,
        suma: Decimal.fromMinorUnits(actualCashOutBani, 2).toFixed(2),
        explicatie: input.explicatie ?? `Plata factura ${doc.nr_intrare} - ${doc.denumire}`,
        ndp: input.nr_doc,
        fel_d: felD,
        tip,
        cod: doc.cod,
      });
      if (fxGainLossBani > 0) {
        postings.push({
          data: input.data,
          cont_d: doc.cont_fur,
          cont_c: "765",
          suma: Decimal.fromMinorUnits(fxGainLossBani, 2).toFixed(2),
          explicatie: `Diferenta favorabila curs plata ${doc.nr_intrare}`,
          ndp: input.nr_doc,
          fel_d: felD,
          tip,
          cod: doc.cod,
        });
      }
    } else {
      // FX loss: actual cash out > book liability settled
      postings.push({
        data: input.data,
        cont_d: doc.cont_fur,
        cont_c: acct,
        suma: bookAmount.toFixed(2),
        explicatie: input.explicatie ?? `Plata factura ${doc.nr_intrare} - ${doc.denumire}`,
        ndp: input.nr_doc,
        fel_d: felD,
        tip,
        cod: doc.cod,
      });
      postings.push({
        data: input.data,
        cont_d: "665",
        cont_c: acct,
        suma: Decimal.fromMinorUnits(-fxGainLossBani, 2).toFixed(2),
        explicatie: `Diferenta nefavorabila curs plata ${doc.nr_intrare}`,
        ndp: input.nr_doc,
        fel_d: felD,
        tip,
        cod: doc.cod,
      });
    }

    if (tvaiBani > 0) {
      postings.push({
        data: input.data,
        cont_d: "4426",
        cont_c: "4428",
        suma: Decimal.fromMinorUnits(tvaiBani, 2).toFixed(2),
        explicatie: `TVA deductibila la plata ${doc.nr_intrare} (${input.nr_doc})`,
        ndp: input.nr_doc,
        fel_d: felD,
        tip,
        cod: doc.cod,
      });
    }

    const tx = this.db.transaction(() => {
      const uniqueSrc = `PAY-${doc.id_intrare}-${input.nr_doc}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const idNota = this.journal.postSourceBatch({
        source_type: "TREZORERIE",
        source_id: uniqueSrc,
        posted_date: input.data,
        lines: postings,
      });
      const remainingBani = prevUnpaidBani - bookBani;
      const remainingStr = Decimal.fromMinorUnits(remainingBani, 2).toFixed(2);
      const newTvaiBani = Math.max(0, doc.tva_neexigibil_bani - tvaiBani);

      this.db
        .query(
          `UPDATE intrari SET neachitat = ?, neachitat_bani = ?, tva_neexigibil_bani = ? WHERE id_intrare = ?`
        )
        .run(remainingStr, remainingBani, newTvaiBani, input.id_intrare);

      return {
        id_nota: idNota,
        remaining_unpaid: remainingStr,
        tvai_settled: Decimal.fromMinorUnits(tvaiBani, 2).toFixed(2),
        fx_difference_ron: Decimal.fromMinorUnits(fxGainLossBani, 2).toFixed(2),
      };
    });
    return tx();
  }

  /** Collect payment for a customer sales invoice via Cash or Bank (with automatic TVAI `4428 -> 4427` & FX `665`/`765`). */
  collectCustomerInvoice(input: {
    id_iesire: number;
    data: string;
    suma: string;
    nr_doc: string;
    kind: TreasuryKind;
    treasury_account?: string;
    settlement_curs?: string;
    explicatie?: string;
  }): SettlementResult {
    this.periodLock.assertDateOpen(input.data, "Customer collection");
    const doc = this.sales.getById(input.id_iesire);
    if (!doc) throw new Error(`Sale ${input.id_iesire} not found`);

    const bookAmount = Decimal.from(input.suma).round(2);
    const bookBani = bookAmount.toMinorUnits(2);
    if (bookBani <= 0) throw new Error("Receipt amount must be positive");

    const isFx = doc.cod_valuta !== "RON" && input.settlement_curs !== undefined;
    const defaultAcct = isFx
      ? input.kind === "cash" ? "5314" : "5124"
      : input.kind === "cash" ? "5311" : "5121";
    const acct = input.treasury_account ?? defaultAcct;
    const felD = input.kind === "cash" ? "CH" : "OP";
    const tip = input.kind === "cash" ? "C" : "B";

    let fxGainLossBani = 0; // >0 = gain (765), <0 = loss (665)
    let actualCashInBani = bookBani;
    if (isFx && doc.curs_micro > 0) {
      const settleMicro = Decimal.from(input.settlement_curs!).toMinorUnits(4);
      actualCashInBani = Math.round((bookBani * settleMicro) / doc.curs_micro);
      // Collecting MORE RON than book receivable -> FX gain (positive); LESS RON -> FX loss (negative)
      fxGainLossBani = actualCashInBani - bookBani;
    }

    const prevUnpaidBani = doc.neachitat_bani || Decimal.from(doc.neachitat).toMinorUnits(2);
    const tvaiBani = doc.tvai
      ? computeTvaiToSettle(bookBani, prevUnpaidBani, doc.tva_neexigibil_bani)
      : 0;

    const postings: PostJournalLine[] = [];
    if (fxGainLossBani >= 0) {
      postings.push({
        data: input.data,
        cont_d: acct,
        cont_c: doc.cont_cli,
        suma: bookAmount.toFixed(2),
        explicatie: input.explicatie ?? `Incasare factura ${doc.nr_iesire} - ${doc.denumire}`,
        ndp: input.nr_doc,
        fel_d: felD,
        tip,
        cod: doc.cod,
      });
      if (fxGainLossBani > 0) {
        postings.push({
          data: input.data,
          cont_d: acct,
          cont_c: "765",
          suma: Decimal.fromMinorUnits(fxGainLossBani, 2).toFixed(2),
          explicatie: `Diferenta favorabila curs incasare ${doc.nr_iesire}`,
          ndp: input.nr_doc,
          fel_d: felD,
          tip,
          cod: doc.cod,
        });
      }
    } else {
      postings.push({
        data: input.data,
        cont_d: acct,
        cont_c: doc.cont_cli,
        suma: Decimal.fromMinorUnits(actualCashInBani, 2).toFixed(2),
        explicatie: input.explicatie ?? `Incasare factura ${doc.nr_iesire} - ${doc.denumire}`,
        ndp: input.nr_doc,
        fel_d: felD,
        tip,
        cod: doc.cod,
      });
      postings.push({
        data: input.data,
        cont_d: "665",
        cont_c: doc.cont_cli,
        suma: Decimal.fromMinorUnits(-fxGainLossBani, 2).toFixed(2),
        explicatie: `Diferenta nefavorabila curs incasare ${doc.nr_iesire}`,
        ndp: input.nr_doc,
        fel_d: felD,
        tip,
        cod: doc.cod,
      });
    }

    if (tvaiBani > 0) {
      postings.push({
        data: input.data,
        cont_d: "4428",
        cont_c: "4427",
        suma: Decimal.fromMinorUnits(tvaiBani, 2).toFixed(2),
        explicatie: `TVA colectata la incasare ${doc.nr_iesire} (${input.nr_doc})`,
        ndp: input.nr_doc,
        fel_d: felD,
        tip,
        cod: doc.cod,
      });
    }

    const tx = this.db.transaction(() => {
      const uniqueSrc = `COL-${doc.id_iesire}-${input.nr_doc}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const idNota = this.journal.postSourceBatch({
        source_type: "TREZORERIE",
        source_id: uniqueSrc,
        posted_date: input.data,
        lines: postings,
      });
      const remainingBani = prevUnpaidBani - bookBani;
      const remainingStr = Decimal.fromMinorUnits(remainingBani, 2).toFixed(2);
      const newTvaiBani = Math.max(0, doc.tva_neexigibil_bani - tvaiBani);

      this.db
        .query(
          `UPDATE iesiri SET neachitat = ?, neachitat_bani = ?, tva_neexigibil_bani = ? WHERE id_iesire = ?`
        )
        .run(remainingStr, remainingBani, newTvaiBani, input.id_iesire);

      return {
        id_nota: idNota,
        remaining_unpaid: remainingStr,
        tvai_settled: Decimal.fromMinorUnits(tvaiBani, 2).toFixed(2),
        fx_difference_ron: Decimal.fromMinorUnits(fxGainLossBani, 2).toFixed(2),
      };
    });
    return tx();
  }

  /** Daily Cash / Bank register (RON or FX) with opening balance, receipts, payments & running closing balance. */
  getRegister(input: { account: string; fromDate: string; toDate: string }): TreasuryRegisterReport {
    const acct = input.account.trim();
    const prefix = `${acct}.%`;
    const yearStart = `${input.fromDate.slice(0, 4)}-01-01`;

    const initRow = this.db
      .query<{ deb: number; cred: number }, [string, string]>(
        `SELECT COALESCE(SUM(deb_init_bani), 0) as deb, COALESCE(SUM(cred_init_bani), 0) as cred
         FROM conturi WHERE cont = ? OR cont LIKE ?`
      )
      .get(acct, prefix);

    const priorIn =
      this.db
        .query<{ s: number }, [string, string, string, string]>(
          `SELECT COALESCE(SUM(suma_bani), 0) as s FROM registru
           WHERE validat = 'V' AND data >= ? AND data < ? AND (id_cont_d = ? OR id_cont_d LIKE ?)`
        )
        .get(yearStart, input.fromDate, acct, prefix)?.s ?? 0;

    const priorOut =
      this.db
        .query<{ s: number }, [string, string, string, string]>(
          `SELECT COALESCE(SUM(suma_bani), 0) as s FROM registru
           WHERE validat = 'V' AND data >= ? AND data < ? AND (id_cont_c = ? OR id_cont_c LIKE ?)`
        )
        .get(yearStart, input.fromDate, acct, prefix)?.s ?? 0;

    const openingBani = (initRow?.deb ?? 0) - (initRow?.cred ?? 0) + priorIn - priorOut;
    let runningBani = openingBani;
    let totalInBani = 0;
    let totalOutBani = 0;

    const rows = this.db
      .query<
        {
          id_nota: number;
          data: string;
          fel_d: string;
          ndp: string;
          explicatie: string;
          id_cont_d: string;
          id_cont_c: string;
          suma: string;
          suma_bani: number;
          cod_valuta: string;
          curs: string;
          suma_val: string;
        },
        [string, string, string, string, string, string]
      >(
        `SELECT id_nota, data, fel_d, ndp, explicatie, id_cont_d, id_cont_c, suma,
                COALESCE(suma_bani, 0) as suma_bani, cod_valuta, curs, suma_val
         FROM registru
         WHERE validat = 'V' AND data >= ? AND data <= ?
           AND (id_cont_d = ? OR id_cont_d LIKE ? OR id_cont_c = ? OR id_cont_c LIKE ?)
         ORDER BY data, id_nota, _recno`
      )
      .all(input.fromDate, input.toDate, acct, prefix, acct, prefix);

    const lines: TreasuryRegisterLine[] = [];
    for (const r of rows) {
      const isIn = r.id_cont_d === acct || r.id_cont_d.startsWith(`${acct}.`);
      const isOut = r.id_cont_c === acct || r.id_cont_c.startsWith(`${acct}.`);
      const amtBani = r.suma_bani || Decimal.from(r.suma).toMinorUnits(2);
      const inBani = isIn ? amtBani : 0;
      const outBani = isOut ? amtBani : 0;
      totalInBani += inBani;
      totalOutBani += outBani;
      runningBani += inBani - outBani;
      lines.push({
        id_nota: r.id_nota,
        data: r.data,
        fel_d: r.fel_d,
        ndp: r.ndp,
        explicatie: r.explicatie,
        corespondent: isIn ? r.id_cont_c : r.id_cont_d,
        cod_valuta: r.cod_valuta || "RON",
        curs: r.curs || "1.0000",
        suma_val: r.suma_val || "0.00",
        incasari: Decimal.fromMinorUnits(inBani, 2).toFixed(2),
        plati: Decimal.fromMinorUnits(outBani, 2).toFixed(2),
        sold: Decimal.fromMinorUnits(runningBani, 2).toFixed(2),
      });
    }

    return {
      account: acct,
      fromDate: input.fromDate,
      toDate: input.toDate,
      opening_balance: Decimal.fromMinorUnits(openingBani, 2).toFixed(2),
      total_incasari: Decimal.fromMinorUnits(totalInBani, 2).toFixed(2),
      total_plati: Decimal.fromMinorUnits(totalOutBani, 2).toFixed(2),
      closing_balance: Decimal.fromMinorUnits(runningBani, 2).toFixed(2),
      lines,
    };
  }

  /** Generic Cash / Bank receipt or payment against any counterpart account (salaries, taxes, loans, decont, DP/DI, etc.). */
  postOperation(input: {
    data: string;
    account: string;
    direction: "in" | "out";
    counterpart_account: string;
    suma: string;
    nr_doc: string;
    fel_d?: string;
    explicatie?: string;
    cod_valuta?: string;
    curs?: string;
    suma_val?: string;
    partner_cod?: string;
  }): { id_nota: number } {
    this.periodLock.assertDateOpen(input.data, "Treasury operation");
    const acct = input.account.trim();
    const other = input.counterpart_account.trim();
    if (!acct || !other) throw new Error("Treasury account and counterpart account are required");
    if (acct === other) throw new Error("Treasury account and counterpart account must differ");

    const codVal = (input.cod_valuta ?? "RON").trim().toUpperCase() || "RON";
    const cursDec = Decimal.from(input.curs ?? "1").round(4);
    let sumaRon = Decimal.from(input.suma).round(2);
    let sumaVal = Decimal.from(input.suma_val ?? "0").round(2);
    if (codVal !== "RON" && sumaVal.toMinorUnits(2) > 0 && sumaRon.toMinorUnits(2) === 0) {
      sumaRon = sumaVal.mul(cursDec).round(2);
    }
    if (sumaRon.toMinorUnits(2) <= 0) throw new Error("Operation amount must be positive");

    const isCash = acct.startsWith("531");
    const felD = (input.fel_d || (isCash ? (input.direction === "in" ? "DI" : "DP") : "OP")).trim().toUpperCase();
    const tip = isCash ? "C" : "B";
    const uniqueSrc = `OP-${acct}-${input.nr_doc}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

    const idNota = this.journal.postSourceBatch({
      source_type: "TREZORERIE",
      source_id: uniqueSrc,
      posted_date: input.data,
      lines: [
        {
          data: input.data,
          cont_d: input.direction === "in" ? acct : other,
          cont_c: input.direction === "in" ? other : acct,
          suma: sumaRon.toFixed(2),
          cod_valuta: codVal === "RON" ? "" : codVal,
          curs: codVal === "RON" ? "0.0000" : cursDec.toFixed(4),
          suma_val: codVal === "RON" ? "0.00" : sumaVal.toFixed(2),
          explicatie:
            input.explicatie?.trim() ||
            `${input.direction === "in" ? "Incasare" : "Plata"} ${felD} ${input.nr_doc}`,
          ndp: input.nr_doc.trim(),
          fel_d: felD,
          tip,
          cod: input.partner_cod?.trim() ?? "",
        },
      ],
    });
    return { id_nota: idNota };
  }

  /** Allocate a lump-sum payment/receipt across a partner's oldest unpaid validated invoices (FIFO). */
  settlePartnerFifo(input: {
    kind: "supplier" | "customer";
    partner_cod: string;
    data: string;
    suma: string;
    nr_doc: string;
    instrument: TreasuryKind;
    treasury_account?: string;
    settlement_curs?: string;
    explicatie?: string;
  }): FifoSettlementResult {
    this.periodLock.assertDateOpen(input.data, "FIFO partner settlement");
    let remainingBani = Decimal.from(input.suma).round(2).toMinorUnits(2);
    if (remainingBani <= 0) throw new Error("Settlement amount must be positive");

    const tx = this.db.transaction(() => {
      const settled: FifoAllocationItem[] = [];
      let allocatedTotalBani = 0;

      if (input.kind === "supplier") {
        const unpaid = this.db
          .query<{ id_intrare: number; nr_intrare: string; neachitat: string; neachitat_bani: number }, [string]>(
            `SELECT id_intrare, nr_intrare, neachitat, COALESCE(neachitat_bani, 0) as neachitat_bani
             FROM intrari
             WHERE cod = ? AND validat = 'V' AND (neachitat_bani > 0 OR CAST(neachitat AS REAL) > 0)
             ORDER BY data ASC, id_intrare ASC`
          )
          .all(input.partner_cod.trim());

        for (const inv of unpaid) {
          if (remainingBani <= 0) break;
          const invBani = inv.neachitat_bani || Decimal.from(inv.neachitat).toMinorUnits(2);
          if (invBani <= 0) continue;
          const payBani = Math.min(remainingBani, invBani);
          const payStr = Decimal.fromMinorUnits(payBani, 2).toFixed(2);
          const res = this.paySupplierInvoice({
            id_intrare: inv.id_intrare,
            data: input.data,
            suma: payStr,
            nr_doc: input.nr_doc,
            kind: input.instrument,
            treasury_account: input.treasury_account,
            settlement_curs: input.settlement_curs,
            explicatie: input.explicatie,
          });
          settled.push({
            doc_id: inv.id_intrare,
            nr: inv.nr_intrare,
            allocated: payStr,
            remaining_unpaid: res.remaining_unpaid,
            id_nota: res.id_nota,
            tvai_settled: res.tvai_settled,
            fx_difference_ron: res.fx_difference_ron,
          });
          allocatedTotalBani += payBani;
          remainingBani -= payBani;
        }
      } else {
        const unpaid = this.db
          .query<{ id_iesire: number; nr_iesire: string; neachitat: string; neachitat_bani: number }, [string]>(
            `SELECT id_iesire, nr_iesire, neachitat, COALESCE(neachitat_bani, 0) as neachitat_bani
             FROM iesiri
             WHERE cod = ? AND validat = 'V' AND (neachitat_bani > 0 OR CAST(neachitat AS REAL) > 0)
             ORDER BY data ASC, id_iesire ASC`
          )
          .all(input.partner_cod.trim());

        for (const inv of unpaid) {
          if (remainingBani <= 0) break;
          const invBani = inv.neachitat_bani || Decimal.from(inv.neachitat).toMinorUnits(2);
          if (invBani <= 0) continue;
          const colBani = Math.min(remainingBani, invBani);
          const colStr = Decimal.fromMinorUnits(colBani, 2).toFixed(2);
          const res = this.collectCustomerInvoice({
            id_iesire: inv.id_iesire,
            data: input.data,
            suma: colStr,
            nr_doc: input.nr_doc,
            kind: input.instrument,
            treasury_account: input.treasury_account,
            settlement_curs: input.settlement_curs,
            explicatie: input.explicatie,
          });
          settled.push({
            doc_id: inv.id_iesire,
            nr: inv.nr_iesire,
            allocated: colStr,
            remaining_unpaid: res.remaining_unpaid,
            id_nota: res.id_nota,
            tvai_settled: res.tvai_settled,
            fx_difference_ron: res.fx_difference_ron,
          });
          allocatedTotalBani += colBani;
          remainingBani -= colBani;
        }
      }

      return {
        total_allocated: Decimal.fromMinorUnits(allocatedTotalBani, 2).toFixed(2),
        unallocated_remainder: Decimal.fromMinorUnits(remainingBani, 2).toFixed(2),
        settled_invoices: settled,
      };
    });
    return tx();
  }
}
