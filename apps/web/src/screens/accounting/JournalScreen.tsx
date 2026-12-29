import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface JournalRow {
  _recno: number;
  id_nota: number;
  data: string;
  fel_d: string;
  ndp: string;
  cont_d: string;
  cont_c: string;
  suma: string;
  explicatie: string;
  source_type?: string;
}

export function JournalScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [rows, setRows] = useState<JournalRow[]>([]);
  const [accounts, setAccounts] = useState<LookupOption[]>([]);
  const [editingNota, setEditingNota] = useState<number | null>(null);

  const mm = String(month).padStart(2, "0");
  const defaultDate = `${year}-${mm}-15`;

  const [dataDoc, setDataDoc] = useState(defaultDate);
  const [felD, setFelD] = useState("NC");
  const [ndp, setNdp] = useState("");
  const [contD, setContD] = useState("5311");
  const [contC, setContC] = useState("5121");
  const [suma, setSuma] = useState("");
  const [explicatie, setExplicatie] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [printHtml, setPrintHtml] = useState<string | null>(null);

  useEffect(() => {
    if (!editingNota) setDataDoc(`${year}-${String(month).padStart(2, "0")}-15`);
  }, [year, month, editingNota]);

  useEffect(() => {
    if (!activeCompany) return;
    rpc<Array<{ cont: string; denumire: string }>>("account.list")
      .then((list) => setAccounts(list.map((a) => ({ value: a.cont, label: a.denumire }))))
      .catch(() => {});
  }, [activeCompany, rpc]);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    const m = String(month).padStart(2, "0");
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const data = await rpc<JournalRow[]>("journal.list", {
      fromDate: `${year}-${m}-01`,
      toDate: `${year}-${m}-${String(lastDay).padStart(2, "0")}`,
    });
    setRows(data);
  }, [activeCompany, year, month, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  function resetForm() {
    setEditingNota(null);
    setDataDoc(`${year}-${String(month).padStart(2, "0")}-15`);
    setFelD("NC");
    setNdp("");
    setSuma("");
    setExplicatie("");
  }

  function startEdit(r: JournalRow) {
    setError(null);
    setMsg(null);
    setEditingNota(r.id_nota);
    setDataDoc(r.data);
    setFelD(r.fel_d || "NC");
    setNdp(r.ndp || "");
    setContD(r.cont_d);
    setContC(r.cont_c);
    setSuma(r.suma);
    setExplicatie(r.explicatie || "");
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMsg(null);
    try {
      if (editingNota) {
        await rpc("journal.update", {
          id_nota: editingNota,
          data: dataDoc,
          cont_d: contD,
          cont_c: contC,
          suma,
          explicatie,
          ndp,
          fel_d: felD,
        });
        setMsg(`Nota contabilă #${editingNota} a fost actualizată.`);
      } else {
        const res = await rpc<JournalRow>("journal.post", {
          data: dataDoc,
          cont_d: contD,
          cont_c: contC,
          suma,
          explicatie,
          ndp,
          fel_d: felD,
        });
        setMsg(`Articol contabil manual #${res.id_nota} înregistrat (${res.cont_d} = ${res.cont_c}, ${res.suma} RON).`);
      }
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(r: JournalRow) {
    if (!window.confirm(`Ștergeți nota contabilă manuală #${r.id_nota} (${r.cont_d} = ${r.cont_c}, ${r.suma} RON)?`)) {
      return;
    }
    setError(null);
    setMsg(null);
    try {
      await rpc("journal.delete", { id_nota: r.id_nota });
      if (editingNota === r.id_nota) resetForm();
      setMsg(`Nota contabilă #${r.id_nota} a fost ștearsă.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const columns: ColumnDef<JournalRow>[] = [
    { key: "data", header: "Data" },
    { key: "id_nota", header: "Nota", align: "right" },
    { key: "fel_d", header: "Tip" },
    { key: "ndp", header: "Nr. Doc" },
    { key: "cont_d", header: "Cont Debit", render: (r) => <strong>{r.cont_d}</strong> },
    { key: "cont_c", header: "Cont Credit", render: (r) => <strong>{r.cont_c}</strong> },
    { key: "suma", header: "Sumă (RON)", align: "right" },
    { key: "explicatie", header: "Explicație" },
    {
      key: "source_type",
      header: "Sursă",
      render: (r) => (
        <span className={`badge ${r.source_type === "MANUAL" ? "badge-ok" : "badge-warn"}`}>
          {r.source_type || "AUTO"}
        </span>
      ),
    },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button
            type="button"
            className="btn"
            style={{ padding: "2px 8px" }}
            onClick={async () => {
              const res = await rpc<{ html: string }>("report.accountingNoteHtml", { id_nota: r.id_nota });
              setPrintHtml(res.html);
            }}
          >
            Notă
          </button>
          {r.source_type === "MANUAL" && (
            <>
              <PermissionGate perm="dre">
                <EditIconButton onClick={() => startEdit(r)} />
              </PermissionGate>
              <PermissionGate perm="drs">
                <DeleteIconButton onClick={() => handleDelete(r)} />
              </PermissionGate>
            </>
          )}
        </div>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <h3 style={{ margin: 0 }}>Registru Jurnal &amp; Articole contabile manuale ({mm}/{year})</h3>

      <PermissionGate perm={editingNota ? "dre" : "dra"}>
        <form onSubmit={handleSubmit} className="card" style={{ display: "grid", gap: 10 }}>
          <div style={{ fontWeight: 600 }}>
            {editingNota ? `Editare articol contabil manual #${editingNota}` : "Adaugă articol contabil manual (Notă contabilă)"}
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Data</span>
              <input className="input" type="date" value={dataDoc} onChange={(e) => setDataDoc(e.target.value)} required />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Tip</span>
              <input className="input" value={felD} onChange={(e) => setFelD(e.target.value.toUpperCase())} style={{ width: 64 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Nr. Doc</span>
              <input className="input" value={ndp} onChange={(e) => setNdp(e.target.value)} placeholder="NC-1" style={{ width: 100 }} />
            </label>
            <div style={{ display: "grid", gap: 3, minWidth: 200, flex: 1 }}>
              <span>Cont Debit</span>
              <LookupSelect options={accounts} value={contD} onChange={setContD} placeholder="Cont Debit..." />
            </div>
            <div style={{ display: "grid", gap: 3, minWidth: 200, flex: 1 }}>
              <span>Cont Credit</span>
              <LookupSelect options={accounts} value={contC} onChange={setContC} placeholder="Cont Credit..." />
            </div>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Sumă (RON)</span>
              <input
                className="input num"
                value={suma}
                onChange={(e) => setSuma(e.target.value)}
                placeholder="1000.00"
                required
                style={{ width: 115 }}
              />
            </label>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 260 }}>
              <span>Explicație</span>
              <input
                className="input"
                value={explicatie}
                onChange={(e) => setExplicatie(e.target.value)}
                placeholder="Ex: Alimentare casierie din bancă"
              />
            </label>
            <button type="submit" className="btn btn-primary">
              {editingNota ? "Salvează modificările" : "+ Înregistrează notă"}
            </button>
            {editingNota && (
              <button type="button" className="btn" onClick={resetForm}>
                Anulare
              </button>
            )}
          </div>
        </form>
      </PermissionGate>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(r) => r._recno}
        exportFilename={`registru-jurnal-${year}-${mm}.csv`}
      />

      {printHtml && (
        <HtmlPrintPreviewModal
          title="Notă Contabilă"
          html={printHtml}
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
}
