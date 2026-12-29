import { Decimal } from "@libreconta/shared";

export interface PayrollRates {
  minWage: number;              // e.g. 4050 RON (2025/2026)
  minWageTaxFree: number;       // e.g. 300 RON tax-free threshold for minimum wage earners
  casRate: string;              // "0.25" (25%)
  cassRate: string;             // "0.10" (10%)
  incomeTaxRate: string;        // "0.10" (10%)
  camRate: string;              // "0.0225" (2.25%)
}

export const DEFAULT_RO_RATES_2026: PayrollRates = {
  minWage: 4050,
  minWageTaxFree: 300,
  casRate: "0.25",
  cassRate: "0.10",
  incomeTaxRate: "0.10",
  camRate: "0.0225",
};

export interface PayslipInput {
  cod: string;
  nume: string;
  prenume: string;
  cnp: string;
  baseSalary: number;           // Contractual gross monthly salary
  workingDaysInMonth: number;   // e.g. 21
  workedDays: number;           // Days worked
  vacationDays?: number;        // CO days
  vacationDailyAvg?: number;    // Daily average for CO (defaults to baseSalary / workingDaysInMonth)
  medicalLeaveEmployerDays?: number; // First 5 calendar/working days paid by employer (FS)
  medicalLeaveFnuassDays?: number;   // Paid from FNUASS (ASS)
  medicalLeaveDailyBase?: number;    // Daily medical leave base (e.g. 75% of 6-month avg)
  bonuses?: number;             // SPOR_PERM + ALTEVEN
  mealVouchers?: number;        // TICHETE (subject to CASS 10% + Income Tax 10%, exempt from CAS 25%)
  dependentsCount?: number;     // Number of dependents from `intretinuti`
  isBaseFunction?: boolean;     // FUNCT_BAZA = 1 (eligible for personal deduction)
  isTaxExempt?: boolean;        // IS_NO_IMP (e.g. handicap / special exemption)
  advancePaid?: number;         // AVANS
  garnishments?: number;        // RETINERI
}

export interface PayslipResult {
  cod: string;
  nume: string;
  prenume: string;
  cnp: string;
  sal_real: number;
  c_odihna: number;
  fs_cm: number;
  ass_cm: number;
  bonuses: number;
  tichete: number;
  brut: number;                 // Total gross salary income (excluding meal vouchers)
  tax_free_deduction: number;   // 300 RON facility if applicable
  cas_base: number;
  cas: number;                  // PENSIE (25%, integer RON)
  cass_base: number;
  cass: number;                 // SANATATE (10%, integer RON)
  ven_net: number;              // brut - cas - cass
  ded_pers: number;             // Personal deduction (integer RON)
  baza_impozit: number;
  impozit: number;              // Income tax (10%, integer RON)
  net: number;                  // Net cash salary (excluding meal vouchers)
  avans: number;
  retineri: number;
  rest_plata: number;           // Net payable to employee
  cam: number;                  // Employer CAM (2.25%, integer RON)
}

function roundRon(d: Decimal): number {
  return Number(d.round(0).toFixed(0));
}

/**
 * Romanian personal deduction (OG 16/2022 progressive formula):
 * Applies only to base function (`isBaseFunction = true`) when `brut <= minWage + 2000`.
 * Base percentage at `brut <= minWage`: 20% (0 dep), 25% (1), 30% (2), 35% (3), 45% (4+ dep),
 * decreasing by 0.5% per 50 RON bracket above `minWage` down to 0% at `minWage + 2000`.
 */
export function computePersonalDeduction(
  brut: number,
  dependents: number,
  minWage: number,
  isBaseFunction: boolean
): number {
  if (!isBaseFunction || brut <= 0 || brut > minWage + 2000) return 0;
  const basePctTable = [20, 25, 30, 35, 45];
  const basePct = basePctTable[Math.min(4, Math.max(0, dependents))]!;
  const excess = Math.max(0, brut - minWage);
  const steps = Math.ceil(excess / 50);
  const pct = Math.max(0, basePct - steps * 0.5);
  return roundRon(Decimal.from(minWage).mul(pct).div("100", 4));
}

