import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface AccountRow {
  cont: string;
  denumire: string;
  tip: string;
  deb_init: string;
  cred_init: string;
  cod_valuta: string;
  blocat: number;
}

export function AccountsScreen() {
  const { activeCompany, rpc } = useSession();
  const [rows, setRows] = useState<AccountRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [editingCont, setEditingCont] = useState<string | null>(null);
  const [cont, setCont] = useState("");
  const [denumire, setDenumire] = useState("");
  const [tip, setTip] = useState<"A" | "P" | "B">("B");
  const [debInit, setDebInit] = useState("0.00");
  const [credInit, setCredInit] = useState("0.00");

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    try {
      const data = await rpc<AccountRow[]>("account.list", { includeBlocked: false });
      setRows(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  function resetForm() {
    setEditingCont(null);
    setCont("");
    setDenumire("");
    setTip("B");
    setDebInit("0.00");
    setCredInit("0.00");
  }

  function startEdit(r: AccountRow) {
    setError(null);
    setEditingCont(r.cont);
    setCont(r.cont);
    setDenumire(r.denumire);
    setTip((r.tip === "A" || r.tip === "P" ? r.tip : "B") as "A" | "P" | "B");
    setDebInit(r.deb_init);
    setCredInit(r.cred_init);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      if (editingCont) {
        await rpc("account.update", { cont: editingCont, denumire, tip, deb_init: debInit, cred_init: credInit });
      } else {
        await rpc("account.create", { cont, denumire, tip, deb_init: debInit, cred_init: credInit });
      }
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(r: AccountRow) {
    if (!window.confirm(`Ștergeți contul ${r.cont} — ${r.denumire}?`)) return;
    setError(null);
    try {
      await rpc("account.delete", { cont: r.cont });
      if (editingCont === r.cont) resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const columns: ColumnDef<AccountRow>[] = [
    { key: "cont", header: "Cont", render: (r) => <strong>{r.cont}</strong> },
    { key: "denumire", header: "Denumire" },
    { key: "tip", header: "Tip", align: "center" },
    { key: "deb_init", header: "SI Debit", align: "right" },
    { key: "cred_init", header: "SI Credit", align: "right" },
    { key: "cod_valuta", header: "Valută", align: "center" },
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
      <PermissionGate perm={editingCont ? "dre" : "dra"}>
        <form onSubmit={handleSubmit} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Cont (ex: 401.0001)</span>
            <input
              className="input"
              value={cont}
              onChange={(e) => setCont(e.target.value)}
              required
              disabled={Boolean(editingCont)}
              style={{ width: 130 }}
            />
          </label>
          <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 200 }}>
            <span>Denumire cont</span>
            <input className="input" value={denumire} onChange={(e) => setDenumire(e.target.value)} required />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Tip</span>
            <select className="input" value={tip} onChange={(e) => setTip(e.target.value as "A" | "P" | "B")}>
              <option value="A">A (Activ)</option>
              <option value="P">P (Pasiv)</option>
              <option value="B">B (Bifuncțional)</option>
            </select>
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>SI Debit</span>
            <input className="input num" value={debInit} onChange={(e) => setDebInit(e.target.value)} style={{ width: 95 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>SI Credit</span>
            <input className="input num" value={credInit} onChange={(e) => setCredInit(e.target.value)} style={{ width: 95 }} />
          </label>
          <button type="submit" className="btn btn-primary">
            {editingCont ? "Salvează" : "+ Adaugă cont"}
          </button>
          {editingCont && (
            <button type="button" className="btn" onClick={resetForm}>
              Anulare
            </button>
          )}
        </form>
      </PermissionGate>

      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(r) => r.cont}
        searchPlaceholder="Caută cont sau denumire..."
        exportFilename="plan-conturi.csv"
      />
    </div>
  );
}
