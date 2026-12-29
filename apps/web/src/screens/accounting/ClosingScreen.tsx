import { useCallback, useEffect, useState } from "react";
import { HtmlPrintPreviewModal, XmlPreviewModal } from "../../components/HtmlPrintPreview";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

const TAX_FORMS = ["D100", "D101", "D094", "D392", "D700", "D177", "D710"] as const;

export function ClosingScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [status, setStatus] = useState<{ closed: boolean; vatClosed: boolean; cvClosed: boolean }>({
    closed: false,
    vatClosed: false,
    cvClosed: false,
  });
  const [checklist, setChecklist] = useState<{
    unvalidated_purchases: number;
    unvalidated_sales: number;
    active_assets: number;
    assets_depreciated: boolean;
    active_deferred: number;
    deferred_allocated: boolean;
    payroll_calculated: boolean;
    vat_closed: boolean;
    income_expense_closed: boolean;
    period_locked: boolean;
  } | null>(null);
  const [regime, setRegime] = useState<"MICRO" | "PROFIT">("MICRO");
  const [ratePercent, setRatePercent] = useState("1");
  const [nonDeductible, setNonDeductible] = useState("0");
  const [sponsorship, setSponsorship] = useState("0");
  const [protocol, setProtocol] = useState("0");

  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [printModal, setPrintModal] = useState<{ title: string; html: string } | null>(null);
  const [xmlModal, setXmlModal] = useState<{ title: string; filename: string; xml: string } | null>(null);

  const mm = String(month).padStart(2, "0");
  const ld = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fromDate = `${year}-${mm}-01`;
  const toDate = `${year}-${mm}-${String(ld).padStart(2, "0")}`;

  const load = useCallback(async () => {
    if (!activeCompany) return;
    const [s, chk] = await Promise.all([
      rpc<{ closed: boolean; vatClosed: boolean; cvClosed: boolean }>("period.status", { year, month }),
      rpc<NonNullable<typeof checklist>>("closing.checklist", { year, month }).catch(() => null),
    ]);
    setStatus(s);
    setChecklist(chk);
  }, [activeCompany, year, month, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function runAction(label: string, fn: () => Promise<string>) {
    setError(null);
    setMsg(null);
    try {
      const text = await fn();
      setMsg(`${label}: ${text}`);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div style={{ display: "grid", gap: 12, maxWidth: 920 }}>
      <div className="card" style={{ display: "grid", gap: 12 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          <h3 style={{ margin: 0 }}>
            Închidere lună &amp; an — {mm}/{year}
          </h3>
          <div style={{ display: "flex", gap: 8 }}>
            <span className={`badge ${status.vatClosed ? "badge-ok" : "badge-warn"}`}>
              TVA: {status.vatClosed ? "Închis" : "Deschis"}
            </span>
            <span className={`badge ${status.cvClosed ? "badge-ok" : "badge-warn"}`}>
              Venituri &amp; Cheltuieli (121): {status.cvClosed ? "Închis" : "Deschis"}
            </span>
          </div>
        </div>

        {checklist && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(210px, 1fr))", gap: 6, background: "#f8fafc", padding: 10, borderRadius: 6, border: "1px solid var(--border)" }}>
            {[
              { ok: checklist.unvalidated_purchases === 0, label: `Intrări nevalidate: ${checklist.unvalidated_purchases}` },
              { ok: checklist.unvalidated_sales === 0, label: `Ieșiri nevalidate: ${checklist.unvalidated_sales}` },
              { ok: checklist.assets_depreciated, label: `Amortizare MF (${checklist.active_assets} active)` },
              { ok: checklist.deferred_allocated, label: `Scadențe 471/472 (${checklist.active_deferred} active)` },
              { ok: checklist.payroll_calculated, label: "Stat salarii calculat" },
              { ok: checklist.vat_closed, label: "Regularizare TVA (4426/4427)" },
              { ok: checklist.income_expense_closed, label: "Închidere 6/7 → 121" },
              { ok: checklist.period_locked, label: checklist.period_locked ? "Lună închisă / blocată" : "Lună deschisă" },
            ].map((item) => (
              <div key={item.label} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12 }}>
                <span className={`badge ${item.ok ? "badge-ok" : "badge-warn"}`}>{item.ok ? "OK" : "!"}</span>
                <span>{item.label}</span>
              </div>
            ))}
          </div>
        )}

        <PermissionGate perm="drval">
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button
              className="btn"
              onClick={() =>
                runAction("Amortizare imobilizări", async () => {
                  const r = await rpc<{ assets_processed: number; total_depreciation: string }>("fixedAsset.depreciate", { year, month });
                  return `${r.assets_processed} mijloace fixe, total ${r.total_depreciation} RON`;
                })
              }
            >
              1. Amortizare imobilizări
            </button>
            <button
              className="btn"
              onClick={() =>
                runAction("Scadențe 471/472", async () => {
                  const r = await rpc<{ items_allocated: number; total_expenses_471: string; total_income_472: string }>("deferred.allocate", { year, month });
                  return `${r.items_allocated} scadențe (471: ${r.total_expenses_471}, 472: ${r.total_income_472})`;
                })
              }
            >
              2. Chelt./Venituri în avans
            </button>
            <button
              className="btn"
              onClick={() =>
                runAction("Reevaluare valută", async () => {
                  const r = await rpc<{ revalued_documents: number; total_gain_765: string; total_loss_665: string }>("closing.revalueFx", { year, month });
                  return `${r.revalued_documents} doc. (765: ${r.total_gain_765}, 665: ${r.total_loss_665})`;
                })
              }
            >
              3. Reevaluare valută (665/765)
            </button>
            <button
              className="btn"
              onClick={() =>
                runAction("Descărcare mărfuri (371/378)", async () => {
                  const r = await rpc<{ k_coefficient: string; cogs_607: string; markup_discharged_378: string }>("closing.dischargeRetail", { year, month });
                  return `K=${r.k_coefficient}, 607=${r.cogs_607}, 378=${r.markup_discharged_378} RON`;
                })
              }
            >
              4. Descărcare mărfuri (K/378)
            </button>
            <button
              className="btn btn-primary"
              onClick={() =>
                runAction("Regularizare TVA", async () => {
                  const r = await rpc<{ vat_payable_4423: string; vat_recoverable_4424: string }>("closing.closeVat", { year, month });
                  return `4423 de plată: ${r.vat_payable_4423} RON | 4424 de recuperat: ${r.vat_recoverable_4424} RON`;
                })
              }
            >
              5. Închidere TVA (4426/4427)
            </button>
            <button
              className="btn btn-primary"
              onClick={() =>
                runAction("Închidere 6/7 → 121", async () => {
                  const r = await rpc<{ total_revenue_class7: string; total_expense_class6: string; net_profit_121: string }>("closing.closeIncomeExpense", { year, month });
                  return `Venituri ${r.total_revenue_class7}, Cheltuieli ${r.total_expense_class6}, Net 121: ${r.net_profit_121} RON`;
                })
              }
            >
              6. Închidere Venituri/Cheltuieli (121)
            </button>
          </div>
        </PermissionGate>

        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", borderTop: "1px solid var(--border)", paddingTop: 10 }}>
          {status.closed && (
            <PermissionGate perm="drdeval">
              <button
                className="btn"
                onClick={() =>
                  runAction("Redeschidere lună", async () => {
                    await rpc("closing.reopenMonth", { year, month });
                    return `Luna ${mm}/${year} a fost redeschisă.`;
                  })
                }
              >
                Redeschide luna {mm}/{year}
              </button>
            </PermissionGate>
          )}
          <PermissionGate perm="drval">
            <button
              className="btn"
              onClick={() =>
                runAction("Regenerare articole contabile (NC)", async () => {
                  const r = await rpc<{ purchases_regenerated: number; sales_regenerated: number; skipped: number }>("journal.regenerate", { fromDate, toDate });
                  return `Intrări: ${r.purchases_regenerated}, Ieșiri: ${r.sales_regenerated}, Omise: ${r.skipped}`;
                })
              }
            >
              Regenerare note contabile (`nc`)
            </button>
            <button
              className="btn"
              onClick={() =>
                runAction("Închidere an (121 → 1171)", async () => {
                  const r = await rpc<{ net_result_121: string; id_nota: number }>("closing.closeYearEnd", { year });
                  return `Rezultat net ${r.net_result_121} RON transferat în 1171 (Nota #${r.id_nota})`;
                })
              }
            >
              Închidere an {year} (121 → 1171)
            </button>
          </PermissionGate>
          <PermissionGate perm="drdeval">
            <button
              className="btn"
              style={{ color: "var(--danger)" }}
              onClick={() =>
                runAction("Devalidare închidere decembrie", async () => {
                  await rpc("closing.reopenYearEnd", { year });
                  return `Închiderea anului ${year} și luna decembrie au fost devalidate.`;
                })
              }
            >
              Devalidare închidere decembrie {year}
            </button>
          </PermissionGate>
        </div>
      </div>

      {/* Impozit micro / profit */}
      <PermissionGate perm="drval">
        <div className="card" style={{ display: "grid", gap: 10 }}>
          <strong>Calcul &amp; Înregistrare Impozit Micro / Profit (698=4418 / 691=4411)</strong>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Regim</span>
              <select
                className="input"
                value={regime}
                onChange={(e) => {
                  const v = e.target.value as "MICRO" | "PROFIT";
                  setRegime(v);
                  setRatePercent(v === "MICRO" ? "1" : "16");
                }}
              >
                <option value="MICRO">Microîntreprindere</option>
                <option value="PROFIT">Impozit pe profit</option>
              </select>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Cotă %</span>
              <input className="input num" value={ratePercent} onChange={(e) => setRatePercent(e.target.value)} style={{ width: 65 }} />
            </label>
            {regime === "PROFIT" && (
              <>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Chelt. nedeductibile</span>
                  <input className="input num" value={nonDeductible} onChange={(e) => setNonDeductible(e.target.value)} style={{ width: 120 }} />
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Protocol</span>
                  <input className="input num" value={protocol} onChange={(e) => setProtocol(e.target.value)} style={{ width: 100 }} />
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Sponsorizări</span>
                  <input className="input num" value={sponsorship} onChange={(e) => setSponsorship(e.target.value)} style={{ width: 100 }} />
                </label>
              </>
            )}
            <button
              className="btn btn-primary"
              onClick={() =>
                runAction("Impozit", async () => {
                  const r = await rpc<{ taxable_base: string; tax_due: string; sponsorship_credit: string }>("closing.computeTax", {
                    year,
                    month,
                    regime,
                    ratePercent,
                    nonDeductible,
                    sponsorship,
                    protocol,
                  });
                  return `Bază: ${r.taxable_base} RON | Impozit datorat: ${r.tax_due} RON${Number(r.sponsorship_credit) > 0 ? ` (Credit spon.: ${r.sponsorship_credit})` : ""}`;
                })
              }
            >
              Calculează &amp; Contabilizează impozit
            </button>
          </div>
        </div>
      </PermissionGate>

      {/* Declarații ANAF aferente închiderii */}
      <div className="card" style={{ display: "grid", gap: 8 }}>
        <strong>Declarații fiscale (PDF / XML) — {mm}/{year}</strong>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          {TAX_FORMS.map((form) => (
            <div key={form} style={{ display: "inline-flex", gap: 4 }}>
              <button
                className="btn"
                onClick={async () => {
                  const res = await rpc<{ html: string; xml: string }>("closing.taxDeclaration", { form, year, month });
                  setPrintModal({ title: `Declarația ${form} (${mm}/${year})`, html: res.html });
                }}
              >
                {form} PDF
              </button>
              <button
                className="btn"
                style={{ padding: "4px 6px", fontSize: 11 }}
                onClick={async () => {
                  const res = await rpc<{ html: string; xml: string }>("closing.taxDeclaration", { form, year, month });
                  setXmlModal({ title: `${form} XML`, filename: `${form}-${year}-${mm}.xml`, xml: res.xml });
                }}
              >
                XML
              </button>
            </div>
          ))}
        </div>
      </div>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {printModal && (
        <HtmlPrintPreviewModal title={printModal.title} html={printModal.html} onClose={() => setPrintModal(null)} />
      )}
      {xmlModal && (
        <XmlPreviewModal title={xmlModal.title} filename={xmlModal.filename} xml={xmlModal.xml} onClose={() => setXmlModal(null)} />
      )}
    </div>
  );
}
