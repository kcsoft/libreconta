import { useCallback, useEffect, useState } from "react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { useSession } from "../../state/session";

interface CarteaMareRow {
  cont: string;
  denumire: string;
  si_d: string;
  si_c: string;
  rulaj_d: string;
  rulaj_c: string;
  sf_d: string;
  sf_c: string;
  corespondenti_debit: string;
  corespondenti_credit: string;
}

interface InventoryRegisterRow {
  clasa: string;
  cont: string;
  denumire: string;
  tip: string;
  valoare_contabila: string;
  valoare_inventar: string;
  diferenta: string;
}

export function GlBooksScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [tab, setTab] = useState<"cartema" | "reginv">("cartema");
  const [cmRows, setCmRows] = useState<CarteaMareRow[]>([]);
  const [invData, setInvData] = useState<{
    asOfDate: string;
    rows: InventoryRegisterRow[];
    total_activ: string;
    total_pasiv: string;
  } | null>(null);
  const [printHtml, setPrintHtml] = useState<string | null>(null);

  const mm = String(month).padStart(2, "0");
  const ld = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fromDate = `${year}-${mm}-01`;
  const toDate = `${year}-${mm}-${String(ld).padStart(2, "0")}`;

  const load = useCallback(async () => {
    if (!activeCompany) return;
    if (tab === "cartema") {
      setCmRows(await rpc<CarteaMareRow[]>("report.carteaMare", { fromDate, toDate }));
    } else {
      setInvData(await rpc("report.inventoryRegister", { asOfDate: toDate }));
    }
  }, [activeCompany, tab, fromDate, toDate, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handlePrint() {
    if (tab === "cartema") {
      const res = await rpc<{ html: string }>("report.carteaMareHtml", { fromDate, toDate });
      setPrintHtml(res.html);
    } else {
      const res = await rpc<{ html: string }>("report.inventoryRegisterHtml", { asOfDate: toDate });
      setPrintHtml(res.html);
    }
  }

  const cmCols: ColumnDef<CarteaMareRow>[] = [
    { key: "cont", header: "Cont", render: (r) => <strong>{r.cont}</strong> },
    { key: "denumire", header: "Denumire" },
    { key: "si_d", header: "SI D", align: "right" },
    { key: "si_c", header: "SI C", align: "right" },
    { key: "rulaj_d", header: "Rulaj D", align: "right" },
    { key: "rulaj_c", header: "Rulaj C", align: "right" },
    { key: "sf_d", header: "SF D", align: "right" },
    { key: "sf_c", header: "SF C", align: "right" },
    { key: "corespondenti_debit", header: "Coresp. Debit" },
    { key: "corespondenti_credit", header: "Coresp. Credit" },
  ];

  const invCols: ColumnDef<InventoryRegisterRow>[] = [
    { key: "clasa", header: "Clasă patrimonială" },
    { key: "cont", header: "Cont", render: (r) => <strong>{r.cont}</strong> },
    { key: "denumire", header: "Denumire" },
    { key: "tip", header: "Tip" },
    { key: "valoare_contabila", header: "Val. contabilă", align: "right" },
    { key: "valoare_inventar", header: "Val. inventar", align: "right" },
    { key: "diferenta", header: "Diferență", align: "right" },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", gap: 8 }}>
          <button className={`btn ${tab === "cartema" ? "btn-primary" : ""}`} onClick={() => setTab("cartema")}>
            Cartea Mare (`cartema`)
          </button>
          <button className={`btn ${tab === "reginv" ? "btn-primary" : ""}`} onClick={() => setTab("reginv")}>
            Registrul Inventar (`registru_inv`)
          </button>
        </div>
        <button className="btn btn-primary" onClick={handlePrint}>
          Tipărire / PDF
        </button>
      </div>

      {tab === "cartema" ? (
        <DataTable
          rows={cmRows}
          columns={cmCols}
          rowKey={(r) => r.cont}
          exportFilename={`cartea-mare-${year}-${mm}.csv`}
        />
      ) : (
        <>
          {invData && (
            <div className="card" style={{ display: "flex", gap: 20 }}>
              <span>La data: <strong>{invData.asOfDate}</strong></span>
              <span>Total Activ: <strong>{invData.total_activ} RON</strong></span>
              <span>Total Pasiv: <strong>{invData.total_pasiv} RON</strong></span>
            </div>
          )}
          <DataTable
            rows={invData?.rows ?? []}
            columns={invCols}
            rowKey={(r) => r.cont}
            exportFilename={`registrul-inventar-${toDate}.csv`}
          />
        </>
      )}

      {printHtml && (
        <HtmlPrintPreviewModal
          title={tab === "cartema" ? `Cartea Mare ${mm}/${year}` : `Registrul Inventar ${toDate}`}
          html={printHtml}
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
}
