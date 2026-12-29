import { useCallback, useEffect, useState } from "react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { useSession } from "../../state/session";

interface VatLine {
  doc_id: number;
  nr_doc: string;
  data: string;
  partner_name: string;
  partner_cui: string;
  baza_21: string;
  tva_21: string;
  baza_11: string;
  tva_11: string;
  baza_19: string;
  tva_19: string;
  baza_9: string;
  tva_9: string;
  baza_5: string;
  tva_5: string;
  scutit_0: string;
  total: string;
}

interface VatReport {
  kind: "purchases" | "sales";
  lines: VatLine[];
  totals: {
    baza_21: string;
    tva_21: string;
    baza_11: string;
    tva_11: string;
    baza_19: string;
    tva_19: string;
    baza_9: string;
    tva_9: string;
    baza_5: string;
    tva_5: string;
    scutit_0: string;
    total: string;
  };
}

export function VatJournalsScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [kind, setKind] = useState<"purchases" | "sales">("sales");
  const [report, setReport] = useState<VatReport | null>(null);
  const [printHtml, setPrintHtml] = useState<string | null>(null);

  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fromDate = `${year}-${mm}-01`;
  const toDate = `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;

  const load = useCallback(async () => {
    if (!activeCompany) return;
    const cmd = kind === "purchases" ? "vatJournal.purchases" : "vatJournal.sales";
    setReport(await rpc<VatReport>(cmd, { fromDate, toDate }));
  }, [activeCompany, kind, fromDate, toDate, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handlePrint() {
    const res = await rpc<{ html: string }>("report.vatJournalHtml", { kind, fromDate, toDate });
    setPrintHtml(res.html);
  }

  const t = report?.totals;
  const hasLegacy =
    Boolean(t) && (Number(t?.baza_19) !== 0 || Number(t?.baza_9) !== 0 || Number(t?.baza_5) !== 0);
  const columns: ColumnDef<VatLine>[] = [
    { key: "data", header: "Data", footer: "TOTAL" },
    { key: "nr_doc", header: "Nr. Doc", render: (r) => <strong>{r.nr_doc}</strong> },
    { key: "partner_name", header: "Partener" },
    { key: "partner_cui", header: "CUI" },
    { key: "baza_21", header: "Bază 21%", align: "right", footer: t?.baza_21 },
    { key: "tva_21", header: "TVA 21%", align: "right", footer: t?.tva_21 },
    { key: "baza_11", header: "Bază 11%", align: "right", footer: t?.baza_11 },
    { key: "tva_11", header: "TVA 11%", align: "right", footer: t?.tva_11 },
    ...(hasLegacy
      ? ([
          { key: "baza_19", header: "Bază 19%", align: "right", footer: t?.baza_19 },
          { key: "tva_19", header: "TVA 19%", align: "right", footer: t?.tva_19 },
          { key: "baza_9", header: "Bază 9%", align: "right", footer: t?.baza_9 },
          { key: "tva_9", header: "TVA 9%", align: "right", footer: t?.tva_9 },
          { key: "baza_5", header: "Bază 5%", align: "right", footer: t?.baza_5 },
          { key: "tva_5", header: "TVA 5%", align: "right", footer: t?.tva_5 },
        ] as ColumnDef<VatLine>[])
      : []),
    { key: "scutit_0", header: "Scutit 0%", align: "right", footer: t?.scutit_0 },
    { key: "total", header: "Total", align: "right", footer: t?.total },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
        <div style={{ display: "flex", gap: 8 }}>
          <button className={`btn ${kind === "sales" ? "btn-primary" : ""}`} onClick={() => setKind("sales")}>
            Jurnal Vânzări
          </button>
          <button className={`btn ${kind === "purchases" ? "btn-primary" : ""}`} onClick={() => setKind("purchases")}>
            Jurnal Cumpărări
          </button>
        </div>
        <button className="btn btn-primary" onClick={handlePrint}>
          Tipărire / PDF
        </button>
      </div>

      <DataTable
        rows={report?.lines ?? []}
        columns={columns}
        rowKey={(r) => r.doc_id}
        exportFilename={`jurnal-${kind}-${year}-${mm}.csv`}
      />

      {printHtml && (
        <HtmlPrintPreviewModal
          title={kind === "sales" ? `Jurnal Vânzări ${mm}/${year}` : `Jurnal Cumpărări ${mm}/${year}`}
          html={printHtml}
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
}
