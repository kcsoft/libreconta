import type {
  CarteaMareRow,
  InventoryRegisterRow,
  JournalEntryRow,
  LedgerLine,
  PartnerAgingReport,
  TreasuryRegisterReport,
  TrialBalanceReport,
} from "@libreconta/domain-accounting";
import type { MonthlyPayrollRun } from "@libreconta/domain-payroll";
import type { FiscalCompanyInfo, VatJournalReport } from "@libreconta/domain-fiscal";

function esc(s: string | number): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function wrapPrintHtml(title: string, company: FiscalCompanyInfo, subtitle: string, bodyHtml: string, landscape = true): string {
  const safeLogo =
    company.logo_data_url && /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,/i.test(company.logo_data_url)
      ? `<img src="${esc(company.logo_data_url)}" alt="${esc(company.name)}" style="max-height:46px;max-width:150px;object-fit:contain;margin-right:10px;"/>`
      : "";
  const footerHtml = company.invoice_footer?.trim()
    ? `<footer style="margin-top:22px;padding-top:8px;border-top:1px solid #ccc;font-size:8pt;color:#555;white-space:pre-line;">${esc(company.invoice_footer.trim())}</footer>`
    : "";
  return `<!DOCTYPE html>
<html lang="ro">
<head>
<meta charset="UTF-8"/>
<title>${esc(title)}</title>
<style>
  @page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 10mm; }
  body { font-family: "Inter", "DejaVu Sans", Arial, sans-serif; font-size: 9pt; color: #111; margin: 0; }
  header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1.5px solid #222; padding-bottom: 6px; margin-bottom: 10px; }
  h1 { font-size: 13pt; margin: 0 0 2px 0; }
  .meta { font-size: 8.5pt; color: #444; }
  table { width: 100%; border-collapse: collapse; font-size: 8.5pt; }
  thead { display: table-header-group; }
  th, td { border: 1px solid #bbb; padding: 3px 5px; }
  th { background: #f2f4f7; text-align: left; font-weight: 600; }
  td.num, th.num { text-align: right; font-variant-numeric: tabular-nums; }
  tfoot td { font-weight: 700; background: #eef2f6; }
</style>
</head>
<body>
<header>
  <div style="display:flex;align-items:center;">
    ${safeLogo}
    <div>
      <h1>${esc(title)}</h1>
      <div class="meta">${esc(subtitle)}</div>
    </div>
  </div>
  <div class="meta" style="text-align:right">
    <strong>${esc(company.name)}</strong><br/>
    CUI: ${esc(company.cui)} | ${esc(company.address)}, ${esc(company.city)}
  </div>
</header>
${bodyHtml}
${footerHtml}
</body>
</html>
`;
}

export function renderTrialBalanceHtml(company: FiscalCompanyInfo, report: TrialBalanceReport): string {
  const rows = report.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.cont)}</td><td>${esc(l.denumire)}</td><td class="num">${l.si_d}</td><td class="num">${l.si_c}</td><td class="num">${l.rp_d}</td><td class="num">${l.rp_c}</td><td class="num">${l.rc_d}</td><td class="num">${l.rc_c}</td><td class="num">${l.ts_d}</td><td class="num">${l.ts_c}</td><td class="num">${l.sf_d}</td><td class="num">${l.sf_c}</td></tr>`
    )
    .join("\n");
  const t = report.totals;
  const body = `<table>
<thead>
  <tr><th>Cont</th><th>Denumire</th><th class="num">SI D</th><th class="num">SI C</th><th class="num">RP D</th><th class="num">RP C</th><th class="num">RC D</th><th class="num">RC C</th><th class="num">TS D</th><th class="num">TS C</th><th class="num">SF D</th><th class="num">SF C</th></tr>
</thead>
<tbody>${rows}</tbody>
<tfoot>
  <tr><td colspan="2">TOTAL (${t.balanced ? "ECHILIBRAT" : "NEECHILIBRAT"})</td><td class="num">${t.si_d}</td><td class="num">${t.si_c}</td><td class="num">${t.rp_d}</td><td class="num">${t.rp_c}</td><td class="num">${t.rc_d}</td><td class="num">${t.rc_c}</td><td class="num">${t.ts_d}</td><td class="num">${t.ts_c}</td><td class="num">${t.sf_d}</td><td class="num">${t.sf_c}</td></tr>
</tfoot>
</table>`;
  return wrapPrintHtml(
    `Balanta de Verificare (${report.syntheticOnly ? "Sintetica" : "Analitica"})`,
    company,
    `Perioada: ${report.fromDate} - ${report.toDate}`,
    body,
    true
  );
}

export function renderVatJournalHtml(company: FiscalCompanyInfo, report: VatJournalReport): string {
  const title = report.kind === "purchases" ? "Jurnal de Cumparari" : "Jurnal de Vanzari";
  const t = report.totals;
  const hasLegacy =
    Number(t.baza_19) !== 0 || Number(t.baza_9) !== 0 || Number(t.baza_5) !== 0;
  const rows = report.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.data)}</td><td>${esc(l.nr_doc)}</td><td>${esc(l.partner_name)}</td><td>${esc(l.partner_cui)}</td>` +
        `<td class="num">${l.baza_21}</td><td class="num">${l.tva_21}</td><td class="num">${l.baza_11}</td><td class="num">${l.tva_11}</td>` +
        (hasLegacy
          ? `<td class="num">${l.baza_19}</td><td class="num">${l.tva_19}</td><td class="num">${l.baza_9}</td><td class="num">${l.tva_9}</td><td class="num">${l.baza_5}</td><td class="num">${l.tva_5}</td>`
          : "") +
        `<td class="num">${l.scutit_0}</td><td class="num">${l.total}</td></tr>`
    )
    .join("\n");
  const legacyHeaders = hasLegacy
    ? `<th class="num">Baza 19%</th><th class="num">TVA 19%</th><th class="num">Baza 9%</th><th class="num">TVA 9%</th><th class="num">Baza 5%</th><th class="num">TVA 5%</th>`
    : "";
  const legacyTotals = hasLegacy
    ? `<td class="num">${t.baza_19}</td><td class="num">${t.tva_19}</td><td class="num">${t.baza_9}</td><td class="num">${t.tva_9}</td><td class="num">${t.baza_5}</td><td class="num">${t.tva_5}</td>`
    : "";
  const body = `<table>
<thead>
  <tr><th>Data</th><th>Nr. Doc</th><th>Partener</th><th>CUI</th><th class="num">Baza 21%</th><th class="num">TVA 21%</th><th class="num">Baza 11%</th><th class="num">TVA 11%</th>${legacyHeaders}<th class="num">Scutit 0%</th><th class="num">Total</th></tr>
</thead>
<tbody>${rows}</tbody>
<tfoot>
  <tr><td colspan="4">TOTAL</td><td class="num">${t.baza_21}</td><td class="num">${t.tva_21}</td><td class="num">${t.baza_11}</td><td class="num">${t.tva_11}</td>${legacyTotals}<td class="num">${t.scutit_0}</td><td class="num">${t.total}</td></tr>
</tfoot>
</table>`;
  return wrapPrintHtml(title, company, `Perioada: ${report.fromDate} - ${report.toDate}`, body, true);
}

