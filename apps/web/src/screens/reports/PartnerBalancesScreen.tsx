import { useCallback, useEffect, useState } from "react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface PartnerAgingSummary {
  partner_cod: string;
  partner_name: string;
  invoice_count: number;
  current: string;
  d1_30: string;
  d31_60: string;
  d61_90: string;
  d90_plus: string;
  total_unpaid: string;
}

interface UnpaidInvoiceAgingRow {
  doc_id: number;
  nr: string;
  data: string;
  scadent: string;
  partner_cod: string;
  partner_name: string;
  total: string;
  neachitat: string;
  days_overdue: number;
  bucket: string;
}

interface PartnerAgingReport {
  kind: "supplier" | "customer";
  asOfDate: string;
  partners: PartnerAgingSummary[];
  invoices: UnpaidInvoiceAgingRow[];
  totals: {
    current: string;
    d1_30: string;
    d31_60: string;
    d61_90: string;
    d90_plus: string;
    total_unpaid: string;
  };
}

export function PartnerBalancesScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [kind, setKind] = useState<"supplier" | "customer">("customer");
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const [asOfDate, setAsOfDate] = useState(`${year}-${mm}-${String(lastDay).padStart(2, "0")}`);
  const [report, setReport] = useState<PartnerAgingReport | null>(null);
  const [printHtml, setPrintHtml] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    const m = String(month).padStart(2, "0");
    const ld = new Date(Date.UTC(year, month, 0)).getUTCDate();
    setAsOfDate(`${year}-${m}-${String(ld).padStart(2, "0")}`);
  }, [year, month]);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setErr(null);
    try {
      setReport(await rpc<PartnerAgingReport>("partners.aging", { kind, asOfDate }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, kind, asOfDate, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handlePrintConfirmation(partnerCod?: string) {
    const res = await rpc<{ html: string }>("report.partnerConfirmationHtml", {
      kind,
      asOfDate,
      partner_cod: partnerCod,
    });
    setPrintHtml(res.html);
  }

  async function handleSettleAdvance(inv: UnpaidInvoiceAgingRow) {
    const suma = window.prompt(
      `Reglare avans (${kind === "supplier" ? "4091" : "419"}) pentru factura ${inv.nr} (rest: ${inv.neachitat} RON):`,
      inv.neachitat
    );
    if (!suma) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{ id_nota: number; remaining_unpaid: string }>("partners.settleAdvance", {
        kind,
        doc_id: inv.doc_id,
        data: asOfDate,
        suma,
      });
      setMsg(`Avans reglat pe factura ${inv.nr} (Nota #${res.id_nota}). Rest: ${res.remaining_unpaid} RON.`);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleWriteOff(inv: UnpaidInvoiceAgingRow) {
    if (
      !window.confirm(
        `Închideți soldul rezidual de ${inv.neachitat} RON pentru factura ${inv.nr} (${kind === "supplier" ? "401=7588" : "6588=4111"})?`
      )
    ) {
      return;
    }
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{ id_nota: number; written_off: string }>("partners.writeOffResidual", {
        kind,
        doc_id: inv.doc_id,
        data: asOfDate,
      });
      setMsg(`Sold rezidual ${res.written_off} RON închis pe factura ${inv.nr} (Nota #${res.id_nota}).`);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  const t = report?.totals;
  const summaryCols: ColumnDef<PartnerAgingSummary>[] = [
    { key: "partner_cod", header: "Cod", footer: "TOTAL" },
    { key: "partner_name", header: kind === "supplier" ? "Furnizor" : "Client" },
    { key: "invoice_count", header: "Facturi", align: "right" },
    { key: "current", header: "În termen", align: "right", footer: t?.current },
    { key: "d1_30", header: "1–30 zile", align: "right", footer: t?.d1_30 },
    { key: "d31_60", header: "31–60 zile", align: "right", footer: t?.d31_60 },
    { key: "d61_90", header: "61–90 zile", align: "right", footer: t?.d61_90 },
    { key: "d90_plus", header: ">90 zile", align: "right", footer: t?.d90_plus },
    { key: "total_unpaid", header: "Total sold", align: "right", render: (r) => <strong>{r.total_unpaid}</strong>, footer: t?.total_unpaid },
    {
      key: "_actions",
      header: "Extras",
      render: (r) => (
        <button type="button" className="btn" style={{ padding: "2px 8px" }} onClick={() => handlePrintConfirmation(r.partner_cod)}>
          Confirmare sold
        </button>
      ),
    },
  ];

  const invCols: ColumnDef<UnpaidInvoiceAgingRow>[] = [
    { key: "partner_name", header: "Partener" },
    { key: "nr", header: "Nr. Factură", render: (r) => <strong>{r.nr}</strong> },
    { key: "data", header: "Data" },
    { key: "scadent", header: "Scadență" },
    { key: "days_overdue", header: "Întârziere (zile)", align: "right" },
    { key: "total", header: "Total", align: "right" },
    { key: "neachitat", header: "Rest neachitat", align: "right", render: (r) => <strong>{r.neachitat}</strong> },
    {
      key: "_actions",
      header: "Reglări",
      render: (r) => (
        <PermissionGate perm="drpl">
          <div style={{ display: "flex", gap: 6 }}>
            <button type="button" className="btn" style={{ padding: "2px 8px" }} onClick={() => handleSettleAdvance(r)}>
              Regl. avans
            </button>
            <button
              type="button"
              className="btn"
              style={{ padding: "2px 8px", color: "var(--danger)" }}
              onClick={() => handleWriteOff(r)}
            >
              Sold rezidual
            </button>
          </div>
        </PermissionGate>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button className={`btn ${kind === "customer" ? "btn-primary" : ""}`} onClick={() => setKind("customer")}>
            Situație Clienți (4111)
          </button>
          <button className={`btn ${kind === "supplier" ? "btn-primary" : ""}`} onClick={() => setKind("supplier")}>
            Situație Furnizori (401)
          </button>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <span>La data:</span>
            <input className="input" type="date" value={asOfDate} onChange={(e) => setAsOfDate(e.target.value)} />
          </label>
        </div>
        <button className="btn btn-primary" onClick={() => handlePrintConfirmation()}>
          Extras general / Confirmare sold (PDF)
        </button>
      </div>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      <h4 style={{ margin: "4px 0 0" }}>Solduri pe parteneri &amp; vechime (Aging)</h4>
      <DataTable
        rows={report?.partners ?? []}
        columns={summaryCols}
        rowKey={(r) => r.partner_cod}
        exportFilename={`aging-${kind}-${asOfDate}.csv`}
        emptyMessage="Nu există solduri neachitate."
      />

      <h4 style={{ margin: "4px 0 0" }}>Facturi neachitate (Reglare avansuri / Solduri reziduale)</h4>
      <DataTable
        rows={report?.invoices ?? []}
        columns={invCols}
        rowKey={(r) => r.doc_id}
        exportFilename={`neachitate-${kind}-${asOfDate}.csv`}
        emptyMessage="Nu există facturi neachitate."
      />

      {printHtml && (
        <HtmlPrintPreviewModal
          title={`Confirmare Sold ${kind === "supplier" ? "Furnizori" : "Clienți"}`}
          html={printHtml}
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
}
