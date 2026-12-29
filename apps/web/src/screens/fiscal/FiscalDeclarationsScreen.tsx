import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { XmlPreviewModal } from "../../components/HtmlPrintPreview";
import { useSession } from "../../state/session";

interface SaftTaxCode {
  code: string;
  tax_type: string;
  description: string;
  rate_percent: string;
  direction: string;
}

export function FiscalDeclarationsScreen({ defaultFocus }: { defaultFocus?: "saft" | "anaf" }) {
  const { activeCompany, year, month, rpc } = useSession();
  const [tab, setTab] = useState<"anaf" | "saft">(defaultFocus === "saft" ? "saft" : "anaf");
  const [rectificativa, setRectificativa] = useState(false);
  const [saftVariant, setSaftVariant] = useState<"L" | "T" | "A" | "C">("L");
  const [taxCodes, setTaxCodes] = useState<SaftTaxCode[]>([]);
  const [newTc, setNewTc] = useState<SaftTaxCode>({
    code: "",
    tax_type: "300",
    description: "",
    rate_percent: "21",
    direction: "BOTH",
  });
  const [includeAssets, setIncludeAssets] = useState(true);
  const [includeStock, setIncludeStock] = useState(true);
  const [thirdPartyOwner, setThirdPartyOwner] = useState("");

  const [xmlModal, setXmlModal] = useState<{ title: string; filename: string; xml: string } | null>(null);
  const [saftIssues, setSaftIssues] = useState<Array<{ severity: string; code: string; message: string }> | null>(null);
  const [ossRows, setOssRows] = useState<Array<{ country: string; invoice_count: number; baza: string; tva: string; total: string }>>([]);
  const [tvaiInfo, setTvaiInfo] = useState<{ sales: number; purchases: number } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fromDate = `${year}-${mm}-01`;
  const toDate = `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;

  const loadSaftConfig = useCallback(async () => {
    if (!activeCompany) return;
    try {
      const [codes, settings] = await Promise.all([
        rpc<SaftTaxCode[]>("saft.taxCodes.list"),
        rpc<{ variant: "L" | "T" | "A" | "C"; include_assets: number; include_stock: number; third_party_owner: string }>("saft.settings.get"),
      ]);
      setTaxCodes(codes);
      setSaftVariant(settings.variant);
      setIncludeAssets(Boolean(settings.include_assets));
      setIncludeStock(Boolean(settings.include_stock));
      setThirdPartyOwner(settings.third_party_owner || "");
    } catch {
      // ignore
    }
  }, [activeCompany, rpc]);

  useEffect(() => {
    if (tab === "saft") loadSaftConfig();
  }, [tab, loadSaftConfig]);

  async function runXml(title: string, filename: string, fn: () => Promise<string>) {
    setError(null);
    setMsg(null);
    try {
      const xml = await fn();
      setXmlModal({ title, filename, xml });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleAddTaxCode(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      await rpc("saft.taxCodes.upsert", newTc);
      setNewTc({ code: "", tax_type: "300", description: "", rate_percent: "19", direction: "BOTH" });
      await loadSaftConfig();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleSaveSaftSettings() {
    await rpc("saft.settings.save", {
      variant: saftVariant,
      include_assets: includeAssets ? 1 : 0,
      include_stock: includeStock ? 1 : 0,
      third_party_owner: thirdPartyOwner,
    });
    setMsg("Setările avansate SAF-T au fost salvate.");
  }

  const tcCols: ColumnDef<SaftTaxCode>[] = [
    { key: "code", header: "Cod SAF-T", render: (r) => <strong>{r.code}</strong> },
    { key: "tax_type", header: "Tip taxă" },
    { key: "description", header: "Descriere" },
    { key: "rate_percent", header: "Cotă %", align: "right" },
    { key: "direction", header: "Sens" },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <DeleteIconButton
          onClick={async () => {
            await rpc("saft.taxCodes.delete", { code: r.code });
            await loadSaftConfig();
          }}
        />
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8 }}>
        <button className={`btn ${tab === "anaf" ? "btn-primary" : ""}`} onClick={() => setTab("anaf")}>
          Declarații ANAF (D300 / D394 / D390 / OSS / Intrastat / D112 / D205)
        </button>
        <button className={`btn ${tab === "saft" ? "btn-primary" : ""}`} onClick={() => setTab("saft")}>
          SAF-T D406 &amp; Configurare
        </button>
      </div>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {tab === "anaf" ? (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="card" style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <h3 style={{ margin: 0 }}>Declarații fiscale ANAF — {mm}/{year}</h3>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <input type="checkbox" checked={rectificativa} onChange={(e) => setRectificativa(e.target.checked)} />
                <span>Declarație rectificativă</span>
              </label>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button
                className="btn btn-primary"
                onClick={() =>
                  runXml(`Declarația D300 (${mm}/${year})`, `D300-${year}-${mm}.xml`, async () => (await rpc<{ xml: string }>("fiscal.d300", { year, month })).xml)
                }
              >
                D300 (Decont TVA)
              </button>
              <button
                className="btn btn-primary"
                onClick={() =>
                  runXml(`Declarația D394 (${mm}/${year})`, `D394-${year}-${mm}.xml`, async () => (await rpc<{ xml: string }>("fiscal.d394", { year, month, rectificativa })).xml)
                }
              >
                D394 (Livrări/Achiziții)
              </button>
              <button
                className="btn btn-primary"
                onClick={() =>
                  runXml(`Declarația D390 VIES (${mm}/${year})`, `D390-${year}-${mm}.xml`, async () => (await rpc<{ xml: string }>("fiscal.d390", { year, month, rectificativa })).xml)
                }
              >
                D390 VIES (Intra-UE)
              </button>
              <button
                className="btn"
                onClick={() =>
                  runXml(`Intrastat Sosiri (${mm}/${year})`, `Intrastat-A-${year}-${mm}.xml`, async () => (await rpc<{ xml: string }>("fiscal.intrastat", { year, month, flow: "A" })).xml)
                }
              >
                Intrastat Sosiri (A)
              </button>
              <button
                className="btn"
                onClick={() =>
                  runXml(`Intrastat Expedieri (${mm}/${year})`, `Intrastat-E-${year}-${mm}.xml`, async () => (await rpc<{ xml: string }>("fiscal.intrastat", { year, month, flow: "E" })).xml)
                }
              >
                Intrastat Expedieri (E)
              </button>
              <button
                className="btn"
                onClick={() =>
                  runXml(`Declarația D112 (${mm}/${year})`, `D112-${year}-${mm}.xml`, async () => {
                    const res = await rpc<{ xml: string; issues: string[] }>("fiscal.d112", { year, month, rectificativa });
                    if (res.issues.length) setMsg(`Avertismente D112: ${res.issues.join("; ")}`);
                    return res.xml;
                  })
                }
              >
                D112 (Salarii + Anexe)
              </button>
              <button
                className="btn"
                onClick={() =>
                  runXml(`Declarația anuală D205 (${year})`, `D205-${year}.xml`, async () => (await rpc<{ xml: string }>("fiscal.d205", { year })).xml)
                }
              >
                D205 Anual ({year})
              </button>
              <button
                className="btn"
                onClick={async () => {
                  const [oss, tvai] = await Promise.all([
                    rpc<Array<{ country: string; invoice_count: number; baza: string; tva: string; total: string }>>("fiscal.oss", { fromDate, toDate }),
                    rpc<{ sales_tvai_uncollected: unknown[]; purchases_tvai_unpaid: unknown[] }>("fiscal.tvaiUnsettled", { asOfDate: toDate }),
                  ]);
                  setOssRows(oss);
                  setTvaiInfo({ sales: tvai.sales_tvai_uncollected.length, purchases: tvai.purchases_tvai_unpaid.length });
                }}
              >
                Jurnal OSS &amp; TVAI Neexigibil
              </button>
            </div>
          </div>

          {tvaiInfo && (
            <div className="card">
              <strong>TVA la încasare neexigibilă la {toDate}:</strong> {tvaiInfo.sales} facturi vânzare neîncasate | {tvaiInfo.purchases} facturi cumpărare neplătite.
            </div>
          )}

          {ossRows.length > 0 && (
            <div className="card">
              <strong>Jurnal OSS ({fromDate} – {toDate})</strong>
              <DataTable
                rows={ossRows}
                columns={[
                  { key: "country", header: "Țară UE" },
                  { key: "invoice_count", header: "Nr. facturi", align: "right" },
                  { key: "baza", header: "Bază", align: "right" },
                  { key: "tva", header: "TVA", align: "right" },
                  { key: "total", header: "Total", align: "right" },
                ]}
                rowKey={(r) => r.country}
                exportFilename={`jurnal-oss-${year}-${mm}.csv`}
              />
            </div>
          )}
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="card" style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <h3 style={{ margin: 0 }}>Declarația 406 (SAF-T) — {mm}/{year}</h3>
              <button
                className="btn btn-primary"
                onClick={() =>
                  runXml(`SAF-T D406 (${saftVariant}) ${mm}/${year}`, `SAFT-D406-${saftVariant}-${year}-${mm}.xml`, async () => {
                    const res = await rpc<{ issues: Array<{ severity: string; code: string; message: string }>; xml: string }>("fiscal.saft", {
                      fromDate,
                      toDate,
                      variant: saftVariant,
                    });
                    setSaftIssues(res.issues);
                    return res.xml;
                  })
                }
              >
                Generează SAF-T D406 XML
              </button>
            </div>
            <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <span>Tip declarație:</span>
                <select className="input" value={saftVariant} onChange={(e) => setSaftVariant(e.target.value as any)}>
                  <option value="L">L — Lunară</option>
                  <option value="T">T — Trimestrială</option>
                  <option value="A">A — Anuală (Active)</option>
                  <option value="C">C — La cerere (Stocuri)</option>
                </select>
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <input type="checkbox" checked={includeAssets} onChange={(e) => setIncludeAssets(e.target.checked)} />
                <span>Include Active (MasterFiles)</span>
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5 }}>
                <input type="checkbox" checked={includeStock} onChange={(e) => setIncludeStock(e.target.checked)} />
                <span>Include Stocuri / Produse</span>
              </label>
              <input
                className="input"
                value={thirdPartyOwner}
                onChange={(e) => setThirdPartyOwner(e.target.value)}
                placeholder="Proprietar terț (opțional)"
                style={{ width: 170 }}
              />
              <button type="button" className="btn" onClick={handleSaveSaftSettings}>
                Salvează setări SAF-T
              </button>
            </div>
          </div>

          {saftIssues && (
            <div className="card">
              <strong>Verificări consistență SAF-T: </strong>
              {saftIssues.length === 0 ? (
                <span className="badge badge-ok">0 erori (Balanță echilibrată &amp; CUI valid)</span>
              ) : (
                <ul style={{ margin: "8px 0 0", paddingLeft: 18 }}>
                  {saftIssues.map((i, idx) => (
                    <li key={idx} style={{ color: "var(--danger)" }}>
                      [{i.code}] {i.message}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <form onSubmit={handleAddTaxCode} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Cod taxă SAF-T</span>
              <input className="input" value={newTc.code} onChange={(e) => setNewTc({ ...newTc, code: e.target.value })} required style={{ width: 100 }} />
            </label>
            <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 200 }}>
              <span>Descriere</span>
              <input className="input" value={newTc.description} onChange={(e) => setNewTc({ ...newTc, description: e.target.value })} required />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Cotă %</span>
              <input className="input num" value={newTc.rate_percent} onChange={(e) => setNewTc({ ...newTc, rate_percent: e.target.value })} style={{ width: 70 }} />
            </label>
            <button type="submit" className="btn btn-primary">
              + Salvează cod SAF-T
            </button>
          </form>

          <DataTable rows={taxCodes} columns={tcCols} rowKey={(r) => r.code} exportFilename="coduri-saft.csv" />
        </div>
      )}

      {xmlModal && (
        <XmlPreviewModal
          title={xmlModal.title}
          filename={xmlModal.filename}
          xml={xmlModal.xml}
          onClose={() => setXmlModal(null)}
        />
      )}
    </div>
  );
}