export function renderPayrollSheetHtml(company: FiscalCompanyInfo, run: MonthlyPayrollRun): string {
  const rows = run.payslips
    .map(
      (p) =>
        `<tr><td>${esc(p.cod)}</td><td>${esc(p.nume)} ${esc(p.prenume)}</td><td>${esc(p.cnp)}</td><td class="num">${p.brut}</td><td class="num">${p.cas}</td><td class="num">${p.cass}</td><td class="num">${p.ded_pers}</td><td class="num">${p.impozit}</td><td class="num">${p.net}</td><td class="num">${p.avans}</td><td class="num">${p.rest_plata}</td><td class="num">${p.cam}</td></tr>`
    )
    .join("\n");
  const t = run.totals;
  const body = `<table>
<thead>
  <tr><th>Cod</th><th>Salariat</th><th>CNP</th><th class="num">Brut</th><th class="num">CAS 25%</th><th class="num">CASS 10%</th><th class="num">Ded. Pers</th><th class="num">Impozit 10%</th><th class="num">Net</th><th class="num">Avans</th><th class="num">Rest Plata</th><th class="num">CAM 2.25%</th></tr>
</thead>
<tbody>${rows}</tbody>
<tfoot>
  <tr><td colspan="3">TOTAL</td><td class="num">${t.brut}</td><td class="num">${t.cas}</td><td class="num">${t.cass}</td><td class="num">-</td><td class="num">${t.impozit}</td><td class="num">${t.net}</td><td class="num">${t.avans}</td><td class="num">${t.rest_plata}</td><td class="num">${t.cam}</td></tr>
</tfoot>
</table>`;
  return wrapPrintHtml(
    "Stat de Salarii",
    company,
    `Luna ${String(run.month).padStart(2, "0")}/${run.year}`,
    body,
    true
  );
}

export function renderAccountLedgerHtml(
  company: FiscalCompanyInfo,
  cont: string,
  fromDate: string,
  toDate: string,
  lines: LedgerLine[]
): string {
  const rows = lines
    .map(
      (l) =>
        `<tr><td>${esc(l.data)}</td><td>${esc(l.fel_d)} ${esc(l.ndp)}</td><td>${esc(l.explicatie)}</td><td>${esc(l.corespondent)}</td><td class="num">${l.debit}</td><td class="num">${l.credit}</td><td class="num">${l.sold_d}</td><td class="num">${l.sold_c}</td></tr>`
    )
    .join("\n");
  const body = `<table>
<thead>
  <tr><th>Data</th><th>Document</th><th>Explicatie</th><th>Corespondent</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Sold D</th><th class="num">Sold C</th></tr>
</thead>
<tbody>${rows}</tbody>
</table>`;
  return wrapPrintHtml(`Fisa de Cont — ${cont}`, company, `Perioada: ${fromDate} - ${toDate}`, body, false);
}

/** Daily Cash / Bank Register (`casa1` / `casa_val`) printable A4 report. */
export function renderCashRegisterHtml(company: FiscalCompanyInfo, report: TreasuryRegisterReport): string {
  const isCash = report.account.startsWith("531");
  const title = isCash ? `Registru de Casa — Cont ${report.account}` : `Registru de Banca — Cont ${report.account}`;
  const rows = report.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.data)}</td><td>${esc(l.fel_d)} ${esc(l.ndp)}</td><td>${esc(l.explicatie)}</td><td>${esc(l.corespondent)}</td><td class="num">${l.incasari}</td><td class="num">${l.plati}</td><td class="num">${l.sold}</td></tr>`
    )
    .join("\n");
  const body = `
<p><strong>Sold inițial:</strong> ${esc(report.opening_balance)} RON</p>
<table>
<thead>
  <tr><th>Data</th><th>Document</th><th>Explicație</th><th>Cont coresp.</th><th class="num">Încasări</th><th class="num">Plăți</th><th class="num">Sold</th></tr>
</thead>
<tbody>${rows}</tbody>
<tfoot>
  <tr><td colspan="4">TOTAL / SOLD FINAL</td><td class="num">${report.total_incasari}</td><td class="num">${report.total_plati}</td><td class="num">${report.closing_balance}</td></tr>
</tfoot>
</table>`;
  return wrapPrintHtml(title, company, `Perioada: ${report.fromDate} - ${report.toDate}`, body, false);
}

/** Partner Balance Confirmation Statement (`fur_sit` — Extras de cont / Confirmare sold). */
export function renderPartnerConfirmationHtml(
  company: FiscalCompanyInfo,
  report: PartnerAgingReport,
  partnerName?: string
): string {
  const roleLabel = report.kind === "supplier" ? "Furnizor" : "Client";
  const rows = report.invoices
    .map(
      (inv) =>
        `<tr><td>${esc(inv.partner_name)}</td><td>${esc(inv.nr)}</td><td>${esc(inv.data)}</td><td>${esc(inv.scadent)}</td><td class="num">${inv.total}</td><td class="num">${inv.neachitat}</td><td class="num">${inv.days_overdue}</td></tr>`
    )
    .join("\n");
  const body = `
<p>Confirmăm prin prezentul extras de cont soldul neachitat la data de <strong>${esc(report.asOfDate)}</strong>${partnerName ? ` pentru ${roleLabel.toLowerCase()}ul <strong>${esc(partnerName)}</strong>` : ""}:</p>
<table>
<thead>
  <tr><th>${roleLabel}</th><th>Nr. Factură</th><th>Data</th><th>Scadență</th><th class="num">Total</th><th class="num">Rest de plată</th><th class="num">Zile întârziere</th></tr>
</thead>
<tbody>${rows}</tbody>
<tfoot>
  <tr><td colspan="5">TOTAL SOLD NEACHITAT</td><td class="num">${report.totals.total_unpaid}</td><td></td></tr>
</tfoot>
</table>
<div style="display:flex;justify-content:space-between;margin-top:28px;">
  <div><strong>Întocmit,</strong><br/>${esc(company.name)}</div>
  <div><strong>Confirmat sold,</strong><br/>Semnătura și ștampila partenerului</div>
