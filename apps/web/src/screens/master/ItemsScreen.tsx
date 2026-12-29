import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface ItemRow {
  cod: string;
  denumire: string;
  um: string;
  tva: string;
  tip: string;
  den_tip: string;
  pret_vanz: string;
  pret_v_tva: string;
  cod_bare: number;
  grupa: string;
  cod_nc?: string;
  stoc_min?: string;
  stoc_max?: string;
  is_sgr?: number;
  sgr_valoare?: string;
}

export function ItemsScreen() {
  const { activeCompany, rpc } = useSession();
  const [rows, setRows] = useState<ItemRow[]>([]);
  const [itemTypes, setItemTypes] = useState<Array<{ cod: string; denumire: string }>>([]);
  const [grupe, setGrupe] = useState<Array<{ cod: string; denumire: string; tip?: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [editingCod, setEditingCod] = useState<string | null>(null);
  const [denumire, setDenumire] = useState("");
  const [um, setUm] = useState("BUC");
  const [tva, setTva] = useState("21.00");
  const [pretVanz, setPretVanz] = useState("0.00");
  const [tip, setTip] = useState("01");
  const [grupa, setGrupa] = useState("");
  const [codBare, setCodBare] = useState("");
  const [codNc, setCodNc] = useState("");
  const [stocMin, setStocMin] = useState("0");
  const [stocMax, setStocMax] = useState("0");
  const [isSgr, setIsSgr] = useState(false);
  const [sgrValoare, setSgrValoare] = useState("0.50");

  const load = useCallback(async () => {
    if (!activeCompany) return;
    try {
      const [its, types, grps] = await Promise.all([
        rpc<ItemRow[]>("item.list"),
        rpc<Array<{ cod: string; denumire: string }>>("masterExt.itemTypes.list").catch(() => []),
        rpc<Array<{ cod: string; denumire: string; tip?: string }>>("masterExt.catalog.list", { kind: "grupe" }).catch(
          () => []
        ),
      ]);
      setRows(its);
      setItemTypes(types);
      setGrupe(grps.filter((g) => !g.tip || g.tip === "ARTICOLE"));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  function resetForm() {
    setEditingCod(null);
    setDenumire("");
    setUm("BUC");
    setTva("21.00");
    setPretVanz("0.00");
    setTip("01");
    setGrupa("");
    setCodBare("");
    setCodNc("");
    setStocMin("0");
    setStocMax("0");
    setIsSgr(false);
    setSgrValoare("0.50");
  }

  function startEdit(r: ItemRow) {
    setError(null);
    setEditingCod(r.cod);
    setDenumire(r.denumire);
    setUm(r.um);
    setTva(Number(r.tva).toFixed(2));
    setPretVanz(r.pret_vanz);
    setTip(r.tip || "01");
    setGrupa(r.grupa || "");
    setCodBare(r.cod_bare ? String(r.cod_bare) : "");
    setCodNc(r.cod_nc || "");
    setStocMin(r.stoc_min || "0");
    setStocMax(r.stoc_max || "0");
    setIsSgr(Boolean(r.is_sgr));
    setSgrValoare(r.sgr_valoare || "0.50");
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const matchedType = itemTypes.find((t) => t.cod === tip);
    const common = {
      denumire,
      um,
      tva,
      pret_vanz: pretVanz,
      tip,
      den_tip: matchedType?.denumire,
      grupa,
      cod_bare: codBare.trim() ? Number(codBare) || 0 : 0,
      cod_nc: codNc,
      stoc_min: stocMin || "0",
      stoc_max: stocMax || "0",
      is_sgr: isSgr,
      sgr_valoare: isSgr ? sgrValoare || "0.50" : "0.00",
    };
    try {
      if (editingCod) {
        await rpc("item.update", { cod: editingCod, ...common });
      } else {
        await rpc("item.create", common);
      }
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(r: ItemRow) {
    if (!window.confirm(`Ștergeți articolul ${r.cod} — ${r.denumire}?`)) return;
    setError(null);
    try {
      await rpc("item.delete", { cod: r.cod });
      if (editingCod === r.cod) resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const columns: ColumnDef<ItemRow>[] = [
    { key: "cod", header: "Cod", render: (r) => <strong>{r.cod}</strong> },
    { key: "denumire", header: "Denumire articol" },
    { key: "um", header: "UM", align: "center" },
    { key: "den_tip", header: "Tip" },
    { key: "grupa", header: "Grupă" },
    { key: "cod_nc", header: "Cod NC" },
    { key: "tva", header: "TVA %", align: "right" },
    { key: "pret_vanz", header: "Preț net", align: "right" },
    { key: "pret_v_tva", header: "Preț cu TVA", align: "right" },
    {
      key: "is_sgr",
      header: "SGR",
      align: "center",
      render: (r) => (r.is_sgr ? <span className="badge badge-ok">{r.sgr_valoare || "0.50"}</span> : "—"),
    },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 6 }}>
          <PermissionGate perm="dre">
            <EditIconButton onClick={() => startEdit(r)} />
          </PermissionGate>
          <PermissionGate perm="drs">
            <DeleteIconButton onClick={() => handleDelete(r)} />
          </PermissionGate>
        </div>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <PermissionGate perm={editingCod ? "dre" : "dra"}>
        <form onSubmit={handleSubmit} className="card" style={{ display: "grid", gap: 8 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 200 }}>
              <span>Denumire articol / serviciu{editingCod ? ` (${editingCod})` : ""}</span>
              <input className="input" value={denumire} onChange={(e) => setDenumire(e.target.value)} required />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>UM</span>
              <input className="input" value={um} onChange={(e) => setUm(e.target.value)} style={{ width: 68 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Tip articol</span>
              <select className="input" value={tip} onChange={(e) => setTip(e.target.value)} style={{ width: 130 }}>
                <option value="01">01 — Marfă</option>
                {itemTypes
                  .filter((t) => t.cod !== "01")
                  .map((t) => (
                    <option key={t.cod} value={t.cod}>
                      {t.cod} — {t.denumire}
                    </option>
                  ))}
              </select>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Grupă</span>
              <input className="input" list="items-grupe" value={grupa} onChange={(e) => setGrupa(e.target.value)} placeholder="Grupă..." style={{ width: 110 }} />
              <datalist id="items-grupe">
                {grupe.map((g) => (
                  <option key={g.cod} value={g.cod}>
                    {g.denumire}
                  </option>
                ))}
              </datalist>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>TVA %</span>
              <select className="input" value={tva} onChange={(e) => setTva(e.target.value)}>
                <option value="21.00">21% (Standard)</option>
                <option value="11.00">11% (Redusă)</option>
                <option value="0.00">0% (Scutit)</option>
                <optgroup label="Cote istorice (până la 31.07.2025)">
                  <option value="19.00">19%</option>
                  <option value="9.00">9%</option>
                  <option value="5.00">5%</option>
                </optgroup>
              </select>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Preț net (RON)</span>
              <input className="input num" value={pretVanz} onChange={(e) => setPretVanz(e.target.value)} style={{ width: 100 }} />
            </label>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Cod bare (EAN)</span>
              <input className="input" value={codBare} onChange={(e) => setCodBare(e.target.value)} placeholder="594..." style={{ width: 140 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Cod NC (SAF-T / e-Transport)</span>
              <input className="input" value={codNc} onChange={(e) => setCodNc(e.target.value)} placeholder="84713000" style={{ width: 120 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Stoc min</span>
              <input className="input num" value={stocMin} onChange={(e) => setStocMin(e.target.value)} style={{ width: 80 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Stoc max</span>
              <input className="input num" value={stocMax} onChange={(e) => setStocMax(e.target.value)} style={{ width: 80 }} />
            </label>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, paddingBottom: 6 }}>
              <input type="checkbox" checked={isSgr} onChange={(e) => setIsSgr(e.target.checked)} />
              <span>Ambalaj SGR</span>
            </label>
            {isSgr && (
              <label style={{ display: "grid", gap: 3 }}>
                <span>Garanție SGR</span>
                <input className="input num" value={sgrValoare} onChange={(e) => setSgrValoare(e.target.value)} style={{ width: 76 }} />
              </label>
            )}
            <button type="submit" className="btn btn-primary">
              {editingCod ? "Salvează" : "+ Adaugă articol"}
            </button>
            {editingCod && (
              <button type="button" className="btn" onClick={resetForm}>
                Anulare
              </button>
            )}
          </div>
        </form>
      </PermissionGate>

      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      <DataTable rows={rows} columns={columns} rowKey={(r) => r.cod} exportFilename="articole.csv" />
    </div>
  );
}
