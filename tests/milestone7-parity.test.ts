import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { WorkspaceManager } from "@libreconta/db";
import { CustomersRepo, EmployeesRepo, ItemsRepo, SuppliersRepo, WarehousesRepo } from "@libreconta/domain-master";
import {
  JournalRepo,
  MonthEndClosingService,
  PurchasesService,
  SalesService,
  TreasuryService,
  TrialBalanceService,
} from "@libreconta/domain-accounting";
import { ConsumptionService, StockLedgerService } from "@libreconta/domain-inventory";
import { PayrollService, generateD112Xml } from "@libreconta/domain-payroll";
import { SaftService, VatJournalService, buildEFacturaUblXml, type FiscalCompanyInfo } from "@libreconta/domain-fiscal";
import {
  exportCsv,
  exportSpreadsheetXml,
  renderAccountLedgerHtml,
  renderPayrollSheetHtml,
  renderTrialBalanceHtml,
  renderVatJournalHtml,
} from "@libreconta/reporting";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-m7-parity-"));
let ws: WorkspaceManager;
let db: Database;

const company: FiscalCompanyInfo = {
  cui: "RO14399840",
  name: "PARITY TEST SRL",
  address: "Bd. Unirii 10",
  city: "Bucuresti",
  county: "B",
};

beforeAll(() => {
  ws = new WorkspaceManager(tmpRoot);
  ws.createCompany({ cod: "0001", nume: company.name, cod_fiscal: company.cui });
  db = ws.openCompany("0001");
});