</div>`;
  return wrapPrintHtml(
    `Extras de Cont / Confirmare Sold (${roleLabel})`,
    company,
    `La data: ${report.asOfDate}`,
    body,
    false
  );
}

export interface PrintableDocumentLine {
  cod: string;
  denumire: string;
  um: string;
  cantitate: string;
  pret_unita: string;
  tva_art: string;
  valoare: string;
  tva: string;
  cont?: string;
}

export interface PrintableDocumentData {
  kind: "invoice" | "nir";
  nr: string;
  nr_nir?: string;
  data: string;
  scadent?: string;
  partner_name: string;
  partner_cui?: string;
  partner_address?: string;
  currency?: string;
  baza: string;
  tva: string;
  total: string;
  lines: PrintableDocumentLine[];
}

/** Printable A4 Sales Invoice (`tip`) or Goods Receipt Note / NIR (`tip_data_nir`). */
export function renderDocumentHtml(company: FiscalCompanyInfo, doc: PrintableDocumentData): string {
  const isNir = doc.kind === "nir";
  const title = isNir ? `Notă de Intrare Recepție (NIR ${doc.nr_nir || doc.nr})` : `FACTURĂ FISCALĂ nr. ${doc.nr}`;
  const rows = doc.lines
    .map(
      (l, i) =>
        `<tr><td class="num">${i + 1}</td><td>${esc(l.cod)}</td><td>${esc(l.denumire)}</td><td>${esc(l.um)}</td><td class="num">${l.cantitate}</td><td class="num">${l.pret_unita}</td><td class="num">${l.tva_art}%</td><td class="num">${l.valoare}</td><td class="num">${l.tva}</td></tr>`
    )
    .join("\n");
  const partyBlock = `
<div style="display:flex;justify-content:space-between;margin-bottom:12px;gap:16px;">
  <div style="flex:1;border:1px solid #ccc;padding:8px;">
    <strong>${isNir ? "Furnizor" : "Furnizor (Emitent)"}:</strong><br/>
    ${isNir ? esc(doc.partner_name) : esc(company.name)}<br/>
    CUI: ${isNir ? esc(doc.partner_cui || "-") : esc(company.cui)}<br/>
    ${isNir ? esc(doc.partner_address || "") : `${esc(company.address)}, ${esc(company.city)}`}
  </div>
  <div style="flex:1;border:1px solid #ccc;padding:8px;">
    <strong>${isNir ? "Unitate receptoare" : "Client (Cumpărător)"}:</strong><br/>
    ${isNir ? esc(company.name) : esc(doc.partner_name)}<br/>
    CUI: ${isNir ? esc(company.cui) : esc(doc.partner_cui || "-")}<br/>
    ${isNir ? `${esc(company.address)}, ${esc(company.city)}` : esc(doc.partner_address || "")}
  </div>
</div>`;
  const body = `
${partyBlock}
<table>
<thead>
  <tr><th class="num">#</th><th>Cod</th><th>Denumire produs / serviciu</th><th>UM</th><th class="num">Cant.</th><th class="num">Preț unit.</th><th class="num">TVA %</th><th class="num">Valoare</th><th class="num">TVA</th></tr>
</thead>
<tbody>${rows}</tbody>
<tfoot>
  <tr><td colspan="7">TOTAL (${esc(doc.currency || "RON")}) — Bază: ${esc(doc.baza)} | TVA: ${esc(doc.tva)}</td><td colspan="2" class="num">${esc(doc.total)}</td></tr>
</tfoot>
</table>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>${isNir ? "Comisia de recepție" : "Întocmit"}:</strong> ___________________</div>
  <div><strong>${isNir ? "Gestionar" : "Primit"}:</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(
    title,
    company,
    `Data: ${doc.data}${doc.scadent ? ` | Scadență: ${doc.scadent}` : ""} | Factură: ${doc.nr}`,
    body,
    false
  );
}

/** Printable Accounting Note for one or more journal entries. */
export function renderAccountingNoteHtml(
  company: FiscalCompanyInfo,
  idNota: number,
  entries: JournalEntryRow[]
): string {
  const first = entries[0];
  let total = 0;
  const rows = entries
    .map((e, i) => {
      total += Number(e.suma) || 0;
      return `<tr><td class="num">${i + 1}</td><td>${esc(e.data)}</td><td>${esc(e.fel_d)} ${esc(e.ndp)}</td><td><strong>${esc(e.cont_d)}</strong></td><td><strong>${esc(e.cont_c)}</strong></td><td class="num">${e.suma}</td><td>${esc(e.explicatie)}</td></tr>`;
    })
    .join("\n");
  const body = `<table>
<thead>
  <tr><th class="num">#</th><th>Data</th><th>Document</th><th>Cont Debit</th><th>Cont Credit</th><th class="num">Sumă (RON)</th><th>Explicație</th></tr>
</thead>
<tbody>${rows}</tbody>
<tfoot>
  <tr><td colspan="5">TOTAL NOTĂ CONTABILĂ #${idNota}</td><td class="num">${total.toFixed(2)}</td><td></td></tr>
</tfoot>
</table>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>Întocmit:</strong> ___________________</div>
  <div><strong>Verificat:</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(
    `Notă Contabilă #${idNota}`,
    company,
    `Data: ${first?.data ?? "-"} | Document: ${first?.fel_d ?? "NC"} ${first?.ndp ?? ""}`,
    body,
    false
  );
}

/** Printable Cash / Bank Voucher (`CH` Chitanță, `DP` Dispoziție de Plată, `DI` Dispoziție de Încasare, `OP`). */
export function renderVoucherHtml(
  company: FiscalCompanyInfo,
  voucher: {
    type: "CH" | "DP" | "DI" | "OP";
    nr: string;
    data: string;
    partner: string;
    suma: string;
    currency?: string;
    explicatie: string;
    cont_d?: string;
    cont_c?: string;
  }
): string {
  const titles: Record<string, string> = {
    CH: `CHITANȚĂ nr. ${voucher.nr}`,
    DP: `DISPOZIȚIE DE PLATĂ CĂTRE CASIERIE nr. ${voucher.nr}`,
    DI: `DISPOZIȚIE DE ÎNCASARE CĂTRE CASIERIE nr. ${voucher.nr}`,
    OP: `ORDIN DE PLATĂ nr. ${voucher.nr}`,
  };
  const body = `
<div style="border:1.5px solid #222;padding:14px;display:grid;gap:10px;">
  <div><strong>Data:</strong> ${esc(voucher.data)}</div>
  <div><strong>Beneficiar / Partener:</strong> ${esc(voucher.partner || "-")}</div>
  <div><strong>Suma:</strong> <span style="font-size:12pt;font-weight:700;">${esc(voucher.suma)} ${esc(voucher.currency || "RON")}</span></div>
  <div><strong>Reprezentând:</strong> ${esc(voucher.explicatie)}</div>
  ${voucher.cont_d && voucher.cont_c ? `<div><strong>Contare:</strong> ${esc(voucher.cont_d)} = ${esc(voucher.cont_c)}</div>` : ""}
  <div style="display:flex;justify-content:space-between;margin-top:20px;">
    <div><strong>Casier / Întocmit:</strong> ___________________</div>
    <div><strong>Semnătura de primire:</strong> ___________________</div>
  </div>
</div>`;
  return wrapPrintHtml(titles[voucher.type] ?? voucher.type, company, `Document ${voucher.type} ${voucher.nr}`, body, false);
}

