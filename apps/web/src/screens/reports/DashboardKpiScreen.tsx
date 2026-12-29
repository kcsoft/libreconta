import { useCallback, useEffect, useState } from "react";
import { useSession } from "../../state/session";

interface KpiDashboard {
  fromDate: string;
  toDate: string;
  revenue: string;
  expenses: string;
  net_profit: string;
  profit_margin_pct: string;
  cash_and_bank: string;
  receivables: string;
  payables: string;
  monthly_series: Array<{ month: string; revenue: number; expenses: number; profit: number }>;
}

export function DashboardKpiScreen() {
  const { activeCompany, year, rpc } = useSession();
  const [fromDate, setFromDate] = useState(`${year}-01-01`);
  const [toDate, setToDate] = useState(`${year}-12-31`);
  const [data, setData] = useState<KpiDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    try {
      setData(await rpc<KpiDashboard>("dashboard.kpis", { fromDate, toDate }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, fromDate, toDate, rpc]);

  useEffect(() => {
    void load();
  }, [load]);

  const maxVal = Math.max(
    1,
    ...(data?.monthly_series.flatMap((m) => [m.revenue, m.expenses]) ?? [1])
  );

  return (
    <div style={{ display: "grid", gap: 16 }}>
      <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
        <h2 style={{ margin: 0 }}>Indicatori Financiari & Grafice (KPI)</h2>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <input className="input" type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
          <span>→</span>
          <input className="input" type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} />
          <button className="btn btn-primary" onClick={load}>Actualizează</button>
        </div>
      </div>

      {error && <div className="card" style={{ color: "var(--danger)" }}>{error}</div>}

      {data && (
        <>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
            <div className="card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Venituri (Clasa 7)</div><div style={{ fontSize: 22, fontWeight: 700, color: "var(--ok)" }}>{data.revenue} RON</div></div>
            <div className="card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Cheltuieli (Clasa 6)</div><div style={{ fontSize: 22, fontWeight: 700, color: "var(--danger)" }}>{data.expenses} RON</div></div>
            <div className="card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Profit Net ({data.profit_margin_pct}%)</div><div style={{ fontSize: 22, fontWeight: 700, color: "var(--primary)" }}>{data.net_profit} RON</div></div>
            <div className="card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Disponibilități (512 + 531)</div><div style={{ fontSize: 22, fontWeight: 700 }}>{data.cash_and_bank} RON</div></div>
            <div className="card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Creanțe Clienți (411)</div><div style={{ fontSize: 22, fontWeight: 700 }}>{data.receivables} RON</div></div>
            <div className="card"><div style={{ fontSize: 12, color: "var(--muted)" }}>Datorii Furnizori (401)</div><div style={{ fontSize: 22, fontWeight: 700 }}>{data.payables} RON</div></div>
          </div>

          <div className="card" style={{ display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0 }}>Evoluție lunară Venituri vs. Cheltuieli</h3>
            {data.monthly_series.length === 0 ? (
              <div style={{ color: "var(--muted)" }}>Nu există mișcări în intervalul selectat.</div>
            ) : (
              <svg viewBox={`0 0 ${Math.max(400, data.monthly_series.length * 80)} 220`} style={{ width: "100%", height: 220, background: "var(--bg)", borderRadius: 6 }}>
                {data.monthly_series.map((m, idx) => {
                  const x = 30 + idx * 72;
                  const revH = Math.round((m.revenue / maxVal) * 150);
                  const expH = Math.round((m.expenses / maxVal) * 150);
                  return (
                    <g key={m.month}>
                      <rect x={x} y={180 - revH} width={22} height={revH} fill="#16a34a" rx={3} />
                      <rect x={x + 26} y={180 - expH} width={22} height={expH} fill="#dc2626" rx={3} />
                      <text x={x + 24} y={200} textAnchor="middle" fontSize="11" fill="currentColor">{m.month}</text>
                    </g>
                  );
                })}
              </svg>
            )}
          </div>
        </>
      )}
    </div>
  );
}