afterAll(() => {
  ws.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Milestone 7 — End-to-End Cross-Module Parity & Reporting Suite", () => {
  test("full Romanian company month: master -> invoices -> stock -> treasury -> payroll -> VAT/D300/D112/e-Factura/SAF-T -> closing -> HTML/Excel reports", () => {
    const suppliers = new SuppliersRepo(db);
    const customers = new CustomersRepo(db);
    const items = new ItemsRepo(db);
    const warehouses = new WarehousesRepo(db);
    const employees = new EmployeesRepo(db);
    const purchases = new PurchasesService(db);
    const sales = new SalesService(db);
    const treasury = new TreasuryService(db);
    const stock = new StockLedgerService(db);
    const consumption = new ConsumptionService(db);
    const payroll = new PayrollService(db);
    const journal = new JournalRepo(db);
    const tb = new TrialBalanceService(db);
    const closing = new MonthEndClosingService(db);
    const vat = new VatJournalService(db);
    const saft = new SaftService(db);

    // 1. Master Data
    const sup = suppliers.create({ denumire: "FURNIZOR MATERII SRL", cod_fiscal: "RO14399840", is_tva: true });
    const cli = customers.create({ denumire: "CLIENT FINAL SRL", cod_fiscal: "RO14399840", is_tva: true });
    const wh = warehouses.create({ denumire: "Depozit Principal" });
    const mat = items.create({ denumire: "Materie prima A", um: "KG", tva: "19", pret_vanz: "50.00" });
    const emp = employees.create({ nume: "Popescu", prenume: "Ion", cn: "1800101221144", salar_brut: 10000 });

    // 2. Purchase 100 kg @ 50 RON = 5,000 + 950 VAT = 5,950 RON + receive into stock + consume 40 kg (2,000 RON)
    const p1 = purchases.create({
      nr_intrare: "FF-501",
      supplier_cod: sup.cod,
      data: "2026-07-03",
      lines: [{ cod: mat.cod, denumire: mat.denumire, gestiune: wh.cod, cantitate: "100", pret_unita: "50.00", tva_art: "19", cont: "301" }],
    });
    purchases.validate(p1.id_intrare);
    stock.receiveGoods({ doc_id: p1.id_intrare, data: "2026-07-03", cod_art: mat.cod, gestiune: wh.cod, cantitate: "100", pret: "50.00", nr_doc: "NIR-501" });
    consumption.createAndValidate({
      nr: "BC-701",
      data: "2026-07-10",
      gestiune: wh.cod,
      lines: [{ cod_art: mat.cod, denumire: mat.denumire, cantitate: "40", cont_che: "601", cont_stoc: "301" }],
    });

    // 3. Sales invoice: 20,000 + 3,800 VAT = 23,800 RON
    const s1 = sales.create({
      nr_iesire: "LC-701",
      customer_cod: cli.cod,
      data: "2026-07-15",
      lines: [{ cod: "SRV", denumire: "Servicii integrate", cantitate: "1", pret_unita: "20000.00", tva_art: "19", cont: "704" }],
    });
    sales.validate(s1.id_iesire);

    // 4. Bank settlements
    treasury.collectCustomerInvoice({ id_iesire: s1.id_iesire, data: "2026-07-20", suma: "23800.00", nr_doc: "OP-1", kind: "bank" });
    treasury.paySupplierInvoice({ id_intrare: p1.id_intrare, data: "2026-07-21", suma: "5950.00", nr_doc: "OP-2", kind: "bank" });

    // 5. Payroll: 10,000 gross (CAS 2500, CASS 1000, Tax 650, Net 5850, CAM 225)
    const payRun = payroll.runMonthlyPayroll(2026, 7, [
      { cod: emp.cod, nume: emp.nume, prenume: emp.prenume, cnp: emp.cn, baseSalary: 10000, workingDaysInMonth: 23, workedDays: 23 },
    ]);

    // 6. Cross-check VAT journals vs D300 vs Month-End VAT Closing
    const jc = vat.generatePurchaseJournal("2026-07-01", "2026-07-31");
    const jv = vat.generateSalesJournal("2026-07-01", "2026-07-31");
    const d300 = vat.generateD300Xml(company, 2026, 7);
    const vatClose = closing.closeVat(2026, 7);

    expect(jc.totals.tva_total).toBe("950.00");
    expect(jv.totals.tva_total).toBe("3800.00");
    expect(vatClose.vat_deductible_4426).toBe(jc.totals.tva_total);
    expect(vatClose.vat_collected_4427).toBe(jv.totals.tva_total);
    expect(vatClose.vat_payable_4423).toBe("2850.00");
    expect(d300).toContain(`R40="2850"`);

    // 7. Close Income & Expenses: Revenue 20,000 - Expenses (2,000 + 10,000 + 225) = 7,775.00 net profit
    const cvClose = closing.closeIncomeExpense(2026, 7);
    expect(cvClose.total_revenue_class7).toBe("20000.00");
    expect(cvClose.total_expense_class6).toBe("12225.00");
    expect(cvClose.net_profit_121).toBe("7775.00");

    // 8. Final Trial Balance Parity Check
    const postBal = tb.generate("2026-07-01", "2026-07-31", { syntheticOnly: true });
    expect(postBal.totals.balanced).toBe(true);
    const byCont = new Map(postBal.lines.map((l) => [l.cont, l]));
    expect(byCont.get("301")?.sf_d).toBe("3000.00");  // remaining 60 kg @ 50 RON
    expect(byCont.get("5121")?.sf_d).toBe("17850.00"); // 23800 - 5950
    expect(byCont.get("4423")?.sf_c).toBe("2850.00");
    expect(byCont.get("121")?.sf_c).toBe("7775.00");
    expect(byCont.get("421")?.sf_c).toBe("5850.00");

    // 9. Fiscal XMLs (e-Factura, D112, SAF-T D406)
    expect(buildEFacturaUblXml(db, company, s1.id_iesire)).toContain(`<cbc:ID>LC-701</cbc:ID>`);
    expect(generateD112Xml({ cif: company.cui, den: company.name, caen: "6201", adresa: company.address }, payRun)).toContain(`dePlata="2500"`);
    expect(saft.validateConsistency(company, "2026-07-01", "2026-07-31").length).toBe(0);
    expect(saft.generateSaftXml(company, "2026-07-01", "2026-07-31")).toContain(`<AuditFile`);

    // 10. Printable HTML Reports & Spreadsheet Exports
    const tbHtml = renderTrialBalanceHtml(company, postBal);
    expect(tbHtml).toContain("Balanta de Verificare");
    expect(tbHtml).toContain("ECHILIBRAT");

    const jvHtml = renderVatJournalHtml(company, jv);
    expect(jvHtml).toContain("Jurnal de Vanzari");
    expect(jvHtml).toContain("3800.00");

    const payHtml = renderPayrollSheetHtml(company, payRun);
    expect(payHtml).toContain("Stat de Salarii");
    expect(payHtml).toContain("Popescu Ion");

    const ledgerHtml = renderAccountLedgerHtml(company, "5121", "2026-07-01", "2026-07-31", journal.accountLedger("5121", "2026-07-01", "2026-07-31"));
    expect(ledgerHtml).toContain("Fisa de Cont — 5121");

    const csv = exportCsv(["Cont", "SF D", "SF C"], postBal.lines.map((l) => [l.cont, l.sf_d, l.sf_c]));
    expect(csv.startsWith("\uFEFF")).toBe(true);
    expect(csv).toContain("121,0.00,7775.00");

    const xls = exportSpreadsheetXml([
      { name: "Balanta", headers: ["Cont", "SF D", "SF C"], rows: postBal.lines.map((l) => [l.cont, l.sf_d, l.sf_c]) },
    ]);
    expect(xls).toContain(`<Worksheet ss:Name="Balanta">`);
  });
});
