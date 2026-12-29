import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DeleteIconButton } from "../../components/ActionIcons";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { useSession } from "../../state/session";

type Tab = "itemTypes" | "customerCodes" | "addresses" | "catalogs" | "tools";
type CatalogKind = "grupe" | "agenti" | "filiale" | "masini" | "norme" | "actionari";

interface ItemTypeRow {
  cod: string;
  denumire: string;
  cont_stoc: string;
  cont_venit: string;
  cont_chelt: string;
}

interface CustomerItemCodeRow {
  id: number;
  client_cod: string;
  item_cod: string;
  client_item_cod: string;
  pret_special: string;
}

interface DeliveryAddressRow {
  id: number;
  client_cod: string;
  denumire: string;
  adresa: string;
  localitate: string;
  judet: string;
  tara: string;
}

const CATALOG_LABELS: Record<CatalogKind, string> = {
  grupe: "Grupe",
  agenti: "Agenți",
  filiale: "Filiale / Puncte lucru",
  masini: "Mașini / Auto",
  norme: "Norme consum",
  actionari: "Acționari / Asociați",
};

const CATALOG_FIELDS: Record<CatalogKind, Array<{ key: string; label: string; placeholder?: string }>> = {
  grupe: [
    { key: "tip", label: "Tip (ARTICOLE/CLIENTI/FURNIZORI)", placeholder: "ARTICOLE" },
    { key: "cod", label: "Cod grupă", placeholder: "G01" },
    { key: "denumire", label: "Denumire", placeholder: "Electrice" },
  ],
  agenti: [
    { key: "cod", label: "Cod agent", placeholder: "AG01" },
    { key: "nume", label: "Nume", placeholder: "Popescu Ion" },
    { key: "telefon", label: "Telefon", placeholder: "07xx..." },
    { key: "email", label: "Email", placeholder: "agent@firma.ro" },
    { key: "comision_pct", label: "Comision %", placeholder: "2.50" },
  ],
  filiale: [
    { key: "cod", label: "Cod filială", placeholder: "F01" },
    { key: "denumire", label: "Denumire", placeholder: "Punct lucru Cluj" },
    { key: "adresa", label: "Adresă", placeholder: "Str. ..." },
    { key: "localitate", label: "Localitate", placeholder: "Cluj-Napoca" },
    { key: "responsabil", label: "Responsabil", placeholder: "Ionescu Maria" },
  ],
  masini: [
    { key: "nr_inmatr", label: "Nr. înmatriculare", placeholder: "B-101-ABC" },
    { key: "marca", label: "Marcă / Model", placeholder: "Dacia Duster" },
    { key: "sofer", label: "Șofer", placeholder: "Vasile Dan" },
    { key: "consum_normat", label: "Consum normat (l/100km)", placeholder: "7.50" },
  ],
  norme: [
    { key: "cod", label: "Cod normă", placeholder: "N01" },
    { key: "denumire", label: "Denumire", placeholder: "Normă ambalare" },
    { key: "um", label: "UM", placeholder: "BUC" },
    { key: "cantitate_norma", label: "Cantitate normată", placeholder: "1.000" },
  ],
  actionari: [
    { key: "nume", label: "Nume / Denumire", placeholder: "Ionescu Andrei" },
    { key: "cnp_cui", label: "CNP / CUI", placeholder: "1800101..." },
    { key: "procent_parti", label: "Procent părți sociale %", placeholder: "50.00" },
    { key: "valoare_aport", label: "Aport capital (RON)", placeholder: "100.00" },
    { key: "iban", label: "IBAN dividende", placeholder: "RO..." },
  ],
};

