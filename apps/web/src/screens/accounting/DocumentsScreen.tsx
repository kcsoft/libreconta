import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { DocumentValidationBar } from "../../components/DocumentValidationBar";
import { HtmlPrintPreviewModal, XmlPreviewModal } from "../../components/HtmlPrintPreview";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface DocRow {
  id_intrare?: number;
  id_iesire?: number;
  nr_intrare?: string;
  nr_iesire?: string;
  cod: string;
  denumire: string;
  data: string;
  scadent: string;
  baza_tva: string;
  tva: string;
  total: string;
  neachitat: string;
  cod_valuta: string;
  validat: string;
  tvai: number;
  doc_kind?: string;
  taxare_inversa?: number;
  delivery_address?: string;
  delegate_name?: string;
  vehicle_no?: string;
  agent_cod?: string;
}

interface LineDraft {
  cod: string;
  denumire: string;
  gestiune: string;
  um: string;
  cantitate: string;
  pret_unita: string;
  discount_pct: string;
  tva_art: string;
  cont: string;
  nedeductibil: boolean;
}

interface ItemMasterRow {
  cod: string;
  denumire: string;
  um: string;
  tva: string;
  pret_vanz: string;
  cod_bare?: number;
}

interface WarehouseRow {
  cod: string;
  denumire: string;
}

interface DeliveryAddressRow {
  id: number;
  client_cod: string;
  denumire: string;
  adresa: string;
  localitate: string;
  judet: string;
}

interface SettlementHistoryRow {
  data: string;
  ndp: string;
  cont_d: string;
  cont_c: string;
  suma: string;
  explicatie: string;
}

function addDays(isoDate: string, days: number): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function monthRange(year: number, month: number) {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return { fromDate: `${year}-${mm}-01`, toDate: `${year}-${mm}-${String(lastDay).padStart(2, "0")}` };
}

