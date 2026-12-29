import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface DeferredRow {
  id: number;
  tip: "CHELTUIALA" | "VENIT";
  descriere: string;
  nr_doc: string;
  data_start: string;
  nr_luni: number;
  valoare_totala: string;
  valoare_lunara: string;
  valoare_alocata: string;
  cont_avans: string;
  cont_coresp: string;
  stare: "ACTIV" | "FINALIZAT";
}

export function DeferredScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [rows, setRows] = useState<DeferredRow[]>([]);
  const [filterTip, setFilterTip] = useState<"" | "CHELTUIALA" | "VENIT">("");
  const [tip, setTip] = useState<"CHELTUIALA" | "VENIT">("CHELTUIALA");
  const [descriere, setDescriere] = useState("");
  const [nrDoc, setNrDoc] = useState("");
  const mm = String(month).padStart(2, "0");
  const [dataStart, setDataStart] = useState(`${year}-${mm}-01`);
  const [nrLuni, setNrLuni] = useState("12");
  const [valTotal, setValTotal] = useState("");
  const [contCoresp, setContCoresp] = useState("613");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setRows(await rpc<DeferredRow[]>("deferred.list", filterTip ? { tip: filterTip } : undefined));
  }, [activeCompany, filterTip, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await rpc("deferred.create", {
        tip,
        descriere,
        nr_doc: nrDoc,
        data_start: dataStart,
        nr_luni: Number(nrLuni) || 12,
        valoare_totala: valTotal,
        cont_coresp: contCoresp,
      });
      setDescriere("");
      setNrDoc("");
      setValTotal("");
      setMsg("Scadențar în avans adăugat.");
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleAllocate() {
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{
        items_allocated: number;
        total_expenses_471: string;
        total_income_472: string;
        id_nota: number;
      }>("deferred.allocate", { year, month });
      setMsg(
        `Alocare ${mm}/${year}: ${res.items_allocated} scadențe — Chelt. 471: ${res.total_expenses_471} RON | Venit. 472: ${res.total_income_472} RON (Nota #${res.id_nota}).`
      );
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  const columns: ColumnDef<DeferredRow>[] = [
    {
      key: "tip",
      header: "Tip",
      render: (r) => (
        <span className={`badge ${r.tip === "CHELTUIALA" ? "badge-warn" : "badge-ok"}`}>
          {r.tip === "CHELTUIALA" ? "471 Cheltuială" : "472 Venit"}
        </span>
      ),
    },
    { key: "descriere", header: "Descriere" },
    { key: "nr_doc", header: "Nr. Doc" },
    { key: "data_start", header: "Data start" },
    { key: "nr_luni", header: "Luni", align: "right" },
    { key: "cont_coresp", header: "Cont coresp." },
    { key: "valoare_totala", header: "Total", align: "right" },
    { key: "valoare_lunara", header: "Rată/lună", align: "right" },
    { key: "valoare_alocata", header: "Alocat", align: "right", render: (r) => <strong>{r.valoare_alocata}</strong> },
    { key: "stare", header: "Stare" },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <PermissionGate perm="drs">
          <DeleteIconButton
            onClick={async () => {
              if (!window.confirm(`Ștergeți scadențarul '${r.descriere}'?`)) return;
              await rpc("deferred.delete", { id: r.id });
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
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <h3 style={{ margin: 0 }}>Cheltuieli &amp; Venituri în Avans (471 / 472)</h3>
          <select className="input" value={filterTip} onChange={(e) => setFilterTip(e.target.value as any)}>
            <option value="">Toate</option>
            <option value="CHELTUIALA">Doar 471 (Cheltuieli)</option>
            <option value="VENIT">Doar 472 (Venituri)</option>
          </select>
        </div>
        <PermissionGate perm="drval">
          <button className="btn btn-primary" onClick={handleAllocate}>
            Alocă scadență lună ({mm}/{year})
          </button>
        </PermissionGate>
      </div>

      <PermissionGate perm="dra">
        <form onSubmit={handleCreate} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Tip</span>
            <select
              className="input"
              value={tip}
              onChange={(e) => {
                const v = e.target.value as "CHELTUIALA" | "VENIT";
                setTip(v);
                setContCoresp(v === "CHELTUIALA" ? "613" : "704");
              }}
            >
              <option value="CHELTUIALA">Cheltuială în avans (471)</option>
              <option value="VENIT">Venit în avans (472)</option>
            </select>
          </label>
          <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 200 }}>
            <span>Descriere</span>
            <input className="input" value={descriere} onChange={(e) => setDescriere(e.target.value)} placeholder="Ex: Poliță RCA / Abonament anual" required />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Nr. Doc</span>
            <input className="input" value={nrDoc} onChange={(e) => setNrDoc(e.target.value)} style={{ width: 95 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Data start</span>
            <input className="input" type="date" value={dataStart} onChange={(e) => setDataStart(e.target.value)} required />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Nr. luni</span>
            <input className="input num" type="number" value={nrLuni} onChange={(e) => setNrLuni(e.target.value)} style={{ width: 70 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Valoare totală</span>
            <input className="input num" value={valTotal} onChange={(e) => setValTotal(e.target.value)} required style={{ width: 105 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Cont coresp.</span>
            <input className="input" value={contCoresp} onChange={(e) => setContCoresp(e.target.value)} required style={{ width: 75 }} />
          </label>
          <button type="submit" className="btn btn-primary">
            + Adaugă
          </button>
        </form>
      </PermissionGate>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} exportFilename="cheltuieli-venituri-avans.csv" />
    </div>
  );
}
