import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { XmlPreviewModal } from "../../components/HtmlPrintPreview";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

type BilantForm = "F10" | "F20" | "F30" | "F40";

interface BilantRow {
  id: number;
  form: BilantForm;
  row_code: string;
  label: string;
  formula: string;
  prev_year: string;
  curr_year: string;
}

export function BilantScreen() {
  const { activeCompany, year, rpc } = useSession();
  const [form, setForm] = useState<BilantForm>("F10");
  const [rows, setRows] = useState<BilantRow[]>([]);

  // Formula editor (`bilant_exp1`)
  const [rowCode, setRowCode] = useState("");
  const [label, setLabel] = useState("");
  const [formula, setFormula] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [xmlModal, setXmlModal] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setErr(null);
    try {
      setRows(await rpc<BilantRow[]>("bilant.compute", { form, year }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, form, year, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleSaveFormula(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await rpc("bilant.formula.save", { form, row_code: rowCode, label, formula });
      setMsg(`Formula rând ${rowCode} (${form}) a fost salvată.`);
      setRowCode("");
      setLabel("");
      setFormula("");
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  const columns: ColumnDef<BilantRow>[] = [
    { key: "row_code", header: "Rd.", render: (r) => <strong>{r.row_code}</strong> },
    { key: "label", header: "Denumire indicator" },
    { key: "formula", header: "Formulă calcul (`bilant_exp1`)", render: (r) => <code>{r.formula}</code> },
    { key: "prev_year", header: `An ${year - 1} (RON)`, align: "right" },
    { key: "curr_year", header: `An ${year} (RON)`, align: "right", render: (r) => <strong>{r.curr_year}</strong> },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 6 }}>
          <PermissionGate perm="dre">
            <EditIconButton
              onClick={() => {
                setRowCode(r.row_code);
                setLabel(r.label);
                setFormula(r.formula);
              }}
            />
          </PermissionGate>
          <PermissionGate perm="drs">
            <DeleteIconButton
              onClick={async () => {
                if (!window.confirm(`Ștergeți rândul ${r.row_code}?`)) return;
                await rpc("bilant.formula.delete", { id: r.id });
                await load();
              }}
            />
          </PermissionGate>
        </div>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <div style={{ display: "flex", gap: 8 }}>
          {(["F10", "F20", "F30", "F40"] as BilantForm[]).map((f) => (
            <button key={f} className={`btn ${form === f ? "btn-primary" : ""}`} onClick={() => setForm(f)}>
              {f === "F10"
                ? "F10 — Bilanț"
                : f === "F20"
                  ? "F20 — Profit și Pierdere"
                  : f === "F30"
                    ? "F30 — Date Informative"
                    : "F40 — Active Imobilizate"}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            className="btn btn-primary"
            onClick={async () => {
              const res = await rpc<{ xml: string }>("bilant.exportXml", { year });
              setXmlModal(res.xml);
            }}
          >
            Export Bilanț XML (F10–F40)
          </button>
          <button className="btn" onClick={load}>
            Recalculează ({year})
          </button>
        </div>
      </div>

      <PermissionGate perm="dre">
        <form onSubmit={handleSaveFormula} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Rd.</span>
            <input className="input" value={rowCode} onChange={(e) => setRowCode(e.target.value)} placeholder="11" required style={{ width: 64 }} />
          </label>
          <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 180 }}>
            <span>Denumire indicator</span>
            <input className="input" value={label} onChange={(e) => setLabel(e.target.value)} required />
          </label>
          <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 220 }}>
            <span>Expresie calcul (SF_D, SF_C, TS_D, TS_C)</span>
            <input className="input" value={formula} onChange={(e) => setFormula(e.target.value)} placeholder="SF_D(21)-SF_C(281)" required />
          </label>
          <button type="submit" className="btn btn-primary">
            Salvează formulă
          </button>
        </form>
      </PermissionGate>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} exportFilename={`bilant-${form}-${year}.csv`} />

      {xmlModal && (
        <XmlPreviewModal
          title={`Situații Financiare Anuale (F10–F40) — ${year}`}
          filename={`bilant-${year}.xml`}
          xml={xmlModal}
          onClose={() => setXmlModal(null)}
        />
      )}
    </div>
  );
}
