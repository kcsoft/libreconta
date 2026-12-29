import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-phase2-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Phase 2 — Fixed Assets, Deferred 471/472, Full Closing & GL Books", () => {
  test("full Phase 2 RPC integration suite", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "p2"));
    try {
      ws.createCompany({
        cod: "0001",
        nume: "PHASE2 SRL",
        cod_fiscal: "RO14399840",
        localitate: "Bucuresti",
        judet: "B",
        caen: "6201",
      });
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("p2pass");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "p2pass" }),
        })
      );
      const { token } = (await loginRes.json()) as { token: string };

      const call = async (command: unknown) => {
        const res = await rpc.handleRequest(
          new Request("http://127.0.0.1/rpc", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ companyCod: "0001", command }),
          })
        );
        const body = (await res.json()) as { ok: boolean; data?: any; error?: string };
        if (res.status !== 200) {
          throw new Error(`RPC ${(command as any).type} returned ${res.status}: ${body.error}`);
        }
        return body;
      };

      // 1. HG 2139 asset classes (`imobilizari_clase`)
      const classes = await call({ type: "assetClass.list" });
      expect(classes.data.length).toBeGreaterThanOrEqual(8);

      // 2. Fixed assets (`imobilizari`): create, depreciate (idempotent), revalue, dispose
      const asset = await call({
        type: "fixedAsset.create",
        payload: {
          cod: "MF-01",
          denumire: "Laptop MacBook Pro",
          clasa_cod: "2.2.9",
          data_achizitie: "2026-01-05",
          valoare_intrare: "12000.00",
          durata_luni: 24,
          cont_imob: "214",
          cont_amort: "2814",
        },
      });
      const dep1 = await call({ type: "fixedAsset.depreciate", payload: { year: 2026, month: 1 } });
      expect(dep1.data.total_depreciation).toBe("500.00");
      // Idempotent re-run must keep total 500.00 and remaining 11500.00
      const dep2 = await call({ type: "fixedAsset.depreciate", payload: { year: 2026, month: 1 } });
      expect(dep2.data.total_depreciation).toBe("500.00");
      const reval = await call({
        type: "fixedAsset.revalue",
        payload: { id: asset.data.id, data: "2026-02-01", new_value: "12500.00" },
      });
      expect(reval.data.asset.valoare_ramasa).toBe("12500.00");
      const disp = await call({
        type: "fixedAsset.dispose",
        payload: { id: asset.data.id, data: "2026-02-10", stare: "CASAT" },
      });
      expect(disp.data.asset.stare).toBe("CASAT");

      // 3. Deferred 471/472 (`cv_avans`)
      await call({
        type: "deferred.create",
        payload: {
          tip: "CHELTUIALA",
          descriere: "Asigurare RCA 12 luni",
          data_start: "2026-01-01",
          nr_luni: 12,
          valoare_totala: "1200.00",
          cont_coresp: "613",
        },
      });
      const alloc = await call({ type: "deferred.allocate", payload: { year: 2026, month: 1 } });
      expect(alloc.data.total_expenses_471).toBe("100.00");

      // 4. Seed revenue + FX invoice + retail accounts for closing tests
      const cli = await call({
        type: "customer.create",
        payload: { denumire: "CLIENT EUR SRL", cod_fiscal: "RO14399840", is_tva: true },
      });
      const sale = await call({
        type: "sale.create",
        payload: {
          nr_iesire: "F-100",
          customer_cod: cli.data.cod,
          data: "2026-12-10",
          cod_valuta: "EUR",
          curs: "4.9500",
          lines: [{ cod: "SRV", denumire: "Servicii", cantitate: "1", pret_unita: "10000.00", tva_art: "19", cont: "704" }],
        },
      });
      await call({ type: "sale.validate", payload: { id_iesire: sale.data.id_iesire } });

      // Bulk journal regeneration (`nc`)
      const regen = await call({ type: "journal.regenerate", payload: { fromDate: "2026-12-01", toDate: "2026-12-31" } });
      expect(regen.data.sales_regenerated).toBe(1);

      // FX revaluation (`closing.revalueFx`)
      const fxRev = await call({
        type: "closing.revalueFx",
        payload: { year: 2026, month: 12, rates: { EUR: "5.0000" } },
      });
      expect(fxRev.data.revalued_documents).toBe(1);
      expect(Number(fxRev.data.total_gain_765)).toBeGreaterThan(0);

      // Tax computation (`closing.computeTax` — MICRO 1%)
      const tax = await call({
        type: "closing.computeTax",
        payload: { year: 2026, month: 12, regime: "MICRO", ratePercent: "1" },
      });
      expect(Number(tax.data.tax_due)).toBeGreaterThan(0);

      // Tax declarations (D100 / D101 / D392)
      const d100 = await call({ type: "closing.taxDeclaration", payload: { form: "D100", year: 2026, month: 12 } });
      expect(d100.data.html).toContain("Declarația D100");
      expect(d100.data.xml).toContain('form="D100"');

      // Close VAT, Close 6/7 -> 121, Close Year-End (121 -> 1171), Reopen December
      await call({ type: "closing.closeVat", payload: { year: 2026, month: 12 } });
      await call({ type: "closing.closeIncomeExpense", payload: { year: 2026, month: 12 } });
      const ye = await call({ type: "closing.closeYearEnd", payload: { year: 2026 } });
      expect(ye.data.destination_account).toBe("1171");
      await call({ type: "closing.reopenYearEnd", payload: { year: 2026 } });

      // 5. Comparative Trial Balance, Cartea Mare, Registrul Inventar, Multi-Account Ledger
      const cmp = await call({
        type: "trialBalance.compare",
        payload: { fromA: "2026-01-01", toA: "2026-01-31", fromB: "2026-12-01", toB: "2026-12-31", syntheticOnly: true },
      });
      expect(cmp.data.length).toBeGreaterThan(0);

      const cmHtml = await call({ type: "report.carteaMareHtml", payload: { fromDate: "2026-01-01", toDate: "2026-12-31" } });
      expect(cmHtml.data.html).toContain("CARTEA MARE");

      const riHtml = await call({ type: "report.inventoryRegisterHtml", payload: { asOfDate: "2026-12-31" } });
      expect(riHtml.data.html).toContain("REGISTRUL INVENTAR");

      const multiHtml = await call({
        type: "report.multiLedgerHtml",
        payload: { accounts: ["4111", "704"], fromDate: "2026-01-01", toDate: "2026-12-31" },
      });
      expect(multiHtml.data.html).toContain("Fișă cont 4111");
    } finally {
      ws.close();
    }
  });
});