export function DocumentsScreen({ kind }: { kind: "purchase" | "sale" }) {
  const { activeCompany, year, month, rpc } = useSession();
  const isPurch = kind === "purchase";
  const [rows, setRows] = useState<DocRow[]>([]);
  const [partners, setPartners] = useState<LookupOption[]>([]);
  const [partnersZs, setPartnersZs] = useState<Record<string, number>>({});
  const [items, setItems] = useState<ItemMasterRow[]>([]);
  const [warehouses, setWarehouses] = useState<WarehouseRow[]>([]);
  const [agents, setAgents] = useState<Array<{ cod: string; nume: string }>>([]);
  const [vehicles, setVehicles] = useState<Array<{ nr_inmatr: string; sofer?: string }>>([]);
  const [deliveryAddresses, setDeliveryAddresses] = useState<DeliveryAddressRow[]>([]);
  const [inStockSerials, setInStockSerials] = useState<Array<{ id: number; cod_art: string; lot: string; serial_no: string; gestiune: string }>>([]);
  const [barcodeScan, setBarcodeScan] = useState("");
  const [selectedSerialId, setSelectedSerialId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  // Create / Edit form state
  const [showNew, setShowNew] = useState(false);
  const [editingDocId, setEditingDocId] = useState<number | null>(null);
  const [nrDoc, setNrDoc] = useState("");
  const [docKind, setDocKind] = useState("FACTURA");
  const [partnerCod, setPartnerCod] = useState("");
  const [data, setData] = useState(() => `${year}-${String(month).padStart(2, "0")}-15`);
  const [scadent, setScadent] = useState(() => `${year}-${String(month).padStart(2, "0")}-15`);
  const [tvai, setTvai] = useState(false);
  const [taxareInversa, setTaxareInversa] = useState(false);
  const [agentCod, setAgentCod] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [delegateName, setDelegateName] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [valuta, setValuta] = useState("RON");
  const [curs, setCurs] = useState("1.0000");
  const [lines, setLines] = useState<LineDraft[]>([
    {
      cod: "SRV",
      denumire: isPurch ? "Servicii / Mărfuri" : "Servicii prestate",
      gestiune: "",
      um: "BUC",
      cantitate: "1",
      pret_unita: "1000.00",
      discount_pct: "0",
      tva_art: "21",
      cont: isPurch ? "628" : "704",
      nedeductibil: false,
    },
  ]);

  // Settlement history modal state
  const [historyModal, setHistoryModal] = useState<{
    nr: string;
    total: string;
    neachitat: string;
    rows: SettlementHistoryRow[];
  } | null>(null);

  // Quick-create partner modal state
  const [showNewPartner, setShowNewPartner] = useState(false);
  const [newPartnerName, setNewPartnerName] = useState("");
  const [newPartnerCui, setNewPartnerCui] = useState("");
  const [newPartnerIban, setNewPartnerIban] = useState("");
  const [newPartnerTara, setNewPartnerTara] = useState("RO");
  const [newPartnerZs, setNewPartnerZs] = useState("30");
  const [newPartnerTva, setNewPartnerTva] = useState(true);
  const [newPartnerError, setNewPartnerError] = useState<string | null>(null);
  const [newPartnerBusy, setNewPartnerBusy] = useState(false);

  // Settlement modal state
  const [settleDoc, setSettleDoc] = useState<DocRow | null>(null);
  const [settleKind, setSettleKind] = useState<"bank" | "cash">("bank");
  const [settleNr, setSettleNr] = useState("OP-1");
  const [settleDate, setSettleDate] = useState(() => `${year}-${String(month).padStart(2, "0")}-20`);
  const [settleAmount, setSettleAmount] = useState("");
  const [settleCurs, setSettleCurs] = useState("");

  // e-Factura XML modal
  const [efactXml, setEfactXml] = useState<{ nr: string; xml: string } | null>(null);
  const [printHtml, setPrintHtml] = useState<{ title: string; html: string } | null>(null);

  const load = useCallback(async () => {
    if (!activeCompany) return;
    setError(null);
    const { fromDate, toDate } = monthRange(year, month);
    try {
      const [docs, pList, itList, whList, agList] = await Promise.all([
        rpc<DocRow[]>(isPurch ? "purchase.list" : "sale.list", { fromDate, toDate }),
        rpc<Array<{ cod: string; denumire: string; cod_fiscal: string; zs?: number }>>(
          isPurch ? "supplier.list" : "customer.list"
        ),
        rpc<ItemMasterRow[]>("item.list"),
        rpc<WarehouseRow[]>("warehouse.list"),
        rpc<Array<{ cod: string; nume: string }>>("masterExt.catalog.list", { kind: "agenti" }).catch(() => []),
      ]);
      setRows(docs);
      setPartners(pList.map((p) => ({ value: p.cod, label: p.denumire, sublabel: p.cod_fiscal })));
      const zsMap: Record<string, number> = {};
      for (const p of pList) zsMap[p.cod] = Number(p.zs ?? 0);
      setPartnersZs(zsMap);
      setItems(itList);
      setWarehouses(whList);
      setAgents(agList);
      if (!isPurch) {
        const [adrList, vehList, serList] = await Promise.all([
          rpc<DeliveryAddressRow[]>("masterExt.deliveryAddresses.list").catch(() => []),
          rpc<Array<{ nr_inmatr: string; sofer?: string }>>("masterExt.catalog.list", { kind: "masini" }).catch(
            () => []
          ),
          rpc<Array<{ id: number; cod_art: string; lot: string; serial_no: string; gestiune: string }>>("stock.serial.list", {
            status: "IN_STOC",
          }).catch(() => []),
        ]);
        setDeliveryAddresses(adrList);
        setVehicles(vehList);
        setInStockSerials(serList);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [activeCompany, isPurch, year, month, rpc]);

  const itemOptions = useMemo<LookupOption[]>(
    () =>
      items.map((i) => ({
        value: i.cod,
        label: `${i.cod} — ${i.denumire}`,
        sublabel: i.um ? `${i.um}${Number(i.pret_vanz) > 0 ? ` · ${i.pret_vanz} RON` : ""}` : undefined,
      })),
    [items]
  );

  const clientDeliveryAddresses = useMemo(
    () => deliveryAddresses.filter((a) => !partnerCod || a.client_cod === partnerCod),
    [deliveryAddresses, partnerCod]
  );

  useEffect(() => {
    const defDate = `${year}-${String(month).padStart(2, "0")}-15`;
    setData(defDate);
    setScadent(defDate);
    setSettleDate(`${year}-${String(month).padStart(2, "0")}-20`);
    load();
  }, [load, year, month]);

  async function handleQuickCreatePartner(e: FormEvent) {
    e.preventDefault();
    setNewPartnerError(null);
    setNewPartnerBusy(true);
    try {
      const created = await rpc<{ cod: string; denumire: string; cod_fiscal: string }>(
        isPurch ? "supplier.create" : "customer.create",
        {
          denumire: newPartnerName.trim(),
          cod_fiscal: newPartnerCui.trim(),
          cont_banca: newPartnerIban.trim(),
          tara: newPartnerTara.trim().toUpperCase() || "RO",
          zs: Number(newPartnerZs) || 0,
          is_tva: newPartnerTva,
        }
      );
      setPartners((prev) => [
        ...prev,
        { value: created.cod, label: created.denumire, sublabel: created.cod_fiscal },
      ]);
      setPartnerCod(created.cod);
      setNewPartnerName("");
      setNewPartnerCui("");
      setNewPartnerIban("");
      setNewPartnerTara("RO");
      setNewPartnerZs("30");
      setNewPartnerTva(true);
      setShowNewPartner(false);
    } catch (err) {
      setNewPartnerError(err instanceof Error ? err.message : String(err));
    } finally {
      setNewPartnerBusy(false);
    }
  }

  function resetDocForm() {
    const defDate = `${year}-${String(month).padStart(2, "0")}-15`;
    setEditingDocId(null);
    setNrDoc("");
    setDocKind("FACTURA");
    setPartnerCod("");
    setData(defDate);
    setScadent(defDate);
    setTvai(false);
    setTaxareInversa(false);
    setAgentCod("");
    setDeliveryAddress("");
    setDelegateName("");
    setVehicleNo("");
    setValuta("RON");
    setCurs("1.0000");
    setLines([
      {
        cod: "SRV",
        denumire: isPurch ? "Servicii / Mărfuri" : "Servicii prestate",
        gestiune: "",
        um: "BUC",
        cantitate: "1",
        pret_unita: "1000.00",
        discount_pct: "0",
        tva_art: "21",
        cont: isPurch ? "628" : "704",
        nedeductibil: false,
      },
    ]);
    setShowNew(false);
  }

  async function handleStartEditDoc(doc: DocRow) {
    const id = isPurch ? doc.id_intrare! : doc.id_iesire!;
    setError(null);
    try {
      const res = await rpc<{ header: DocRow & { curs_micro?: number }; lines: Array<Record<string, unknown>> } | null>(
        isPurch ? "purchase.get" : "sale.get",
        isPurch ? { id_intrare: id } : { id_iesire: id }
      );
      if (!res) return;
      setEditingDocId(id);
      setNrDoc(isPurch ? (res.header.nr_intrare ?? "") : (res.header.nr_iesire ?? ""));
      setDocKind(res.header.doc_kind || "FACTURA");
      setPartnerCod(res.header.cod);
      setData(res.header.data);
      setScadent(res.header.scadent || res.header.data);
      setTvai(Boolean(res.header.tvai));
      setTaxareInversa(Boolean(res.header.taxare_inversa));
      setAgentCod(res.header.agent_cod || "");
      setDeliveryAddress(res.header.delivery_address || "");
      setDelegateName(res.header.delegate_name || "");
      setVehicleNo(res.header.vehicle_no || "");
      setValuta(res.header.cod_valuta || "RON");
      setCurs(res.header.curs_micro ? (res.header.curs_micro / 10000).toFixed(4) : "1.0000");
      setLines(
        res.lines.length > 0
          ? res.lines.map((l) => ({
              cod: String(l.cod || "SRV"),
              denumire: String(l.denumire || ""),
              gestiune: String(l.gestiune || ""),
              um: String(l.um || "BUC"),
              cantitate: String(l.cantitate ?? "1"),
              pret_unita: String(l.pret_unita ?? "0.00"),
              discount_pct: String(l.discount_pct ?? "0"),
              tva_art: String(Math.round(Number(l.tva_art ?? 21))),
              cont: String(l.cont || (isPurch ? "628" : "704")),
              nedeductibil: Boolean(l.nedeductibil),
            }))
          : [
              {
                cod: "SRV",
                denumire: "",
                gestiune: "",
                um: "BUC",
                cantitate: "1",
                pret_unita: "0.00",
                discount_pct: "0",
                tva_art: "21",
                cont: isPurch ? "628" : "704",
                nedeductibil: false,
              },
            ]
      );
      setShowNew(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleDeleteDoc(doc: DocRow) {
    const id = isPurch ? doc.id_intrare! : doc.id_iesire!;
    const nr = isPurch ? doc.nr_intrare : doc.nr_iesire;
    if (!window.confirm(`Ștergeți factura ${nr} (${doc.denumire})?`)) return;
    setError(null);
    try {
      if (isPurch) {
        await rpc("purchase.delete", { id_intrare: id });
      } else {
        await rpc("sale.delete", { id_iesire: id });
      }
      if (editingDocId === id) resetDocForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const commonPurch = {
        nr_intrare: nrDoc,
        supplier_cod: partnerCod,
        data,
        scadent: scadent || data,
        tvai,
        cod_valuta: valuta,
        curs: valuta === "RON" ? undefined : curs,
        doc_kind: docKind,
        taxare_inversa: taxareInversa,
        agent_cod: agentCod || undefined,
        lines,
      };
      const commonSale = {
        nr_iesire: nrDoc,
        customer_cod: partnerCod,
        data,
        scadent: scadent || data,
        tvai,
        cod_valuta: valuta,
        curs: valuta === "RON" ? undefined : curs,
        doc_kind: docKind,
        delivery_address: deliveryAddress || undefined,
        delegate_name: delegateName || undefined,
        vehicle_no: vehicleNo || undefined,
        agent_cod: agentCod || undefined,
        lines,
      };
      if (editingDocId !== null) {
        if (isPurch) {
          await rpc("purchase.update", { id_intrare: editingDocId, ...commonPurch });
        } else {
          await rpc("sale.update", { id_iesire: editingDocId, ...commonSale });
        }
      } else if (isPurch) {
        await rpc("purchase.create", commonPurch);
      } else {
        await rpc("sale.create", commonSale);
      }
      resetDocForm();
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleToggleValid(doc: DocRow, validate: boolean) {
    const id = isPurch ? doc.id_intrare! : doc.id_iesire!;
    setBusyId(id);
    setError(null);
    try {
      if (isPurch) {
        await rpc(validate ? "purchase.validate" : "purchase.unvalidate", { id_intrare: id });
      } else {
        await rpc(validate ? "sale.validate" : "sale.unvalidate", { id_iesire: id });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusyId(null);
    }
  }

  async function handleSettle(e: FormEvent) {
    e.preventDefault();
    if (!settleDoc) return;
    setError(null);
    try {
      const id = isPurch ? settleDoc.id_intrare! : settleDoc.id_iesire!;
      const res = await rpc<{ remaining_unpaid: string; tvai_settled: string; fx_difference_ron: string }>(
        isPurch ? "treasury.paySupplier" : "treasury.collectCustomer",
        {
          ...(isPurch ? { id_intrare: id } : { id_iesire: id }),
          data: settleDate,
          suma: settleAmount,
          nr_doc: settleNr,
          kind: settleKind,
          settlement_curs: settleCurs.trim() || undefined,
        }
      );
      setInfo(
        `${isPurch ? "Plată" : "Încasare"} înregistrată — Rest neachitat: ${res.remaining_unpaid} RON` +
          (res.tvai_settled !== "0.00" ? ` | TVAI reglat: ${res.tvai_settled} RON` : "") +
          (res.fx_difference_ron !== "0.00" ? ` | Dif. curs: ${res.fx_difference_ron} RON` : "")
      );
      setSettleDoc(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleEFactura(doc: DocRow) {
    setError(null);
    try {
      const res = await rpc<{ xml: string }>("fiscal.efactura", { id_iesire: doc.id_iesire! });
      setEfactXml({ nr: doc.nr_iesire ?? String(doc.id_iesire), xml: res.xml });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const columns: ColumnDef<DocRow>[] = [
    { key: "data", header: "Data" },
    {
      key: isPurch ? "nr_intrare" : "nr_iesire",
      header: "Nr. Factură",
      render: (r) => <strong>{isPurch ? r.nr_intrare : r.nr_iesire}</strong>,
    },
    { key: "denumire", header: isPurch ? "Furnizor" : "Client" },
    { key: "cod_valuta", header: "Valută", align: "center" },
    { key: "baza_tva", header: "Bază", align: "right" },
    { key: "tva", header: "TVA", align: "right" },
    { key: "total", header: "Total (RON)", align: "right", render: (r) => <strong>{r.total}</strong> },
    { key: "neachitat", header: "Neachitat", align: "right" },
    {
      key: "validat",
      header: "Stare / Acțiuni",
      render: (r) => {
        const id = isPurch ? r.id_intrare! : r.id_iesire!;
        const unpaid = Number(r.neachitat) > 0;
        return (
          <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
            <DocumentValidationBar
              validated={r.validat === "V"}
              busy={busyId === id}
              onValidate={() => handleToggleValid(r, true)}
              onUnvalidate={() => handleToggleValid(r, false)}
            />
            {r.validat !== "V" && (
              <>
                <PermissionGate perm="dre">
                  <EditIconButton onClick={() => handleStartEditDoc(r)} />
                </PermissionGate>
                <PermissionGate perm="drs">
                  <DeleteIconButton onClick={() => handleDeleteDoc(r)} />
                </PermissionGate>
              </>
            )}
            {r.validat === "V" && unpaid && (
              <PermissionGate perm="drpl">
                <button
                  className="btn"
                  style={{ padding: "3px 8px" }}
                  onClick={() => {
                    setSettleDoc(r);
                    setSettleAmount(r.neachitat);
                    setSettleCurs("");
                  }}
                >
                  {isPurch ? "Plată" : "Încasare"}
                </button>
              </PermissionGate>
            )}
            {r.validat === "V" && (
              <button
                type="button"
                className="btn"
                style={{ padding: "3px 8px" }}
                title={isPurch ? "Istoric plăți efectuate pentru această factură" : "Istoric încasări efectuate pentru această factură"}
                onClick={async () => {
                  setError(null);
                  try {
                    const res = await rpc<SettlementHistoryRow[]>("treasury.documentSettlements", {
                      kind: isPurch ? "purchase" : "sale",
                      doc_id: id,
                    });
                    setHistoryModal({
                      nr: (isPurch ? r.nr_intrare : r.nr_iesire) ?? String(id),
                      total: r.total,
                      neachitat: r.neachitat,
                      rows: res,
                    });
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                {isPurch ? "Istoric plăți" : "Istoric încasări"}
              </button>
            )}
            {r.validat === "V" && (
              <PermissionGate perm="dra">
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "3px 8px" }}
                  disabled={busyId === id}
                  title="Creează factură de stornare (<nr>s) cu cantități negative"
                  onClick={async () => {
                    const nrLabel = (isPurch ? r.nr_intrare : r.nr_iesire) ?? String(id);
                    if (!window.confirm(`Stornați factura ${nrLabel}? Se va crea o factură ciornă ${nrLabel}s cu valori negative.`)) return;
                    setBusyId(id);
                    setError(null);
                    try {
                      const created = await rpc<DocRow>(
                        isPurch ? "purchase.storno" : "sale.storno",
                        isPurch ? { id_intrare: id, data } : { id_iesire: id, data }
                      );
                      setInfo(`Factură storno creată: ${isPurch ? created.nr_intrare : created.nr_iesire}`);
                      await load();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : String(err));
                    } finally {
                      setBusyId(null);
                    }
                  }}
                >
                  Stornez
                </button>
              </PermissionGate>
            )}
            {r.validat === "V" && (
              <button
                type="button"
                className="btn"
                style={{ padding: "3px 8px" }}
                title="Afișează Nota Contabilă / Nota de Calcul (N.C.) a documentului"
                onClick={async () => {
                  setError(null);
                  try {
                    const res = await rpc<{ html: string }>("report.documentNoteHtml", {
                      kind: isPurch ? "purchase" : "sale",
                      doc_id: id,
                    });
                    setPrintHtml({
                      title: `Notă contabilă / calcul — ${(isPurch ? r.nr_intrare : r.nr_iesire) ?? id}`,
                      html: res.html,
                    });
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Notă (N.C.)
              </button>
            )}
            {!isPurch && r.validat === "V" && (
              <button className="btn" style={{ padding: "3px 8px" }} onClick={() => handleEFactura(r)}>
                e-Factura XML
              </button>
            )}
            {r.validat === "V" && (
              <button
                type="button"
                className="btn"
                style={{ padding: "3px 8px" }}
                title="Trimite documentul pe email (SMTP)"
                onClick={async () => {
                  const to = window.prompt(`Trimite ${isPurch ? "NIR" : "factura"} ${(isPurch ? r.nr_intrare : r.nr_iesire) ?? id} pe email către:`);
                  if (!to?.trim()) return;
                  setError(null);
                  try {
                    const docHtml = await rpc<{ html: string }>(
                      isPurch ? "report.nirHtml" : "report.invoiceHtml",
                      isPurch ? { id_intrare: id } : { id_iesire: id }
                    );
                    const sent = await rpc<{ status: string; error_msg: string }>("mail.send", {
                      to_email: to.trim(),
                      subject: `${isPurch ? "NIR" : "Factură"} ${(isPurch ? r.nr_intrare : r.nr_iesire) ?? id} — ${r.denumire}`,
                      body: `Document ${(isPurch ? r.nr_intrare : r.nr_iesire) ?? id} atașat.`,
                      html_body: docHtml.html,
                    });
                    setInfo(`Email către ${to.trim()} (${sent.status}): ${sent.error_msg}`);
                  } catch (err) {
                    setError(err instanceof Error ? err.message : String(err));
                  }
                }}
              >
                Email
              </button>
            )}
            <button
              type="button"
              className="btn"
              style={{ padding: "3px 8px" }}
              onClick={async () => {
                const res = await rpc<{ html: string }>(
                  isPurch ? "report.nirHtml" : "report.invoiceHtml",
                  isPurch ? { id_intrare: id } : { id_iesire: id }
                );
                setPrintHtml({
                  title: `${isPurch ? "NIR" : "Factură"} ${(isPurch ? r.nr_intrare : r.nr_iesire) ?? id}`,
                  html: res.html,
                });
              }}
            >
              {isPurch ? "NIR" : "PDF"}
            </button>
            {!isPurch && (
              <>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "3px 8px" }}
                  onClick={async () => {
                    const res = await rpc<{ html: string }>("report.deliveryNoteHtml", { id_iesire: id });
                    setPrintHtml({ title: `Aviz ${r.nr_iesire ?? id}`, html: res.html });
                  }}
                >
                  Aviz
                </button>
                <button
                  type="button"
                  className="btn"
                  style={{ padding: "3px 8px" }}
                  onClick={async () => {
                    const res = await rpc<{ html: string }>("report.warrantyCertHtml", { id_iesire: id });
                    setPrintHtml({ title: `Certificat garanție ${r.nr_iesire ?? id}`, html: res.html });
                  }}
                >
                  Garanție
                </button>
              </>
            )}
          </div>
        );
      },
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <h3 style={{ margin: 0 }}>
          {isPurch ? "Intrări — Facturi furnizori" : "Ieșiri — Facturi clienți"} ({String(month).padStart(2, "0")}/{year})
        </h3>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              const mm = String(month).padStart(2, "0");
              const ld = new Date(Date.UTC(year, month, 0)).getUTCDate();
              const res = await rpc<{ html: string }>("report.batchDocumentsHtml", {
                kind: isPurch ? "purchases" : "sales",
                fromDate: `${year}-${mm}-01`,
                toDate: `${year}-${mm}-${String(ld).padStart(2, "0")}`,
              });
              setPrintHtml({
                title: `${isPurch ? "NIR-uri" : "Facturi"} ${mm}/${year}`,
                html: res.html,
              });
            }}
          >
            Tipărire interval
          </button>
          <PermissionGate perm="dra">
            <button
              className="btn btn-primary"
              onClick={() => {
                if (showNew) resetDocForm();
                else setShowNew(true);
              }}
            >
              {showNew ? "Ascunde formular" : `+ Factură nouă`}
            </button>
          </PermissionGate>
        </div>
      </div>

      {info && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{info}</div>}
      {error && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{error}</div>}

      {showNew && (
        <form onSubmit={handleCreate} className="card" style={{ display: "grid", gap: 10 }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Tip document</span>
              <select className="input" value={docKind} onChange={(e) => setDocKind(e.target.value)}>
                <option value="FACTURA">Factură</option>
                <option value="BON_FISCAL">Bon fiscal</option>
                <option value="AVIZ">Aviz însoțire</option>
                <option value="PROFORMA">Proformă</option>
              </select>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Nr. Document</span>
              <div style={{ display: "flex", gap: 4 }}>
                <input className="input" value={nrDoc} onChange={(e) => setNrDoc(e.target.value)} required style={{ width: 120 }} />
                {!editingDocId && (
                  <button
                    type="button"
                    className="btn"
                    title="Alocă numărul următor din seriile configurate"
                    onClick={async () => {
                      try {
                        const res = await rpc<{ formatted: string }>("docSeries.next", {
                          doc_type: isPurch ? "NIR" : "FACTURA_IESIRE",
                        });
                        setNrDoc(res.formatted);
                      } catch (e) {
                        setError(e instanceof Error ? e.message : String(e));
                      }
                    }}
                  >
                    Serie
                  </button>
                )}
              </div>
            </label>
            <label style={{ display: "grid", gap: 3, minWidth: 240, flex: 1 }}>
              <span>{isPurch ? "Furnizor" : "Client"}</span>
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <div style={{ flex: 1 }}>
                  <LookupSelect
                    options={partners}
                    value={partnerCod}
                    onChange={(cod) => {
                      setPartnerCod(cod);
                      const zs = partnersZs[cod] ?? 0;
                      if (zs > 0) setScadent(addDays(data, zs));
                    }}
                    placeholder="Selectează partener..."
                  />
                </div>
                <PermissionGate perm="dra">
                  <button
                    type="button"
                    className="btn"
                    title={isPurch ? "Adaugă furnizor nou" : "Adaugă client nou"}
                    onClick={() => {
                      setNewPartnerError(null);
                      setShowNewPartner(true);
                    }}
                  >
                    + Nou
                  </button>
                </PermissionGate>
              </div>
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Data</span>
              <input
                className="input"
                type="date"
                value={data}
                onChange={(e) => {
                  setData(e.target.value);
                  const zs = partnersZs[partnerCod] ?? 0;
                  setScadent(zs > 0 ? addDays(e.target.value, zs) : e.target.value);
                }}
                required
              />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Scadență</span>
              <input className="input" type="date" value={scadent} onChange={(e) => setScadent(e.target.value)} />
            </label>
            <label style={{ display: "grid", gap: 3 }}>
              <span>Valută</span>
              <select className="input" value={valuta} onChange={(e) => setValuta(e.target.value)}>
                <option value="RON">RON</option>
                <option value="EUR">EUR</option>
                <option value="USD">USD</option>
              </select>
            </label>
            {valuta !== "RON" && (
              <label style={{ display: "grid", gap: 3 }}>
                <span>Curs BNR</span>
                <input className="input num" value={curs} onChange={(e) => setCurs(e.target.value)} style={{ width: 88 }} />
              </label>
            )}
            <label style={{ display: "inline-flex", alignItems: "center", gap: 5, paddingBottom: 6 }}>
              <input type="checkbox" checked={tvai} onChange={(e) => setTvai(e.target.checked)} />
              <span>TVA încasare</span>
            </label>
            {isPurch && (
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5, paddingBottom: 6 }}>
                <input type="checkbox" checked={taxareInversa} onChange={(e) => setTaxareInversa(e.target.checked)} />
                <span>Taxare inversă</span>
              </label>
            )}
          </div>

          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
            <label style={{ display: "grid", gap: 3, minWidth: 160 }}>
              <span>Agent</span>
              <select className="input" value={agentCod} onChange={(e) => setAgentCod(e.target.value)}>
                <option value="">— Fără agent —</option>
                {agents.map((a) => (
                  <option key={a.cod} value={a.cod}>
                    {a.cod} — {a.nume}
                  </option>
                ))}
              </select>
            </label>
            {!isPurch && (
              <>
                <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 200 }}>
                  <span>Adresă livrare</span>
                  <input
                    className="input"
                    list="doc-delivery-addresses"
                    value={deliveryAddress}
                    onChange={(e) => setDeliveryAddress(e.target.value)}
                    placeholder="Punct de livrare (opțional)"
                  />
                  <datalist id="doc-delivery-addresses">
                    {clientDeliveryAddresses.map((a) => (
                      <option key={a.id} value={`${a.denumire}: ${a.adresa}, ${a.localitate}`} />
                    ))}
                  </datalist>
                </label>
                <label style={{ display: "grid", gap: 3, minWidth: 150 }}>
                  <span>Delegat</span>
                  <input
                    className="input"
                    value={delegateName}
                    onChange={(e) => setDelegateName(e.target.value)}
                    placeholder="Nume delegat"
                  />
                </label>
                <label style={{ display: "grid", gap: 3, minWidth: 130 }}>
                  <span>Mașină</span>
                  <input
                    className="input"
                    list="doc-vehicles"
                    value={vehicleNo}
                    onChange={(e) => {
                      const val = e.target.value;
                      setVehicleNo(val);
                      const found = vehicles.find((v) => v.nr_inmatr === val);
                      if (found?.sofer && !delegateName) setDelegateName(found.sofer);
                    }}
                    placeholder="Nr. înmatriculare"
                  />
                  <datalist id="doc-vehicles">
                    {vehicles.map((v) => (
                      <option key={v.nr_inmatr} value={v.nr_inmatr} />
                    ))}
                  </datalist>
                </label>
              </>
            )}
          </div>

          <div style={{ display: "grid", gap: 6, overflowX: "auto" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
              <strong>Linii factură</strong>
              {!isPurch && (
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                  <input
                    className="input"
                    style={{ width: 210 }}
                    value={barcodeScan}
                    onChange={(e) => setBarcodeScan(e.target.value)}
                    placeholder="Scanare cod bare / POS (Enter)"
                    onKeyDown={(e) => {
                      if (e.key !== "Enter") return;
                      e.preventDefault();
                      const q = barcodeScan.trim();
                      if (!q) return;
                      const found = items.find(
                        (it) =>
                          (it.cod_bare && String(it.cod_bare) === q) ||
                          it.cod.toUpperCase() === q.toUpperCase()
                      );
                      if (!found) {
                        setError(`Articolul cu cod / EAN '${q}' nu a fost găsit.`);
                        return;
                      }
                      setError(null);
                      setLines((prev) => {
                        const existingIdx = prev.findIndex((x) => x.cod === found.cod);
                        if (existingIdx >= 0) {
                          return prev.map((x, i) =>
                            i === existingIdx ? { ...x, cantitate: String((Number(x.cantitate) || 0) + 1) } : x
                          );
                        }
                        return [
                          ...prev.filter((x) => x.denumire.trim() !== "" || x.cod !== "SRV"),
                          {
                            cod: found.cod,
                            denumire: found.denumire,
                            gestiune: warehouses[0]?.cod || "",
                            um: found.um || "BUC",
                            cantitate: "1",
                            pret_unita: Number(found.pret_vanz) > 0 ? found.pret_vanz : "0.00",
                            discount_pct: "0",
                            tva_art: String(Math.round(Number(found.tva ?? 21))),
                            cont: warehouses.length > 0 ? "707" : "704",
                            nedeductibil: false,
                          },
                        ];
                      });
                      setBarcodeScan("");
                    }}
                  />
                  {inStockSerials.length > 0 && (
                    <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                      <select
                        className="input"
                        value={selectedSerialId}
                        onChange={(e) => setSelectedSerialId(e.target.value)}
                        style={{ maxWidth: 210 }}
                      >
                        <option value="">+ Lot / Serie în stoc...</option>
                        {inStockSerials.map((s) => (
                          <option key={s.id} value={String(s.id)}>
                            {s.cod_art} · S/N {s.serial_no} ({s.lot || s.gestiune})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        className="btn"
                        disabled={!selectedSerialId}
                        onClick={async () => {
                          const s = inStockSerials.find((x) => String(x.id) === selectedSerialId);
                          if (!s) return;
                          const item = items.find((i) => i.cod === s.cod_art);
                          setLines((prev) => [
                            ...prev.filter((x) => x.denumire.trim() !== "" || x.cod !== "SRV"),
                            {
                              cod: s.cod_art,
                              denumire: `${item?.denumire ?? s.cod_art} [Lot ${s.lot || "-"} / S/N ${s.serial_no}]`,
                              gestiune: s.gestiune,
                              um: item?.um || "BUC",
                              cantitate: "1",
                              pret_unita: item && Number(item.pret_vanz) > 0 ? item.pret_vanz : "0.00",
                              discount_pct: "0",
                              tva_art: String(Math.round(Number(item?.tva ?? 21))),
                              cont: "707",
                              nedeductibil: false,
                            },
                          ]);
                          await rpc("stock.serial.issue", { id: s.id, nr_doc_out: nrDoc || "FACTURA" });
                          setInStockSerials((prev) => prev.filter((x) => x.id !== s.id));
                          setSelectedSerialId("");
                        }}
                      >
                        Adaugă S/N
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: isPurch
                  ? "150px minmax(150px, 1fr) 82px 54px 68px 84px 62px 84px 92px 70px 44px 86px 30px"
                  : "150px minmax(150px, 1fr) 82px 54px 68px 84px 62px 84px 92px 70px 86px 30px",
                gap: 5,
                fontSize: 11,
                fontWeight: 600,
                color: "var(--muted)",
                padding: "0 2px",
                minWidth: 1020,
              }}
            >
              <span>Articol</span>
              <span>Descriere</span>
              <span>Gestiune</span>
              <span>UM</span>
              <span style={{ textAlign: "right" }}>Cant.</span>
              <span style={{ textAlign: "right" }}>PU net</span>
              <span style={{ textAlign: "right" }}>Disc %</span>
              <span style={{ textAlign: "right" }}>PU cu TVA</span>
              <span>TVA</span>
              <span>Cont</span>
              {isPurch && <span title="Nedeductibil">Neded.</span>}
              <span style={{ textAlign: "right" }}>Val. netă</span>
              <span />
            </div>
            {lines.map((l, idx) => {
              const qtyNum = Number(l.cantitate) || 0;
              const puNum = Number(l.pret_unita) || 0;
              const discNum = Number(l.discount_pct) || 0;
              const vatNum = Number(l.tva_art) || 0;
              const puGross = puNum * (1 + vatNum / 100);
              const lineNet = qtyNum * puNum * (1 - discNum / 100);
              return (
                <div
                  key={idx}
                  style={{
                    display: "grid",
                    gridTemplateColumns: isPurch
                      ? "150px minmax(150px, 1fr) 82px 54px 68px 84px 62px 84px 92px 70px 44px 86px 30px"
                      : "150px minmax(150px, 1fr) 82px 54px 68px 84px 62px 84px 92px 70px 86px 30px",
                    gap: 5,
                    alignItems: "center",
                    minWidth: 1020,
                  }}
                >
                  <LookupSelect
                    options={itemOptions}
                    value={items.some((i) => i.cod === l.cod) ? l.cod : ""}
                    onChange={(cod) => {
                      const found = items.find((i) => i.cod === cod);
                      if (!found) return;
                      setLines((prev) =>
                        prev.map((x, i) =>
                          i === idx
                            ? {
                                ...x,
                                cod: found.cod,
                                denumire: found.denumire,
                                um: found.um || x.um,
                                tva_art: String(Math.round(Number(found.tva ?? x.tva_art))),
                                pret_unita:
                                  !isPurch && Number(found.pret_vanz) > 0 ? found.pret_vanz : x.pret_unita,
                                cont: x.gestiune ? (isPurch ? "371" : "707") : x.cont,
                              }
                            : x
                        )
                      );
                    }}
                    placeholder="Alege articol..."
                  />
                  <input
                    className="input"
                    aria-label="Descriere articol / serviciu"
                    value={l.denumire}
                    onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, denumire: e.target.value } : x)))}
                    placeholder="Descriere linie"
                  />
                  <select
                    className="input"
                    aria-label="Gestiune"
                    value={l.gestiune}
                    onChange={(e) => {
                      const g = e.target.value;
                      setLines((prev) =>
                        prev.map((x, i) =>
                          i === idx
                            ? {
                                ...x,
                                gestiune: g,
                                cont: g
                                  ? x.cont === "628"
                                    ? "371"
                                    : x.cont === "704"
                                      ? "707"
                                      : x.cont
                                  : x.cont,
                              }
                            : x
                        )
                      );
                    }}
                  >
                    <option value="">—</option>
                    {warehouses.map((w) => (
                      <option key={w.cod} value={w.cod}>
                        {w.cod}
                      </option>
                    ))}
                  </select>
                  <input
                    className="input"
                    aria-label="UM"
                    value={l.um}
                    onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, um: e.target.value } : x)))}
                    placeholder="BUC"
                  />
                  <input
                    className="input num"
                    aria-label="Cantitate"
                    value={l.cantitate}
                    onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, cantitate: e.target.value } : x)))}
                    placeholder="1"
                  />
                  <input
                    className="input num"
                    aria-label="Preț unitar net"
                    value={l.pret_unita}
                    onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, pret_unita: e.target.value } : x)))}
                    placeholder="0.00"
                  />
                  <input
                    className="input num"
                    aria-label="Discount %"
                    value={l.discount_pct}
                    onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, discount_pct: e.target.value } : x)))}
                    placeholder="0"
                  />
                  <input
                    className="input num"
                    aria-label="Preț unitar cu TVA"
                    value={Number.isFinite(puGross) ? puGross.toFixed(2) : "0.00"}
                    onChange={(e) => {
                      const g = Number(e.target.value);
                      if (!Number.isFinite(g)) return;
                      const net = g / (1 + vatNum / 100);
                      setLines((prev) =>
                        prev.map((x, i) => (i === idx ? { ...x, pret_unita: net.toFixed(4) } : x))
                      );
                    }}
                  />
                  <select
                    className="input"
                    aria-label="Cotă TVA"
                    value={l.tva_art}
                    onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, tva_art: e.target.value } : x)))}
                  >
                    <option value="21">21%</option>
                    <option value="11">11%</option>
                    <option value="0">0%</option>
                    <optgroup label="Istoric (≤ 07.2025)">
                      <option value="19">19%</option>
                      <option value="9">9%</option>
                      <option value="5">5%</option>
                    </optgroup>
                  </select>
                  <input
                    className="input"
                    aria-label="Cont contabil"
                    value={l.cont}
                    onChange={(e) => setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, cont: e.target.value } : x)))}
                    placeholder={isPurch ? "628" : "704"}
                  />
                  {isPurch && (
                    <div style={{ textAlign: "center" }}>
                      <input
                        type="checkbox"
                        aria-label="Nedeductibil"
                        checked={l.nedeductibil}
                        onChange={(e) =>
                          setLines((prev) => prev.map((x, i) => (i === idx ? { ...x, nedeductibil: e.target.checked } : x)))
                        }
                      />
                    </div>
                  )}
                  <div className="num" style={{ fontSize: 13, color: "var(--muted)", paddingRight: 4 }}>
                    {lineNet.toFixed(2)}
                  </div>
                  {lines.length > 1 ? (
                    <button
                      type="button"
                      className="btn"
                      title="Elimină linia"
                      onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      ×
                    </button>
                  ) : (
                    <span />
                  )}
                </div>
              );
            })}
            {(() => {
              const baseSum = lines.reduce(
                (s, l) =>
                  s +
                  (Number(l.cantitate) || 0) *
                    (Number(l.pret_unita) || 0) *
                    (1 - (Number(l.discount_pct) || 0) / 100),
                0
              );
              const vatSum = lines.reduce(
                (s, l) =>
                  s +
                  ((Number(l.cantitate) || 0) *
                    (Number(l.pret_unita) || 0) *
                    (1 - (Number(l.discount_pct) || 0) / 100) *
                    (Number(l.tva_art) || 0)) /
                    100,
                0
              );
              const payableTotal = isPurch && taxareInversa ? baseSum : baseSum + vatSum;
              return (
                <div style={{ display: "flex", justifyContent: "flex-end", gap: 16, fontSize: 13, color: "var(--muted)", paddingTop: 4 }}>
                  <span>Bază: <strong>{baseSum.toFixed(2)} {valuta}</strong></span>
                  <span>
                    TVA{isPurch && taxareInversa ? " (taxare inversă 4426=4427)" : ""}:{" "}
                    <strong>{vatSum.toFixed(2)} {valuta}</strong>
                  </span>
                  <span>Total: <strong style={{ color: "var(--text)" }}>{payableTotal.toFixed(2)} {valuta}</strong></span>
                </div>
              );
            })()}
            <div style={{ display: "flex", justifyContent: "space-between", marginTop: 4 }}>
              <button
                type="button"
                className="btn"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    {
                      cod: "L",
                      denumire: "",
                      gestiune: "",
                      um: "BUC",
                      cantitate: "1",
                      pret_unita: "0.00",
                      discount_pct: "0",
                      tva_art: "21",
                      cont: isPurch ? "628" : "704",
                      nedeductibil: false,
                    },
                  ])
                }
              >
                + Adaugă linie
              </button>
              <div style={{ display: "flex", gap: 8 }}>
                {editingDocId !== null && (
                  <button type="button" className="btn" onClick={resetDocForm}>
                    Anulare
                  </button>
                )}
                <button type="submit" className="btn btn-primary" disabled={!partnerCod}>
                  {editingDocId !== null ? "Salvează modificările" : "Salvează factură"}
                </button>
              </div>
            </div>
          </div>
        </form>
      )}

      <DataTable
        rows={rows}
        columns={columns}
        rowKey={(r) => (isPurch ? r.id_intrare! : r.id_iesire!)}
        exportFilename={isPurch ? "intrari.csv" : "iesiri.csv"}
      />

      {settleDoc && (
        <div className="modal-backdrop" onClick={() => setSettleDoc(null)}>
          <div className="modal-box" style={{ width: 400 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>
              {isPurch ? "Plată furnizor" : "Încasare client"} — {isPurch ? settleDoc.nr_intrare : settleDoc.nr_iesire}
            </h3>
            <form onSubmit={handleSettle} style={{ display: "grid", gap: 10 }}>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Instrument</span>
                <select className="input" value={settleKind} onChange={(e) => setSettleKind(e.target.value as "bank" | "cash")}>
                  <option value="bank">Bancă (5121 / 5124)</option>
                  <option value="cash">Casă (5311 / 5314)</option>
                </select>
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Nr. Document (OP / Chitanță)</span>
                <input className="input" value={settleNr} onChange={(e) => setSettleNr(e.target.value)} required />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Data</span>
                <input className="input" type="date" value={settleDate} onChange={(e) => setSettleDate(e.target.value)} required />
              </label>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Sumă decontată (RON)</span>
                <input className="input num" value={settleAmount} onChange={(e) => setSettleAmount(e.target.value)} required />
              </label>
              {settleDoc.cod_valuta !== "RON" && (
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Curs decontare ({settleDoc.cod_valuta} → RON, opțional ptr. 665/765)</span>
                  <input className="input num" value={settleCurs} onChange={(e) => setSettleCurs(e.target.value)} placeholder="ex: 5.0000" />
                </label>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="btn" onClick={() => setSettleDoc(null)}>
                  Anulare
                </button>
                <button type="submit" className="btn btn-primary">
                  Înregistrează
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {showNewPartner && (
        <div className="modal-backdrop" onClick={() => setShowNewPartner(false)}>
          <div className="modal-box" style={{ width: "min(440px, calc(100vw - 32px))" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>{isPurch ? "Furnizor nou" : "Client nou"}</h3>
            <form onSubmit={handleQuickCreatePartner} style={{ display: "grid", gap: 10 }}>
              <label style={{ display: "grid", gap: 3 }}>
                <span>Denumire {isPurch ? "furnizor" : "client"}</span>
                <input
                  className="input"
                  style={{ width: "100%" }}
                  value={newPartnerName}
                  onChange={(e) => setNewPartnerName(e.target.value)}
                  required
                  autoFocus
                />
              </label>
              <div style={{ display: "grid", gridTemplateColumns: "minmax(0, 1fr) 76px 96px", gap: 8 }}>
                <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                  <span>CUI / CIF</span>
                  <input
                    className="input"
                    style={{ width: "100%" }}
                    value={newPartnerCui}
                    onChange={(e) => setNewPartnerCui(e.target.value)}
                    placeholder="RO14399840"
                  />
                </label>
                <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                  <span>Țară</span>
                  <input
                    className="input"
                    style={{ width: "100%" }}
                    value={newPartnerTara}
                    onChange={(e) => setNewPartnerTara(e.target.value.toUpperCase())}
                  />
                </label>
                <label style={{ display: "grid", gap: 3, minWidth: 0 }}>
                  <span>Zile scad.</span>
                  <input
                    className="input num"
                    style={{ width: "100%" }}
                    type="number"
                    value={newPartnerZs}
                    onChange={(e) => setNewPartnerZs(e.target.value)}
                  />
                </label>
              </div>
              <label style={{ display: "grid", gap: 3 }}>
                <span>IBAN (opțional)</span>
                <input
                  className="input"
                  style={{ width: "100%" }}
                  value={newPartnerIban}
                  onChange={(e) => setNewPartnerIban(e.target.value)}
                  placeholder="RO49AAAA..."
                />
              </label>
              <label style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                <input
                  type="checkbox"
                  checked={newPartnerTva}
                  onChange={(e) => setNewPartnerTva(e.target.checked)}
                />
                <span>Plătitor TVA</span>
              </label>
              {newPartnerError && (
                <div style={{ color: "var(--danger)", fontWeight: 500 }}>{newPartnerError}</div>
              )}
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="btn" onClick={() => setShowNewPartner(false)} disabled={newPartnerBusy}>
                  Anulare
                </button>
                <button type="submit" className="btn btn-primary" disabled={newPartnerBusy}>
                  {newPartnerBusy ? "Salvare..." : `Salvează ${isPurch ? "furnizor" : "client"}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {historyModal && (
        <div className="modal-backdrop" onClick={() => setHistoryModal(null)}>
          <div className="modal-box" style={{ width: "min(680px, calc(100vw - 32px))" }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>
              {isPurch ? "Istoric plăți" : "Istoric încasări"} — Factură {historyModal.nr}
            </h3>
            <div style={{ display: "flex", gap: 16, fontSize: 13, color: "var(--muted)", marginBottom: 10 }}>
              <span>Total factură: <strong>{historyModal.total} RON</strong></span>
              <span>Rest neachitat: <strong>{historyModal.neachitat} RON</strong></span>
            </div>
            {historyModal.rows.length === 0 ? (
              <p style={{ color: "var(--muted)" }}>Nu există decontări înregistrate pentru acest document.</p>
            ) : (
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Data</th>
                    <th>Nr. Doc</th>
                    <th>Cont D</th>
                    <th>Cont C</th>
                    <th style={{ textAlign: "right" }}>Sumă (RON)</th>
                    <th>Explicație</th>
                  </tr>
                </thead>
                <tbody>
                  {historyModal.rows.map((h, i) => (
                    <tr key={i}>
                      <td>{h.data}</td>
                      <td><strong>{h.ndp}</strong></td>
                      <td>{h.cont_d}</td>
                      <td>{h.cont_c}</td>
                      <td className="num">{h.suma}</td>
                      <td>{h.explicatie}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 12 }}>
              <button type="button" className="btn btn-primary" onClick={() => setHistoryModal(null)}>
                Închide
              </button>
            </div>
          </div>
        </div>
      )}

      {efactXml && (
        <XmlPreviewModal
          title={`RO e-Factura UBL 2.1 — ${efactXml.nr}`}
          filename={`eFactura-${efactXml.nr}.xml`}
          xml={efactXml.xml}
          onClose={() => setEfactXml(null)}
        />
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
