import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-phase3-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Phase 3 — ANAF Compliance, SPV e-Factura, SAF-T, Bilanț, e-Transport, Intrastat & D205", () => {
  test("full Phase 3 RPC integration suite", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "p3"));
    try {
      ws.createCompany({
        cod: "0001",
        nume: "PHASE3 SRL",
        cod_fiscal: "RO14399840",
        localitate: "Bucuresti",
        judet: "B",
        caen: "6201",
      });
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("p3pass");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "p3pass" }),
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

      // 1. SPV config (`efactura_codspv`) + UBL import (`efactura_import`) + history (`efactet_ist`)
      const spvSaved = await call({
        type: "spv.config.save",
        payload: { access_token: "test-token", sandbox: true, cert_thumbprint: "ABCD1234" },
      });
      expect(spvSaved.data.sandbox).toBe(1);
      expect((await call({ type: "spv.config.get" })).data.cert_thumbprint).toBe("ABCD1234");

      const sampleUbl = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:ID>EF-2026-99</cbc:ID>
  <cbc:IssueDate>2026-05-10</cbc:IssueDate>
  <cbc:DueDate>2026-05-25</cbc:DueDate>
  <cbc:DocumentCurrencyCode>RON</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party><cac:PartyTaxScheme><cbc:CompanyID>RO14399840</cbc:CompanyID></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>FURNIZOR SPV SRL</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party></cac:AccountingSupplierParty>
  <cac:InvoiceLine><cbc:InvoicedQuantity>2</cbc:InvoicedQuantity><cac:Item><cbc:Name>Abonament Cloud</cbc:Name><cac:ClassifiedTaxCategory><cbc:Percent>19</cbc:Percent></cac:ClassifiedTaxCategory></cac:Item><cac:Price><cbc:PriceAmount>500.00</cbc:PriceAmount></cac:Price></cac:InvoiceLine>
