import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface AssetClassRow {
  cod: string;
  denumire: string;
  durata_min_ani: number;
  durata_max_ani: number;
  cont_imob: string;
  cont_amort: string;
}

interface FixedAssetRow {
  id: number;
  cod: string;
  denumire: string;
  clasa_cod: string;
  data_achizitie: string;
  data_punere: string;
  valoare_intrare: string;
  amortizare_cumulata: string;
  valoare_ramasa: string;
  durata_luni: number;
  metoda: "LINIARA" | "DEGRESIVA" | "ACCELERATA";
  cont_imob: string;
  cont_amort: string;
  cont_chelt: string;
  stare: "ACTIV" | "CASAT" | "VANDUT";
  data_iesire: string;
  observatii: string;
}

export function FixedAssetsScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [tab, setTab] = useState<"assets" | "classes">("assets");
  const [assets, setAssets] = useState<FixedAssetRow[]>([]);
  const [classes, setClasses] = useState<AssetClassRow[]>([]);

  const mm = String(month).padStart(2, "0");
  const defaultDate = `${year}-${mm}-01`;

  // Asset form
  const [editId, setEditId] = useState<number | null>(null);
  const [cod, setCod] = useState("");
  const [denumire, setDenumire] = useState("");
  const [clasaCod, setClasaCod] = useState("2.2.9");
  const [dataAch, setDataAch] = useState(defaultDate);
  const [valIntrare, setValIntrare] = useState("");
  const [durataLuni, setDurataLuni] = useState("36");
  const [metoda, setMetoda] = useState<"LINIARA" | "DEGRESIVA" | "ACCELERATA">("LINIARA");
  const [contImob, setContImob] = useState("214");
  const [contAmort, setContAmort] = useState("2814");

  // Class form
  const [cCod, setCCod] = useState("");
  const [cDen, setCDen] = useState("");
  const [cMin, setCMin] = useState("3");
  const [cMax, setCMax] = useState("5");
  const [cImob, setCImob] = useState("2131");
  const [cAmort, setCAmort] = useState("2813");

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [printHtml, setPrintHtml] = useState<{ title: string; html: string } | null>(null);
  const [historyModal, setHistoryModal] = useState<{
    asset: FixedAssetRow;
    rows: Array<{ id: number; an: number; luna: number; valoare: string; id_nota: number }>;
  } | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    const [a, c] = await Promise.all([
      rpc<FixedAssetRow[]>("fixedAsset.list"),
      rpc<AssetClassRow[]>("assetClass.list"),
    ]);
    setAssets(a);
    setClasses(c);
  }, [activeCompany, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  function onSelectClass(code: string) {
    setClasaCod(code);
    const hit = classes.find((c) => c.cod === code);
    if (hit) {
      setContImob(hit.cont_imob);
      setContAmort(hit.cont_amort);
      setDurataLuni(String(hit.durata_min_ani * 12));
    }
  }

  async function handleSaveAsset(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      if (editId) {
        await rpc("fixedAsset.update", {
          id: editId,
          denumire,
          clasa_cod: clasaCod,
          data_achizitie: dataAch,
          data_punere: dataAch,
          valoare_intrare: valIntrare,
          durata_luni: Number(durataLuni) || 36,
          metoda,
          cont_imob: contImob,
          cont_amort: contAmort,
        });
        setMsg(`Imobilizarea #${editId} a fost actualizată.`);
      } else {
        await rpc("fixedAsset.create", {
          cod,
          denumire,
          clasa_cod: clasaCod,
          data_achizitie: dataAch,
          data_punere: dataAch,
          valoare_intrare: valIntrare,
          durata_luni: Number(durataLuni) || 36,
          metoda,
          cont_imob: contImob,
          cont_amort: contAmort,
        });
        setMsg(`Imobilizarea '${cod}' a fost adăugată.`);
      }
      setEditId(null);
      setCod("");
      setDenumire("");
      setValIntrare("");
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleRunDepreciation() {
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{ assets_processed: number; total_depreciation: string; id_nota: number }>(
        "fixedAsset.depreciate",
        { year, month }
      );
      setMsg(
        `Amortizare ${mm}/${year} calculată pentru ${res.assets_processed} mijloace fixe — Total: ${res.total_depreciation} RON (Nota #${res.id_nota}).`
      );
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleRevalue(a: FixedAssetRow) {
    const val = window.prompt(`Valoare netă nouă după reevaluare pentru ${a.cod} (curent: ${a.valoare_ramasa} RON):`, a.valoare_ramasa);
    if (!val) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{ id_nota: number }>("fixedAsset.revalue", {
        id: a.id,
        data: `${year}-${mm}-15`,
        new_value: val,
      });
      setMsg(`Imobilizarea ${a.cod} reevaluată la ${val} RON (Nota #${res.id_nota}).`);
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleDispose(a: FixedAssetRow) {
    if (!window.confirm(`Scoateți din evidență (casare) imobilizarea ${a.cod} — ${a.denumire}?`)) return;
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{ id_nota: number }>("fixedAsset.dispose", {
        id: a.id,
        data: `${year}-${mm}-15`,
        stare: "CASAT",
      });
      setMsg(`Imobilizarea ${a.cod} a fost scoasă din evidență (Nota #${res.id_nota}).`);
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleSaveClass(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    try {
      await rpc("assetClass.create", {
        cod: cCod,
        denumire: cDen,
        durata_min_ani: Number(cMin) || 1,
        durata_max_ani: Number(cMax) || 5,
        cont_imob: cImob,
        cont_amort: cAmort,
      });
      setCCod("");
      setCDen("");
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  const assetCols: ColumnDef<FixedAssetRow>[] = [
    { key: "cod", header: "Cod", render: (r) => <strong>{r.cod}</strong> },
    { key: "denumire", header: "Denumire" },
    { key: "clasa_cod", header: "Clasă HG" },
    { key: "data_punere", header: "Punere funcț." },
    { key: "valoare_intrare", header: "Val. intrare", align: "right" },
    { key: "amortizare_cumulata", header: "Amort. cumul.", align: "right" },
    { key: "valoare_ramasa", header: "Val. rămasă", align: "right", render: (r) => <strong>{r.valoare_ramasa}</strong> },
    { key: "durata_luni", header: "Luni", align: "right" },
    {
      key: "stare",
      header: "Stare",
      render: (r) => <span className={`badge ${r.stare === "ACTIV" ? "badge-ok" : "badge-warn"}`}>{r.stare}</span>,
    },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <PermissionGate perm="dre">
            <EditIconButton
              onClick={() => {
                setEditId(r.id);
                setCod(r.cod);
                setDenumire(r.denumire);
                setClasaCod(r.clasa_cod);
                setDataAch(r.data_achizitie);
                setValIntrare(r.valoare_intrare);
                setDurataLuni(String(r.durata_luni));
                setMetoda(r.metoda);
                setContImob(r.cont_imob);
                setContAmort(r.cont_amort);
              }}
            />
          </PermissionGate>
          <button
            type="button"
            className="btn"
            style={{ padding: "2px 6px" }}
            onClick={async () => {
              const res = await rpc<{ html: string }>("report.fixedAssetCardHtml", { asset_id: r.id });
              setPrintHtml({ title: `Fișa mijlocului fix — ${r.cod}`, html: res.html });
            }}
          >
            Fișă MF
          </button>
          <button
            type="button"
            className="btn"
            style={{ padding: "2px 6px" }}
            onClick={async () => {
              const rows = await rpc<Array<{ id: number; an: number; luna: number; valoare: string; id_nota: number }>>(
                "fixedAsset.history",
                { asset_id: r.id }
              );
              setHistoryModal({ asset: r, rows });
            }}
          >
            Istoric amort.
          </button>
          {r.stare === "ACTIV" && (
            <PermissionGate perm="drval">
              <button type="button" className="btn" style={{ padding: "2px 6px" }} onClick={() => handleRevalue(r)}>
                Reev.
              </button>
              <button type="button" className="btn" style={{ padding: "2px 6px" }} onClick={() => handleDispose(r)}>
                Casare
              </button>
            </PermissionGate>
          )}
          <PermissionGate perm="drs">
            <DeleteIconButton
              onClick={async () => {
                if (!window.confirm(`Ștergeți imobilizarea ${r.cod}?`)) return;
                await rpc("fixedAsset.delete", { id: r.id });
                await load();
              }}
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  const classCols: ColumnDef<AssetClassRow>[] = [
    { key: "cod", header: "Cod HG 2139", render: (r) => <strong>{r.cod}</strong> },
    { key: "denumire", header: "Denumire grupă / clasă" },
    { key: "durata_min_ani", header: "Min (ani)", align: "right" },
    { key: "durata_max_ani", header: "Max (ani)", align: "right" },
    { key: "cont_imob", header: "Cont imob." },
    { key: "cont_amort", header: "Cont amort." },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <PermissionGate perm="drs">
          <DeleteIconButton
            onClick={async () => {
              if (!window.confirm(`Ștergeți clasa ${r.cod}?`)) return;
              await rpc("assetClass.delete", { cod: r.cod });
              await load();
            }}
          />
        </PermissionGate>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", gap: 8 }}>
          <button className={`btn ${tab === "assets" ? "btn-primary" : ""}`} onClick={() => setTab("assets")}>
            Registru Imobilizări ({assets.length})
          </button>
          <button className={`btn ${tab === "classes" ? "btn-primary" : ""}`} onClick={() => setTab("classes")}>
            Catalog HG 2139 ({classes.length})
          </button>
        </div>
        {tab === "assets" && (
          <PermissionGate perm="drval">
            <button className="btn btn-primary" onClick={handleRunDepreciation}>
              Calculează amortizare ({mm}/{year})
            </button>
          </PermissionGate>
        )}
      </div>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      {tab === "assets" ? (
        <div style={{ display: "grid", gap: 12 }}>
          <PermissionGate perm={editId ? "dre" : "dra"}>
            <form onSubmit={handleSaveAsset} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Nr. inventar</span>
                <input className="input" value={cod} onChange={(e) => setCod(e.target.value.toUpperCase())} required disabled={Boolean(editId)} style={{ width: 95 }} />
              </label>
              <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 180 }}>
                <span>Denumire mijloc fix</span>
                <input className="input" value={denumire} onChange={(e) => setDenumire(e.target.value)} required />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Clasă HG 2139</span>
                <select className="input" value={clasaCod} onChange={(e) => onSelectClass(e.target.value)}>
                  {classes.map((c) => (
                    <option key={c.cod} value={c.cod}>
                      {c.cod} — {c.denumire.slice(0, 32)}
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Data achiziție</span>
                <input className="input" type="date" value={dataAch} onChange={(e) => setDataAch(e.target.value)} required />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Valoare (RON)</span>
                <input className="input num" value={valIntrare} onChange={(e) => setValIntrare(e.target.value)} required style={{ width: 105 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Durată (luni)</span>
                <input className="input num" type="number" value={durataLuni} onChange={(e) => setDurataLuni(e.target.value)} style={{ width: 75 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Metodă</span>
                <select className="input" value={metoda} onChange={(e) => setMetoda(e.target.value as any)}>
                  <option value="LINIARA">Liniară</option>
                  <option value="DEGRESIVA">Degresivă</option>
                  <option value="ACCELERATA">Accelerată</option>
                </select>
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Cont imob.</span>
                <input className="input" value={contImob} onChange={(e) => setContImob(e.target.value)} style={{ width: 70 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Cont amort.</span>
                <input className="input" value={contAmort} onChange={(e) => setContAmort(e.target.value)} style={{ width: 70 }} />
              </label>
              <button type="submit" className="btn btn-primary">
                {editId ? "Salvează" : "+ Adaugă imobilizare"}
              </button>
              {editId && (
                <button type="button" className="btn" onClick={() => setEditId(null)}>
                  Anulare
                </button>
              )}
            </form>
          </PermissionGate>

          <DataTable rows={assets} columns={assetCols} rowKey={(r) => r.id} exportFilename="imobilizari.csv" />
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <PermissionGate perm="dra">
            <form onSubmit={handleSaveClass} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Cod HG</span>
                <input className="input" value={cCod} onChange={(e) => setCCod(e.target.value)} required style={{ width: 90 }} />
              </label>
              <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 200 }}>
                <span>Denumire</span>
                <input className="input" value={cDen} onChange={(e) => setCDen(e.target.value)} required />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Min ani</span>
                <input className="input num" type="number" value={cMin} onChange={(e) => setCMin(e.target.value)} style={{ width: 70 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Max ani</span>
                <input className="input num" type="number" value={cMax} onChange={(e) => setCMax(e.target.value)} style={{ width: 70 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Cont imob.</span>
                <input className="input" value={cImob} onChange={(e) => setCImob(e.target.value)} style={{ width: 75 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Cont amort.</span>
                <input className="input" value={cAmort} onChange={(e) => setCAmort(e.target.value)} style={{ width: 75 }} />
              </label>
              <button type="submit" className="btn btn-primary">
                + Adaugă clasă
              </button>
            </form>
          </PermissionGate>

          <DataTable rows={classes} columns={classCols} rowKey={(r) => r.cod} exportFilename="clase-imobilizari.csv" />
        </div>
      )}

      {historyModal && (
        <div className="modal-backdrop" onClick={() => setHistoryModal(null)}>
          <div className="modal-box" style={{ width: "min(560px, calc(100vw - 32px))" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>
              Istoric amortizare — {historyModal.asset.cod} ({historyModal.asset.denumire})
            </h3>
            <div style={{ display: "flex", gap: 16, fontSize: 13, color: "var(--muted)", marginBottom: 10 }}>
              <span>Intrare: <strong>{historyModal.asset.valoare_intrare} RON</strong></span>
              <span>Amortizat: <strong>{historyModal.asset.amortizare_cumulata} RON</strong></span>
              <span>Rămas: <strong>{historyModal.asset.valoare_ramasa} RON</strong></span>
            </div>
            {historyModal.rows.length === 0 ? (
              <p style={{ color: "var(--muted)" }}>Nu există amortizări lunare înregistrate.</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr><th>Luna / Anul</th><th style={{ textAlign: "right" }}>Amortizare (RON)</th><th style={{ textAlign: "right" }}>Notă contabilă</th></tr>
                </thead>
                <tbody>
                  {historyModal.rows.map((h) => (
                    <tr key={h.id}>
                      <td><strong>{String(h.luna).padStart(2, "0")}/{h.an}</strong></td>
                      <td className="num">{h.valoare}</td>
                      <td className="num">{h.id_nota ? `#${h.id_nota}` : "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
              <button type="button" className="btn btn-primary" onClick={() => setHistoryModal(null)}>
                Închide
              </button>
            </div>
          </div>
        </div>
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
