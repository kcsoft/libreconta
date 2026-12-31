import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { ReferenceRepo, nextRecno } from "@libreconta/domain-master";
import type { FiscalCompanyInfo } from "./vat-journals.ts";

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/**
 * Generate CIUS-RO UBL 2.1 XML for a validated sales invoice in `iesiri` + `ies_det`
 */
export function buildEFacturaUblXml(db: DbHandle, seller: FiscalCompanyInfo, idIesire: number): string {
  const doc = db
    .query<
      {
        id_iesire: number;
        nr_iesire: string;
        cod: string;
        denumire: string;
        data: string;
        scadent: string;
        baza_tva: string;
        tva: string;
        total: string;
        cod_valuta: string;
      },
      [number]
    >(
      `SELECT id_iesire, nr_iesire, cod, denumire, data, scadent, baza_tva, tva, total,
              COALESCE(NULLIF(TRIM(cod_valuta), ''), 'RON') as cod_valuta
       FROM iesiri WHERE id_iesire = ?`
    )
    .get(idIesire);
  if (!doc) throw new Error(`Sales invoice ${idIesire} not found`);
  const currency = xmlEscape(doc.cod_valuta || "RON");
  const refRepo = new ReferenceRepo(db);

  const buyer = db
    .query<{ denumire: string; cod_fiscal: string; adresa: string; judet: string; tara: string }, [string]>(
      `SELECT denumire, cod_fiscal, adresa, judet, tara FROM clienti WHERE cod = ?`
    )
    .get(doc.cod);

  const lines = db
    .query<
      { id_u: number; cod: string; denumire: string; um: string; cantitate: string; pret_unita: string; tva_art: string; valoare: string; tva_ded: string },
      [number]
    >(
      `SELECT id_u, cod, denumire, um, cantitate, pret_unita, tva_art, valoare, tva_ded FROM ies_det WHERE id_iesire = ? ORDER BY id_u`
    )
    .all(idIesire);

  // Group VAT subtotals by rate
  const vatGroups = new Map<string, { base: Decimal; tax: Decimal }>();
  for (const l of lines) {
    const rate = Decimal.from(l.tva_art).toFixed(2);
    const g = vatGroups.get(rate) ?? { base: Decimal.ZERO, tax: Decimal.ZERO };
    g.base = g.base.add(l.valoare);
    g.tax = g.tax.add(l.tva_ded);
    vatGroups.set(rate, g);
  }

  const out: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"`,
    `         xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2"`,
    `         xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">`,
    `  <cbc:CustomizationID>urn:cen.eu:en16931:2017#compliant#urn:efactura.mfinante.ro:CIUS-RO:1.0.1</cbc:CustomizationID>`,
    `  <cbc:ID>${xmlEscape(doc.nr_iesire)}</cbc:ID>`,
    `  <cbc:IssueDate>${doc.data}</cbc:IssueDate>`,
    `  <cbc:DueDate>${doc.scadent || doc.data}</cbc:DueDate>`,
    `  <cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>`,
    `  <cbc:DocumentCurrencyCode>${currency}</cbc:DocumentCurrencyCode>`,
    `  <cac:AccountingSupplierParty>`,
    `    <cac:Party>`,
    `      <cac:PostalAddress>`,
    `        <cbc:StreetName>${xmlEscape(seller.address)}</cbc:StreetName>`,
    `        <cbc:CityName>${xmlEscape(seller.city)}</cbc:CityName>`,
    `        <cbc:CountrySubentity>RO-${xmlEscape(seller.county)}</cbc:CountrySubentity>`,
    `        <cac:Country><cbc:IdentificationCode>${xmlEscape(seller.country ?? "RO")}</cbc:IdentificationCode></cac:Country>`,
    `      </cac:PostalAddress>`,
    `      <cac:PartyTaxScheme>`,
    `        <cbc:CompanyID>${xmlEscape(seller.cui)}</cbc:CompanyID>`,
    `        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`,
    `      </cac:PartyTaxScheme>`,
    `      <cac:PartyLegalEntity><cbc:RegistrationName>${xmlEscape(seller.name)}</cbc:RegistrationName></cac:PartyLegalEntity>`,
    `    </cac:Party>`,
    `  </cac:AccountingSupplierParty>`,
    `  <cac:AccountingCustomerParty>`,
    `    <cac:Party>`,
    `      <cac:PostalAddress>`,
    `        <cbc:StreetName>${xmlEscape(buyer?.adresa ?? "")}</cbc:StreetName>`,
    `        <cbc:CountrySubentity>RO-${xmlEscape(buyer?.judet ?? "B")}</cbc:CountrySubentity>`,
    `        <cac:Country><cbc:IdentificationCode>${xmlEscape(buyer?.tara || "RO")}</cbc:IdentificationCode></cac:Country>`,
    `      </cac:PostalAddress>`,
    `      <cac:PartyTaxScheme>`,
    `        <cbc:CompanyID>${xmlEscape(buyer?.cod_fiscal ?? "")}</cbc:CompanyID>`,
    `        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`,
    `      </cac:PartyTaxScheme>`,
    `      <cac:PartyLegalEntity><cbc:RegistrationName>${xmlEscape(buyer?.denumire ?? doc.denumire)}</cbc:RegistrationName></cac:PartyLegalEntity>`,
    `    </cac:Party>`,
    `  </cac:AccountingCustomerParty>`,
    `  <cac:TaxTotal>`,
    `    <cbc:TaxAmount currencyID="${currency}">${Decimal.from(doc.tva).toFixed(2)}</cbc:TaxAmount>`,
  ];

  for (const [rate, g] of vatGroups.entries()) {
    const cat = Number(rate) > 0 ? "S" : "E";
    out.push(
      `    <cac:TaxSubtotal>`,
      `      <cbc:TaxableAmount currencyID="${currency}">${g.base.toFixed(2)}</cbc:TaxableAmount>`,
      `      <cbc:TaxAmount currencyID="${currency}">${g.tax.toFixed(2)}</cbc:TaxAmount>`,
      `      <cac:TaxCategory>`,
      `        <cbc:ID>${cat}</cbc:ID>`,
      `        <cbc:Percent>${rate}</cbc:Percent>`,
      `        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`,
      `      </cac:TaxCategory>`,
      `    </cac:TaxSubtotal>`
    );
  }
  out.push(
    `  </cac:TaxTotal>`,
    `  <cac:LegalMonetaryTotal>`,
    `    <cbc:LineExtensionAmount currencyID="${currency}">${Decimal.from(doc.baza_tva).toFixed(2)}</cbc:LineExtensionAmount>`,
    `    <cbc:TaxExclusiveAmount currencyID="${currency}">${Decimal.from(doc.baza_tva).toFixed(2)}</cbc:TaxExclusiveAmount>`,
    `    <cbc:TaxInclusiveAmount currencyID="${currency}">${Decimal.from(doc.total).toFixed(2)}</cbc:TaxInclusiveAmount>`,
    `    <cbc:PayableAmount currencyID="${currency}">${Decimal.from(doc.total).toFixed(2)}</cbc:PayableAmount>`,
    `  </cac:LegalMonetaryTotal>`
  );

  lines.forEach((l, idx) => {
    const rate = Decimal.from(l.tva_art).toFixed(2);
    const cat = Number(rate) > 0 ? "S" : "E";
    const unitCode = xmlEscape(refRepo.resolveUneceUnitCode(l.um));
    out.push(
      `  <cac:InvoiceLine>`,
      `    <cbc:ID>${idx + 1}</cbc:ID>`,
      `    <cbc:InvoicedQuantity unitCode="${unitCode}">${Decimal.from(l.cantitate).toFixed(3)}</cbc:InvoicedQuantity>`,
      `    <cbc:LineExtensionAmount currencyID="${currency}">${Decimal.from(l.valoare).toFixed(2)}</cbc:LineExtensionAmount>`,
      `    <cac:Item>`,
      `      <cbc:Name>${xmlEscape(l.denumire)}</cbc:Name>`,
      `      <cac:ClassifiedTaxCategory>`,
      `        <cbc:ID>${cat}</cbc:ID>`,
      `        <cbc:Percent>${rate}</cbc:Percent>`,
      `        <cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme>`,
      `      </cac:ClassifiedTaxCategory>`,
      `    </cac:Item>`,
      `    <cac:Price><cbc:PriceAmount currencyID="${currency}">${Decimal.from(l.pret_unita).toFixed(4)}</cbc:PriceAmount></cac:Price>`,
      `  </cac:InvoiceLine>`
    );
  });

  out.push(`</Invoice>`);
  return out.join("\n") + "\n";
}

