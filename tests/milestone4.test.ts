import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { WorkspaceManager } from "@libreconta/db";
import { TrialBalanceService } from "@libreconta/domain-accounting";
import {
  ConsumptionService,
  ProductionService,
  StockLedgerService,
  TransferService,
} from "@libreconta/domain-inventory";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-m4-test-"));
let ws: WorkspaceManager;
let db: Database;

beforeAll(() => {
  ws = new WorkspaceManager(tmpRoot);
  ws.createCompany({ cod: "0001", nume: "PROD & STOC SRL" });
  db = ws.openCompany("0001");
});

afterAll(() => {
  ws.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("@libreconta/domain-inventory — Milestone 4 Inventory & Production", () => {
  test("FIFO stock valuation, consumption voucher, inter-warehouse transfer, and production BOM", () => {
    const stock = new StockLedgerService(db);
    const consumption = new ConsumptionService(db);
    const transfers = new TransferService(db);
    const production = new ProductionService(db);
    const tb = new TrialBalanceService(db);

    // 1. Receive two lots of flour (FAINA) into warehouse MP (raw materials):
    //    Lot 1: 10 kg @ 4.00 RON, Lot 2: 10 kg @ 6.00 RON (CMP = 5.00 RON/kg)
    stock.receiveGoods({ doc_id: 1, data: "2026-04-01", cod_art: "FAINA", gestiune: "MP", cantitate: "10", pret: "4.00", nr_doc: "NIR-1" });
    stock.receiveGoods({ doc_id: 2, data: "2026-04-02", cod_art: "FAINA", gestiune: "MP", cantitate: "10", pret: "6.00", nr_doc: "NIR-2" });
    stock.receiveGoods({ doc_id: 3, data: "2026-04-02", cod_art: "APA", gestiune: "MP", cantitate: "50", pret: "1.00", nr_doc: "NIR-3" });

    const bal0 = stock.getStockBalance("FAINA", "MP");
    expect(bal0.quantity).toBe("20.000");
    expect(bal0.total_value).toBe("100.00");
    expect(bal0.avg_cost).toBe("5.0000");

    // 2. Consumption voucher (FIFO): consume 12 kg FAINA -> 10*4 + 2*6 = 52.00 RON
    const bc = consumption.createAndValidate({
      nr: "BC-001",
      data: "2026-04-05",
      gestiune: "MP",
      method: "FIFO",
      lines: [{ cod_art: "FAINA", denumire: "Faina alba", um: "KG", cantitate: "12" }],
    });
    expect(bc.voucher.valoare).toBe("52.00");
    expect(stock.getStockBalance("FAINA", "MP").quantity).toBe("8.000");
    expect(stock.getStockBalance("FAINA", "MP").total_value).toBe("48.00"); // 8 kg @ 6.00

    // 3. Inter-warehouse transfer: move 3 kg FAINA from MP -> SECTIE (3 * 6.00 = 18.00)
    const tr = transfers.transfer({
      nr: "TR-001",
      data: "2026-04-06",
      from_warehouse: "MP",
      to_warehouse: "SECTIE",
      lines: [{ cod_art: "FAINA", cantitate: "3" }],
    });
    expect(tr.total_value).toBe("18.00");
    expect(stock.getStockBalance("FAINA", "MP").quantity).toBe("5.000");
    expect(stock.getStockBalance("FAINA", "SECTIE").quantity).toBe("3.000");

    // 4. Define BOM recipe for PAINE (0.5 kg FAINA + 0.5 L APA) and produce 4 loaves
    //    Cost: 2 kg FAINA @ 6.00 = 12.00 + 2 L APA @ 1.00 = 2.00 => 14.00 total (3.50/loaf)
    production.defineRecipe({
      finished_cod: "PAINE",
      finished_name: "Paine taraneasca",
      um: "BUC",
      gestiune: "PF",
      ingredients: [
        { cod: "FAINA", denumire: "Faina alba", um: "KG", cantitate: "0.5", gestiune: "MP" },
        { cod: "APA", denumire: "Apa", um: "L", cantitate: "0.5", gestiune: "MP" },
      ],
    });
    const prod = production.produce({
      nr_doc: "BP-001",
      data: "2026-04-07",
      finished_cod: "PAINE",
      target_warehouse: "PF",
      quantity: "4",
    });
    expect(prod.total_production_cost).toBe("14.00");
    expect(prod.unit_production_cost).toBe("3.5000");
    expect(stock.getStockBalance("PAINE", "PF").quantity).toBe("4.000");
    expect(stock.getStockBalance("PAINE", "PF").total_value).toBe("14.00");

    // 5. Verify Trial Balance stays balanced across consumption + production postings
    const bal = tb.generate("2026-04-01", "2026-04-30", { syntheticOnly: true });
    expect(bal.totals.balanced).toBe(true);
    const byCont = new Map(bal.lines.map((l) => [l.cont, l]));
    expect(byCont.get("601")?.sf_d).toBe("66.00"); // 52.00 BC + 14.00 Production
    expect(byCont.get("345")?.sf_d).toBe("14.00");
    expect(byCont.get("711")?.sf_c).toBe("14.00");
  });

  test("Romanian retail global-value K coefficient (378)", () => {
    const res = StockLedgerService.computeRetailMarkupK({
      si378: "200.00",
      rc378: "300.00",
      si371: "1190.00",
      si4428: "190.00",
      rd371: "1785.00",
      rc4428: "285.00",
      sales707: "1000.00",
    });
    // K = 500 / (1000 + 1500) = 0.200000 -> markup = 200.00, COGS 607 = 800.00
    expect(res.k).toBe("0.200000");
    expect(res.markup378).toBe("200.00");
    expect(res.cogs607).toBe("800.00");
  });
});
