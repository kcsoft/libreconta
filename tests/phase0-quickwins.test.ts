import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-phase0-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Phase 0 Quick Wins — RPC & Domain Integration", () => {
  test("manual journal CRUD, transfer list/unvalidate, production BOM/orders, payroll HTML & Revisal, FX sync, Excel export", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "p0"));
    try {
      ws.createCompany({
        cod: "0001",
        nume: "PHASE0 SRL",
        cod_fiscal: "RO14399840",
        localitate: "Bucuresti",
        judet: "B",
        caen: "6201",
      });
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("p0pass");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "p0pass" }),
        })
      );
      const { token } = (await loginRes.json()) as { token: string };

      const call = async (command: unknown, expectedStatus = 200) => {
        const res = await rpc.handleRequest(
          new Request("http://127.0.0.1/rpc", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ companyCod: "0001", command }),
          })
        );
        const body = (await res.json()) as { ok: boolean; data?: any; error?: string };
        if (res.status !== expectedStatus) {
          throw new Error(`RPC ${(command as any).type} returned ${res.status}: ${body.error}`);
        }
        return body;
      };

      // 1. Manual journal entries (registru1)
      const created = await call({
        type: "journal.post",
        payload: {
          data: "2026-03-10",
          cont_d: "5311",
          cont_c: "5121",
          suma: "1500.00",
          ndp: "NC-1",
          fel_d: "NC",
          explicatie: "Alimentare casierie",
        },
      });
      expect(created.ok).toBe(true);
      expect(created.data.source_type).toBe("MANUAL");
      const notaId = created.data.id_nota;

      const updated = await call({
        type: "journal.update",
        payload: {
          id_nota: notaId,
          data: "2026-03-11",
          cont_d: "5311",
          cont_c: "5121",
          suma: "1750.50",
          ndp: "NC-1",
          fel_d: "NC",
          explicatie: "Alimentare casierie corectata",
        },
      });
      expect(updated.data.suma).toBe("1750.50");

      const listJ = await call({
        type: "journal.list",
        payload: { fromDate: "2026-03-01", toDate: "2026-03-31" },
      });
      expect(listJ.data.some((r: any) => r.id_nota === notaId && r.source_type === "MANUAL")).toBe(true);

      const delJ = await call({ type: "journal.delete", payload: { id_nota: notaId } });
      expect(delJ.data.deleted).toBeGreaterThan(0);

      // 2. Stock transfer list & unvalidate (transferuri)
      await call({
        type: "stock.receive",
        payload: {
          doc_id: 501,
          data: "2026-03-01",
          cod_art: "FAINA",
          gestiune: "MP",
          cantitate: "100",
          pret: "4.00",
          nr_doc: "NIR-1",
        },
      });
      const tr = await call({
        type: "stock.transfer",
        payload: {
          nr: "TR-10",
          data: "2026-03-05",
          from_warehouse: "MP",
          to_warehouse: "SEC",
          lines: [{ cod_art: "FAINA", cantitate: "30" }],
        },
      });
      expect(tr.data.total_value).toBe("120.00");

      const trList = await call({ type: "stock.transfer.list" });
      expect(trList.data.length).toBe(1);
      expect(trList.data[0].nr).toBe("TR-10");

      const trUnval = await call({ type: "stock.transfer.unvalidate", payload: { id: tr.data.id } });
      expect(trUnval.data.validat).toBe("");
      const mpBalAfterUnval = await call({
        type: "stock.balance",
        payload: { cod_art: "FAINA", gestiune: "MP" },
      });
      expect(mpBalAfterUnval.data.quantity).toBe("100.000");

      // 3 & 4. Production BOM recipes (art_retete) & production orders (predari)
      await call({
        type: "production.recipe.save",
        payload: {
          finished_cod: "PAINE",
          finished_name: "Paine alba 500g",
          um: "BUC",
          gestiune: "PF",
          ingredients: [{ cod: "FAINA", denumire: "Faina 650", um: "KG", cantitate: "0.500", gestiune: "MP" }],
        },
      });
      const recipes = await call({ type: "production.recipe.list" });
      expect(recipes.data.length).toBe(1);
      expect(recipes.data[0].cod_art).toBe("PAINE");

      const prod = await call({
        type: "production.produce",
        payload: {
          nr_doc: "BP-1",
          data: "2026-03-12",
          finished_cod: "PAINE",
          target_warehouse: "PF",
          quantity: "20",
        },
      });
      expect(prod.data.total_production_cost).toBe("40.00");

      const orders = await call({ type: "production.order.list" });
      expect(orders.data.length).toBe(1);
      expect(orders.data[0].nr_doc).toBe("BP-1");

      await call({ type: "production.unvalidate", payload: { doc_id: prod.data.doc_id, data: "2026-03-12" } });
      const ordersAfter = await call({ type: "production.order.list" });
      expect(ordersAfter.data.length).toBe(0);

      await call({ type: "production.recipe.delete", payload: { finished_cod: "PAINE" } });
      const recipesAfter = await call({ type: "production.recipe.list" });
      expect(recipesAfter.data.length).toBe(0);

      // 5 & 6. Payroll get, HTML sheet (sal_tip) & Revisal XML (sal_rev_nou)
      await call({
        type: "employee.create",
        payload: {
          nume: "Popescu",
          prenume: "Ion",
          cn: "1800101221144",
          salar_brut: 5000,
        },
      });
      const emps = await call({ type: "employee.list" });
      const emp = emps.data[0];

      await call({
        type: "payroll.run",
        payload: {
          year: 2026,
          month: 3,
          inputs: [
            {
              cod: emp.cod,
              nume: emp.nume,
              prenume: emp.prenume,
              cnp: emp.cn,
              baseSalary: emp.salar_brut,
              workingDaysInMonth: 21,
              workedDays: 21,
            },
          ],
        },
      });
      const persistedPayroll = await call({ type: "payroll.get", payload: { year: 2026, month: 3 } });
      expect(persistedPayroll.data.payslips.length).toBe(1);

      const payrollHtml = await call({ type: "report.payrollHtml", payload: { year: 2026, month: 3 } });
      expect(payrollHtml.data.html).toContain("Stat de Salarii");
      expect(payrollHtml.data.html).toContain("Popescu Ion");

      const revisal = await call({ type: "payroll.revisal" });
      expect(revisal.data.xml).toContain("<XmlReport");
      expect(revisal.data.xml).toContain("Popescu");

      // 8. FX rates (valute) + BNR XML sync
      const sampleBnrXml = `<?xml version="1.0" encoding="utf-8"?>
<DataSet xmlns="http://www.bnr.ro/xsd">
  <Body><Cube date="2026-03-15">
    <Rate currency="EUR">4.9785</Rate>
    <Rate currency="USD">4.5612</Rate>
    <Rate currency="HUF" multiplier="100">1.2540</Rate>
  </Cube></Body>
</DataSet>`;
      const syncRes = await call({ type: "fx.syncBnr", payload: { xml: sampleBnrXml } });
      expect(syncRes.data.date).toBe("2026-03-15");
      expect(syncRes.data.rates.EUR).toBe("4.9785");
      expect(syncRes.data.rates.HUF).toBe("0.0125");

      await call({ type: "fx.upsert", payload: { cod: "GBP", curs_an: "5.8123", denumire: "Lira sterlina" } });
      const fxList = await call({ type: "fx.list" });
      expect(fxList.data.some((c: any) => c.cod === "GBP" && c.curs_an === "5.8123")).toBe(true);

      // 9. Excel SpreadsheetML export
      const excel = await call({
        type: "report.exportExcel",
        payload: {
          sheets: [
            {
              name: "Balanta",
              headers: ["Cont", "Denumire", "Sold"],
              rows: [["5121", "Conturi la banci", 12500.5]],
            },
          ],
        },
      });
      expect(excel.data.xml).toContain("<Workbook");
      expect(excel.data.xml).toContain("Conturi la banci");
    } finally {
      ws.close();
    }
  });
});
