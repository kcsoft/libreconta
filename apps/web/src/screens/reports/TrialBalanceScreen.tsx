import { useCallback, useEffect, useState } from "react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { useSession } from "../../state/session";

interface TbLine {
  cont: string;
  denumire: string;
  si_d: string;
  si_c: string;
  rp_d: string;
  rp_c: string;
  rc_d: string;
  rc_c: string;
  ts_d: string;
  ts_c: string;
  sf_d: string;
  sf_c: string;
}

interface TbReport {
  fromDate: string;
  toDate: string;
  syntheticOnly: boolean;
  lines: TbLine[];
  totals: {
    si_d: string;
    si_c: string;
    rp_d: string;
    rp_c: string;
    rc_d: string;
    rc_c: string;
    ts_d: string;
    ts_c: string;
    sf_d: string;
    sf_c: string;
    balanced: boolean;
  };
}

interface CompareRow {
  cont: string;
  denumire: string;
  sold_a: string;
  sold_b: string;
  variatie: string;
}

export function TrialBalanceScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [syntheticOnly, setSyntheticOnly] = useState(true);
  const [colCount, setColCount] = useState<4 | 6 | 8 | 10>(10);
  const [currency, setCurrency] = useState("");
  const [accountPrefix, setAccountPrefix] = useState("");
  const [compareMode, setCompareMode] = useState(false);

  const [report, setReport] = useState<TbReport | null>(null);
  const [compareRows, setCompareRows] = useState<CompareRow[]>([]);
  const [printHtml, setPrintHtml] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fromDate = `${year}-${mm}-01`;
  const toDate = `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    try {
      if (compareMode) {
        const prevMonth = month > 1 ? month - 1 : 12;
        const prevYear = month > 1 ? year : year - 1;
        const pmm = String(prevMonth).padStart(2, "0");
        const pld = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
        setCompareRows(
          await rpc<CompareRow[]>("trialBalance.compare", {
            fromA: `${prevYear}-${pmm}-01`,
            toA: `${prevYear}-${pmm}-${String(pld).padStart(2, "0")}`,
            fromB: fromDate,
            toB: toDate,
            syntheticOnly,
          })
        );
      } else {
        setReport(
          await rpc<TbReport>("trialBalance.generate", {
            fromDate,
            toDate,
            syntheticOnly,
            currency: currency || undefined,
            accountPrefix: accountPrefix || undefined,
          })
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, fromDate, toDate, syntheticOnly, currency, accountPrefix, compareMode, year, month, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handlePrint() {
    const res = await rpc<{ html: string }>("report.trialBalanceHtml", { fromDate, toDate, syntheticOnly });
    setPrintHtml(res.html);
  }

  const t = report?.totals;
  const allCols: ColumnDef<TbLine>[] = [
    { key: "cont", header: "Cont", render: (r) => <strong>{r.cont}</strong>, footer: "TOTAL" },
    {
      key: "denumire",
      header: "Denumire",
      footer: t ? (
        <span className={`badge ${t.balanced ? "badge-ok" : "badge-err"}`}>
          {t.balanced ? "ECHILIBRAT" : "NEECHILIBRAT"}
        </span>
      ) : null,
    },
    ...(colCount >= 6
      ? [
          { key: "si_d", header: "SI D", align: "right" as const, footer: t?.si_d },
          { key: "si_c", header: "SI C", align: "right" as const, footer: t?.si_c },
        ]
      : []),
    ...(colCount === 10
      ? [
          { key: "rp_d", header: "RP D", align: "right" as const, footer: t?.rp_d },
          { key: "rp_c", header: "RP C", align: "right" as const, footer: t?.rp_c },
        ]
      : []),
    { key: "rc_d", header: "RC D", align: "right", footer: t?.rc_d },
    { key: "rc_c", header: "RC C", align: "right", footer: t?.rc_c },
    ...(colCount >= 8
      ? [
          { key: "ts_d", header: "TS D", align: "right" as const, footer: t?.ts_d },
          { key: "ts_c", header: "TS C", align: "right" as const, footer: t?.ts_c },
        ]
      : []),
    { key: "sf_d", header: "SF D", align: "right", footer: t?.sf_d },
    { key: "sf_c", header: "SF C", align: "right", footer: t?.sf_c },
  ];

  const compareCols: ColumnDef<CompareRow>[] = [
    { key: "cont", header: "Cont", render: (r) => <strong>{r.cont}</strong> },
    { key: "denumire", header: "Denumire" },
    { key: "sold_a", header: "Sold luna anterioară", align: "right" },
    { key: "sold_b", header: `Sold ${mm}/${year}`, align: "right" },
    { key: "variatie", header: "Variație", align: "right", render: (r) => <strong>{r.variatie}</strong> },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <strong>
            Balanță ({fromDate} – {toDate})
          </strong>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <input type="checkbox" checked={syntheticOnly} onChange={(e) => setSyntheticOnly(e.target.checked)} />
            <span>Sintetică</span>
          </label>
          <select className="input" value={colCount} onChange={(e) => setColCount(Number(e.target.value) as 4 | 6 | 8 | 10)}>
            <option value={4}>4 coloane</option>
            <option value={6}>6 coloane</option>
            <option value={8}>8 coloane</option>
            <option value={10}>10 coloane</option>
          </select>
          <input
            className="input"
            value={currency}
            onChange={(e) => setCurrency(e.target.value.toUpperCase())}
            placeholder="Valută (RON)"
            style={{ width: 95 }}
          />
          <input
            className="input"
            value={accountPrefix}
            onChange={(e) => setAccountPrefix(e.target.value)}
            placeholder="Prefix (401/4111/371)"
            style={{ width: 135 }}
          />
          <label style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <input type="checkbox" checked={compareMode} onChange={(e) => setCompareMode(e.target.checked)} />
            <span>Comparativă</span>
          </label>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="btn" onClick={load}>
            Recalculează
          </button>
          <button className="btn btn-primary" onClick={handlePrint}>
            Tipărire / PDF
          </button>
        </div>
      </div>

      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {compareMode ? (
        <DataTable
          rows={compareRows}
          columns={compareCols}
          rowKey={(r) => r.cont}
          exportFilename={`balanta-comparativa-${year}-${mm}.csv`}
        />
      ) : (
        <DataTable
          rows={report?.lines ?? []}
          columns={allCols}
          rowKey={(r) => r.cont}
          exportFilename={`balanta-${colCount}col-${year}-${mm}.csv`}
          emptyMessage="Nu există rulaje în perioada selectată."
        />
      )}

      {printHtml && (
        <HtmlPrintPreviewModal
          title={`Balanță de verificare ${mm}/${year}`}
          html={printHtml}
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
}
