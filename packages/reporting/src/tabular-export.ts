/**
 * Tabular exporters (UTF-8 BOM CSV for Romanian Excel + SpreadsheetML multi-sheet XML workbook).
 */

function csvCell(v: string | number | null | undefined): string {
  const s = v === null || v === undefined ? "" : String(v);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const lines = [headers.map(csvCell).join(",")];
  for (const r of rows) {
    lines.push(r.map(csvCell).join(","));
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}

function xmlEsc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export interface SheetData {
  name: string;
  headers: string[];
  rows: (string | number | null | undefined)[][];
}

/** Generate a multi-worksheet Excel SpreadsheetML XML workbook (opens natively in Excel, LibreOffice, Numbers). */
export function exportSpreadsheetXml(sheets: SheetData[]): string {
  const out: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<?mso-application progid="Excel.Sheet"?>`,
    `<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">`,
    `  <Styles><Style ss:ID="hdr"><Font ss:Bold="1"/></Style></Styles>`,
  ];
  for (const sh of sheets) {
    out.push(`  <Worksheet ss:Name="${xmlEsc(sh.name.slice(0, 31))}">`, `    <Table>`);
    out.push(
      `      <Row>` +
        sh.headers.map((h) => `<Cell ss:StyleID="hdr"><Data ss:Type="String">${xmlEsc(h)}</Data></Cell>`).join("") +
        `</Row>`
    );
    for (const r of sh.rows) {
      out.push(
        `      <Row>` +
          r
            .map((v) => {
              if (typeof v === "number" && Number.isFinite(v)) {
                return `<Cell><Data ss:Type="Number">${v}</Data></Cell>`;
              }
              return `<Cell><Data ss:Type="String">${xmlEsc(v === null || v === undefined ? "" : String(v))}</Data></Cell>`;
            })
            .join("") +
          `</Row>`
      );
    }
    out.push(`    </Table>`, `  </Worksheet>`);
  }
  out.push(`</Workbook>`);
  return out.join("\n") + "\n";
}