/** Batch date-range document print. */
export function renderBatchDocumentsHtml(
  company: FiscalCompanyInfo,
  title: string,
  fromDate: string,
  toDate: string,
  docs: PrintableDocumentData[]
): string {
  const sections = docs
    .map(
      (d) =>
        `<section style="page-break-after:always;margin-bottom:24px;">
          <h2 style="font-size:11pt;margin:0 0 6px;">${d.kind === "nir" ? `NIR ${esc(d.nr_nir || d.nr)}` : `Factură ${esc(d.nr)}`} — ${esc(d.data)} (${esc(d.partner_name)})</h2>
          <table>
            <thead><tr><th>Cod</th><th>Denumire</th><th>UM</th><th class="num">Cant.</th><th class="num">Preț</th><th class="num">Valoare</th><th class="num">TVA</th></tr></thead>
            <tbody>${d.lines.map((l) => `<tr><td>${esc(l.cod)}</td><td>${esc(l.denumire)}</td><td>${esc(l.um)}</td><td class="num">${l.cantitate}</td><td class="num">${l.pret_unita}</td><td class="num">${l.valoare}</td><td class="num">${l.tva}</td></tr>`).join("")}</tbody>
            <tfoot><tr><td colspan="5">TOTAL</td><td class="num">${esc(d.baza)}</td><td class="num">${esc(d.tva)} (Total: ${esc(d.total)})</td></tr></tfoot>
          </table>
        </section>`
    )
    .join("\n");
  return wrapPrintHtml(
    title,
    company,
    `Interval: ${fromDate} - ${toDate} (${docs.length} documente)`,
    sections || "<p>Nu există documente în intervalul selectat.</p>",
    false
  );
}

/** Cartea Mare printable A4 report. */
export function renderCarteaMareHtml(
  company: FiscalCompanyInfo,
  fromDate: string,
  toDate: string,
  rows: CarteaMareRow[]
): string {
  const bodyRows = rows
    .map(
      (r) =>
        `<tr><td><strong>${esc(r.cont)}</strong></td><td>${esc(r.denumire)}</td><td class="num">${r.si_d}</td><td class="num">${r.si_c}</td><td class="num">${r.rulaj_d}</td><td class="num">${r.rulaj_c}</td><td class="num">${r.sf_d}</td><td class="num">${r.sf_c}</td><td>${esc(r.corespondenti_debit)}</td><td>${esc(r.corespondenti_credit)}</td></tr>`
    )
    .join("\n");
  const body = `<table>
<thead>
  <tr><th>Cont</th><th>Denumire</th><th class="num">SI D</th><th class="num">SI C</th><th class="num">Rulaj D</th><th class="num">Rulaj C</th><th class="num">SF D</th><th class="num">SF C</th><th>Coresp. Debit</th><th>Coresp. Credit</th></tr>
</thead>
<tbody>${bodyRows}</tbody>
</table>`;
  return wrapPrintHtml("CARTEA MARE", company, `Perioada: ${fromDate} - ${toDate}`, body, true);
}

/** Registrul Inventar printable A4 statutory report. */
export function renderInventoryRegisterHtml(
  company: FiscalCompanyInfo,
  data: { asOfDate: string; rows: InventoryRegisterRow[]; total_activ: string; total_pasiv: string }
): string {
  const bodyRows = data.rows
    .map(
      (r) =>
        `<tr><td>${esc(r.clasa)}</td><td><strong>${esc(r.cont)}</strong></td><td>${esc(r.denumire)}</td><td>${esc(r.tip)}</td><td class="num">${r.valoare_contabila}</td><td class="num">${r.valoare_inventar}</td><td class="num">${r.diferenta}</td></tr>`
    )
    .join("\n");
  const body = `<table>
<thead>
  <tr><th>Clasă / Element patrimonial</th><th>Cont</th><th>Denumire</th><th>Tip</th><th class="num">Val. contabilă</th><th class="num">Val. inventar</th><th class="num">Diferență</th></tr>
</thead>
<tbody>${bodyRows}</tbody>
<tfoot>
  <tr><td colspan="4">TOTAL ACTIV: ${esc(data.total_activ)} RON | TOTAL PASIV: ${esc(data.total_pasiv)} RON</td><td colspan="3"></td></tr>
</tfoot>
</table>`;
  return wrapPrintHtml("REGISTRUL INVENTAR", company, `La data: ${data.asOfDate}`, body, true);
}

/** Multi-account batch ledger print. */
export function renderMultiAccountLedgerHtml(
  company: FiscalCompanyInfo,
  fromDate: string,
  toDate: string,
  sheets: Array<{ cont: string; lines: LedgerLine[] }>
): string {
  const sections = sheets
    .map(
      (s) =>
        `<section style="page-break-after:always;margin-bottom:20px;">
          <h2 style="font-size:11pt;margin:0 0 6px;">Fișă cont ${esc(s.cont)} (${fromDate} – ${toDate})</h2>
          <table>
            <thead><tr><th>Data</th><th>Doc</th><th>Explicație</th><th>Coresp.</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Sold D</th><th class="num">Sold C</th></tr></thead>
            <tbody>${s.lines.map((l) => `<tr><td>${esc(l.data)}</td><td>${esc(l.fel_d)} ${esc(l.ndp)}</td><td>${esc(l.explicatie)}</td><td>${esc(l.corespondent)}</td><td class="num">${l.debit}</td><td class="num">${l.credit}</td><td class="num">${l.sold_d}</td><td class="num">${l.sold_c}</td></tr>`).join("")}</tbody>
          </table>
        </section>`
    )
    .join("\n");
  return wrapPrintHtml("Fișe de Cont (Lot)", company, `Perioada: ${fromDate} - ${toDate} (${sheets.length} conturi)`, sections, false);
}

/** Printable ANAF Tax Declaration summary (D100, D101, D094, D392, D700, D177, D710). */
export function renderTaxDeclarationHtml(
  company: FiscalCompanyInfo,
  decl: {
    form: string;
    title: string;
    periodLabel: string;
    rows: Array<{ label: string; value: string }>;
  }
): string {
  const bodyRows = decl.rows
    .map((r) => `<tr><td>${esc(r.label)}</td><td class="num"><strong>${esc(r.value)}</strong></td></tr>`)
    .join("\n");
  const body = `<table>
<thead><tr><th>Indicator / Obligație fiscală</th><th class="num">Valoare (RON)</th></tr></thead>
<tbody>${bodyRows}</tbody>
</table>`;
  return wrapPrintHtml(`Declarația ${decl.form} — ${decl.title}`, company, `Perioada: ${decl.periodLabel}`, body, false);
}

