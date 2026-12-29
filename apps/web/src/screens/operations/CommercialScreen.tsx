import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DeleteIconButton } from "../../components/ActionIcons";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { useSession } from "../../state/session";

type Tab = "contracts" | "orders" | "dvi" | "pos";

interface ContractRow {
  id: number;
  nr: string;
  tip: "CLIENT" | "FURNIZOR";
  partner_cod: string;
  partner_name: string;
  data_start: string;
  data_end: string;
  frecventa: "LUNAR" | "TRIMESTRIAL" | "ANUAL";
  zi_facturare: number;
  valoare: string;
  tva_pct: string;
  cont: string;
  descriere: string;
  last_invoiced: string;
}

interface OrderRow {
  id: number;
  tip: "OFERTA" | "COMANDA_CLIENT" | "COMANDA_FURNIZOR";
  nr: string;
  data: string;
  partner_cod: string;
  partner_name: string;
  stare: string;
  total: string;
}

interface DviRow {
  id: number;
  nr_dvi: string;
  data: string;
  taxe_vamale: string;
  comision_vamal: string;
  transport_extern: string;
  tva_vama: string;
}

export function CommercialScreen() {
  const { activeCompany, rpc } = useSession();
  const today = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<Tab>("contracts");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printHtml, setPrintHtml] = useState<{ title: string; html: string } | null>(null);
  const [customers, setCustomers] = useState<Array<{ cod: string; denumire: string; cod_fiscal?: string }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ cod: string; denumire: string; cod_fiscal?: string }>>([]);
  const [items, setItems] = useState<Array<{ cod: string; denumire: string; pret_vanz?: string; tva?: string }>>([]);

  // Contracts
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [cForm, setCForm] = useState({
    nr: "CTR-01",
    tip: "CLIENT" as "CLIENT" | "FURNIZOR",
    partner_cod: "",
    partner_name: "",
    data_start: today,
    data_end: "",
    frecventa: "LUNAR" as "LUNAR" | "TRIMESTRIAL" | "ANUAL",
    zi_facturare: 1,
    valoare: "1000.00",
    tva_pct: "21",
    cont: "704",
    descriere: "Abonament lunar servicii",
  });
  const [recYear, setRecYear] = useState(new Date().getFullYear());
  const [recMonth, setRecMonth] = useState(new Date().getMonth() + 1);

  // Orders
  const [orders, setOrders] = useState<OrderRow[]>([]);
  const [oForm, setOForm] = useState({
    tip: "COMANDA_CLIENT" as "OFERTA" | "COMANDA_CLIENT" | "COMANDA_FURNIZOR",
    nr: "CMD-01",
    data: today,
    partner_cod: "",
    partner_name: "",
    item_cod: "ART1",
    item_name: "Produs standard",
    qty: "1",
    price: "100.00",
    vat: "21",
  });

  // DVI
  const [dvis, setDvis] = useState<DviRow[]>([]);
  const [dviForm, setDviForm] = useState({
    nr_dvi: "DVI-001",
    data: today,
    taxe_vamale: "250.00",
    comision_vamal: "50.00",
    transport_extern: "400.00",
    tva_vama: "380.00",
    facturi_asociate_text: "",
  });
  const [dviPozitii, setDviPozitii] = useState<Array<{ cod_nc: string; valoare: string; taxa_pct: string }>>([
    { cod_nc: "84713000", valoare: "5000.00", taxa_pct: "5" },
  ]);

  // POS Z-report & Labels
  const [zForm, setZForm] = useState({ data: today, nr_z: "Z-001", total_21: "1210.00", total_11: "0", total_0: "0" });
  const [lblForm, setLblForm] = useState({ cod: "ART01", denumire: "Produs Demo", pret: "49.90", um: "BUC", barcode: "5941234567890", copies: 6 });

  const loadData = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    try {
      if (tab === "contracts") {
        setContracts(await rpc<ContractRow[]>("commercial.contracts.list"));
      } else if (tab === "orders") {
        setOrders(await rpc<OrderRow[]>("commercial.orders.list"));
      } else if (tab === "dvi") {
        setDvis(await rpc<DviRow[]>("commercial.dvi.list"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, rpc, tab]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!activeCompany) return;
    void Promise.all([
      rpc<Array<{ cod: string; denumire: string; cod_fiscal?: string }>>("customer.list"),
      rpc<Array<{ cod: string; denumire: string; cod_fiscal?: string }>>("supplier.list"),
      rpc<Array<{ cod: string; denumire: string; pret_vanz?: string; tva?: string }>>("item.list"),
    ]).then(([c, s, it]) => {
      setCustomers(c);
      setSuppliers(s);
      setItems(it);
    });
  }, [activeCompany, rpc]);

  const contractPartnerOptions = useMemo<LookupOption[]>(() => {
    const list = cForm.tip === "CLIENT" ? customers : suppliers;
    return list.map((p) => ({ value: p.cod, label: `${p.cod} — ${p.denumire}`, sublabel: p.cod_fiscal || undefined }));
  }, [cForm.tip, customers, suppliers]);

  const orderPartnerOptions = useMemo<LookupOption[]>(() => {
    const list = oForm.tip === "COMANDA_FURNIZOR" ? suppliers : customers;
    return list.map((p) => ({ value: p.cod, label: `${p.cod} — ${p.denumire}`, sublabel: p.cod_fiscal || undefined }));
  }, [oForm.tip, customers, suppliers]);

  const itemOptions = useMemo<LookupOption[]>(
    () => items.map((i) => ({ value: i.cod, label: `${i.cod} — ${i.denumire}`, sublabel: i.pret_vanz ? `${i.pret_vanz} RON` : undefined })),
    [items]
  );

  async function saveContract(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await rpc("commercial.contracts.create", cForm);
      setStatus("Contract creat.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function runRecurring() {
    setError(null);
    try {
      const res = await rpc<{ generated: number }>(
        "commercial.contracts.generateRecurring",
        { year: recYear, month: recMonth }
      );
      setStatus(`Generate ${res.generated} facturi recurente pentru ${recMonth}/${recYear}.`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveOrder(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await rpc("commercial.orders.create", {
        tip: oForm.tip,
        nr: oForm.nr,
        data: oForm.data,
        partner_cod: oForm.partner_cod,
        partner_name: oForm.partner_name,
        lines: [
          {
            cod: oForm.item_cod,
            denumire: oForm.item_name,
            um: "BUC",
            cantitate: oForm.qty,
            pret_unita: oForm.price,
            tva_art: oForm.vat,
            cont: oForm.tip === "COMANDA_FURNIZOR" ? "371" : "707",
          },
        ],
      });
      setStatus("Ofertă / Comandă salvată.");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveDvi(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const facturi = dviForm.facturi_asociate_text
        .split(/[,;\n]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await rpc<{ id_nota: number }>("commercial.dvi.create", {
        nr_dvi: dviForm.nr_dvi,
        data: dviForm.data,
        taxe_vamale: dviForm.taxe_vamale,
        comision_vamal: dviForm.comision_vamal,
        transport_extern: dviForm.transport_extern,
        tva_vama: dviForm.tva_vama,
        pozitii: dviPozitii.filter((p) => p.cod_nc.trim()),
        facturi_asociate: facturi,
      });
      setStatus(`DVI înregistrat și contat (Notă #${res.id_nota}: 371=446, 4426=446).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function submitZReport(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await rpc<{ id_nota: number; total_gross: string }>(
        "commercial.importCashRegisterZ",
        zForm
      );
      setStatus(`Raport Z ${zForm.nr_z} importat: ${res.total_gross} RON (Notă #${res.id_nota}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function previewLabels(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await rpc<{ html: string }>(
        "report.labelsHtml",
        { items: [lblForm] }
      );
      setPrintHtml({ title: "Etichete Preț / Cod de Bare", html: res.html });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className={`btn ${tab === "contracts" ? "btn-primary" : ""}`} onClick={() => setTab("contracts")}>
          Contracte & Facturare recurentă
        </button>
        <button className={`btn ${tab === "orders" ? "btn-primary" : ""}`} onClick={() => setTab("orders")}>
          Oferte & Comenzi
        </button>
        <button className={`btn ${tab === "dvi" ? "btn-primary" : ""}`} onClick={() => setTab("dvi")}>
          Importuri DVI (Vamă)
        </button>
        <button className={`btn ${tab === "pos" ? "btn-primary" : ""}`} onClick={() => setTab("pos")}>
          Casă de marcat (Raport Z) & Etichete
        </button>
      </div>

      {status && <div className="card" style={{ borderLeft: "4px solid var(--ok)" }}>{status}</div>}
      {error && <div className="card" style={{ borderLeft: "4px solid var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {tab === "contracts" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Contracte recurente</h3>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input className="input" type="number" style={{ width: 80 }} value={recYear} onChange={(e) => setRecYear(Number(e.target.value))} />
              <input className="input" type="number" min={1} max={12} style={{ width: 65 }} value={recMonth} onChange={(e) => setRecMonth(Number(e.target.value))} />
              <button className="btn btn-primary" onClick={runRecurring}>Generează facturi recurente</button>
            </div>
          </div>
          <form onSubmit={saveContract} style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(120px, 1fr))", gap: 8 }}>
            <input className="input" placeholder="Nr. contract" value={cForm.nr} onChange={(e) => setCForm({ ...cForm, nr: e.target.value })} required />
            <LookupSelect
              options={contractPartnerOptions}
              value={cForm.partner_cod}
              onChange={(cod) => {
                const list = cForm.tip === "CLIENT" ? customers : suppliers;
                const found = list.find((p) => p.cod === cod);
                setCForm({ ...cForm, partner_cod: cod, partner_name: found?.denumire ?? cForm.partner_name });
              }}
              placeholder="Alege partener..."
            />
            <input className="input" placeholder="Nume partener" value={cForm.partner_name} onChange={(e) => setCForm({ ...cForm, partner_name: e.target.value })} required />
            <select className="input" value={cForm.frecventa} onChange={(e) => setCForm({ ...cForm, frecventa: e.target.value as ContractRow["frecventa"] })}>
              <option value="LUNAR">LUNAR</option>
              <option value="TRIMESTRIAL">TRIMESTRIAL</option>
              <option value="ANUAL">ANUAL</option>
            </select>
            <input className="input" placeholder="Valoare netă" value={cForm.valoare} onChange={(e) => setCForm({ ...cForm, valoare: e.target.value })} required />
            <input className="input" placeholder="TVA %" value={cForm.tva_pct} onChange={(e) => setCForm({ ...cForm, tva_pct: e.target.value })} />
            <input className="input" placeholder="Cont venit" value={cForm.cont} onChange={(e) => setCForm({ ...cForm, cont: e.target.value })} />
            <input className="input" placeholder="Descriere" style={{ gridColumn: "span 2" }} value={cForm.descriere} onChange={(e) => setCForm({ ...cForm, descriere: e.target.value })} />
            <button type="submit" className="btn btn-primary">Adaugă contract</button>
          </form>
          <table className="data-table">
            <thead>
              <tr><th>Nr</th><th>Partener</th><th>Frecvență</th><th>Valoare</th><th>Ultima facturare</th><th>Acțiuni</th></tr>
            </thead>
            <tbody>
              {contracts.map((c) => (
                <tr key={c.id}>
                  <td><strong>{c.nr}</strong></td>
                  <td>{c.partner_cod} — {c.partner_name}</td>
                  <td>{c.frecventa}</td>
                  <td>{c.valoare} (+{c.tva_pct}%)</td>
                  <td>{c.last_invoiced || "—"}</td>
                  <td>
                    <DeleteIconButton
                      onClick={async () => {
                        await rpc("commercial.contracts.delete", { id: c.id });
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

      {tab === "orders" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Oferte & Comenzi (Client / Furnizor)</h3>
          <form onSubmit={saveOrder} style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(120px, 1fr))", gap: 8 }}>
            <select className="input" value={oForm.tip} onChange={(e) => setOForm({ ...oForm, tip: e.target.value as OrderRow["tip"] })}>
              <option value="OFERTA">OFERTĂ</option>
              <option value="COMANDA_CLIENT">COMANDĂ CLIENT</option>
              <option value="COMANDA_FURNIZOR">COMANDĂ FURNIZOR</option>
            </select>
            <input className="input" placeholder="Nr." value={oForm.nr} onChange={(e) => setOForm({ ...oForm, nr: e.target.value })} required />
            <input className="input" type="date" value={oForm.data} onChange={(e) => setOForm({ ...oForm, data: e.target.value })} required />
            <LookupSelect
              options={orderPartnerOptions}
              value={oForm.partner_cod}
              onChange={(cod) => {
                const list = oForm.tip === "COMANDA_FURNIZOR" ? suppliers : customers;
                const found = list.find((p) => p.cod === cod);
                setOForm({ ...oForm, partner_cod: cod, partner_name: found?.denumire ?? oForm.partner_name });
              }}
              placeholder={oForm.tip === "COMANDA_FURNIZOR" ? "Alege furnizor..." : "Alege client..."}
            />
            <input className="input" placeholder="Nume partener" value={oForm.partner_name} onChange={(e) => setOForm({ ...oForm, partner_name: e.target.value })} required />
            <LookupSelect
              options={itemOptions}
              value={oForm.item_cod}
              onChange={(cod) => {
                const found = items.find((i) => i.cod === cod);
                setOForm({
                  ...oForm,
                  item_cod: cod,
                  item_name: found?.denumire ?? oForm.item_name,
                  price: found?.pret_vanz && Number(found.pret_vanz) > 0 ? found.pret_vanz : oForm.price,
                  vat: found?.tva ?? oForm.vat,
                });
              }}
              placeholder="Alege articol..."
            />
            <input className="input" placeholder="Denumire articol" value={oForm.item_name} onChange={(e) => setOForm({ ...oForm, item_name: e.target.value })} />
            <input className="input" placeholder="Cantitate" value={oForm.qty} onChange={(e) => setOForm({ ...oForm, qty: e.target.value })} />
            <input className="input" placeholder="Preț unitar" value={oForm.price} onChange={(e) => setOForm({ ...oForm, price: e.target.value })} />
            <button type="submit" className="btn btn-primary">Salvează</button>
          </form>
          <table className="data-table">
            <thead>
              <tr><th>Tip</th><th>Nr</th><th>Data</th><th>Partener</th><th>Total</th><th>Stare</th><th>Acțiuni</th></tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id}>
                  <td>{o.tip}</td>
                  <td><strong>{o.nr}</strong></td>
                  <td>{o.data}</td>
                  <td>{o.partner_cod} — {o.partner_name}</td>
                  <td>{o.total}</td>
                  <td><span className="badge">{o.stare}</span></td>
                  <td style={{ display: "flex", gap: 6 }}>
                    {o.stare === "DESCHISA" && (
                      <button
                        className="btn btn-primary"
                        onClick={async () => {
                          const res = await rpc<{ invoice_id: number; kind: string }>(
                            "commercial.orders.convertToInvoice",
                            { order_id: o.id, nr_invoice: `F-${o.nr}`, data: today }
                          );
                          setStatus(`Convertit în factură (${res.kind} #${res.invoice_id}).`);
                          await loadData();
                        }}
                      >
                        Facturează
                      </button>
                    )}
                    <DeleteIconButton
                      onClick={async () => {
                        await rpc("commercial.orders.delete", { id: o.id });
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

      {tab === "dvi" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Declarații Vamale de Import (DVI) — Poziții tarifare &amp; Alocare costuri</h3>
          <form onSubmit={saveDvi} style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: 8 }}>
              <input className="input" placeholder="Nr. DVI" value={dviForm.nr_dvi} onChange={(e) => setDviForm({ ...dviForm, nr_dvi: e.target.value })} required />
              <input className="input" type="date" value={dviForm.data} onChange={(e) => setDviForm({ ...dviForm, data: e.target.value })} required />
              <input className="input num" placeholder="Taxe vamale" value={dviForm.taxe_vamale} onChange={(e) => setDviForm({ ...dviForm, taxe_vamale: e.target.value })} />
              <input className="input num" placeholder="Comision vamal" value={dviForm.comision_vamal} onChange={(e) => setDviForm({ ...dviForm, comision_vamal: e.target.value })} />
              <input className="input num" placeholder="Transport extern" value={dviForm.transport_extern} onChange={(e) => setDviForm({ ...dviForm, transport_extern: e.target.value })} />
              <input className="input num" placeholder="TVA în vamă" value={dviForm.tva_vama} onChange={(e) => setDviForm({ ...dviForm, tva_vama: e.target.value })} />
              <input
                className="input"
                style={{ gridColumn: "span 2" }}
                placeholder="Facturi asociate (ex: EXT-101, TRANSP-22)"
                value={dviForm.facturi_asociate_text}
                onChange={(e) => setDviForm({ ...dviForm, facturi_asociate_text: e.target.value })}
              />
            </div>
            <div style={{ display: "grid", gap: 6, border: "1px solid var(--border)", borderRadius: 6, padding: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong style={{ fontSize: 13 }}>Poziții tarifare NC &amp; calcul taxe vamale</strong>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "2px 8px" }}
                    onClick={() => setDviPozitii((prev) => [...prev, { cod_nc: "", valoare: "0.00", taxa_pct: "0" }])}
                  >
                    + Poziție NC
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "2px 8px" }}
                    onClick={() => {
                      const calcDuty = dviPozitii.reduce(
                        (s, p) => s + ((Number(p.valoare) || 0) * (Number(p.taxa_pct) || 0)) / 100,
                        0
                      );
                      setDviForm((prev) => ({ ...prev, taxe_vamale: calcDuty.toFixed(2) }));
                    }}
                  >
                    Calculează taxe din poziții
                  </button>
                </div>
              </div>
              {dviPozitii.map((p, idx) => (
                <div key={idx} style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input
                    className="input"
                    placeholder="Cod NC (8 cifre)"
                    value={p.cod_nc}
                    onChange={(e) => setDviPozitii((prev) => prev.map((x, i) => (i === idx ? { ...x, cod_nc: e.target.value } : x)))}
                    style={{ width: 130 }}
                  />
                  <input
                    className="input num"
                    placeholder="Valoare în vamă"
                    value={p.valoare}
                    onChange={(e) => setDviPozitii((prev) => prev.map((x, i) => (i === idx ? { ...x, valoare: e.target.value } : x)))}
                    style={{ width: 140 }}
                  />
                  <input
                    className="input num"
                    placeholder="Taxă %"
                    value={p.taxa_pct}
                    onChange={(e) => setDviPozitii((prev) => prev.map((x, i) => (i === idx ? { ...x, taxa_pct: e.target.value } : x)))}
                    style={{ width: 90 }}
                  />
                  <span style={{ fontSize: 12, color: "var(--muted)" }}>
                    Taxă: {(((Number(p.valoare) || 0) * (Number(p.taxa_pct) || 0)) / 100).toFixed(2)} RON
                  </span>
                  {dviPozitii.length > 1 && (
                    <button type="button" className="btn" onClick={() => setDviPozitii((prev) => prev.filter((_, i) => i !== idx))}>
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div>
              <button type="submit" className="btn btn-primary">Înregistrează &amp; Contează DVI</button>
            </div>
          </form>
          <table className="data-table">
            <thead>
              <tr><th>Nr. DVI</th><th>Data</th><th>Taxe vamale</th><th>Comision</th><th>Transport ext.</th><th>TVA vamă</th></tr>
            </thead>
            <tbody>
              {dvis.map((d) => (
                <tr key={d.id}>
                  <td><strong>{d.nr_dvi}</strong></td>
                  <td>{d.data}</td>
                  <td>{d.taxe_vamale}</td>
                  <td>{d.comision_vamal}</td>
                  <td>{d.transport_extern}</td>
                  <td>{d.tva_vama}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "pos" && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 16 }}>
          <form className="card" onSubmit={submitZReport} style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Import Raport Z (Casă de marcat)</h3>
            <label>Data: <input className="input" type="date" value={zForm.data} onChange={(e) => setZForm({ ...zForm, data: e.target.value })} required /></label>
            <label>Nr. Raport Z: <input className="input" value={zForm.nr_z} onChange={(e) => setZForm({ ...zForm, nr_z: e.target.value })} required /></label>
            <label>Total brut TVA 21% (Standard): <input className="input" value={zForm.total_21} onChange={(e) => setZForm({ ...zForm, total_21: e.target.value })} /></label>
            <label>Total brut TVA 11% (Redusă): <input className="input" value={zForm.total_11} onChange={(e) => setZForm({ ...zForm, total_11: e.target.value })} /></label>
            <label>Total scutit 0%: <input className="input" value={zForm.total_0} onChange={(e) => setZForm({ ...zForm, total_0: e.target.value })} /></label>
            <button type="submit" className="btn btn-primary">Importă & Contează (5311=707+4427)</button>
          </form>

          <form className="card" onSubmit={previewLabels} style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Tipărire Etichete Preț / Cod de Bare</h3>
            <label>Cod articol: <input className="input" value={lblForm.cod} onChange={(e) => setLblForm({ ...lblForm, cod: e.target.value })} required /></label>
            <label>Denumire: <input className="input" value={lblForm.denumire} onChange={(e) => setLblForm({ ...lblForm, denumire: e.target.value })} required /></label>
            <label>Preț (RON): <input className="input" value={lblForm.pret} onChange={(e) => setLblForm({ ...lblForm, pret: e.target.value })} required /></label>
            <label>Cod de bare (EAN): <input className="input" value={lblForm.barcode} onChange={(e) => setLblForm({ ...lblForm, barcode: e.target.value })} /></label>
            <label>Număr copii: <input className="input" type="number" min={1} max={50} value={lblForm.copies} onChange={(e) => setLblForm({ ...lblForm, copies: Number(e.target.value) })} /></label>
            <button type="submit" className="btn btn-primary">Previzualizare Etichete A4</button>
          </form>
        </div>
      )}

      {printHtml && (
        <HtmlPrintPreviewModal title={printHtml.title} html={printHtml.html} onClose={() => setPrintHtml(null)} />
      )}
    </div>
  );
}
