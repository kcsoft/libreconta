import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface HistoryRow {
  _recno: number;
  id_factura: number;
  id_solicit: string;
  operatiune: string;
  data: string;
}

export function EFacturaSpvScreen() {
  const { activeCompany, rpc } = useSession();
  const [tab, setTab] = useState<"inbox" | "history" | "config">("inbox");

  // Import XML state
  const [xmlInput, setXmlInput] = useState("");
  const [defaultAcct, setDefaultAcct] = useState("628");
  const [uploadSaleId, setUploadSaleId] = useState("");
  const [statusIndex, setStatusIndex] = useState("");
  const [spvMessages, setSpvMessages] = useState<Array<Record<string, unknown>>>([]);

  // History
  const [history, setHistory] = useState<HistoryRow[]>([]);

  // Config (`efactura_codspv`)
  const [accessToken, setAccessToken] = useState("");
  const [refreshToken, setRefreshToken] = useState("");
  const [sandbox, setSandbox] = useState(true);
  const [certThumbprint, setCertThumbprint] = useState("");

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    const [hist, cfg] = await Promise.all([
      rpc<HistoryRow[]>("efactura.history", { limit: 200 }),
      rpc<{ access_token: string; refresh_token: string; sandbox: number; cert_thumbprint: string }>("spv.config.get"),
    ]);
    setHistory(hist);
    setAccessToken(cfg.access_token || "");
    setRefreshToken(cfg.refresh_token || "");
    setSandbox(Boolean(cfg.sandbox));
    setCertThumbprint(cfg.cert_thumbprint || "");
  }, [activeCompany, rpc]);

  useEffect(() => {
    load();
  }, [load]);

  async function handleImportXml(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{ purchase: { id_intrare: number; nr_intrare: string; total: string }; parsed: { supplierName: string } }>(
        "efactura.importXml",
        { xml: xmlInput, default_account: defaultAcct }
      );
      setMsg(
        `e-Factura ${res.purchase.nr_intrare} (${res.parsed.supplierName}) importată ca Intrare draft #${res.purchase.id_intrare} — Total ${res.purchase.total} RON.`
      );
      setXmlInput("");
      await load();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleSaveConfig(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      await rpc("spv.config.save", {
        access_token: accessToken,
        refresh_token: refreshToken,
        sandbox,
        cert_thumbprint: certThumbprint,
      });
      setMsg("Configurația ANAF SPV a fost salvată.");
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  const histCols: ColumnDef<HistoryRow>[] = [
    { key: "data", header: "Data" },
    { key: "operatiune", header: "Operațiune", render: (r) => <span className="badge badge-ok">{r.operatiune}</span> },
    { key: "id_factura", header: "ID Factură", align: "right" },
    { key: "id_solicit", header: "Index / Nr. solicitare", render: (r) => <strong>{r.id_solicit}</strong> },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8 }}>
        <button className={`btn ${tab === "inbox" ? "btn-primary" : ""}`} onClick={() => setTab("inbox")}>
          e-Factura SPV &amp; Import XML (`efactura_import`)
        </button>
        <button className={`btn ${tab === "history" ? "btn-primary" : ""}`} onClick={() => setTab("history")}>
          Istoric transmisii ({history.length})
        </button>
        <button className={`btn ${tab === "config" ? "btn-primary" : ""}`} onClick={() => setTab("config")}>
          Cod acces SPV (`efactura_codspv`)
        </button>
      </div>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      {tab === "inbox" && (
        <div style={{ display: "grid", gap: 12 }}>
          <PermissionGate perm="dra">
            <form onSubmit={handleImportXml} className="card" style={{ display: "grid", gap: 8 }}>
              <strong>Importă e-Factura UBL 2.1 XML ca factură de intrare (draft)</strong>
              <textarea
                className="input"
                rows={6}
                value={xmlInput}
                onChange={(e) => setXmlInput(e.target.value)}
                placeholder="Lipește conținutul XML UBL 2.1 primit din SPV..."
                required
              />
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <span>Cont cheltuială implicit:</span>
                  <input className="input" value={defaultAcct} onChange={(e) => setDefaultAcct(e.target.value)} style={{ width: 80 }} />
                </label>
                <button type="submit" className="btn btn-primary">
                  Importă ca Intrare
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={!xmlInput.trim()}
                  onClick={async () => {
                    setErr(null);
                    try {
                      const res = await rpc<{ html: string }>("efactura.previewHtml", { xml: xmlInput });
                      setPreviewHtml(res.html);
                    } catch (e2) {
                      setErr(e2 instanceof Error ? e2.message : String(e2));
                    }
                  }}
                >
                  Previzualizare vizuală UBL (PDF)
                </button>
              </div>
            </form>
          </PermissionGate>

          <div className="card" style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Încarcă factură ieșire (ID) în SPV</span>
              <input className="input num" value={uploadSaleId} onChange={(e) => setUploadSaleId(e.target.value)} placeholder="ID ieșire" style={{ width: 120 }} />
            </label>
            <button
              className="btn btn-primary"
              onClick={async () => {
                setErr(null);
                try {
                  const res = await rpc<{ index_incarcare: string }>("efactura.upload", { id_iesire: Number(uploadSaleId) });
                  setMsg(`Încărcat în SPV — Index: ${res.index_incarcare || "(verifică răspuns)"}`);
                  await load();
                } catch (e) {
                  setErr(e instanceof Error ? e.message : String(e));
                }
              }}
              disabled={!uploadSaleId}
            >
              Trimite în SPV
            </button>

            <label style={{ display: "grid", gap: 3 }}>
              <span>Verifică stare index</span>
              <input className="input" value={statusIndex} onChange={(e) => setStatusIndex(e.target.value)} placeholder="index_incarcare" style={{ width: 150 }} />
            </label>
            <button
              className="btn"
              onClick={async () => {
                setErr(null);
                try {
                  const res = await rpc<{ stare: string; id_descarcare: string }>("efactura.checkStatus", { index_incarcare: statusIndex });
                  setMsg(`Stare SPV #${statusIndex}: ${res.stare}${res.id_descarcare ? ` (ID descărcare: ${res.id_descarcare})` : ""}`);
                } catch (e) {
                  setErr(e instanceof Error ? e.message : String(e));
                }
              }}
              disabled={!statusIndex}
            >
              Stare mesaj
            </button>

            <button
              className="btn"
              onClick={async () => {
                setErr(null);
                try {
                  const list = await rpc<Array<Record<string, unknown>>>("efactura.listMessages", { days: 30 });
                  setSpvMessages(list);
                  setMsg(`SPV: ${list.length} mesaje găsite în ultimele 30 zile.`);
                } catch (e) {
                  setErr(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              Descarcă listă mesaje SPV
            </button>
          </div>

          {spvMessages.length > 0 && (
            <div className="card">
              <strong>Mesaje SPV ({spvMessages.length})</strong>
              <pre style={{ maxHeight: 240, overflow: "auto", fontSize: 11 }}>{JSON.stringify(spvMessages, null, 2)}</pre>
            </div>
          )}
        </div>
      )}

      {tab === "history" && (
        <DataTable rows={history} columns={histCols} rowKey={(r) => r._recno} exportFilename="istoric-efactura.csv" />
      )}

      {tab === "config" && (
        <form onSubmit={handleSaveConfig} className="card" style={{ display: "grid", gap: 10, maxWidth: 640 }}>
          <strong>Configurare acces ANAF SPV (OAuth 2.0 / Certificat)</strong>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Access Token OAuth ANAF</span>
            <input className="input" type="password" value={accessToken} onChange={(e) => setAccessToken(e.target.value)} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Refresh Token</span>
            <input className="input" type="password" value={refreshToken} onChange={(e) => setRefreshToken(e.target.value)} />
          </label>
          <label style={{ display: "grid", gap: 3 }}>
            <span>Amprentă certificat digital (opțional)</span>
            <input className="input" value={certThumbprint} onChange={(e) => setCertThumbprint(e.target.value)} />
          </label>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
            <input type="checkbox" checked={sandbox} onChange={(e) => setSandbox(e.target.checked)} />
            <span>Mediu de test ANAF (Sandbox)</span>
          </label>
          <div>
            <button type="submit" className="btn btn-primary">
              Salvează configurație SPV
            </button>
          </div>
        </form>
      )}

      {previewHtml && (
        <HtmlPrintPreviewModal
          title="Previzualizare RO e-Factura UBL 2.1"
          html={previewHtml}
          onClose={() => setPreviewHtml(null)}
        />
      )}
    </div>
  );
}