/** Printable shelf / barcode labels. */
export function renderLabelsHtml(
  company: FiscalCompanyInfo,
  items: Array<{ cod: string; denumire: string; pret: string; um?: string; barcode?: string; copies?: number }>
): string {
  const cards: string[] = [];
  for (const it of items) {
    const n = Math.max(1, Math.min(50, it.copies ?? 1));
    for (let i = 0; i < n; i++) {
      cards.push(
        `<div style="border:1px solid #333;padding:8px;border-radius:4px;page-break-inside:avoid;">
          <div style="font-size:8pt;color:#555;">${esc(company.name)}</div>
          <div style="font-size:10pt;font-weight:700;margin:4px 0;">${esc(it.denumire)}</div>
          <div style="font-size:14pt;font-weight:700;text-align:right;">${esc(it.pret)} RON / ${esc(it.um || "BUC")}</div>
          <div style="font-family:monospace;font-size:9pt;letter-spacing:2px;margin-top:4px;border-top:1px dashed #999;padding-top:4px;">*${esc(it.barcode || it.cod)}*</div>
        </div>`
      );
    }
  }
  const body = `<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">${cards.join("\n")}</div>`;
  return wrapPrintHtml("Etichete Preț / Cod de Bare", company, `${cards.length} etichete`, body, false);
}

/** Printable Income Certificate. */
export function renderIncomeCertificateHtml(
  company: FiscalCompanyInfo,
  data: {
    emp_cod: string;
    nume: string;
    prenume: string;
    cnp: string;
    months: Array<{ period: string; brut: string; cas: string; cass: string; impozit: string; net: string; zile_cm: number }>;
    total_brut: string;
    total_net: string;
  }
): string {
  const rows = data.months
    .map(
      (m) =>
        `<tr><td>${esc(m.period)}</td><td class="num">${m.brut}</td><td class="num">${m.cas}</td><td class="num">${m.cass}</td><td class="num">${m.impozit}</td><td class="num"><strong>${m.net}</strong></td></tr>`
    )
    .join("\n");
  const body = `<p>Prin prezenta se adeverește că dl./dna. <strong>${esc(data.nume)} ${esc(data.prenume)}</strong>, CNP <strong>${esc(data.cnp)}</strong>, este angajat(ă) al(a) societății <strong>${esc(company.name)}</strong> (CUI ${esc(company.cui)}) și a realizat următoarele venituri salariale:</p>
<table>
  <thead><tr><th>Luna</th><th class="num">Brut</th><th class="num">CAS 25%</th><th class="num">CASS 10%</th><th class="num">Impozit 10%</th><th class="num">Net</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="6">Nu există state de plată înregistrate.</td></tr>'}</tbody>
  <tfoot><tr><td>TOTAL</td><td class="num">${esc(data.total_brut)}</td><td colspan="3"></td><td class="num">${esc(data.total_net)}</td></tr></tfoot>
</table>
<p style="margin-top:24px;">Eliberată spre a-i servi la medic / bancă / organe abilitate.</p>`;
  return wrapPrintHtml("ADEVERINȚĂ DE VENIT", company, `${data.nume} ${data.prenume} (${data.cnp})`, body, false);
}

/** Individual Employee Payslips (*Fluturași de salariu*). */
export function renderPayslipsHtml(company: FiscalCompanyInfo, run: MonthlyPayrollRun, empCod?: string): string {
  const list = empCod ? run.payslips.filter((p) => p.cod === empCod) : run.payslips;
  const period = `${String(run.month).padStart(2, "0")}/${run.year}`;
  const cards = list.map(
    (p) => `
<section style="border:1.5px solid #222;padding:10px;margin-bottom:14px;page-break-inside:avoid;">
  <div style="display:flex;justify-content:space-between;border-bottom:1px solid #aaa;padding-bottom:4px;margin-bottom:8px;">
    <div><strong>FLUTURAȘ DE SALARIU — ${esc(period)}</strong></div>
    <div><strong>${esc(p.nume)} ${esc(p.prenume)}</strong> (Cod: ${esc(p.cod)} | CNP: ${esc(p.cnp)})</div>
  </div>
  <table>
    <tbody>
      <tr><td>Salariu Brut realizat</td><td class="num"><strong>${p.brut} RON</strong></td><td>CAS (25%)</td><td class="num">${p.cas} RON</td></tr>
      <tr><td>Deducere personală</td><td class="num">${p.ded_pers} RON</td><td>CASS (10%)</td><td class="num">${p.cass} RON</td></tr>
      <tr><td>Impozit pe venit (10%)</td><td class="num">${p.impozit} RON</td><td>Avans acordat</td><td class="num">${p.avans} RON</td></tr>
      <tr><td><strong>Salariu NET</strong></td><td class="num"><strong>${p.net} RON</strong></td><td><strong>REST DE PLATĂ</strong></td><td class="num"><strong>${p.rest_plata} RON</strong></td></tr>
    </tbody>
  </table>
  <div style="display:flex;justify-content:space-between;margin-top:10px;font-size:8pt;color:#444;">
    <span>Contribuție angajator CAM (2.25%): ${p.cam} RON</span>
    <span>Semnătură primire: ______________________</span>
  </div>
</section>`
  );
  return wrapPrintHtml(
    "Fluturași de Salariu",
    company,
    `Luna ${period} (${list.length} salariați)`,
    cards.join("\n") || "<p>Nu există fluturași pentru selecția curentă.</p>",
    false
  );
}

/** FNUASS Medical Leave Reimbursement Claim + Centralizator (lines J1–J6). */
export function renderFnuassClaimHtml(
  company: FiscalCompanyInfo,
  data: {
    year: number;
    month: number;
    leaves: Array<{
      emp_cod: string;
      emp_name: string;
      cnp: string;
      certificat_nr: string;
      cod_indemnizatie: string;
      data_start: string;
      data_end: string;
      zile: number;
      suma_angajator: string;
      suma_fnuass: string;
    }>;
    total_angajator: string;
    total_fnuass: string;
  }
): string {
  const period = `${String(data.month).padStart(2, "0")}/${data.year}`;
  const rows = data.leaves
    .map(
      (l, i) =>
        `<tr><td class="num">${i + 1}</td><td>${esc(l.emp_name)}</td><td>${esc(l.cnp)}</td><td>${esc(l.certificat_nr || "-")}</td><td>${esc(l.cod_indemnizatie)}</td><td>${esc(l.data_start)} – ${esc(l.data_end)}</td><td class="num">${l.zile}</td><td class="num">${l.suma_angajator}</td><td class="num"><strong>${l.suma_fnuass}</strong></td></tr>`
    )
    .join("\n");
  const body = `
<p>Către: <strong>Casa de Asigurări de Sănătate (CAS)</strong></p>
<p>Subscrisa <strong>${esc(company.name)}</strong>, CUI <strong>${esc(company.cui)}</strong>, cu sediul în ${esc(company.address)}, ${esc(company.city)}, cont IBAN <strong>${esc(company.iban || "_________________________")}</strong>, solicităm restituirea sumei de <strong>${esc(data.total_fnuass)} RON</strong> reprezentând indemnizații de asigurări sociale de sănătate suportate din FNUASS pentru luna <strong>${esc(period)}</strong>, conform centralizatorului de mai jos:</p>
<h3 style="font-size:10pt;margin:10px 0 4px;">Centralizator certificate de concediu medical (Anexa J1–J6)</h3>
<table>
  <thead>
    <tr><th class="num">#</th><th>Salariat</th><th>CNP</th><th>Nr. Certificat</th><th>Cod Ind.</th><th>Perioadă</th><th class="num">Zile</th><th class="num">Suportat Angajator</th><th class="num">Suportat FNUASS</th></tr>
  </thead>
  <tbody>${rows || '<tr><td colspan="9">Nu există concedii medicale înregistrate în această lună.</td></tr>'}</tbody>
  <tfoot>
    <tr><td colspan="7">TOTAL</td><td class="num">${esc(data.total_angajator)}</td><td class="num">${esc(data.total_fnuass)}</td></tr>
  </tfoot>
</table>
<div style="display:flex;justify-content:space-between;margin-top:26px;">
  <div><strong>Administrator / Reprezentant legal,</strong><br/>${esc(company.name)}</div>
  <div><strong>Întocmit,</strong><br/>_______________________</div>
</div>`;
  return wrapPrintHtml("CERERE DE RESTITUIRE FNUASS & CENTRALIZATOR CM", company, `Perioada: ${period}`, body, false);
}