/**
 * Compute a complete Romanian monthly payslip.
 */
export function calculatePayslip(input: PayslipInput, rates: PayrollRates = DEFAULT_RO_RATES_2026): PayslipResult {
  const workDays = Math.max(1, input.workingDaysInMonth);
  const salReal = roundRon(Decimal.from(input.baseSalary).mul(input.workedDays).div(workDays, 4));

  const coDays = input.vacationDays ?? 0;
  const coDaily = input.vacationDailyAvg ?? input.baseSalary / workDays;
  const cOdihna = coDays > 0 ? roundRon(Decimal.from(coDaily).mul(coDays)) : 0;

  const cmEmpDays = input.medicalLeaveEmployerDays ?? 0;
  const cmFnuDays = input.medicalLeaveFnuassDays ?? 0;
  const cmDaily = input.medicalLeaveDailyBase ?? 0;
  const fsCm = cmEmpDays > 0 ? roundRon(Decimal.from(cmDaily).mul(cmEmpDays)) : 0;
  const assCm = cmFnuDays > 0 ? roundRon(Decimal.from(cmDaily).mul(cmFnuDays)) : 0;

  const bonuses = Math.round(input.bonuses ?? 0);
  const tichete = Math.round(input.mealVouchers ?? 0);
  const brut = salReal + cOdihna + fsCm + assCm + bonuses;

  const isBase = input.isBaseFunction !== false;
  // 300 RON minimum-wage tax-free facility (applies when base salary == minWage and gross <= minWage + 300)
  const taxFree =
    isBase && input.baseSalary === rates.minWage && brut <= rates.minWage + rates.minWageTaxFree
      ? Math.min(rates.minWageTaxFree, brut)
      : 0;

  // CAS (25%): applies to salary gross minus medical leave FNUASS/employer (for standard CM) minus taxFree
  const casBase = Math.max(0, salReal + cOdihna + bonuses - taxFree);
  const cas = roundRon(Decimal.from(casBase).mul(rates.casRate));

  // CASS (10%): applies to salary gross + meal vouchers (since 2024) minus taxFree
  const cassBase = Math.max(0, salReal + cOdihna + bonuses + fsCm + assCm + tichete - taxFree);
  const cass = roundRon(Decimal.from(cassBase).mul(rates.cassRate));

  const venNet = brut - cas - cass;
  const dedPers = computePersonalDeduction(brut, input.dependentsCount ?? 0, rates.minWage, isBase);

  // Income tax (10%): applies to (brut + tichete - taxFree - cas - cass - dedPers)
  const bazaImpozit = Math.max(0, brut + tichete - taxFree - cas - cass - dedPers);
  const impozit = input.isTaxExempt ? 0 : roundRon(Decimal.from(bazaImpozit).mul(rates.incomeTaxRate));

  const net = brut - cas - cass - impozit;
  const avans = Math.round(input.advancePaid ?? 0);
  const retineri = Math.round(input.garnishments ?? 0);
  const restPlata = net - avans - retineri;

  // Employer CAM (2.25%)
  const camBase = Math.max(0, salReal + cOdihna + bonuses - taxFree);
  const cam = roundRon(Decimal.from(camBase).mul(rates.camRate));

  return {
    cod: input.cod,
    nume: input.nume,
    prenume: input.prenume,
    cnp: input.cnp,
    sal_real: salReal,
    c_odihna: cOdihna,
    fs_cm: fsCm,
    ass_cm: assCm,
    bonuses,
    tichete,
    brut,
    tax_free_deduction: taxFree,
    cas_base: casBase,
    cas,
    cass_base: cassBase,
    cass,
    ven_net: venNet,
    ded_pers: dedPers,
    baza_impozit: bazaImpozit,
    impozit,
    net,
    avans,
    retineri,
    rest_plata: restPlata,
    cam,
  };
}
