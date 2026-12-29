import { useCallback, useEffect, useMemo, useState } from "react";
import { DataTable } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { useSession } from "../../state/session";

type ReportTab = "situation" | "card" | "warehouse" | "supply" | "sales" | "sgr";

export function StockReportsScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [tab, setTab] = useState<ReportTab>("situation");
  const [gestiune, setGestiune] = useState("");
  const [codArt, setCodArt] = useState("");
  const [items, setItems] = useState<Array<{ cod: string; denumire: string }>>([]);
  const [rows, setRows] = useState<any[]>([]);
  const [printHtml, setPrintHtml] = useState<{ title: string; html: string } | null>(null);
  const [whSummary, setWhSummary] = useState<{
    sold_initial: string;
    total_intrari: string;
    total_iesiri: string;
    sold_final: string;
  } | null>(null);

  const mm = String(month).padStart(2, "0");
  const ld = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fromDate = `${year}-${mm}-01`;
  const toDate = `${year}-${mm}-${String(ld).padStart(2, "0")}`;

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setWhSummary(null);
    if (tab === "situation") {
      setRows(await rpc("stock.report.situation", { gestiune: gestiune || undefined, asOfDate: toDate }));
    } else if (tab === "card") {
      setRows(await rpc("stock.report.card", { cod_art: codArt, gestiune: gestiune || undefined, fromDate, toDate }));
    } else if (tab === "warehouse") {
      const rep = await rpc<any>("stock.report.warehouse", { gestiune: gestiune || "MP", fromDate, toDate });
      setWhSummary(rep);
      setRows(rep.lines ?? []);
    } else if (tab === "supply") {
      setRows(await rpc("stock.report.supply", { fromDate, toDate }));
    } else if (tab === "sales") {
      setRows(await rpc("stock.report.sales", { fromDate, toDate }));
    } else if (tab === "sgr") {
      setRows(await rpc("stock.report.sgr", { fromDate, toDate }));
    }
  }, [activeCompany, tab, gestiune, codArt, fromDate, toDate, rpc]);

  useEffect(() => {
    if (!activeCompany) return;
    void rpc<Array<{ cod: string; denumire: string }>>("item.list").then((list) => {
      setItems(list);
      if (!codArt && list.length > 0) setCodArt(list[0]!.cod);
    });
  }, [activeCompany, rpc]);

  const itemOptions = useMemo<LookupOption[]>(
    () => items.map((i) => ({ value: i.cod, label: `${i.cod} — ${i.denumire}` })),
    [items]
  );

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
        {[
          ["situation", "Situație Stocuri (`s_situatie`)"],
          ["card", "Fișă Articol (`s_fise`)"],
          ["warehouse", "Raport Gestiune (`stoc_rgest`)"],
          ["supply", "Aprovizionări (`s_intrari`)"],
          ["sales", "Vânzări & Marje (`s_iesiri`)"],
          ["sgr", "Ambalaje SGR (`s_ambalaje`)"],
        ].map(([k, lbl]) => (
          <button key={k} className={`btn ${tab === k ? "btn-primary" : ""}`} onClick={() => setTab(k as ReportTab)}>
            {lbl}
          </button>
        ))}
        <input className="input" value={gestiune} onChange={(e) => setGestiune(e.target.value)} placeholder="Gestiune..." style={{ width: 95, marginLeft: "auto" }} />
        {tab === "card" && (
          <div style={{ minWidth: 210 }}>
            <LookupSelect
              options={itemOptions}
              value={codArt}
              onChange={setCodArt}
              placeholder="Alege articol..."
            />
          </div>
        )}
        <button className="btn" onClick={load}>Actualizează</button>
        {tab === "card" && codArt && (
          <button
            className="btn btn-primary"
            onClick={async () => {
              const res = await rpc<{ html: string }>("report.stockCardHtml", {
                cod_art: codArt,
                gestiune: gestiune || undefined,
                fromDate,
                toDate,
              });
              setPrintHtml({ title: `Fișa de magazie — ${codArt}`, html: res.html });
            }}
          >
            Tipărire PDF
          </button>
        )}
        {tab === "warehouse" && (
          <button
            className="btn btn-primary"
            onClick={async () => {
              const res = await rpc<{ html: string }>("report.warehouseReportHtml", {
                gestiune: gestiune || "MP",
                fromDate,
                toDate,
              });
              setPrintHtml({ title: `Raport de gestiune — ${gestiune || "MP"}`, html: res.html });
            }}
          >
            Tipărire PDF
          </button>
        )}
      </div>

      {whSummary && (
        <div className="card" style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
          <span>Sold inițial: <strong>{whSummary.sold_initial} RON</strong></span>
          <span>Intrări: <strong>{whSummary.total_intrari} RON</strong></span>
          <span>Ieșiri: <strong>{whSummary.total_iesiri} RON</strong></span>
          <span>Sold final: <strong>{whSummary.sold_final} RON</strong></span>
        </div>
      )}

      {tab === "situation" && (
        <DataTable
          rows={rows}
          columns={[
            { key: "gestiune", header: "Gestiune" },
            { key: "cod_art", header: "Cod", render: (r) => <strong>{r.cod_art}</strong> },
            { key: "denumire", header: "Denumire" },
            { key: "grupa", header: "Grupă" },
            { key: "quantity", header: "Cantitate", align: "right" },
            { key: "avg_cost", header: "CMP", align: "right" },
            { key: "total_value", header: "Valoare (RON)", align: "right", render: (r) => <strong>{r.total_value}</strong> },
            { key: "alert", header: "Alertă", render: (r) => <span className={`badge ${r.alert === "OK" ? "badge-ok" : "badge-err"}`}>{r.alert}</span> },
            { key: "last_move_date", header: "Ultima mișcare" },
          ]}
          rowKey={(r, i) => `${r.gestiune}-${r.cod_art}-${i}`}
          exportFilename={`situatie-stocuri-${toDate}.csv`}
        />
      )}

      {tab === "card" && (
        <DataTable
          rows={rows}
          columns={[
            { key: "data", header: "Data" },
            { key: "tip_doc", header: "Tip" },
            { key: "nr_doc", header: "Nr. Doc" },
            { key: "gestiune", header: "Gestiune" },
            { key: "intrari_qty", header: "Intrări", align: "right" },
            { key: "iesiri_qty", header: "Ieșiri", align: "right" },
            { key: "pret", header: "Preț", align: "right" },
            { key: "valoare", header: "Valoare", align: "right" },
            { key: "stoc_qty", header: "Stoc", align: "right", render: (r) => <strong>{r.stoc_qty}</strong> },
          ]}
          rowKey={(r) => r.id_u}
          exportFilename={`fisa-magazie-${codArt}.csv`}
        />
      )}

      {tab === "warehouse" && (
        <DataTable
          rows={rows}
          columns={[
            { key: "data", header: "Data" },
            { key: "tip_doc", header: "Tip" },
            { key: "nr_doc", header: "Nr. Doc" },
            { key: "cod_art", header: "Articol" },
            { key: "intrare_val", header: "Intrare (RON)", align: "right" },
            { key: "iesire_val", header: "Ieșire (RON)", align: "right" },
          ]}
          rowKey={(_, i) => i}
          exportFilename={`raport-gestiune-${gestiune || "MP"}-${year}-${mm}.csv`}
        />
      )}

      {tab === "supply" && (
        <DataTable
          rows={rows}
          columns={[
            { key: "data", header: "Data" },
            { key: "nr_intrare", header: "Nr. Factură" },
            { key: "supplier", header: "Furnizor" },
            { key: "cod_art", header: "Cod" },
            { key: "denumire", header: "Denumire" },
            { key: "cantitate", header: "Cant.", align: "right" },
            { key: "pret", header: "Preț", align: "right" },
            { key: "valoare", header: "Valoare", align: "right" },
          ]}
          rowKey={(_, i) => i}
          exportFilename={`aprovizionari-${year}-${mm}.csv`}
        />
      )}

      {tab === "sales" && (
        <DataTable
          rows={rows}
          columns={[
            { key: "partner_name", header: "Client" },
            { key: "cod_art", header: "Cod" },
            { key: "denumire", header: "Denumire" },
            { key: "qty_sold", header: "Cant. vândută", align: "right" },
            { key: "revenue_net", header: "Venit net", align: "right" },
            { key: "estimated_cost", header: "Cost marfă", align: "right" },
            { key: "margin", header: "Marjă brută", align: "right", render: (r) => <strong>{r.margin}</strong> },
          ]}
          rowKey={(_, i) => i}
          exportFilename={`vanzari-marje-${year}-${mm}.csv`}
        />
      )}

      {tab === "sgr" && (
        <DataTable
          rows={rows}
          columns={[
            { key: "cod_art", header: "Cod" },
            { key: "denumire", header: "Articol SGR" },
            { key: "sgr_unit", header: "Garanție/UM", align: "right" },
            { key: "qty_in", header: "Intrări", align: "right" },
            { key: "qty_out", header: "Ieșiri", align: "right" },
            { key: "net_qty", header: "Sold cant.", align: "right" },
            { key: "net_sgr_value", header: "Valoare SGR", align: "right", render: (r) => <strong>{r.net_sgr_value}</strong> },
          ]}
          rowKey={(r) => r.cod_art}
          exportFilename={`ambalaje-sgr-${year}-${mm}.csv`}
        />
      )}

      {printHtml && (
        <HtmlPrintPreviewModal
          title={printHtml.title}
          html={printHtml.html}
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
}
