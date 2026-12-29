import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { nextRecno } from "@libreconta/domain-master";
import { JournalRepo, type PostJournalLine } from "./journal.ts";
import { TrialBalanceService } from "./trial-balance.ts";

export interface VatClosingResult {
  id_nota: number;
  vat_collected_4427: string;
  vat_deductible_4426: string;
  vat_payable_4423: string;
  vat_recoverable_4424: string;
}

export interface IncomeExpenseClosingResult {
  id_nota: number;
  total_revenue_class7: string;
  total_expense_class6: string;
  net_profit_121: string;
}

export interface FxRevaluationResult {
  id_nota: number;
  revalued_documents: number;
  total_gain_765: string;
  total_loss_665: string;
}

export interface RetailDischargeResult {
  id_nota: number;
  k_coefficient: string;
  markup_discharged_378: string;
  cogs_607: string;
}

export interface TaxComputationResult {
  id_nota: number;
  regime: "MICRO" | "PROFIT";
  taxable_base: string;
  rate_percent: string;
  sponsorship_credit: string;
  tax_due: string;
}

export interface YearEndClosingResult {
  year: number;
  id_nota: number;
  net_result_121: string;
  destination_account: string;
}

function monthRange(year: number, month: number): { fromDate: string; toDate: string; periodKey: string } {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    fromDate: `${year}-${mm}-01`,
    toDate: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
    periodKey: `${year}-${mm}`,
  };
}

/**
 * Idempotent Month-End Closing Engine (`inchideri` + `journal_batches`).
 * Re-running `closeVat` or `closeIncomeExpense` first reverses its own prior batch
 * (`INCH_TVA` / `INCH_CV`) so zero orphaned journal entries ever leak.
 */
export class MonthEndClosingService {
  private readonly journal: JournalRepo;
  private readonly tb: TrialBalanceService;

  constructor(private readonly db: DbHandle) {
    this.journal = new JournalRepo(db);
    this.tb = new TrialBalanceService(db);
  }

  private ensurePeriodRow(year: number, month: number): void {
    const existing = this.db
      .query<{ _recno: number }, [number, number]>(`SELECT _recno FROM inchideri WHERE luna_i = ? AND an_i = ?`)
      .get(month, year);
    if (!existing) {
      this.db
        .query(
          `INSERT INTO inchideri (_recno, luna_i, an_i, inch_gest, inch_371, inch_tva, inch_mf, inch_imp, inch_cv, inch_avans, id_tva, id_cv)
           VALUES (?, ?, ?, 0, 0, 0, 0, 0, 0, 0, 0, 0)`
        )
        .run(nextRecno(this.db, "inchideri"), month, year);
    }
  }

