import type { DbHandle } from "@libreconta/db";
import { PurchasesService, SalesService, type StockMovementPort } from "./documents.ts";

export interface RegenerateJournalResult {
  purchases_regenerated: number;
  sales_regenerated: number;
  skipped: number;
}

/**
 * Bulk regeneration of accounting entries for validated purchases & sales in a date range.
 */
export class RegenerateJournalService {
  constructor(
    private readonly db: DbHandle,
    private readonly stockPort?: StockMovementPort
  ) {}

  regenerateRange(fromDate: string, toDate: string): RegenerateJournalResult {
    const purchases = new PurchasesService(this.db, this.stockPort);
    const sales = new SalesService(this.db, this.stockPort);
    let pCount = 0;
    let sCount = 0;
    let skipped = 0;

    const pList = purchases.list({ fromDate, toDate }).filter((d) => d.validat === "V");
    for (const p of pList) {
      try {
        purchases.unvalidate(p.id_intrare);
        purchases.validate(p.id_intrare);
        pCount++;
      } catch {
        skipped++;
      }
    }

    const sList = sales.list({ fromDate, toDate }).filter((d) => d.validat === "V");
    for (const s of sList) {
      try {
        sales.unvalidate(s.id_iesire);
        sales.validate(s.id_iesire);
        sCount++;
      } catch {
        skipped++;
      }
    }

    return {
      purchases_regenerated: pCount,
      sales_regenerated: sCount,
      skipped,
    };
  }
}