/** Stock Card (*Fișa de magazie*) printable A4 report. */
export function renderStockCardHtml(
  company: FiscalCompanyInfo,
  data: {
    cod_art: string;
    gestiune?: string;
    fromDate: string;
    toDate: string;
    rows: Array<{
      data: string;
      tip_doc: string;
      nr_doc: string;
      gestiune: string;
      intrari_qty: string;
      iesiri_qty: string;
      pret: string;
      valoare: string;
      stoc_qty: string;
    }>;
  }
): string {
  const rows = data.rows
    .map(
      (r) =>
        `<tr><td>${esc(r.data)}</td><td>${esc(r.tip_doc)}</td><td>${esc(r.nr_doc)}</td><td>${esc(r.gestiune)}</td><td class="num">${r.intrari_qty}</td><td class="num">${r.iesiri_qty}</td><td class="num">${r.pret}</td><td class="num">${r.valoare}</td><td class="num"><strong>${r.stoc_qty}</strong></td></tr>`
    )
    .join("\n");
  const body = `<table>
  <thead>
    <tr><th>Data</th><th>Tip</th><th>Nr. Doc</th><th>Gestiune</th><th class="num">Intrări</th><th class="num">Ieșiri</th><th class="num">Preț</th><th class="num">Valoare</th><th class="num">Stoc</th></tr>
  </thead>
  <tbody>${rows || '<tr><td colspan="9">Nu există mișcări în intervalul selectat.</td></tr>'}</tbody>
</table>`;
  return wrapPrintHtml(
    `FIȘA DE MAGAZIE — ${data.cod_art}`,
    company,
    `Gestiune: ${data.gestiune || "Toate"} | Perioada: ${data.fromDate} – ${data.toDate}`,
    body,
    false
  );
}

/** Warehouse Report (*Raport de gestiune*) printable A4 report. */
export function renderWarehouseReportHtml(
  company: FiscalCompanyInfo,
  data: {
    gestiune: string;
    fromDate: string;
    toDate: string;
    sold_initial: string;
    total_intrari: string;
    total_iesiri: string;
    sold_final: string;
    lines: Array<{ data: string; tip_doc: string; nr_doc: string; cod_art: string; intrare_val: string; iesire_val: string }>;
  }
): string {
  const rows = data.lines
    .map(
      (l) =>
        `<tr><td>${esc(l.data)}</td><td>${esc(l.tip_doc)}</td><td>${esc(l.nr_doc)}</td><td>${esc(l.cod_art)}</td><td class="num">${l.intrare_val}</td><td class="num">${l.iesire_val}</td></tr>`
    )
    .join("\n");
  const body = `
<p><strong>Sold inițial:</strong> ${esc(data.sold_initial)} RON &nbsp;|&nbsp; <strong>Total intrări:</strong> ${esc(data.total_intrari)} RON &nbsp;|&nbsp; <strong>Total ieșiri:</strong> ${esc(data.total_iesiri)} RON &nbsp;|&nbsp; <strong>Sold final:</strong> ${esc(data.sold_final)} RON</p>
<table>
  <thead><tr><th>Data</th><th>Tip</th><th>Nr. Document</th><th>Articol</th><th class="num">Intrare (RON)</th><th class="num">Ieșire (RON)</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="6">Nu există mișcări în interval.</td></tr>'}</tbody>
  <tfoot><tr><td colspan="4">TOTAL</td><td class="num">${esc(data.total_intrari)}</td><td class="num">${esc(data.total_iesiri)}</td></tr></tfoot>
</table>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>Gestionar:</strong> ___________________</div>
  <div><strong>Contabilitate:</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(`RAPORT DE GESTIUNE — ${data.gestiune}`, company, `Perioada: ${data.fromDate} – ${data.toDate}`, body, false);
}

/** Physical Inventory Sheet (*Listă de inventariere*) printable A4 report. */
export function renderPhysicalInventoryHtml(
  company: FiscalCompanyInfo,
  data: {
    data: string;
    gestiune?: string;
    rows: Array<{
      gestiune: string;
      cod_art: string;
      denumire: string;
      stoc_scriptic: string;
      stoc_faptic: string;
      diferenta: string;
      pret_unitar: string;
      valoare_dif: string;
    }>;
  }
): string {
  const rows = data.rows
    .map(
      (r, i) =>
        `<tr><td class="num">${i + 1}</td><td>${esc(r.gestiune)}</td><td>${esc(r.cod_art)}</td><td>${esc(r.denumire)}</td><td class="num">${r.stoc_scriptic}</td><td class="num">${r.stoc_faptic}</td><td class="num">${r.diferenta}</td><td class="num">${r.pret_unitar}</td><td class="num">${r.valoare_dif}</td></tr>`
    )
    .join("\n");
  const body = `<table>
  <thead>
    <tr><th class="num">#</th><th>Gestiune</th><th>Cod</th><th>Denumire articol</th><th class="num">Scriptic</th><th class="num">Faptic</th><th class="num">Diferență</th><th class="num">Preț</th><th class="num">Val. Dif.</th></tr>
  </thead>
  <tbody>${rows || '<tr><td colspan="9">Nu există poziții de inventar.</td></tr>'}</tbody>
</table>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>Comisia de inventariere:</strong> ___________________</div>
  <div><strong>Gestionar:</strong> ___________________</div>
  <div><strong>Contabilitate:</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(
    "LISTĂ DE INVENTARIERE",
    company,
    `Data: ${data.data} | Gestiune: ${data.gestiune || "Toate"}`,
    body,
    true
  );
}

