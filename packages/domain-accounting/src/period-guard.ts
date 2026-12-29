import type { DbHandle } from "@libreconta/db";

/**
 * Fiscal Period Lock Guard (`inchideri` closed-month protection).
 * Rejects creating, validating, unvalidating, or modifying documents/postings
 * dated inside a month where VAT (`inch_tva = 1`) or Income/Expense (`inch_cv = 1`) is closed.
 */
export class PeriodLockService {
  constructor(private readonly db: DbHandle) {}

  isMonthClosed(year: number, month: number): { closed: boolean; vatClosed: boolean; cvClosed: boolean } {
    const row = this.db
      .query<{ inch_tva: number; inch_cv: number }, [number, number]>(
        `SELECT COALESCE(inch_tva, 0) as inch_tva, COALESCE(inch_cv, 0) as inch_cv
         FROM inchideri WHERE luna_i = ? AND an_i = ? LIMIT 1`
      )
      .get(month, year);
    const vatClosed = Boolean(row?.inch_tva);
    const cvClosed = Boolean(row?.inch_cv);
    return { closed: vatClosed || cvClosed, vatClosed, cvClosed };
  }

  assertDateOpen(isoDate: string, context = "Operation"): void {
    const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(isoDate.trim());
    if (!m) return;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const state = this.isMonthClosed(year, month);
    if (state.closed) {
      const reasons = [state.vatClosed ? "TVA" : "", state.cvClosed ? "Venituri/Cheltuieli" : ""]
        .filter(Boolean)
        .join(" & ");
      throw new Error(
        `${context} blocked: fiscal period ${String(month).padStart(2, "0")}/${year} is closed (${reasons}). Reopen the month first.`
      );
    }
  }
}
