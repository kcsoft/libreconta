import { useCallback, useEffect, useState, type FormEvent } from "react";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

type StockTab = "stock" | "transfers" | "oi" | "manual_pv" | "import_serials" | "inventory";

interface TransferRow {
  id: number;
  nr: string;
  data: string;
  gestiune1: string;
  gestiune2: string;
  valoare: string;
  explicatie: string;
  validat: string;
}

interface VoucherRow {
  id: number;
  nr: string;
  data: string;
  gestiune: string;
  explicatie: string;
  valoare: string;
  validat: string;
}

interface OpenLotRow {
  id_u: number;
  data: string;
  cod_art: string;
  gestiune: string;
  cant_nesti: string;
  pret: string;
  tip_doc: string;
  nr_doc: string;
}

interface OiRow {
  id: number;
  nr_bon: string;
  data: string;
  gestiune: string;
  cod_art: string;
  denumire: string;
  cantitate: string;
  valoare: string;
  gestionar: string;
  stare: string;
}

interface RepriceRow {
  id: number;
  nr_pv: string;
  data: string;
  gestiune: string;
  cod_art: string;
  cantitate: string;
  pret_vechi: string;
  pret_nou: string;
  dif_adaos_378: string;
  dif_tva_4428: string;
}

interface SerialRow {
  id: number;
  cod_art: string;
  gestiune: string;
  lot: string;
  serial_no: string;
  data_intrare: string;
  data_expirare: string;
  status: string;
  nr_doc_in: string;
  nr_doc_out: string;
}

interface PhysInvRow {
  id: number;
  nr_inv: string;
  data: string;
  gestiune: string;
  cod_art: string;
  stoc_scriptic: string;
  stoc_faptic: string;
  diferenta: string;
  valoare_diferenta: string;
}

