import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface PartnerRow {
  cod: string;
  denumire: string;
  cod_fiscal: string;
  reg_com: string;
  analitic: string;
  zs: number;
  adresa?: string;
  cont_banca: string;
  tara: string;
  is_tva: number;
  discount?: string;
  grupa?: string;
  agent_cod?: string;
  limita_credit?: string;
}

export function PartnersScreen({ kind }: { kind: "supplier" | "customer" }) {
  const { activeCompany, rpc } = useSession();
  const isSup = kind === "supplier";
  const [rows, setRows] = useState<PartnerRow[]>([]);
  const [grupe, setGrupe] = useState<Array<{ cod: string; denumire: string; tip?: string }>>([]);
  const [agents, setAgents] = useState<Array<{ cod: string; nume: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [editingCod, setEditingCod] = useState<string | null>(null);

  const [denumire, setDenumire] = useState("");
  const [cui, setCui] = useState("");
  const [iban, setIban] = useState("");
  const [tara, setTara] = useState("RO");
  const [adresa, setAdresa] = useState("");
  const [zs, setZs] = useState("30");
  const [discount, setDiscount] = useState("0");
  const [limitaCredit, setLimitaCredit] = useState("0.00");
  const [grupa, setGrupa] = useState("");
  const [agentCod, setAgentCod] = useState("");
  const [isTva, setIsTva] = useState(true);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [lookupInfo, setLookupInfo] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    try {
      const [data, grps, ags] = await Promise.all([
        rpc<PartnerRow[]>(isSup ? "supplier.list" : "customer.list"),
        rpc<Array<{ cod: string; denumire: string; tip?: string }>>("masterExt.catalog.list", { kind: "grupe" }).catch(
          () => []
        ),
        rpc<Array<{ cod: string; nume: string }>>("masterExt.catalog.list", { kind: "agenti" }).catch(() => []),
      ]);
      setRows(data);
      const targetTip = isSup ? "FURNIZORI" : "CLIENTI";
      setGrupe(grps.filter((g) => !g.tip || g.tip === targetTip));
      setAgents(ags);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, isSup, rpc]);

  useEffect(() => {
    setEditingCod(null);
    load();
  }, [load]);

  function resetForm() {
    setEditingCod(null);
    setDenumire("");
    setCui("");
    setIban("");
    setTara("RO");
    setAdresa("");
    setZs("30");
    setDiscount("0");
    setLimitaCredit("0.00");
    setGrupa("");
    setAgentCod("");
    setIsTva(true);
    setLookupInfo(null);
  }

  function startEdit(r: PartnerRow) {
    setError(null);
    setLookupInfo(null);
    setEditingCod(r.cod);
    setDenumire(r.denumire);
    setCui(r.cod_fiscal);
    setIban(r.cont_banca);
    setTara(r.tara || "RO");
    setAdresa(r.adresa || "");
    setZs(String(r.zs ?? 0));
    setDiscount(r.discount || "0");
    setLimitaCredit(r.limita_credit || "0.00");
    setGrupa(r.grupa || "");
    setAgentCod(r.agent_cod || "");
    setIsTva(Boolean(r.is_tva));
  }

  async function handleLookupTaxpayer() {
    const cleanCui = cui.trim();
    if (!cleanCui) {
      setError("Introdu mai întâi un CUI / CIF pentru interogare.");
      return;
    }
    setError(null);
    setLookupInfo(null);
    setLookupBusy(true);
    try {
      const country = (tara || "RO").trim().toUpperCase();
      if (country === "RO") {
        const res = await rpc<{
          cui: number;
          denumire: string;
          adresa: string;
          scpTVA: boolean;
          statusTvaIncasare: boolean;
          statusInactivi: boolean;
          statusRO_e_Factura: boolean;
        } | null>("fiscal.lookupAnaf", { cui: cleanCui });
        if (!res) {
          setError(`Nu s-au găsit date ANAF pentru CUI '${cleanCui}'.`);
          return;
        }
        if (res.denumire) setDenumire(res.denumire);
        if (res.adresa) setAdresa(res.adresa);
        setIsTva(res.scpTVA);
        setCui(res.scpTVA ? `RO${res.cui}` : String(res.cui));
        const flags = [
          res.scpTVA ? "Plătitor TVA" : "Neplătitor TVA",
          res.statusTvaIncasare ? "TVA la încasare" : null,
          res.statusRO_e_Factura ? "RO e-Factura" : null,
          res.statusInactivi ? "INACTIV FISCAL" : null,
        ].filter(Boolean);
        setLookupInfo(`ANAF: ${res.denumire} (${flags.join(" · ")})${res.adresa ? ` — ${res.adresa}` : ""}`);
      } else {
        const vatNum = cleanCui.replace(new RegExp(`^${country}`, "i"), "").trim();
        const res = await rpc<{ valid: boolean; countryCode: string; vatNumber: string; name: string; address: string }>(
          "fiscal.checkVies",
          { countryCode: country, vatNumber: vatNum }
        );
        if (res.name) setDenumire(res.name);
        if (res.address) setAdresa(res.address);
        setIsTva(res.valid);
        setLookupInfo(
          `EU VIES (${res.countryCode}${res.vatNumber}): ${res.valid ? "VALID" : "INVALID"}${res.name ? ` — ${res.name}` : ""}`
        );
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLookupBusy(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const common = {
      denumire,
      cod_fiscal: cui,
      adresa: adresa || undefined,
      cont_banca: iban,
      tara,
      zs: Number(zs) || 0,
      is_tva: isTva,
      grupa,
      agent_cod: agentCod,
      ...(!isSup ? { discount: discount || "0", limita_credit: limitaCredit || "0.00" } : {}),
    };
    try {
      if (editingCod) {
        await rpc(isSup ? "supplier.update" : "customer.update", {
          cod: editingCod,
          ...common,
        });
      } else {
        await rpc(isSup ? "supplier.create" : "customer.create", common);
      }
      resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDelete(r: PartnerRow) {
    if (!window.confirm(`Ștergeți ${isSup ? "furnizorul" : "clientul"} ${r.cod} — ${r.denumire}?`)) return;
    setError(null);
    try {
      await rpc(isSup ? "supplier.delete" : "customer.delete", { cod: r.cod });
      if (editingCod === r.cod) resetForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const columns: ColumnDef<PartnerRow>[] = [
    { key: "cod", header: "Cod", render: (r) => <strong>{r.cod}</strong> },
    { key: "denumire", header: "Denumire" },
    { key: "cod_fiscal", header: "CUI / CIF" },
    { key: "analitic", header: isSup ? "Analitic (401.*)" : "Analitic (4111.*)" },
    { key: "tara", header: "Țară", align: "center" },
    { key: "zs", header: "Scad. (zile)", align: "right" },
    ...(!isSup
      ? ([
          { key: "discount", header: "Disc %", align: "right" },
          { key: "limita_credit", header: "Limită credit", align: "right" },
        ] as ColumnDef<PartnerRow>[])
      : []),
    { key: "grupa", header: "Grupă" },
    { key: "agent_cod", header: "Agent" },
    {
      key: "is_tva",
      header: "TVA",
      align: "center",
      render: (r) => <span className={`badge ${r.is_tva ? "badge-ok" : "badge-warn"}`}>{r.is_tva ? "Plătitor" : "Neplătitor"}</span>,
    },
    { key: "cont_banca", header: "IBAN" },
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
              <span>
                Denumire {isSup ? "furnizor" : "client"}
                {editingCod ? ` (${editingCod})` : ""}
              </span>
              <input className="input" value={denumire} onChange={(e) => setDenumire(e.target.value)} required />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>CUI / CIF</span>
              <div style={{ display: "flex", gap: 4 }}>
                <input className="input" value={cui} onChange={(e) => setCui(e.target.value)} placeholder="RO14399840" style={{ width: 135 }} />
                <button
                  type="button"
                  className="btn"
                  onClick={handleLookupTaxpayer}
                  disabled={lookupBusy || !cui.trim()}
                  title="Interoghează ANAF (RO) sau EU VIES (UE)"
                >
                  {lookupBusy ? "..." : (tara || "RO").toUpperCase() === "RO" ? "Preia date ANAF" : "Verifică VIES"}
                </button>
              </div>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>IBAN</span>
              <input className="input" value={iban} onChange={(e) => setIban(e.target.value)} placeholder="RO49AAAA..." style={{ width: 200 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Țară</span>
              <input className="input" value={tara} onChange={(e) => setTara(e.target.value.toUpperCase())} style={{ width: 54 }} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Zile scad.</span>
              <input className="input num" type="number" value={zs} onChange={(e) => setZs(e.target.value)} style={{ width: 70 }} />
            </label>
          </div>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 200 }}>
              <span>Adresă</span>
              <input className="input" value={adresa} onChange={(e) => setAdresa(e.target.value)} placeholder="Str., nr., localitate..." />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Grupă</span>
              <input className="input" list="partners-grupe" value={grupa} onChange={(e) => setGrupa(e.target.value)} placeholder="Grupă..." style={{ width: 110 }} />
              <datalist id="partners-grupe">
                {grupe.map((g) => (
                  <option key={g.cod} value={g.cod}>
                    {g.denumire}
                  </option>
                ))}
              </datalist>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Agent</span>
              <select className="input" value={agentCod} onChange={(e) => setAgentCod(e.target.value)} style={{ width: 130 }}>
                <option value="">— Fără —</option>
                {agents.map((a) => (
                  <option key={a.cod} value={a.cod}>
                    {a.cod} — {a.nume}
                  </option>
                ))}
              </select>
            </label>
            {!isSup && (
              <>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Discount %</span>
                  <input className="input num" value={discount} onChange={(e) => setDiscount(e.target.value)} style={{ width: 74 }} />
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Limită credit (RON)</span>
                  <input className="input num" value={limitaCredit} onChange={(e) => setLimitaCredit(e.target.value)} style={{ width: 110 }} />
                </label>
              </>
            )}
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, paddingBottom: 6 }}>
              <input type="checkbox" checked={isTva} onChange={(e) => setIsTva(e.target.checked)} />
              <span>Plătitor TVA</span>
            </label>
            <button type="submit" className="btn btn-primary">
              {editingCod ? "Salvează" : `+ Adaugă ${isSup ? "furnizor" : "client"}`}
            </button>
            {editingCod && (
              <button type="button" className="btn" onClick={resetForm}>
                Anulare
              </button>
            )}
          </div>
        </form>
      </PermissionGate>

      {lookupInfo && (
        <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>
          {lookupInfo}
        </div>
      )}
      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(r) => r.cod}
        searchPlaceholder={`Caută ${isSup ? "furnizor" : "client"}, CUI, analitic...`}
        exportFilename={isSup ? "furnizori.csv" : "clienti.csv"}
      />
    </div>
  );
}