export interface SpvUploadResponse {
  index_incarcare: string;
  raw: string;
}

export interface SpvConfigRow {
  access_token: string;
  refresh_token: string;
  sandbox: number;
  cert_thumbprint: string;
  updated_at: string;
}

export interface EFacturaHistoryRow {
  _recno: number;
  id_u: number;
  id_factura: number;
  id_solicit: string;
  operatiune: string;
  data: string;
}

export interface ParsedUblInvoice {
  nr: string;
  documentType: "Invoice" | "CreditNote";
  issueDate: string;
  dueDate: string;
  currency: string;
  supplierName: string;
  supplierCui: string;
  lines: Array<{
    cod: string;
    denumire: string;
    um: string;
    cantitate: string;
    pret_unita: string;
    tva_art: string;
    discount_pct: string;
  }>;
}

/** Persistent ANAF SPV OAuth / Certificate configuration. */
export class SpvConfigRepo {
  constructor(private readonly db: DbHandle) {}

  get(): SpvConfigRow {
    const row = this.db.query<SpvConfigRow, []>(`SELECT * FROM spv_config WHERE id = 1`).get();
    return (
      row ?? {
        access_token: "",
        refresh_token: "",
        sandbox: 1,
        cert_thumbprint: "",
        updated_at: "",
      }
    );
  }

