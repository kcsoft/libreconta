import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import type { FiscalCompanyInfo } from "./vat-journals.ts";

export interface IntrastatLine {
  country: string;
  partner_cui: string;
  partner_name: string;
  invoice_count: number;
  invoiced_value_ron: string;
}

function xmlEsc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** INS Intrastat Declaration (Arrivals `A` & Dispatches `E`). */
export class IntrastatService {
  constructor(private readonly db: DbHandle) {}

  generate(
    company: FiscalCompanyInfo,
    year: number,
    month: number,
    flow: "A" | "E"
  ): { flow: "A" | "E"; lines: IntrastatLine[]; total_ron: string; xml: string } {
    const mm = String(month).padStart(2, "0");
    const ld = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const fromDate = `${year}-${mm}-01`;
    const toDate = `${year}-${mm}-${String(ld).padStart(2, "0")}`;

    const isArrival = flow === "A";
    const hdr = isArrival ? "intrari" : "iesiri";
    const partnerTbl = isArrival ? "furnizori" : "clienti";

    const raw = this.db
      .query<{ tara: string; cod_fiscal: string; denumire: string; cnt: number; baza: number }, [string, string]>(
        `SELECT UPPER(TRIM(p.tara)) as tara, TRIM(p.cod_fiscal) as cod_fiscal, p.denumire,
                COUNT(*) as cnt, SUM(COALESCE(h.baza_bani, 0)) as baza
         FROM ${hdr} h JOIN ${partnerTbl} p ON p.cod = h.cod
         WHERE h.validat = 'V' AND h.data >= ? AND h.data <= ? AND UPPER(TRIM(p.tara)) NOT IN ('', 'RO')
         GROUP BY p.cod ORDER BY tara, p.denumire`
      )
      .all(fromDate, toDate);

    let totalBani = 0;
    const lines: IntrastatLine[] = raw.map((r) => {
      totalBani += r.baza;
      return {
        country: r.tara,
        partner_cui: r.cod_fiscal,
        partner_name: r.denumire,
        invoice_count: r.cnt,
        invoiced_value_ron: Decimal.fromMinorUnits(r.baza, 2).round(0).toFixed(0),
      };
    });

    const cui = company.cui.replace(/^RO/i, "").trim();
    const xmlLines = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<InsNewDeclaration xmlns="http://www.intrastat.ro/xml/InsSchema" FlowCode="${flow}" RefPeriod="${year}-${mm}">`,
      `  <PsiDetails><VatNr>${xmlEsc(cui)}</VatNr><FirmName>${xmlEsc(company.name)}</FirmName></PsiDetails>`,
      `  <Items>`,
    ];
    lines.forEach((l, i) => {
      xmlLines.push(
        `    <Item OrderNr="${i + 1}"><PartnerCountry>${xmlEsc(l.country)}</PartnerCountry><PartnerVatNr>${xmlEsc(l.partner_cui)}</PartnerVatNr><InvoicedValue>${l.invoiced_value_ron}</InvoicedValue></Item>`
      );
    });
    xmlLines.push(`  </Items>`, `</InsNewDeclaration>`);

    return {
      flow,
      lines,
      total_ron: Decimal.fromMinorUnits(totalBani, 2).round(0).toFixed(0),
      xml: xmlLines.join("\n") + "\n",
    };
  }
}
