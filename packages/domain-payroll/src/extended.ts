import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { JournalRepo, PeriodLockService } from "@libreconta/domain-accounting";
import {
  DEFAULT_RO_RATES_2026,
  calculatePayslip,
  type PayrollRates,
  type PayslipInput,
  type PayslipResult,
} from "./calculator.ts";
import { generateRevisalXml, type EmployerInfo } from "./exports.ts";

export interface EmployeeGroupRow {
  cod: string;
  denumire: string;
  cont_chelt: string;
}

export interface PayrollConfigRow {
  id: number;
  min_wage: number;
  min_wage_tax_free: number;
  cas_rate: string;
  cass_rate: string;
  income_tax_rate: string;
  cam_rate: string;
  meal_voucher_value: string;
  cont_salarii: string;
  cont_cam: string;
}

export interface TimesheetRow {
  id: number;
  year: number;
  month: number;
  emp_cod: string;
  zile_lucrate: number;
  ore_lucrate: number;
  ore_supl: number;
  ore_noapte: number;
  zile_co: number;
  zile_cm: number;
  zile_cfs: number;
  observatii: string;
  days_json?: string;
}

export interface DependentRow {
  id: number;
  emp_cod: string;
  nume: string;
  cnp: string;
  relatie: string;
  activ: number;
}

export interface ContractAddendumRow {
  id: number;
  emp_cod: string;
  nr_act: string;
  data_act: string;
  data_efect: string;
  descriere: string;
  salariu_nou: string;
  functie_noua: string;
}

export interface LeaveRow {
  id: number;
  emp_cod: string;
  tip: "CO" | "CM" | "CFS";
  data_start: string;
  data_end: string;
  zile: number;
  cod_indemnizatie: string;
  baza_zilnica: string;
  suma_angajator: string;
  suma_fnuass: string;
  certificat_nr: string;
}

export interface BonusDeductionRow {
  id: number;
  emp_cod: string;
  kind: "SPOR" | "RETINERE" | "TICHET" | "DIURNA";
  denumire: string;
  mod: "SUMA" | "PROCENT";
  valoare: string;
  activ: number;
}

export interface SalaryPaymentRow {
  id: number;
  year: number;
  month: number;
  emp_cod: string;
  tip: "AVANS" | "LICHIDARE";
  data: string;
  suma: string;
  iban: string;
  id_nota: number;
}

export interface RegesConfigRow {
  id: number;
  api_url: string;
  cui_angajator: string;
  token: string;
  auto_sync: number;
}

export interface RegesMessageRow {
  id: number;
  created_at: string;
  tip: string;
  emp_cod: string;
  payload_xml: string;
  status: string;
  response_msg: string;
}

export interface IncomeCertificateData {
  emp_cod: string;
  nume: string;
  prenume: string;
  cnp: string;
  months: Array<{ period: string; brut: string; cas: string; cass: string; impozit: string; net: string; zile_cm: number }>;
  total_brut: string;
  total_net: string;
}

/**
 * Extended Romanian Payroll & REGES Online Service (`Phase 6`):
 *  - Employee groups (`sal_gr`), payroll config (`sal_conf`)
 *  - Timesheet (`pontaj`), holiday & medical leave with FNUASS split (`sal_concedii`)
 *  - Permanent bonuses, deductions, meal vouchers & per diems (`sal_sporuri`/`sal_retineri`/`sal_tichete`/`sal_diurne`)
 *  - Piece-rate calculation (`sal_calcul`), bulk salary update (`sal_ch`), net<->gross simulator (`sal_sim`)
 *  - Salary payments (`sal_plata`), bank card export (`sal_card`), income certificates (`sal_adeverinta`)
 *  - REGES Online configuration, submissions & message log (`sal_rev*`)
 */
