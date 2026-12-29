import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { useSession } from "../../state/session";

interface AuditRow {
  id: number;
  created_at: string;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  details_json: string;
}

export function AuditLogScreen() {
  const { activeCompany, rpc } = useSession();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setRows(
      await rpc<AuditRow[]>("audit.list", {
        limit: 300,
        actor: actor || undefined,
        action: action || undefined,
        entityType: entityType || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
      })
    );
  }, [activeCompany, actor, action, entityType, fromDate, toDate, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  const columns: ColumnDef<AuditRow>[] = [
    { key: "id", header: "#", align: "right" },
    { key: "created_at", header: "Data / Ora" },
    { key: "actor_name", header: "Utilizator" },
    { key: "action", header: "Acțiune", render: (r) => <strong>{r.action}</strong> },
    { key: "entity_type", header: "Entitate" },
    { key: "entity_id", header: "ID" },
    { key: "details_json", header: "Detalii" },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <h3 style={{ margin: 0 }}>Jurnal Audit &amp; Operare (`jurnal_op`)</h3>
        <button className="btn" onClick={load}>
          Actualizează
        </button>
      </div>
      <div className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
        <label style={{ display: "grid", gap: 3 }}>
          <span>Utilizator</span>
          <input className="input" value={actor} onChange={(e) => setActor(e.target.value)} placeholder="ADMIN" style={{ width: 120 }} />
        </label>
        <label style={{ display: "grid", gap: 3 }}>
          <span>Operațiune</span>
          <input className="input" value={action} onChange={(e) => setAction(e.target.value)} placeholder="purchase.create" style={{ width: 150 }} />
        </label>
        <label style={{ display: "grid", gap: 3 }}>
          <span>Entitate</span>
          <input className="input" value={entityType} onChange={(e) => setEntityType(e.target.value)} placeholder="intrari / registru" style={{ width: 130 }} />
        </label>
        <label style={{ display: "grid", gap: 3 }}>
          <span>De la</span>
          <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
        </label>
        <label style={{ display: "grid", gap: 3 }}>
          <span>Până la</span>
          <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
        </label>
        <button type="button" className="btn btn-primary" onClick={load}>
          Filtrează
        </button>
        <button
          type="button"
          className="btn"
          onClick={() => {
            setActor("");
            setAction("");
            setEntityType("");
            setFromDate("");
            setToDate("");
          }}
        >
          Resetează
        </button>
      </div>
      <DataTable rows={rows} columns={columns} rowKey={(r) => r.id} exportFilename="audit-log.csv" />
    </div>
  );
}

type SocietState = Record<string, string | number>;
type AutoAccountsState = Record<string, string>;

const AUTO_ACCOUNT_GROUPS: ReadonlyArray<{
  title: string;
  fields: ReadonlyArray<readonly [string, string]>;
}> = [
  {
    title: "Parteneri & Efecte",
    fields: [
      ["fur", "Furnizori"],
      ["fur_cred", "Creditori diverși"],
      ["furimob", "Furnizori imobilizări"],
      ["cli", "Clienți"],
      ["cli_deb", "Debitori diverși"],
      ["c403", "Efecte de plătit"],
      ["c413", "Efecte de primit"],
    ],
  },
  {
    title: "Trezorerie LEI",
    fields: [
      ["casa", "Casă"],
      ["banca", "Bancă 1"],
      ["banca2", "Bancă 2"],
      ["banca3", "Bancă 3"],
      ["dec", "Deconturi 1"],
      ["dec2", "Deconturi 2"],
      ["dec3", "Deconturi 3"],
    ],
  },
  {
    title: "Trezorerie Valută",
    fields: [
      ["casav", "Casă - valută"],
      ["bancav", "Bancă - valută 1"],
      ["bancav2", "Bancă - valută 2"],
      ["bancav3", "Bancă - valută 3"],
      ["decv", "Deconturi - valută 1"],
      ["decv2", "Deconturi - valută 2"],
      ["decv3", "Deconturi - valută 3"],
    ],
  },
  {
    title: "TVA",
    fields: [
      ["tvade", "TVA deductibilă"],
      ["tvaco", "TVA colectată"],
      ["tvapl", "TVA de plată"],
      ["tvare", "TVA de recuperat"],
      ["tvane", "TVA neexigibilă"],
      ["tvanem", "TVA neex. mărfuri"],
      ["tvanep", "TVA neex. plată"],
      ["tvanei", "TVA neex. încasare"],
    ],
  },
  {
    title: "Stocuri, Închidere, Dif. curs & Impozite",
    fields: [
      ["marfuri", "Mărfuri"],
      ["c121", "Înch. chelt./ven. 1"],
      ["c121_sec", "Înch. chelt./ven. 2"],
      ["c6", "Clasa cheltuieli"],
      ["c7", "Clasa venituri"],
      ["cheltdc", "Chelt. dif. curs"],
      ["vendc", "Ven. dif. curs"],
      ["impp", "Impozit profit"],
      ["cheltimpp", "Chelt. impozit profit"],
      ["impv", "Impozit venit"],
      ["cheltimpv", "Chelt. impozit venit"],
      ["cheltprot", "Chelt. protocol"],
      ["cheltspon", "Chelt. sponsorizări"],
      ["cheltned50", "Ch. TVA nedeductibil"],
    ],
  },
];

