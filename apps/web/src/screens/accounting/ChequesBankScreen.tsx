import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { XmlPreviewModal } from "../../components/HtmlPrintPreview";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { useSession } from "../../state/session";

type Tab = "cheques" | "bankImport" | "sepa" | "monetar";

interface ChequeRow {
  id: number;
  tip: "EMIS" | "PRIMIT";
  instrument: "CEC" | "BO";
  serie_nr: string;
  data_emitere: string;
  data_scadenta: string;
  partner_cod: string;
  partner_name: string;
  banca: string;
  suma: string;
  stare: "IN_PORTOFOLIU" | "DECONTAT" | "ANULAT";
}

interface MonetarRow {
  id: number;
  data: string;
  gestiune: string;
  total: string;
  denominations_json: string;
}

const RON_DENOMS = ["500", "200", "100", "50", "20", "10", "5", "1", "0.50", "0.10", "0.05", "0.01"];

export function ChequesBankScreen() {
  const { activeCompany, rpc } = useSession();
  const today = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<Tab>("cheques");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Cheques
  const [cheques, setCheques] = useState<ChequeRow[]>([]);
  const [customers, setCustomers] = useState<Array<{ cod: string; denumire: string; cod_fiscal?: string }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ cod: string; denumire: string; cod_fiscal?: string }>>([]);
  const [chForm, setChForm] = useState({
    tip: "PRIMIT" as "EMIS" | "PRIMIT",
    instrument: "BO" as "CEC" | "BO",
    serie_nr: "BO-1001",
    data_emitere: today,
    data_scadenta: today,
    partner_cod: "",
    partner_name: "",
    banca: "BT",
    suma: "1500.00",
  });

  // Bank statement import & auto-match
  const [bankAcct, setBankAcct] = useState("5121");
  const [bankDate, setBankDate] = useState(today);
  const [bankText, setBankText] = useState(
    `data;nr;tip;suma;cont;explicatie\n${today};OP-101;I;2500.00;4111;Incasare client\n${today};OP-102;P;800.00;401;Plata furnizor`
  );
  const [matchedLines, setMatchedLines] = useState<
    Array<{
      data: string;
      nr: string;
      dir: "in" | "out";
      suma: string;
      explicatie: string;
      suggested_account: string;
      matched_partner: string;
      matched_invoice: string;
      confidence: "HIGH" | "MEDIUM" | "LOW";
    }>
  >([]);

  // SEPA pain.001 XML export
  const [sepaDate, setSepaDate] = useState(today);
  const [sepaPayee, setSepaPayee] = useState("");
  const [sepaIban, setSepaIban] = useState("");
  const [sepaAmount, setSepaAmount] = useState("1000.00");
  const [sepaRef, setSepaRef] = useState("Plata factura");
  const [sepaQueue, setSepaQueue] = useState<Array<{ creditor_name: string; creditor_iban: string; amount: string; reference: string }>>([]);
  const [sepaXml, setSepaXml] = useState<string | null>(null);

  // Monetar
  const [monetare, setMonetare] = useState<MonetarRow[]>([]);
  const [monDate, setMonDate] = useState(today);
  const [monGest, setMonGest] = useState("CASA");
  const [denoms, setDenoms] = useState<Record<string, number>>({});

  const loadData = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    try {
      if (tab === "cheques") {
        setCheques(await rpc<ChequeRow[]>("commercial.cheques.list"));
      } else if (tab === "monetar") {
        setMonetare(await rpc<MonetarRow[]>("commercial.monetar.list"));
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
    ]).then(([c, s]) => {
      setCustomers(c);
      setSuppliers(s);
    });
  }, [activeCompany, rpc]);

  const partnerOptions = useMemo<LookupOption[]>(() => {
    const list = chForm.tip === "PRIMIT" ? customers : suppliers;
    return list.map((p) => ({ value: p.cod, label: `${p.cod} — ${p.denumire}`, sublabel: p.cod_fiscal || undefined }));
  }, [chForm.tip, customers, suppliers]);

  async function saveCheque(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await rpc("commercial.cheques.create", chForm);
      setStatus("Efect comercial înregistrat în portofoliu (403 / 413 / 5112).");
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function importStatement(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await rpc<{ imported: number; total_in: string; total_out: string }>(
        "commercial.importBankStatement",
        { text: bankText, bank_account: bankAcct, default_date: bankDate }
      );
      setStatus(`Importate ${res.imported} linii extras (Încasări: ${res.total_in} RON, Plăți: ${res.total_out} RON).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function saveMonetar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await rpc<MonetarRow>(
        "commercial.monetar.save",
        { data: monDate, gestiune: monGest, denominations: denoms }
      );
      setStatus(`Monetar salvat: total ${res.total} RON.`);
      setDenoms({});
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const liveMonetarTotal = RON_DENOMS.reduce((acc, d) => acc + Number(d) * (denoms[d] || 0), 0);

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className={`btn ${tab === "cheques" ? "btn-primary" : ""}`} onClick={() => setTab("cheques")}>
          Cecuri & Bilete la Ordin (403 / 413 / 5112)
        </button>
        <button className={`btn ${tab === "bankImport" ? "btn-primary" : ""}`} onClick={() => setTab("bankImport")}>
          Import Extrase Bancare (MT940 / CSV)
        </button>
        <button className={`btn ${tab === "sepa" ? "btn-primary" : ""}`} onClick={() => setTab("sepa")}>
          Export SEPA pain.001 XML
        </button>
        <button className={`btn ${tab === "monetar" ? "btn-primary" : ""}`} onClick={() => setTab("monetar")}>
          Monetar Casierie
        </button>
      </div>

      {status && <div className="card" style={{ borderLeft: "4px solid var(--ok)" }}>{status}</div>}
      {error && <div className="card" style={{ borderLeft: "4px solid var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {tab === "cheques" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Portofoliu Cecuri & Bilete la Ordin</h3>
          <form onSubmit={saveCheque} style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(110px, 1fr))", gap: 8 }}>
            <select className="input" value={chForm.tip} onChange={(e) => setChForm({ ...chForm, tip: e.target.value as "EMIS" | "PRIMIT" })}>
              <option value="PRIMIT">PRIMIT (Client)</option>
              <option value="EMIS">EMIS (Furnizor)</option>
            </select>
            <select className="input" value={chForm.instrument} onChange={(e) => setChForm({ ...chForm, instrument: e.target.value as "CEC" | "BO" })}>
              <option value="BO">Bilet la Ordin (BO)</option>
              <option value="CEC">CEC</option>
            </select>
            <input className="input" placeholder="Serie/Nr" value={chForm.serie_nr} onChange={(e) => setChForm({ ...chForm, serie_nr: e.target.value })} required />
            <input className="input" type="date" value={chForm.data_emitere} onChange={(e) => setChForm({ ...chForm, data_emitere: e.target.value })} required />
            <input className="input" type="date" value={chForm.data_scadenta} onChange={(e) => setChForm({ ...chForm, data_scadenta: e.target.value })} required />
            <LookupSelect
              options={partnerOptions}
              value={chForm.partner_cod}
              onChange={(cod) => {
                const list = chForm.tip === "PRIMIT" ? customers : suppliers;
                const found = list.find((p) => p.cod === cod);
                setChForm({ ...chForm, partner_cod: cod, partner_name: found?.denumire ?? chForm.partner_name });
              }}
              placeholder={chForm.tip === "PRIMIT" ? "Alege client..." : "Alege furnizor..."}
            />
            <input className="input" placeholder="Nume partener" value={chForm.partner_name} onChange={(e) => setChForm({ ...chForm, partner_name: e.target.value })} required />
            <input className="input" placeholder="Bancă" value={chForm.banca} onChange={(e) => setChForm({ ...chForm, banca: e.target.value })} />
            <input className="input" placeholder="Sumă RON" value={chForm.suma} onChange={(e) => setChForm({ ...chForm, suma: e.target.value })} required />
            <button type="submit" className="btn btn-primary">Înregistrează</button>
          </form>
          <table className="data-table">
            <thead>
              <tr><th>Tip</th><th>Instrument</th><th>Serie/Nr</th><th>Scadență</th><th>Partener</th><th>Sumă</th><th>Stare</th><th>Acțiuni</th></tr>
            </thead>
            <tbody>
              {cheques.map((c) => (
                <tr key={c.id}>
                  <td>{c.tip}</td>
                  <td>{c.instrument}</td>
                  <td><strong>{c.serie_nr}</strong></td>
                  <td>{c.data_scadenta}</td>
                  <td>{c.partner_name}</td>
                  <td>{c.suma}</td>
                  <td><span className="badge">{c.stare}</span></td>
                  <td>
                    {c.stare === "IN_PORTOFOLIU" && (
                      <button
                        className="btn btn-primary"
                        onClick={async () => {
                          await rpc("commercial.cheques.settle", { id: c.id, data: today, bank_account: "5121" });
                          setStatus(`Efectul ${c.serie_nr} a fost decontat prin 5121.`);
                          await loadData();
                        }}
                      >
                        Decontează (5121)
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "bankImport" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <form onSubmit={importStatement} style={{ display: "grid", gap: 10 }}>
            <h3 style={{ margin: 0 }}>Import Extras Bancar (SWIFT MT940 sau CSV) + Auto-potrivire</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="input" style={{ width: 120 }} value={bankAcct} onChange={(e) => setBankAcct(e.target.value)} placeholder="Cont bancă (5121)" />
              <input className="input" type="date" style={{ width: 160 }} value={bankDate} onChange={(e) => setBankDate(e.target.value)} />
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  setError(null);
                  const res = await rpc<{ lines: typeof matchedLines }>("commercial.autoMatchBankStatement", {
                    text: bankText,
                    default_date: bankDate,
                  });
                  setMatchedLines(res.lines);
                  setStatus(`Analizate ${res.lines.length} linii extras (potrivire IBAN / CUI / nr. factură).`);
                }}
              >
                Auto-potrivire (IBAN / CUI / Facturi)
              </button>
            </div>
            <textarea className="input" rows={8} value={bankText} onChange={(e) => setBankText(e.target.value)} style={{ fontFamily: "monospace" }} />
            <div style={{ display: "flex", gap: 8 }}>
              <button type="submit" className="btn btn-primary">Importă &amp; Generează Note Contabile</button>
              {matchedLines.length > 0 && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    const csv = [
                      "data;nr;tip;suma;cont;explicatie",
                      ...matchedLines.map(
                        (m) => `${m.data};${m.nr};${m.dir === "in" ? "I" : "P"};${m.suma};${m.suggested_account};${m.explicatie}`
                      ),
                    ].join("\n");
                    setBankText(csv);
                    setStatus("Conturile sugerate au fost aplicate în CSV.");
                  }}
                >
                  Aplică conturi sugerate în CSV
                </button>
              )}
            </div>
          </form>
          {matchedLines.length > 0 && (
            <table className="data-table">
              <thead>
                <tr><th>Data</th><th>Nr</th><th>Sens</th><th style={{ textAlign: "right" }}>Sumă</th><th>Cont sugerat</th><th>Partener / Factură</th><th>Încredere</th></tr>
              </thead>
              <tbody>
                {matchedLines.map((m, i) => (
                  <tr key={i}>
                    <td>{m.data}</td>
                    <td>{m.nr}</td>
                    <td>{m.dir === "in" ? "Încasare" : "Plată"}</td>
                    <td className="num">{m.suma}</td>
                    <td><strong>{m.suggested_account}</strong></td>
                    <td>{m.matched_partner || "—"}{m.matched_invoice ? ` (Fact. ${m.matched_invoice})` : ""}</td>
                    <td><span className={`badge ${m.confidence === "HIGH" ? "badge-ok" : "badge-warn"}`}>{m.confidence}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === "sepa" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Export Ordine de Plată SEPA ISO 20022 (pain.001.001.03)</h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Data execuție</span>
              <input className="input" type="date" value={sepaDate} onChange={(e) => setSepaDate(e.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 3, minWidth: 200 }}>
              <span>Beneficiar (Furnizor)</span>
              <input className="input" value={sepaPayee} onChange={(e) => setSepaPayee(e.target.value)} placeholder="Nume beneficiar" />
            </label>
            <label style={{ display: "grid", gap: 3, minWidth: 220 }}>
              <span>IBAN beneficiar</span>
              <input className="input" value={sepaIban} onChange={(e) => setSepaIban(e.target.value)} placeholder="RO49AAAA..." />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Sumă RON</span>
              <input className="input num" value={sepaAmount} onChange={(e) => setSepaAmount(e.target.value)} style={{ width: 100 }} />
            </label>
            <label style={{ display: "grid", gap: 3, flex: 1 }}>
              <span>Referință plată</span>
              <input className="input" value={sepaRef} onChange={(e) => setSepaRef(e.target.value)} />
            </label>
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (!sepaPayee.trim() || !sepaIban.trim()) return;
                setSepaQueue((prev) => [
                  ...prev,
                  { creditor_name: sepaPayee.trim(), creditor_iban: sepaIban.trim(), amount: sepaAmount, reference: sepaRef },
                ]);
                setSepaPayee("");
                setSepaIban("");
              }}
            >
              + Adaugă ordin
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={sepaQueue.length === 0}
              onClick={async () => {
                const res = await rpc<{ xml: string; count: number; total: string }>("commercial.exportSepaPain001", {
                  execution_date: sepaDate,
                  payments: sepaQueue,
                });
                setSepaXml(res.xml);
                setStatus(`Generat fișier SEPA pain.001 cu ${res.count} plăți (${res.total} RON).`);
              }}
            >
              Generează SEPA pain.001 XML
            </button>
          </div>
          <table className="data-table">
            <thead>
              <tr><th>Beneficiar</th><th>IBAN</th><th style={{ textAlign: "right" }}>Sumă RON</th><th>Referință</th></tr>
            </thead>
            <tbody>
              {sepaQueue.map((p, i) => (
                <tr key={i}>
                  <td><strong>{p.creditor_name}</strong></td>
                  <td>{p.creditor_iban}</td>
                  <td className="num">{p.amount}</td>
                  <td>{p.reference}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {sepaXml && (
        <XmlPreviewModal
          title="SEPA ISO 20022 — pain.001.001.03"
          filename={`sepa-pain001-${sepaDate}.xml`}
          xml={sepaXml}
          onClose={() => setSepaXml(null)}
        />
      )}

      {tab === "monetar" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Monetar Casierie (Total curent: {liveMonetarTotal.toFixed(2)} RON)</h3>
          <form onSubmit={saveMonetar} style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", gap: 8 }}>
              <input className="input" type="date" value={monDate} onChange={(e) => setMonDate(e.target.value)} />
              <input className="input" value={monGest} onChange={(e) => setMonGest(e.target.value)} placeholder="Casierie / Gestiune" />
              <button type="submit" className="btn btn-primary">Salvează monetar</button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(130px, 1fr))", gap: 8 }}>
              {RON_DENOMS.map((d) => (
                <label key={d} style={{ display: "grid", gap: 2, fontSize: 13 }}>
                  <span>{d} RON ×</span>
                  <input
                    className="input"
                    type="number"
                    min={0}
                    value={denoms[d] ?? ""}
                    onChange={(e) => setDenoms({ ...denoms, [d]: Number(e.target.value) || 0 })}
                  />
                </label>
              ))}
            </div>
          </form>
          <table className="data-table">
            <thead>
              <tr><th>Data</th><th>Casierie</th><th>Total RON</th></tr>
            </thead>
            <tbody>
              {monetare.map((m) => (
                <tr key={m.id}>
                  <td>{m.data}</td>
                  <td>{m.gestiune}</td>
                  <td><strong>{m.total}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
