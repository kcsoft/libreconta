import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { WorkspaceManager } from "@libreconta/db";
import { CustomersRepo, SuppliersRepo } from "@libreconta/domain-master";
import {
  JournalRepo,
  MonthEndClosingService,
  PurchasesService,
  SalesService,
  TreasuryService,
  TrialBalanceService,
} from "@libreconta/domain-accounting";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-m3-test-"));
let ws: WorkspaceManager;
let db: Database;

beforeAll(() => {
  ws = new WorkspaceManager(tmpRoot);
  ws.createCompany({ cod: "0001", nume: "ACME CONTAB SRL", cod_fiscal: "RO14399840" });
  db = ws.openCompany("0001");
});

afterAll(() => {
  ws.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("@libreconta/domain-accounting — Milestone 3 Full Monthly Accounting Cycle", () => {
  test("purchases, sales, bank settlement, trial balance, VAT + 121 month-end closing, and reopen", () => {
    const suppliers = new SuppliersRepo(db);
    const customers = new CustomersRepo(db);
    const purchases = new PurchasesService(db);
    const sales = new SalesService(db);
    const treasury = new TreasuryService(db);
    const journal = new JournalRepo(db);
    const tb = new TrialBalanceService(db);
    const closing = new MonthEndClosingService(db);

    const sup = suppliers.create({ denumire: "CLOUD HOSTING SRL", cod_fiscal: "RO14399840", is_tva: true });
    const cli = customers.create({ denumire: "CLIENT ENTERPRISE SRL", cod_fiscal: "RO14399840", is_tva: true });

    // 1. Purchase invoice: 1000.00 + 19% VAT (190.00) = 1190.00 RON
    const p1 = purchases.create({
      nr_intrare: "F-1001",
      supplier_cod: sup.cod,
      data: "2026-03-10",
      lines: [
        { cod: "SRV1", denumire: "Servicii hosting", cantitate: "1", pret_unita: "1000.00", tva_art: "19", cont: "628" },
      ],
    });
    expect(p1.baza_tva).toBe("1000.00");
    expect(p1.tva).toBe("190.00");
    expect(p1.total).toBe("1190.00");
    expect(purchases.validate(p1.id_intrare).validat).toBe("V");

    // 2. Sales invoice: 2500.00 + 19% VAT (475.00) = 2975.00 RON
    const s1 = sales.create({
      nr_iesire: "LC-001",
      customer_cod: cli.cod,
      data: "2026-03-15",
      lines: [
        { cod: "CONS1", denumire: "Consultanta IT", cantitate: "10", pret_unita: "250.00", tva_art: "19", cont: "704" },
      ],
    });
    expect(s1.baza_tva).toBe("2500.00");
    expect(s1.tva).toBe("475.00");
    expect(s1.total).toBe("2975.00");
    expect(sales.validate(s1.id_iesire).validat).toBe("V");

    // 3. Bank settlements
    const payRes = treasury.paySupplierInvoice({
      id_intrare: p1.id_intrare,
      data: "2026-03-20",
      suma: "1190.00",
      nr_doc: "OP-10",
      kind: "bank",
    });
    expect(payRes.remaining_unpaid).toBe("0.00");

    const colRes = treasury.collectCustomerInvoice({
      id_iesire: s1.id_iesire,
      data: "2026-03-22",
      suma: "2975.00",
      nr_doc: "OP-20",
      kind: "bank",
    });
    expect(colRes.remaining_unpaid).toBe("0.00");

    // 4. Account ledger (Fisa cont 5121)
    const bankLedger = journal.accountLedger("5121", "2026-03-01", "2026-03-31");
    expect(bankLedger.length).toBe(2);
    expect(bankLedger[bankLedger.length - 1]!.sold_d).toBe("1785.00");

    // 5. Trial Balance before closing
    const preBal = tb.generate("2026-03-01", "2026-03-31", { syntheticOnly: true });
    expect(preBal.totals.balanced).toBe(true);

    // 6. Month-end closing: VAT (4427 - 4426 -> 4423 = 285.00) & Income/Expense (704 - 628 -> 121 = 1500.00)
    const vatClose = closing.closeVat(2026, 3);
    expect(vatClose.vat_collected_4427).toBe("475.00");
    expect(vatClose.vat_deductible_4426).toBe("190.00");
    expect(vatClose.vat_payable_4423).toBe("285.00");
    expect(vatClose.vat_recoverable_4424).toBe("0.00");

    const cvClose = closing.closeIncomeExpense(2026, 3);
    expect(cvClose.total_revenue_class7).toBe("2500.00");
    expect(cvClose.total_expense_class6).toBe("1000.00");
    expect(cvClose.net_profit_121).toBe("1500.00");

    // 7. Post-closing Trial Balance: Assets (5121 = 1785) == Liabilities (4423 = 285) + Equity (121 = 1500)
    const postBal = tb.generate("2026-03-01", "2026-03-31", { syntheticOnly: true });
    expect(postBal.totals.balanced).toBe(true);
    const byCont = new Map(postBal.lines.map((l) => [l.cont, l]));
    expect(byCont.get("5121")?.sf_d).toBe("1785.00");
    expect(byCont.get("4423")?.sf_c).toBe("285.00");
    expect(byCont.get("121")?.sf_c).toBe("1500.00");
    expect(byCont.get("4426")?.sf_d).toBe("0.00");
    expect(byCont.get("4427")?.sf_c).toBe("0.00");
    expect(byCont.get("628")?.sf_d).toBe("0.00");
    expect(byCont.get("704")?.sf_c).toBe("0.00");

    // 8. Reopen month: settled invoice cannot be unvalidated (state-machine guard), while an unpaid invoice reverses cleanly
    closing.reopenMonth(2026, 3);
    const reopenedBal = tb.generate("2026-03-01", "2026-03-31", { syntheticOnly: true });
    expect(reopenedBal.totals.balanced).toBe(true);
    expect(reopenedBal.lines.find((l) => l.cont === "121")).toBeUndefined();

    expect(() => purchases.unvalidate(p1.id_intrare)).toThrow("settlements already exist");

    const p2 = purchases.create({
      nr_intrare: "F-1002",
      supplier_cod: sup.cod,
      data: "2026-03-20",
      lines: [{ cod: "SERV", denumire: "Servicii test", cantitate: "1", pret_unita: "200.00", tva_art: "19", cont: "628" }],
    });
    purchases.validate(p2.id_intrare);
    expect(purchases.unvalidate(p2.id_intrare).validat).toBe("");
    expect(journal.listEntries().some((e) => e.ndp === "F-1002")).toBe(false);
  });
});
