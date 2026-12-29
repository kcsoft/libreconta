import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";
import { JournalRepo, TrialBalanceService } from "@libreconta/domain-accounting";
import { StockLedgerService } from "@libreconta/domain-inventory";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-arch-v2-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Architecture v2 — Cross-Domain Workflow, Pooling, Security & Greenfield Parity", () => {
  test("1. WorkspaceManager pools multiple companies concurrently & persists company fiscal profile", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "pool"));
    try {
      ws.createCompany({ cod: "0001", nume: "ALPHA SRL", cod_fiscal: "RO14399840", judet: "CJ", localitate: "Cluj-Napoca", caen: "4711" });
      ws.createCompany({ cod: "0002", nume: "BETA SRL", cod_fiscal: "RO14399840", judet: "TM", localitate: "Timisoara", caen: "6202" });

      const d1 = ws.openCompanyDriver("0001");
      const d2 = ws.openCompanyDriver("0002");
      expect(ws.getOpenCompanyCodes().sort()).toEqual(["0001", "0002"]);

      // Both handles remain live simultaneously!
      expect(d1.query<{ c: number }>(`SELECT COUNT(*) as c FROM conturi`).get()!.c).toBeGreaterThan(50);
      expect(d2.query<{ c: number }>(`SELECT COUNT(*) as c FROM conturi`).get()!.c).toBeGreaterThan(50);

      const updated = ws.updateCompanyProfile("0001", { adresa: "Str. Memorandumului 10", caen: "4791" });
      expect(updated.adresa).toBe("Str. Memorandumului 10");
      expect(updated.caen).toBe("4791");
    } finally {
      ws.close();
    }
  });

  test("2. Cross-domain Accounting <-> Inventory workflow, greenfield payroll, ledger opening balances & fiscal metadata", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "greenfield"));
    try {
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("secret123");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "secret123" }),
        })
      );
      const { token } = (await loginRes.json()) as { token: string };

      const call = async (companyCod: string, command: unknown, expectedStatus = 200) => {
        const res = await rpc.handleRequest(
          new Request("http://127.0.0.1/rpc", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ companyCod, command }),
          })
        );
        const body = (await res.json()) as { ok: boolean; data?: any; error?: string };
        expect(res.status).toBe(expectedStatus);
        return body;
      };

      // Create brand-new company with full fiscal profile (no DBF import)
      await call("", {
        type: "company.create",
        payload: {
          cod: "0001",
          nume: "CLUJ TECH SRL",
          cod_fiscal: "RO14399840",
          adresa: "Bd. Eroilor 12",
          localitate: "Cluj-Napoca",
          judet: "CJ",
          caen: "6202",
        },
      });

      // Statutory rates readable from ref.* (Law 141/2025: 21%, 11%, 0% effective 2025-08-01)
      const rates = (await call("0001", { type: "statutory.rates", payload: { asOfDate: "2026-06-15" } })).data;
      expect(rates.vatRates.length).toBe(3);
      expect(rates.payrollRates.min_wage).toBe(4050);

      // Greenfield Payroll works without missing `calcule` columns and uses real CAEN "6202"
      const payrollRes = (
        await call("0001", {
          type: "payroll.run",
          payload: {
            year: 2026,
            month: 5,
            inputs: [
              {
                cod: "00001",
                nume: "Popescu",
                prenume: "Ion",
                cnp: "1800101221144",
                baseSalary: 6000,
                workingDaysInMonth: 21,
                workedDays: 21,
              },
            ],
          },
        })
      ).data;
      expect(payrollRes.run.totals.brut).toBe(6000);
      expect(payrollRes.d112Xml).toContain(`caen="6202"`);

      // Cross-domain Purchase (371 + warehouse DEP) -> auto-creates FIFO stock lot!
      const sup = (await call("0001", { type: "supplier.create", payload: { denumire: "FURNIZOR MARFA SRL", cod_fiscal: "RO14399840" } })).data;
      const cli = (await call("0001", { type: "customer.create", payload: { denumire: "CLIENT MARFA SRL", cod_fiscal: "RO14399840" } })).data;
      await call("0001", { type: "warehouse.create", payload: { cod: "DEP", denumire: "Depozit Central" } });

      const p = (
        await call("0001", {
          type: "purchase.create",
          payload: {
            nr_intrare: "NIR-10",
            supplier_cod: sup.cod,
            data: "2026-06-02",
            lines: [
              { cod: "LAPTOP", denumire: "Laptop Pro", gestiune: "DEP", um: "KG", cantitate: "5", pret_unita: "1000.00", tva_art: "19", cont: "371" },
            ],
          },
        })
      ).data;
      await call("0001", { type: "purchase.validate", payload: { id_intrare: p.id_intrare } });

      const balAfterBuy = (await call("0001", { type: "stock.balance", payload: { cod_art: "LAPTOP", gestiune: "DEP" } })).data;
      expect(balAfterBuy.quantity).toBe("5.000");
      expect(balAfterBuy.total_value).toBe("5000.00");

      // Cross-domain Sale (707 + warehouse DEP) -> auto-discharges 2 units FIFO & posts 607 = 371 COGS (2000.00)!
      const s = (
        await call("0001", {
          type: "sale.create",
          payload: {
            nr_iesire: "FV-10",
            customer_cod: cli.cod,
            data: "2026-06-10",
            lines: [
              { cod: "LAPTOP", denumire: "Laptop Pro", gestiune: "DEP", um: "KG", cantitate: "2", pret_unita: "1500.00", tva_art: "19", cont: "707" },
            ],
          },
        })
      ).data;
      await call("0001", { type: "sale.validate", payload: { id_iesire: s.id_iesire } });

      const balAfterSale = (await call("0001", { type: "stock.balance", payload: { cod_art: "LAPTOP", gestiune: "DEP" } })).data;
      expect(balAfterSale.quantity).toBe("3.000");

      // Cannot unvalidate purchase while its stock lot has been consumed by the sale!
      const badUnval = await call("0001", { type: "purchase.unvalidate", payload: { id_intrare: p.id_intrare } }, 400);
      expect(badUnval.ok).toBe(false);
      expect(badUnval.error).toContain("already partially consumed");

      // e-Factura XML uses real seller city/county ("Cluj-Napoca" / "RO-CJ") and UNECE unit code "KGM" (from KG)
      const efact = (await call("0001", { type: "fiscal.efactura", payload: { id_iesire: s.id_iesire } })).data;
      expect(efact.xml).toContain("<cbc:CityName>Cluj-Napoca</cbc:CityName>");
      expect(efact.xml).toContain("<cbc:CountrySubentity>RO-CJ</cbc:CountrySubentity>");
      expect(efact.xml).toContain(`unitCode="KGM"`);

      // Trial Balance & Account Ledger reconcile across May (payroll) + June (invoices)
      const drv = ws.openCompanyDriver("0001");
      const tbJun = new TrialBalanceService(drv).generate("2026-06-01", "2026-06-30", { syntheticOnly: true });
      expect(tbJun.totals.balanced).toBe(true);
      expect(tbJun.lines.find((l) => l.cont === "607")?.sf_d).toBe("2000.00");
      expect(tbJun.lines.find((l) => l.cont === "371")?.sf_d).toBe("3000.00");

      // Verify accountLedger carries forward May 421 balance into June!
      const journal = new JournalRepo(drv);
      journal.postLine({ data: "2026-06-15", cont_d: "421", cont_c: "5121", suma: "1000.00", explicatie: "Plata salarii" });
      const ledger421 = journal.accountLedger("421", "2026-06-01", "2026-06-30");
      const tb421 = new TrialBalanceService(drv).generate("2026-06-01", "2026-06-30", { syntheticOnly: true }).lines.find((l) => l.cont === "421")!;
      expect(ledger421[ledger421.length - 1]!.sold_c).toBe(tb421.sf_c);

      // Unvalidating sale restores stock back to 5.000 and clears 607 COGS!
      await call("0001", { type: "sale.unvalidate", payload: { id_iesire: s.id_iesire } });
      const balRestored = (await call("0001", { type: "stock.balance", payload: { cod_art: "LAPTOP", gestiune: "DEP" } })).data;
      expect(balRestored.quantity).toBe("5.000");

      // Back-dated NIR recalculates consumption cost AND synchronizes GL `registru`!
      const stock = new StockLedgerService(drv);
      await call("0001", {
        type: "stock.consume",
        payload: {
          nr: "BC-1",
          data: "2026-06-12",
          gestiune: "DEP",
          lines: [{ cod_art: "LAPTOP", denumire: "Laptop Pro", cantitate: "2", cont_che: "607", cont_stoc: "371" }],
        },
      });
      stock.receiveGoods({ doc_id: 999, data: "2026-06-01", cod_art: "LAPTOP", gestiune: "DEP", cantitate: "2", pret: "500.00", nr_doc: "NIR-EARLY" });
      const recalc = (await call("0001", { type: "stock.recalculate", payload: { cod_art: "LAPTOP", gestiune: "DEP", method: "FIFO" } })).data;
      expect(recalc.deltas.length).toBe(1);
      expect(recalc.deltas[0].old_cost).toBe("2000.00");
      expect(recalc.deltas[0].new_cost).toBe("1000.00");
      const tbRecalc = new TrialBalanceService(drv).generate("2026-06-01", "2026-06-30", { syntheticOnly: true });
      expect(tbRecalc.lines.find((l) => l.cont === "607")?.sf_d).toBe("1000.00");
    } finally {
      ws.close();
    }
  });

  test("3. Security hardening: CORS allowlist, IPC secret, persistent sessions, logout & envelope validation", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "security"));
    try {
      const app = new LibreContaApplication(ws);
      app.auth.ensureDefaultAdmin("strongpass");
      const rpc1 = new LibreContaRpcHandler(app, { ipcSecret: "top-secret-ipc" });

      // Untrusted browser origin -> 403 Forbidden (blocks localhost CSRF/exfiltration)
      const evilRes = await rpc1.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          headers: { Origin: "https://evil.example.com" },
          body: JSON.stringify({ username: "ADMIN", password: "strongpass" }),
        })
      );
      expect(evilRes.status).toBe(403);
      expect(evilRes.headers.get("Access-Control-Allow-Origin")).toBeNull();

      // Missing IPC secret -> 401
      const noSecret = await rpc1.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          headers: { Origin: "http://127.0.0.1:5173" },
          body: JSON.stringify({ username: "ADMIN", password: "strongpass" }),
        })
      );
      expect(noSecret.status).toBe(401);

      // Valid origin + valid IPC secret -> 200 + echoed Origin (not *)
      const okLogin = await rpc1.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          headers: { Origin: "http://127.0.0.1:5173", "X-LibreConta-Secret": "top-secret-ipc" },
          body: JSON.stringify({ username: "ADMIN", password: "strongpass" }),
        })
      );
      expect(okLogin.status).toBe(200);
      expect(okLogin.headers.get("Access-Control-Allow-Origin")).toBe("http://127.0.0.1:5173");
      const { token } = (await okLogin.json()) as { token: string };

      // Persistent session survives a brand-new LibreContaRpcHandler instance (server restart)!
      const rpc2 = new LibreContaRpcHandler(app, { ipcSecret: "top-secret-ipc" });
      const listRes = await rpc2.handleRequest(
        new Request("http://127.0.0.1/rpc", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "X-LibreConta-Secret": "top-secret-ipc" },
          body: JSON.stringify({ companyCod: "", command: { type: "company.list" } }),
        })
      );
      expect(listRes.status).toBe(200);

      // Malformed RPC command rejected by runtime envelope validator with 400
      const badCmd = await rpc2.handleRequest(
        new Request("http://127.0.0.1/rpc", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "X-LibreConta-Secret": "top-secret-ipc" },
          body: JSON.stringify({ companyCod: "0001", command: { type: "drop.everything" } }),
        })
      );
      expect(badCmd.status).toBe(400);

      // Logout revokes token immediately
      await rpc2.handleRequest(
        new Request("http://127.0.0.1/auth/logout", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "X-LibreConta-Secret": "top-secret-ipc" },
        })
      );
      const afterLogout = await rpc2.handleRequest(
        new Request("http://127.0.0.1/rpc", {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "X-LibreConta-Secret": "top-secret-ipc" },
          body: JSON.stringify({ companyCod: "", command: { type: "company.list" } }),
        })
      );
      expect(afterLogout.status).toBe(401);
    } finally {
      ws.close();
    }
  });

  test("4. Full Edit (DRE) & Delete (DRS) lifecycle with referential integrity & draft-only invoice guards", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "crud"));
    try {
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("");
      const { token } = (await (
        await rpc.handleRequest(
          new Request("http://127.0.0.1/auth/login", {
            method: "POST",
            body: JSON.stringify({ username: "ADMIN", password: "" }),
          })
        )
      ).json()) as { token: string };

      const call = async (companyCod: string, command: unknown, expectedStatus = 200) => {
        const res = await rpc.handleRequest(
          new Request("http://127.0.0.1/rpc", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ companyCod, command }),
          })
        );
        const body = (await res.json()) as { ok: boolean; data?: any; error?: string };
        expect(res.status).toBe(expectedStatus);
        return body;
      };

      await call("", { type: "company.create", payload: { cod: "0001", nume: "CRUD SRL", cod_fiscal: "RO14399840" } });

      // Account update + delete
      await call("0001", { type: "account.create", payload: { cont: "628.99", denumire: "Servicii temp", tip: "A" } });
      const updAcc = (await call("0001", { type: "account.update", payload: { cont: "628.99", denumire: "Servicii editate" } })).data;
      expect(updAcc.denumire).toBe("Servicii editate");
      await call("0001", { type: "account.delete", payload: { cont: "628.99" } });

      // Supplier update + delete guard when referenced by invoice
      const sup = (await call("0001", { type: "supplier.create", payload: { denumire: "SUP INITIAL", cod_fiscal: "RO14399840" } })).data;
      const updSup = (await call("0001", { type: "supplier.update", payload: { cod: sup.cod, denumire: "SUP EDITAT" } })).data;
      expect(updSup.denumire).toBe("SUP EDITAT");

      // Item, Warehouse, Employee update + delete
      const item = (await call("0001", { type: "item.create", payload: { denumire: "Art 1", pret_vanz: "100.00" } })).data;
      expect((await call("0001", { type: "item.update", payload: { cod: item.cod, denumire: "Art 1 Mod", pret_vanz: "120.00" } })).data.pret_vanz).toBe("120.0000");
      await call("0001", { type: "item.delete", payload: { cod: item.cod } });

      const wh = (await call("0001", { type: "warehouse.create", payload: { denumire: "Gest 1" } })).data;
      expect((await call("0001", { type: "warehouse.update", payload: { cod: wh.cod, denumire: "Gest 1 Mod" } })).data.denumire).toBe("Gest 1 Mod");
      await call("0001", { type: "warehouse.delete", payload: { cod: wh.cod } });

      const emp = (await call("0001", { type: "employee.create", payload: { nume: "Ion", prenume: "Dan", cn: "1800101221144", salar_brut: "5000" } })).data;
      expect(Number((await call("0001", { type: "employee.update", payload: { cod: emp.cod, salar_brut: "5500" } })).data.salar_brut)).toBe(5500);
      await call("0001", { type: "employee.delete", payload: { cod: emp.cod } });

      // Purchase draft update + validated delete/update guard + unvalidate + delete
      const p = (
        await call("0001", {
          type: "purchase.create",
          payload: {
            nr_intrare: "F-1",
            supplier_cod: sup.cod,
            data: "2026-07-10",
            lines: [{ cod: "S", denumire: "Serv", cantitate: "1", pret_unita: "100.00", tva_art: "19", cont: "628" }],
          },
        })
      ).data;
      const pUpd = (
        await call("0001", {
          type: "purchase.update",
          payload: {
            id_intrare: p.id_intrare,
            nr_intrare: "F-1-EDIT",
            supplier_cod: sup.cod,
            data: "2026-07-10",
            lines: [{ cod: "S", denumire: "Serv Edit", cantitate: "2", pret_unita: "100.00", tva_art: "19", cont: "628" }],
          },
        })
      ).data;
      expect(pUpd.nr_intrare).toBe("F-1-EDIT");
      expect(pUpd.total).toBe("238.00");

      // Supplier cannot be deleted while invoice exists -> 409 Conflict
      await call("0001", { type: "supplier.delete", payload: { cod: sup.cod } }, 409);

      // Validated invoice cannot be deleted -> 409 Conflict
      await call("0001", { type: "purchase.validate", payload: { id_intrare: p.id_intrare } });
      await call("0001", { type: "purchase.delete", payload: { id_intrare: p.id_intrare } }, 409);

      // Unvalidate -> delete invoice -> delete supplier succeeds
      await call("0001", { type: "purchase.unvalidate", payload: { id_intrare: p.id_intrare } });
      await call("0001", { type: "purchase.delete", payload: { id_intrare: p.id_intrare } });
      await call("0001", { type: "supplier.delete", payload: { cod: sup.cod } });
    } finally {
      ws.close();
    }
  });
});