/** Consumption Voucher (*Bon de consum*) printable A4 document. */
export function renderConsumptionVoucherHtml(
  company: FiscalCompanyInfo,
  data: {
    nr_doc: string;
    data: string;
    gestiune: string;
    lines: Array<{ cod_art: string; denumire: string; cantitate: string; pret: string; valoare: string }>;
    total: string;
  }
): string {
  const rows = data.lines
    .map(
      (l, i) =>
        `<tr><td class="num">${i + 1}</td><td>${esc(l.cod_art)}</td><td>${esc(l.denumire)}</td><td class="num">${l.cantitate}</td><td class="num">${l.pret}</td><td class="num">${l.valoare}</td></tr>`
    )
    .join("\n");
  const body = `<table>
  <thead><tr><th class="num">#</th><th>Cod</th><th>Denumire material / produs</th><th class="num">Cantitate</th><th class="num">Preț unitar</th><th class="num">Valoare (RON)</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr><td colspan="5">TOTAL BON DE CONSUM</td><td class="num">${esc(data.total)}</td></tr></tfoot>
</table>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>Șef compartiment:</strong> ___________________</div>
  <div><strong>Gestionar (predat):</strong> ___________________</div>
  <div><strong>Primitor:</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(`BON DE CONSUM nr. ${data.nr_doc}`, company, `Data: ${data.data} | Gestiune: ${data.gestiune}`, body, false);
}

/** Inter-warehouse Transfer Note (*Notă de transfer*) printable A4 document. */
export function renderTransferNoteHtml(
  company: FiscalCompanyInfo,
  data: {
    nr: string;
    data: string;
    from_warehouse: string;
    to_warehouse: string;
    explicatie: string;
    total_value: string;
  }
): string {
  const body = `
<div style="border:1px solid #ccc;padding:10px;margin-bottom:12px;">
  <div><strong>Din gestiunea (predătoare):</strong> ${esc(data.from_warehouse)}</div>
  <div><strong>În gestiunea (primitoare):</strong> ${esc(data.to_warehouse)}</div>
  <div><strong>Explicație:</strong> ${esc(data.explicatie || "-")}</div>
  <div><strong>Valoare totală transfer:</strong> <strong>${esc(data.total_value)} RON</strong></div>
</div>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>Gestionar predător:</strong> ___________________</div>
  <div><strong>Gestionar primitor:</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(`NOTĂ DE TRANSFER nr. ${data.nr}`, company, `Data: ${data.data}`, body, false);
}

/** Production Receipt Voucher (*Bon de predare / transfer / restituire*) printable A4 document. */
export function renderProductionVoucherHtml(
  company: FiscalCompanyInfo,
  data: {
    nr_doc: string;
    data: string;
    cod_art: string;
    gestiune: string;
    cantitate: string;
    pret: string;
    valoare: string;
  }
): string {
  const body = `<table>
  <thead><tr><th>Cod produs finit</th><th>Gestiune predare</th><th class="num">Cantitate</th><th class="num">Cost unitar</th><th class="num">Valoare totală (RON)</th></tr></thead>
  <tbody><tr><td><strong>${esc(data.cod_art)}</strong></td><td>${esc(data.gestiune)}</td><td class="num">${data.cantitate}</td><td class="num">${data.pret}</td><td class="num"><strong>${data.valoare}</strong></td></tr></tbody>
</table>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>Predat (Secție producție):</strong> ___________________</div>
  <div><strong>Primit (Gestionar PF):</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(`BON DE PREDARE PRODUSE FINITE nr. ${data.nr_doc}`, company, `Data: ${data.data}`, body, false);
}

/** Retail Repricing Minutes (*Proces-Verbal schimbare preț*) printable A4 document. */
export function renderRepricingPvHtml(
  company: FiscalCompanyInfo,
  data: {
    nr_pv: string;
    data: string;
    gestiune: string;
    cod_art: string;
    cantitate: string;
    pret_vechi: string;
    pret_nou: string;
    dif_adaos_378: string;
    dif_tva_4428: string;
  }
): string {
  const body = `<table>
  <thead><tr><th>Gestiune</th><th>Cod articol</th><th class="num">Cantitate</th><th class="num">Preț vechi</th><th class="num">Preț nou</th><th class="num">Dif. Adaos (378)</th><th class="num">Dif. TVA (4428)</th></tr></thead>
  <tbody><tr><td>${esc(data.gestiune)}</td><td><strong>${esc(data.cod_art)}</strong></td><td class="num">${data.cantitate}</td><td class="num">${data.pret_vechi}</td><td class="num"><strong>${data.pret_nou}</strong></td><td class="num">${data.dif_adaos_378}</td><td class="num">${data.dif_tva_4428}</td></tr></tbody>
</table>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>Comisia de reevaluare:</strong> ___________________</div>
  <div><strong>Gestionar:</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(`PROCES-VERBAL DE SCHIMBARE PREȚ nr. ${data.nr_pv}`, company, `Data: ${data.data}`, body, false);
}

/** Delivery Note (*Aviz de însoțire a mărfii*) printable A4 document. */
export function renderDeliveryNoteHtml(
  company: FiscalCompanyInfo,
  doc: PrintableDocumentData & { delivery_address?: string; delegate_name?: string; vehicle_no?: string }
): string {
  const rows = doc.lines
    .map(
      (l, i) =>
        `<tr><td class="num">${i + 1}</td><td>${esc(l.cod)}</td><td>${esc(l.denumire)}</td><td>${esc(l.um)}</td><td class="num">${l.cantitate}</td><td class="num">${l.pret_unita}</td><td class="num">${l.valoare}</td></tr>`
    )
    .join("\n");
  const body = `
<div style="display:flex;justify-content:space-between;margin-bottom:10px;gap:16px;">
  <div style="flex:1;border:1px solid #ccc;padding:8px;">
    <strong>Furnizor:</strong> ${esc(company.name)}<br/>CUI: ${esc(company.cui)}<br/>${esc(company.address)}, ${esc(company.city)}
  </div>
  <div style="flex:1;border:1px solid #ccc;padding:8px;">
    <strong>Destinatar:</strong> ${esc(doc.partner_name)}<br/>CUI: ${esc(doc.partner_cui || "-")}<br/>
    ${doc.delivery_address ? `<strong>Punct livrare:</strong> ${esc(doc.delivery_address)}` : ""}
  </div>
</div>
<table>
  <thead><tr><th class="num">#</th><th>Cod</th><th>Specificația produselor</th><th>UM</th><th class="num">Cantitate</th><th class="num">Preț unitar</th><th class="num">Valoare</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot><tr><td colspan="6">TOTAL VALOARE AVIZ (${esc(doc.currency || "RON")})</td><td class="num">${esc(doc.baza)}</td></tr></tfoot>
</table>
<div style="margin-top:10px;font-size:8.5pt;">
  <strong>Date expediție:</strong> Delegat: ${esc(doc.delegate_name || "___________________")} &nbsp;|&nbsp; Mijloc transport: ${esc(doc.vehicle_no || "___________________")}
</div>
<div style="display:flex;justify-content:space-between;margin-top:20px;">
  <div><strong>Semnătura de predare:</strong> ___________________</div>
  <div><strong>Semnătura de primire:</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(`AVIZ DE ÎNSOȚIRE A MĂRFII nr. ${doc.nr}`, company, `Data: ${doc.data}`, body, false);
}

/** Warranty Certificate (*Certificat de garanție*) printable A4 document. */
export function renderWarrantyCertHtml(
  company: FiscalCompanyInfo,
  doc: PrintableDocumentData & { warranty_months?: number }
): string {
  const months = doc.warranty_months ?? 24;
  const rows = doc.lines
    .map(
      (l, i) =>
        `<tr><td class="num">${i + 1}</td><td>${esc(l.cod)}</td><td>${esc(l.denumire)}</td><td class="num">${l.cantitate} ${esc(l.um)}</td><td class="num">${months} luni</td></tr>`
    )
    .join("\n");
  const body = `
<p>Societatea <strong>${esc(company.name)}</strong> (CUI ${esc(company.cui)}) acordă garanție comercială conform OUG 140/2021 și Legii 449/2003 pentru produsele livrate cu factura nr. <strong>${esc(doc.nr)}</strong> din data <strong>${esc(doc.data)}</strong> către clientul <strong>${esc(doc.partner_name)}</strong>:</p>
<table>
  <thead><tr><th class="num">#</th><th>Cod</th><th>Denumire produs</th><th class="num">Cantitate</th><th class="num">Termen garanție</th></tr></thead>
  <tbody>${rows}</tbody>
</table>
<p style="margin-top:12px;font-size:8.5pt;">Garanția acoperă defectele de fabricație și de material în condiții normale de utilizare. Remedierea sau înlocuirea se efectuează în termen de maxim 15 zile calendaristice de la sesizare.</p>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>Vânzător:</strong> ${esc(company.name)}</div>
  <div><strong>Cumpărător (am luat la cunoștință):</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(`CERTIFICAT DE GARANȚIE — Factura ${doc.nr}`, company, `Data emiterii: ${doc.data}`, body, false);
}

