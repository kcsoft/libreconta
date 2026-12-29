import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DeleteIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal, XmlPreviewModal } from "../../components/HtmlPrintPreview";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

type PayrollTab = "state" | "pontaj" | "sporuri" | "plati_sim" | "config_reges";

interface EmployeeRow {
  cod: string;
  nume: string;
  prenume: string;
  cn: string;
  salar_brut: number;
  iban?: string;
}

interface PayslipRow {
  cod: string;
  nume: string;
  prenume: string;
  cnp: string;
  brut: number;
  cas: number;
  cass: number;
  ded_pers: number;
  impozit: number;
  net: number;
  rest_plata: number;
  cam: number;
}

interface TimesheetRow {
  id: number;
  emp_cod: string;
  zile_lucrate: number;
  ore_lucrate: number;
  ore_supl: number;
  ore_noapte: number;
  zile_co: number;
  zile_cm: number;
  zile_cfs: number;
  observatii: string;
  days_json?: string;
}

const RO_FIXED_HOLIDAYS = new Set([
  "01-01", "01-02", "01-06", "01-07", "01-24",
  "05-01", "06-01", "08-15", "11-30", "12-01", "12-25", "12-26",
]);

const DAY_CODES = ["8", "4", "CO", "CM", "CFS", "S", "0"] as const;

function buildDefaultMonthDays(year: number, month: number): Record<string, string> {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const mm = String(month).padStart(2, "0");
  const out: Record<string, string> = {};
  for (let d = 1; d <= daysInMonth; d++) {
    const dd = String(d).padStart(2, "0");
    const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
    const isWeekend = dow === 0 || dow === 6;
    const isHol = RO_FIXED_HOLIDAYS.has(`${mm}-${dd}`);
    out[String(d)] = isWeekend || isHol ? "S" : "8";
  }
  return out;
}

function summarizeDays(days: Record<string, string>) {
  let zile_lucrate = 0;
  let ore_lucrate = 0;
  let zile_co = 0;
  let zile_cm = 0;
  let zile_cfs = 0;
  for (const code of Object.values(days)) {
    if (code === "CO") zile_co++;
    else if (code === "CM") zile_cm++;
    else if (code === "CFS") zile_cfs++;
    else if (code !== "S" && code !== "0" && Number(code) > 0) {
      zile_lucrate++;
      ore_lucrate += Number(code);
    }
  }
  return { zile_lucrate, ore_lucrate, zile_co, zile_cm, zile_cfs };
}

interface LeaveRow {
  id: number;
  emp_cod: string;
  tip: "CO" | "CM" | "CFS";
  data_start: string;
  data_end: string;
  zile: number;
  suma_angajator: string;
  suma_fnuass: string;
  certificat_nr: string;
}

interface BonusRow {
  id: number;
  emp_cod: string;
  kind: "SPOR" | "RETINERE" | "TICHET" | "DIURNA";
  denumire: string;
  mod: "SUMA" | "PROCENT";
  valoare: string;
}

interface PaymentRow {
  id: number;
  emp_cod: string;
  tip: "AVANS" | "LICHIDARE";
  data: string;
  suma: string;
  iban: string;
  id_nota: number;
}

interface GroupRow {
  cod: string;
  denumire: string;
  cont_chelt: string;
}

interface PayrollConfig {
  min_wage: number;
  min_wage_tax_free: number;
  cas_rate: string;
  cass_rate: string;
  income_tax_rate: string;
  cam_rate: string;
  meal_voucher_value: string;
  cont_salarii: string;
  cont_cam: string;
}

interface RegesConfig {
  api_url: string;
  cui_angajator: string;
  token: string;
  auto_sync: number;
}

interface RegesMsg {
  id: number;
  created_at: string;
  tip: string;
  emp_cod: string;
  status: string;
  response_msg: string;
}