export class PayrollExtendedService {
  private readonly journal: JournalRepo;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.journal = new JournalRepo(db);
    this.periodLock = new PeriodLockService(db);
  }

  // --- 1. Employee Groups (`sal_gr`) ---
  listGroups(): EmployeeGroupRow[] {
    return this.db.query<EmployeeGroupRow, []>(`SELECT * FROM sal_grupe ORDER BY cod`).all();
  }

  saveGroup(row: EmployeeGroupRow): EmployeeGroupRow {
    this.db
      .query(
        `INSERT INTO sal_grupe (cod, denumire, cont_chelt) VALUES (?, ?, ?)
         ON CONFLICT(cod) DO UPDATE SET denumire=excluded.denumire, cont_chelt=excluded.cont_chelt`
      )
      .run(row.cod.trim().toUpperCase(), row.denumire.trim(), row.cont_chelt.trim() || "641");
    return row;
  }

  deleteGroup(cod: string): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM sal_grupe WHERE cod = ?`).run(cod.trim().toUpperCase()).changes > 0 };
  }

  // --- 2. Payroll Configuration (`sal_conf`) ---
  getConfig(): PayrollConfigRow {
    return (
      this.db.query<PayrollConfigRow, []>(`SELECT * FROM sal_config WHERE id = 1`).get() ?? {
        id: 1,
        min_wage: DEFAULT_RO_RATES_2026.minWage,
        min_wage_tax_free: DEFAULT_RO_RATES_2026.minWageTaxFree,
        cas_rate: DEFAULT_RO_RATES_2026.casRate,
        cass_rate: DEFAULT_RO_RATES_2026.cassRate,
        income_tax_rate: DEFAULT_RO_RATES_2026.incomeTaxRate,
        cam_rate: DEFAULT_RO_RATES_2026.camRate,
        meal_voucher_value: "40.00",
        cont_salarii: "641",
        cont_cam: "646",
      }
    );
  }

  saveConfig(cfg: Partial<PayrollConfigRow>): PayrollConfigRow {
    const cur = this.getConfig();
    const next = { ...cur, ...cfg, id: 1 };
    this.db
      .query(
        `INSERT INTO sal_config (id, min_wage, min_wage_tax_free, cas_rate, cass_rate, income_tax_rate, cam_rate, meal_voucher_value, cont_salarii, cont_cam)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           min_wage=excluded.min_wage, min_wage_tax_free=excluded.min_wage_tax_free,
           cas_rate=excluded.cas_rate, cass_rate=excluded.cass_rate,
           income_tax_rate=excluded.income_tax_rate, cam_rate=excluded.cam_rate,
           meal_voucher_value=excluded.meal_voucher_value, cont_salarii=excluded.cont_salarii, cont_cam=excluded.cont_cam`
      )
      .run(
        next.min_wage,
        next.min_wage_tax_free,
        next.cas_rate,
        next.cass_rate,
        next.income_tax_rate,
        next.cam_rate,
        next.meal_voucher_value,
        next.cont_salarii,
        next.cont_cam
      );
    return this.getConfig();
  }

  // --- 3. Timesheet (`pontaj`) ---
  listTimesheet(year: number, month: number): TimesheetRow[] {
    return this.db
      .query<TimesheetRow, [number, number]>(`SELECT * FROM sal_pontaj WHERE year = ? AND month = ? ORDER BY emp_cod`)
      .all(year, month);
  }

  saveTimesheet(input: Omit<TimesheetRow, "id">): TimesheetRow {
    this.db
      .query(
        `INSERT INTO sal_pontaj (year, month, emp_cod, zile_lucrate, ore_lucrate, ore_supl, ore_noapte, zile_co, zile_cm, zile_cfs, observatii, days_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(year, month, emp_cod) DO UPDATE SET
           zile_lucrate=excluded.zile_lucrate, ore_lucrate=excluded.ore_lucrate,
           ore_supl=excluded.ore_supl, ore_noapte=excluded.ore_noapte,
           zile_co=excluded.zile_co, zile_cm=excluded.zile_cm, zile_cfs=excluded.zile_cfs,
           observatii=excluded.observatii, days_json=excluded.days_json`
      )
      .run(
        input.year,
        input.month,
        input.emp_cod.trim(),
        input.zile_lucrate,
        input.ore_lucrate,
        input.ore_supl,
        input.ore_noapte,
        input.zile_co,
        input.zile_cm,
        input.zile_cfs,
        input.observatii || "",
        input.days_json || "{}"
      );
    return this.db
      .query<TimesheetRow, [number, number, string]>(`SELECT * FROM sal_pontaj WHERE year = ? AND month = ? AND emp_cod = ?`)
      .get(input.year, input.month, input.emp_cod.trim())!;
  }

  // --- 3b. Dependents (`sal_intretinuti`) & Contract Addenda (`sal_acte_aditionale`) ---
  listDependents(empCod?: string): DependentRow[] {
    if (empCod?.trim()) {
      return this.db
        .query<DependentRow, [string]>(`SELECT * FROM sal_intretinuti WHERE emp_cod = ? ORDER BY id DESC`)
        .all(empCod.trim());
    }
    return this.db.query<DependentRow, []>(`SELECT * FROM sal_intretinuti ORDER BY emp_cod, id DESC`).all();
  }

  saveDependent(input: { emp_cod: string; nume: string; cnp?: string; relatie?: string }): DependentRow {
    const res = this.db
      .query(`INSERT INTO sal_intretinuti (emp_cod, nume, cnp, relatie, activ) VALUES (?, ?, ?, ?, 1)`)
      .run(input.emp_cod.trim(), input.nume.trim(), (input.cnp ?? "").trim(), (input.relatie ?? "COPIL").trim());
    const cnt =
      this.db
        .query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM sal_intretinuti WHERE emp_cod = ? AND activ = 1`)
        .get(input.emp_cod.trim())?.c ?? 0;
    this.db.query(`UPDATE salariati SET nr_intretinuti = ? WHERE cod = ?`).run(cnt, input.emp_cod.trim());
    return this.db.query<DependentRow, [number]>(`SELECT * FROM sal_intretinuti WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  deleteDependent(id: number): { deleted: boolean } {
    const row = this.db.query<DependentRow, [number]>(`SELECT * FROM sal_intretinuti WHERE id = ?`).get(id);
    const changes = this.db.query(`DELETE FROM sal_intretinuti WHERE id = ?`).run(id).changes;
    if (row) {
      const cnt =
        this.db
          .query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM sal_intretinuti WHERE emp_cod = ? AND activ = 1`)
          .get(row.emp_cod)?.c ?? 0;
      this.db.query(`UPDATE salariati SET nr_intretinuti = ? WHERE cod = ?`).run(cnt, row.emp_cod);
    }
    return { deleted: changes > 0 };
  }

  listAddenda(empCod?: string): ContractAddendumRow[] {
    if (empCod?.trim()) {
      return this.db
        .query<ContractAddendumRow, [string]>(`SELECT * FROM sal_acte_aditionale WHERE emp_cod = ? ORDER BY data_efect DESC, id DESC`)
        .all(empCod.trim());
    }
    return this.db.query<ContractAddendumRow, []>(`SELECT * FROM sal_acte_aditionale ORDER BY data_efect DESC, id DESC`).all();
  }

  saveAddendum(input: {
    emp_cod: string;
    nr_act: string;
    data_act: string;
    data_efect: string;
    descriere?: string;
    salariu_nou?: string;
    functie_noua?: string;
  }): ContractAddendumRow {
    const res = this.db
      .query(
        `INSERT INTO sal_acte_aditionale (emp_cod, nr_act, data_act, data_efect, descriere, salariu_nou, functie_noua)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.emp_cod.trim(),
        input.nr_act.trim(),
        input.data_act,
        input.data_efect,
        (input.descriere ?? "").trim(),
        (input.salariu_nou ?? "").trim(),
        (input.functie_noua ?? "").trim()
      );
    if (input.salariu_nou && Number(input.salariu_nou) > 0) {
      this.db.query(`UPDATE salariati SET salar_brut = ? WHERE cod = ?`).run(Number(input.salariu_nou), input.emp_cod.trim());
    }
    if (input.functie_noua?.trim()) {
      this.db.query(`UPDATE salariati SET functie = ? WHERE cod = ?`).run(input.functie_noua.trim(), input.emp_cod.trim());
    }
    return this.db.query<ContractAddendumRow, [number]>(`SELECT * FROM sal_acte_aditionale WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  deleteAddendum(id: number): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM sal_acte_aditionale WHERE id = ?`).run(id).changes > 0 };
  }

  // --- 4. Holiday & Medical Leave (`sal_concedii` with FNUASS split) ---
  listLeaves(empCod?: string): LeaveRow[] {
    if (empCod?.trim()) {
      return this.db.query<LeaveRow, [string]>(`SELECT * FROM sal_concedii WHERE emp_cod = ? ORDER BY data_start DESC`).all(empCod.trim());
    }
    return this.db.query<LeaveRow, []>(`SELECT * FROM sal_concedii ORDER BY data_start DESC, id DESC`).all();
  }

  createLeave(input: {
    emp_cod: string;
    tip: "CO" | "CM" | "CFS";
    data_start: string;
    data_end: string;
    zile: number;
    cod_indemnizatie?: string;
    baza_zilnica: string;
    procent_indemnizatie?: string;
    certificat_nr?: string;
  }): LeaveRow {
    const daily = Decimal.from(input.baza_zilnica || "0");
    const pct = Decimal.from(input.procent_indemnizatie || (input.tip === "CM" ? "75" : "100")).div("100", 4);
    const effDaily = daily.mul(pct);
    let sumaAng = Decimal.ZERO;
    let sumaFnuass = Decimal.ZERO;
    if (input.tip === "CO") {
      sumaAng = effDaily.mul(input.zile).round(2);
    } else if (input.tip === "CM") {
      const empDays = Math.min(5, input.zile);
      const fnuDays = Math.max(0, input.zile - 5);
      sumaAng = effDaily.mul(empDays).round(2);
      sumaFnuass = effDaily.mul(fnuDays).round(2);
    }
    const res = this.db
      .query(
        `INSERT INTO sal_concedii (emp_cod, tip, data_start, data_end, zile, cod_indemnizatie, baza_zilnica, suma_angajator, suma_fnuass, certificat_nr)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.emp_cod.trim(),
        input.tip,
        input.data_start,
        input.data_end,
        input.zile,
        input.cod_indemnizatie || "01",
        daily.round(2).toFixed(2),
        sumaAng.toFixed(2),
        sumaFnuass.toFixed(2),
        input.certificat_nr || ""
      );
    return this.db.query<LeaveRow, [number]>(`SELECT * FROM sal_concedii WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  deleteLeave(id: number): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM sal_concedii WHERE id = ?`).run(id).changes > 0 };
  }

  // --- 5. Bonuses, Deductions, Meal Vouchers & Per Diems (`sal_sporuri_retineri`) ---
  listBonusesDeductions(empCod?: string, kind?: string): BonusDeductionRow[] {
    if (empCod?.trim() && kind?.trim()) {
      return this.db
        .query<BonusDeductionRow, [string, string]>(`SELECT * FROM sal_sporuri_retineri WHERE emp_cod = ? AND kind = ? ORDER BY id DESC`)
        .all(empCod.trim(), kind.trim());
    }
    if (empCod?.trim()) {
      return this.db
        .query<BonusDeductionRow, [string]>(`SELECT * FROM sal_sporuri_retineri WHERE emp_cod = ? ORDER BY id DESC`)
        .all(empCod.trim());
    }
    return this.db.query<BonusDeductionRow, []>(`SELECT * FROM sal_sporuri_retineri ORDER BY emp_cod, id DESC`).all();
  }

  saveBonusDeduction(input: Omit<BonusDeductionRow, "id" | "activ">): BonusDeductionRow {
    const res = this.db
      .query(`INSERT INTO sal_sporuri_retineri (emp_cod, kind, denumire, mod, valoare, activ) VALUES (?, ?, ?, ?, ?, 1)`)
      .run(input.emp_cod.trim(), input.kind, input.denumire.trim(), input.mod, Decimal.from(input.valoare).round(2).toFixed(2));
    return this.db.query<BonusDeductionRow, [number]>(`SELECT * FROM sal_sporuri_retineri WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  deleteBonusDeduction(id: number): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM sal_sporuri_retineri WHERE id = ?`).run(id).changes > 0 };
  }

  // --- 6. Piece-Rate / Norm Calculation (`sal_calcul`) ---
  computePieceRate(input: { units_produced: string; rate_per_unit: string; bonus_pct?: string }): {
    base_amount: string;
    bonus_amount: string;
    total_gross: string;
  } {
    const base = Decimal.from(input.units_produced).mul(input.rate_per_unit).round(2);
    const bonus = base.mul(Decimal.from(input.bonus_pct || "0").div("100", 4)).round(2);
    return {
      base_amount: base.toFixed(2),
      bonus_amount: bonus.toFixed(2),
      total_gross: base.add(bonus).toFixed(2),
    };
  }

  // --- 7. Bulk Salary Update (`sal_ch`) ---
  bulkUpdateSalaries(input: { mode: "PERCENT" | "FIXED"; value: string; grupa_cod?: string }): { updated: number } {
    const rows = input.grupa_cod?.trim()
      ? this.db
          .query<{ cod: string; salar_brut: number }, [string]>(`SELECT cod, salar_brut FROM salariati WHERE grupa_cod = ?`)
          .all(input.grupa_cod.trim())
      : this.db.query<{ cod: string; salar_brut: number }, []>(`SELECT cod, salar_brut FROM salariati`).all();

    const val = Decimal.from(input.value);
    const tx = this.db.transaction(() => {
      for (const r of rows) {
        const cur = Decimal.from(r.salar_brut || 0);
        const next =
          input.mode === "PERCENT"
            ? cur.mul(Decimal.from("1").add(val.div("100", 4))).round(0)
            : cur.add(val).round(0);
        this.db.query(`UPDATE salariati SET salar_brut = ? WHERE cod = ?`).run(Number(next.toFixed(0)), r.cod);
      }
      return rows.length;
    });
    return { updated: tx() };
  }

  // --- 8. Net <-> Gross Simulator (`sal_sim`) ---
  simulateNetGross(input: {
    direction: "GROSS_TO_NET" | "NET_TO_GROSS";
    amount: number;
    dependentsCount?: number;
    mealVouchers?: number;
  }): PayslipResult {
    const cfg = this.getConfig();
    const rates: PayrollRates = {
      minWage: cfg.min_wage,
      minWageTaxFree: cfg.min_wage_tax_free,
      casRate: cfg.cas_rate,
      cassRate: cfg.cass_rate,
      incomeTaxRate: cfg.income_tax_rate,
      camRate: cfg.cam_rate,
    };
    const make = (gross: number) =>
      calculatePayslip(
        {
          cod: "SIM",
          nume: "Simulare",
          prenume: "Salariu",
          cnp: "1800101221144",
          baseSalary: gross,
          workingDaysInMonth: 21,
          workedDays: 21,
          dependentsCount: input.dependentsCount ?? 0,
          mealVouchers: input.mealVouchers ?? 0,
          isBaseFunction: true,
        },
        rates
      );

    if (input.direction === "GROSS_TO_NET") {
      return make(Math.round(input.amount));
    }
    // Binary search for gross that yields target net
    let lo = Math.round(input.amount);
    let hi = Math.round(input.amount * 2.5) + 1000;
    let best = make(lo);
    while (lo <= hi) {
      const mid = Math.floor((lo + hi) / 2);
      const res = make(mid);
      best = res;
      if (res.net === Math.round(input.amount)) return res;
      if (res.net < input.amount) lo = mid + 1;
      else hi = mid - 1;
    }
    return best;
  }

  // --- 9. Salary Payments (`sal_plata`) & Bank Card Export (`sal_card`) ---
  listPayments(year: number, month: number): SalaryPaymentRow[] {
    return this.db
      .query<SalaryPaymentRow, [number, number]>(`SELECT * FROM sal_plati WHERE year = ? AND month = ? ORDER BY data DESC, id DESC`)
      .all(year, month);
  }

  recordPayment(input: {
    year: number;
    month: number;
    emp_cod: string;
    tip: "AVANS" | "LICHIDARE";
    data: string;
    suma: string;
    iban?: string;
    treasury_account?: string;
  }): SalaryPaymentRow {
    this.periodLock.assertDateOpen(input.data, "Salary payment");
    const amt = Decimal.from(input.suma).round(2);
    const treasury = input.treasury_account?.trim() || "5121";
    const debitAcct = input.tip === "AVANS" ? "425" : "421";

    const tx = this.db.transaction(() => {
      const idNota = this.journal.postSourceBatch({
        source_type: "SALARII",
        source_id: `PL-${input.year}${String(input.month).padStart(2, "0")}-${input.emp_cod}-${Date.now()}`,
        posted_date: input.data,
        lines: [
          {
            data: input.data,
            cont_d: debitAcct,
            cont_c: treasury,
            suma: amt.toFixed(2),
            explicatie: `Plata ${input.tip.toLowerCase()} salariu ${input.emp_cod} (${input.month}/${input.year})`,
            ndp: `SAL-${input.emp_cod}`,
            fel_d: "OP",
            tip: treasury.startsWith("53") ? "C" : "B",
          },
        ],
      });
      const res = this.db
        .query(
          `INSERT INTO sal_plati (year, month, emp_cod, tip, data, suma, iban, id_nota)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(input.year, input.month, input.emp_cod.trim(), input.tip, input.data, amt.toFixed(2), input.iban || "", idNota);
      return this.db.query<SalaryPaymentRow, [number]>(`SELECT * FROM sal_plati WHERE id = ?`).get(Number(res.lastInsertRowid))!;
    });
    return tx();
  }

  exportBankCardFile(year: number, month: number, bankFormat: "CSV_RO" | "BT" | "ING" = "CSV_RO"): {
    filename: string;
    content: string;
    count: number;
    total: string;
  } {
    const periodId = year * 100 + month;
    const rows = this.db
      .query<{ cod: string; nume: string; prenume: string; rest_plata: string; iban: string; cn: string }, [number]>(
        `SELECT c.cod, c.nume, c.prenume, c.rest_plata, COALESCE(s.iban, '') AS iban, COALESCE(s.cn, '') AS cn
         FROM calcule c LEFT JOIN salariati s ON s.cod = c.cod
         WHERE c.id = ? ORDER BY c.nr`
      )
      .all(periodId);
    let total = Decimal.ZERO;
    const lines = ["IBAN;Beneficiar;CNP;Suma;Moneda;Explicatie"];
    for (const r of rows) {
      const amt = Decimal.from(r.rest_plata || "0").round(2);
      if (amt.toMinorUnits(2) <= 0) continue;
      total = total.add(amt);
      lines.push(`${r.iban};${r.nume} ${r.prenume};${r.cn};${amt.toFixed(2)};RON;Salariu ${String(month).padStart(2, "0")}/${year}`);
    }
    return {
      filename: `salarii_card_${bankFormat}_${year}_${String(month).padStart(2, "0")}.csv`,
      content: lines.join("\n"),
      count: lines.length - 1,
      total: total.toFixed(2),
    };
  }

  // --- 10. Income Certificate (`sal_adeverinta`) ---
  getIncomeCertificateData(empCod: string, limitMonths = 12): IncomeCertificateData {
    const emp = this.db
      .query<{ cod: string; nume: string; prenume: string; cn: string }, [string]>(
        `SELECT cod, nume, prenume, cn FROM salariati WHERE cod = ?`
      )
      .get(empCod.trim());
    if (!emp) throw new Error(`Salariatul '${empCod}' nu a fost găsit`);
    const rows = this.db
      .query<{ id: number; brut: string; pensie: string; sanatate: string; impozit: string; net: string }, [string, number]>(
        `SELECT id, brut, pensie, sanatate, impozit, net FROM calcule WHERE cod = ? ORDER BY id DESC LIMIT ?`
      )
      .all(empCod.trim(), limitMonths);
    let totBrut = Decimal.ZERO;
    let totNet = Decimal.ZERO;
    const months = rows.map((r) => {
      const y = Math.floor(r.id / 100);
      const m = r.id % 100;
      totBrut = totBrut.add(r.brut || "0");
      totNet = totNet.add(r.net || "0");
      return {
        period: `${String(m).padStart(2, "0")}/${y}`,
        brut: Decimal.from(r.brut || "0").toFixed(2),
        cas: Decimal.from(r.pensie || "0").toFixed(2),
        cass: Decimal.from(r.sanatate || "0").toFixed(2),
        impozit: Decimal.from(r.impozit || "0").toFixed(2),
        net: Decimal.from(r.net || "0").toFixed(2),
        zile_cm: 0,
      };
    });
    return {
      emp_cod: emp.cod,
      nume: emp.nume,
      prenume: emp.prenume,
      cnp: emp.cn,
      months,
      total_brut: totBrut.toFixed(2),
      total_net: totNet.toFixed(2),
    };
  }

  // --- 11. REGES Online (`sal_rev`, `sal_rev_init`, `sal_rev_msg`) ---
  getRegesConfig(): RegesConfigRow {
    return (
      this.db.query<RegesConfigRow, []>(`SELECT * FROM reges_config WHERE id = 1`).get() ?? {
        id: 1,
        api_url: "https://reges.inspectiamuncii.ro/api/v1",
        cui_angajator: "",
        token: "",
        auto_sync: 0,
      }
    );
  }

  saveRegesConfig(cfg: Partial<RegesConfigRow>): RegesConfigRow {
    const cur = this.getRegesConfig();
    const next = { ...cur, ...cfg, id: 1 };
    this.db
      .query(
        `INSERT INTO reges_config (id, api_url, cui_angajator, token, auto_sync) VALUES (1, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET api_url=excluded.api_url, cui_angajator=excluded.cui_angajator, token=excluded.token, auto_sync=excluded.auto_sync`
      )
      .run(next.api_url, next.cui_angajator, next.token, next.auto_sync ? 1 : 0);
    return this.getRegesConfig();
  }

  listRegesMessages(): RegesMessageRow[] {
    return this.db.query<RegesMessageRow, []>(`SELECT * FROM reges_mesaje ORDER BY id DESC LIMIT 100`).all();
  }

  submitReges(employer: EmployerInfo, tip: string, empCod?: string): RegesMessageRow {
    const emps = empCod?.trim()
      ? this.db
          .query<{ cod: string; nume: string; prenume: string; cn: string; salar_brut: number; cor: string; contract_nr: string; contract_data: string }, [string]>(
            `SELECT cod, nume, prenume, cn, salar_brut, cor, contract_nr, contract_data FROM salariati WHERE cod = ?`
          )
          .all(empCod.trim())
      : this.db
          .query<{ cod: string; nume: string; prenume: string; cn: string; salar_brut: number; cor: string; contract_nr: string; contract_data: string }, []>(
            `SELECT cod, nume, prenume, cn, salar_brut, cor, contract_nr, contract_data FROM salariati`
          )
          .all();

    const { xml } = generateRevisalXml(
      employer,
      emps.map((e) => ({
        cod_sal: e.cod,
        cnp: e.cn,
        nume: e.nume,
        prenume: e.prenume,
        nr_contract: e.contract_nr || `CIM-${e.cod}`,
        data_contract: e.contract_data || new Date().toISOString().slice(0, 10),
        data_inceput: e.contract_data || new Date().toISOString().slice(0, 10),
        cor: e.cor || "251202",
        salariu_brut: e.salar_brut || 4050,
        ore_zi: 8,
      })),
      this.db
    );

    const cfg = this.getRegesConfig();
    const status = cfg.token ? "TRANSMIS_LOCAL_QUEUE" : "PREGATIT_XML";
    const resp = cfg.token
      ? `Mesaj REGES pregătit pentru ${cfg.api_url} (${emps.length} contracte)`
      : `XML REGES generat (${emps.length} contracte). Configurați tokenul REGES pentru transmitere automată.`;

    const res = this.db
      .query(`INSERT INTO reges_mesaje (tip, emp_cod, payload_xml, status, response_msg) VALUES (?, ?, ?, ?, ?)`)
      .run(tip || "TRANSMITERE", empCod?.trim() || "ALL", xml, status, resp);
    return this.db.query<RegesMessageRow, [number]>(`SELECT * FROM reges_mesaje WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  /** Live HTTP submission to REGES Online API when token + endpoint are configured. */
  async submitRegesLive(employer: EmployerInfo, tip: string, empCod?: string): Promise<RegesMessageRow> {
    const msg = this.submitReges(employer, tip, empCod);
    const cfg = this.getRegesConfig();
    if (!cfg.token || !cfg.api_url || !cfg.auto_sync) return msg;
    try {
      const resp = await fetch(`${cfg.api_url.replace(/\/+$/, "")}/transmissions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          "Content-Type": "application/xml; charset=utf-8",
        },
        body: msg.payload_xml,
      });
      const text = await resp.text();
      const nextStatus = resp.ok ? "TRANSMIS_ONLINE" : `EROARE_HTTP_${resp.status}`;
      this.db
        .query(`UPDATE reges_mesaje SET status = ?, response_msg = ? WHERE id = ?`)
        .run(nextStatus, text.slice(0, 400) || `HTTP ${resp.status}`, msg.id);
    } catch (e) {
      this.db
        .query(`UPDATE reges_mesaje SET status = 'TRANSMIS_LOCAL_QUEUE', response_msg = ? WHERE id = ?`)
        .run(`Coadă locală (offline: ${e instanceof Error ? e.message : String(e)})`, msg.id);
    }
    return this.db.query<RegesMessageRow, [number]>(`SELECT * FROM reges_mesaje WHERE id = ?`).get(msg.id)!;
  }

  // --- 12. Prepare Monthly Inputs from Timesheets, Leaves, Bonuses & Advances ---
  prepareMonthlyInputs(year: number, month: number, workingDaysInMonth = 21): PayslipInput[] {
    const periodPrefix = `${year}-${String(month).padStart(2, "0")}`;
    const emps = this.db
      .query<{ cod: string; nume: string; prenume: string; cn: string; salar_brut: number; nr_intretinuti: number }, []>(
        `SELECT cod, nume, prenume, cn, salar_brut, COALESCE(nr_intretinuti, 0) as nr_intretinuti FROM salariati ORDER BY cod`
      )
      .all();

    return emps.map((e) => {
      const ts = this.db
        .query<TimesheetRow, [number, number, string]>(
          `SELECT * FROM sal_pontaj WHERE year = ? AND month = ? AND emp_cod = ?`
        )
        .get(year, month, e.cod);

      const leaves = this.db
        .query<LeaveRow, [string, string]>(
          `SELECT * FROM sal_concedii WHERE emp_cod = ? AND data_start LIKE ?`
        )
        .all(e.cod, `${periodPrefix}%`);

      let coDays = ts?.zile_co ?? 0;
      let cmEmpDays = 0;
      let cmFnuDays = 0;
      let cmDaily = 0;
      for (const lv of leaves) {
        if (lv.tip === "CO" && !ts) coDays += lv.zile;
        if (lv.tip === "CM") {
          const empD = Math.min(5, lv.zile);
          const fnuD = Math.max(0, lv.zile - 5);
          cmEmpDays += empD;
          cmFnuDays += fnuD;
          const totalInd = Number(lv.suma_angajator || 0) + Number(lv.suma_fnuass || 0);
          if (lv.zile > 0 && totalInd > 0) {
            cmDaily = totalInd / lv.zile;
          }
        }
      }

      const bns = this.db
        .query<BonusDeductionRow, [string]>(
          `SELECT * FROM sal_sporuri_retineri WHERE emp_cod = ? AND activ = 1`
        )
        .all(e.cod);

      let bonuses = 0;
      let garnishments = 0;
      let mealVouchers = 0;
      for (const b of bns) {
        const val = Number(b.valoare || 0);
        const computed = b.mod === "PROCENT" ? Math.round((e.salar_brut * val) / 100) : Math.round(val);
        if (b.kind === "SPOR" || b.kind === "DIURNA") bonuses += computed;
        else if (b.kind === "RETINERE") garnishments += computed;
        else if (b.kind === "TICHET") mealVouchers += computed;
      }

      const advRow = this.db
        .query<{ s: number }, [number, number, string]>(
          `SELECT COALESCE(SUM(CAST(suma AS REAL)), 0) as s FROM sal_plati WHERE year = ? AND month = ? AND emp_cod = ? AND tip = 'AVANS'`
        )
        .get(year, month, e.cod);

      const defaultWorked = Math.max(0, workingDaysInMonth - coDays - cmEmpDays - cmFnuDays);
      return {
        cod: e.cod,
        nume: e.nume,
        prenume: e.prenume,
        cnp: e.cn,
        baseSalary: e.salar_brut,
        workingDaysInMonth,
        workedDays: ts ? ts.zile_lucrate : defaultWorked,
        vacationDays: coDays,
        medicalLeaveEmployerDays: cmEmpDays,
        medicalLeaveFnuassDays: cmFnuDays,
        medicalLeaveDailyBase: cmDaily,
        bonuses,
        mealVouchers,
        dependentsCount: e.nr_intretinuti,
        advancePaid: Math.round(advRow?.s ?? 0),
        garnishments,
      };
    });
  }
}
