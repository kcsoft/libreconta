import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface WarehouseRow {
  cod: string;
  denumire: string;
  gestionar: string;
  tip_eval: number;
  glob_371: string;
  glob_378: string;
  glob_707: string;
  proctva: string;
}

export function WarehousesScreen() {
  const { activeCompany, rpc } = useSession();
  const [rows, setRows] = useState<WarehouseRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editingCod, setEditingCod] = useState<string | null>(null);
  const [denumire, setDenumire] = useState("");
  const [gestionar, setGestionar] = useState("");
  const [tipEval, setTipEval] = useState("0");

  const load = useCallback(async () => {
    if (!activeCompany) return;
    try {
      setRows(await rpc<WarehouseRow[]>("warehouse.list"));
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
    setGestionar("");
    setTipEval("0");
  }

  function startEdit(r: WarehouseRow) {
    setError(null);
    setEditingCod(r.cod);
    setDenumire(r.denumire);
    setGestionar(r.gestionar);
    setTipEval(String(r.tip_eval));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      if (editingCod) {
        await rpc("warehouse.update", { cod: editingCod, denumire, gestionar, tip_eval: Number(tipEval) });
      } else {
        await rpc("warehouse.create", { denumire, gestionar, tip_eval: Number(tipEval) });
      }
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(r: WarehouseRow) {
    if (!window.confirm(`Ștergeți gestiunea ${r.cod} — ${r.denumire}?`)) return;
    setError(null);
    try {
      await rpc("warehouse.delete", { cod: r.cod });
      if (editingCod === r.cod) resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const columns: ColumnDef<WarehouseRow>[] = [
    { key: "cod", header: "Cod", render: (r) => <strong>{r.cod}</strong> },
    { key: "denumire", header: "Denumire gestiune" },
    { key: "gestionar", header: "Gestionar" },
    {
      key: "tip_eval",
      header: "Evaluare",
      render: (r) => (r.tip_eval === 1 ? "Global-valoric" : "Cantitativ-valoric"),
    },
    { key: "glob_371", header: "Cont 371", align: "center" },
    { key: "glob_378", header: "Cont 378", align: "center" },
    { key: "proctva", header: "TVA %", align: "right" },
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
        <form onSubmit={handleSubmit} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 200 }}>
            <span>Denumire gestiune{editingCod ? ` (${editingCod})` : ""}</span>
            <input className="input" value={denumire} onChange={(e) => setDenumire(e.target.value)} required />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Gestionar</span>
            <input className="input" value={gestionar} onChange={(e) => setGestionar(e.target.value)} style={{ width: 180 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Tip evaluare</span>
            <select className="input" value={tipEval} onChange={(e) => setTipEval(e.target.value)}>
              <option value="0">Cantitativ-valoric</option>
              <option value="1">Global-valoric (retail)</option>
            </select>
          </label>
          <button type="submit" className="btn btn-primary">
            {editingCod ? "Salvează" : "+ Adaugă gestiune"}
          </button>
          {editingCod && (
            <button type="button" className="btn" onClick={resetForm}>
              Anulare
            </button>
          )}
        </form>
      </PermissionGate>

      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      <DataTable rows={rows} columns={columns} rowKey={(r) => r.cod} exportFilename="gestiuni.csv" />
    </div>
  );
}