  closeVat(year: number, month: number): VatClosingResult {
    const { fromDate, toDate, periodKey } = monthRange(year, month);

    const tx = this.db.transaction(() => {
      // Remove any previous VAT closing batch before reading pre-closing balances!
      this.journal.deleteSourceBatch("INCH_TVA", periodKey);
      this.ensurePeriodRow(year, month);

      const report = this.tb.generate(fromDate, toDate, { syntheticOnly: true });
      const a4426 = report.lines.find((l) => l.cont === "4426");
      const a4427 = report.lines.find((l) => l.cont === "4427");

      const ded = a4426 ? Decimal.from(a4426.sf_d).sub(a4426.sf_c) : Decimal.ZERO;
      const col = a4427 ? Decimal.from(a4427.sf_c).sub(a4427.sf_d) : Decimal.ZERO;

      const diff = col.sub(ded);
      const payable = diff.cmp(Decimal.ZERO) > 0 ? diff : Decimal.ZERO;
      const recoverable = diff.cmp(Decimal.ZERO) < 0 ? Decimal.ZERO.sub(diff) : Decimal.ZERO;
      const minMatched = col.cmp(ded) <= 0 ? col : ded;

      const postings: PostJournalLine[] = [];
      if (minMatched.cmp(Decimal.ZERO) > 0) {
        postings.push({
          data: toDate,
          cont_d: "4427",
          cont_c: "4426",
          suma: minMatched.toFixed(2),
          explicatie: `Regularizare TVA ${String(month).padStart(2, "0")}/${year}`,
          fel_d: "INCH",
          tip: "Z",
        });
      }
      if (payable.cmp(Decimal.ZERO) > 0) {
        postings.push({
          data: toDate,
          cont_d: "4427",
          cont_c: "4423",
          suma: payable.toFixed(2),
          explicatie: `TVA de plata ${String(month).padStart(2, "0")}/${year}`,
          fel_d: "INCH",
          tip: "Z",
        });
      }
      if (recoverable.cmp(Decimal.ZERO) > 0) {
        postings.push({
          data: toDate,
          cont_d: "4424",
          cont_c: "4426",
          suma: recoverable.toFixed(2),
          explicatie: `TVA de recuperat ${String(month).padStart(2, "0")}/${year}`,
          fel_d: "INCH",
          tip: "Z",
        });
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "INCH_TVA",
        source_id: periodKey,
        posted_date: toDate,
        lines: postings,
      });
      this.db
        .query(`UPDATE inchideri SET inch_tva = 1, id_tva = ? WHERE luna_i = ? AND an_i = ?`)
        .run(idNota, month, year);

      return {
        id_nota: idNota,
        vat_collected_4427: col.toFixed(2),
        vat_deductible_4426: ded.toFixed(2),
        vat_payable_4423: payable.toFixed(2),
        vat_recoverable_4424: recoverable.toFixed(2),
      };
    });
    return tx();
  }

  closeIncomeExpense(year: number, month: number): IncomeExpenseClosingResult {
    const { fromDate, toDate, periodKey } = monthRange(year, month);

    const tx = this.db.transaction(() => {
      // Remove any previous Class 6/7 closing batch before reading pre-closing balances!
      this.journal.deleteSourceBatch("INCH_CV", periodKey);
      this.ensurePeriodRow(year, month);

      const report = this.tb.generate(fromDate, toDate, { syntheticOnly: false });
      const postings: PostJournalLine[] = [];
      let totalRev = Decimal.ZERO;
      let totalExp = Decimal.ZERO;

      for (const l of report.lines) {
        if (l.cont.startsWith("7")) {
          const netCred = Decimal.from(l.sf_c).sub(l.sf_d);
          if (netCred.cmp(Decimal.ZERO) > 0) {
            totalRev = totalRev.add(netCred);
            postings.push({
              data: toDate,
              cont_d: l.cont,
              cont_c: "121",
              suma: netCred.toFixed(2),
              explicatie: `Inchidere venituri ${l.cont} (${String(month).padStart(2, "0")}/${year})`,
              fel_d: "INCH",
              tip: "Z",
            });
          }
        } else if (l.cont.startsWith("6")) {
          const netDeb = Decimal.from(l.sf_d).sub(l.sf_c);
          if (netDeb.cmp(Decimal.ZERO) > 0) {
            totalExp = totalExp.add(netDeb);
            postings.push({
              data: toDate,
              cont_d: "121",
              cont_c: l.cont,
              suma: netDeb.toFixed(2),
              explicatie: `Inchidere cheltuieli ${l.cont} (${String(month).padStart(2, "0")}/${year})`,
              fel_d: "INCH",
              tip: "Z",
            });
          }
        }
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "INCH_CV",
        source_id: periodKey,
        posted_date: toDate,
        lines: postings,
      });
      this.db
        .query(`UPDATE inchideri SET inch_cv = 1, id_cv = ? WHERE luna_i = ? AND an_i = ?`)
        .run(idNota, month, year);

      return {
        id_nota: idNota,
        total_revenue_class7: totalRev.toFixed(2),
        total_expense_class6: totalExp.toFixed(2),
        net_profit_121: totalRev.sub(totalExp).toFixed(2),
      };
    });
    return tx();
  }

  reopenMonth(year: number, month: number): void {
    const { periodKey } = monthRange(year, month);
    const tx = this.db.transaction(() => {
      this.journal.deleteSourceBatch("INCH_TVA", periodKey);
      this.journal.deleteSourceBatch("INCH_CV", periodKey);
      this.journal.deleteSourceBatch("REEVAL_VALUTA", periodKey);
      this.journal.deleteSourceBatch("DESC_371", periodKey);
      this.journal.deleteSourceBatch("IMPOZIT", periodKey);
      this.db
        .query(
          `UPDATE inchideri
           SET inch_tva = 0, id_tva = 0, inch_cv = 0, id_cv = 0, inch_371 = 0, inch_imp = 0
           WHERE luna_i = ? AND an_i = ?`
        )
        .run(month, year);
    });
    tx();
  }

  /** Idempotent month-end FX revaluation of open foreign-currency invoices (`665` / `765`). */
  revalueFx(year: number, month: number, rates: Record<string, string>): FxRevaluationResult {
    const { toDate, periodKey } = monthRange(year, month);
    const tx = this.db.transaction(() => {
      this.journal.deleteSourceBatch("REEVAL_VALUTA", periodKey);
      this.ensurePeriodRow(year, month);

      const postings: PostJournalLine[] = [];
      let gainBani = 0;
      let lossBani = 0;
      let count = 0;

      // Open FX supplier invoices (`intrari`)
      const sups = this.db
        .query<{ id_intrare: number; nr_intrare: string; cod: string; cont_fur: string; cod_valuta: string; curs_micro: number; neachitat_bani: number }, [string]>(
          `SELECT id_intrare, nr_intrare, cod, cont_fur, cod_valuta, curs_micro, neachitat_bani
           FROM intrari WHERE validat = 'V' AND data <= ? AND cod_valuta != 'RON' AND neachitat_bani > 0 AND curs_micro > 0`
        )
        .all(toDate);

      for (const s of sups) {
        const rateStr = rates[s.cod_valuta.toUpperCase()];
        if (!rateStr) continue;
        const closeMicro = Decimal.from(rateStr).toMinorUnits(4);
        const revalBani = Math.round((s.neachitat_bani * closeMicro) / s.curs_micro);
        const diff = revalBani - s.neachitat_bani; // >0 = higher liability = loss (665)
        if (diff === 0) continue;
        count++;
        if (diff > 0) {
          lossBani += diff;
          postings.push({
            data: toDate,
            cont_d: "665",
            cont_c: s.cont_fur,
            suma: Decimal.fromMinorUnits(diff, 2).toFixed(2),
            explicatie: `Reevaluare curs ${periodKey} furnizor ${s.nr_intrare} (${s.cod_valuta})`,
            fel_d: "INCH",
            tip: "Z",
            cod: s.cod,
          });
        } else {
          gainBani += -diff;
          postings.push({
            data: toDate,
            cont_d: s.cont_fur,
            cont_c: "765",
            suma: Decimal.fromMinorUnits(-diff, 2).toFixed(2),
            explicatie: `Reevaluare curs ${periodKey} furnizor ${s.nr_intrare} (${s.cod_valuta})`,
            fel_d: "INCH",
            tip: "Z",
            cod: s.cod,
          });
        }
      }

      // Open FX customer invoices (`iesiri`)
      const clis = this.db
        .query<{ id_iesire: number; nr_iesire: string; cod: string; cont_cli: string; cod_valuta: string; curs_micro: number; neachitat_bani: number }, [string]>(
          `SELECT id_iesire, nr_iesire, cod, cont_cli, cod_valuta, curs_micro, neachitat_bani
           FROM iesiri WHERE validat = 'V' AND data <= ? AND cod_valuta != 'RON' AND neachitat_bani > 0 AND curs_micro > 0`
        )
        .all(toDate);

      for (const c of clis) {
        const rateStr = rates[c.cod_valuta.toUpperCase()];
        if (!rateStr) continue;
        const closeMicro = Decimal.from(rateStr).toMinorUnits(4);
        const revalBani = Math.round((c.neachitat_bani * closeMicro) / c.curs_micro);
        const diff = revalBani - c.neachitat_bani; // >0 = higher receivable = gain (765)
        if (diff === 0) continue;
        count++;
        if (diff > 0) {
          gainBani += diff;
          postings.push({
            data: toDate,
            cont_d: c.cont_cli,
            cont_c: "765",
            suma: Decimal.fromMinorUnits(diff, 2).toFixed(2),
            explicatie: `Reevaluare curs ${periodKey} client ${c.nr_iesire} (${c.cod_valuta})`,
            fel_d: "INCH",
            tip: "Z",
            cod: c.cod,
          });
        } else {
          lossBani += -diff;
          postings.push({
            data: toDate,
            cont_d: "665",
            cont_c: c.cont_cli,
            suma: Decimal.fromMinorUnits(-diff, 2).toFixed(2),
            explicatie: `Reevaluare curs ${periodKey} client ${c.nr_iesire} (${c.cod_valuta})`,
            fel_d: "INCH",
            tip: "Z",
            cod: c.cod,
          });
        }
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "REEVAL_VALUTA",
        source_id: periodKey,
        posted_date: toDate,
        lines: postings,
      });

      return {
        id_nota: idNota,
        revalued_documents: count,
        total_gain_765: Decimal.fromMinorUnits(gainBani, 2).toFixed(2),
        total_loss_665: Decimal.fromMinorUnits(lossBani, 2).toFixed(2),
      };
    });
    return tx();
  }

  /** Idempotent global-value retail goods-sold & markup discharge (`607=371` + `378=371`). */
  dischargeRetailGoods(year: number, month: number): RetailDischargeResult {
    const { fromDate, toDate, periodKey } = monthRange(year, month);
    const tx = this.db.transaction(() => {
      this.journal.deleteSourceBatch("DESC_371", periodKey);
      this.ensurePeriodRow(year, month);

      const report = this.tb.generate(fromDate, toDate, { syntheticOnly: true });
      const a371 = report.lines.find((l) => l.cont === "371");
      const a378 = report.lines.find((l) => l.cont === "378");
      const a707 = report.lines.find((l) => l.cont === "707");

      const rev707 = a707 ? Decimal.from(a707.rc_c) : Decimal.ZERO;
      const ts371 = a371 ? Decimal.from(a371.ts_d) : Decimal.ZERO;
      const ts378 = a378 ? Decimal.from(a378.ts_c) : Decimal.ZERO;

      let k = Decimal.ZERO;
      if (ts371.cmp(Decimal.ZERO) > 0 && ts378.cmp(Decimal.ZERO) > 0) {
        k = ts378.div(ts371, 4);
      }

      const markup378 = rev707.mul(k).round(2);
      const cogs607 = rev707.sub(markup378).round(2);

      const postings: PostJournalLine[] = [];
      if (cogs607.cmp(Decimal.ZERO) > 0) {
        postings.push({
          data: toDate,
          cont_d: "607",
          cont_c: "371",
          suma: cogs607.toFixed(2),
          explicatie: `Descarcare marfuri vandute (global-valoric) ${periodKey}`,
          fel_d: "INCH",
          tip: "Z",
        });
      }
      if (markup378.cmp(Decimal.ZERO) > 0) {
        postings.push({
          data: toDate,
          cont_d: "378",
          cont_c: "371",
          suma: markup378.toFixed(2),
          explicatie: `Descarcare adaos comercial (K=${k.toFixed(4)}) ${periodKey}`,
          fel_d: "INCH",
          tip: "Z",
        });
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "DESC_371",
        source_id: periodKey,
        posted_date: toDate,
        lines: postings,
      });
      this.db.query(`UPDATE inchideri SET inch_371 = 1 WHERE luna_i = ? AND an_i = ?`).run(month, year);

      return {
        id_nota: idNota,
        k_coefficient: k.toFixed(4),
        markup_discharged_378: markup378.toFixed(2),
        cogs_607: cogs607.toFixed(2),
      };
    });
    return tx();
  }

  /** Idempotent Micro-enterprise (1%/3%, `698=4418`) or Profit Tax (16%, `691=4411`) computation & posting. */
  computeAndPostTax(input: {
    year: number;
    month: number;
    regime: "MICRO" | "PROFIT";
    ratePercent?: string;
    nonDeductible?: string;
    sponsorship?: string;
    protocol?: string;
  }): TaxComputationResult {
    const { fromDate, toDate, periodKey } = monthRange(input.year, input.month);
    const tx = this.db.transaction(() => {
      this.journal.deleteSourceBatch("IMPOZIT", periodKey);
      this.ensurePeriodRow(input.year, input.month);

      const report = this.tb.generate(fromDate, toDate, { syntheticOnly: false });
      let rev = Decimal.ZERO;
      let exp = Decimal.ZERO;
      for (const l of report.lines) {
        if (l.cont.startsWith("7")) {
          if (["711", "712", "721", "722", "741", "7584", "7815", "786"].some((p) => l.cont.startsWith(p))) {
            continue;
          }
          rev = rev.add(Decimal.from(l.rc_c).sub(l.rc_d));
        } else if (l.cont.startsWith("6") && !l.cont.startsWith("691") && !l.cont.startsWith("698")) {
          exp = exp.add(Decimal.from(l.rc_d).sub(l.rc_c));
        }
      }

      const rateStr = input.ratePercent || (input.regime === "MICRO" ? "1" : "16");
      const rateDec = Decimal.from(rateStr).div("100", 4);
      const nonDed = Decimal.from(input.nonDeductible ?? "0").round(2);
      const spon = Decimal.from(input.sponsorship ?? "0").round(2);
      const proto = Decimal.from(input.protocol ?? "0").round(2);

      let base = Decimal.ZERO;
      let taxGross = Decimal.ZERO;
      let sponCredit = Decimal.ZERO;

      if (input.regime === "MICRO") {
        base = rev.cmp(Decimal.ZERO) > 0 ? rev : Decimal.ZERO;
        taxGross = base.mul(rateDec).round(2);
      } else {
        const accountingProfit = rev.sub(exp);
        // Protocol deductible limit: 2% of accounting profit + protocol
        const protoLimit = accountingProfit.add(proto).mul("0.02").round(2);
        const nonDedProto =
          proto.cmp(protoLimit) > 0 && protoLimit.cmp(Decimal.ZERO) > 0
            ? proto.sub(protoLimit)
            : protoLimit.cmp(Decimal.ZERO) <= 0
              ? proto
              : Decimal.ZERO;
        base = accountingProfit.add(nonDed).add(nonDedProto);
        if (base.cmp(Decimal.ZERO) < 0) base = Decimal.ZERO;
        taxGross = base.mul(rateDec).round(2);
        const maxSpon = taxGross.mul("0.20").round(2);
        sponCredit = spon.cmp(maxSpon) > 0 ? maxSpon : spon;
      }

      const taxDue = taxGross.sub(sponCredit);
      const finalTax = taxDue.cmp(Decimal.ZERO) > 0 ? taxDue : Decimal.ZERO;

      const postings: PostJournalLine[] = [];
      if (finalTax.cmp(Decimal.ZERO) > 0) {
        postings.push({
          data: toDate,
          cont_d: input.regime === "MICRO" ? "698" : "691",
          cont_c: input.regime === "MICRO" ? "4418" : "4411",
          suma: finalTax.toFixed(2),
          explicatie: `${input.regime === "MICRO" ? "Impozit venit micro" : "Impozit pe profit"} (${rateStr}%) ${periodKey}`,
          fel_d: "INCH",
          tip: "Z",
        });
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "IMPOZIT",
        source_id: periodKey,
        posted_date: toDate,
        lines: postings,
      });
      this.db.query(`UPDATE inchideri SET inch_imp = 1 WHERE luna_i = ? AND an_i = ?`).run(input.month, input.year);

      return {
        id_nota: idNota,
        regime: input.regime,
        taxable_base: base.toFixed(2),
        rate_percent: rateStr,
        sponsorship_credit: sponCredit.toFixed(2),
        tax_due: finalTax.toFixed(2),
      };
    });
    return tx();
  }

  /** Year-end closing (`121 -> 1171` retained earnings / loss carryforward) for December. */
  closeYearEnd(year: number): YearEndClosingResult {
    const toDate = `${year}-12-31`;
    const fromDate = `${year}-01-01`;
    const key = String(year);

    const tx = this.db.transaction(() => {
      this.journal.deleteSourceBatch("INCH_AN", key);
      const report = this.tb.generate(fromDate, toDate, { syntheticOnly: true });
      const a121 = report.lines.find((l) => l.cont === "121");
      const netProfit = a121 ? Decimal.from(a121.sf_c).sub(a121.sf_d) : Decimal.ZERO;

      const postings: PostJournalLine[] = [];
      if (netProfit.toMinorUnits(2) > 0) {
        postings.push({
          data: toDate,
          cont_d: "121",
          cont_c: "1171",
          suma: netProfit.toFixed(2),
          explicatie: `Inchidere an ${year} — repartizare profit net in 1171`,
          fel_d: "INCH",
          tip: "Z",
        });
      } else if (netProfit.toMinorUnits(2) < 0) {
        postings.push({
          data: toDate,
          cont_d: "1171",
          cont_c: "121",
          suma: Decimal.ZERO.sub(netProfit).toFixed(2),
          explicatie: `Inchidere an ${year} — preluare pierdere neta in 1171`,
          fel_d: "INCH",
          tip: "Z",
        });
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "INCH_AN",
        source_id: key,
        posted_date: toDate,
        lines: postings,
      });

      return {
        year,
        id_nota: idNota,
        net_result_121: netProfit.toFixed(2),
        destination_account: "1171",
      };
    });
    return tx();
  }

  /** Reverse December year-end closing (`Devalidare inchidere luna decembrie`). */
  reopenYearEnd(year: number): void {
    const tx = this.db.transaction(() => {
      this.journal.deleteSourceBatch("INCH_AN", String(year));
      this.reopenMonth(year, 12);
    });
    tx();
  }
}
