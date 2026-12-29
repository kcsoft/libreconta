import { useCallback, useEffect, useState, type FormEvent } from "react";
import { EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface CurrencyRow {
  cod: string;
  denumire: string;
  curs_an: string;
}

export function FxRatesScreen() {
  const { activeCompany, rpc } = useSession();
  const [rows, setRows] = useState<CurrencyRow[]>([]);
  const [cod, setCod] = useState("EUR");
  const [denumire, setDenumire] = useState("Euro");
  const [curs, setCurs] = useState("4.9770");
  const [syncBusy, setSyncBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setErr(null);
    try {
      setRows(await rpc<CurrencyRow[]>("fx.list"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSyncBnr() {
    setErr(null);
    setMsg(null);
    setSyncBusy(true);
    try {
      const res = await rpc<{ date: string; updated: number; currencies: CurrencyRow[] }>("fx.syncBnr");
      setRows(res.currencies);
      setMsg(`Cursuri BNR sincronizate (${res.date || "azi"}): ${res.updated} valute actualizate.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSyncBusy(false);
    }
  }

  async function handleUpsert(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const saved = await rpc<CurrencyRow>("fx.upsert", {
        cod: cod.trim().toUpperCase(),
        denumire: denumire.trim(),
        curs_an: curs.trim(),
      });
      setMsg(`Cursul pentru ${saved.cod} a fost salvat: ${saved.curs_an} RON.`);
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  const columns: ColumnDef<CurrencyRow>[] = [
    { key: "cod", header: "Cod valută", render: (r) => <strong>{r.cod}</strong> },
    { key: "denumire", header: "Denumire" },
    { key: "curs_an", header: "Curs (RON)", align: "right", render: (r) => <strong>{r.curs_an}</strong> },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <EditIconButton
          onClick={() => {
            setCod(r.cod);
            setDenumire(r.denumire);
            setCurs(r.curs_an);
          }}
        />
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h3 style={{ margin: 0 }}>Cursuri valutare (BNR &amp; nomenclator valute)</h3>
          <div style={{ color: "var(--muted)", fontSize: 12 }}>
            Actualizează cursurile din feed-ul oficial BNR (<code>bnr.ro/nbrfxrates.xml</code>) sau editează manual.
          </div>
        </div>
        <PermissionGate perm="dre">
          <button className="btn btn-primary" onClick={handleSyncBnr} disabled={syncBusy}>
            {syncBusy ? "Sincronizare BNR..." : "Sincronizează curs BNR"}
          </button>
        </PermissionGate>
      </div>

      <PermissionGate perm="dre">
        <form onSubmit={handleUpsert} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Cod valută</span>
            <input
              className="input"
              value={cod}
              onChange={(e) => setCod(e.target.value.toUpperCase())}
              required
              style={{ width: 90 }}
            />
          </label>
          <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 180 }}>
            <span>Denumire</span>
            <input className="input" value={denumire} onChange={(e) => setDenumire(e.target.value)} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Curs (RON)</span>
            <input className="input num" value={curs} onChange={(e) => setCurs(e.target.value)} required style={{ width: 110 }} />
          </label>
          <button type="submit" className="btn btn-primary">
            Salvează curs
          </button>
        </form>
      </PermissionGate>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(r) => r.cod}
        searchPlaceholder="Caută valută (EUR, USD, GBP...)"
        exportFilename="cursuri-valutare.csv"
      />
    </div>
  );
}