export function ExtendedMasterScreen() {
  const { activeCompany, rpc } = useSession();
  const [tab, setTab] = useState<Tab>("itemTypes");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customers, setCustomers] = useState<Array<{ cod: string; denumire: string; cod_fiscal?: string }>>([]);
  const [items, setItems] = useState<Array<{ cod: string; denumire: string }>>([]);

  // Item types
  const [itemTypes, setItemTypes] = useState<ItemTypeRow[]>([]);
  const [itForm, setItForm] = useState<ItemTypeRow>({
    cod: "",
    denumire: "",
    cont_stoc: "371",
    cont_venit: "707",
    cont_chelt: "607",
  });

  // Customer item codes
  const [custCodes, setCustCodes] = useState<CustomerItemCodeRow[]>([]);
  const [ccForm, setCcForm] = useState({ client_cod: "", item_cod: "", client_item_cod: "", pret_special: "0.00" });

  // Delivery addresses
  const [addresses, setAddresses] = useState<DeliveryAddressRow[]>([]);
  const [adrForm, setAdrForm] = useState({
    client_cod: "",
    denumire: "",
    adresa: "",
    localitate: "",
    judet: "",
    tara: "RO",
  });

  // Catalogs
  const [catKind, setCatKind] = useState<CatalogKind>("grupe");
  const [catRows, setCatRows] = useState<Array<Record<string, unknown>>>([]);
  const [catForm, setCatForm] = useState<Record<string, string>>({});

  // Tools: bulk VAT, price calculator, storno cost lookup
  const [fromVat, setFromVat] = useState("19");
  const [toVat, setToVat] = useState("21");
  const [calcCost, setCalcCost] = useState("100");
  const [calcMarkup, setCalcMarkup] = useState("25");
  const [calcVat, setCalcVat] = useState("21");
  const [calcRes, setCalcRes] = useState<{ net_price: string; vat_amount: string; gross_price: string } | null>(null);
  const [stornoArt, setStornoArt] = useState("");
  const [stornoGest, setStornoGest] = useState("");
  const [stornoRes, setStornoRes] = useState<{ pret_intrare: string; data: string; nr_doc: string } | null>(null);

  const loadData = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    try {
      if (tab === "itemTypes") {
        setItemTypes(await rpc<ItemTypeRow[]>("masterExt.itemTypes.list"));
      } else if (tab === "customerCodes") {
        setCustCodes(await rpc<CustomerItemCodeRow[]>("masterExt.customerItemCodes.list"));
      } else if (tab === "addresses") {
        setAddresses(await rpc<DeliveryAddressRow[]>("masterExt.deliveryAddresses.list"));
      } else if (tab === "catalogs") {
        setCatRows(await rpc<Array<Record<string, unknown>>>("masterExt.catalog.list", { kind: catKind }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, rpc, tab, catKind]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!activeCompany) return;
    void Promise.all([
      rpc<Array<{ cod: string; denumire: string; cod_fiscal?: string }>>("customer.list"),
      rpc<Array<{ cod: string; denumire: string }>>("item.list"),
    ]).then(([c, it]) => {
      setCustomers(c);
      setItems(it);
    });
  }, [activeCompany, rpc]);

  const customerOptions = useMemo<LookupOption[]>(
    () => customers.map((c) => ({ value: c.cod, label: `${c.cod} — ${c.denumire}`, sublabel: c.cod_fiscal || undefined })),
    [customers]
  );

  const itemOptions = useMemo<LookupOption[]>(
    () => items.map((i) => ({ value: i.cod, label: `${i.cod} — ${i.denumire}` })),
    [items]
  );

  async function saveItemType(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await rpc("masterExt.itemTypes.save", itForm);
      setItForm({ cod: "", denumire: "", cont_stoc: "371", cont_venit: "707", cont_chelt: "607" });
      setStatus("Tip articol salvat.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveCustomerCode(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await rpc("masterExt.customerItemCodes.save", ccForm);
      setCcForm({ client_cod: "", item_cod: "", client_item_cod: "", pret_special: "0.00" });
      setStatus("Cod articol client salvat.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveAddress(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await rpc("masterExt.deliveryAddresses.save", adrForm);
      setAdrForm({ client_cod: "", denumire: "", adresa: "", localitate: "", judet: "", tara: "RO" });
      setStatus("Adresă de livrare salvată.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveCatalog(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await rpc("masterExt.catalog.upsert", { kind: catKind, data: catForm });
      setCatForm({});
      setStatus(`Înregistrare salvată în ${CATALOG_LABELS[catKind]}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleBulkVat(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await rpc<{ updated: number }>(
        "masterExt.bulkVatChange",
        { fromRate: fromVat, toRate: toVat }
      );
      setStatus(`Actualizate ${res.updated} articole din TVA ${fromVat}% → ${toVat}%.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCalcPrice(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await rpc<{ net_price: string; vat_amount: string; gross_price: string }>(
        "masterExt.calcSalePrice",
        { cost: calcCost, markupPercent: calcMarkup, vatPercent: calcVat }
      );
      setCalcRes(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleStornoLookup(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await rpc<{ pret_intrare: string; data: string; nr_doc: string } | null>(
        "masterExt.lookupStornoPrice",
        { cod_art: stornoArt, gestiune: stornoGest || undefined }
      );
      setStornoRes(res);
      if (!res) setStatus("Nu s-a găsit nicio intrare anterioară pentru acest articol.");
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <button className={`btn ${tab === "itemTypes" ? "btn-primary" : ""}`} onClick={() => setTab("itemTypes")}>
          Tipuri articole (art_tip)
        </button>
        <button className={`btn ${tab === "customerCodes" ? "btn-primary" : ""}`} onClick={() => setTab("customerCodes")}>
          Coduri clienți (art_cl)
        </button>
        <button className={`btn ${tab === "addresses" ? "btn-primary" : ""}`} onClick={() => setTab("addresses")}>
          Adrese livrare (cl_adr)
        </button>
        <button className={`btn ${tab === "catalogs" ? "btn-primary" : ""}`} onClick={() => setTab("catalogs")}>
          Cataloage (Grupe / Agenți / Filiale / Auto / Norme / Acționari)
        </button>
        <button className={`btn ${tab === "tools" ? "btn-primary" : ""}`} onClick={() => setTab("tools")}>
          Utilitare preț & TVA
        </button>
      </div>

      {status && <div className="card" style={{ borderLeft: "4px solid var(--ok)" }}>{status}</div>}
      {error && <div className="card" style={{ borderLeft: "4px solid var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {tab === "itemTypes" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Tipuri articole & contare automată</h3>
          <form onSubmit={saveItemType} style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(110px, 1fr))", gap: 8 }}>
            <input className="input" placeholder="Cod (ex: MARFA)" value={itForm.cod} onChange={(e) => setItForm({ ...itForm, cod: e.target.value })} required />
            <input className="input" placeholder="Denumire" value={itForm.denumire} onChange={(e) => setItForm({ ...itForm, denumire: e.target.value })} required />
            <input className="input" placeholder="Cont stoc" value={itForm.cont_stoc} onChange={(e) => setItForm({ ...itForm, cont_stoc: e.target.value })} />
            <input className="input" placeholder="Cont venit" value={itForm.cont_venit} onChange={(e) => setItForm({ ...itForm, cont_venit: e.target.value })} />
            <input className="input" placeholder="Cont cheltuială" value={itForm.cont_chelt} onChange={(e) => setItForm({ ...itForm, cont_chelt: e.target.value })} />
            <button type="submit" className="btn btn-primary">Salvează</button>
          </form>
          <table className="data-table">
            <thead>
              <tr><th>Cod</th><th>Denumire</th><th>Cont stoc</th><th>Cont venit</th><th>Cont chelt.</th><th>Acțiuni</th></tr>
            </thead>
            <tbody>
              {itemTypes.map((r) => (
                <tr key={r.cod}>
                  <td><strong>{r.cod}</strong></td>
                  <td>{r.denumire}</td>
                  <td>{r.cont_stoc}</td>
                  <td>{r.cont_venit}</td>
                  <td>{r.cont_chelt}</td>
                  <td>
                    <DeleteIconButton
                      onClick={async () => {
                        await rpc("masterExt.itemTypes.delete", { cod: r.cod });
                        await loadData();
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "customerCodes" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Coduri articole specifice clienților & prețuri preferențiale</h3>
          <form onSubmit={saveCustomerCode} style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(120px, 1fr))", gap: 8 }}>
            <LookupSelect
              options={customerOptions}
              value={ccForm.client_cod}
              onChange={(cod) => setCcForm({ ...ccForm, client_cod: cod })}
              placeholder="Alege client..."
            />
            <LookupSelect
              options={itemOptions}
              value={ccForm.item_cod}
              onChange={(cod) => setCcForm({ ...ccForm, item_cod: cod })}
              placeholder="Alege articol..."
            />
            <input className="input" placeholder="Cod articol la client" value={ccForm.client_item_cod} onChange={(e) => setCcForm({ ...ccForm, client_item_cod: e.target.value })} required />
            <input className="input" placeholder="Preț special" value={ccForm.pret_special} onChange={(e) => setCcForm({ ...ccForm, pret_special: e.target.value })} />
            <button type="submit" className="btn btn-primary">Adaugă</button>
          </form>
          <table className="data-table">
            <thead>
              <tr><th>Client</th><th>Articol</th><th>Cod la client</th><th>Preț special</th><th>Acțiuni</th></tr>
            </thead>
            <tbody>
              {custCodes.map((r) => (
                <tr key={r.id}>
                  <td>{r.client_cod}</td>
                  <td>{r.item_cod}</td>
                  <td><strong>{r.client_item_cod}</strong></td>
                  <td>{r.pret_special}</td>
                  <td>
                    <DeleteIconButton
                      onClick={async () => {
                        await rpc("masterExt.customerItemCodes.delete", { id: r.id });
                        await loadData();
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "addresses" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Puncte de livrare clienți</h3>
          <form onSubmit={saveAddress} style={{ display: "grid", gridTemplateColumns: "repeat(6, minmax(110px, 1fr))", gap: 8 }}>
            <LookupSelect
              options={customerOptions}
              value={adrForm.client_cod}
              onChange={(cod) => setAdrForm({ ...adrForm, client_cod: cod })}
              placeholder="Alege client..."
            />
            <input className="input" placeholder="Denumire punct" value={adrForm.denumire} onChange={(e) => setAdrForm({ ...adrForm, denumire: e.target.value })} required />
            <input className="input" placeholder="Adresă" value={adrForm.adresa} onChange={(e) => setAdrForm({ ...adrForm, adresa: e.target.value })} required />
            <input className="input" placeholder="Localitate" value={adrForm.localitate} onChange={(e) => setAdrForm({ ...adrForm, localitate: e.target.value })} />
            <input className="input" placeholder="Județ" value={adrForm.judet} onChange={(e) => setAdrForm({ ...adrForm, judet: e.target.value })} />
            <button type="submit" className="btn btn-primary">Adaugă</button>
          </form>
          <table className="data-table">
            <thead>
              <tr><th>Client</th><th>Punct livrare</th><th>Adresă</th><th>Localitate</th><th>Județ</th><th>Acțiuni</th></tr>
            </thead>
            <tbody>
              {addresses.map((r) => (
                <tr key={r.id}>
                  <td>{r.client_cod}</td>
                  <td><strong>{r.denumire}</strong></td>
                  <td>{r.adresa}</td>
                  <td>{r.localitate}</td>
                  <td>{r.judet}</td>
                  <td>
                    <DeleteIconButton
                      onClick={async () => {
                        await rpc("masterExt.deliveryAddresses.delete", { id: r.id });
                        await loadData();
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "catalogs" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            {(Object.keys(CATALOG_LABELS) as CatalogKind[]).map((k) => (
              <button
                key={k}
                className={`btn ${catKind === k ? "btn-primary" : ""}`}
                onClick={() => {
                  setCatKind(k);
                  setCatForm({});
                }}
              >
                {CATALOG_LABELS[k]}
              </button>
            ))}
          </div>
          <form onSubmit={saveCatalog} style={{ display: "grid", gridTemplateColumns: `repeat(${CATALOG_FIELDS[catKind].length + 1}, minmax(110px, 1fr))`, gap: 8 }}>
            {CATALOG_FIELDS[catKind].map((f) => (
              <input
                key={f.key}
                className="input"
                placeholder={f.placeholder || f.label}
                title={f.label}
                value={catForm[f.key] ?? ""}
                onChange={(e) => setCatForm({ ...catForm, [f.key]: e.target.value })}
                required={f.key === "cod" || f.key === "nr_inmatr" || f.key === "nume" || f.key === "denumire"}
              />
            ))}
            <button type="submit" className="btn btn-primary">Salvează</button>
          </form>
          <table className="data-table">
            <thead>
              <tr>
                {catRows[0] ? Object.keys(catRows[0]).map((col) => <th key={col}>{col}</th>) : <th>Date</th>}
                <th>Acțiuni</th>
              </tr>
            </thead>
            <tbody>
              {catRows.map((r, idx) => {
                const delKey = String(r.id ?? r.nr_inmatr ?? r.cod ?? "");
                return (
                  <tr key={delKey || idx}>
                    {Object.values(r).map((v, i) => <td key={i}>{String(v ?? "")}</td>)}
                    <td>
                      <DeleteIconButton
                        onClick={async () => {
                          await rpc("masterExt.catalog.delete", { kind: catKind, key: delKey });
                          await loadData();
                        }}
                      />
                    </td>
                  </tr>
                );
              })}
              {catRows.length === 0 && (
                <tr><td colSpan={6} style={{ color: "var(--muted)" }}>Nu există înregistrări.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === "tools" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
          <form className="card" onSubmit={handleBulkVat} style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Schimbare cotă TVA în masă</h3>
            <label>Din cota (%): <input className="input" value={fromVat} onChange={(e) => setFromVat(e.target.value)} /></label>
            <label>În cota (%): <input className="input" value={toVat} onChange={(e) => setToVat(e.target.value)} /></label>
            <button type="submit" className="btn btn-primary">Actualizează articole</button>
          </form>

          <form className="card" onSubmit={handleCalcPrice} style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Calculator preț vânzare</h3>
            <label>Cost achiziție: <input className="input" value={calcCost} onChange={(e) => setCalcCost(e.target.value)} /></label>
            <label>Adaos (%): <input className="input" value={calcMarkup} onChange={(e) => setCalcMarkup(e.target.value)} /></label>
            <label>TVA (%): <input className="input" value={calcVat} onChange={(e) => setCalcVat(e.target.value)} /></label>
            <button type="submit" className="btn btn-primary">Calculează</button>
            {calcRes && (
              <div style={{ fontSize: 13 }}>
                Preț fără TVA: <strong>{calcRes.net_price}</strong> | TVA: <strong>{calcRes.vat_amount}</strong> | Cu TVA: <strong>{calcRes.gross_price}</strong>
              </div>
            )}
          </form>

          <form className="card" onSubmit={handleStornoLookup} style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Căutare preț intrare storno</h3>
            <label>Cod articol: <input className="input" value={stornoArt} onChange={(e) => setStornoArt(e.target.value)} required /></label>
            <label>Gestiune (opțional): <input className="input" value={stornoGest} onChange={(e) => setStornoGest(e.target.value)} /></label>
            <button type="submit" className="btn btn-primary">Caută ultimul cost</button>
            {stornoRes && (
              <div style={{ fontSize: 13 }}>
                Preț intrare: <strong>{stornoRes.pret_intrare} RON</strong> (Doc: {stornoRes.nr_doc} / {stornoRes.data})
              </div>
            )}
          </form>
        </div>
      )}
    </div>
  );
}
