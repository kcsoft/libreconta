import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { WorkspaceManager, type DbHandle } from "@libreconta/db";
import { CustomersRepo, SuppliersRepo } from "@libreconta/domain-master";
import {
  JournalRepo,
  MonthEndClosingService,
  PurchasesService,
  SalesService,
  TreasuryService,
  TrialBalanceService,
} from "@libreconta/domain-accounting";
import { ConsumptionService, StockLedgerService } from "@libreconta/domain-inventory";
import { PayrollService } from "@libreconta/domain-payroll";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-p5-hardening-"));
let ws: WorkspaceManager;
let db: DbHandle;

beforeAll(() => {
  ws = new WorkspaceManager(tmpRoot);
  ws.createCompany({ cod: "0001", nume: "HARDENING SRL", cod_fiscal: "RO14399840" });
  ws.createCompany({ cod: "0002", nume: "OTHER COMPANY SRL" });
  db = ws.openCompanyDriver("0001");
});

afterAll(() => {
  ws.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Phase 5 — Architectural Hardening Suite", () => {
  test("domain packages have zero direct `bun:sqlite` imports (decoupled via DbHandle)", () => {
    const packagesRoot = resolve(import.meta.dir, "../packages");
    const checkPkgs = ["domain-master", "domain-accounting", "domain-inventory", "domain-payroll", "domain-fiscal", "reporting", "app-server"];
    for (const pkg of checkPkgs) {
      const srcDir = join(packagesRoot, pkg, "src");
      for (const f of readdirSync(srcDir)) {
        if (!f.endsWith(".ts")) continue;
        const content = readFileSync(join(srcDir, f), "utf8");
        expect(content.includes(`"bun:sqlite"`)).toBe(false);
      }
    }
  });

  test("journal_batches provenance prevents ID collisions and makes Payroll & Closing 100% idempotent", () => {
    const suppliers = new SuppliersRepo(db);
    const customers = new CustomersRepo(db);
    const purchases = new PurchasesService(db);
    const sales = new SalesService(db);
    const journal = new JournalRepo(db);
    const payroll = new PayrollService(db);
    const closing = new MonthEndClosingService(db);
    const tb = new TrialBalanceService(db);

    const sup = suppliers.create({ denumire: "SUP COLLISION SRL", cod_fiscal: "RO14399840", is_tva: true });
    const cli = customers.create({ denumire: "CLI COLLISION SRL", cod_fiscal: "RO14399840", is_tva: true });

    // Manual note first, then Purchase #1 AND Sale #1 (both have doc ID = 1!)
    const manualNota = journal.postLine({
      data: "2026-08-01",
      cont_d: "5311",
      cont_c: "4551",
      suma: "500.00",
      explicatie: "Aport asociat",
    });

    const p1 = purchases.create({
      nr_intrare: "P-1",
      supplier_cod: sup.cod,
      data: "2026-08-02",
      lines: [{ cod: "X", denumire: "Serv", cantitate: "1", pret_unita: "100.00", tva_art: "19", cont: "628" }],
    });
    const s1 = sales.create({
      nr_iesire: "S-1",
      customer_cod: cli.cod,
      data: "2026-08-03",
      lines: [{ cod: "Y", denumire: "Vanz", cantitate: "1", pret_unita: "300.00", tva_art: "19", cont: "704" }],
    });
    expect(p1.id_intrare).toBe(1);
    expect(s1.id_iesire).toBe(1); // No 100000 offset hack!

    purchases.validate(p1.id_intrare);
    sales.validate(s1.id_iesire);

    // Unvalidating Purchase #1 MUST NOT touch the manual note or Sale #1!
    purchases.unvalidate(p1.id_intrare);
    const entriesAfterUnval = journal.listEntries({ fromDate: "2026-08-01", toDate: "2026-08-31" });
    expect(entriesAfterUnval.some((e) => e.id_nota === manualNota)).toBe(true);
    expect(entriesAfterUnval.some((e) => e.ndp === "S-1")).toBe(true);
    expect(entriesAfterUnval.some((e) => e.ndp === "P-1")).toBe(false);

    // Re-validate Purchase #1 and run Payroll TWICE -> 641 must NOT double!
    purchases.validate(p1.id_intrare);
    const empInput = [
      { cod: "00001", nume: "Test", prenume: "Emp", cnp: "1800101221144", baseSalary: 5000, workingDaysInMonth: 21, workedDays: 21 },
    ];
    payroll.runMonthlyPayroll(2026, 8, empInput);
    payroll.runMonthlyPayroll(2026, 8, empInput); // 2nd run replaces prior SALARII batch!

    const balMid = tb.generate("2026-08-01", "2026-08-31", { syntheticOnly: true });
    expect(balMid.lines.find((l) => l.cont === "641")?.rc_d).toBe("5000.00");

    // Run closeVat TWICE -> idempotent, zero leaked notes!
    const v1 = closing.closeVat(2026, 8);
    const v2 = closing.closeVat(2026, 8);
    expect(v2.vat_payable_4423).toBe(v1.vat_payable_4423);
    expect(v2.vat_payable_4423).toBe("38.00"); // 57.00 - 19.00

    // Closed-period lock blocks mutations in 08/2026!
    expect(() =>
      purchases.create({
        nr_intrare: "LOCKED",
        supplier_cod: sup.cod,
        data: "2026-08-15",
        lines: [{ cod: "X", denumire: "Blocked", cantitate: "1", pret_unita: "10.00", tva_art: "19", cont: "628" }],
      })
    ).toThrow("fiscal period 08/2026 is closed");

    closing.reopenMonth(2026, 8);
  });

  test("reversible stock_lot_allocations + back-dated NIR stock recalculation (recalculateItemStock)", () => {
    const stock = new StockLedgerService(db);
    const consumption = new ConsumptionService(db);
    const tb = new TrialBalanceService(db);

    // 1. Receive 10 units @ 10.00 RON on Sept 5
    stock.receiveGoods({ doc_id: 101, data: "2026-09-05", cod_art: "CABLU", gestiune: "DEP", cantitate: "10", pret: "10.00", nr_doc: "NIR-101" });

    // 2. Consume 6 units on Sept 10 (cost = 60.00) -> then UNVALIDATE -> stock returns to 10.000 & GL 601 cleared!
    const bc1 = consumption.createAndValidate({
      nr: "BC-901",
      data: "2026-09-10",
      gestiune: "DEP",
      lines: [{ cod_art: "CABLU", denumire: "Cablu UTP", cantitate: "6" }],
    });
    expect(bc1.voucher.valoare).toBe("60.00");
    expect(stock.getStockBalance("CABLU", "DEP").quantity).toBe("4.000");

    consumption.unvalidate(bc1.voucher.id);
    expect(stock.getStockBalance("CABLU", "DEP").quantity).toBe("10.000");
    const balAfterUnval = tb.generate("2026-09-01", "2026-09-30", { syntheticOnly: true });
    expect(balAfterUnval.lines.find((l) => l.cont === "601")).toBeUndefined();

    // 3. Consume 6 units on Sept 10 again (60.00), then insert a BACK-DATED NIR of 4 units @ 5.00 on Sept 1!
    consumption.createAndValidate({
      nr: "BC-902",
      data: "2026-09-10",
      gestiune: "DEP",
      lines: [{ cod_art: "CABLU", denumire: "Cablu UTP", cantitate: "6" }],
    });
    stock.receiveGoods({ doc_id: 100, data: "2026-09-01", cod_art: "CABLU", gestiune: "DEP", cantitate: "4", pret: "5.00", nr_doc: "NIR-BACKDATED" });

    // Replay FIFO chronologically: Sept 10 consumption now draws 4 @ 5.00 + 2 @ 10.00 = 40.00 RON (leaving 8 @ 10.00 = 80.00 RON)!
    const deltas = stock.recalculateItemStock("CABLU", "DEP", "FIFO");
    expect(deltas.length).toBe(1);
    expect(deltas[0]!.old_cost).toBe("60.00");
    expect(deltas[0]!.new_cost).toBe("40.00");
    expect(stock.getStockBalance("CABLU", "DEP").quantity).toBe("8.000");
    expect(stock.getStockBalance("CABLU", "DEP").total_value).toBe("80.00");
  });

  test("Cash-Accounting VAT (TVAI 4428 -> 4426) & Foreign-Currency realized FX gain (765)", () => {
    const suppliers = new SuppliersRepo(db);
    const customers = new CustomersRepo(db);
    const purchases = new PurchasesService(db);
    const sales = new SalesService(db);
    const treasury = new TreasuryService(db);
    const tb = new TrialBalanceService(db);

    const sup = suppliers.create({ denumire: "SUP TVAI SRL", cod_fiscal: "RO14399840", is_tva: true });
    const cli = customers.create({ denumire: "CLI EUR GMBH", tara: "DE", validateRoIds: false });

    // 1. TVAI Purchase: 1000 + 190 VAT = 1190 RON (VAT goes to 4428 initially)
    const pTvai = purchases.create({
      nr_intrare: "TVAI-1",
      supplier_cod: sup.cod,
      data: "2026-10-05",
      tvai: true,
      lines: [{ cod: "S", denumire: "Serv TVAI", cantitate: "1", pret_unita: "1000.00", tva_art: "19", cont: "628" }],
    });
    purchases.validate(pTvai.id_intrare);

    // Partial payment (50% = 595.00) transfers 95.00 RON from 4428 -> 4426
    const pay1 = treasury.paySupplierInvoice({
      id_intrare: pTvai.id_intrare,
      data: "2026-10-10",
      suma: "595.00",
      nr_doc: "OP-TVAI-1",
      kind: "bank",
    });
    expect(pay1.tvai_settled).toBe("95.00");

    // Final payment (595.00) transfers remaining 95.00 RON; 4428 is now 0.00 and 4426 is 190.00!
    const pay2 = treasury.paySupplierInvoice({
      id_intrare: pTvai.id_intrare,
      data: "2026-10-20",
      suma: "595.00",
      nr_doc: "OP-TVAI-2",
      kind: "bank",
    });
    expect(pay2.tvai_settled).toBe("95.00");

    // 2. Foreign-currency EUR Sale: 1000 EUR @ 4.9500 = 4950.00 RON (0% intra-EU VAT), collected @ 5.0000 -> +50.00 RON FX gain (765)!
    const sEur = sales.create({
      nr_iesire: "EXT-1",
      customer_cod: cli.cod,
      data: "2026-10-12",
      cod_valuta: "EUR",
      curs: "4.9500",
      lines: [{ cod: "DEV", denumire: "Software EU", cantitate: "1", pret_unita: "1000.00", tva_art: "0", cont: "704" }],
    });
    expect(sEur.total).toBe("4950.00");
    sales.validate(sEur.id_iesire);

    const colFx = treasury.collectCustomerInvoice({
      id_iesire: sEur.id_iesire,
      data: "2026-10-25",
      suma: "4950.00",
      nr_doc: "EXT-INC-1",
      kind: "bank",
      settlement_curs: "5.0000",
    });
    expect(colFx.fx_difference_ron).toBe("50.00");
    expect(colFx.remaining_unpaid).toBe("0.00");

    const balOct = tb.generate("2026-10-01", "2026-10-31", { syntheticOnly: true });
    expect(balOct.totals.balanced).toBe(true);
    const byCont = new Map(balOct.lines.map((l) => [l.cont, l]));
    expect(byCont.get("4428")?.sf_c ?? "0.00").toBe("0.00");
    expect(byCont.get("4428")?.sf_d ?? "0.00").toBe("0.00");
    expect(byCont.get("4426")?.rc_d).toBe("190.00");
    expect(byCont.get("4426")?.sf_d).toBe("209.00"); // 19.00 from reopened August + 190.00 October
    expect(byCont.get("765")?.sf_c).toBe("50.00");
    expect(byCont.get("5124")?.sf_d).toBe("5000.00");
  });

  test("@libreconta/app-server enforces RBAC, company DR_F access, and append-only audit_log over JSON-RPC", async () => {
    const app = new LibreContaApplication(ws);
    const rpc = new LibreContaRpcHandler(app);

    app.auth.ensureDefaultAdmin("adminpass");
    const junior = app.auth.createUser({
      cod: "0010",
      utilizator: "JUNIOR",
      password: "jpass",
      tip: "Utilizator",
      permissions: { dra: true, drval: true, drdeval: false }, // cannot unvalidate!
    });
    app.auth.grantCompanyAccess(junior.cod, "0001"); // access to 0001, NOT 0002

    // Login as JUNIOR over HTTP handler
    const loginRes = await rpc.handleRequest(
      new Request("http://localhost/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: "JUNIOR", password: "jpass" }),
      })
    );
    const { token } = (await loginRes.json()) as { token: string };
    expect(token.length).toBeGreaterThan(10);

    // Attempt access to unauthorized company 0002 -> 403
    const forbiddenCo = await rpc.handleRequest(
      new Request("http://localhost/rpc", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          companyCod: "0002",
          command: { type: "trialBalance.generate", payload: { fromDate: "2026-01-01", toDate: "2026-12-31" } },
        }),
      })
    );
    expect(forbiddenCo.status).toBe(403);

    // Create & validate supplier + purchase on company 0001 -> 200 OK
    const supRes = await rpc.handleRequest(
      new Request("http://localhost/rpc", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          companyCod: "0001",
          command: { type: "supplier.create", payload: { denumire: "RPC SUPPLIER SRL", cod_fiscal: "RO14399840" } },
        }),
      })
    );
    expect(supRes.status).toBe(200);
    const supCod = ((await supRes.json()) as any).data.cod;

    const pRes = await rpc.handleRequest(
      new Request("http://localhost/rpc", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({
          companyCod: "0001",
          command: {
            type: "purchase.create",
            payload: {
              nr_intrare: "RPC-1",
              supplier_cod: supCod,
              data: "2026-11-05",
              lines: [{ cod: "A", denumire: "Test", cantitate: "1", pret_unita: "100.00", tva_art: "19", cont: "628" }],
            },
          },
        }),
      })
    );
    const pId = ((await pRes.json()) as any).data.id_intrare;

    await rpc.handleRequest(
      new Request("http://localhost/rpc", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ companyCod: "0001", command: { type: "purchase.validate", payload: { id_intrare: pId } } }),
      })
    );

    // JUNIOR lacks DRDEVAL -> unvalidate returns 403!
    const unvalRes = await rpc.handleRequest(
      new Request("http://localhost/rpc", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ companyCod: "0001", command: { type: "purchase.unvalidate", payload: { id_intrare: pId } } }),
      })
    );
    expect(unvalRes.status).toBe(403);

    // Audit log recorded all 3 successful mutations with JUNIOR's identity
    const auditRes = await rpc.handleRequest(
      new Request("http://localhost/rpc", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body: JSON.stringify({ companyCod: "0001", command: { type: "audit.list", payload: { limit: 10 } } }),
      })
    );
    const logs = ((await auditRes.json()) as any).data as Array<{ actor_name: string; action: string }>;
    expect(logs.length).toBeGreaterThanOrEqual(3);
    expect(logs[0]!.actor_name).toBe("JUNIOR");
    expect(logs.map((l) => l.action)).toContain("purchase.validate");
  });

  test("freshly created empty company (without DBF import) bootstraps all tables and seeded accounts", async () => {
    const dir = mkdtempSync(join(tmpdir(), "libreconta-fresh-co-"));
    const ws = new WorkspaceManager(dir);
    try {
    const app = new LibreContaApplication(ws);
    const rpc = new LibreContaRpcHandler(app);
    app.auth.ensureDefaultAdmin("");

    const loginRes = await rpc.handleRequest(
      new Request("http://localhost/auth/login", {
        method: "POST",
        body: JSON.stringify({ username: "ADMIN", password: "" }),
      })
    );
    const { token } = (await loginRes.json()) as { token: string };

    const call = async (companyCod: string, command: unknown) => {
      const res = await rpc.handleRequest(
        new Request("http://localhost/rpc", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
          body: JSON.stringify({ companyCod, command }),
        })
      );
      const body = (await res.json()) as { ok: boolean; data?: any; error?: string };
      expect(res.status).toBe(200);
      expect(body.ok).toBe(true);
      return body.data;
    };

    // Create brand-new company 0001 from scratch
    await call("", { type: "company.create", payload: { cod: "0001", nume: "FIRMA NOUA SRL", cod_fiscal: "RO14399840" } });

    // Every screen's list/summary RPC works immediately with zero missing-table errors
    const accounts = await call("0001", { type: "account.list" });
    expect(accounts.length).toBeGreaterThanOrEqual(70);
    expect(accounts.some((a: any) => a.cont === "401")).toBe(true);

    expect(await call("0001", { type: "supplier.list" })).toEqual([]);
    expect(await call("0001", { type: "customer.list" })).toEqual([]);
    expect(await call("0001", { type: "item.list" })).toEqual([]);
    expect(await call("0001", { type: "warehouse.list" })).toEqual([]);
    expect(await call("0001", { type: "employee.list" })).toEqual([]);
    expect(await call("0001", { type: "purchase.list" })).toEqual([]);
    expect(await call("0001", { type: "sale.list" })).toEqual([]);
    expect(await call("0001", { type: "journal.list" })).toEqual([]);
    expect(await call("0001", { type: "audit.list", payload: { limit: 10 } })).toEqual([]);
    const ref = await call("0001", { type: "reference.summary" });
    expect(ref.counties.length).toBe(42);
    expect(ref.currencies.length).toBeGreaterThanOrEqual(5);

    const tb = await call("0001", { type: "trialBalance.generate", payload: { fromDate: "2026-01-01", toDate: "2026-12-31" } });
    expect(tb.totals.rc_d).toBe("0.00");
    expect(tb.totals.rc_c).toBe("0.00");

    // Create a customer, issue and validate a sale invoice on the fresh company
    const cust = await call("0001", { type: "customer.create", payload: { denumire: "CLIENT TEST SRL", cod_fiscal: "RO14399840" } });
    const sale = await call("0001", {
      type: "sale.create",
      payload: {
        nr_iesire: "FV-001",
        customer_cod: cust.cod,
        data: "2026-12-01",
        lines: [{ cod: "SERV", denumire: "Consultanta", cantitate: "1", pret_unita: "1000.00", tva_art: "19", cont: "704" }],
      },
    });
    await call("0001", { type: "sale.validate", payload: { id_iesire: sale.id_iesire } });

    const tbAfter = await call("0001", { type: "trialBalance.generate", payload: { fromDate: "2026-01-01", toDate: "2026-12-31" } });
    expect(tbAfter.totals.rc_d).toBe("1190.00");
    expect(tbAfter.totals.rc_c).toBe("1190.00");
    } finally {
      ws.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