</Invoice>`;
      const imp = await call({ type: "efactura.importXml", payload: { xml: sampleUbl, default_account: "628" } });
      expect(imp.data.purchase.nr_intrare).toBe("EF-2026-99");
      expect(imp.data.purchase.total).toBe("1190.00");

      const hist = await call({ type: "efactura.history" });
      expect(hist.data.some((h: any) => h.operatiune === "IMPORT" && h.id_solicit === "EF-2026-99")).toBe(true);

      // 2. EU customer & sale -> D390 VIES, OSS, Intrastat, D394 rectificativa, TVAI unsettled
      const euCli = await call({
        type: "customer.create",
        payload: { denumire: "BERLIN TECH GMBH", cod_fiscal: "DE123456789", tara: "DE", is_tva: true },
      });
      const euSale = await call({
        type: "sale.create",
        payload: {
          nr_iesire: "EU-1",
          customer_cod: euCli.data.cod,
          data: "2026-05-12",
          lines: [{ cod: "SRV", denumire: "Software Dev", cantitate: "1", pret_unita: "10000.00", tva_art: "0", cont: "704" }],
        },
      });
      await call({ type: "sale.validate", payload: { id_iesire: euSale.data.id_iesire } });

      const d390 = await call({ type: "fiscal.d390", payload: { year: 2026, month: 5, rectificativa: true } });
      expect(d390.data.xml).toContain('tara="DE"');
      expect(d390.data.xml).toContain('d_rec="1"');

      const oss = await call({ type: "fiscal.oss", payload: { fromDate: "2026-05-01", toDate: "2026-05-31" } });
      expect(oss.data.length).toBe(1);
      expect(oss.data[0].country).toBe("DE");

      const intrastat = await call({ type: "fiscal.intrastat", payload: { year: 2026, month: 5, flow: "E" } });
      expect(intrastat.data.xml).toContain('FlowCode="E"');
      expect(intrastat.data.xml).toContain("<PartnerCountry>DE</PartnerCountry>");

      const d394 = await call({ type: "fiscal.d394", payload: { year: 2026, month: 5, rectificativa: true } });
      expect(d394.data.xml).toContain('rect="1"');

      // 3. SAF-T full MasterFiles + SourceDocuments + config (`saft*`)
      const tcs = await call({ type: "saft.taxCodes.list" });
      expect(tcs.data.length).toBeGreaterThanOrEqual(5);
      await call({ type: "saft.settings.save", payload: { variant: "A", include_assets: 1 } });
      const saft = await call({ type: "fiscal.saft", payload: { fromDate: "2026-05-01", toDate: "2026-05-31", variant: "A" } });
      expect(saft.data.xml).toContain("<TaxTable>");
      expect(saft.data.xml).toContain("<SourceDocuments>");
      expect(saft.data.xml).toContain("<DocumentType>A</DocumentType>");

      // 4. Bilanț F10–F40 + formula editor (`bilant` / `bilant_exp1`)
      const f20 = await call({ type: "bilant.compute", payload: { form: "F20", year: 2026 } });
      expect(f20.data.find((r: any) => r.row_code === "01").curr_year).toBe("10000");
      const customFormula = await call({
        type: "bilant.formula.save",
        payload: { form: "F10", row_code: "99", label: "Custom Test Row", formula: "SF_D(4111)" },
      });
      await call({ type: "bilant.formula.delete", payload: { id: customFormula.data.id } });

      // 5. RO e-Transport (`etransport`)
      const uit = await call({
        type: "etransport.create",
        payload: {
          data: "2026-05-15",
          tip_operatiune: "AIC",
          partener: "BERLIN TECH GMBH",
          cui_partener: "DE123456789",
          nr_vehicul: "B99XYZ",
          greutate_bruta_kg: "1500",
          valoare_ron: "25000",
          cod_nc: "84713000",
        },
      });
      expect(uit.data.cod_uit.startsWith("UIT20260515")).toBe(true);
      expect((await call({ type: "etransport.list" })).data.length).toBe(1);
      await call({ type: "etransport.delete", payload: { id: uit.data.id } });

      // 6. D112 annexes & D205 annual (`d112`, `sal_fise`)
      const emp = await call({
        type: "employee.create",
        payload: { nume: "Ionescu", prenume: "Maria", cn: "1800101221144", salar_brut: 6000 },
      });
      await call({
        type: "payroll.run",
        payload: {
          year: 2026,
          month: 5,
          inputs: [
            {
              cod: emp.data.cod,
              nume: emp.data.nume,
              prenume: emp.data.prenume,
              cnp: emp.data.cn,
              baseSalary: 6000,
              workingDaysInMonth: 21,
              workedDays: 19,
              medicalLeaveEmployerDays: 2,
              medicalLeaveDailyBase: 250,
            },
          ],
        },
      });
      const d112 = await call({
        type: "fiscal.d112",
        payload: { year: 2026, month: 5, rectificativa: true, specialConditions: true },
      });
      expect(d112.data.issues.length).toBe(0);
      expect(d112.data.xml).toContain('d_rec="1"');
      expect(d112.data.xml).toContain("<asiguratD");

      const d205 = await call({ type: "fiscal.d205", payload: { year: 2026 } });
      expect(d205.data.rows.length).toBe(1);
      expect(d205.data.xml).toContain("<declaratie205");

      // 7. e-Factura UBL regression tests: CustomizationID, unitCode, line discounts, and CreditNote
      const ublWithCustomizationAndDiscount = `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1</cbc:CustomizationID>
  <cbc:ID>FAC-2026-042</cbc:ID>
  <cbc:IssueDate>2026-05-18</cbc:IssueDate>
  <cbc:DueDate>2026-06-17</cbc:DueDate>
  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>
  <cbc:DocumentCurrencyCode>RON</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyTaxScheme><cbc:CompanyID>RO14399840</cbc:CompanyID></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>FURNIZOR TEST &amp; CO SRL</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:InvoiceLine>
    <cbc:ID>1</cbc:ID>
    <cbc:InvoicedQuantity unitCode="KGM">10</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="RON">900.00</cbc:LineExtensionAmount>
    <cac:AllowanceCharge>
      <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
      <cbc:MultiplierFactorNumeric>10</cbc:MultiplierFactorNumeric>
      <cbc:Amount currencyID="RON">100.00</cbc:Amount>
      <cbc:BaseAmount currencyID="RON">1000.00</cbc:BaseAmount>
    </cac:AllowanceCharge>
    <cac:Item>
      <cbc:Name>Faina alba</cbc:Name>
      <cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>9</cbc:Percent></cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="RON">100.00</cbc:PriceAmount>
      <cac:AllowanceCharge>
        <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
        <cbc:Amount currencyID="RON">20.00</cbc:Amount>
        <cbc:BaseAmount currencyID="RON">120.00</cbc:BaseAmount>
      </cac:AllowanceCharge>
    </cac:Price>
  </cac:InvoiceLine>
  <cac:InvoiceLine>
    <cbc:ID>2</cbc:ID>
    <cbc:InvoicedQuantity unitCode="LTR">4</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="RON">150.00</cbc:LineExtensionAmount>
    <cac:AllowanceCharge>
      <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
      <cbc:Amount currencyID="RON">50.00</cbc:Amount>
    </cac:AllowanceCharge>
    <cac:Item>
      <cbc:Name>Ulei floarea soarelui</cbc:Name>
      <cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent></cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="RON">50.00</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine>