export function PayrollScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const today = new Date().toISOString().slice(0, 10);
  const mm = String(month).padStart(2, "0");

  const [tab, setTab] = useState<PayrollTab>("state");
  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [workingDays, setWorkingDays] = useState(21);
  const [payslips, setPayslips] = useState<PayslipRow[]>([]);
  const [d112Xml, setD112Xml] = useState<string | null>(null);
  const [showD112, setShowD112] = useState(false);
  const [revisalXml, setRevisalXml] = useState<string | null>(null);
  const [printModal, setPrintModal] = useState<{ title: string; html: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Timesheet & leaves
  const [timesheets, setTimesheets] = useState<TimesheetRow[]>([]);
  const [tsForm, setTsForm] = useState({ emp_cod: "", zile_lucrate: 21, ore_lucrate: 168, ore_supl: 0, ore_noapte: 0, zile_co: 0, zile_cm: 0, zile_cfs: 0, observatii: "" });
  const [tsDays, setTsDays] = useState<Record<string, string>>(() => buildDefaultMonthDays(year, month));
  const [leaves, setLeaves] = useState<LeaveRow[]>([]);
  const [lvForm, setLvForm] = useState({ emp_cod: "", tip: "CM" as "CO" | "CM" | "CFS", data_start: today, data_end: today, zile: 7, baza_zilnica: "200.00", certificat_nr: "" });

  // Bonuses / deductions / vouchers / per diem
  const [bonuses, setBonuses] = useState<BonusRow[]>([]);
  const [bnForm, setBnForm] = useState({ emp_cod: "", kind: "SPOR" as BonusRow["kind"], denumire: "Spor vechime", mod: "PROCENT" as BonusRow["mod"], valoare: "10" });

  // Payments, card export, simulator, bulk update, piece-rate
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [payForm, setPayForm] = useState({ emp_cod: "", tip: "LICHIDARE" as "AVANS" | "LICHIDARE", data: today, suma: "3000.00", iban: "" });
  const [cardCsv, setCardCsv] = useState<{ filename: string; content: string; count: number; total: string } | null>(null);
  const [simDir, setSimDir] = useState<"GROSS_TO_NET" | "NET_TO_GROSS">("NET_TO_GROSS");
  const [simAmt, setSimAmt] = useState(5000);
  const [simRes, setSimRes] = useState<PayslipRow | null>(null);
  const [bulkMode, setBulkMode] = useState<"PERCENT" | "FIXED">("PERCENT");
  const [bulkVal, setBulkVal] = useState("5");
  const [pieceUnits, setPieceUnits] = useState("100");
  const [pieceRate, setPieceRate] = useState("45");
  const [pieceRes, setPieceRes] = useState<{ base_amount: string; bonus_amount: string; total_gross: string } | null>(null);

  // Config, groups & REGES
  const [groups, setGroups] = useState<GroupRow[]>([]);
  const [grpForm, setGrpForm] = useState({ cod: "", denumire: "", cont_chelt: "641" });
  const [cfg, setCfg] = useState<PayrollConfig | null>(null);
  const [regesCfg, setRegesCfg] = useState<RegesConfig>({ api_url: "https://reges.inspectiamuncii.ro/api/v1", cui_angajator: "", token: "", auto_sync: 0 });
  const [regesMsgs, setRegesMsgs] = useState<RegesMsg[]>([]);

  const loadData = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    try {
      const emps = await rpc<EmployeeRow[]>("employee.list");
      setEmployees(emps);
      if (tab === "state") {
        const existing = await rpc<{ payslips: PayslipRow[] } | null>("payroll.get", { year, month }).catch(() => null);
        setPayslips(existing?.payslips ?? []);
      } else if (tab === "pontaj") {
        const [ts, lv] = await Promise.all([
          rpc<TimesheetRow[]>("payroll.timesheet.list", { year, month }),
          rpc<LeaveRow[]>("payroll.leaves.list"),
        ]);
        setTimesheets(ts);
        setLeaves(lv);
      } else if (tab === "sporuri") {
        setBonuses(await rpc<BonusRow[]>("payroll.bonuses.list"));
      } else if (tab === "plati_sim") {
        setPayments(await rpc<PaymentRow[]>("payroll.payments.list", { year, month }));
      } else if (tab === "config_reges") {
        const [grps, c, rc, rm] = await Promise.all([
          rpc<GroupRow[]>("payroll.groups.list"),
          rpc<PayrollConfig>("payroll.config.get"),
          rpc<RegesConfig>("reges.config.get"),
          rpc<RegesMsg[]>("reges.messages.list"),
        ]);
        setGroups(grps);
        setCfg(c);
        setRegesCfg(rc);
        setRegesMsgs(rm);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, year, month, rpc, tab]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  async function runPayroll() {
    setError(null);
    if (employees.length === 0) {
      setError("Adaugă cel puțin un salariat în Fișiere → Salariați.");
      return;
    }
    try {
      const inputs = await rpc<
        Array<{
          cod: string;
          nume: string;
          prenume: string;
          cnp: string;
          baseSalary: number;
          workingDaysInMonth: number;
          workedDays: number;
          vacationDays?: number;
          medicalLeaveEmployerDays?: number;
          medicalLeaveFnuassDays?: number;
          medicalLeaveDailyBase?: number;
          bonuses?: number;
          mealVouchers?: number;
          dependentsCount?: number;
          advancePaid?: number;
          garnishments?: number;
        }>
      >("payroll.prepareInputs", {
        year,
        month,
        workingDaysInMonth: workingDays,
      });
      const res = await rpc<{ run: { payslips: PayslipRow[] }; d112Xml: string }>("payroll.run", { year, month, inputs });
      setPayslips(res.run.payslips);
      setD112Xml(res.d112Xml);
      setStatus(`Stat salarii calculat (cu pontaj, concedii, sporuri & avansuri) și contat pentru ${mm}/${year}.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handlePrintPayroll() {
    setError(null);
    try {
      const res = await rpc<{ html: string }>("report.payrollHtml", { year, month });
      setPrintModal({ title: `Stat de salarii ${mm}/${year}`, html: res.html });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleGenerateRevisal() {
    setError(null);
    try {
      const res = await rpc<{ xml: string }>("payroll.revisal");
      setRevisalXml(res.xml);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  const columns: ColumnDef<PayslipRow>[] = [
    { key: "cod", header: "Cod" },
    { key: "nume", header: "Salariat", render: (r) => `${r.nume} ${r.prenume}` },
    { key: "cnp", header: "CNP" },
    { key: "brut", header: "Brut", align: "right" },
    { key: "cas", header: "CAS 25%", align: "right" },
    { key: "cass", header: "CASS 10%", align: "right" },
    { key: "ded_pers", header: "Ded. Pers.", align: "right" },
    { key: "impozit", header: "Impozit 10%", align: "right" },
    { key: "net", header: "Net", align: "right", render: (r) => <strong>{r.net}</strong> },
    { key: "cam", header: "CAM 2.25%", align: "right" },
    {
      key: "actions",
      header: "Documente",
      render: (r) => (
        <div style={{ display: "flex", gap: 4 }}>
          <button
            className="btn"
            style={{ padding: "2px 6px" }}
            onClick={async () => {
              const res = await rpc<{ html: string }>("report.payslipsHtml", { year, month, emp_cod: r.cod });
              setPrintModal({ title: `Fluturaș — ${r.nume} ${r.prenume}`, html: res.html });
            }}
          >
            Fluturaș
          </button>
          <button
            className="btn"
            style={{ padding: "2px 6px" }}
            onClick={async () => {
              const res = await rpc<{ html: string }>("payroll.incomeCertificateHtml", { emp_cod: r.cod });
              setPrintModal({ title: `Adeverință venit — ${r.nume} ${r.prenume}`, html: res.html });
            }}
          >
            Adeverință
          </button>
        </div>
      ),
    },
  ];

  const employeeOptions: LookupOption[] = useMemo(
    () =>
      employees.map((e) => ({
        value: e.cod,
        label: `${e.nume} ${e.prenume}`.trim(),
        sublabel: e.cn ? `CNP ${e.cn}` : undefined,
      })),
    [employees]
  );

  const empMap = useMemo(() => new Map(employees.map((e) => [e.cod, e])), [employees]);
  const empLabel = (cod: string) => {
    const e = empMap.get(cod);
    return e ? `${e.cod} — ${e.nume} ${e.prenume}` : cod;
  };

  async function saveTimesheet(e: FormEvent) {
    e.preventDefault();
    if (!tsForm.emp_cod) {
      setError("Selectează un salariat.");
      return;
    }
    setError(null);
    await rpc("payroll.timesheet.save", { year, month, ...tsForm, days_json: JSON.stringify(tsDays) });
    setStatus("Pontaj (inclusiv calendar 1–31) salvat.");
    await loadData();
  }

  async function saveLeave(e: FormEvent) {
    e.preventDefault();
    if (!lvForm.emp_cod) {
      setError("Selectează un salariat.");
      return;
    }
    setError(null);
    await rpc("payroll.leaves.create", lvForm);
    setStatus("Concediu salvat (cu split Angajator / FNUASS).");
    await loadData();
  }

  async function saveBonus(e: FormEvent) {
    e.preventDefault();
    if (!bnForm.emp_cod) {
      setError("Selectează un salariat.");
      return;
    }
    setError(null);
    await rpc("payroll.bonuses.save", bnForm);
    setStatus("Element salarial salvat.");
    await loadData();
  }

  async function savePayment(e: FormEvent) {
    e.preventDefault();
    if (!payForm.emp_cod) {
      setError("Selectează un salariat.");
      return;
    }
    setError(null);
    await rpc("payroll.payments.record", { year, month, ...payForm });
    setStatus("Plată salariu înregistrată și contată.");
    await loadData();
  }

  return (
    <div style={{ display: "grid", gap: 14 }}>
      <div className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className={`btn ${tab === "state" ? "btn-primary" : ""}`} onClick={() => setTab("state")}>
          State salarii ({mm}/{year})
        </button>
        <button className={`btn ${tab === "pontaj" ? "btn-primary" : ""}`} onClick={() => setTab("pontaj")}>
          Pontaj & Concedii (CO / CM FNUASS)
        </button>
        <button className={`btn ${tab === "sporuri" ? "btn-primary" : ""}`} onClick={() => setTab("sporuri")}>
          Sporuri, Rețineri, Tichete & Diurne
        </button>
        <button className={`btn ${tab === "plati_sim" ? "btn-primary" : ""}`} onClick={() => setTab("plati_sim")}>
          Plăți, Card Bancar, Simulator & Acord
        </button>
        <button className={`btn ${tab === "config_reges" ? "btn-primary" : ""}`} onClick={() => setTab("config_reges")}>
          Configurare, Grupe & REGES Online
        </button>
      </div>

      {status && <div className="card" style={{ borderLeft: "4px solid var(--ok)" }}>{status}</div>}
      {error && <div className="card" style={{ borderLeft: "4px solid var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {tab === "state" && (
        <div className="card" style={{ display: "grid", gap: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div>
              <h2 style={{ margin: 0 }}>State Salarii — {mm}/{year}</h2>
              <div style={{ color: "var(--muted)", fontSize: 12 }}>
                Salariați activi: <strong>{employees.length}</strong> · 641=421, 421=4315/4316/444, 646=436
              </div>
            </div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <label style={{ display: "flex", gap: 6, alignItems: "center" }}>
                Zile lucr.:
                <input className="input" type="number" style={{ width: 68 }} value={workingDays} onChange={(e) => setWorkingDays(Number(e.target.value) || 21)} />
              </label>
              <PermissionGate perm="drval">
                <button className="btn btn-primary" onClick={runPayroll}>Calculează & Contează</button>
              </PermissionGate>
              <button className="btn" onClick={handlePrintPayroll} disabled={payslips.length === 0}>Tipărire Stat</button>
              <button
                className="btn"
                disabled={payslips.length === 0}
                onClick={async () => {
                  const res = await rpc<{ html: string }>("report.payslipsHtml", { year, month });
                  setPrintModal({ title: `Fluturași salarii ${mm}/${year}`, html: res.html });
                }}
              >
                Fluturași (PDF)
              </button>
              <button
                className="btn"
                onClick={async () => {
                  const res = await rpc<{ html: string }>("report.fnuassClaimHtml", { year, month });
                  setPrintModal({ title: `Cerere FNUASS ${mm}/${year}`, html: res.html });
                }}
              >
                Cerere FNUASS
              </button>
              <button className="btn" onClick={handleGenerateRevisal} disabled={employees.length === 0}>Revisal XML</button>
              {d112Xml && <button className="btn" onClick={() => setShowD112(true)}>D112 XML</button>}
            </div>
          </div>
          <DataTable columns={columns} rows={payslips} rowKey={(r) => r.cod} emptyMessage="Nu există stat calculat pentru această lună." />
        </div>
      )}

      {tab === "pontaj" && (
        <div style={{ display: "grid", gap: 16 }}>
          <div className="card" style={{ display: "grid", gap: 10 }}>
            <h3 style={{ margin: 0 }}>Foaie colectivă de prezență (Pontaj {mm}/{year})</h3>
            <form onSubmit={saveTimesheet} style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "2fr repeat(5, minmax(90px, 1fr))", gap: 8 }}>
                <LookupSelect
                  options={employeeOptions}
                  value={tsForm.emp_cod}
                  onChange={(val) => {
                    const existing = timesheets.find((t) => t.emp_cod === val);
                    let parsedDays = buildDefaultMonthDays(year, month);
                    if (existing?.days_json) {
                      try {
                        const obj = JSON.parse(existing.days_json) as Record<string, string>;
                        if (Object.keys(obj).length > 0) parsedDays = obj;
                      } catch {
                        // fallback to defaults
                      }
                    }
                    setTsDays(parsedDays);
                    if (existing) {
                      setTsForm({
                        emp_cod: val,
                        zile_lucrate: existing.zile_lucrate,
                        ore_lucrate: existing.ore_lucrate,
                        ore_supl: existing.ore_supl,
                        ore_noapte: existing.ore_noapte,
                        zile_co: existing.zile_co,
                        zile_cm: existing.zile_cm,
                        zile_cfs: existing.zile_cfs,
                        observatii: existing.observatii || "",
                      });
                    } else {
                      const sum = summarizeDays(parsedDays);
                      setTsForm({ ...tsForm, emp_cod: val, ...sum });
                    }
                  }}
                  placeholder="Selectează salariat..."
                />
                <input className="input" type="number" placeholder="Zile lucrate" value={tsForm.zile_lucrate} onChange={(e) => setTsForm({ ...tsForm, zile_lucrate: Number(e.target.value) })} />
                <input className="input" type="number" placeholder="Ore lucrate" value={tsForm.ore_lucrate} onChange={(e) => setTsForm({ ...tsForm, ore_lucrate: Number(e.target.value) })} />
                <input className="input" type="number" placeholder="Ore supl." value={tsForm.ore_supl} onChange={(e) => setTsForm({ ...tsForm, ore_supl: Number(e.target.value) })} />
                <input className="input" type="number" placeholder="Zile CO" value={tsForm.zile_co} onChange={(e) => setTsForm({ ...tsForm, zile_co: Number(e.target.value) })} />
                <button type="submit" className="btn btn-primary">Salvează pontaj</button>
              </div>
              <div style={{ display: "grid", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 12, color: "var(--muted)" }}>
                  <span>Calendar zilnic 1–{new Date(Date.UTC(year, month, 0)).getUTCDate()} (clic pe zi pentru a schimba: 8 / 4 / CO / CM / CFS / S / 0)</span>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "2px 8px", fontSize: 12 }}
                    onClick={() => {
                      const def = buildDefaultMonthDays(year, month);
                      setTsDays(def);
                      setTsForm((prev) => ({ ...prev, ...summarizeDays(def) }));
                    }}
                  >
                    Pre-completează luna (RO)
                  </button>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(38px, 1fr))", gap: 4 }}>
                  {Array.from({ length: new Date(Date.UTC(year, month, 0)).getUTCDate() }, (_, idx) => {
                    const d = idx + 1;
                    const dd = String(d).padStart(2, "0");
                    const dow = new Date(Date.UTC(year, month - 1, d)).getUTCDay();
                    const isHol = RO_FIXED_HOLIDAYS.has(`${mm}-${dd}`);
                    const isWeekend = dow === 0 || dow === 6;
                    const code = tsDays[String(d)] ?? (isWeekend || isHol ? "S" : "8");
                    const bg =
                      code === "CO"
                        ? "#dbeafe"
                        : code === "CM"
                          ? "#fee2e2"
                          : code === "CFS"
                            ? "#fef3c7"
                            : code === "S"
                              ? "#f3f4f6"
                              : "#ecfdf5";
                    return (
                      <button
                        key={d}
                        type="button"
                        title={`Ziua ${d}${isHol ? " (Sărbătoare legală RO)" : isWeekend ? " (Weekend)" : ""}`}
                        onClick={() => {
                          const curIdx = DAY_CODES.indexOf(code as (typeof DAY_CODES)[number]);
                          const nextCode = DAY_CODES[(curIdx + 1) % DAY_CODES.length]!;
                          const nextDays = { ...tsDays, [String(d)]: nextCode };
                          setTsDays(nextDays);
                          setTsForm((prev) => ({ ...prev, ...summarizeDays(nextDays) }));
                        }}
                        style={{
                          border: "1px solid var(--border)",
                          borderRadius: 4,
                          padding: "3px 2px",
                          background: bg,
                          cursor: "pointer",
                          display: "grid",
                          placeItems: "center",
                          fontSize: 11,
                        }}
                      >
                        <span style={{ fontSize: 9, color: isHol ? "var(--danger)" : "var(--muted)" }}>{d}</span>
                        <strong>{code}</strong>
                      </button>
                    );
                  })}
                </div>
              </div>
            </form>
            <table className="data-table">
              <thead><tr><th>Salariat</th><th>Zile lucr.</th><th>Ore lucr.</th><th>Ore supl.</th><th>CO</th><th>CM</th><th>CFS</th></tr></thead>
              <tbody>
                {timesheets.map((t) => (
                  <tr key={t.id}><td><strong>{empLabel(t.emp_cod)}</strong></td><td>{t.zile_lucrate}</td><td>{t.ore_lucrate}</td><td>{t.ore_supl}</td><td>{t.zile_co}</td><td>{t.zile_cm}</td><td>{t.zile_cfs}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card" style={{ display: "grid", gap: 10 }}>
            <h3 style={{ margin: 0 }}>Concedii de odihnă & medicale (calcul automat Angajator / FNUASS)</h3>
            <form onSubmit={saveLeave} style={{ display: "grid", gridTemplateColumns: "2fr repeat(5, minmax(90px, 1fr))", gap: 8 }}>
              <LookupSelect
                options={employeeOptions}
                value={lvForm.emp_cod}
                onChange={(val) => setLvForm({ ...lvForm, emp_cod: val })}
                placeholder="Selectează salariat..."
              />
              <select className="input" value={lvForm.tip} onChange={(e) => setLvForm({ ...lvForm, tip: e.target.value as LeaveRow["tip"] })}>
                <option value="CO">Concediu Odihnă (CO)</option>
                <option value="CM">Concediu Medical (CM)</option>
                <option value="CFS">Fără plată (CFS)</option>
              </select>
              <input className="input" type="date" value={lvForm.data_start} onChange={(e) => setLvForm({ ...lvForm, data_start: e.target.value })} required />
              <input className="input" type="number" min={1} placeholder="Nr. zile" value={lvForm.zile} onChange={(e) => setLvForm({ ...lvForm, zile: Number(e.target.value) })} />
              <input className="input" placeholder="Bază zilnică" value={lvForm.baza_zilnica} onChange={(e) => setLvForm({ ...lvForm, baza_zilnica: e.target.value })} />
              <button type="submit" className="btn btn-primary">Adaugă concediu</button>
            </form>
            <table className="data-table">
              <thead><tr><th>Salariat</th><th>Tip</th><th>Perioadă</th><th>Zile</th><th>Angajator</th><th>FNUASS</th><th>Acțiuni</th></tr></thead>
              <tbody>
                {leaves.map((l) => (
                  <tr key={l.id}>
                    <td><strong>{empLabel(l.emp_cod)}</strong></td><td>{l.tip}</td><td>{l.data_start}</td><td>{l.zile}</td><td>{l.suma_angajator}</td><td>{l.suma_fnuass}</td>
                    <td><DeleteIconButton onClick={async () => { await rpc("payroll.leaves.delete", { id: l.id }); await loadData(); }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === "sporuri" && (
        <div className="card" style={{ display: "grid", gap: 10 }}>
          <h3 style={{ margin: 0 }}>Sporuri permanente, Rețineri (popriri/sindicat), Tichete de masă & Diurne</h3>
          <form onSubmit={saveBonus} style={{ display: "grid", gridTemplateColumns: "2fr repeat(5, minmax(95px, 1fr))", gap: 8 }}>
            <LookupSelect
              options={employeeOptions}
              value={bnForm.emp_cod}
              onChange={(val) => setBnForm({ ...bnForm, emp_cod: val })}
              placeholder="Selectează salariat..."
            />
            <select className="input" value={bnForm.kind} onChange={(e) => setBnForm({ ...bnForm, kind: e.target.value as BonusRow["kind"] })}>
              <option value="SPOR">SPOR</option>
              <option value="RETINERE">REȚINERE</option>
              <option value="TICHET">TICHET MASĂ</option>
              <option value="DIURNA">DIURNĂ</option>
            </select>
            <input className="input" placeholder="Denumire" value={bnForm.denumire} onChange={(e) => setBnForm({ ...bnForm, denumire: e.target.value })} required />
            <select className="input" value={bnForm.mod} onChange={(e) => setBnForm({ ...bnForm, mod: e.target.value as BonusRow["mod"] })}>
              <option value="SUMA">Sumă fixă</option>
              <option value="PROCENT">Procent (%)</option>
            </select>
            <input className="input" placeholder="Valoare" value={bnForm.valoare} onChange={(e) => setBnForm({ ...bnForm, valoare: e.target.value })} required />
            <button type="submit" className="btn btn-primary">Salvează</button>
          </form>
          <table className="data-table">
            <thead><tr><th>Salariat</th><th>Categorie</th><th>Denumire</th><th>Mod</th><th>Valoare</th><th>Acțiuni</th></tr></thead>
            <tbody>
              {bonuses.map((b) => (
                <tr key={b.id}>
                  <td><strong>{empLabel(b.emp_cod)}</strong></td><td>{b.kind}</td><td>{b.denumire}</td><td>{b.mod}</td><td>{b.valoare}</td>
                  <td><DeleteIconButton onClick={async () => { await rpc("payroll.bonuses.delete", { id: b.id }); await loadData(); }} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "plati_sim" && (
        <div style={{ display: "grid", gap: 16 }}>
          <div className="card" style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0 }}>Plăți salarii (Avans / Lichidare) & Export Card Bancar</h3>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  const res = await rpc<{ filename: string; content: string; count: number; total: string }>("payroll.exportCardFile", { year, month });
                  setCardCsv(res);
                }}
              >
                Export fișier card bancar ({mm}/{year})
              </button>
            </div>
            <form onSubmit={savePayment} style={{ display: "grid", gridTemplateColumns: "2fr repeat(5, minmax(95px, 1fr))", gap: 8 }}>
              <LookupSelect
                options={employeeOptions}
                value={payForm.emp_cod}
                onChange={(val) => {
                  const emp = empMap.get(val);
                  setPayForm({ ...payForm, emp_cod: val, iban: emp?.iban || payForm.iban });
                }}
                placeholder="Selectează salariat..."
              />
              <select className="input" value={payForm.tip} onChange={(e) => setPayForm({ ...payForm, tip: e.target.value as "AVANS" | "LICHIDARE" })}>
                <option value="AVANS">AVANS (425)</option>
                <option value="LICHIDARE">LICHIDARE (421)</option>
              </select>
              <input className="input" type="date" value={payForm.data} onChange={(e) => setPayForm({ ...payForm, data: e.target.value })} />
              <input className="input" placeholder="Sumă RON" value={payForm.suma} onChange={(e) => setPayForm({ ...payForm, suma: e.target.value })} required />
              <input className="input" placeholder="IBAN" value={payForm.iban} onChange={(e) => setPayForm({ ...payForm, iban: e.target.value })} />
              <button type="submit" className="btn btn-primary">Înregistrează plată</button>
            </form>
            {cardCsv && (
              <pre style={{ background: "var(--bg)", padding: 10, borderRadius: 6, fontSize: 12, overflow: "auto" }}>
                {cardCsv.filename} ({cardCsv.count} salariați · Total {cardCsv.total} RON){"\n"}{cardCsv.content}
              </pre>
            )}
            <table className="data-table">
              <thead><tr><th>Salariat</th><th>Tip</th><th>Data</th><th>Sumă</th><th>IBAN</th><th>Notă</th></tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p.id}><td><strong>{empLabel(p.emp_cod)}</strong></td><td>{p.tip}</td><td>{p.data}</td><td><strong>{p.suma}</strong></td><td>{p.iban}</td><td>#{p.id_nota}</td></tr>
                ))}
              </tbody>
            </table>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))", gap: 16 }}>
            <div className="card" style={{ display: "grid", gap: 8 }}>
              <h3 style={{ margin: 0 }}>Simulator Brut ↔ Net</h3>
              <select className="input" value={simDir} onChange={(e) => setSimDir(e.target.value as "GROSS_TO_NET" | "NET_TO_GROSS")}>
                <option value="NET_TO_GROSS">Net → Brut</option>
                <option value="GROSS_TO_NET">Brut → Net</option>
              </select>
              <input className="input" type="number" value={simAmt} onChange={(e) => setSimAmt(Number(e.target.value))} />
              <button className="btn btn-primary" onClick={async () => setSimRes(await rpc<PayslipRow>("payroll.simulate", { direction: simDir, amount: simAmt }))}>
                Simulează
              </button>
              {simRes && (
                <div style={{ fontSize: 13 }}>
                  Brut: <strong>{simRes.brut}</strong> | CAS: {simRes.cas} | CASS: {simRes.cass} | Imp: {simRes.impozit} | Net: <strong>{simRes.net}</strong> | CAM: {simRes.cam}
                </div>
              )}
            </div>

            <div className="card" style={{ display: "grid", gap: 8 }}>
              <h3 style={{ margin: 0 }}>Actualizare salarii în masă</h3>
              <select className="input" value={bulkMode} onChange={(e) => setBulkMode(e.target.value as "PERCENT" | "FIXED")}>
                <option value="PERCENT">Majorare procentuală (%)</option>
                <option value="FIXED">Majorare sumă fixă (RON)</option>
              </select>
              <input className="input" value={bulkVal} onChange={(e) => setBulkVal(e.target.value)} />
              <button
                className="btn btn-primary"
                onClick={async () => {
                  const res = await rpc<{ updated: number }>("payroll.bulkUpdateSalaries", { mode: bulkMode, value: bulkVal });
                  setStatus(`Actualizate salariile pentru ${res.updated} salariați.`);
                }}
              >
                Aplică actualizare
              </button>
            </div>

            <div className="card" style={{ display: "grid", gap: 8 }}>
              <h3 style={{ margin: 0 }}>Calcul salariu în acord / norme</h3>
              <input className="input" placeholder="Unități realizate" value={pieceUnits} onChange={(e) => setPieceUnits(e.target.value)} />
              <input className="input" placeholder="Tarif / unitate" value={pieceRate} onChange={(e) => setPieceRate(e.target.value)} />
              <button
                className="btn btn-primary"
                onClick={async () => setPieceRes(await rpc<{ base_amount: string; bonus_amount: string; total_gross: string }>("payroll.pieceRate", { units_produced: pieceUnits, rate_per_unit: pieceRate }))}
              >
                Calculează acord
              </button>
              {pieceRes && <div style={{ fontSize: 13 }}>Brut acord: <strong>{pieceRes.total_gross} RON</strong></div>}
            </div>
          </div>
        </div>
      )}

      {tab === "config_reges" && (
        <div style={{ display: "grid", gap: 16 }}>
          {cfg && (
            <div className="card" style={{ display: "grid", gap: 8 }}>
              <h3 style={{ margin: 0 }}>Configurare Salarii (Cote & Conturi)</h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: 8 }}>
                <label>Salariu minim: <input className="input" type="number" value={cfg.min_wage} onChange={(e) => setCfg({ ...cfg, min_wage: Number(e.target.value) })} /></label>
                <label>Facilitate netaxabilă: <input className="input" type="number" value={cfg.min_wage_tax_free} onChange={(e) => setCfg({ ...cfg, min_wage_tax_free: Number(e.target.value) })} /></label>
                <label>Val. tichet masă: <input className="input" value={cfg.meal_voucher_value} onChange={(e) => setCfg({ ...cfg, meal_voucher_value: e.target.value })} /></label>
                <label>Cont salarii: <input className="input" value={cfg.cont_salarii} onChange={(e) => setCfg({ ...cfg, cont_salarii: e.target.value })} /></label>
              </div>
              <button className="btn btn-primary" style={{ justifySelf: "start" }} onClick={async () => { await rpc("payroll.config.save", cfg); setStatus("Configurare salarii salvată."); }}>
                Salvează configurare
              </button>
            </div>
          )}

          <div className="card" style={{ display: "grid", gap: 8 }}>
            <h3 style={{ margin: 0 }}>Grupe Salariați (sal_gr)</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await rpc("payroll.groups.save", grpForm);
                setGrpForm({ cod: "", denumire: "", cont_chelt: "641" });
                await loadData();
              }}
              style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: 8 }}
            >
              <input className="input" placeholder="Cod grupă" value={grpForm.cod} onChange={(e) => setGrpForm({ ...grpForm, cod: e.target.value })} required />
              <input className="input" placeholder="Denumire" value={grpForm.denumire} onChange={(e) => setGrpForm({ ...grpForm, denumire: e.target.value })} required />
              <input className="input" placeholder="Cont cheltuială" value={grpForm.cont_chelt} onChange={(e) => setGrpForm({ ...grpForm, cont_chelt: e.target.value })} />
              <button type="submit" className="btn btn-primary">Adaugă grupă</button>
            </form>
            <table className="data-table">
              <thead><tr><th>Cod</th><th>Denumire</th><th>Cont</th><th>Acțiuni</th></tr></thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.cod}>
                    <td><strong>{g.cod}</strong></td><td>{g.denumire}</td><td>{g.cont_chelt}</td>
                    <td><DeleteIconButton onClick={async () => { await rpc("payroll.groups.delete", { cod: g.cod }); await loadData(); }} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card" style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h3 style={{ margin: 0 }}>REGES Online (Configurare, Transmitere & Mesaje)</h3>
              <button
                className="btn btn-primary"
                onClick={async () => {
                  const msg = await rpc<RegesMsg>("reges.submit", { tip: "TRANSMITERE" });
                  setStatus(`REGES #${msg.id}: ${msg.response_msg}`);
                  await loadData();
                }}
              >
                Generează & Trimite REGES
              </button>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 2fr auto", gap: 8 }}>
              <input className="input" placeholder="URL API REGES" value={regesCfg.api_url} onChange={(e) => setRegesCfg({ ...regesCfg, api_url: e.target.value })} />
              <input className="input" placeholder="CUI Angajator" value={regesCfg.cui_angajator} onChange={(e) => setRegesCfg({ ...regesCfg, cui_angajator: e.target.value })} />
              <input className="input" type="password" placeholder="Token API REGES" value={regesCfg.token} onChange={(e) => setRegesCfg({ ...regesCfg, token: e.target.value })} />
              <button className="btn" onClick={async () => { await rpc("reges.config.save", regesCfg); setStatus("Configurare REGES salvată."); }}>Salvează</button>
            </div>
            <table className="data-table">
              <thead><tr><th>#</th><th>Data</th><th>Tip</th><th>Stare</th><th>Răspuns</th></tr></thead>
              <tbody>
                {regesMsgs.map((m) => (
                  <tr key={m.id}><td>{m.id}</td><td>{m.created_at}</td><td>{m.tip}</td><td><span className="badge">{m.status}</span></td><td>{m.response_msg}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {showD112 && d112Xml && (
        <XmlPreviewModal title={`Declarația D112 — ${mm}/${year}`} filename={`D112_${year}_${mm}.xml`} xml={d112Xml} onClose={() => setShowD112(false)} />
      )}
      {revisalXml && (
        <XmlPreviewModal title="Revisal / REGES XML" filename={`revisal_${year}_${mm}.xml`} xml={revisalXml} onClose={() => setRevisalXml(null)} />
      )}
      {printModal && (
        <HtmlPrintPreviewModal title={printModal.title} html={printModal.html} onClose={() => setPrintModal(null)} />
      )}
    </div>
  );
}
