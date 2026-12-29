import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface EmployeeRow {
  cod: string;
  nume: string;
  prenume: string;
  cn: string;
  functie: string;
  tip: string;
  ore_zi: number;
  salar_brut: number;
  cor?: string;
  contract_nr?: string;
  contract_data?: string;
  norma_ore?: number;
  iban?: string;
  banca?: string;
  grupa_cod?: string;
  categorie_d112?: string;
  nr_intretinuti?: number;
}

export function EmployeesScreen() {
  const { activeCompany, rpc } = useSession();
  const [rows, setRows] = useState<EmployeeRow[]>([]);
  const [groups, setGroups] = useState<Array<{ cod: string; denumire: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [editingCod, setEditingCod] = useState<string | null>(null);
  const [nume, setNume] = useState("");
  const [prenume, setPrenume] = useState("");
  const [cn, setCn] = useState("");
  const [functie, setFunctie] = useState("");
  const [cor, setCor] = useState("");
  const [contractNr, setContractNr] = useState("");
  const [contractData, setContractData] = useState("");
  const [normaOre, setNormaOre] = useState("8");
  const [salarBrut, setSalarBrut] = useState("4050");
  const [iban, setIban] = useState("");
  const [banca, setBanca] = useState("");
  const [grupaCod, setGrupaCod] = useState("");
  const [categorieD112, setCategorieD112] = useState("1");
  const [nrIntretinuti, setNrIntretinuti] = useState("0");

  // Dependents (`sal_intretinuti`) & Contract Addenda (`sal_acte_aditionale`) modal
  const [dossierEmp, setDossierEmp] = useState<EmployeeRow | null>(null);
  const [dependents, setDependents] = useState<Array<{ id: number; nume: string; cnp: string; relatie: string }>>([]);
  const [addenda, setAddenda] = useState<
    Array<{ id: number; nr_act: string; data_act: string; data_efect: string; descriere: string; salariu_nou: string; functie_noua: string }>
  >([]);
  const [depForm, setDepForm] = useState({ nume: "", cnp: "", relatie: "COPIL" });
  const [addForm, setAddForm] = useState({
    nr_act: "AA-1",
    data_act: new Date().toISOString().slice(0, 10),
    data_efect: new Date().toISOString().slice(0, 10),
    descriere: "Majorare salariu / modificare funcție",
    salariu_nou: "",
    functie_noua: "",
  });

  async function openDossier(emp: EmployeeRow) {
    setDossierEmp(emp);
    const [deps, adds] = await Promise.all([
      rpc<Array<{ id: number; nume: string; cnp: string; relatie: string }>>("payroll.dependents.list", { emp_cod: emp.cod }),
      rpc<Array<{ id: number; nr_act: string; data_act: string; data_efect: string; descriere: string; salariu_nou: string; functie_noua: string }>>(
        "payroll.addenda.list",
        { emp_cod: emp.cod }
      ),
    ]);
    setDependents(deps);
    setAddenda(adds);
  }

  const load = useCallback(async () => {
    if (!activeCompany) return;
    try {
      const [emps, grps] = await Promise.all([
        rpc<EmployeeRow[]>("employee.list"),
        rpc<Array<{ cod: string; denumire: string }>>("payroll.groups.list").catch(() => []),
      ]);
      setRows(emps);
      setGroups(grps);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  function resetForm() {
    setEditingCod(null);
    setNume("");
    setPrenume("");
    setCn("");
    setFunctie("");
    setCor("");
    setContractNr("");
    setContractData("");
    setNormaOre("8");
    setSalarBrut("4050");
    setIban("");
    setBanca("");
    setGrupaCod("");
    setCategorieD112("1");
    setNrIntretinuti("0");
  }

  function startEdit(r: EmployeeRow) {
    setError(null);
    setEditingCod(r.cod);
    setNume(r.nume);
    setPrenume(r.prenume);
    setCn(r.cn);
    setFunctie(r.functie || "");
    setCor(r.cor || "");
    setContractNr(r.contract_nr || "");
    setContractData(r.contract_data || "");
    setNormaOre(String(r.norma_ore ?? r.ore_zi ?? 8));
    setSalarBrut(String(r.salar_brut));
    setIban(r.iban || "");
    setBanca(r.banca || "");
    setGrupaCod(r.grupa_cod || "");
    setCategorieD112(r.categorie_d112 || "1");
    setNrIntretinuti(String(r.nr_intretinuti ?? 0));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const common = {
      nume,
      prenume,
      cn,
      functie,
      cor,
      contract_nr: contractNr,
      contract_data: contractData,
      norma_ore: Number(normaOre) || 8,
      ore_zi: Number(normaOre) || 8,
      salar_brut: salarBrut.trim() || "0",
      iban,
      banca,
      grupa_cod: grupaCod,
      categorie_d112: categorieD112 || "1",
      nr_intretinuti: Number(nrIntretinuti) || 0,
    };
    try {
      if (editingCod) {
        await rpc("employee.update", { cod: editingCod, ...common });
      } else {
        await rpc("employee.create", common);
      }
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(r: EmployeeRow) {
    if (!window.confirm(`Ștergeți salariatul ${r.cod} — ${r.nume} ${r.prenume}?`)) return;
    setError(null);
    try {
      await rpc("employee.delete", { cod: r.cod });
      if (editingCod === r.cod) resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const columns: ColumnDef<EmployeeRow>[] = [
    { key: "cod", header: "Cod", render: (r) => <strong>{r.cod}</strong> },
    { key: "nume", header: "Nume" },
    { key: "prenume", header: "Prenume" },
    { key: "cn", header: "CNP" },
    { key: "functie", header: "Funcție" },
    { key: "cor", header: "COR" },
    { key: "contract_nr", header: "CIM" },
    { key: "norma_ore", header: "Ore/zi", align: "right", render: (r) => r.norma_ore ?? r.ore_zi },
    { key: "salar_brut", header: "Salariu Brut (RON)", align: "right" },
    { key: "iban", header: "IBAN" },
    { key: "grupa_cod", header: "Grupă" },
    { key: "nr_intretinuti", header: "Întreț.", align: "right" },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 6 }}>
          <button type="button" className="btn" style={{ padding: "2px 6px" }} onClick={() => openDossier(r)}>
            Dosar / Acte
          </button>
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
            <label style={{ display: "grid", gap: 3 }}>
              <span>Nume{editingCod ? ` (${editingCod})` : ""}</span>
              <input className="input" value={nume} onChange={(e) => setNume(e.target.value)} required style={{ width: 135 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Prenume</span>
              <input className="input" value={prenume} onChange={(e) => setPrenume(e.target.value)} required style={{ width: 135 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>CNP (13 cifre)</span>
              <input className="input" value={cn} onChange={(e) => setCn(e.target.value)} required placeholder="1800101221144" style={{ width: 138 }} />
            </label>
            <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 150 }}>
              <span>Funcție</span>
              <input className="input" value={functie} onChange={(e) => setFunctie(e.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Cod COR</span>
              <input className="input" value={cor} onChange={(e) => setCor(e.target.value)} placeholder="251202" style={{ width: 92 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Brut (RON)</span>
              <input className="input num" type="number" value={salarBrut} onChange={(e) => setSalarBrut(e.target.value)} style={{ width: 96 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Normă (ore/zi)</span>
              <input className="input num" type="number" min={1} max={12} value={normaOre} onChange={(e) => setNormaOre(e.target.value)} style={{ width: 76 }} />
            </label>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Nr. CIM</span>
              <input className="input" value={contractNr} onChange={(e) => setContractNr(e.target.value)} placeholder="CIM-01" style={{ width: 100 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Data CIM</span>
              <input className="input" type="date" value={contractData} onChange={(e) => setContractData(e.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 3, minWidth: 190, flex: 1 }}>
              <span>IBAN salariu</span>
              <input className="input" value={iban} onChange={(e) => setIban(e.target.value)} placeholder="RO49AAAA..." />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Bancă</span>
              <input className="input" value={banca} onChange={(e) => setBanca(e.target.value)} placeholder="BT / BCR..." style={{ width: 110 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Grupă salarii</span>
              <select className="input" value={grupaCod} onChange={(e) => setGrupaCod(e.target.value)} style={{ width: 120 }}>
                <option value="">— Fără —</option>
                {groups.map((g) => (
                  <option key={g.cod} value={g.cod}>
                    {g.cod} — {g.denumire}
                  </option>
                ))}
              </select>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Cat. D112</span>
              <input className="input" value={categorieD112} onChange={(e) => setCategorieD112(e.target.value)} style={{ width: 68 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Întreținuți</span>
              <input className="input num" type="number" min={0} max={10} value={nrIntretinuti} onChange={(e) => setNrIntretinuti(e.target.value)} style={{ width: 72 }} />
            </label>
            <button type="submit" className="btn btn-primary">
              {editingCod ? "Salvează" : "+ Adaugă salariat"}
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

      <DataTable rows={rows} columns={columns} rowKey={(r) => r.cod} exportFilename="salariati.csv" />

      {dossierEmp && (
        <div className="modal-backdrop" onClick={() => setDossierEmp(null)}>
          <div className="modal-box" style={{ width: "min(760px, calc(100vw - 32px))", maxHeight: "88vh", overflowY: "auto" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>
              Dosar Salariat — {dossierEmp.cod} {dossierEmp.nume} {dossierEmp.prenume}
            </h3>

            <div style={{ display: "grid", gap: 14 }}>
              <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 8 }}>
                <strong>Persoane în întreținere (deducere personală)</strong>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await rpc("payroll.dependents.save", { emp_cod: dossierEmp.cod, ...depForm });
                    setDepForm({ nume: "", cnp: "", relatie: "COPIL" });
                    await openDossier(dossierEmp);
                    await load();
                  }}
                  style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
                >
                  <input className="input" placeholder="Nume persoană" value={depForm.nume} onChange={(e) => setDepForm({ ...depForm, nume: e.target.value })} required style={{ flex: 1 }} />
                  <input className="input" placeholder="CNP" value={depForm.cnp} onChange={(e) => setDepForm({ ...depForm, cnp: e.target.value })} style={{ width: 135 }} />
                  <select className="input" value={depForm.relatie} onChange={(e) => setDepForm({ ...depForm, relatie: e.target.value })}>
                    <option value="COPIL">Copil</option>
                    <option value="SOT">Soț / Soție</option>
                    <option value="ALTA_RUDA">Altă rudă</option>
                  </select>
                  <button type="submit" className="btn btn-primary">+ Adaugă</button>
                </form>
                <table className="data-table">
                  <thead><tr><th>Nume</th><th>CNP</th><th>Relație</th><th>Acțiuni</th></tr></thead>
                  <tbody>
                    {dependents.map((d) => (
                      <tr key={d.id}>
                        <td>{d.nume}</td><td>{d.cnp}</td><td>{d.relatie}</td>
                        <td>
                          <DeleteIconButton
                            onClick={async () => {
                              await rpc("payroll.dependents.delete", { id: d.id });
                              await openDossier(dossierEmp);
                              await load();
                            }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 8 }}>
                <strong>Istoric Acte Adiționale CIM</strong>
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    await rpc("payroll.addenda.save", { emp_cod: dossierEmp.cod, ...addForm });
                    await openDossier(dossierEmp);
                    await load();
                  }}
                  style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(110px, 1fr))", gap: 6 }}
                >
                  <input className="input" placeholder="Nr. act" value={addForm.nr_act} onChange={(e) => setAddForm({ ...addForm, nr_act: e.target.value })} required />
                  <input className="input" type="date" value={addForm.data_act} onChange={(e) => setAddForm({ ...addForm, data_act: e.target.value })} required />
                  <input className="input" type="date" value={addForm.data_efect} onChange={(e) => setAddForm({ ...addForm, data_efect: e.target.value })} required />
                  <input className="input num" placeholder="Salariu nou (opț.)" value={addForm.salariu_nou} onChange={(e) => setAddForm({ ...addForm, salariu_nou: e.target.value })} />
                  <input className="input" placeholder="Funcție nouă (opț.)" value={addForm.functie_noua} onChange={(e) => setAddForm({ ...addForm, functie_noua: e.target.value })} />
                  <input className="input" placeholder="Descriere modificare" value={addForm.descriere} onChange={(e) => setAddForm({ ...addForm, descriere: e.target.value })} style={{ gridColumn: "span 2" }} />
                  <button type="submit" className="btn btn-primary">+ Act adițional</button>
                </form>
                <table className="data-table">
                  <thead><tr><th>Nr. Act</th><th>Data efect</th><th>Descriere</th><th>Salariu nou</th><th>Funcție nouă</th><th>Acțiuni</th></tr></thead>
                  <tbody>
                    {addenda.map((a) => (
                      <tr key={a.id}>
                        <td><strong>{a.nr_act}</strong></td><td>{a.data_efect}</td><td>{a.descriere}</td><td className="num">{a.salariu_nou || "—"}</td><td>{a.functie_noua || "—"}</td>
                        <td>
                          <DeleteIconButton
                            onClick={async () => {
                              await rpc("payroll.addenda.delete", { id: a.id });
                              await openDossier(dossierEmp);
                            }}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
              <button type="button" className="btn btn-primary" onClick={() => setDossierEmp(null)}>
                Închide
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
