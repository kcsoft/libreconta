import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-phase5-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Phase 5 — Master Data Extensions & Commercial Flows", () => {
  test("full Phase 5 RPC integration suite", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "p5"));
    try {
      ws.createCompany({
        cod: "0001",
        nume: "PHASE5 SRL",
        cod_fiscal: "RO14399840",
        localitate: "Bucuresti",
        judet: "B",
        caen: "4711",
      });
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("p5pass");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "p5pass" }),
        })
      );
      const { token } = (await loginRes.json()) as { token: string };

      const call = async <T = any>(command: unknown): Promise<T> => {
        const res = await rpc.handleRequest(
          new Request("http://127.0.0.1/rpc", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ companyCod: "0001", command }),
          })
        );
        const body = (await res.json()) as { ok: boolean; data?: T; error?: string };
        if (!body.ok) {
          throw new Error(`RPC failed (${(command as { type: string }).type}): ${body.error}`);
        }
        return body.data as T;
      };

      // Seed partner, warehouse & item
      await call({
        type: "customer.create",
        payload: { cod: "C01", denumire: "CLIENT ALPHA SRL", cod_fiscal: "RO14399840", localitate: "Bucuresti", judet: "B" },
      });
      await call({
        type: "supplier.create",
        payload: { cod: "F01", denumire: "FURNIZOR BETA SRL", cod_fiscal: "RO19", localitate: "Cluj", judet: "CJ" },
      });
      await call({
        type: "warehouse.create",
        payload: { cod: "G1", denumire: "DEPOZIT CENTRAL", tip: "DEPOZIT" },
      });
      await call({
        type: "item.create",
        payload: { cod: "A01", denumire: "Laptop Pro", um: "BUC", tva: "19", pret_vanz: "1000.00", tip: "MARFA" },
      });

      // 1. Item types (`art_tip`), customer item codes (`art_cl`), delivery addresses (`cl_adr`)
      const types = await call<Array<{ cod: string }>>({ type: "masterExt.itemTypes.list" });
      expect(types.length).toBeGreaterThanOrEqual(6);
      await call({
        type: "masterExt.itemTypes.save",
        payload: { cod: "CHIRIE", denumire: "Servicii chirie", cont_stoc: "", cont_venit: "706", cont_chelt: "612" },
      });
      const cc = await call<{ id: number; client_item_cod: string }>({
        type: "masterExt.customerItemCodes.save",
        payload: { client_cod: "C01", item_cod: "A01", client_item_cod: "CLI-LAP-01", pret_special: "950.00" },
      });
      expect(cc.client_item_cod).toBe("CLI-LAP-01");
      const adr = await call<{ id: number; denumire: string }>({
        type: "masterExt.deliveryAddresses.save",
        payload: { client_cod: "C01", denumire: "Depozit Militari", adresa: "Bd. Iuliu Maniu 10", localitate: "Bucuresti", judet: "B", tara: "RO" },
      });
      expect(adr.denumire).toBe("Depozit Militari");

      // 2. Extended catalogs (`grupe`, `agenti`, `filiale`, `masini`, `norme`, `actionari`)
      await call({ type: "masterExt.catalog.upsert", payload: { kind: "grupe", data: { tip: "ARTICOLE", cod: "IT", denumire: "Echipamente IT" } } });
      await call({ type: "masterExt.catalog.upsert", payload: { kind: "agenti", data: { cod: "AG1", nume: "Ion Popescu", comision_pct: "3.00" } } });
      await call({ type: "masterExt.catalog.upsert", payload: { kind: "masini", data: { nr_inmatr: "B-99-SGA", marca: "Ford Transit", sofer: "Dan" } } });
      const agents = await call<Array<{ cod: string }>>({ type: "masterExt.catalog.list", payload: { kind: "agenti" } });
      expect(agents.length).toBe(1);

      // 3. Bulk VAT change, Sale price calculator, Storno cost lookup
      const vatRes = await call<{ updated: number }>({
        type: "masterExt.bulkVatChange",
        payload: { fromRate: "19", toRate: "21" },
      });
      expect(vatRes.updated).toBe(1);
      const priceCalc = await call<{ net_price: string; vat_amount: string; gross_price: string }>({
        type: "masterExt.calcSalePrice",
        payload: { cost: "100", markupPercent: "25", vatPercent: "19" },
      });
      expect(priceCalc.net_price).toBe("125.00");
      expect(priceCalc.gross_price).toBe("148.75");

      await call({
        type: "stock.receive",
        payload: { doc_id: 1, data: "2026-01-10", cod_art: "A01", gestiune: "G1", cantitate: "5", pret: "720.00", nr_doc: "NIR-1" },
      });
      const storno = await call<{ pret_intrare: string }>({
        type: "masterExt.lookupStornoPrice",
        payload: { cod_art: "A01", gestiune: "G1" },
      });
      expect(Number(storno.pret_intrare)).toBe(720);

      // 4. Recurring contracts (`contracte`)
      const ctr = await call<{ id: number }>({
        type: "commercial.contracts.create",
        payload: {
          nr: "CTR-2026-01",
          tip: "CLIENT",
          partner_cod: "C01",
          partner_name: "CLIENT ALPHA SRL",
          data_start: "2026-01-01",
          data_end: "2026-12-31",
          frecventa: "LUNAR",
          zi_facturare: 5,
          valoare: "500.00",
          tva_pct: "19",
          cont: "704",
          descriere: "Mentenanta IT",
        },
      });
      expect(ctr.id).toBeGreaterThan(0);
      const gen1 = await call<{ generated: number; invoice_ids: number[] }>({
        type: "commercial.contracts.generateRecurring",
        payload: { year: 2026, month: 2 },
      });
      expect(gen1.generated).toBe(1);
      // Idempotent for same month
      const gen2 = await call<{ generated: number }>({
        type: "commercial.contracts.generateRecurring",
        payload: { year: 2026, month: 2 },
      });
      expect(gen2.generated).toBe(0);

      // 5. Quotes & Orders (`oferta`, `comenzi`) -> Convert to Invoice
      const ord = await call<{ id: number; total: string }>({
        type: "commercial.orders.create",
        payload: {
          tip: "COMANDA_CLIENT",
          nr: "CMD-01",
          data: "2026-02-10",
          partner_cod: "C01",
          partner_name: "CLIENT ALPHA SRL",
          lines: [{ cod: "A01", denumire: "Laptop Pro", um: "BUC", cantitate: "2", pret_unita: "1000.00", tva_art: "19", cont: "707" }],
        },
      });
      expect(ord.total).toBe("2380.00");
      const conv = await call<{ invoice_id: number; kind: string }>({
        type: "commercial.orders.convertToInvoice",
        payload: { order_id: ord.id, nr_invoice: "FV-100", data: "2026-02-11" },
      });
      expect(conv.kind).toBe("sale");
      expect(conv.invoice_id).toBeGreaterThan(0);

      // 6. DVI Customs Import (`facturi_dvi*`)
      const dvi = await call<{ dvi: { nr_dvi: string }; id_nota: number }>({
        type: "commercial.dvi.create",
        payload: {
          nr_dvi: "DVI-55",
          data: "2026-02-12",
          taxe_vamale: "300.00",
          comision_vamal: "50.00",
          transport_extern: "200.00",
          tva_vama: "418.00",
        },
      });
      expect(dvi.dvi.nr_dvi).toBe("DVI-55");
      expect(dvi.id_nota).toBeGreaterThan(0);

      // 7. Cheques & Promissory Notes (`cecuri`, `cec_sit`)
      const ch = await call<{ id: number; stare: string }>({
        type: "commercial.cheques.create",
        payload: {
          tip: "PRIMIT",
          instrument: "BO",
          serie_nr: "BO-777",
          data_emitere: "2026-02-13",
          data_scadenta: "2026-03-13",
          partner_cod: "C01",
          partner_name: "CLIENT ALPHA SRL",
          banca: "BT",
          suma: "1200.00",
        },
      });
      expect(ch.stare).toBe("IN_PORTOFOLIU");
      const settled = await call<{ cheque: { stare: string }; id_nota: number }>({
        type: "commercial.cheques.settle",
        payload: { id: ch.id, data: "2026-02-14", bank_account: "5121" },
      });
      expect(settled.cheque.stare).toBe("DECONTAT");
      expect(settled.id_nota).toBeGreaterThan(0);

      // 8. Bank Statement Import (MT940 + CSV)
      const mt940 = [
        ":20:STMT20260215",
        ":61:2602150215C1500,00NTRFNONREF",
        ":86:Incasare client Alpha",
        ":61:2602150215D400,50NTRFNONREF",
        ":86:Plata furnizor Beta",
      ].join("\n");
      const impMt = await call<{ imported: number; total_in: string; total_out: string }>({
        type: "commercial.importBankStatement",
        payload: { text: mt940, bank_account: "5121", default_date: "2026-02-15" },
      });
      expect(impMt.imported).toBe(2);
      expect(impMt.total_in).toBe("1500.00");
      expect(impMt.total_out).toBe("400.50");

      const csvStmt = "data;nr;tip;suma;cont;explicatie\n2026-02-16;OP-9;I;300.00;4111;Plata CSV";
      const impCsv = await call<{ imported: number; total_in: string }>({
        type: "commercial.importBankStatement",
        payload: { text: csvStmt, bank_account: "5121", default_date: "2026-02-16" },
      });
      expect(impCsv.imported).toBe(1);
      expect(impCsv.total_in).toBe("300.00");

      // 9. Monetar (`monetar`) & Cash Register Z-report (`imp_casa`) & Labels (`etichete`)
      const mon = await call<{ total: string }>({
        type: "commercial.monetar.save",
        payload: { data: "2026-02-16", gestiune: "CASA1", denominations: { "100": 3, "50": 2, "0.50": 4 } },
      });
      expect(mon.total).toBe("402.00");

      const zRes = await call<{ id_nota: number; total_gross: string }>({
        type: "commercial.importCashRegisterZ",
        payload: { data: "2026-02-16", nr_z: "Z-042", total_19: "1190.00", total_9: "109.00" },
      });
      expect(zRes.total_gross).toBe("1299.00");
      expect(zRes.id_nota).toBeGreaterThan(0);

      const lbl = await call<{ html: string }>({
        type: "report.labelsHtml",
        payload: { items: [{ cod: "A01", denumire: "Laptop Pro", pret: "1000.00", barcode: "5940001", copies: 2 }] },
      });
      expect(lbl.html).toContain("Laptop Pro");
      expect(lbl.html).toContain("*5940001*");
    } finally {
      ws.close();
    }
  });
});