export function CompaniesAdminScreen() {
  const { companies, activeCompany, user, selectCompany, refreshCompanies, rpc } = useSession();
  const [activeTab, setActiveTab] = useState<"general" | "conturi" | "diverse">("general");
  const [addrTab, setAddrTab] = useState<"sediu" | "df">("sediu");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Header company fields (`firme`)
  const [nume, setNume] = useState("");
  const [codFiscal, setCodFiscal] = useState("");
  const [regCom, setRegCom] = useState("");

  // Tab 1 + Tab 3 (`societ`)
  const [societ, setSociet] = useState<SocietState>({});
  // Tab 2 (`c_conf` — 43 Conturi automate)
  const [autoAcc, setAutoAcc] = useState<AutoAccountsState>({});

  const loadSettings = useCallback(async () => {
    if (!activeCompany) return;
    setErr(null);
    try {
      const res = await rpc<{
        company: { nume: string; cod_fiscal: string; reg_com: string } | null;
        societ: SocietState;
        autoAccounts: AutoAccountsState;
      }>("company.settings.get");
      setNume(res.company?.nume ?? activeCompany.nume ?? "");
      setCodFiscal(res.company?.cod_fiscal ?? activeCompany.cod_fiscal ?? "");
      setRegCom(res.company?.reg_com ?? activeCompany.reg_com ?? "");
      setSociet(res.societ);
      setAutoAcc(res.autoAccounts);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, rpc]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  const setSoc = (key: string, value: string | number) => {
    setSociet((prev) => ({ ...prev, [key]: value }));
  };

  const setAcc = (key: string, value: string) => {
    setAutoAcc((prev) => ({ ...prev, [key]: value }));
  };

  async function saveSocietForm(e: FormEvent) {
    e.preventDefault();
    if (!activeCompany) return;
    setErr(null);
    setMsg(null);
    setSaving(true);
    try {
      await rpc("company.settings.saveSociet", {
        profile: {
          nume: nume.trim(),
          cod_fiscal: codFiscal.trim(),
          reg_com: regCom.trim(),
        },
        societ,
      });
      await refreshCompanies();
      setMsg(`Configurarea societății ${activeCompany.cod} a fost salvată.`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setSaving(false);
    }
  }

  async function saveAutoAccountsForm(e: FormEvent) {
    e.preventDefault();
    if (!activeCompany) return;
    setErr(null);
    setMsg(null);
    setSaving(true);
    try {
      const saved = await rpc<AutoAccountsState>("company.settings.saveAutoAccounts", autoAcc);
      setAutoAcc(saved);
      setMsg(`Conturile automate (C_CONF) pentru ${activeCompany.cod} au fost salvate.`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    } finally {
      setSaving(false);
    }
  }

  async function resetAutoAccounts() {
    if (!window.confirm("Resetați toate conturile automate la valorile implicite OMFP 1802/2014?")) return;
    setErr(null);
    setMsg(null);
    try {
      const saved = await rpc<AutoAccountsState>("company.settings.resetAutoAccounts");
      setAutoAcc(saved);
      setMsg("Conturile automate au fost resetate la valorile implicite.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function backup() {
    setErr(null);
    try {
      const res = await rpc<{ path: string }>("company.backup");
      setMsg(`Backup SQLite salvat în: ${res.path}`);
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  const isAdmin = user?.tip === "Admin";
  const sStr = (k: string) => String(societ[k] ?? "");
  const sNum = (k: string, def = 0) => Number(societ[k] ?? def);

  return (
    <div style={{ display: "grid", gap: 12, maxWidth: 980 }}>
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}
      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}

      {/* Top Company Selector & Backup Bar */}
      <div className="card">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8, flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0 }}>Configurare societăți (adsoc)</h3>
          <button className="btn btn-primary" onClick={backup} disabled={!activeCompany}>
            Backup SQLite firmă activă
          </button>
        </div>
        <div style={{ display: "grid", gap: 6 }}>
          {companies.map((c) => (
            <div
              key={c.cod}
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                padding: "6px 10px",
                border: "1px solid var(--border)",
                borderRadius: 6,
                background: c.cod === activeCompany?.cod ? "#eef7fc" : undefined,
              }}
            >
              <div>
                <strong>{c.cod}</strong> — {c.nume}{" "}
                <span style={{ color: "var(--muted)" }}>
                  ({c.cod_fiscal || "fără CUI"} {c.reg_com ? `| ${c.reg_com}` : ""})
                </span>
              </div>
              <button className="btn" onClick={() => selectCompany(c.cod)} disabled={c.cod === activeCompany?.cod}>
                {c.cod === activeCompany?.cod ? "Activă" : "Selectează"}
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* 3-Tab Company Configuration Frame */}
      {activeCompany && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", gap: 6, borderBottom: "1px solid var(--border)", paddingBottom: 8 }}>
            <button
              type="button"
              className={`btn ${activeTab === "general" ? "btn-primary" : ""}`}
              onClick={() => setActiveTab("general")}
            >
              Informații generale
            </button>
            <button
              type="button"
              className={`btn ${activeTab === "conturi" ? "btn-primary" : ""}`}
              onClick={() => setActiveTab("conturi")}
            >
              Conturi automate
            </button>
            <button
              type="button"
              className={`btn ${activeTab === "diverse" ? "btn-primary" : ""}`}
              onClick={() => setActiveTab("diverse")}
            >
              Setări diverse
            </button>
          </div>

          {/* TAB 1: Informații generale */}
          {activeTab === "general" && (
            <form onSubmit={saveSocietForm} style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) 105px 90px", gap: 8 }}>
                <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                  <span>Denumire societate</span>
                  <input className="input" value={nume} onChange={(e) => setNume(e.target.value)} required disabled={!isAdmin} />
                </label>
                <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                  <span>Cod fiscal (CUI)</span>
                  <input className="input" value={codFiscal} onChange={(e) => setCodFiscal(e.target.value)} placeholder="RO14399840" disabled={!isAdmin} />
                </label>
                <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                  <span>Nr. Reg. Com.</span>
                  <input className="input" value={regCom} onChange={(e) => setRegCom(e.target.value)} placeholder="J40/1234/2020" disabled={!isAdmin} />
                </label>
                <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                  <span>Capital social</span>
                  <input className="input num" value={sStr("cap_soc")} onChange={(e) => setSoc("cap_soc", e.target.value)} disabled={!isAdmin} />
                </label>
                <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                  <span>Cod CAEN</span>
                  <input className="input" value={sStr("cod_caen")} onChange={(e) => setSoc("cod_caen", e.target.value)} placeholder="6201" disabled={!isAdmin} />
                </label>
              </div>

              {/* Nested Sediu social / Domiciliu fiscal */}
              <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 8 }}>
                <div style={{ display: "flex", gap: 6 }}>
                  <button type="button" className={`btn ${addrTab === "sediu" ? "btn-primary" : ""}`} style={{ padding: "3px 10px" }} onClick={() => setAddrTab("sediu")}>
                    Sediu social
                  </button>
                  <button type="button" className={`btn ${addrTab === "df" ? "btn-primary" : ""}`} style={{ padding: "3px 10px" }} onClick={() => setAddrTab("df")}>
                    Domiciliu fiscal
                  </button>
                </div>

                {addrTab === "sediu" ? (
                  <div style={{ display: "grid", gap: 8 }}>
                    <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1.5fr) 76px minmax(0, 2fr) 70px 90px", gap: 8 }}>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Localitate</span>
                        <input className="input" value={sStr("localitate")} onChange={(e) => setSoc("localitate", e.target.value)} disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Județ</span>
                        <input className="input" value={sStr("a_jud")} onChange={(e) => setSoc("a_jud", e.target.value.toUpperCase())} placeholder="B" disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Stradă</span>
                        <input className="input" value={sStr("strada")} onChange={(e) => setSoc("strada", e.target.value)} disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Nr.</span>
                        <input className="input" value={sStr("nr")} onChange={(e) => setSoc("nr", e.target.value)} disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Cod poștal</span>
                        <input className="input" value={sStr("cod_post")} onChange={(e) => setSoc("cod_post", e.target.value)} disabled={!isAdmin} />
                      </label>
                    </div>
                    <div style={{ display: "grid", gridTemplateColumns: "70px 70px 70px 70px 80px minmax(0, 1fr) minmax(0, 1.3fr)", gap: 8 }}>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Bl.</span>
                        <input className="input" value={sStr("bl")} onChange={(e) => setSoc("bl", e.target.value)} disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Sc.</span>
                        <input className="input" value={sStr("sc")} onChange={(e) => setSoc("sc", e.target.value)} disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Et.</span>
                        <input className="input" value={sStr("et")} onChange={(e) => setSoc("et", e.target.value)} disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Ap.</span>
                        <input className="input" value={sStr("ap")} onChange={(e) => setSoc("ap", e.target.value)} disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Sector</span>
                        <input className="input" value={sStr("sect")} onChange={(e) => setSoc("sect", e.target.value)} disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Telefon</span>
                        <input className="input" value={sStr("telefon")} onChange={(e) => setSoc("telefon", e.target.value)} disabled={!isAdmin} />
                      </label>
                      <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span>Email</span>
                        <input className="input" value={sStr("email")} onChange={(e) => setSoc("email", e.target.value)} disabled={!isAdmin} />
                      </label>
                    </div>
                  </div>
                ) : (
                  <label style={{ display: "grid", gap: 4 }}>
                    <span style={{ color: "var(--muted)" }}>Completați adresa domiciliului fiscal dacă este diferită de cea a sediului social</span>
                    <input className="input" value={sStr("df")} onChange={(e) => setSoc("df", e.target.value)} disabled={!isAdmin} />
                  </label>
                )}
              </div>

              {/* VAT, Fiscal regime & Stock valuation method */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 8 }}>
                  <strong>Modul de plată al TVA-ului &amp; Regim fiscal</strong>
                  <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                    {[
                      [1, "Lunar"],
                      [2, "Trimestrial"],
                      [3, "Neplătitor"],
                    ].map(([val, label]) => (
                      <label key={String(val)} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                        <input
                          type="radio"
                          name="plata_tva"
                          checked={sNum("plata_tva", 1) === val}
                          onChange={() => setSoc("plata_tva", Number(val))}
                          disabled={!isAdmin}
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={Boolean(sNum("is_tvai"))} onChange={(e) => setSoc("is_tvai", e.target.checked ? 1 : 0)} disabled={!isAdmin} />
                    <span>TVA colectată la încasare (4428)</span>
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={Boolean(sNum("micro"))} onChange={(e) => setSoc("micro", e.target.checked ? 1 : 0)} disabled={!isAdmin} />
                    <span>Impozit pe venit (microîntreprindere)</span>
                  </label>
                  <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                    <input type="checkbox" checked={Boolean(sNum("is_ong"))} onChange={(e) => setSoc("is_ong", e.target.checked ? 1 : 0)} disabled={!isAdmin} />
                    <span>ONG / Fără scop patrimonial</span>
                  </label>
                </div>

                <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 6 }}>
                  <strong>Descărcare gestiune (stocuri)</strong>
                  {[
                    [1, "FIFO (Recomandat)"],
                    [2, "LIFO"],
                    [3, "Cost mediu ponderat (CMP)"],
                    [4, "Manual"],
                    [5, "Inventar intermitent"],
                  ].map(([val, label]) => (
                    <label key={String(val)} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="radio"
                        name="tip_desc"
                        checked={sNum("tip_desc", 1) === val}
                        onChange={() => setSoc("tip_desc", Number(val))}
                        disabled={!isAdmin}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>
              </div>

              {/* Banks 1 & 2 + Cash register */}
              <div style={{ display: "grid", gap: 8 }}>
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr)", gap: 8 }}>
                  <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                    <span>Banca 1</span>
                    <input className="input" value={sStr("b1")} onChange={(e) => setSoc("b1", e.target.value)} disabled={!isAdmin} />
                  </label>
                  <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                    <span>Filiala 1</span>
                    <input className="input" value={sStr("f1")} onChange={(e) => setSoc("f1", e.target.value)} disabled={!isAdmin} />
                  </label>
                  <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                    <span>Cont 1 (IBAN)</span>
                    <input className="input" value={sStr("c1")} onChange={(e) => setSoc("c1", e.target.value.toUpperCase())} disabled={!isAdmin} />
                  </label>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.5fr)", gap: 8 }}>
                  <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                    <span>Banca 2</span>
                    <input className="input" value={sStr("b2")} onChange={(e) => setSoc("b2", e.target.value)} disabled={!isAdmin} />
                  </label>
                  <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                    <span>Filiala 2</span>
                    <input className="input" value={sStr("f2")} onChange={(e) => setSoc("f2", e.target.value)} disabled={!isAdmin} />
                  </label>
                  <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                    <span>Cont 2 (IBAN)</span>
                    <input className="input" value={sStr("c2")} onChange={(e) => setSoc("c2", e.target.value.toUpperCase())} disabled={!isAdmin} />
                  </label>
                </div>
                <label style={{ display: "grid", gap: 3, maxWidth: 320 }}>
                  <span>Casă de marcat</span>
                  <input className="input" value={sStr("casa_m")} onChange={(e) => setSoc("casa_m", e.target.value)} placeholder="Fără casă de marcat" disabled={!isAdmin} />
                </label>
              </div>

              {isAdmin && (
                <div style={{ display: "flex", justifyContent: "flex-end" }}>
                  <button type="submit" className="btn btn-primary" disabled={saving}>
                    {saving ? "Salvare..." : "Salvează informații generale"}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* TAB 2: Conturi automate (C_CONF — 43 fields) */}
          {activeTab === "conturi" && (
            <form onSubmit={saveAutoAccountsForm} style={{ display: "grid", gap: 12 }}>
              <div
                style={{
                  padding: "8px 12px",
                  borderRadius: 6,
                  background: "#fffaeb",
                  border: "1px solid #f79009",
                  color: "var(--warn)",
                  fontSize: 12,
                }}
              >
                <strong>ATENȚIE!</strong> NU modificați conturile implicite aferente operațiilor automate decât dacă știți ce faceți.
              </div>

              {AUTO_ACCOUNT_GROUPS.map((grp) => (
                <div key={grp.title} style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 8 }}>
                  <strong>{grp.title}</strong>
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(175px, 1fr))", gap: 8 }}>
                    {grp.fields.map(([key, label]) => (
                      <label key={key} style={{ display: "grid", gap: 3, minWidth: 0 }}>
                        <span style={{ fontSize: 12, color: "var(--muted)" }}>{label}</span>
                        <input
                          className="input"
                          value={autoAcc[key] ?? ""}
                          onChange={(e) => setAcc(key, e.target.value)}
                          disabled={!isAdmin}
                        />
                      </label>
                    ))}
                  </div>
                </div>
              ))}

              {isAdmin && (
                <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
                  <button type="button" className="btn" onClick={resetAutoAccounts} disabled={saving}>
                    Resetează la valori implicite
                  </button>
                  <button type="submit" className="btn btn-primary" disabled={saving}>
                    {saving ? "Salvare..." : "Salvează conturi automate"}
                  </button>
                </div>
              )}
            </form>
          )}

          {/* TAB 3: Setări diverse (SOCIET Page4) */}
          {activeTab === "diverse" && (
            <form onSubmit={saveSocietForm} style={{ display: "grid", gap: 12 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
                <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 6 }}>
                  <strong>Opțiuni contabilitate &amp; gestiune</strong>
                  {[
                    ["is_loturi", "Evidență stocuri pe loturi"],
                    ["is_filiale", "Evidență pe filiale / puncte de lucru"],
                    ["is_gv_cum", "Gestiuni global-valorice cumulate"],
                    ["neintegrat", "Mod contabilitate neintegrată"],
                    ["isdatarap", "Afișare dată raport pe listări"],
                    ["is_on_g", "Ordine numerică coduri gestiuni"],
                    ["is_on_s", "Ordine numerică coduri salariați"],
                    ["is_pfur", "Preț furnizor pe intrări"],
                    ["is_pr_av", "Producție avansată"],
                    ["is_pr_com", "Producție pe comenzi"],
                    ["ncas_data", "Note casă grupate pe dată"],
                    ["ncas_tran", "Note casă pe tranzacție"],
                  ].map(([k, label]) => (
                    <label key={k} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(sNum(k!))}
                        onChange={(e) => setSoc(k!, e.target.checked ? 1 : 0)}
                        disabled={!isAdmin}
                      />
                      <span>{label}</span>
                    </label>
                  ))}
                </div>

                <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 10, alignContent: "start" }}>
                  <div>
                    <strong>Prefix auto-numerotare (Indice)</strong>
                    <div style={{ display: "grid", gap: 6, marginTop: 6 }}>
                      <input
                        className="input"
                        value={sStr("indice")}
                        onChange={(e) => setSoc("indice", e.target.value)}
                        placeholder="ex: A"
                        style={{ maxWidth: 140 }}
                        disabled={!isAdmin}
                      />
                      {[
                        ["indice_fur", "Aplică la Furnizori"],
                        ["indice_cli", "Aplică la Clienți"],
                        ["indice_gest", "Aplică la Gestiuni"],
                        ["indice_art", "Aplică la Articole"],
                      ].map(([k, label]) => (
                        <label key={k} style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                          <input
                            type="checkbox"
                            checked={Boolean(sNum(k!))}
                            onChange={(e) => setSoc(k!, e.target.checked ? 1 : 0)}
                            disabled={!isAdmin}
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                  </div>

                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <label style={{ display: "grid", gap: 3 }}>
                      <span>Tip închidere</span>
                      <select className="input" value={String(sNum("t_inch", 1))} onChange={(e) => setSoc("t_inch", Number(e.target.value))} disabled={!isAdmin}>
                        <option value="1">Lunar</option>
                        <option value="2">Trimestrial</option>
                      </select>
                    </label>
                    <label style={{ display: "grid", gap: 3 }}>
                      <span>Tip scadență</span>
                      <select className="input" value={String(sNum("tip_scad", 1))} onChange={(e) => setSoc("tip_scad", Number(e.target.value))} disabled={!isAdmin}>
                        <option value="1">Implicită partener</option>
                        <option value="2">Din document</option>
                      </select>
                    </label>
                  </div>
                </div>
              </div>

              {isAdmin && (
                <div style={{ display: "grid", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 6 }}>
                      <strong>Domiciliu fiscal (dacă diferă de sediul social)</strong>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <input className="input" placeholder="Localitate DF" value={sStr("df_localitate")} onChange={(e) => setSoc("df_localitate", e.target.value)} style={{ flex: 1 }} />
                        <input className="input" placeholder="Județ DF" value={sStr("df_judet")} onChange={(e) => setSoc("df_judet", e.target.value)} style={{ width: 90 }} />
                      </div>
                      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                        <input className="input" placeholder="Strada DF" value={sStr("df_strada")} onChange={(e) => setSoc("df_strada", e.target.value)} style={{ flex: 1 }} />
                        <input className="input" placeholder="Nr." value={sStr("df_nr")} onChange={(e) => setSoc("df_nr", e.target.value)} style={{ width: 70 }} />
                        <input className="input" placeholder="Cod poștal" value={sStr("df_cod_post")} onChange={(e) => setSoc("df_cod_post", e.target.value)} style={{ width: 100 }} />
                      </div>
                    </div>
                    <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 6 }}>
                      <strong>Reprezentant legal / Administrator</strong>
                      <input className="input" placeholder="Nume și prenume administrator" value={sStr("admin_nume")} onChange={(e) => setSoc("admin_nume", e.target.value)} />
                      <div style={{ display: "flex", gap: 6 }}>
                        <input className="input" placeholder="Funcție" value={sStr("admin_functie") || "Administrator"} onChange={(e) => setSoc("admin_functie", e.target.value)} style={{ flex: 1 }} />
                        <input className="input" placeholder="CNP" value={sStr("admin_cnp")} onChange={(e) => setSoc("admin_cnp", e.target.value)} style={{ width: 140 }} />
                      </div>
                    </div>
                  </div>
                  <div style={{ border: "1px solid var(--border)", borderRadius: 6, padding: 10, display: "grid", gap: 8 }}>
                    <strong>Branding &amp; Antet Documente (Logo + Subsol personalizat)</strong>
                    <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                      {sStr("logo_data_url") ? (
                        <img
                          src={sStr("logo_data_url")}
                          alt="Logo firmă"
                          style={{ maxHeight: 48, maxWidth: 160, objectFit: "contain", border: "1px solid var(--border)", borderRadius: 4, padding: 2 }}
                        />
                      ) : (
                        <span style={{ color: "var(--muted)", fontSize: 12 }}>Niciun logo încărcat</span>
                      )}
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          if (file.size > 512 * 1024) {
                            setErr("Logo-ul trebuie să aibă cel mult 512 KB.");
                            return;
                          }
                          const reader = new FileReader();
                          reader.onload = () => {
                            if (typeof reader.result === "string") setSoc("logo_data_url", reader.result);
                          };
                          reader.readAsDataURL(file);
                        }}
                      />
                      {sStr("logo_data_url") && (
                        <button type="button" className="btn" onClick={() => setSoc("logo_data_url", "")}>
                          Șterge logo
                        </button>
                      )}
                    </div>
                    <label style={{ display: "grid", gap: 3 }}>
                      <span>Subsol personalizat facturi &amp; rapoarte (opțional)</span>
                      <textarea
                        className="input"
                        rows={2}
                        placeholder="Ex: Factura circulă fără semnătură și ștampilă conform art. 319 Cod Fiscal. IBAN: ..."
                        value={sStr("invoice_footer")}
                        onChange={(e) => setSoc("invoice_footer", e.target.value)}
                      />
                    </label>
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn"
                        onClick={async () => {
                          if (!activeCompany) return;
                          const targetCod = window.prompt("Cod societate nouă (copie):", "0099");
                          if (!targetCod) return;
                          const targetName = window.prompt("Denumire copie:", `${activeCompany.nume} (Copie)`) ?? "";
                          await rpc("company.copy", { sourceCod: activeCompany.cod, targetCod, targetName });
                          await refreshCompanies();
                          setMsg(`Societatea ${activeCompany.cod} a fost copiată în ${targetCod}.`);
                        }}
                      >
                        Copiază societate
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={async () => {
                          if (!activeCompany) return;
                          const pwd = window.prompt("Parolă societate (lasă gol pentru a elimina parola):");
                          if (pwd === null) return;
                          await rpc("company.setPassword", { cod: activeCompany.cod, password: pwd });
                          await refreshCompanies();
                          setMsg(pwd ? "Parola societății a fost setată." : "Parola societății a fost eliminată.");
                        }}
                      >
                        Parolă societate (`activ_pass`)
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={async () => {
                          if (!activeCompany) return;
                          const nextArchived = !activeCompany.archived;
                          await rpc("company.archive", { cod: activeCompany.cod, archived: nextArchived });
                          await refreshCompanies();
                          setMsg(nextArchived ? "Societatea a fost arhivată." : "Societatea a fost dezarhivată.");
                        }}
                      >
                        {activeCompany?.archived ? "Dezarhivează" : "Arhivează"}
                      </button>
                    </div>
                    <button type="submit" className="btn btn-primary" disabled={saving}>
                      {saving ? "Salvare..." : "Salvează setări diverse"}
                    </button>
                  </div>
                </div>
              )}
            </form>
          )}
        </div>
      )}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Permisiuni utilizator curent ({user?.utilizator})</h3>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {user &&
            Object.entries(user.permissions).map(([k, v]) => (
              <span key={k} className={`badge ${v || user.tip === "Admin" ? "badge-ok" : "badge-err"}`}>
                {k.toUpperCase()}: {v || user.tip === "Admin" ? "DA" : "NU"}
              </span>
            ))}
        </div>
      </div>
    </div>
  );
}

export function HelpScreen() {
  return (
    <div className="card" style={{ maxWidth: 720 }}>
      <h3 style={{ marginTop: 0 }}>LibreConta — Scurtături &amp; Ghid rapid</h3>
      <ul>
        <li>
          <strong>Cmd/Ctrl + K</strong> — deschide paleta rapidă pentru a naviga instant în orice modul
        </li>
        <li>
          <strong>Esc</strong> — închide meniurile și ferestrele modale
        </li>
        <li>
          <strong>Perioadă activă (bară sus)</strong> — filtrează facturile, jurnalele, balanța, declarațiile și închiderea de lună
        </li>
        <li>
          <strong>Backup rapid SQLite (bară jos)</strong> — face checkpoint WAL și salvează o copie instantanee a firmei active
        </li>
      </ul>
    </div>
  );
}
