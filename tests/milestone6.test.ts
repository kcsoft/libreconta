import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { WorkspaceManager } from "@libreconta/db";
import { CustomersRepo, SuppliersRepo } from "@libreconta/domain-master";
import { PurchasesService, SalesService } from "@libreconta/domain-accounting";
import {
  EFacturaSpvClient,
  SaftService,
  VatJournalService,
  buildEFacturaUblXml,
  checkEuViesVat,
  lookupAnafTaxpayer,
  parseBnrFxXml,
  type FiscalCompanyInfo,
} from "@libreconta/domain-fiscal";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-m6-test-"));
let ws: WorkspaceManager;
let db: Database;

const company: FiscalCompanyInfo = {
  cui: "RO14399840",
  name: "FISCAL DEMO SRL",
  address: "Str. Exemplu 1",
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

describe("@libreconta/domain-fiscal — Milestone 6 Tax Declarations & Integrations", () => {
  test("VAT journals (jcump/jvanz), D300/D394 XML, e-Factura UBL 2.1 + SPV upload, and SAF-T D406", async () => {
    const suppliers = new SuppliersRepo(db);
    const customers = new CustomersRepo(db);
    const purchases = new PurchasesService(db);
    const sales = new SalesService(db);
    const vat = new VatJournalService(db);
    const saft = new SaftService(db);

    const sup = suppliers.create({ denumire: "SUPPLIER RO SRL", cod_fiscal: "RO14399840", is_tva: true });
    const cli = customers.create({ denumire: "BUYER RO SRL", cod_fiscal: "RO14399840", is_tva: true });

    const p1 = purchases.create({
      nr_intrare: "F-10",
      supplier_cod: sup.cod,
      data: "2026-06-05",
      lines: [
        { cod: "A1", denumire: "Servicii 19%", cantitate: "1", pret_unita: "1000.00", tva_art: "19", cont: "628" },
      ],
    });
    purchases.validate(p1.id_intrare);

    const s1 = sales.create({
      nr_iesire: "INV-2026-001",
      customer_cod: cli.cod,
      data: "2026-06-12",
      lines: [
        { cod: "S1", denumire: "Software Dev", cantitate: "1", pret_unita: "2000.00", tva_art: "19", cont: "704" },
        { cod: "S2", denumire: "Alimente 9%", cantitate: "1", pret_unita: "1000.00", tva_art: "9", cont: "707" },
      ],
    });
    sales.validate(s1.id_iesire);

    // 1. VAT Journals
    const jc = vat.generatePurchaseJournal("2026-06-01", "2026-06-30");
    expect(jc.totals.baza_19).toBe("1000.00");
    expect(jc.totals.tva_19).toBe("190.00");

    const jv = vat.generateSalesJournal("2026-06-01", "2026-06-30");
    expect(jv.totals.baza_19).toBe("2000.00");
    expect(jv.totals.tva_19).toBe("380.00");
    expect(jv.totals.baza_9).toBe("1000.00");
    expect(jv.totals.tva_9).toBe("90.00");
    expect(jv.totals.tva_total).toBe("470.00");

    // 2. D300 & D394 XML
    const d300 = vat.generateD300Xml(company, 2026, 6);
    expect(d300).toContain(`R35="470"`);
    expect(d300).toContain(`R36="190"`);
    expect(d300).toContain(`R40="280"`); // 470 - 190 = 280 RON TVA de plata

    const d394 = vat.generateD394Xml(company, 2026, 6);
    expect(d394).toContain(`tip="L" cuiP="14399840"`);
    expect(d394).toContain(`tip="A" cuiP="14399840"`);

    // 3. RO e-Factura UBL 2.1 XML & SPV upload (mocked fetch)
    const ubl = buildEFacturaUblXml(db, company, s1.id_iesire);
    expect(ubl).toContain(`CIUS-RO:1.0.1`);
    expect(ubl).toContain(`<cbc:ID>INV-2026-001</cbc:ID>`);
    expect(ubl).toContain(`<cbc:PayableAmount currencyID="RON">3470.00</cbc:PayableAmount>`);

    const mockFetch = (async () =>
      new Response(`<header index_incarcare="5001234567" ExecutionStatus="0"/>`, { status: 200 })) as unknown as typeof fetch;
    const spv = new EFacturaSpvClient("demo-token", { sandbox: true, fetchImpl: mockFetch });
    const up = await spv.uploadInvoice(company.cui, ubl, db, s1.id_iesire);
    expect(up.index_incarcare).toBe("5001234567");
    const ist = db.query<{ c: number }, []>(`SELECT COUNT(*) as c FROM efact_ist WHERE id_solicit = '5001234567'`).get()!;
    expect(ist.c).toBe(1);

    // 4. SAF-T D406 XML & consistency
    const issues = saft.validateConsistency(company, "2026-06-01", "2026-06-30");
    expect(issues.length).toBe(0);
    const saftXml = saft.generateSaftXml(company, "2026-06-01", "2026-06-30");
    expect(saftXml).toContain(`<AuditFile xmlns="urn:StandardAuditFile-Taxation-Financial:RO">`);
    expect(saftXml).toContain(`<NumberOfEntries>6</NumberOfEntries>`);
  });

  test("ANAF CUI lookup, EU VIES check, and BNR FX XML parser", async () => {
    const bnrXml = `<?xml version="1.0" encoding="utf-8"?><DataSet><Body><Cube date="2026-06-15"><Rate currency="EUR">4.9770</Rate><Rate currency="USD">4.6120</Rate><Rate currency="HUF" multiplier="100">1.2650</Rate></Cube></Body></DataSet>`;
    const fx = parseBnrFxXml(bnrXml);
    expect(fx.date).toBe("2026-06-15");
    expect(fx.rates.EUR).toBe("4.9770");
    expect(fx.rates.HUF).toBe("0.0127");

    const anafFetch = (async () =>
      new Response(
        JSON.stringify({
          found: [
            {
              date_generale: { cui: 14399840, denumire: "DANTE INTERNATIONAL SA", adresa: "Bucuresti", statusRO_e_Factura: true },
              inregistrare_scop_Tva: { scpTVA: true },
              inregistrare_RTVAI: { statusTvaIncasare: false },
              stare_inactiv: { statusInactivi: false },
            },
          ],
        })
      )) as unknown as typeof fetch;
    const info = await lookupAnafTaxpayer("RO14399840", "2026-06-15", anafFetch);
    expect(info?.scpTVA).toBe(true);
    expect(info?.statusRO_e_Factura).toBe(true);

    const viesFetch = (async () =>
      new Response(JSON.stringify({ valid: true, countryCode: "DE", vatNumber: "123456789", name: "ACME GmbH", address: "Berlin" }))) as unknown as typeof fetch;
    const vies = await checkEuViesVat("DE", "123456789", viesFetch);
    expect(vies.valid).toBe(true);
    expect(vies.name).toBe("ACME GmbH");
  });
});