  save(patch: {
    access_token?: string;
    refresh_token?: string;
    sandbox?: boolean;
    cert_thumbprint?: string;
  }): SpvConfigRow {
    const cur = this.get();
    this.db
      .query(
        `INSERT INTO spv_config (id, access_token, refresh_token, sandbox, cert_thumbprint, updated_at)
         VALUES (1, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(id) DO UPDATE SET
           access_token = excluded.access_token,
           refresh_token = excluded.refresh_token,
           sandbox = excluded.sandbox,
           cert_thumbprint = excluded.cert_thumbprint,
           updated_at = datetime('now')`
      )
      .run(
        patch.access_token !== undefined ? patch.access_token.trim() : cur.access_token,
        patch.refresh_token !== undefined ? patch.refresh_token.trim() : cur.refresh_token,
        patch.sandbox !== undefined ? (patch.sandbox ? 1 : 0) : cur.sandbox,
        patch.cert_thumbprint !== undefined ? patch.cert_thumbprint.trim() : cur.cert_thumbprint
      );
    return this.get();
  }
}

/** e-Factura transmission history (`efact_ist`). */
export class EFacturaHistoryRepo {
  constructor(private readonly db: DbHandle) {}

  list(limit = 200): EFacturaHistoryRow[] {
    return this.db
      .query<EFacturaHistoryRow, [number]>(
        `SELECT _recno, id_u, id_factura, id_solicit, operatiune, data
         FROM efact_ist ORDER BY _recno DESC LIMIT ?`
      )
      .all(limit);
  }