/** Fixed Asset Register Card (*Fișa mijlocului fix*) printable A4 document. */
export function renderFixedAssetCardHtml(
  company: FiscalCompanyInfo,
  data: {
    asset: {
      cod: string;
      denumire: string;
      clasa_cod: string;
      data_achizitie: string;
      data_punere: string;
      valoare_intrare: string;
      amortizare_cumulata: string;
      valoare_ramasa: string;
      durata_luni: number;
      metoda: string;
      cont_imob: string;
      cont_amort: string;
      cont_chelt: string;
      stare: string;
    };
    history: Array<{ an: number; luna: number; valoare: string; id_nota: number }>;
  }
): string {
  const a = data.asset;
  const rows = data.history
    .map(
      (h, i) =>
        `<tr><td class="num">${i + 1}</td><td>${String(h.luna).padStart(2, "0")}/${h.an}</td><td class="num">${h.valoare}</td><td class="num">${h.id_nota || "-"}</td></tr>`
    )
    .join("\n");
  const body = `
<table style="margin-bottom:12px;">
  <tbody>
    <tr><td><strong>Nr. inventar / Cod</strong></td><td>${esc(a.cod)}</td><td><strong>Clasă HG 2139</strong></td><td>${esc(a.clasa_cod)}</td></tr>
    <tr><td><strong>Denumire</strong></td><td colspan="3"><strong>${esc(a.denumire)}</strong></td></tr>
    <tr><td><strong>Data achiziție / Punere</strong></td><td>${esc(a.data_achizitie)} / ${esc(a.data_punere)}</td><td><strong>Durată / Metodă</strong></td><td>${a.durata_luni} luni (${esc(a.metoda)})</td></tr>
    <tr><td><strong>Valoare intrare</strong></td><td class="num">${a.valoare_intrare} RON</td><td><strong>Amortizare cumulată</strong></td><td class="num">${a.amortizare_cumulata} RON</td></tr>
    <tr><td><strong>Valoare rămasă</strong></td><td class="num"><strong>${a.valoare_ramasa} RON</strong></td><td><strong>Conturi</strong></td><td>${esc(a.cont_imob)} / ${esc(a.cont_amort)} / ${esc(a.cont_chelt)}</td></tr>
  </tbody>
</table>
<h3 style="font-size:10pt;margin:8px 0 4px;">Istoric amortizare lunară</h3>
<table>
  <thead><tr><th class="num">#</th><th>Luna / Anul</th><th class="num">Amortizare lunară (RON)</th><th class="num">Notă contabilă</th></tr></thead>
  <tbody>${rows || '<tr><td colspan="4">Nu există înregistrări lunare de amortizare.</td></tr>'}</tbody>
</table>`;
  return wrapPrintHtml(`FIȘA MIJLOCULUI FIX — ${a.cod}`, company, `Stare: ${a.stare}`, body, false);
}

/** Employee Cash-Advance Expense Report (*Decont de cheltuieli* — 542) printable A4 document. */
export function renderExpenseReportHtml(
  company: FiscalCompanyInfo,
  data: {
    nr: string;
    data: string;
    titular: string;
    scop?: string;
    avans_primit?: string;
    lines: Array<{ data: string; nr_doc: string; explicatie: string; cont?: string; suma: string }>;
  }
): string {
  const totalChelt = data.lines.reduce((s, l) => s + (Number(l.suma) || 0), 0);
  const avans = Number(data.avans_primit || 0);
  const dif = avans - totalChelt;
  const rows = data.lines
    .map(
      (l, i) =>
        `<tr><td class="num">${i + 1}</td><td>${esc(l.data)}</td><td>${esc(l.nr_doc)}</td><td>${esc(l.explicatie)}</td><td>${esc(l.cont || "628")}</td><td class="num">${l.suma}</td></tr>`
    )
    .join("\n");
  const body = `
<p><strong>Titular avans:</strong> ${esc(data.titular)} &nbsp;|&nbsp; <strong>Scop:</strong> ${esc(data.scop || "Deplasare / Achiziții")}</p>
<table>
  <thead><tr><th class="num">#</th><th>Data</th><th>Document justificativ</th><th>Explicație</th><th>Cont</th><th class="num">Sumă (RON)</th></tr></thead>
  <tbody>${rows}</tbody>
  <tfoot>
    <tr><td colspan="5">TOTAL CHELTUIELI JUSTIFICATE</td><td class="num">${totalChelt.toFixed(2)}</td></tr>
    <tr><td colspan="5">AVANS PRIMIT (542)</td><td class="num">${avans.toFixed(2)}</td></tr>
    <tr><td colspan="5">${dif >= 0 ? "REST DE RESTITUIT CASIERIEI" : "DIFERENȚĂ DE PRIMIRIT DE LA CASIERIE"}</td><td class="num">${Math.abs(dif).toFixed(2)}</td></tr>
  </tfoot>
</table>
<div style="display:flex;justify-content:space-between;margin-top:24px;">
  <div><strong>Titular avans:</strong> ___________________</div>
  <div><strong>Control financiar / Contabilitate:</strong> ___________________</div>
  <div><strong>Aprobat (Administrator):</strong> ___________________</div>
</div>`;
  return wrapPrintHtml(`DECONT DE CHELTUIELI nr. ${data.nr}`, company, `Data: ${data.data}`, body, false);
}
