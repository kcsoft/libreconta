import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { WorkspaceManager } from "@libreconta/db";
import {
  AccountsRepo,
  CustomersRepo,
  EmployeesRepo,
  ItemsRepo,
  ReferenceRepo,
  SuppliersRepo,
  WarehousesRepo,
} from "@libreconta/domain-master";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-m2-test-"));
let ws: WorkspaceManager;
let db: Database;

beforeAll(() => {
  ws = new WorkspaceManager(tmpRoot);
  ws.createCompany({ cod: "0001", nume: "DEMO SRL", cod_fiscal: "RO14399840" });
  db = ws.openCompany("0001");
});

afterAll(() => {
  ws.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("@libreconta/domain-master — Milestone 2 Master Data & Nomenclatures", () => {
  test("ReferenceRepo reads seeded counties, currencies, units, and standard chart of accounts", () => {
    const ref = new ReferenceRepo(db);
    expect(ref.listStandardAccounts().length).toBeGreaterThanOrEqual(50);
    expect(ref.listCounties().length).toBeGreaterThanOrEqual(41);
    expect(ref.listCurrencies().length).toBeGreaterThanOrEqual(3);
    expect(ref.listUnits().length).toBeGreaterThanOrEqual(5);
    expect(ref.listStandardAccounts("401").some((a) => a.cont === "401")).toBe(true);
  });

  test("AccountsRepo lists active seeded accounts and creates analytic sub-accounts", () => {
    const repo = new AccountsRepo(db);
    expect(repo.list().length).toBeGreaterThanOrEqual(50);
    const a401 = repo.getByCode("401");
    expect(a401).not.toBeNull();

    const sub = repo.create({ cont: "401.99999", denumire: "Test Furnizor Analytic" });
    expect(sub.tip).toBe(a401!.tip);
    expect(repo.listAnalytics("401").some((a) => a.cont === "401.99999")).toBe(true);

    repo.setBlocked("401.99999", true);
    expect(repo.list().some((a) => a.cont === "401.99999")).toBe(false);
    expect(repo.list({ includeBlocked: true }).some((a) => a.cont === "401.99999")).toBe(true);
  });

  test("SuppliersRepo and CustomersRepo auto-number COD, validate CUI/IBAN, and create analytic accounts", () => {
    const suppliers = new SuppliersRepo(db);
    const customers = new CustomersRepo(db);
    const accounts = new AccountsRepo(db);

    const s1 = suppliers.create({
      denumire: "FURNIZOR ALPHA SRL",
      cod_fiscal: "RO14399840",
      cont_banca: "RO49AAAA1B31007593840000",
      is_tva: true,
      zs: 30,
    });
    expect(s1.cod).toBe("00001");
    expect(s1.analitic).toBe("401.00001");
    expect(accounts.getByCode("401.00001")?.denumire).toBe("FURNIZOR ALPHA SRL");

    const s2 = suppliers.create({ denumire: "FURNIZOR BETA SRL" });
    expect(s2.cod).toBe("00002");
    expect(s2.analitic).toBe("401.00002");

    expect(() =>
      suppliers.create({ denumire: "BAD CUI", cod_fiscal: "RO14399841" })
    ).toThrow("Invalid Romanian CUI/CIF");

    const c1 = customers.create({
      denumire: "CLIENT GAMMA SRL",
      cod_fiscal: "14399840",
      discount: "5.5",
    });
    expect(c1.cod).toBe("00001");
    expect(c1.analitic).toBe("4111.00001");
    expect(c1.discount).toBe("5.50");
    expect(accounts.getByCode("4111.00001")?.denumire).toBe("CLIENT GAMMA SRL");
  });

  test("ItemsRepo auto-computes VAT gross/net prices and WarehousesRepo creates warehouses", () => {
    const items = new ItemsRepo(db);
    const warehouses = new WarehousesRepo(db);

    const i1 = items.create({ denumire: "Laptop Pro", um: "BUC", tva: "19", pret_vanz: "1000.00" });
    expect(i1.cod).toBe("00001");
    expect(i1.pret_vanz).toBe("1000.0000");
    expect(i1.pret_v_tva).toBe("1190.0000");

    const i2 = items.create({ denumire: "Paine", um: "BUC", tva: "9", pret_v_tva: "10.90" });
    expect(i2.cod).toBe("00002");
    expect(i2.pret_vanz).toBe("10.0000");

    const w1 = warehouses.create({ denumire: "Depozit Central", gestionar: "Ion Popescu" });
    expect(w1.cod).toBe("0001");
    expect(w1.glob_371).toBe("371");
  });

  test("EmployeesRepo validates Romanian CNP and persists employee records", () => {
    const employees = new EmployeesRepo(db);
    const e1 = employees.create({
      nume: "Popescu",
      prenume: "Ion",
      cn: "1800101221144",
      functie: "Contabil",
      salar_brut: 8500,
    });
    expect(e1.cod).toBe("00001");
    expect(e1.salar_brut).toBe(8500);

    expect(() =>
      employees.create({ nume: "Bad", prenume: "CNP", cn: "1800101221145" })
    ).toThrow("Invalid Romanian CNP");
  });
});
