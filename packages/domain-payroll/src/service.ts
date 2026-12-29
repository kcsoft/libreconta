import type { DbHandle } from "@libreconta/db";
import { ReferenceRepo, nextRecno } from "@libreconta/domain-master";
import { JournalRepo, PeriodLockService, type PostJournalLine } from "@libreconta/domain-accounting";
import {
  DEFAULT_RO_RATES_2026,
  calculatePayslip,
  type PayrollRates,
  type PayslipInput,
  type PayslipResult,
} from "./calculator.ts";

export interface MonthlyPayrollRun {
  year: number;
  month: number;
  id_nota: number;
  payslips: PayslipResult[];
  totals: {
    brut: number;
    cas: number;
    cass: number;
    impozit: number;
    net: number;
    avans: number;
    retineri: number;
    rest_plata: number;
    cam: number;
  };
}

function monthEndDate(year: number, month: number): string {
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(lastDay).padStart(2, "0")}`;
}

/**
 * Persists monthly payroll calculations into `calcule` and posts the Romanian payroll
 * accounting note into `registru` (`641=421`, `421=4315/4316/444/425/427`, `646=436`).
 */
export class PayrollService {
  private readonly journal: JournalRepo;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.journal = new JournalRepo(db);
    this.periodLock = new PeriodLockService(db);
  }

  runMonthlyPayroll(
    year: number,
    month: number,
    inputs: PayslipInput[],
    rates?: PayrollRates
  ): MonthlyPayrollRun {
    const postingDate = monthEndDate(year, month);
    const cfg = this.db
      .query<
        {
          min_wage: number;
          min_wage_tax_free: number;
          cas_rate: string;
          cass_rate: string;
          income_tax_rate: string;
          cam_rate: string;
          cont_salarii: string;
          cont_cam: string;
        },
        []
      >(`SELECT min_wage, min_wage_tax_free, cas_rate, cass_rate, income_tax_rate, cam_rate, cont_salarii, cont_cam FROM sal_config WHERE id = 1`)
      .get();

    let effectiveRates = rates;
    if (!effectiveRates) {
      if (cfg) {
        effectiveRates = {
          minWage: cfg.min_wage,
          minWageTaxFree: cfg.min_wage_tax_free,
          casRate: cfg.cas_rate,
          cassRate: cfg.cass_rate,
          incomeTaxRate: cfg.income_tax_rate,
          camRate: cfg.cam_rate,
        };
      } else {
        const dbRates = new ReferenceRepo(this.db).getEffectivePayrollRates(postingDate);
        effectiveRates = dbRates
          ? {
              minWage: dbRates.min_wage,
              minWageTaxFree: dbRates.min_wage_tax_free,
              casRate: dbRates.cas_rate,
              cassRate: dbRates.cass_rate,
              incomeTaxRate: dbRates.income_tax_rate,
              camRate: dbRates.cam_rate,
            }
          : DEFAULT_RO_RATES_2026;
      }
    }
    const contSalarii = cfg?.cont_salarii?.trim() || "641";
    const contCam = cfg?.cont_cam?.trim() || "646";

    const payslips = inputs.map((inp) => calculatePayslip(inp, effectiveRates));
    const totals = {
      brut: 0,
      cas: 0,
      cass: 0,
      impozit: 0,
      net: 0,
      avans: 0,
      retineri: 0,
      rest_plata: 0,
      cam: 0,
    };
    let totalAssCm = 0;

    for (const p of payslips) {
      totals.brut += p.brut;
      totals.cas += p.cas;
      totals.cass += p.cass;
      totals.impozit += p.impozit;
      totals.net += p.net;
      totals.avans += p.avans;
      totals.retineri += p.retineri;
      totals.rest_plata += p.rest_plata;
      totals.cam += p.cam;
      totalAssCm += p.ass_cm;
    }

    const periodId = year * 100 + month;
    this.periodLock.assertDateOpen(postingDate, "Monthly payroll");
    const label = `${String(month).padStart(2, "0")}/${year}`;

    const tx = this.db.transaction(() => {
      this.db.query(`DELETE FROM calcule WHERE id = ?`).run(periodId);

      let nr = 1;
      for (const p of payslips) {
        this.db
          .query(
            `INSERT INTO calcule (
               _recno, id, nr, nume, prenume, cod, salariu, sal_real, c_odihna, fs, ass,
               tichete, brut, pensie, sanatate, ven_net, ded_pers, baza_calc, impozit,
               net, avans, retineri, rest_plata
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            nextRecno(this.db, "calcule"),
            periodId,
            nr++,
            p.nume,
            p.prenume,
            p.cod,
            p.brut.toFixed(2),
            p.sal_real.toFixed(2),
            p.c_odihna.toFixed(2),
            p.fs_cm,
            p.ass_cm,
            p.tichete.toFixed(2),
            p.brut.toFixed(2),
            p.cas.toFixed(2),
            p.cass.toFixed(2),
            p.ven_net.toFixed(2),
            p.ded_pers,
            p.baza_impozit.toFixed(2),
            p.impozit.toFixed(2),
            p.net.toFixed(2),
            p.avans.toFixed(2),
            p.retineri.toFixed(2),
            p.rest_plata.toFixed(2)
          );
      }

      const postings: PostJournalLine[] = [];
      const employerBrut = Math.max(0, totals.brut - totalAssCm);
      if (employerBrut > 0) {
        postings.push({ data: postingDate, cont_d: contSalarii, cont_c: "421", suma: employerBrut.toFixed(2), explicatie: `Salarii brute ${label}`, fel_d: "SAL", tip: "N" });
      }
      if (totalAssCm > 0) {
        postings.push({ data: postingDate, cont_d: "4382", cont_c: "421", suma: totalAssCm.toFixed(2), explicatie: `Indemnizatii CM FNUASS ${label}`, fel_d: "SAL", tip: "N" });
      }
      if (totals.cas > 0) {
        postings.push({ data: postingDate, cont_d: "421", cont_c: "4315", suma: totals.cas.toFixed(2), explicatie: `CAS angajati ${label}`, fel_d: "SAL", tip: "N" });
      }
      if (totals.cass > 0) {
        postings.push({ data: postingDate, cont_d: "421", cont_c: "4316", suma: totals.cass.toFixed(2), explicatie: `CASS angajati ${label}`, fel_d: "SAL", tip: "N" });
      }
      if (totals.impozit > 0) {
        postings.push({ data: postingDate, cont_d: "421", cont_c: "444", suma: totals.impozit.toFixed(2), explicatie: `Impozit salarii ${label}`, fel_d: "SAL", tip: "N" });
      }
      if (totals.avans > 0) {
        postings.push({ data: postingDate, cont_d: "421", cont_c: "425", suma: totals.avans.toFixed(2), explicatie: `Avansuri salarii ${label}`, fel_d: "SAL", tip: "N" });
      }
      if (totals.retineri > 0) {
        postings.push({ data: postingDate, cont_d: "421", cont_c: "427", suma: totals.retineri.toFixed(2), explicatie: `Retineri salarii ${label}`, fel_d: "SAL", tip: "N" });
      }
      if (totals.cam > 0) {
        postings.push({ data: postingDate, cont_d: contCam, cont_c: "436", suma: totals.cam.toFixed(2), explicatie: `CAM angajator ${label}`, fel_d: "SAL", tip: "N" });
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "SALARII",
        source_id: periodId,
        posted_date: postingDate,
        lines: postings,
      });
      return { year, month, id_nota: idNota, payslips, totals };
    });
    return tx();
  }

  /** Reconstruct a persisted `MonthlyPayrollRun` from `calcule` + `salariati` for reporting/printing. */
  getMonthlyPayroll(year: number, month: number): MonthlyPayrollRun | null {
    const periodId = year * 100 + month;
    const rows = this.db
      .query<
        {
          cod: string;
          nume: string;
          prenume: string;
          cnp: string;
          sal_real: string;
          c_odihna: string;
          fs: number;
          ass: number;
          tichete: string;
          brut: string;
          pensie: string;
          sanatate: string;
          ven_net: string;
          ded_pers: number;
          baza_calc: string;
          impozit: string;
          net: string;
          avans: string;
          retineri: string;
          rest_plata: string;
        },
        [number]
      >(
        `SELECT c.cod, c.nume, c.prenume, COALESCE(s.cn, '') as cnp,
                c.sal_real, c.c_odihna, c.fs, c.ass, c.tichete, c.brut,
                c.pensie, c.sanatate, c.ven_net, c.ded_pers, c.baza_calc,
                c.impozit, c.net, c.avans, c.retineri, c.rest_plata
         FROM calcule c
         LEFT JOIN salariati s ON s.cod = c.cod
         WHERE c.id = ?
         ORDER BY c.nr, c._recno`
      )
      .all(periodId);

    if (rows.length === 0) return null;

    const postingDate = monthEndDate(year, month);
    const dbRates = new ReferenceRepo(this.db).getEffectivePayrollRates(postingDate);
    const camRateNum = Number(dbRates?.cam_rate ?? DEFAULT_RO_RATES_2026.camRate);

    const totals = {
      brut: 0,
      cas: 0,
      cass: 0,
      impozit: 0,
      net: 0,
      avans: 0,
      retineri: 0,
      rest_plata: 0,
      cam: 0,
    };

    const payslips: PayslipResult[] = rows.map((r) => {
      const brut = Math.round(Number(r.brut));
      const cas = Math.round(Number(r.pensie));
      const cass = Math.round(Number(r.sanatate));
      const impozit = Math.round(Number(r.impozit));
      const net = Math.round(Number(r.net));
      const avans = Math.round(Number(r.avans));
      const retineri = Math.round(Number(r.retineri));
      const restPlata = Math.round(Number(r.rest_plata));
      const cam = Math.round(brut * camRateNum);
      totals.brut += brut;
      totals.cas += cas;
      totals.cass += cass;
      totals.impozit += impozit;
      totals.net += net;
      totals.avans += avans;
      totals.retineri += retineri;
      totals.rest_plata += restPlata;
      totals.cam += cam;
      return {
        cod: r.cod,
        nume: r.nume,
        prenume: r.prenume,
        cnp: r.cnp,
        sal_real: Math.round(Number(r.sal_real)),
        c_odihna: Math.round(Number(r.c_odihna)),
        fs_cm: r.fs,
        ass_cm: r.ass,
        bonuses: 0,
        tichete: Math.round(Number(r.tichete)),
        brut,
        tax_free_deduction: 0,
        cas_base: brut,
        cass_base: brut,
        cas,
        cass,
        ven_net: Math.round(Number(r.ven_net)),
        ded_pers: r.ded_pers,
        baza_impozit: Math.round(Number(r.baza_calc)),
        impozit,
        net,
        avans,
        retineri,
        rest_plata: restPlata,
        cam,
      };
    });

    const batch = this.db
      .query<{ id: number }, [string]>(
        `SELECT id FROM journal_batches WHERE source_type = 'SALARII' AND source_id = ? LIMIT 1`
      )
      .get(String(periodId));

    return {
      year,
      month,
      id_nota: batch?.id ?? 0,
      payslips,
      totals,
    };
  }
}
