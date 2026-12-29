import { useCallback, useEffect, useState } from "react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { useSession } from "../../state/session";

interface LedgerLine {
  data: string;
  id_nota: number;
  ndp: string;
  fel_d: string;
  explicatie: string;
  corespondent: string;
  debit: string;
  credit: string;
  sold_d: string;
  sold_c: string;
}

export function AccountLedgerScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [accounts, setAccounts] = useState<LookupOption[]>([]);
  const [cont, setCont] = useState("5121");
  const [currency, setCurrency] = useState("");
  const [batchAccounts, setBatchAccounts] = useState("401,4111,5121,5311");
  const [rows, setRows] = useState<LedgerLine[]>([]);
  const [printHtml, setPrintHtml] = useState<string | null>(null);

  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fromDate = `${year}-${mm}-01`;
  const toDate = `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;

  useEffect(() => {
    if (!activeCompany) return;
    rpc<Array<{ cont: string; denumire: string }>>("account.list")
      .then((list) => setAccounts(list.map((a) => ({ value: a.cont, label: a.denumire }))))
      .catch(() => {});
  }, [activeCompany, rpc]);

  const load = useCallback(async () => {
    if (!activeCompany || !cont) return;
    const data = currency.trim()
      ? await rpc<LedgerLine[]>("journal.currencyLedger", { cont, currency: currency.trim(), fromDate, toDate })
      : await rpc<LedgerLine[]>("journal.ledger", { cont, fromDate, toDate });
    setRows(data);
  }, [activeCompany, cont, currency, fromDate, toDate, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handlePrint() {
    const res = await rpc<{ html: string }>("report.ledgerHtml", { cont, fromDate, toDate });
    setPrintHtml(res.html);
  }

  async function handleBatchPrint() {
    const list = batchAccounts
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (list.length === 0) return;
    const res = await rpc<{ html: string }>("report.multiLedgerHtml", { accounts: list, fromDate, toDate });
    setPrintHtml(res.html);
  }

  const columns: ColumnDef<LedgerLine>[] = [
    { key: "data", header: "Data" },
    { key: "ndp", header: "Document", render: (r) => `${r.fel_d} ${r.ndp}` },
    { key: "explicatie", header: "Explicație" },
    { key: "corespondent", header: "Corespondent" },
    { key: "debit", header: "Debit", align: "right" },
    { key: "credit", header: "Credit", align: "right" },
    { key: "sold_d", header: "Sold D", align: "right" },
    { key: "sold_c", header: "Sold C", align: "right" },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ minWidth: 260 }}>
          <LookupSelect options={accounts} value={cont} onChange={setCont} placeholder="Alege cont (ex: 5121, 401.0001)..." />
        </div>
        <input
          className="input"
          value={currency}
          onChange={(e) => setCurrency(e.target.value.toUpperCase())}
          placeholder="Valută (opțional: EUR)"
          style={{ width: 150 }}
        />
        <button className="btn btn-primary" onClick={load}>
          Actualizează
        </button>
        <button className="btn" onClick={handlePrint}>
          Tipărire / PDF
        </button>
        <div style={{ display: "inline-flex", gap: 6, marginLeft: "auto", alignItems: "center" }}>
          <input
            className="input"
            value={batchAccounts}
            onChange={(e) => setBatchAccounts(e.target.value)}
            placeholder="Conturi lot (ex: 401,4111)"
            style={{ width: 170 }}
          />
          <button className="btn" onClick={handleBatchPrint}>
            Tipărire lot
          </button>
        </div>
      </div>
      <DataTable rows={rows} columns={columns} rowKey={(_, i) => i} exportFilename={`fisa-cont-${cont}.csv`} />
      {printHtml && <HtmlPrintPreviewModal title={`Fișă de Cont — ${cont}`} html={printHtml} onClose={() => setPrintHtml(null)} />}
    </div>
  );
}
