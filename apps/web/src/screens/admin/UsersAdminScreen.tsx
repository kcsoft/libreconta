import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import type { CompanyRecord, UserPermissions, UserRecord } from "../../api/rpc";
import { useSession } from "../../state/session";

const PERM_LABELS: ReadonlyArray<readonly [keyof UserPermissions, string]> = [
  ["dra", "Adăugare (DRA)"],
  ["dre", "Editare (DRE)"],
  ["drs", "Ștergere (DRS)"],
  ["drval", "Validare (DRVAL)"],
  ["drdeval", "Devalidare (DRDEVAL)"],
  ["drpl", "Plăți/Încasări (DRPL)"],
  ["dr1", "Drept 1"],
  ["dr2", "Drept 2"],
];

const DEFAULT_PERMS: UserPermissions = {
  dra: true,
  dre: true,
  drs: false,
  drval: true,
  drdeval: false,
  drpl: true,
  dr1: true,
  dr2: true,
};

export function UsersAdminScreen() {
  const { user: currentUser, companies, rpc } = useSession();
  const [users, setUsers] = useState<UserRecord[]>([]);
  const [editingCod, setEditingCod] = useState<string | null>(null);
  const [utilizator, setUtilizator] = useState("");
  const [password, setPassword] = useState("");
  const [nume, setNume] = useState("");
  const [prenume, setPrenume] = useState("");
  const [tip, setTip] = useState<"Admin" | "Utilizator" | "Agent">("Utilizator");
  const [perms, setPerms] = useState<UserPermissions>(DEFAULT_PERMS);

  // Per-company access rights (`admin_special` / `dr_f`)
  const [selectedUserForCompanies, setSelectedUserForCompanies] = useState<UserRecord | null>(null);
  const [allowedCompanies, setAllowedCompanies] = useState<string[]>([]);

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    setErr(null);
    try {
      setUsers(await rpc<UserRecord[]>("user.list"));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [rpc]);

  useEffect(() => {
    if (currentUser?.tip === "Admin") load();
  }, [currentUser, load]);

  if (currentUser?.tip !== "Admin") {
    return (
      <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>
        Doar utilizatorii cu rol <strong>Admin</strong> pot administra utilizatorii și drepturile de acces.
      </div>
    );
  }

  function resetForm() {
    setEditingCod(null);
    setUtilizator("");
    setPassword("");
    setNume("");
    setPrenume("");
    setTip("Utilizator");
    setPerms(DEFAULT_PERMS);
  }

  function startEdit(u: UserRecord) {
    setEditingCod(u.cod);
    setUtilizator(u.utilizator);
    setPassword("");
    setNume(u.nume);
    setPrenume(u.prenume);
    setTip(u.tip);
    setPerms({ ...u.permissions });
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      if (editingCod) {
        await rpc("user.update", {
          cod: editingCod,
          utilizator,
          nume,
          prenume,
          tip,
          ...(password ? { password } : {}),
          permissions: perms,
        });
        setMsg(`Utilizatorul ${utilizator} (#${editingCod}) a fost actualizat.`);
      } else {
        await rpc("user.create", {
          utilizator,
          password,
          nume,
          prenume,
          tip,
          permissions: perms,
        });
        setMsg(`Utilizatorul ${utilizator} a fost creat.`);
      }
      resetForm();
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleDelete(u: UserRecord) {
    if (!window.confirm(`Ștergeți utilizatorul ${u.utilizator} (${u.cod})?`)) return;
    setErr(null);
    setMsg(null);
    try {
      await rpc("user.delete", { cod: u.cod });
      if (editingCod === u.cod) resetForm();
      if (selectedUserForCompanies?.cod === u.cod) setSelectedUserForCompanies(null);
      setMsg(`Utilizatorul ${u.utilizator} a fost șters.`);
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function openCompanyRights(u: UserRecord) {
    setSelectedUserForCompanies(u);
    setErr(null);
    try {
      const codes = await rpc<string[]>("user.companies.get", { userCod: u.cod });
      setAllowedCompanies(codes);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function saveCompanyRights() {
    if (!selectedUserForCompanies) return;
    setErr(null);
    setMsg(null);
    try {
      await rpc("user.companies.set", {
        userCod: selectedUserForCompanies.cod,
        companyCodes: allowedCompanies,
      });
      setMsg(`Drepturile de acces pe firme (DR_F) pentru ${selectedUserForCompanies.utilizator} au fost salvate.`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  const columns: ColumnDef<UserRecord>[] = [
    { key: "cod", header: "Cod", render: (u) => <strong>{u.cod}</strong> },
    { key: "utilizator", header: "Utilizator" },
    { key: "nume", header: "Nume & Prenume", render: (u) => `${u.nume} ${u.prenume}`.trim() || "—" },
    {
      key: "tip",
      header: "Rol",
      render: (u) => <span className={`badge ${u.tip === "Admin" ? "badge-ok" : "badge-warn"}`}>{u.tip}</span>,
    },
    {
      key: "permissions",
      header: "Permisiuni",
      render: (u) =>
        u.tip === "Admin"
          ? "Acces complet (Admin)"
          : PERM_LABELS.filter(([k]) => u.permissions[k])
              .map(([k]) => k.toUpperCase())
              .join(", ") || "Doar citire",
      exportValue: (u) => (u.tip === "Admin" ? "ALL" : Object.keys(u.permissions).filter((k) => u.permissions[k as keyof UserPermissions]).join(",")),
    },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (u) => (
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <EditIconButton onClick={() => startEdit(u)} />
          {u.tip !== "Admin" && (
            <button type="button" className="btn" style={{ padding: "2px 8px" }} onClick={() => openCompanyRights(u)}>
              Firme (DR_F)
            </button>
          )}
          {u.cod !== "0001" && <DeleteIconButton onClick={() => handleDelete(u)} />}
        </div>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <h3 style={{ margin: 0 }}>Administrare utilizatori &amp; drepturi de acces (`admin` / `admin_special`)</h3>

      <form onSubmit={handleSubmit} className="card" style={{ display: "grid", gap: 10 }}>
        <strong>{editingCod ? `Editare utilizator #${editingCod}` : "Utilizator nou"}</strong>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Utilizator</span>
            <input className="input" value={utilizator} onChange={(e) => setUtilizator(e.target.value)} required style={{ width: 140 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>{editingCod ? "Parolă nouă (opțional)" : "Parolă"}</span>
            <input className="input" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required={!editingCod} style={{ width: 150 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Nume</span>
            <input className="input" value={nume} onChange={(e) => setNume(e.target.value)} style={{ width: 130 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Prenume</span>
            <input className="input" value={prenume} onChange={(e) => setPrenume(e.target.value)} style={{ width: 130 }} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Rol</span>
            <select className="input" value={tip} onChange={(e) => setTip(e.target.value as "Admin" | "Utilizator" | "Agent")}>
              <option value="Utilizator">Utilizator</option>
              <option value="Agent">Agent</option>
              <option value="Admin">Admin</option>
            </select>
          </label>
        </div>

        {tip !== "Admin" && (
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
            {PERM_LABELS.map(([key, label]) => (
              <label key={key} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                <input
                  type="checkbox"
                  checked={perms[key]}
                  onChange={(e) => setPerms((p) => ({ ...p, [key]: e.target.checked }))}
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        )}

        <div style={{ display: "flex", gap: 8 }}>
          <button type="submit" className="btn btn-primary">
            {editingCod ? "Salvează utilizator" : "+ Adaugă utilizator"}
          </button>
          {editingCod && (
            <button type="button" className="btn" onClick={resetForm}>
              Anulare
            </button>
          )}
        </div>
      </form>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      <DataTable rows={users} columns={columns} rowKey={(u) => u.cod} exportFilename="utilizatori.csv" />

      {selectedUserForCompanies && (
        <div className="card" style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <strong>
              Drepturi de acces pe firme (DR_F) — {selectedUserForCompanies.utilizator} ({selectedUserForCompanies.cod})
            </strong>
            <button type="button" className="btn" onClick={() => setSelectedUserForCompanies(null)}>
              Închide
            </button>
          </div>
          <div style={{ display: "flex", gap: 14, flexWrap: "wrap" }}>
            {companies.map((c: CompanyRecord) => (
              <label key={c.cod} style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <input
                  type="checkbox"
                  checked={allowedCompanies.includes(c.cod)}
                  onChange={(e) =>
                    setAllowedCompanies((prev) =>
                      e.target.checked ? [...new Set([...prev, c.cod])] : prev.filter((x) => x !== c.cod)
                    )
                  }
                />
                <span>
                  {c.cod} — {c.nume}
                </span>
              </label>
            ))}
          </div>
          <div>
            <button type="button" className="btn btn-primary" onClick={saveCompanyRights}>
              Salvează acces firme
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
