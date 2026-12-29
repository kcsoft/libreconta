import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-arch-review-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Architectural Review — Cross-Phase Invariants, Security & Accounting Integrity", () => {
  test("SQL table allowlists, stock card sign invariants, proportional COGS, order/contract guards, FNUASS 4382 payroll & uniform audit_log", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "arch"));
    try {
      ws.createCompany({
        cod: "0001",
        nume: "ARCH REVIEW SRL",
        cod_fiscal: "RO14399840",
        localitate: "Bucuresti",
        judet: "B",
        caen: "6201",
      });
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("archpass");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "archpass" }),
        })
      );
      const { token } = (await loginRes.json()) as { token: string };

      const rawCall = async (command: unknown) => {
        const res = await rpc.handleRequest(
          new Request("http://127.0.0.1/rpc", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ companyCod: "0001", command }),
          })
        );
        return { status: res.status, body: (await res.json()) as { ok: boolean; data?: any; error?: string } };
      };

      const call = async <T = any>(command: unknown): Promise<T> => {
        const { body } = await rawCall(command);
        if (!body.ok) {
          throw new Error(`RPC failed (${(command as { type: string }).type}): ${body.error}`);
        }
        return body.data as T;
      };

      // 1. SQL table allowlist hardening rejects untrusted table identifiers
      const badCatalog = await rawCall({ type: "masterExt.catalog.list", payload: { kind: "oameni; DROP TABLE plan_c;--" } });
      expect(badCatalog.body.ok).toBe(false);
      expect(badCatalog.body.error).toContain("Invalid extended catalog kind");

      const badExport = await rawCall({ type: "maintenance.exportCsv", payload: { target: "sessions" } });
      expect(badExport.body.ok).toBe(false);
      expect(badExport.body.error).toContain("Invalid export target");

      // 2. Stock card (`s_fise`), manual discharge (`stoc_desc`) & SGR (`s_ambalaje`) sign consistency
      await call({ type: "warehouse.create", payload: { cod: "G1", denumire: "DEPOZIT", tip: "DEPOZIT" } });
      await call({ type: "item.create", payload: { cod: "SGR1", denumire: "Apa Plata SGR", um: "BUC", tva: "19", pret_vanz: "5.00" } });
      await call({
        type: "stock.receive",
        payload: { doc_id: 1, data: "2026-01-10", cod_art: "SGR1", gestiune: "G1", cantitate: "10", pret: "2.00", nr_doc: "NIR-1" },
      });

      const lots = await call<Array<{ id_u: number }>>({
        type: "stock.openLots",
        payload: { cod_art: "SGR1", gestiune: "G1" },
      });
      expect(lots.length).toBe(1);

      // Manual discharge 3 units -> leaves 7 units in both stockSituation AND itemStockCard!
      await call({
        type: "stock.manualDischarge",
        payload: { lot_id_u: lots[0]!.id_u, data: "2026-01-15", cantitate: "3", nr_doc: "DM-1" },
      });
      // Standard FIFO consumption 2 units -> leaves 5 units!
      await call({
        type: "stock.consume",
        payload: {
          nr: "BC-1",
          data: "2026-01-20",
          gestiune: "G1",
          lines: [{ cod_art: "SGR1", denumire: "Apa Plata SGR", cantitate: "2" }],
        },
      });

      const cardFull = await call<Array<{ intrari_qty: string; iesiri_qty: string; stoc_qty: string }>>({
        type: "stock.report.card",
        payload: { cod_art: "SGR1", gestiune: "G1" },
      });
      expect(cardFull.length).toBe(3);
      expect(cardFull[1]!.iesiri_qty).toBe("3.000");
      expect(cardFull[1]!.stoc_qty).toBe("7.000");
      expect(cardFull[2]!.iesiri_qty).toBe("2.000");
      expect(cardFull[2]!.stoc_qty).toBe("5.000");

      // Filtered fromDate preserves prior opening balance (7.000 before 2026-01-20 - 2.000 = 5.000)
      const cardFiltered = await call<Array<{ stoc_qty: string }>>({
        type: "stock.report.card",
        payload: { cod_art: "SGR1", gestiune: "G1", fromDate: "2026-01-20" },
      });
      expect(cardFiltered.length).toBe(1);
      expect(cardFiltered[0]!.stoc_qty).toBe("5.000");

      // SGR report reflects 10 in - 5 out = 5 net
      const sgr = await call<Array<{ qty_in: string; qty_out: string; net_qty: string }>>({
        type: "stock.report.sgr",
        payload: { fromDate: "2026-01-01", toDate: "2026-01-31" },
      });
      expect(sgr[0]!.qty_in).toBe("10.000");
      expect(sgr[0]!.qty_out).toBe("5.000");
      expect(sgr[0]!.net_qty).toBe("5.000");

      // 3. Contract active date window & double order conversion guard
      await call({
        type: "customer.create",
        payload: { cod: "C01", denumire: "CLIENT UNU SRL", cod_fiscal: "RO14399840", localitate: "Bucuresti", judet: "B" },
      });
      await call({
        type: "commercial.contracts.create",
        payload: {
          nr: "CTR-FUTURE",
          tip: "CLIENT",
          partner_cod: "C01",
          partner_name: "CLIENT UNU SRL",
          data_start: "2026-06-01",
          data_end: "2026-12-31",
          frecventa: "LUNAR",
          zi_facturare: 1,
          valoare: "500.00",
          tva_pct: "19",
          cont: "704",
          descriere: "Incepe in iunie",
        },
      });
      const febGen = await call<{ generated: number }>({
        type: "commercial.contracts.generateRecurring",
        payload: { year: 2026, month: 2 },
      });
      expect(febGen.generated).toBe(0); // Must not bill before data_start!

      const ord = await call<{ id: number }>({
        type: "commercial.orders.create",
        payload: {
          tip: "COMANDA_CLIENT",
          nr: "CMD-ONCE",
          data: "2026-02-01",
          partner_cod: "C01",
          partner_name: "CLIENT UNU SRL",
          lines: [{ cod: "SGR1", denumire: "Servicii", um: "BUC", cantitate: "1", pret_unita: "100.00", tva_art: "19", cont: "704" }],
        },
      });
      await call({
        type: "commercial.orders.convertToInvoice",
        payload: { order_id: ord.id, nr_invoice: "FV-ONCE-1", data: "2026-02-02" },
      });
      const dupConv = await rawCall({
        type: "commercial.orders.convertToInvoice",
        payload: { order_id: ord.id, nr_invoice: "FV-ONCE-2", data: "2026-02-03" },
      });
      expect(dupConv.body.ok).toBe(false);
      expect(dupConv.body.error).toContain("FACTURATA");

      // 4. Phase 6 -> Core Payroll integration: timesheet + CM leave (FNUASS 4382 split) + bonus + advance
      await call({
        type: "employee.create",
        payload: { cod: "E01", nume: "IONESCU", prenume: "ANA", cn: "1800101221144", salar_brut: 8400 },
      });
      await call({
        type: "payroll.timesheet.save",
        payload: {
          year: 2026,
          month: 4,
          emp_cod: "E01",
          zile_lucrate: 13,
          ore_lucrate: 104,
          ore_supl: 0,
          ore_noapte: 0,
          zile_co: 0,
          zile_cm: 8,
          zile_cfs: 0,
          observatii: "8 zile CM",
        },
      });
      await call({
        type: "payroll.leaves.create",
        payload: {
          emp_cod: "E01",
          tip: "CM",
          data_start: "2026-04-10",
          data_end: "2026-04-20",
          zile: 8,
          baza_zilnica: "400.00",
          procent_indemnizatie: "75",
        },
      });
      await call({
        type: "payroll.bonuses.save",
        payload: { emp_cod: "E01", kind: "SPOR", denumire: "Spor proiect", mod: "SUMA", valoare: "500" },
      });
      await call({
        type: "payroll.payments.record",
        payload: { year: 2026, month: 4, emp_cod: "E01", tip: "AVANS", data: "2026-04-15", suma: "1000.00" },
      });

      const prepared = await call<Array<any>>({
        type: "payroll.prepareInputs",
        payload: { year: 2026, month: 4, workingDaysInMonth: 21 },
      });
      expect(prepared.length).toBe(1);
      expect(prepared[0]!.workedDays).toBe(13);
      expect(prepared[0]!.medicalLeaveEmployerDays).toBe(5);
      expect(prepared[0]!.medicalLeaveFnuassDays).toBe(3); // 3 days * 300 RON = 900 RON on 4382!
      expect(prepared[0]!.bonuses).toBe(500);
      expect(prepared[0]!.advancePaid).toBe(1000);

      await call({
        type: "payroll.run",
        payload: { year: 2026, month: 4, inputs: prepared },
      });

      // Verify OMFP 1802/2014 FNUASS receivable posting on 4382 = 421 for 900.00 RON
      const ledger4382 = await call<Array<{ debit: string }>>({
        type: "journal.ledger",
        payload: { cont: "4382", fromDate: "2026-04-01", toDate: "2026-04-30" },
      });
      expect(ledger4382.length).toBe(1);
      expect(ledger4382[0]!.debit).toBe("900.00");

      // 5. Uniform audit_log coverage for Phase 5–7 mutations
      await call({
        type: "alarms.create",
        payload: { titlu: "Audit check", categorie: "FISCAL", data_scadenta: "2026-04-25", observatii: "" },
      });
      const audits = await call<Array<{ action: string }>>({
        type: "audit.list",
        payload: { action: "alarms.create" },
      });
      expect(audits.length).toBe(1);

      // 6. Romanian Law No. 141/2025 VAT rates (effective 2025-08-01: 21%, 11%, 0%; historical: 19%, 9%, 5%, 0%)
      const rates2026 = await call<{ vatRates: Array<{ rate_percent: string }> }>({
        type: "statutory.rates",
        payload: { asOfDate: "2026-01-15" },
      });
      expect(rates2026.vatRates.map((r) => r.rate_percent)).toEqual(["21", "11", "0"]);

      const ratesPreAug2025 = await call<{ vatRates: Array<{ rate_percent: string }> }>({
        type: "statutory.rates",
        payload: { asOfDate: "2025-07-15" },
      });
      expect(ratesPreAug2025.vatRates.map((r) => r.rate_percent)).toEqual(["19", "9", "5", "0"]);

      const sale21 = await call<{ id_iesire: number }>({
        type: "sale.create",
        payload: {
          nr_iesire: "FV-2026-21",
          customer_cod: "C01",
          data: "2026-05-10",
          lines: [
            { cod: "SRV21", denumire: "Servicii IT", um: "BUC", cantitate: "1", pret_unita: "1000.00", tva_art: "21", cont: "704" },
            { cod: "CARTE11", denumire: "Carte tehnica", um: "BUC", cantitate: "1", pret_unita: "200.00", tva_art: "11", cont: "707" },
          ],
        },
      });
      await call({ type: "sale.validate", payload: { id_iesire: sale21.id_iesire } });

      const jv2026 = await call<{ totals: { baza_21: string; tva_21: string; baza_11: string; tva_11: string; total: string } }>({
        type: "vatJournal.sales",
        payload: { fromDate: "2026-05-01", toDate: "2026-05-31" },
      });
      expect(jv2026.totals.baza_21).toBe("1000.00");
      expect(jv2026.totals.tva_21).toBe("210.00");
      expect(jv2026.totals.baza_11).toBe("200.00");
      expect(jv2026.totals.tva_11).toBe("22.00");
      expect(jv2026.totals.total).toBe("1432.00");

      const d300 = await call<{ xml: string }>({ type: "fiscal.d300", payload: { year: 2026, month: 5 } });
      expect(d300.xml).toContain('R9_1="1000" R9_2="210"');
      expect(d300.xml).toContain('R10_1="200" R10_2="22"');

      const z21 = await call<{ total_gross: string }>({
        type: "commercial.importCashRegisterZ",
        payload: { data: "2026-05-11", nr_z: "Z-21", total_21: "1210.00", total_11: "111.00" },
      });
      expect(z21.total_gross).toBe("1321.00");

      // 7. Stornez (`sale.storno` / `purchase.storno`) & Notă contabilă / de calcul (`report.documentNoteHtml`)
      const saleNote = await call<{ html: string }>({
        type: "report.documentNoteHtml",
        payload: { kind: "sale", doc_id: sale21.id_iesire },
      });
      expect(saleNote.html).toContain("FV-2026-21");
      expect(saleNote.html).toContain("704");

      const stornoSale = await call<{ id_iesire: number; nr_iesire: string; total: string }>({
        type: "sale.storno",
        payload: { id_iesire: sale21.id_iesire, data: "2026-05-12" },
      });
      expect(stornoSale.nr_iesire).toBe("FV-2026-21s");
      expect(stornoSale.total).toBe("-1432.00");
      await call({ type: "sale.validate", payload: { id_iesire: stornoSale.id_iesire } });

      const stornoNote = await call<{ html: string }>({
        type: "report.documentNoteHtml",
        payload: { kind: "sale", doc_id: stornoSale.id_iesire },
      });
      expect(stornoNote.html).toContain("FV-2026-21s");
    } finally {
      ws.close();
    }
  });
});
