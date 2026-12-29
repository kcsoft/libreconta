import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DeleteIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface UnpaidRow {
  kind: "purchase" | "sale";
  id: number;
  nr: string;
  data: string;
  partner: string;
  total: string;
  neachitat: string;
}

interface RegisterLine {
  id_nota: number;
  data: string;
  fel_d: string;
  ndp: string;
  explicatie: string;
  corespondent: string;
  cod_valuta: string;
  curs: string;
  suma_val: string;
  incasari: string;
  plati: string;
  sold: string;
}

interface RegisterReport {
  account: string;
  fromDate: string;
  toDate: string;
  opening_balance: string;
  total_incasari: string;
  total_plati: string;
  closing_balance: string;
  lines: RegisterLine[];
}

export function TreasuryScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [tab, setTab] = useState<"register" | "fx" | "decont" | "fifo" | "unpaid">("register");
  const [account, setAccount] = useState("5311");
  const [fxAccount, setFxAccount] = useState("5314");
  const [fxRegister, setFxRegister] = useState<RegisterReport | null>(null);
  const [deconturi, setDeconturi] = useState<
    Array<{
      id: number;
      nr: string;
      data: string;
      titular: string;
      scop: string;
      avans_primit: string;
      total_cheltuit: string;
      rest_de_reglat: string;
      lines_json: string;
      id_nota: number;
    }>
  >([]);
  const [decForm, setDecForm] = useState({
    nr: "DEC-1",
    titular: "",
    scop: "Deplasare / Achiziții",
    avans_primit: "500.00",
    line_doc: "BON-1",
    line_exp: "Cheltuieli deplasare",
    line_cont: "625",
    line_suma: "350.00",
  });
  const [register, setRegister] = useState<RegisterReport | null>(null);
  const [accounts, setAccounts] = useState<LookupOption[]>([]);
  const [currencies, setCurrencies] = useState<Array<{ cod: string; curs_an: string }>>([]);

  // Generic operation form (`casa1` / `casa_val`)
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const fromDate = `${year}-${mm}-01`;
  const toDate = `${year}-${mm}-${String(lastDay).padStart(2, "0")}`;

  const [opDate, setOpDate] = useState(`${year}-${mm}-15`);
  const [opDir, setOpDir] = useState<"in" | "out">("out");
  const [opFel, setOpFel] = useState("DP");
  const [opNr, setOpNr] = useState("1");
  const [opCounterpart, setOpCounterpart] = useState("421");
  const [opSuma, setOpSuma] = useState("");
  const [opCurrency, setOpCurrency] = useState("RON");
  const [opCurs, setOpCurs] = useState("1.0000");
  const [opSumaVal, setOpSumaVal] = useState("");
  const [opExp, setOpExp] = useState("");

  // FIFO settlement state
  const [fifoKind, setFifoKind] = useState<"supplier" | "customer">("customer");
  const [partners, setPartners] = useState<LookupOption[]>([]);
  const [fifoPartner, setFifoPartner] = useState("");
  const [fifoAmount, setFifoAmount] = useState("");
  const [fifoNr, setFifoNr] = useState("OP-FIFO");
  const [fifoInstr, setFifoInstr] = useState<"bank" | "cash">("bank");

  // Unpaid quick list
  const [unpaidRows, setUnpaidRows] = useState<UnpaidRow[]>([]);
  const [printHtml, setPrintHtml] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setOpDate(`${year}-${String(month).padStart(2, "0")}-15`);
  }, [year, month]);

  useEffect(() => {
    if (!activeCompany) return;
    if (tab === "fx") {
      void rpc<RegisterReport>("treasury.register", { account: fxAccount, fromDate, toDate }).then(setFxRegister);
    } else if (tab === "decont") {
      void rpc<typeof deconturi>("treasury.decont.list").then(setDeconturi);
    }
  }, [activeCompany, tab, fxAccount, fromDate, toDate, rpc]);

  useEffect(() => {
    if (!activeCompany) return;
    rpc<Array<{ cont: string; denumire: string }>>("account.list")
      .then((list) => setAccounts(list.map((a) => ({ value: a.cont, label: a.denumire }))))
      .catch(() => {});
    rpc<Array<{ cod: string; curs_an: string }>>("fx.list")
      .then(setCurrencies)
      .catch(() => {});
  }, [activeCompany, rpc]);

  useEffect(() => {
    if (!activeCompany) return;
    rpc<Array<{ cod: string; denumire: string }>>(fifoKind === "supplier" ? "supplier.list" : "customer.list")
      .then((list) => setPartners(list.map((p) => ({ value: p.cod, label: p.denumire }))))
      .catch(() => {});
  }, [activeCompany, fifoKind, rpc]);

  const loadRegister = useCallback(async () => {
    if (!activeCompany) return;
    setRegister(await rpc<RegisterReport>("treasury.register", { account, fromDate, toDate }));
  }, [activeCompany, account, fromDate, toDate, rpc]);

  const loadUnpaid = useCallback(async () => {
    if (!activeCompany) return;
    const [p, s] = await Promise.all([
      rpc<Array<{ id_intrare: number; nr_intrare: string; data: string; denumire: string; total: string; neachitat: string; validat: string }>>("purchase.list"),
      rpc<Array<{ id_iesire: number; nr_iesire: string; data: string; denumire: string; total: string; neachitat: string; validat: string }>>("sale.list"),
    ]);
    setUnpaidRows([
      ...p
        .filter((x) => x.validat === "V" && Number(x.neachitat) > 0)
        .map((x) => ({ kind: "purchase" as const, id: x.id_intrare, nr: x.nr_intrare, data: x.data, partner: x.denumire, total: x.total, neachitat: x.neachitat })),
      ...s
        .filter((x) => x.validat === "V" && Number(x.neachitat) > 0)
        .map((x) => ({ kind: "sale" as const, id: x.id_iesire, nr: x.nr_iesire, data: x.data, partner: x.denumire, total: x.total, neachitat: x.neachitat })),
    ]);
  }, [activeCompany, rpc]);

  useEffect(() => {
    if (tab === "register") loadRegister();
    if (tab === "unpaid") loadUnpaid();
  }, [tab, loadRegister, loadUnpaid]);

  async function handlePostOperation(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus(null);
    try {
      const res = await rpc<{ id_nota: number }>("treasury.postOperation", {
        data: opDate,
        account,
        direction: opDir,
        counterpart_account: opCounterpart,
        suma: opSuma || "0",
        nr_doc: opNr,
        fel_d: opFel,
        explicatie: opExp || undefined,
        cod_valuta: opCurrency,
        curs: opCurs,
        suma_val: opSumaVal || undefined,
      });
      setStatus(`Operațiune trezorerie înregistrată (Nota #${res.id_nota}).`);
      setOpSuma("");
      setOpSumaVal("");
      setOpExp("");
      await loadRegister();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleFifoSettle(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setStatus(null);
    try {
      const res = await rpc<{
        total_allocated: string;
        unallocated_remainder: string;
        settled_invoices: Array<{ nr: string; allocated: string }>;
      }>("treasury.settleFifo", {
        kind: fifoKind,
        partner_cod: fifoPartner,
        data: opDate,
        suma: fifoAmount,
        nr_doc: fifoNr,
        instrument: fifoInstr,
      });
      const detail = res.settled_invoices.map((x) => `${x.nr}: ${x.allocated}`).join(", ");
      setStatus(
        `Decontare FIFO alocată: ${res.total_allocated} RON (${res.settled_invoices.length} facturi: ${detail || "—"})${Number(res.unallocated_remainder) > 0 ? ` • Nealocat: ${res.unallocated_remainder} RON` : ""}`
      );
      setFifoAmount("");
      await loadUnpaid();
    } catch (e2) {
      setError(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function quickSettle(row: UnpaidRow, instrument: "bank" | "cash") {
    const date = `${year}-${mm}-25`;
    setError(null);
    try {
      const res = await rpc<{ remaining_unpaid: string; tvai_settled: string }>(
        row.kind === "purchase" ? "treasury.paySupplier" : "treasury.collectCustomer",
        {
          ...(row.kind === "purchase" ? { id_intrare: row.id } : { id_iesire: row.id }),
          data: date,
          suma: row.neachitat,
          nr_doc: `${instrument === "bank" ? "OP" : "CH"}-${row.nr}`,
          kind: instrument,
        }
      );
      setStatus(`Decontat ${row.nr} (${row.neachitat} RON)${res.tvai_settled !== "0.00" ? ` • TVAI reglat: ${res.tvai_settled} RON` : ""}`);
      await loadUnpaid();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function handlePrintRegister() {
    const res = await rpc<{ html: string }>("report.cashRegisterHtml", { account, fromDate, toDate });
    setPrintHtml(res.html);
  }

  async function handlePrintVoucher(row: RegisterLine) {
    const type = (["CH", "DP", "DI", "OP"].includes(row.fel_d) ? row.fel_d : "CH") as "CH" | "DP" | "DI" | "OP";
    const suma = Number(row.incasari) > 0 ? row.incasari : row.plati;
    const res = await rpc<{ html: string }>("report.voucherHtml", {
      type,
      nr: row.ndp || String(row.id_nota),
      data: row.data,
      partner: row.corespondent,
      suma,
      currency: row.cod_valuta || "RON",
      explicatie: row.explicatie,
      cont_d: Number(row.incasari) > 0 ? account : row.corespondent,
      cont_c: Number(row.incasari) > 0 ? row.corespondent : account,
    });
    setPrintHtml(res.html);
  }

  const regCols: ColumnDef<RegisterLine>[] = [
    { key: "data", header: "Data" },
    { key: "ndp", header: "Document", render: (r) => `${r.fel_d} ${r.ndp}` },
    { key: "explicatie", header: "Explicație" },
    { key: "corespondent", header: "Cont coresp." },
    { key: "incasari", header: "Încasări", align: "right" },
    { key: "plati", header: "Plăți", align: "right" },
    { key: "sold", header: "Sold", align: "right", render: (r) => <strong>{r.sold}</strong> },
    {
      key: "_actions",
      header: "Print",
      render: (r) => (
        <button type="button" className="btn" style={{ padding: "2px 8px" }} onClick={() => handlePrintVoucher(r)}>
          Tipărire
        </button>
      ),
    },
  ];

  const unpaidCols: ColumnDef<UnpaidRow>[] = [
    {
      key: "kind",
      header: "Tip",
      render: (r) => (
        <span className={`badge ${r.kind === "sale" ? "badge-ok" : "badge-warn"}`}>
          {r.kind === "sale" ? "De încasat" : "De plătit"}
        </span>
      ),
    },
    { key: "data", header: "Data" },
    { key: "nr", header: "Nr. Factură", render: (r) => <strong>{r.nr}</strong> },
    { key: "partner", header: "Partener" },
    { key: "total", header: "Total", align: "right" },
    { key: "neachitat", header: "Rest neachitat", align: "right", render: (r) => <strong>{r.neachitat}</strong> },
    {
      key: "actions",
      header: "Decontare rapidă",
      render: (r) => (
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn btn-primary" style={{ padding: "3px 8px" }} onClick={() => quickSettle(r, "bank")}>
            Bancă (5121)
          </button>
          <button className="btn" style={{ padding: "3px 8px" }} onClick={() => quickSettle(r, "cash")}>
            Casă (5311)
          </button>
        </div>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button className={`btn ${tab === "register" ? "btn-primary" : ""}`} onClick={() => setTab("register")}>
          Registru Casă &amp; Bancă
        </button>
        <button className={`btn ${tab === "fx" ? "btn-primary" : ""}`} onClick={() => setTab("fx")}>
          Registru Valută (5314 / 5124)
        </button>
        <button className={`btn ${tab === "decont" ? "btn-primary" : ""}`} onClick={() => setTab("decont")}>
          Deconturi cheltuieli (542)
        </button>
        <button className={`btn ${tab === "fifo" ? "btn-primary" : ""}`} onClick={() => setTab("fifo")}>
          Decontare FIFO
        </button>
        <button className={`btn ${tab === "unpaid" ? "btn-primary" : ""}`} onClick={() => setTab("unpaid")}>
          Facturi neachitate ({unpaidRows.length})
        </button>
      </div>

      {status && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{status}</div>}
      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {tab === "register" && (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <strong>Cont trezorerie:</strong>
              {["5311", "5121", "5314", "5124"].map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`btn ${account === c ? "btn-primary" : ""}`}
                  onClick={() => {
                    setAccount(c);
                    setOpCurrency(c.endsWith("4") ? "EUR" : "RON");
                  }}
                >
                  {c === "5311" ? "5311 Casă LEI" : c === "5121" ? "5121 Bancă LEI" : c === "5314" ? "5314 Casă Valută" : "5124 Bancă Valută"}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                type="button"
                className="btn"
                onClick={async () => {
                  const titular = window.prompt("Titular decont cheltuieli (542):", "Salariat / Administrator");
                  if (!titular) return;
                  const avans = window.prompt("Avans primit (RON):", "0.00") ?? "0.00";
                  const expenseLines = (register?.lines ?? [])
                    .filter((l) => Number(l.plati) > 0)
                    .map((l) => ({
                      data: l.data,
                      nr_doc: l.ndp || String(l.id_nota),
                      explicatie: l.explicatie,
                      cont: l.corespondent,
                      suma: l.plati,
                    }));
                  const res = await rpc<{ html: string }>("report.expenseReportHtml", {
                    nr: `DEC-${year}-${mm}`,
                    data: toDate,
                    titular,
                    avans_primit: avans,
                    lines:
                      expenseLines.length > 0
                        ? expenseLines
                        : [{ data: toDate, nr_doc: "BON-1", explicatie: "Cheltuieli deplasare", cont: "625", suma: avans }],
                  });
                  setPrintHtml(res.html);
                }}
              >
                Decont cheltuieli (PDF)
              </button>
              <button type="button" className="btn btn-primary" onClick={handlePrintRegister}>
                Tipărire Registru (PDF)
              </button>
            </div>
          </div>

          {register && (
            <div className="card" style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
              <span>Sold inițial: <strong>{register.opening_balance} RON</strong></span>
              <span>Total încasări: <strong style={{ color: "var(--success)" }}>{register.total_incasari} RON</strong></span>
              <span>Total plăți: <strong style={{ color: "var(--danger)" }}>{register.total_plati} RON</strong></span>
              <span>Sold final: <strong>{register.closing_balance} RON</strong></span>
            </div>
          )}

          <PermissionGate perm="drpl">
            <form onSubmit={handlePostOperation} className="card" style={{ display: "grid", gap: 10 }}>
              <strong>Operațiune nouă (Chitanță, DP, DI, OP, Decont, NT)</strong>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Data</span>
                  <input className="input" type="date" value={opDate} onChange={(e) => setOpDate(e.target.value)} required />
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Sens</span>
                  <select className="input" value={opDir} onChange={(e) => setOpDir(e.target.value as "in" | "out")}>
                    <option value="in">Încasare (+)</option>
                    <option value="out">Plată (−)</option>
                  </select>
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Tip doc</span>
                  <select className="input" value={opFel} onChange={(e) => setOpFel(e.target.value)}>
                    <option value="CH">CH (Chitanță)</option>
                    <option value="DI">DI (Disp. Încasare)</option>
                    <option value="DP">DP (Disp. Plată)</option>
                    <option value="OP">OP (Ordin Plată)</option>
                    <option value="DEC">DEC (Decont)</option>
                    <option value="NT">NT (Notă transf.)</option>
                  </select>
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Nr. doc</span>
                  <input className="input" value={opNr} onChange={(e) => setOpNr(e.target.value)} required style={{ width: 90 }} />
                </label>
                <div style={{ display: "grid", gap: 3, minWidth: 200, flex: 1 }}>
                  <span>Cont corespondent</span>
                  <LookupSelect options={accounts} value={opCounterpart} onChange={setOpCounterpart} placeholder="Ex: 421, 444, 542..." />
                </div>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Valută</span>
                  <select
                    className="input"
                    value={opCurrency}
                    onChange={(e) => {
                      const c = e.target.value;
                      setOpCurrency(c);
                      const hit = currencies.find((x) => x.cod === c);
                      setOpCurs(hit?.curs_an ?? "1.0000");
                    }}
                  >
                    <option value="RON">RON</option>
                    {currencies
                      .filter((c) => c.cod !== "RON")
                      .map((c) => (
                        <option key={c.cod} value={c.cod}>
                          {c.cod} ({c.curs_an})
                        </option>
                      ))}
                  </select>
                </label>
                {opCurrency !== "RON" && (
                  <>
                    <label style={{ display: "grid", gap: 3 }}>
                      <span>Sumă {opCurrency}</span>
                      <input className="input num" value={opSumaVal} onChange={(e) => setOpSumaVal(e.target.value)} style={{ width: 95 }} />
                    </label>
                    <label style={{ display: "grid", gap: 3 }}>
                      <span>Curs</span>
                      <input className="input num" value={opCurs} onChange={(e) => setOpCurs(e.target.value)} style={{ width: 85 }} />
                    </label>
                  </>
                )}
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Sumă RON</span>
                  <input className="input num" value={opSuma} onChange={(e) => setOpSuma(e.target.value)} placeholder={opCurrency !== "RON" ? "auto" : "100.00"} style={{ width: 105 }} />
                </label>
              </div>
              <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
                <label style={{ display: "grid", gap: 3, flex: 1 }}>
                  <span>Explicație</span>
                  <input className="input" value={opExp} onChange={(e) => setOpExp(e.target.value)} placeholder="Ex: Plată salarii / Avans spre decontare / Încasare chitanță" />
                </label>
                <button type="submit" className="btn btn-primary">
                  + Înregistrează operațiune
                </button>
              </div>
            </form>
          </PermissionGate>

          <DataTable
            rows={register?.lines ?? []}
            columns={regCols}
            rowKey={(r, i) => `${r.id_nota}-${i}`}
            exportFilename={`registru-${account}-${year}-${mm}.csv`}
            emptyMessage="Nu există operațiuni în perioada selectată."
          />
        </div>
      )}

      {tab === "fx" && (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <strong>Registru Valută:</strong>
              {["5314", "5124"].map((c) => (
                <button key={c} type="button" className={`btn ${fxAccount === c ? "btn-primary" : ""}`} onClick={() => setFxAccount(c)}>
                  {c === "5314" ? "5314 Casă Valută" : "5124 Bancă Valută"}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn btn-primary"
              onClick={async () => {
                const res = await rpc<{ html: string }>("report.cashRegisterHtml", { account: fxAccount, fromDate, toDate });
                setPrintHtml(res.html);
              }}
            >
              Tipărire Registru Valută
            </button>
          </div>
          {fxRegister && (
            <div className="card" style={{ display: "flex", gap: 20, flexWrap: "wrap" }}>
              <span>Sold inițial: <strong>{fxRegister.opening_balance} RON</strong></span>
              <span>Încasări: <strong style={{ color: "var(--success)" }}>{fxRegister.total_incasari} RON</strong></span>
              <span>Plăți: <strong style={{ color: "var(--danger)" }}>{fxRegister.total_plati} RON</strong></span>
              <span>Sold final: <strong>{fxRegister.closing_balance} RON</strong></span>
            </div>
          )}
          <DataTable
            rows={fxRegister?.lines ?? []}
            columns={[
              { key: "data", header: "Data" },
              { key: "ndp", header: "Document", render: (r) => `${r.fel_d} ${r.ndp}` },
              { key: "explicatie", header: "Explicație" },
              { key: "cod_valuta", header: "Valută", align: "center" },
              { key: "curs", header: "Curs", align: "right" },
              { key: "suma_val", header: "Sumă valută", align: "right" },
              { key: "incasari", header: "Încasări RON", align: "right" },
              { key: "plati", header: "Plăți RON", align: "right" },
              { key: "sold", header: "Sold RON", align: "right", render: (r) => <strong>{r.sold}</strong> },
            ]}
            rowKey={(r, i) => `${r.id_nota}-${i}`}
            exportFilename={`registru-valuta-${fxAccount}-${year}-${mm}.csv`}
            emptyMessage="Nu există operațiuni în valută în perioada selectată."
          />
        </div>
      )}

      {tab === "decont" && (
        <div style={{ display: "grid", gap: 12 }}>
          <PermissionGate perm="drpl">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setError(null);
                try {
                  await rpc("treasury.decont.create", {
                    nr: decForm.nr,
                    data: opDate,
                    titular: decForm.titular,
                    scop: decForm.scop,
                    avans_primit: decForm.avans_primit,
                    lines: [
                      {
                        data: opDate,
                        nr_doc: decForm.line_doc,
                        explicatie: decForm.line_exp,
                        cont: decForm.line_cont,
                        suma: decForm.line_suma,
                      },
                    ],
                  });
                  setStatus(`Decont ${decForm.nr} salvat și contat (${decForm.line_cont} = 542).`);
                  setDeconturi(await rpc<typeof deconturi>("treasury.decont.list"));
                } catch (e2) {
                  setError(e2 instanceof Error ? e2.message : String(e2));
                }
              }}
              className="card"
              style={{ display: "grid", gap: 8 }}
            >
              <h3 style={{ margin: 0 }}>Decont de cheltuieli (Avansuri trezorerie 542)</h3>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(120px, 1fr))", gap: 8 }}>
                <input className="input" placeholder="Nr. decont" value={decForm.nr} onChange={(e) => setDecForm({ ...decForm, nr: e.target.value })} required />
                <input className="input" placeholder="Titular avans" value={decForm.titular} onChange={(e) => setDecForm({ ...decForm, titular: e.target.value })} required />
                <input className="input" placeholder="Scop" value={decForm.scop} onChange={(e) => setDecForm({ ...decForm, scop: e.target.value })} />
                <input className="input num" placeholder="Avans primit RON" value={decForm.avans_primit} onChange={(e) => setDecForm({ ...decForm, avans_primit: e.target.value })} />
                <input className="input" placeholder="Doc. justificativ" value={decForm.line_doc} onChange={(e) => setDecForm({ ...decForm, line_doc: e.target.value })} />
                <input className="input" placeholder="Explicație cheltuială" value={decForm.line_exp} onChange={(e) => setDecForm({ ...decForm, line_exp: e.target.value })} />
                <input className="input" placeholder="Cont (ex: 625)" value={decForm.line_cont} onChange={(e) => setDecForm({ ...decForm, line_cont: e.target.value })} />
                <input className="input num" placeholder="Sumă cheltuită" value={decForm.line_suma} onChange={(e) => setDecForm({ ...decForm, line_suma: e.target.value })} required />
              </div>
              <div>
                <button type="submit" className="btn btn-primary">Înregistrează &amp; Contează Decont (542)</button>
              </div>
            </form>
          </PermissionGate>
          <table className="data-table">
            <thead>
              <tr><th>Data</th><th>Nr</th><th>Titular</th><th>Scop</th><th style={{ textAlign: "right" }}>Avans</th><th style={{ textAlign: "right" }}>Cheltuit</th><th style={{ textAlign: "right" }}>Rest reglat</th><th>Acțiuni</th></tr>
            </thead>
            <tbody>
              {deconturi.map((d) => (
                <tr key={d.id}>
                  <td>{d.data}</td>
                  <td><strong>{d.nr}</strong></td>
                  <td>{d.titular}</td>
                  <td>{d.scop}</td>
                  <td className="num">{d.avans_primit}</td>
                  <td className="num">{d.total_cheltuit}</td>
                  <td className="num"><strong>{d.rest_de_reglat}</strong></td>
                  <td style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: "2px 8px" }}
                      onClick={async () => {
                        let parsedLines: Array<{ data: string; nr_doc: string; explicatie: string; cont?: string; suma: string }> = [];
                        try {
                          parsedLines = JSON.parse(d.lines_json);
                        } catch {
                          parsedLines = [];
                        }
                        const res = await rpc<{ html: string }>("report.expenseReportHtml", {
                          nr: d.nr,
                          data: d.data,
                          titular: d.titular,
                          scop: d.scop,
                          avans_primit: d.avans_primit,
                          lines: parsedLines,
                        });
                        setPrintHtml(res.html);
                      }}
                    >
                      Tipărire
                    </button>
                    <DeleteIconButton
                      onClick={async () => {
                        await rpc("treasury.decont.delete", { id: d.id });
                        setDeconturi(await rpc<typeof deconturi>("treasury.decont.list"));
                      }}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "fifo" && (
        <PermissionGate perm="drpl">
          <form onSubmit={handleFifoSettle} className="card" style={{ display: "grid", gap: 10, maxWidth: 760 }}>
            <h3 style={{ margin: 0 }}>Decontare automată FIFO pe facturi neachitate</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Tip partener</span>
                <select className="input" value={fifoKind} onChange={(e) => setFifoKind(e.target.value as "supplier" | "customer")}>
                  <option value="customer">Client (Încasare)</option>
                  <option value="supplier">Furnizor (Plată)</option>
                </select>
              </label>
              <div style={{ display: "grid", gap: 3, minWidth: 240, flex: 1 }}>
                <span>Partener</span>
                <LookupSelect options={partners} value={fifoPartner} onChange={setFifoPartner} placeholder="Alege partener..." />
              </div>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Sumă totală (RON)</span>
                <input className="input num" value={fifoAmount} onChange={(e) => setFifoAmount(e.target.value)} required style={{ width: 120 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Instrument</span>
                <select className="input" value={fifoInstr} onChange={(e) => setFifoInstr(e.target.value as "bank" | "cash")}>
                  <option value="bank">Bancă (5121)</option>
                  <option value="cash">Casă (5311)</option>
                </select>
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Nr. doc</span>
                <input className="input" value={fifoNr} onChange={(e) => setFifoNr(e.target.value)} required style={{ width: 110 }} />
              </label>
              <button type="submit" className="btn btn-primary" disabled={!fifoPartner}>
                Alocă FIFO
              </button>
            </div>
          </form>
        </PermissionGate>
      )}

      {tab === "unpaid" && (
        <DataTable
          rows={unpaidRows}
          columns={unpaidCols}
          rowKey={(r) => `${r.kind}-${r.id}`}
          exportFilename={`facturi-neachitate-${year}-${mm}.csv`}
          emptyMessage="Toate facturile validate sunt achitate."
        />
      )}

      {printHtml && (
        <HtmlPrintPreviewModal
          title={`Trezorerie — Cont ${account}`}
          html={printHtml}
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
}