</Invoice>`;
      const imp2 = await call({
        type: "efactura.importXml",
        payload: { xml: ublWithCustomizationAndDiscount, default_account: "371" },
      });
      expect(imp2.data.purchase.nr_intrare).toBe("FAC-2026-042");
      expect(imp2.data.parsed.supplierName).toBe("FURNIZOR TEST & CO SRL");
      expect(imp2.data.parsed.lines.length).toBe(2);
      expect(imp2.data.parsed.lines[0].um).toBe("KG");
      expect(imp2.data.parsed.lines[0].discount_pct).toBe("10");
      expect(imp2.data.parsed.lines[1].um).toBe("L");
      expect(imp2.data.parsed.lines[1].discount_pct).toBe("25");
      // Line 1: 900 + 9% (81) = 981; Line 2: 150 + 19% (28.50) = 178.50; Total = 1159.50
      expect(imp2.data.purchase.baza_tva).toBe("1050.00");
      expect(imp2.data.purchase.tva).toBe("109.50");
      expect(imp2.data.purchase.total).toBe("1159.50");

      const creditNoteUbl = `<?xml version="1.0" encoding="UTF-8"?>
<CreditNote xmlns="urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2"
            xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"
            xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">
  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1</cbc:CustomizationID>
  <cbc:ID>CN-2026-007</cbc:ID>
  <cbc:IssueDate>2026-05-20</cbc:IssueDate>
  <cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>
  <cbc:DocumentCurrencyCode>RON</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyTaxScheme><cbc:CompanyID>RO14399840</cbc:CompanyID></cac:PartyTaxScheme>
      <cac:PartyLegalEntity><cbc:RegistrationName>FURNIZOR SPV SRL</cbc:RegistrationName></cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>
  <cac:CreditNoteLine>
    <cbc:ID>1</cbc:ID>
    <cbc:CreditedQuantity unitCode="HUR">5</cbc:CreditedQuantity>
    <cbc:LineExtensionAmount currencyID="RON">500.00</cbc:LineExtensionAmount>
    <cac:Item>
      <cbc:Name>Storno consultanta IT</cbc:Name>
      <cac:ClassifiedTaxCategory><cbc:ID>S</cbc:ID><cbc:Percent>19</cbc:Percent></cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price><cbc:PriceAmount currencyID="RON">100.00</cbc:PriceAmount></cac:Price>
  </cac:CreditNoteLine>
</CreditNote>`;
      const impCn = await call({
        type: "efactura.importXml",
        payload: { xml: creditNoteUbl, default_account: "628" },
      });
      expect(impCn.data.purchase.nr_intrare).toBe("CN-2026-007");
      expect(impCn.data.parsed.documentType).toBe("CreditNote");
      expect(impCn.data.parsed.lines.length).toBe(1);
      expect(impCn.data.parsed.lines[0].um).toBe("ORE");
      expect(impCn.data.parsed.lines[0].cantitate).toBe("-5");
      expect(impCn.data.purchase.baza_tva).toBe("-500.00");
      expect(impCn.data.purchase.tva).toBe("-95.00");
      expect(impCn.data.purchase.total).toBe("-595.00");
    } finally {
      ws.close();
    }
  });
});
