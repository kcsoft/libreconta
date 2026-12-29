import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { XmlPreviewModal } from "../../components/HtmlPrintPreview";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface ETransportRow {
  id: number;
  cod_uit: string;
  data: string;
  tip_operatiune: "AIC" | "LIC" | "IMP" | "EXP" | "TN";
  partener: string;
  cui_partener: string;
  nr_vehicul: string;
  greutate_bruta_kg: string;
  valoare_ron: string;
  cod_nc: string;
  stare: string;
  xml_payload: string;
}

export function ETransportScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [rows, setRows] = useState<ETransportRow[]>([]);
  const mm = String(month).padStart(2, "0");
  const [data, setData] = useState(`${year}-${mm}-15`);
  const [tip, setTip] = useState<"AIC" | "LIC" | "IMP" | "EXP" | "TN">("AIC");
  const [partener, setPartener] = useState("");
  const [cuiPartener, setCuiPartener] = useState("");
  const [nrVehicul, setNrVehicul] = useState("B123ABC");
  const [greutate, setGreutate] = useState("1000");
  const [valoare, setValoare] = useState("15000");
  const [codNc, setCodNc] = useState("84713000");
  const [xmlModal, setXmlModal] = useState<{ title: string; filename: string; xml: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setRows(await rpc<ETransportRow[]>("etransport.list"));
  }, [activeCompany, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const created = await rpc<ETransportRow>("etransport.create", {
        data,
        tip_operatiune: tip,
        partener,
        cui_partener: cuiPartener,
        nr_vehicul: nrVehicul,
        greutate_bruta_kg: greutate,
        valoare_ron: valoare,
        cod_nc: codNc,
      });
      setMsg(`Declarație RO e-Transport generată — Cod UIT: ${created.cod_uit}`);
      setPartener("");
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  const columns: ColumnDef<ETransportRow>[] = [
    { key: "cod_uit", header: "Cod UIT", render: (r) => <strong>{r.cod_uit}</strong> },
    { key: "data", header: "Data" },
    { key: "tip_operatiune", header: "Tip" },
    { key: "partener", header: "Partener" },
    { key: "nr_vehicul", header: "Nr. vehicul" },
    { key: "cod_nc", header: "Cod NC" },
    { key: "greutate_bruta_kg", header: "Greutate (kg)", align: "right" },
    { key: "valoare_ron", header: "Valoare (RON)", align: "right" },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <button
            type="button"
            className="btn"
            style={{ padding: "2px 8px" }}
            onClick={() => setXmlModal({ title: `e-Transport ${r.cod_uit}`, filename: `${r.cod_uit}.xml`, xml: r.xml_payload })}
          >
            XML
          </button>
          <PermissionGate perm="drval">
            <button
              type="button"
              className="btn btn-primary"
              style={{ padding: "2px 8px" }}
              onClick={async () => {
                setErr(null);
                setMsg(null);
                try {
                  const res = await rpc<{ row: ETransportRow; http_status: number }>("etransport.submit", { id: r.id });
                  setMsg(`Transmis ANAF e-Transport (HTTP ${res.http_status}) — Stare: ${res.row.stare}`);
                  await load();
                } catch (e2) {
                  setErr(e2 instanceof Error ? e2.message : String(e2));
                }
              }}
            >
              Transmite ANAF
            </button>
          </PermissionGate>
          <PermissionGate perm="drs">
            <DeleteIconButton
              onClick={async () => {
                if (!window.confirm(`Ștergeți declarația UIT ${r.cod_uit}?`)) return;
                await rpc("etransport.delete", { id: r.id });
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
      <h3 style={{ margin: 0 }}>RO e-Transport — Declarații UIT (`etransport`)</h3>

      <PermissionGate perm="dra">
        <form onSubmit={handleCreate} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Data transport</span>
            <input className="input" type="date" value={data} onChange={(e) => setData(e.target.value)} required />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Tip operațiune</span>
            <select className="input" value={tip} onChange={(e) => setTip(e.target.value as any)}>
              <option value="AIC">AIC — Achiziție intracom.</option>
              <option value="LIC">LIC — Livrare intracom.</option>
              <option value="IMP">IMP — Import</option>
              <option value="EXP">EXP — Export</option>
              <option value="TN">TN — Transport național</option>
            </select>
          </label>
          <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 170 }}>
            <span>Partener</span>
            <input className="input" value={partener} onChange={(e) => setPartener(e.target.value)} required />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>CUI partener</span>
            <input className="input" value={cuiPartener} onChange={(e) => setCuiPartener(e.target.value)} style={{ width: 120 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Nr. vehicul</span>
            <input className="input" value={nrVehicul} onChange={(e) => setNrVehicul(e.target.value.toUpperCase())} required style={{ width: 100 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Cod NC</span>
            <input className="input" value={codNc} onChange={(e) => setCodNc(e.target.value)} required style={{ width: 95 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Greutate (kg)</span>
            <input className="input num" value={greutate} onChange={(e) => setGreutate(e.target.value)} style={{ width: 90 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Valoare (RON)</span>
            <input className="input num" value={valoare} onChange={(e) => setValoare(e.target.value)} style={{ width: 100 }} />
          </label>
          <button type="submit" className="btn btn-primary">
            + Generează UIT
          </button>
        </form>
      </PermissionGate>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} exportFilename="etransport-uit.csv" />

      {xmlModal && (
        <XmlPreviewModal title={xmlModal.title} filename={xmlModal.filename} xml={xmlModal.xml} onClose={() => setXmlModal(null)} />
      )}
    </div>
  );
}
