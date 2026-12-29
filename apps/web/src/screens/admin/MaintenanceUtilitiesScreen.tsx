import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton } from "../../components/ActionIcons";
import { useSession } from "../../state/session";

type Tab = "maintenance" | "importExport" | "alarms" | "mail";

interface AlarmRow {
  id: number;
  titlu: string;
  categorie: "FISCAL" | "SCADENTA" | "CONTRACTE" | "GENERAL";
  data_scadenta: string;
  stare: "ACTIVA" | "REZOLVATA";
  observatii: string;
}

interface SmtpConfig {
  host: string;
  port: number;
  secure: number;
  username: string;
  password: string;
  from_email: string;
  from_name: string;
}

interface MailLogRow {
  id: number;
  sent_at: string;
  to_email: string;
  subject: string;
  status: string;
  error_msg: string;
}

interface MigrationJobRow {
  id: number;
  created_at: string;
  source_path: string;
  mode: string;
  status: string;
  details: string;
}

export function MaintenanceUtilitiesScreen() {
  const { activeCompany, rpc } = useSession();
  const today = new Date().toISOString().slice(0, 10);
  const [tab, setTab] = useState<Tab>("maintenance");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Maintenance
  const [delYear, setDelYear] = useState(new Date().getFullYear() - 2);

  // Import/Export & Migration
  const [obDate, setObDate] = useState(`${new Date().getFullYear()}-01-01`);
  const [obCont, setObCont] = useState("5121");
  const [obDebit, setObDebit] = useState("10000.00");
  const [obCredit, setObCredit] = useState("0");
  const [csvText, setCsvText] = useState(`data;cont_d;cont_c;suma;explicatie;nr\n${today};628;401;250.00;Import CSV;IMP-1`);
  const [importTarget, setImportTarget] = useState<"journal" | "customers" | "suppliers" | "items">("journal");
  const [exportTarget, setExportTarget] = useState<"accounts" | "customers" | "suppliers" | "items" | "journal" | "purchases" | "sales">("journal");
  const [exportedCsv, setExportedCsv] = useState<string | null>(null);
  const [migPath, setMigPath] = useState("/path/to/SAGA_C/0001");
  const [migJobs, setMigJobs] = useState<MigrationJobRow[]>([]);

  // Alarms
  const [alarms, setAlarms] = useState<AlarmRow[]>([]);
  const [alForm, setAlForm] = useState({ titlu: "Depunere D300 / D112", categorie: "FISCAL" as AlarmRow["categorie"], data_scadenta: today, observatii: "" });

  // Mail
  const [smtp, setSmtp] = useState<SmtpConfig>({ host: "", port: 587, secure: 0, username: "", password: "", from_email: "", from_name: "LibreConta" });
  const [mailForm, setMailForm] = useState({ to_email: "", subject: "Factură fiscală", body: "Bună ziua,\nAtașăm factura emisă." });
  const [mailLog, setMailLog] = useState<MailLogRow[]>([]);

  const loadData = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    try {
      if (tab === "importExport") {
        setMigJobs(await rpc<MigrationJobRow[]>("migration.list"));
      } else if (tab === "alarms") {
        setAlarms(await rpc<AlarmRow[]>("alarms.list"));
      } else if (tab === "mail") {
        const [cfg, log] = await Promise.all([
          rpc<SmtpConfig>("mail.config.get"),
          rpc<MailLogRow[]>("mail.log.list"),
        ]);
        setSmtp(cfg);
        setMailLog(log);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, rpc, tab]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function runMaint(action: "integrity_check" | "reindex_vacuum" | "recalculate_balances" | "delete_closed_year") {
    setError(null);
    try {
      const res = await rpc<{ summary: string }>("maintenance.run", { action, year: action === "delete_closed_year" ? delYear : undefined });
      setStatus(res.summary);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function submitOpeningBalance(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const res = await rpc<{ id_nota: number; lines_posted: number }>("maintenance.importOpeningBalances", {
        data: obDate,
        rows: [{ cont: obCont, debit: obDebit, credit: obCredit }],
      });
      setStatus(`Preluare sold inițial contată (Notă #${res.id_nota}, ${res.lines_posted} linii prin 891).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className={`btn ${tab === "maintenance" ? "btn-primary" : ""}`} onClick={() => setTab("maintenance")}>
          Mentenanță BD (Rebuild / Integrity / Vacuum)
        </button>
        <button className={`btn ${tab === "importExport" ? "btn-primary" : ""}`} onClick={() => setTab("importExport")}>
          Preluare Solduri, Import/Export & Migrare SAGA
        </button>
        <button className={`btn ${tab === "alarms" ? "btn-primary" : ""}`} onClick={() => setTab("alarms")}>
          Alarme & Memento
        </button>
        <button className={`btn ${tab === "mail" ? "btn-primary" : ""}`} onClick={() => setTab("mail")}>
          Email SMTP
        </button>
      </div>

      {status && <div className="card" style={{ borderLeft: "4px solid var(--ok)" }}>{status}</div>}
      {error && <div className="card" style={{ borderLeft: "4px solid var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {tab === "maintenance" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <h3 style={{ margin: 0 }}>Mentenanță & Reparare Bază de Date SQLite</h3>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-primary" onClick={() => runMaint("integrity_check")}>Verificare Integritate (PRAGMA)</button>
            <button className="btn" onClick={() => runMaint("reindex_vacuum")}>REINDEX & VACUUM</button>
            <button className="btn" onClick={() => runMaint("recalculate_balances")}>Verificare & Recalcul Solduri</button>
          </div>
          <div style={{ display: "flex", gap: 8, alignItems: "center", borderTop: "1px solid var(--border)", paddingTop: 12 }}>
            <span>Ștergere an fiscal închis:</span>
            <input className="input" type="number" style={{ width: 90 }} value={delYear} onChange={(e) => setDelYear(Number(e.target.value))} />
            <button className="btn" style={{ color: "var(--danger)" }} onClick={() => runMaint("delete_closed_year")}>
              Șterge datele anului {delYear}
            </button>
          </div>
        </div>
      )}

      {tab === "importExport" && (
        <div style={{ display: "grid", gap: 16 }}>
          <form className="card" onSubmit={submitOpeningBalance} style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Preluare Solduri Inițiale (Cont 891)</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(5, minmax(110px, 1fr))", gap: 8 }}>
              <input className="input" type="date" value={obDate} onChange={(e) => setObDate(e.target.value)} />
              <input className="input" placeholder="Cont" value={obCont} onChange={(e) => setObCont(e.target.value)} required />
              <input className="input" placeholder="Sold Debitor" value={obDebit} onChange={(e) => setObDebit(e.target.value)} />
              <input className="input" placeholder="Sold Creditor" value={obCredit} onChange={(e) => setObCredit(e.target.value)} />
              <button type="submit" className="btn btn-primary">Preia sold</button>
            </div>
          </form>

          <div className="card" style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Import Fișiere (CSV / XML e-Factura) &amp; Export CSV Tabele</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <select className="input" style={{ width: 170 }} value={importTarget} onChange={(e) => setImportTarget(e.target.value as typeof importTarget)}>
                <option value="journal">Import CSV → Jurnal</option>
                <option value="customers">Import CSV → Clienți</option>
                <option value="suppliers">Import CSV → Furnizori</option>
                <option value="items">Import CSV → Articole</option>
              </select>
              <input
                type="file"
                accept=".csv,.txt,.xml"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const text = await file.text();
                  if (file.name.toLowerCase().endsWith(".xml")) {
                    setError(null);
                    try {
                      const res = await rpc<{ purchase: { nr_intrare: string; total: string } }>("efactura.importXml", {
                        xml: text,
                        default_account: "628",
                      });
                      setStatus(`XML ${file.name} importat ca factură intrare ${res.purchase.nr_intrare} (${res.purchase.total} RON).`);
                    } catch (err) {
                      setError(err instanceof Error ? err.message : String(err));
                    }
                  } else {
                    setCsvText(text);
                    setStatus(`Fișier '${file.name}' încărcat (${text.split(/\r?\n/).length} linii). Apasă "Importă CSV".`);
                  }
                }}
              />
            </div>
            <textarea className="input" rows={4} style={{ fontFamily: "monospace" }} value={csvText} onChange={(e) => setCsvText(e.target.value)} />
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  const res = await rpc<{ imported: number }>("maintenance.importCsv", { target: importTarget, csvText, defaultDate: today });
                  setStatus(`Importate ${res.imported} înregistrări (${importTarget}) din CSV.`);
                }}
              >
                Importă CSV ({importTarget})
              </button>
              <select className="input" style={{ width: 180 }} value={exportTarget} onChange={(e) => setExportTarget(e.target.value as typeof exportTarget)}>
                <option value="journal">Registru Jurnal</option>
                <option value="accounts">Plan Conturi</option>
                <option value="customers">Clienți</option>
                <option value="suppliers">Furnizori</option>
                <option value="items">Articole</option>
                <option value="purchases">Intrări</option>
                <option value="sales">Ieșiri</option>
              </select>
              <button
                className="btn"
                onClick={async () => {
                  const res = await rpc<{ filename: string; csv: string; rowCount: number }>("maintenance.exportCsv", { target: exportTarget });
                  setExportedCsv(`${res.filename} (${res.rowCount} rânduri)\n${res.csv.slice(0, 2000)}`);
                }}
              >
                Exportă CSV
              </button>
            </div>
            {exportedCsv && <pre style={{ background: "var(--bg)", padding: 10, borderRadius: 6, fontSize: 12, overflow: "auto" }}>{exportedCsv}</pre>}
          </div>

          <div className="card" style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Wizard Migrare SAGA Legacy (DBF → SQLite)</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <input className="input" style={{ flex: 1, minWidth: 220 }} value={migPath} onChange={(e) => setMigPath(e.target.value)} placeholder="Cale director SAGA DBF (ex: /cale/catre/0001)" />
              <button
                className="btn"
                onClick={async () => {
                  const job = await rpc<MigrationJobRow>("migration.runWizard", { source_path: migPath, dry_run: true });
                  setStatus(`Job migrare #${job.id} (${job.status}): ${job.details}`);
                  await loadData();
                }}
              >
                Validează director (Dry-Run)
              </button>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  if (!window.confirm(`Executați importul DBF din '${migPath}' în firma activă?`)) return;
                  const job = await rpc<MigrationJobRow>("migration.runWizard", { source_path: migPath, dry_run: false });
                  setStatus(`Job migrare #${job.id} (${job.status}): ${job.details}`);
                  await loadData();
                }}
              >
                Execută Migrare DBF
              </button>
            </div>
            <table className="data-table">
              <thead><tr><th>#</th><th>Data</th><th>Sursă</th><th>Stare</th><th>Detalii</th></tr></thead>
              <tbody>
                {migJobs.map((j) => (
                  <tr key={j.id}><td>{j.id}</td><td>{j.created_at}</td><td>{j.source_path}</td><td><span className="badge">{j.status}</span></td><td>{j.details}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "alarms" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Alarme &amp; Memento (Termene Fiscale &amp; Scadențe)</h3>
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                const res = await rpc<{ created: number; alarms: AlarmRow[] }>("alarms.generateAuto", { asOfDate: today });
                setAlarms(res.alarms);
                setStatus(`Generate ${res.created} alarme automate (scadențe facturi, ANAF 25, stoc expirare, concedii).`);
              }}
            >
              Generează alarme automate
            </button>
          </div>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await rpc("alarms.create", alForm);
              setStatus("Alarmă adăugată.");
              await loadData();
            }}
            style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 2fr auto", gap: 8 }}
          >
            <input className="input" placeholder="Titlu alarmă" value={alForm.titlu} onChange={(e) => setAlForm({ ...alForm, titlu: e.target.value })} required />
            <select className="input" value={alForm.categorie} onChange={(e) => setAlForm({ ...alForm, categorie: e.target.value as AlarmRow["categorie"] })}>
              <option value="FISCAL">FISCAL</option>
              <option value="SCADENTA">SCADENȚĂ</option>
              <option value="CONTRACTE">CONTRACTE</option>
              <option value="GENERAL">GENERAL</option>
            </select>
            <input className="input" type="date" value={alForm.data_scadenta} onChange={(e) => setAlForm({ ...alForm, data_scadenta: e.target.value })} required />
            <input className="input" placeholder="Observații" value={alForm.observatii} onChange={(e) => setAlForm({ ...alForm, observatii: e.target.value })} />
            <button type="submit" className="btn btn-primary">Adaugă</button>
          </form>
          <table className="data-table">
            <thead><tr><th>Scadență</th><th>Categorie</th><th>Titlu</th><th>Stare</th><th>Acțiuni</th></tr></thead>
            <tbody>
              {alarms.map((a) => (
                <tr key={a.id}>
                  <td>{a.data_scadenta}</td>
                  <td>{a.categorie}</td>
                  <td><strong>{a.titlu}</strong></td>
                  <td><span className="badge">{a.stare}</span></td>
                  <td style={{ display: "flex", gap: 6 }}>
                    {a.stare === "ACTIVA" && (
                      <button className="btn" onClick={async () => { await rpc("alarms.resolve", { id: a.id }); await loadData(); }}>
                        Rezolvă
                      </button>
                    )}
                    <DeleteIconButton onClick={async () => { await rpc("alarms.delete", { id: a.id }); await loadData(); }} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "mail" && (
        <div style={{ display: "grid", gap: 16 }}>
          <div className="card" style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Configurare Server Email (SMTP)</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: 8 }}>
              <input className="input" placeholder="Host SMTP (ex: smtp.gmail.com)" value={smtp.host} onChange={(e) => setSmtp({ ...smtp, host: e.target.value })} />
              <input className="input" type="number" placeholder="Port" value={smtp.port} onChange={(e) => setSmtp({ ...smtp, port: Number(e.target.value) })} />
              <input className="input" placeholder="Utilizator" value={smtp.username} onChange={(e) => setSmtp({ ...smtp, username: e.target.value })} />
              <input className="input" type="password" placeholder="Parolă" value={smtp.password} onChange={(e) => setSmtp({ ...smtp, password: e.target.value })} />
              <input className="input" placeholder="Email expeditor" value={smtp.from_email} onChange={(e) => setSmtp({ ...smtp, from_email: e.target.value })} />
              <input className="input" placeholder="Nume expeditor" value={smtp.from_name} onChange={(e) => setSmtp({ ...smtp, from_name: e.target.value })} />
              <button className="btn btn-primary" onClick={async () => { await rpc("mail.config.save", smtp); setStatus("Configurare SMTP salvată."); }}>
                Salvează SMTP
              </button>
            </div>
          </div>

          <div className="card" style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Trimitere Email (Facturi / Rapoarte)</h3>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <input className="input" placeholder="Destinatar (email)" value={mailForm.to_email} onChange={(e) => setMailForm({ ...mailForm, to_email: e.target.value })} />
              <input className="input" placeholder="Subiect" value={mailForm.subject} onChange={(e) => setMailForm({ ...mailForm, subject: e.target.value })} />
            </div>
            <textarea className="input" rows={3} value={mailForm.body} onChange={(e) => setMailForm({ ...mailForm, body: e.target.value })} />
            <button
              className="btn btn-primary"
              style={{ justifySelf: "start" }}
              onClick={async () => {
                const res = await rpc<MailLogRow>("mail.send", mailForm);
                setStatus(`Email #${res.id} (${res.status}): ${res.error_msg}`);
                await loadData();
              }}
            >
              Trimite Email
            </button>
            <table className="data-table">
              <thead><tr><th>Data</th><th>Destinatar</th><th>Subiect</th><th>Stare</th><th>Mesaj</th></tr></thead>
              <tbody>
                {mailLog.map((m) => (
                  <tr key={m.id}><td>{m.sent_at}</td><td>{m.to_email}</td><td>{m.subject}</td><td><span className="badge">{m.status}</span></td><td>{m.error_msg}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