  record(idFactura: number, idSolicit: string, operatiune: string): void {
    const rec = nextRecno(this.db, "efact_ist");
    this.db
      .query(
        `INSERT INTO efact_ist (_recno, id_u, id_factura, id_solicit, operatiune, data)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(rec, rec, idFactura, idSolicit, operatiune, new Date().toISOString().slice(0, 10));
  }
}

const UNECE_TO_RO_UM: Record<string, string> = {
  H87: "BUC",
  C62: "BUC",
  EA: "BUC",
  NAR: "BUC",
  PCE: "BUC",
  XPP: "BUC",
  KGM: "KG",
  GRM: "G",
  TNE: "TO",
  LTR: "L",
  MLT: "ML",
  MTR: "M",
  CMT: "CM",
  MMT: "MM",
  KMT: "KM",
  MTK: "MP",
  MTQ: "MC",
  HUR: "ORE",
  DAY: "ZILE",
  MON: "LUNI",
  ANN: "ANI",
  SET: "SET",
  XPK: "PAC",
  PK: "PAC",
  XBX: "CUT",
  BX: "CUT",
  XCT: "BAX",
  CT: "BAX",
  KWH: "KWH",
  MWH: "MWH",
  E48: "SERV",
  LS: "LS",
};

function decodeXmlEntities(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function mapUneceUnitCode(unitCode: string): string {
  const clean = unitCode.trim().toUpperCase();
  if (!clean) return "BUC";
  return UNECE_TO_RO_UM[clean] ?? clean;
}

/** Parse a CIUS-RO UBL 2.1 XML Invoice or CreditNote received from SPV for preview & purchase import. */
export function parseUblInvoiceXml(xml: string): ParsedUblInvoice {
  const tagWithAttrs = (src: string, name: string): { attrs: string; value: string } | null => {
    const m = src.match(
      new RegExp(`<(?:[a-zA-Z0-9_-]+:)?${name}(\\s[^>]*)?>([^<]*)</(?:[a-zA-Z0-9_-]+:)?${name}\\s*>`, "i")
    );
    if (!m) return null;
    return { attrs: m[1] ?? "", value: decodeXmlEntities((m[2] ?? "").trim()) };
  };

  const tag = (src: string, name: string): string => tagWithAttrs(src, name)?.value ?? "";

  // Strip UBLExtensions so embedded signature/extension IDs are never confused with invoice fields
  const cleanXml = xml.replace(
    /<(?:[a-zA-Z0-9_-]+:)?UBLExtensions(?:\s[^>]*)?>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?UBLExtensions\s*>/gi,
    ""
  );

  // Root-level scalar header fields appear before the first <cac:...> aggregate block in UBL 2.1
  const firstCacIdx = cleanXml.search(/<(?:[a-zA-Z0-9_-]+:)?(?:AccountingSupplierParty|AccountingCustomerParty|OrderReference|BillingReference|ContractDocumentReference|AdditionalDocumentReference|InvoicePeriod|Delivery|PaymentMeans|PaymentTerms|AllowanceCharge|TaxTotal|LegalMonetaryTotal|InvoiceLine|CreditNoteLine)\b/i);
  const headerXml = firstCacIdx > 0 ? cleanXml.slice(0, firstCacIdx) : cleanXml;

  const isCreditNoteRoot = /<(?:[a-zA-Z0-9_-]+:)?CreditNote(?:\s|>)/i.test(headerXml);
  const docTypeCode = tag(headerXml, "CreditNoteTypeCode") || tag(headerXml, "InvoiceTypeCode");
  const isCreditNote = isCreditNoteRoot || docTypeCode === "381";

  const supplierBlock =
    cleanXml.match(
      /<(?:[a-zA-Z0-9_-]+:)?AccountingSupplierParty(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?AccountingSupplierParty\s*>/i
    )?.[1] ?? "";

  const lines: ParsedUblInvoice["lines"] = [];
  const lineRe =
    /<(?:[a-zA-Z0-9_-]+:)?(InvoiceLine|CreditNoteLine)(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?\1\s*>/gi;
  let m: RegExpExecArray | null;
  let idx = 1;
  while ((m = lineRe.exec(cleanXml)) !== null) {
    const lineTag = m[1]!.toLowerCase();
    const blk = m[2]!;

    const itemBlock =
      blk.match(/<(?:[a-zA-Z0-9_-]+:)?Item(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Item\s*>/i)?.[1] ?? blk;
    const priceBlock =
      blk.match(/<(?:[a-zA-Z0-9_-]+:)?Price(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Price\s*>/i)?.[1] ?? blk;

    const name = tag(itemBlock, "Name") || `Pozitie ${idx}`;

    const qtyTag =
      (lineTag === "creditnoteline"
        ? tagWithAttrs(blk, "CreditedQuantity") ?? tagWithAttrs(blk, "InvoicedQuantity")
        : tagWithAttrs(blk, "InvoicedQuantity") ?? tagWithAttrs(blk, "CreditedQuantity")) ?? null;

    const rawQtyStr = qtyTag?.value || "1";
    const unitCode = qtyTag?.attrs.match(/\bunitCode\s*=\s*["']([^"']+)["']/i)?.[1] ?? "";
    const um = mapUneceUnitCode(unitCode);

    const rawPrice = Decimal.from(tag(priceBlock, "PriceAmount") || "0");
    const baseQtyStr = tag(priceBlock, "BaseQuantity");
    const baseQty = baseQtyStr ? Decimal.from(baseQtyStr) : Decimal.from("1");
    let unitPrice = baseQty.cmp(0) !== 0 && baseQty.cmp(1) !== 0 ? rawPrice.div(baseQty, 4) : rawPrice;

    // Parse line-level AllowanceCharge blocks (excluding Price/AllowanceCharge which is already net in PriceAmount)
    const blkWithoutPrice = blk.replace(
      /<(?:[a-zA-Z0-9_-]+:)?Price(?:\s[^>]*)?>[\s\S]*?<\/(?:[a-zA-Z0-9_-]+:)?Price\s*>/gi,
      ""
    );
    const acRe =
      /<(?:[a-zA-Z0-9_-]+:)?AllowanceCharge(?:\s[^>]*)?>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?AllowanceCharge\s*>/gi;

    let qtyDec = Decimal.from(rawQtyStr);
    const absQty = qtyDec.cmp(0) < 0 ? Decimal.ZERO.sub(qtyDec) : qtyDec;
    const gross = absQty.mul(unitPrice);

    let netDiscount = Decimal.ZERO;
    let allowanceCount = 0;
    let singleFactor: string | null = null;
    let acMatch: RegExpExecArray | null;
    while ((acMatch = acRe.exec(blkWithoutPrice)) !== null) {
      const acBlk = acMatch[1]!;
      const isCharge = tag(acBlk, "ChargeIndicator").toLowerCase() === "true";
      const amtStr = tag(acBlk, "Amount");
      const factorStr = tag(acBlk, "MultiplierFactorNumeric");
      let amt = Decimal.ZERO;
      if (amtStr) {
        amt = Decimal.from(amtStr);
      } else if (factorStr && gross.cmp(0) !== 0) {
        amt = gross.mul(Decimal.from(factorStr)).div("100", 4);
      }
      if (isCharge) {
        netDiscount = netDiscount.sub(amt);
      } else {
        netDiscount = netDiscount.add(amt);
        allowanceCount++;
        singleFactor = factorStr || null;
      }
    }

    const trimDecimalStr = (d: Decimal): string => {
      const s = d.toString();
      return s.includes(".") ? s.replace(/\.?0+$/, "") || "0" : s;
    };

    let discountPct = "0";
    if (gross.cmp(0) > 0 && netDiscount.cmp(0) > 0) {
      if (allowanceCount === 1 && singleFactor) {
        const expected = gross.mul(Decimal.from(singleFactor)).div("100", 2);
        const diff = expected.sub(netDiscount);
        const absDiff = diff.cmp(0) < 0 ? Decimal.ZERO.sub(diff) : diff;
        if (absDiff.cmp("0.01") <= 0) {
          discountPct = singleFactor;
        } else {
          discountPct = trimDecimalStr(netDiscount.mul("100").div(gross, 4));
        }
      } else {
        discountPct = trimDecimalStr(netDiscount.mul("100").div(gross, 4));
      }
    } else if (absQty.cmp(0) > 0 && netDiscount.cmp(0) < 0) {
      // Net line surcharge: fold into unit price
      unitPrice = gross.sub(netDiscount).div(absQty, 4);
    }

    // In UBL 2.1 CreditNote, CreditedQuantity is positive; negate for accounting storno
    if (isCreditNote && qtyDec.cmp(0) > 0) {
      qtyDec = Decimal.ZERO.sub(qtyDec);
    }

    const vat = tag(itemBlock, "Percent") || tag(blk, "Percent") || "19";

    lines.push({
      cod: `EF${idx++}`,
      denumire: name,
      um,
      cantitate: qtyDec.toString(),
      pret_unita: unitPrice.toString(),
      tva_art: vat,
      discount_pct: discountPct,
    });
  }

  const issueDate = tag(headerXml, "IssueDate") || tag(cleanXml, "IssueDate") || new Date().toISOString().slice(0, 10);
  const dueDate = tag(headerXml, "DueDate") || tag(cleanXml, "DueDate") || issueDate;

  return {
    nr: tag(headerXml, "ID") || tag(cleanXml, "ID") || `EF-${Date.now() % 10000}`,
    documentType: isCreditNote ? "CreditNote" : "Invoice",
    issueDate,
    dueDate,
    currency: tag(headerXml, "DocumentCurrencyCode") || tag(cleanXml, "DocumentCurrencyCode") || "RON",
    supplierName: tag(supplierBlock, "RegistrationName") || tag(supplierBlock, "Name") || "Furnizor e-Factura",
    supplierCui: tag(supplierBlock, "CompanyID") || "",
    lines,
  };
}

/**
 * ANAF SPV RO e-Factura REST Client (`api.anaf.ro/prod/FCTEL/rest/`).
 * Supports injectable `fetch` for offline unit testing and logs uploads into `efact_ist`.
 */
export class EFacturaSpvClient {
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly accessToken: string,
    options?: { sandbox?: boolean; fetchImpl?: typeof fetch }
  ) {
    this.baseUrl = options?.sandbox
      ? "https://api.anaf.ro/test/FCTEL/rest"
      : "https://api.anaf.ro/prod/FCTEL/rest";
    this.fetchImpl = options?.fetchImpl ?? fetch;
  }

  async uploadInvoice(
    cui: string,
    xml: string,
    db?: DbHandle,
    idIesire?: number
  ): Promise<SpvUploadResponse> {
    const cleanCui = cui.replace(/^RO/i, "").trim();
    const url = `${this.baseUrl}/upload?standard=UBL&cif=${encodeURIComponent(cleanCui)}`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.accessToken}`,
        "Content-Type": "application/xml",
      },
      body: xml,
    });
    const raw = await res.text();
    const match = raw.match(/index_incarcare="([^"]+)"/);
    const indexIncarcare = match?.[1] ?? "";

    if (db && idIesire !== undefined && indexIncarcare) {
      new EFacturaHistoryRepo(db).record(idIesire, indexIncarcare, "UPLOAD");
    }
    return { index_incarcare: indexIncarcare, raw };
  }

  async listMessages(cui: string, days = 30): Promise<Array<Record<string, unknown>>> {
    const cleanCui = cui.replace(/^RO/i, "").trim();
    const url = `${this.baseUrl}/listaMesajeFactura?zile=${Math.min(60, Math.max(1, days))}&cif=${encodeURIComponent(cleanCui)}`;
    const res = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    const json = (await res.json()) as { mesaje?: Array<Record<string, unknown>> };
    return json.mesaje ?? [];
  }

  async checkStatus(indexIncarcare: string): Promise<{ stare: string; id_descarcare: string; raw: string }> {
    const url = `${this.baseUrl}/stareMesaj?id_incarcare=${encodeURIComponent(indexIncarcare)}`;
    const res = await this.fetchImpl(url, {
      headers: { Authorization: `Bearer ${this.accessToken}` },
    });
    const raw = await res.text();
    const stare = raw.match(/stare="([^"]+)"/)?.[1] ?? "unknown";
    const idDescarcare = raw.match(/id_descarcare="([^"]+)"/)?.[1] ?? "";
    return { stare, id_descarcare: idDescarcare, raw };
  }
}
