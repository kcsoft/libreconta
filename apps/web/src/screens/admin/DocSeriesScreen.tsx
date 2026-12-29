import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface DocSeriesRow {
  id: number;
  doc_type: string;
  series: string;
  branch: string;
  start_no: number;
  end_no: number;
  current_no: number;
  active: number;
}

interface TaxRegimeRow {
  id: number;
  valid_from: string;
  valid_to: string;
  vat_regime: "LUNAR" | "TRIMESTRIAL" | "NEPLATITOR";
  is_tvai: number;
  profit_tax_regime: "MICRO" | "PROFIT" | "ONG";
  notes: string;
}

const DOC_TYPES = [
  "FACTURA_IESIRE",
  "CHITANTA",
  "AVIZ",
  "NIR",
  "BON_CONSUM",
  "TRANSFER",
  "NC",
  "DP",
  "DI",
  "OP",
];

export function DocSeriesScreen() {
  const { activeCompany, rpc } = useSession();
  const [tab, setTab] = useState<"series" | "tax">("series");

  // Series (`marje`)
  const [seriesList, setSeriesList] = useState<DocSeriesRow[]>([]);
  const [editSeriesId, setEditSeriesId] = useState<number | null>(null);
  const [docType, setDocType] = useState("FACTURA_IESIRE");
  const [series, setSeries] = useState("FAC");
  const [branch, setBranch] = useState("");
  const [startNo, setStartNo] = useState("1");
  const [endNo, setEndNo] = useState("999999");
  const [currentNo, setCurrentNo] = useState("0");

  // Tax regime history (`adsoc_tva`)
  const [taxList, setTaxList] = useState<TaxRegimeRow[]>([]);
  const [editTaxId, setEditTaxId] = useState<number | null>(null);
  const [validFrom, setValidFrom] = useState("2026-01-01");
  const [validTo, setValidTo] = useState("");
  const [vatRegime, setVatRegime] = useState<"LUNAR" | "TRIMESTRIAL" | "NEPLATITOR">("LUNAR");
  const [isTvai, setIsTvai] = useState(false);
  const [profitRegime, setProfitRegime] = useState<"MICRO" | "PROFIT" | "ONG">("MICRO");
  const [notes, setNotes] = useState("");

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    const [s, t] = await Promise.all([
      rpc<DocSeriesRow[]>("docSeries.list"),
      rpc<TaxRegimeRow[]>("taxRegime.list"),
    ]);
    setSeriesList(s);
    setTaxList(t);
  }, [activeCompany, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSaveSeries(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      if (editSeriesId) {
        await rpc("docSeries.update", {
          id: editSeriesId,
          series,
          branch,
          start_no: Number(startNo) || 1,
          end_no: Number(endNo) || 999999,
          current_no: Number(currentNo) || 0,
        });
        setMsg(`Seria #${editSeriesId} a fost actualizată.`);
      } else {
        await rpc("docSeries.create", {
          doc_type: docType,
          series,
          branch,
          start_no: Number(startNo) || 1,
          end_no: Number(endNo) || 999999,
          current_no: Number(currentNo) || 0,
        });
        setMsg(`Seria '${series}' pentru ${docType} a fost adăugată.`);
      }
      setEditSeriesId(null);
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleDeleteSeries(row: DocSeriesRow) {
    if (!window.confirm(`Ștergeți seria ${row.series} (${row.doc_type})?`)) return;
    await rpc("docSeries.delete", { id: row.id });
    await load();
  }

  async function handleSaveTax(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      if (editTaxId) {
        await rpc("taxRegime.update", {
          id: editTaxId,
          valid_from: validFrom,
          valid_to: validTo,
          vat_regime: vatRegime,
          is_tvai: isTvai,
          profit_tax_regime: profitRegime,
          notes,
        });
        setMsg(`Perioada fiscală #${editTaxId} a fost actualizată.`);
      } else {
        await rpc("taxRegime.create", {
          valid_from: validFrom,
          valid_to: validTo,
          vat_regime: vatRegime,
          is_tvai: isTvai,
          profit_tax_regime: profitRegime,
          notes,
        });
        setMsg(`Regimul fiscal din ${validFrom} a fost salvat.`);
      }
      setEditTaxId(null);
      setNotes("");
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleDeleteTax(row: TaxRegimeRow) {
    if (!window.confirm(`Ștergeți înregistrarea de regim fiscal din ${row.valid_from}?`)) return;
    await rpc("taxRegime.delete", { id: row.id });
    await load();
  }

  const seriesCols: ColumnDef<DocSeriesRow>[] = [
    { key: "doc_type", header: "Tip document", render: (r) => <strong>{r.doc_type}</strong> },
    { key: "series", header: "Serie" },
    { key: "branch", header: "Filială" },
    { key: "start_no", header: "Nr. început", align: "right" },
    { key: "end_no", header: "Nr. sfârșit", align: "right" },
    { key: "current_no", header: "Nr. curent", align: "right", render: (r) => <strong>{r.current_no}</strong> },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 6 }}>
          <PermissionGate perm="dre">
            <EditIconButton
              onClick={() => {
                setEditSeriesId(r.id);
                setDocType(r.doc_type);
                setSeries(r.series);
                setBranch(r.branch);
                setStartNo(String(r.start_no));
                setEndNo(String(r.end_no));
                setCurrentNo(String(r.current_no));
              }}
            />
          </PermissionGate>
          <PermissionGate perm="drs">
            <DeleteIconButton onClick={() => handleDeleteSeries(r)} />
          </PermissionGate>
        </div>
      ),
    },
  ];

  const taxCols: ColumnDef<TaxRegimeRow>[] = [
    { key: "valid_from", header: "Valabil de la", render: (r) => <strong>{r.valid_from}</strong> },
    { key: "valid_to", header: "Până la", render: (r) => r.valid_to || "Prezent" },
    { key: "vat_regime", header: "Regim TVA" },
    {
      key: "is_tvai",
      header: "TVA la încasare",
      align: "center",
      render: (r) => (r.is_tvai ? <span className="badge badge-warn">DA</span> : "Nu"),
    },
    { key: "profit_tax_regime", header: "Impozit" },
    { key: "notes", header: "Observații" },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 6 }}>
          <EditIconButton
            onClick={() => {
              setEditTaxId(r.id);
              setValidFrom(r.valid_from);
              setValidTo(r.valid_to);
              setVatRegime(r.vat_regime);
              setIsTvai(Boolean(r.is_tvai));
              setProfitRegime(r.profit_tax_regime);
              setNotes(r.notes);
            }}
          />
          <DeleteIconButton onClick={() => handleDeleteTax(r)} />
        </div>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8 }}>
        <button className={`btn ${tab === "series" ? "btn-primary" : ""}`} onClick={() => setTab("series")}>
          Serii &amp; Numere documente (`marje`)
        </button>
        <button className={`btn ${tab === "tax" ? "btn-primary" : ""}`} onClick={() => setTab("tax")}>
          Istoric Impozit &amp; TVA (`adsoc_tva`)
        </button>
      </div>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      {tab === "series" ? (
        <div style={{ display: "grid", gap: 12 }}>
          <PermissionGate perm={editSeriesId ? "dre" : "dra"}>
            <form onSubmit={handleSaveSeries} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Tip document</span>
                <select className="input" value={docType} onChange={(e) => setDocType(e.target.value)} disabled={Boolean(editSeriesId)}>
                  {DOC_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Serie</span>
                <input className="input" value={series} onChange={(e) => setSeries(e.target.value.toUpperCase())} required style={{ width: 90 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Filială</span>
                <input className="input" value={branch} onChange={(e) => setBranch(e.target.value)} placeholder="Sediu" style={{ width: 100 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Start</span>
                <input className="input num" type="number" value={startNo} onChange={(e) => setStartNo(e.target.value)} style={{ width: 85 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Sfârșit</span>
                <input className="input num" type="number" value={endNo} onChange={(e) => setEndNo(e.target.value)} style={{ width: 100 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Nr. curent</span>
                <input className="input num" type="number" value={currentNo} onChange={(e) => setCurrentNo(e.target.value)} style={{ width: 85 }} />
              </label>
              <button type="submit" className="btn btn-primary">
                {editSeriesId ? "Salvează serie" : "+ Adaugă serie"}
              </button>
              {editSeriesId && (
                <button type="button" className="btn" onClick={() => setEditSeriesId(null)}>
                  Anulare
                </button>
              )}
            </form>
          </PermissionGate>

          <DataTable rows={seriesList} columns={seriesCols} rowKey={(r) => r.id} exportFilename="serii-documente.csv" />
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <form onSubmit={handleSaveTax} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3 }}>
              <span>De la data</span>
              <input className="input" type="date" value={validFrom} onChange={(e) => setValidFrom(e.target.value)} required />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Până la (opțional)</span>
              <input className="input" type="date" value={validTo} onChange={(e) => setValidTo(e.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Regim TVA</span>
              <select className="input" value={vatRegime} onChange={(e) => setVatRegime(e.target.value as any)}>
                <option value="LUNAR">Plătitor TVA Lunar</option>
                <option value="TRIMESTRIAL">Plătitor TVA Trimestrial</option>
                <option value="NEPLATITOR">Neplătitor TVA</option>
              </select>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Impozit</span>
              <select className="input" value={profitRegime} onChange={(e) => setProfitRegime(e.target.value as any)}>
                <option value="MICRO">Microîntreprindere</option>
                <option value="PROFIT">Impozit pe profit</option>
                <option value="ONG">ONG / Non-profit</option>
              </select>
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, paddingBottom: 6 }}>
              <input type="checkbox" checked={isTvai} onChange={(e) => setIsTvai(e.target.checked)} />
              <span>TVA la încasare</span>
            </label>
            <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 160 }}>
              <span>Observații</span>
              <input className="input" value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Ex: Trecere la impozit profit" />
            </label>
            <button type="submit" className="btn btn-primary">
              {editTaxId ? "Salvează" : "+ Adaugă perioadă"}
            </button>
            {editTaxId && (
              <button type="button" className="btn" onClick={() => setEditTaxId(null)}>
                Anulare
              </button>
            )}
          </form>

          <DataTable rows={taxList} columns={taxCols} rowKey={(r) => r.id} exportFilename="istoric-regim-fiscal.csv" />
        </div>
      )}
    </div>
  );
}