export function StockScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [tab, setTab] = useState<StockTab>("stock");

  const mm = String(month).padStart(2, "0");
  const date = `${year}-${mm}-15`;

  // Basic NIR / Consumption (`bonuri`, `bonuri_sel`, `bonuri_conta`)
  const [codArt, setCodArt] = useState("FAINA");
  const [gestiune, setGestiune] = useState("MP");
  const [balance, setBalance] = useState<{ quantity: string; total_value: string; avg_cost: string } | null>(null);
  const [openLots, setOpenLots] = useState<OpenLotRow[]>([]);
  const [vouchers, setVouchers] = useState<VoucherRow[]>([]);
  const [qty, setQty] = useState("10");
  const [pret, setPret] = useState("5.00");
  const [nrDoc, setNrDoc] = useState("DOC-1");
  const [contChe, setContChe] = useState("601");
  const [contStoc, setContStoc] = useState("301");

  // Transfers
  const [transfers, setTransfers] = useState<TransferRow[]>([]);
  const [trNr, setTrNr] = useState("TR-1");
  const [trFrom, setTrFrom] = useState("MP");
  const [trTo, setTrTo] = useState("PF");
  const [trArt, setTrArt] = useState("FAINA");
  const [trQty, setTrQty] = useState("5");
  const [trExp, setTrExp] = useState("");

  // OI (`bonuri_oi`)
  const [oiRows, setOiRows] = useState<OiRow[]>([]);
  const [oiNr, setOiNr] = useState("OI-1");
  const [oiArt, setOiArt] = useState("SCULA");
  const [oiDen, setOiDen] = useState("Trusă scule");
  const [oiGest, setOiGest] = useState("MP");
  const [oiQty, setOiQty] = useState("1");
  const [oiResp, setOiResp] = useState("Popescu Ion");

  // Manual discharge + PV repricing + Merge (`stoc_desc`, `pv_pv`, `s_special`)
  const [pvRows, setPvRows] = useState<RepriceRow[]>([]);
  const [pvNr, setPvNr] = useState("PV-1");
  const [pvOld, setPvOld] = useState("10.00");
  const [pvNew, setPvNew] = useState("12.00");
  const [mergeFrom, setMergeFrom] = useState("");
  const [mergeTo, setMergeTo] = useState("");

  // Import CSV & Serials (`preluare`, `import_xls`, `loturi`, `serii`)
  const [importText, setImportText] = useState("cod_art,gestiune,cantitate,pret,lot\nFAINA,MP,50,4.50,LOT-A");
  const [serials, setSerials] = useState<SerialRow[]>([]);
  const [serNo, setSerNo] = useState("SN-001");
  const [serLot, setSerLot] = useState("LOT-1");
  const [serExp, setSerExp] = useState("");

  // Physical Inventory (`s_inventar`, `s_reglari`)
  const [invRows, setInvRows] = useState<PhysInvRow[]>([]);
  const [invNr, setInvNr] = useState("INV-1");
  const [invFaptic, setInvFaptic] = useState("10");

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [printHtml, setPrintHtml] = useState<{ title: string; html: string } | null>(null);

  const loadTabData = useCallback(async () => {
    if (!activeCompany) return;
    if (tab === "stock") {
      setVouchers(await rpc<VoucherRow[]>("stock.consume.list"));
    } else if (tab === "transfers") {
      setTransfers(await rpc<TransferRow[]>("stock.transfer.list"));
    } else if (tab === "oi") {
      setOiRows(await rpc<OiRow[]>("stock.oi.list"));
    } else if (tab === "manual_pv") {
      setPvRows(await rpc<RepriceRow[]>("stock.reprice.list"));
    } else if (tab === "import_serials") {
      setSerials(await rpc<SerialRow[]>("stock.serial.list"));
    } else if (tab === "inventory") {
      setInvRows(await rpc<PhysInvRow[]>("stock.inventory.list"));
    }
  }, [activeCompany, tab, rpc]);

  useEffect(() => {
    loadTabData();
  }, [loadTabData]);

  async function checkBalanceAndLots() {
    setErr(null);
    try {
      const [bal, lots] = await Promise.all([
        rpc<{ quantity: string; total_value: string; avg_cost: string }>("stock.balance", { cod_art: codArt, gestiune }),
        rpc<OpenLotRow[]>("stock.openLots", { cod_art: codArt, gestiune }),
      ]);
      setBalance(bal);
      setOpenLots(lots);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function handleReceive(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{ id_u: number }>("stock.receive", {
        doc_id: Date.now() % 100000,
        data: date,
        cod_art: codArt,
        gestiune,
        cantitate: qty,
        pret,
        nr_doc: nrDoc,
      });
      setMsg(`NIR recepționat (lot #${res.id_u}): ${qty} x ${pret} RON`);
      await checkBalanceAndLots();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleConsume() {
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{ voucher: { nr: string; valoare: string } }>("stock.consume", {
        nr: nrDoc,
        data: date,
        gestiune,
        method: "FIFO",
        lines: [{ cod_art: codArt, denumire: codArt, cantitate: qty, cont_che: contChe, cont_stoc: contStoc }],
      });
      setMsg(`Bon consum ${res.voucher.nr} validat — Cost: ${res.voucher.valoare} RON (${contChe} = ${contStoc})`);
      await checkBalanceAndLots();
      await loadTabData();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleTransfer(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{ id: number; nr: string; total_value: string }>("stock.transfer", {
        nr: trNr,
        data: date,
        from_warehouse: trFrom,
        to_warehouse: trTo,
        explicatie: trExp || undefined,
        lines: [{ cod_art: trArt, cantitate: trQty }],
      });
      setMsg(`Transfer ${res.nr} validat (${trFrom} → ${trTo}): ${res.total_value} RON`);
      await loadTabData();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {[
          ["stock", "NIR & Bonuri Consum"],
          ["transfers", "Transferuri"],
          ["oi", "Obiecte Inventar (303/603)"],
          ["manual_pv", "Desc. Manuală & PV Preț"],
          ["import_serials", "Import CSV & Loturi/Serii"],
          ["inventory", "Inventariere & Reglări"],
        ].map(([k, lbl]) => (
          <button key={k} className={`btn ${tab === k ? "btn-primary" : ""}`} onClick={() => setTab(k as StockTab)}>
            {lbl}
          </button>
        ))}
      </div>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      {tab === "stock" && (
        <div style={{ display: "grid", gap: 12 }}>
          <form onSubmit={handleReceive} className="card" style={{ display: "grid", gap: 10 }}>
            <h3 style={{ margin: 0 }}>Stocuri, Recepții (NIR) &amp; Bonuri de Consum (cu contare)</h3>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Cod articol</span>
                <input className="input" value={codArt} onChange={(e) => setCodArt(e.target.value)} required style={{ width: 120 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Gestiune</span>
                <input className="input" value={gestiune} onChange={(e) => setGestiune(e.target.value)} required style={{ width: 90 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Cantitate</span>
                <input className="input num" value={qty} onChange={(e) => setQty(e.target.value)} required style={{ width: 85 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Preț (NIR)</span>
                <input className="input num" value={pret} onChange={(e) => setPret(e.target.value)} style={{ width: 90 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Nr. Doc</span>
                <input className="input" value={nrDoc} onChange={(e) => setNrDoc(e.target.value)} style={{ width: 100 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Cont chelt.</span>
                <input className="input" value={contChe} onChange={(e) => setContChe(e.target.value)} style={{ width: 70 }} />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Cont stoc</span>
                <input className="input" value={contStoc} onChange={(e) => setContStoc(e.target.value)} style={{ width: 70 }} />
              </label>
            </div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="btn" onClick={checkBalanceAndLots}>
                Verifică stoc &amp; loturi deschise
              </button>
              <PermissionGate perm="dra">
                <button type="submit" className="btn btn-primary">
                  + Recepție NIR
                </button>
              </PermissionGate>
              <PermissionGate perm="drval">
                <button type="button" className="btn" onClick={handleConsume}>
                  − Bon de consum ({contChe}={contStoc})
                </button>
              </PermissionGate>
            </div>
          </form>

          {balance && (
            <div className="card">
              <strong>Sold stoc {codArt} ({gestiune}):</strong> Cantitate: <strong>{balance.quantity}</strong> | Valoare: <strong>{balance.total_value} RON</strong> | CMP: <strong>{balance.avg_cost} RON</strong>
            </div>
          )}

          {openLots.length > 0 && (
            <DataTable
              rows={openLots}
              columns={[
                { key: "id_u", header: "Lot #", align: "right" },
                { key: "data", header: "Data" },
                { key: "tip_doc", header: "Tip" },
                { key: "nr_doc", header: "Nr. doc" },
                { key: "cant_nesti", header: "Disponibil", align: "right" },
                { key: "pret", header: "Preț unit.", align: "right" },
              ]}
              rowKey={(r) => r.id_u}
            />
          )}

          <DataTable
            rows={vouchers}
            columns={[
              { key: "data", header: "Data" },
              { key: "nr", header: "Nr. Bon", render: (r) => <strong>{r.nr}</strong> },
              { key: "gestiune", header: "Gestiune" },
              { key: "valoare", header: "Valoare", align: "right" },
              { key: "validat", header: "Stare", render: (r) => (r.validat === "V" ? "Validat" : "Devalidat") },
              {
                key: "_actions",
                header: "Acțiuni",
                render: (r) => (
                  <div style={{ display: "flex", gap: 4 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: "2px 8px" }}
                      onClick={async () => {
                        const res = await rpc<{ html: string }>("report.consumptionVoucherHtml", {
                          nr_doc: r.nr,
                          data: r.data,
                          gestiune: r.gestiune,
                        });
                        setPrintHtml({ title: `Bon de consum ${r.nr}`, html: res.html });
                      }}
                    >
                      Tipărire
                    </button>
                    {r.validat === "V" && (
                      <PermissionGate perm="drdeval">
                        <button
                          type="button"
                          className="btn"
                          style={{ padding: "2px 8px", color: "var(--danger)" }}
                          onClick={async () => {
                            await rpc("stock.consume.unvalidate", { voucher_id: r.id });
                            await loadTabData();
                          }}
                        >
                          Devalidează
                        </button>
                      </PermissionGate>
                    )}
                  </div>
                ),
              },
            ]}
            rowKey={(r) => r.id}
            exportFilename={`bonuri-consum-${year}-${mm}.csv`}
          />
        </div>
      )}

      {tab === "transfers" && (
        <div style={{ display: "grid", gap: 12 }}>
          <PermissionGate perm="drval">
            <form onSubmit={handleTransfer} className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
              <label style={{ display: "grid", gap: 3 }}><span>Nr.</span><input className="input" value={trNr} onChange={(e) => setTrNr(e.target.value)} required style={{ width: 90 }} /></label>
              <label style={{ display: "grid", gap: 3 }}><span>Din</span><input className="input" value={trFrom} onChange={(e) => setTrFrom(e.target.value)} required style={{ width: 85 }} /></label>
              <label style={{ display: "grid", gap: 3 }}><span>În</span><input className="input" value={trTo} onChange={(e) => setTrTo(e.target.value)} required style={{ width: 85 }} /></label>
              <label style={{ display: "grid", gap: 3 }}><span>Articol</span><input className="input" value={trArt} onChange={(e) => setTrArt(e.target.value)} required style={{ width: 110 }} /></label>
              <label style={{ display: "grid", gap: 3 }}><span>Cant.</span><input className="input num" value={trQty} onChange={(e) => setTrQty(e.target.value)} required style={{ width: 80 }} /></label>
              <label style={{ display: "grid", gap: 3, flex: 1 }}><span>Explicație</span><input className="input" value={trExp} onChange={(e) => setTrExp(e.target.value)} /></label>
              <button type="submit" className="btn btn-primary">+ Transfer</button>
            </form>
          </PermissionGate>
          <DataTable
            rows={transfers}
            columns={[
              { key: "data", header: "Data" },
              { key: "nr", header: "Nr." },
              { key: "gestiune1", header: "Din" },
              { key: "gestiune2", header: "În" },
              { key: "valoare", header: "Valoare", align: "right" },
              { key: "validat", header: "Stare" },
              {
                key: "_actions",
                header: "Acțiuni",
                render: (r) => (
                  <div style={{ display: "flex", gap: 4 }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: "2px 8px" }}
                      onClick={async () => {
                        const res = await rpc<{ html: string }>("report.transferNoteHtml", { id: r.id });
                        setPrintHtml({ title: `Notă de transfer ${r.nr}`, html: res.html });
                      }}
                    >
                      Tipărire
                    </button>
                    {r.validat === "V" && (
                      <button
                        type="button"
                        className="btn"
                        style={{ padding: "2px 8px", color: "var(--danger)" }}
                        onClick={async () => {
                          await rpc("stock.transfer.unvalidate", { id: r.id });
                          await loadTabData();
                        }}
                      >
                        Devalidează
                      </button>
                    )}
                  </div>
                ),
              },
            ]}
            rowKey={(r) => r.id}
            exportFilename={`transferuri-${year}-${mm}.csv`}
          />
        </div>
      )}

      {tab === "oi" && (
        <div style={{ display: "grid", gap: 12 }}>
          <PermissionGate perm="drval">
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setErr(null);
                try {
                  const res = await rpc<OiRow>("stock.oi.putIntoUse", {
                    nr_bon: oiNr,
                    data: date,
                    gestiune: oiGest,
                    cod_art: oiArt,
                    denumire: oiDen,
                    cantitate: oiQty,
                    gestionar: oiResp,
                  });
                  setMsg(`Obiect inventar ${res.nr_bon} dat în folosință (603=303, 8035): ${res.valoare} RON.`);
                  await loadTabData();
                } catch (e2) {
                  setErr(e2 instanceof Error ? e2.message : String(e2));
                }
              }}
              className="card"
              style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
            >
              <label style={{ display: "grid", gap: 3 }}><span>Nr. bon</span><input className="input" value={oiNr} onChange={(e) => setOiNr(e.target.value)} style={{ width: 85 }} /></label>
              <label style={{ display: "grid", gap: 3 }}><span>Cod</span><input className="input" value={oiArt} onChange={(e) => setOiArt(e.target.value)} style={{ width: 100 }} /></label>
              <label style={{ display: "grid", gap: 3, flex: 1 }}><span>Denumire</span><input className="input" value={oiDen} onChange={(e) => setOiDen(e.target.value)} /></label>
              <label style={{ display: "grid", gap: 3 }}><span>Gest.</span><input className="input" value={oiGest} onChange={(e) => setOiGest(e.target.value)} style={{ width: 75 }} /></label>
              <label style={{ display: "grid", gap: 3 }}><span>Cant.</span><input className="input num" value={oiQty} onChange={(e) => setOiQty(e.target.value)} style={{ width: 70 }} /></label>
              <label style={{ display: "grid", gap: 3 }}><span>Gestionar</span><input className="input" value={oiResp} onChange={(e) => setOiResp(e.target.value)} style={{ width: 130 }} /></label>
              <button type="submit" className="btn btn-primary">+ Dare în folosință</button>
            </form>
          </PermissionGate>
          <DataTable
            rows={oiRows}
            columns={[
              { key: "data", header: "Data" },
              { key: "nr_bon", header: "Nr. Bon" },
              { key: "cod_art", header: "Cod" },
              { key: "denumire", header: "Denumire" },
              { key: "cantitate", header: "Cant.", align: "right" },
              { key: "valoare", header: "Valoare", align: "right" },
              { key: "gestionar", header: "Gestionar" },
              { key: "stare", header: "Stare" },
              {
                key: "_actions",
                header: "Acțiuni",
                render: (r) =>
                  r.stare === "IN_FOLOSINTA" ? (
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: "2px 8px" }}
                      onClick={async () => {
                        await rpc("stock.oi.scrap", { id: r.id });
                        await loadTabData();
                      }}
                    >
                      Casare
                    </button>
                  ) : null,
              },
            ]}
            rowKey={(r) => r.id}
            exportFilename="obiecte-inventar.csv"
          />
        </div>
      )}

      {tab === "manual_pv" && (
        <div style={{ display: "grid", gap: 12 }}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setErr(null);
              try {
                const res = await rpc<RepriceRow>("stock.reprice.create", {
                  nr_pv: pvNr,
                  data: date,
                  gestiune,
                  cod_art: codArt,
                  cantitate: qty,
                  pret_vechi: pvOld,
                  pret_nou: pvNew,
                });
                setMsg(`PV schimbare preț ${res.nr_pv}: dif. 378 = ${res.dif_adaos_378}, dif. 4428 = ${res.dif_tva_4428}`);
                await loadTabData();
              } catch (e2) {
                setErr(e2 instanceof Error ? e2.message : String(e2));
              }
            }}
            className="card"
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
          >
            <strong>PV schimbare preț vânzare (378 / 4428):</strong>
            <input className="input" value={pvNr} onChange={(e) => setPvNr(e.target.value)} placeholder="Nr. PV" style={{ width: 85 }} />
            <input className="input" value={codArt} onChange={(e) => setCodArt(e.target.value)} placeholder="Cod" style={{ width: 100 }} />
            <input className="input num" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Cant." style={{ width: 75 }} />
            <input className="input num" value={pvOld} onChange={(e) => setPvOld(e.target.value)} placeholder="Preț vechi" style={{ width: 90 }} />
            <input className="input num" value={pvNew} onChange={(e) => setPvNew(e.target.value)} placeholder="Preț nou" style={{ width: 90 }} />
            <button type="submit" className="btn btn-primary">+ Generează PV</button>
          </form>

          <div className="card" style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <strong>Operații speciale (Comasare cod articol `s_special`):</strong>
            <input className="input" value={mergeFrom} onChange={(e) => setMergeFrom(e.target.value)} placeholder="Din cod" style={{ width: 110 }} />
            <span>→</span>
            <input className="input" value={mergeTo} onChange={(e) => setMergeTo(e.target.value)} placeholder="În cod" style={{ width: 110 }} />
            <button
              type="button"
              className="btn"
              onClick={async () => {
                setErr(null);
                try {
                  const res = await rpc<{ updated_rows: number }>("stock.special.mergeItem", { from_cod: mergeFrom, to_cod: mergeTo });
                  setMsg(`Comasare finalizată: ${res.updated_rows} mișcări actualizate.`);
                } catch (e) {
                  setErr(e instanceof Error ? e.message : String(e));
                }
              }}
            >
              Comasează
            </button>
          </div>

          <DataTable
            rows={pvRows}
            columns={[
              { key: "data", header: "Data" },
              { key: "nr_pv", header: "Nr. PV" },
              { key: "cod_art", header: "Cod" },
              { key: "cantitate", header: "Cant.", align: "right" },
              { key: "pret_vechi", header: "Preț vechi", align: "right" },
              { key: "pret_nou", header: "Preț nou", align: "right" },
              { key: "dif_adaos_378", header: "Dif. 378", align: "right" },
              { key: "dif_tva_4428", header: "Dif. 4428", align: "right" },
              {
                key: "_print",
                header: "Print",
                render: (r) => (
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "2px 8px" }}
                    onClick={async () => {
                      const res = await rpc<{ html: string }>("report.repricingPvHtml", { id: r.id });
                      setPrintHtml({ title: `PV schimbare preț ${r.nr_pv}`, html: res.html });
                    }}
                  >
                    Tipărire
                  </button>
                ),
              },
            ]}
            rowKey={(r) => r.id}
            exportFilename="pv-schimbare-pret.csv"
          />
        </div>
      )}

      {tab === "import_serials" && (
        <div style={{ display: "grid", gap: 12 }}>
          <div className="card" style={{ display: "grid", gap: 8 }}>
            <strong>Preluare / Import stocuri din CSV / TXT (`preluare` / `import_xls`)</strong>
            <textarea className="input" rows={4} value={importText} onChange={(e) => setImportText(e.target.value)} />
            <div>
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  const res = await rpc<{ imported: number; skipped: number }>("stock.importText", { data: date, text: importText });
                  setMsg(`Import stocuri finalizat: ${res.imported} linii importate, ${res.skipped} omise.`);
                }}
              >
                Importă stocuri
              </button>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              await rpc("stock.serial.record", {
                cod_art: codArt,
                gestiune,
                lot: serLot,
                serial_no: serNo,
                data_intrare: date,
                data_expirare: serExp,
                nr_doc_in: nrDoc,
              });
              setMsg(`Serie '${serNo}' (lot ${serLot}) înregistrată.`);
              await loadTabData();
            }}
            className="card"
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
          >
            <strong>Loturi &amp; Serii:</strong>
            <input className="input" value={codArt} onChange={(e) => setCodArt(e.target.value)} placeholder="Articol" style={{ width: 100 }} />
            <input className="input" value={serLot} onChange={(e) => setSerLot(e.target.value)} placeholder="Lot" style={{ width: 95 }} />
            <input className="input" value={serNo} onChange={(e) => setSerNo(e.target.value)} placeholder="Nr. serie" required style={{ width: 110 }} />
            <input className="input" type="date" value={serExp} onChange={(e) => setSerExp(e.target.value)} title="Data expirare" />
            <button type="submit" className="btn btn-primary">+ Înregistrează serie</button>
          </form>

          <DataTable
            rows={serials}
            columns={[
              { key: "cod_art", header: "Articol" },
              { key: "gestiune", header: "Gestiune" },
              { key: "lot", header: "Lot" },
              { key: "serial_no", header: "Serie", render: (r) => <strong>{r.serial_no}</strong> },
              { key: "data_intrare", header: "Intrare" },
              { key: "data_expirare", header: "Expirare" },
              { key: "status", header: "Stare" },
              {
                key: "_actions",
                header: "Acțiuni",
                render: (r) =>
                  r.status === "IN_STOC" ? (
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: "2px 8px" }}
                      onClick={async () => {
                        await rpc("stock.serial.issue", { id: r.id, nr_doc_out: nrDoc });
                        await loadTabData();
                      }}
                    >
                      Ieșire serie
                    </button>
                  ) : null,
              },
            ]}
            rowKey={(r) => r.id}
            exportFilename="loturi-serii.csv"
          />
        </div>
      )}

      {tab === "inventory" && (
        <div style={{ display: "grid", gap: 12 }}>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setErr(null);
              try {
                const res = await rpc<PhysInvRow>("stock.inventory.record", {
                  nr_inv: invNr,
                  data: date,
                  gestiune,
                  cod_art: codArt,
                  stoc_faptic: invFaptic,
                  pret_unitar: pret,
                });
                setMsg(`Inventar ${res.nr_inv}: scriptic ${res.stoc_scriptic} vs faptic ${res.stoc_faptic} → dif. ${res.diferenta} (${res.valoare_diferenta} RON).`);
                await loadTabData();
              } catch (e2) {
                setErr(e2 instanceof Error ? e2.message : String(e2));
              }
            }}
            className="card"
            style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}
          >
            <label style={{ display: "grid", gap: 3 }}><span>Nr. Inventar</span><input className="input" value={invNr} onChange={(e) => setInvNr(e.target.value)} style={{ width: 95 }} /></label>
            <label style={{ display: "grid", gap: 3 }}><span>Gestiune</span><input className="input" value={gestiune} onChange={(e) => setGestiune(e.target.value)} style={{ width: 85 }} /></label>
            <label style={{ display: "grid", gap: 3 }}><span>Articol</span><input className="input" value={codArt} onChange={(e) => setCodArt(e.target.value)} style={{ width: 110 }} /></label>
            <label style={{ display: "grid", gap: 3 }}><span>Stoc faptic</span><input className="input num" value={invFaptic} onChange={(e) => setInvFaptic(e.target.value)} style={{ width: 90 }} /></label>
            <button type="submit" className="btn btn-primary">+ Înregistrează diferență inventar</button>
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const res = await rpc<{ deltas: unknown[] }>("stock.recalculate", { cod_art: codArt, gestiune, method: "FIFO" });
                setMsg(`Reglare / Recalculare FIFO (${codArt}): ${res.deltas.length} modificări.`);
              }}
            >
              Reglare stoc FIFO
            </button>
            <button
              type="button"
              className="btn"
              onClick={async () => {
                const res = await rpc<{ html: string }>("report.physicalInventoryHtml", {
                  data: date,
                  gestiune: gestiune || undefined,
                });
                setPrintHtml({ title: `Listă inventariere ${date}`, html: res.html });
              }}
            >
              Tipărire Listă Inventariere
            </button>
          </form>

          <DataTable
            rows={invRows}
            columns={[
              { key: "data", header: "Data" },
              { key: "nr_inv", header: "Nr. Inv." },
              { key: "gestiune", header: "Gestiune" },
              { key: "cod_art", header: "Cod" },
              { key: "stoc_scriptic", header: "Scriptic", align: "right" },
              { key: "stoc_faptic", header: "Faptic", align: "right" },
              { key: "diferenta", header: "Diferență", align: "right", render: (r) => <strong>{r.diferenta}</strong> },
              { key: "valoare_diferenta", header: "Val. dif. (RON)", align: "right" },
            ]}
            rowKey={(r) => r.id}
            exportFilename={`inventariere-${year}-${mm}.csv`}
          />
        </div>
      )}

      {printHtml && (
        <HtmlPrintPreviewModal
          title={printHtml.title}
          html={printHtml.html}
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
}
