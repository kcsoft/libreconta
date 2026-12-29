import { useRef, useState } from "react";
import { useSession } from "../state/session";

/** A4 printable HTML preview modal (for `@libreconta/reporting` outputs). */
export function HtmlPrintPreviewModal({
  title,
  html,
  onClose,
}: {
  title: string;
  html: string;
  onClose: () => void;
}) {
  const { rpc } = useSession();
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [mailBusy, setMailBusy] = useState(false);
  const [mailNote, setMailNote] = useState<string | null>(null);

  function handlePrint() {
    iframeRef.current?.contentWindow?.print();
  }

  async function handleSendEmail() {
    const to = window.prompt("Adresă email destinatar:");
    if (!to || !to.trim()) return;
    setMailBusy(true);
    setMailNote(null);
    try {
      const res = await rpc<{ status: string; error_msg: string }>("mail.send", {
        to_email: to.trim(),
        subject: title,
        body: title,
        html_body: html,
      });
      setMailNote(`Email (${res.status}): ${res.error_msg || to.trim()}`);
    } catch (e) {
      setMailNote(`Eroare email: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setMailBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" style={{ width: "90vw", height: "86vh", display: "grid", gridTemplateRows: "auto 1fr" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, paddingBottom: 10, borderBottom: "1px solid var(--border)", flexWrap: "wrap" }}>
          <div>
            <strong>{title}</strong>
            {mailNote && <div style={{ fontSize: 12, color: "var(--muted)" }}>{mailNote}</div>}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn" onClick={handleSendEmail} disabled={mailBusy}>
              {mailBusy ? "Se trimite..." : "Trimite pe email"}
            </button>
            <button className="btn btn-primary" onClick={handlePrint}>
              Tipărire / Salvare PDF
            </button>
            <button className="btn" onClick={onClose}>
              Închide
            </button>
          </div>
        </div>
        <iframe
          ref={iframeRef}
          title={title}
          srcDoc={html}
          style={{ width: "100%", height: "100%", border: "1px solid var(--border)", background: "#fff", marginTop: 10 }}
        />
      </div>
    </div>
  );
}

/** XML preview & download modal (for D300, D394, D112, Revisal, e-Factura UBL 2.1, SAF-T D406). */
export function XmlPreviewModal({
  title,
  filename,
  xml,
  onClose,
}: {
  title: string;
  filename: string;
  xml: string;
  onClose: () => void;
}) {
  function handleDownload() {
    const blob = new Blob([xml], { type: "application/xml;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" style={{ width: "80vw", maxWidth: 960, maxHeight: "82vh", display: "grid", gridTemplateRows: "auto 1fr" }} onClick={(e) => e.stopPropagation()}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: 10, borderBottom: "1px solid var(--border)" }}>
          <strong>{title}</strong>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-primary" onClick={handleDownload}>
              Descarcă {filename}
            </button>
            <button className="btn" onClick={onClose}>
              Închide
            </button>
          </div>
        </div>
        <pre
          style={{
            margin: "10px 0 0",
            padding: 12,
            background: "#0f172a",
            color: "#e2e8f0",
            borderRadius: 6,
            overflow: "auto",
            fontSize: 12,
            lineHeight: 1.45,
          }}
        >
          {xml}
        </pre>
      </div>
    </div>
  );
}
