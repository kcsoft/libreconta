import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import {
  PurchasesService,
  SalesService,
  type DocumentLineInput,
  type StockMovementPort,
} from "./documents.ts";
import { JournalRepo, type PostJournalLine } from "./journal.ts";
import { PeriodLockService } from "./period-guard.ts";

export interface ContractRow {
  id: number;
  nr: string;
  tip: "CLIENT" | "FURNIZOR";
  partner_cod: string;
  partner_name: string;
  data_start: string;
  data_end: string;
  frecventa: "LUNAR" | "TRIMESTRIAL" | "ANUAL";
  zi_facturare: number;
  valoare: string;
  tva_pct: string;
  cont: string;
  descriere: string;
  activ: number;
  last_invoiced: string;
}

export interface OrderRow {
  id: number;
  tip: "OFERTA" | "COMANDA_CLIENT" | "COMANDA_FURNIZOR";
  nr: string;
  data: string;
  partner_cod: string;
  partner_name: string;
  stare: "DESCHISA" | "FACTURATA" | "ANULATA";
  total: string;
  lines_json: string;
  observatii: string;
}

export interface DviRow {
  id: number;
  nr_dvi: string;
  data: string;
  id_intrare: number;
  taxe_vamale: string;
  comision_vamal: string;
  transport_extern: string;
  tva_vama: string;
  pozitii_json: string;
  facturi_asociate_json: string;
}

export interface ChequeRow {
  id: number;
  tip: "EMIS" | "PRIMIT";
  instrument: "CEC" | "BO";
  serie_nr: string;
  data_emitere: string;
  data_scadenta: string;
  partner_cod: string;
  partner_name: string;
  banca: string;
  suma: string;
  stare: "IN_PORTOFOLIU" | "DECONTAT" | "ANULAT";
  id_nota: number;
}

export interface MonetarRow {
  id: number;
  data: string;
  gestiune: string;
  total: string;
  denominations_json: string;
}

/**
 * Commercial & Extended Treasury Service:
 *  - Recurring Contracts (`contracte`)
 *  - Quotes & Orders (`oferta`, `comenzi`, `comenzi_iesiri`)
 *  - DVI Customs Imports (`facturi_dvi*`)
 *  - Cheques & Promissory Notes (`cecuri`, `cec_sit` — 403 / 413 / 5112)
 *  - MT940 / CSV Bank Statement Import (`imp_extrase`)
 *  - Cash Denomination Count (`monetar`) & Cash Register Z-Report Import (`imp_casa`)
 */
export class CommercialService {
  private readonly journal: JournalRepo;
  private readonly periodLock: PeriodLockService;
  private readonly sales: SalesService;
  private readonly purchases: PurchasesService;

  constructor(
    private readonly db: DbHandle,
    stockPort?: StockMovementPort
  ) {
    this.journal = new JournalRepo(db);
    this.periodLock = new PeriodLockService(db);
    this.sales = new SalesService(db, stockPort);
    this.purchases = new PurchasesService(db, stockPort);
  }

  // --- 1. Recurring Contracts (`contracte`) ---
  listContracts(): ContractRow[] {
    return this.db.query<ContractRow, []>(`SELECT * FROM contracte ORDER BY id DESC`).all();
  }

  createContract(input: Omit<ContractRow, "id" | "activ" | "last_invoiced">): ContractRow {
    const res = this.db
      .query(
        `INSERT INTO contracte (nr, tip, partner_cod, partner_name, data_start, data_end, frecventa, zi_facturare, valoare, tva_pct, cont, descriere, activ, last_invoiced)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, '')`
      )
      .run(
        input.nr.trim(),
        input.tip,
        input.partner_cod.trim(),
        input.partner_name.trim(),
        input.data_start,
        input.data_end || "",
        input.frecventa,
        Math.max(1, Math.min(28, input.zi_facturare || 1)),
        Decimal.from(input.valoare).toFixed(2),
        input.tva_pct || "21",
        input.cont || "704",
        input.descriere || ""
      );
    return this.db.query<ContractRow, [number]>(`SELECT * FROM contracte WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  deleteContract(id: number): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM contracte WHERE id = ?`).run(id).changes > 0 };
  }

  generateRecurringInvoices(year: number, month: number): { generated: number; invoice_ids: number[] } {
    const mm = String(month).padStart(2, "0");
    const periodKey = `${year}-${mm}`;
    const lastDay = String(new Date(Date.UTC(year, month, 0)).getUTCDate()).padStart(2, "0");
    const periodStart = `${periodKey}-01`;
    const periodEnd = `${periodKey}-${lastDay}`;
    this.periodLock.assertDateOpen(periodStart, "Generate recurring contract invoices");

    const contracts = this.db
      .query<ContractRow, []>(`SELECT * FROM contracte WHERE activ = 1 AND tip = 'CLIENT'`)
      .all();
    const ids: number[] = [];
    const tx = this.db.transaction(() => {
      for (const c of contracts) {
        if (c.last_invoiced === periodKey) continue;
        if (c.data_start && c.data_start > periodEnd) continue;
        if (c.data_end && c.data_end.trim() !== "" && c.data_end < periodStart) continue;
        if (c.frecventa === "TRIMESTRIAL" && month % 3 !== 1) continue;
        if (c.frecventa === "ANUAL" && month !== 1) continue;
        const day = String(Math.min(Number(lastDay), Math.max(1, c.zi_facturare || 1))).padStart(2, "0");
        const doc = this.sales.create({
          nr_iesire: `${c.nr}-${periodKey}`,
          customer_cod: c.partner_cod,
          data: `${periodKey}-${day}`,
          lines: [
            {
              cod: c.nr,
              denumire: c.descriere || `Servicii conform contract ${c.nr} (${periodKey})`,
              um: "BUC",
              cantitate: "1",
              pret_unita: c.valoare,
              tva_art: c.tva_pct,
              cont: c.cont || "704",
            },
          ],
        });
        this.db.query(`UPDATE contracte SET last_invoiced = ? WHERE id = ?`).run(periodKey, c.id);
        ids.push(doc.id_iesire);
      }
      return { generated: ids.length, invoice_ids: ids };
    });
    return tx();
  }

  // --- 2. Quotes & Orders (`oferta`, `comenzi`, `comenzi_iesiri`) ---
  listOrders(tip?: string): OrderRow[] {
    if (tip?.trim()) {
      return this.db.query<OrderRow, [string]>(`SELECT * FROM comenzi WHERE tip = ? ORDER BY data DESC, id DESC`).all(tip.trim());
    }
    return this.db.query<OrderRow, []>(`SELECT * FROM comenzi ORDER BY data DESC, id DESC`).all();
  }

  createOrder(input: {
    tip: "OFERTA" | "COMANDA_CLIENT" | "COMANDA_FURNIZOR";
    nr: string;
    data: string;
    partner_cod: string;
    partner_name: string;
    lines: DocumentLineInput[];
    observatii?: string;
  }): OrderRow {
    let total = Decimal.ZERO;
    for (const l of input.lines) {
      const base = Decimal.from(l.cantitate).mul(l.pret_unita);
      const vat = base.mul(l.tva_art).div("100", 2);
      total = total.add(base).add(vat);
    }
    const res = this.db
      .query(
        `INSERT INTO comenzi (tip, nr, data, partner_cod, partner_name, stare, total, lines_json, observatii)
         VALUES (?, ?, ?, ?, ?, 'DESCHISA', ?, ?, ?)`
      )
      .run(
        input.tip,
        input.nr.trim(),
        input.data,
        input.partner_cod.trim(),
        input.partner_name.trim(),
        total.round(2).toFixed(2),
        JSON.stringify(input.lines),
        input.observatii?.trim() ?? ""
      );
    return this.db.query<OrderRow, [number]>(`SELECT * FROM comenzi WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  deleteOrder(id: number): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM comenzi WHERE id = ?`).run(id).changes > 0 };
  }

  convertOrderToInvoice(orderId: number, nrInvoice: string, data: string): { invoice_id: number; kind: "sale" | "purchase" } {
    this.periodLock.assertDateOpen(data, "Convert order to invoice");
    const tx = this.db.transaction(() => {
      const order = this.db.query<OrderRow, [number]>(`SELECT * FROM comenzi WHERE id = ?`).get(orderId);
      if (!order) throw new Error(`Order #${orderId} not found`);
      if (order.stare !== "DESCHISA") {
        throw new Error(`Order #${orderId} (${order.nr}) cannot be invoiced from status '${order.stare}'`);
      }
      const lines = JSON.parse(order.lines_json) as DocumentLineInput[];
      if (order.tip === "COMANDA_FURNIZOR") {
        const doc = this.purchases.create({
          nr_intrare: nrInvoice.trim(),
          supplier_cod: order.partner_cod,
          data,
          lines,
        });
        this.db.query(`UPDATE comenzi SET stare = 'FACTURATA' WHERE id = ?`).run(orderId);
        return { invoice_id: doc.id_intrare, kind: "purchase" as const };
      } else {
        const doc = this.sales.create({
          nr_iesire: nrInvoice.trim(),
          customer_cod: order.partner_cod,
          data,
          lines,
        });
        this.db.query(`UPDATE comenzi SET stare = 'FACTURATA' WHERE id = ?`).run(orderId);
        return { invoice_id: doc.id_iesire, kind: "sale" as const };
      }
    });
    return tx();
  }

  // --- 3. DVI Customs Imports (`facturi_dvi*`) ---
  listDvi(): DviRow[] {
    return this.db.query<DviRow, []>(`SELECT * FROM dvi_import ORDER BY data DESC, id DESC`).all();
  }

  createDvi(input: {
    nr_dvi: string;
    data: string;
    id_intrare?: number;
    taxe_vamale: string;
    comision_vamal?: string;
    transport_extern?: string;
    tva_vama: string;
    pozitii?: Array<{ cod_nc: string; valoare: string; taxa_pct: string }>;
    facturi_asociate?: string[];
  }): { dvi: DviRow; id_nota: number } {
    this.periodLock.assertDateOpen(input.data, "DVI customs import");
    const taxe = Decimal.from(input.taxe_vamale).round(2);
    const com = Decimal.from(input.comision_vamal ?? "0").round(2);
    const transp = Decimal.from(input.transport_extern ?? "0").round(2);
    const tvaVama = Decimal.from(input.tva_vama).round(2);

    const postings: PostJournalLine[] = [];
    if (taxe.add(com).toMinorUnits(2) > 0) {
      postings.push({
        data: input.data,
        cont_d: "371",
        cont_c: "446",
        suma: taxe.add(com).toFixed(2),
        explicatie: `Taxe si comision vamal DVI ${input.nr_dvi}`,
        ndp: input.nr_dvi,
        fel_d: "DVI",
        tip: "I",
      });
    }
    if (tvaVama.toMinorUnits(2) > 0) {
      postings.push({
        data: input.data,
        cont_d: "4426",
        cont_c: "446",
        suma: tvaVama.toFixed(2),
        explicatie: `TVA in vama DVI ${input.nr_dvi}`,
        ndp: input.nr_dvi,
        fel_d: "DVI",
        tip: "I",
      });
    }

    const tx = this.db.transaction(() => {
      const idNota = this.journal.postSourceBatch({
        source_type: "INTRARE",
        source_id: `DVI-${input.nr_dvi.trim()}`,
        posted_date: input.data,
        lines: postings,
      });
      const res = this.db
        .query(
          `INSERT INTO dvi_import (nr_dvi, data, id_intrare, taxe_vamale, comision_vamal, transport_extern, tva_vama, pozitii_json, facturi_asociate_json)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.nr_dvi.trim(),
          input.data,
          input.id_intrare ?? 0,
          taxe.toFixed(2),
          com.toFixed(2),
          transp.toFixed(2),
          tvaVama.toFixed(2),
          JSON.stringify(input.pozitii ?? []),
          JSON.stringify(input.facturi_asociate ?? [])
        );
      return {
        dvi: this.db.query<DviRow, [number]>(`SELECT * FROM dvi_import WHERE id = ?`).get(Number(res.lastInsertRowid))!,
        id_nota: idNota,
      };
    });
    return tx();
  }

  // --- 4. Cheques & Promissory Notes (`cecuri`, `cec_sit`: 403 / 413 / 5112) ---
  listCheques(stare?: string): ChequeRow[] {
    if (stare?.trim()) {
      return this.db.query<ChequeRow, [string]>(`SELECT * FROM cecuri WHERE stare = ? ORDER BY data_scadenta ASC, id DESC`).all(stare.trim());
    }
    return this.db.query<ChequeRow, []>(`SELECT * FROM cecuri ORDER BY data_scadenta ASC, id DESC`).all();
  }

  createCheque(input: Omit<ChequeRow, "id" | "stare" | "id_nota">): ChequeRow {
    this.periodLock.assertDateOpen(input.data_emitere, "Cheque/BO entry");
    const amt = Decimal.from(input.suma).round(2);
    if (amt.toMinorUnits(2) <= 0) throw new Error("Amount must be positive");

    const tx = this.db.transaction(() => {
      const line: PostJournalLine =
        input.tip === "PRIMIT"
          ? {
              data: input.data_emitere,
              cont_d: input.instrument === "CEC" ? "5112" : "413",
              cont_c: "4111",
              suma: amt.toFixed(2),
              explicatie: `${input.instrument} primit ${input.serie_nr} - ${input.partner_name}`,
              ndp: input.serie_nr,
              fel_d: input.instrument,
              tip: "N",
            }
          : {
              data: input.data_emitere,
              cont_d: "401",
              cont_c: "403",
              suma: amt.toFixed(2),
              explicatie: `${input.instrument} emis ${input.serie_nr} - ${input.partner_name}`,
              ndp: input.serie_nr,
              fel_d: input.instrument,
              tip: "N",
            };
      const idNota = this.journal.postSourceBatch({
        source_type: "TREZORERIE",
        source_id: `CEC-IN-${input.instrument}-${input.serie_nr.trim()}`,
        posted_date: input.data_emitere,
        lines: [line],
      });
      const res = this.db
        .query(
          `INSERT INTO cecuri (tip, instrument, serie_nr, data_emitere, data_scadenta, partner_cod, partner_name, banca, suma, stare, id_nota)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'IN_PORTOFOLIU', ?)`
        )
        .run(
          input.tip,
          input.instrument,
          input.serie_nr.trim(),
          input.data_emitere,
          input.data_scadenta,
          input.partner_cod.trim(),
          input.partner_name.trim(),
          input.banca.trim(),
          amt.toFixed(2),
          idNota
        );
      return this.db.query<ChequeRow, [number]>(`SELECT * FROM cecuri WHERE id = ?`).get(Number(res.lastInsertRowid))!;
    });
    return tx();
  }

  settleCheque(id: number, data: string, bankAccount = "5121"): { cheque: ChequeRow; id_nota: number } {
    this.periodLock.assertDateOpen(data, "Settle cheque/BO");
    const c = this.db.query<ChequeRow, [number]>(`SELECT * FROM cecuri WHERE id = ?`).get(id);
    if (!c) throw new Error(`Cheque/BO #${id} not found`);
    if (c.stare !== "IN_PORTOFOLIU") throw new Error(`Cheque/BO ${c.serie_nr} is already ${c.stare}`);

    const tx = this.db.transaction(() => {
      const line: PostJournalLine =
        c.tip === "PRIMIT"
          ? {
              data,
              cont_d: bankAccount,
              cont_c: c.instrument === "CEC" ? "5112" : "413",
              suma: c.suma,
              explicatie: `Incasare ${c.instrument} ${c.serie_nr} - ${c.partner_name}`,
              ndp: c.serie_nr,
              fel_d: "OP",
              tip: "B",
            }
          : {
              data,
              cont_d: "403",
              cont_c: bankAccount,
              suma: c.suma,
              explicatie: `Plata ${c.instrument} ${c.serie_nr} - ${c.partner_name}`,
              ndp: c.serie_nr,
              fel_d: "OP",
              tip: "B",
            };
      const idNota = this.journal.postSourceBatch({
        source_type: "TREZORERIE",
        source_id: `CEC-SET-${c.id}`,
        posted_date: data,
        lines: [line],
      });
      this.db.query(`UPDATE cecuri SET stare = 'DECONTAT' WHERE id = ?`).run(id);
      return {
        cheque: this.db.query<ChequeRow, [number]>(`SELECT * FROM cecuri WHERE id = ?`).get(id)!,
        id_nota: idNota,
      };
    });
    return tx();
  }

  // --- 5. Bank Statement Import MT940 / CSV (`imp_extrase`) ---
  importBankStatement(input: { text: string; bank_account?: string; default_date: string }): { imported: number; total_in: string; total_out: string } {
    this.periodLock.assertDateOpen(input.default_date, "Bank statement import");
    const bank = input.bank_account?.trim() || "5121";
    const lines = input.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const postings: PostJournalLine[] = [];
    let totIn = Decimal.ZERO;
    let totOut = Decimal.ZERO;

    const isMt940 = lines.some((l) => l.startsWith(":61:"));
    if (isMt940) {
      for (let i = 0; i < lines.length; i++) {
        const l = lines[i]!;
        if (!l.startsWith(":61:")) continue;
        // :61:YYMMDD[MMDD](C|D)amount...
        const m = l.match(/^:61:(\d{6})(?:\d{4})?(C|D)([0-9,\.]+)/);
        if (!m) continue;
        const yymmdd = m[1]!;
        const isoDate = `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
        const dir = m[2] === "C" ? "in" : "out";
        const amt = Decimal.from(m[3]!.replace(",", ".")).round(2);
        const desc = lines[i + 1]?.startsWith(":86:") ? lines[i + 1]!.slice(4).trim() : "Extras MT940";
        if (dir === "in") totIn = totIn.add(amt);
        else totOut = totOut.add(amt);
        postings.push({
          data: isoDate,
          cont_d: dir === "in" ? bank : "473",
          cont_c: dir === "in" ? "473" : bank,
          suma: amt.toFixed(2),
          explicatie: desc,
          ndp: `MT940-${i + 1}`,
          fel_d: "OP",
          tip: "B",
        });
      }
    } else {
      for (let i = 0; i < lines.length; i++) {
        const parts = lines[i]!.split(/[;,\t]/).map((s) => s.trim());
        if (parts.length < 4 || (parts[0]!.toLowerCase().includes("data") && isNaN(Number(parts[3])))) continue;
        const dt = parts[0] || input.default_date;
        const nr = parts[1] || `EXT-${i + 1}`;
        const dir = parts[2]!.toUpperCase().startsWith("I") || parts[2]!.toUpperCase() === "C" ? "in" : "out";
        const amt = Decimal.from(parts[3]!.replace(",", ".")).round(2);
        const acct = parts[4] || "473";
        const desc = parts[5] || `Import extras ${nr}`;
        if (amt.toMinorUnits(2) <= 0) continue;
        if (dir === "in") totIn = totIn.add(amt);
        else totOut = totOut.add(amt);
        postings.push({
          data: dt,
          cont_d: dir === "in" ? bank : acct,
          cont_c: dir === "in" ? acct : bank,
          suma: amt.toFixed(2),
          explicatie: desc,
          ndp: nr,
          fel_d: "OP",
          tip: "B",
        });
      }
    }

    if (postings.length > 0) {
      this.journal.postSourceBatch({
        source_type: "TREZORERIE",
        source_id: `EXTRAS-${Date.now()}`,
        posted_date: input.default_date,
        lines: postings,
      });
    }
    return { imported: postings.length, total_in: totIn.toFixed(2), total_out: totOut.toFixed(2) };
  }

  // --- 6. Cash Denomination Count (`monetar`) ---
  listMonetar(): MonetarRow[] {
    return this.db.query<MonetarRow, []>(`SELECT * FROM monetar ORDER BY data DESC, id DESC`).all();
  }

  saveMonetar(input: { data: string; gestiune?: string; denominations: Record<string, number> }): MonetarRow {
    let total = Decimal.ZERO;
    for (const [denom, count] of Object.entries(input.denominations)) {
      if (count > 0) {
        total = total.add(Decimal.from(denom).mul(count));
      }
    }
    const res = this.db
      .query(`INSERT INTO monetar (data, gestiune, total, denominations_json) VALUES (?, ?, ?, ?)`)
      .run(input.data, input.gestiune?.trim() || "CASA", total.round(2).toFixed(2), JSON.stringify(input.denominations));
    return this.db.query<MonetarRow, [number]>(`SELECT * FROM monetar WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  // --- 7. Cash Register Z-Report / Datecs Import (`imp_casa` / `ies_bon`) ---
  importCashRegisterZ(input: { data: string; nr_z: string; total_21?: string; total_11?: string; total_19?: string; total_9?: string; total_5?: string; total_0?: string }): { id_nota: number; total_gross: string } {
    this.periodLock.assertDateOpen(input.data, "Cash register Z-report");
    const pairs: Array<[string, string]> = [
      [input.total_21 ?? "0", "21"],
      [input.total_11 ?? "0", "11"],
      [input.total_19 ?? "0", "19"],
      [input.total_9 ?? "0", "9"],
      [input.total_5 ?? "0", "5"],
      [input.total_0 ?? "0", "0"],
    ];
    let totNet = Decimal.ZERO;
    let totVat = Decimal.ZERO;
    for (const [grossStr, rateStr] of pairs) {
      const g = Decimal.from(grossStr).round(2);
      if (g.toMinorUnits(2) <= 0) continue;
      const rate = Decimal.from(rateStr);
      const vat = g.mul(rate).div(Decimal.from("100").add(rate), 2);
      totNet = totNet.add(g.sub(vat));
      totVat = totVat.add(vat);
    }
    const postings: PostJournalLine[] = [];
    if (totNet.toMinorUnits(2) > 0) {
      postings.push({
        data: input.data,
        cont_d: "5311",
        cont_c: "707",
        suma: totNet.toFixed(2),
        explicatie: `Vanzari casa de marcat Raport Z ${input.nr_z}`,
        ndp: input.nr_z,
        fel_d: "BF",
        tip: "C",
      });
    }
    if (totVat.toMinorUnits(2) > 0) {
      postings.push({
        data: input.data,
        cont_d: "5311",
        cont_c: "4427",
        suma: totVat.toFixed(2),
        explicatie: `TVA colectata Raport Z ${input.nr_z}`,
        ndp: input.nr_z,
        fel_d: "BF",
        tip: "C",
      });
    }
    const idNota = this.journal.postSourceBatch({
      source_type: "IESIRE",
      source_id: `Z-${input.data}-${input.nr_z}`,
      posted_date: input.data,
      lines: postings,
    });
    return { id_nota: idNota, total_gross: totNet.add(totVat).toFixed(2) };
  }

  // --- 8. Bank Statement Auto-Matching (IBAN / CUI / Invoice #) ---
  autoMatchBankStatement(input: { text: string; default_date: string }): {
    lines: Array<{
      data: string;
      nr: string;
      dir: "in" | "out";
      suma: string;
      explicatie: string;
      suggested_account: string;
      matched_partner: string;
      matched_invoice: string;
      confidence: "HIGH" | "MEDIUM" | "LOW";
    }>;
  } {
    const rawLines = input.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const parsed: Array<{ data: string; nr: string; dir: "in" | "out"; suma: string; explicatie: string }> = [];
    const isMt940 = rawLines.some((l) => l.startsWith(":61:"));
    if (isMt940) {
      for (let i = 0; i < rawLines.length; i++) {
        const l = rawLines[i]!;
        if (!l.startsWith(":61:")) continue;
        const m = l.match(/^:61:(\d{6})(?:\d{4})?(C|D)([0-9,\.]+)/);
        if (!m) continue;
        const yymmdd = m[1]!;
        parsed.push({
          data: `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`,
          nr: `MT940-${i + 1}`,
          dir: m[2] === "C" ? "in" : "out",
          suma: Decimal.from(m[3]!.replace(",", ".")).round(2).toFixed(2),
          explicatie: rawLines[i + 1]?.startsWith(":86:") ? rawLines[i + 1]!.slice(4).trim() : "Extras MT940",
        });
      }
    } else {
      for (let i = 0; i < rawLines.length; i++) {
        const parts = rawLines[i]!.split(/[;,\t]/).map((s) => s.trim());
        if (parts.length < 4 || (parts[0]!.toLowerCase().includes("data") && isNaN(Number(parts[3])))) continue;
        const amt = Decimal.from(parts[3]!.replace(",", ".")).round(2);
        if (amt.toMinorUnits(2) <= 0) continue;
        parsed.push({
          data: parts[0] || input.default_date,
          nr: parts[1] || `EXT-${i + 1}`,
          dir: parts[2]!.toUpperCase().startsWith("I") || parts[2]!.toUpperCase() === "C" ? "in" : "out",
          suma: amt.toFixed(2),
          explicatie: parts[5] || parts[4] || `Import extras ${parts[1] || i + 1}`,
        });
      }
    }

    const suppliers = this.db
      .query<{ cod: string; denumire: string; cod_fiscal: string; cont_banca: string; analitic: string }, []>(
        `SELECT cod, denumire, COALESCE(cod_fiscal, '') as cod_fiscal, COALESCE(cont_banca, '') as cont_banca, COALESCE(analitic, '401') as analitic FROM furnizori`
      )
      .all();
    const customers = this.db
      .query<{ cod: string; denumire: string; cod_fiscal: string; cont_banca: string; analitic: string }, []>(
        `SELECT cod, denumire, COALESCE(cod_fiscal, '') as cod_fiscal, COALESCE(cont_banca, '') as cont_banca, COALESCE(analitic, '4111') as analitic FROM clienti`
      )
      .all();
    const openPurch = this.db
      .query<{ nr_intrare: string; denumire: string; neachitat: string; cont_fur: string }, []>(
        `SELECT nr_intrare, denumire, neachitat, cont_fur FROM intrari WHERE validat = 'V' AND CAST(neachitat AS REAL) > 0`
      )
      .all();
    const openSales = this.db
      .query<{ nr_iesire: string; denumire: string; neachitat: string; cont_cli: string }, []>(
        `SELECT nr_iesire, denumire, neachitat, cont_cli FROM iesiri WHERE validat = 'V' AND CAST(neachitat AS REAL) > 0`
      )
      .all();

    return {
      lines: parsed.map((p) => {
        const hay = `${p.nr} ${p.explicatie}`.toUpperCase();
        if (p.dir === "in") {
          const inv = openSales.find(
            (s) => (s.nr_iesire && hay.includes(s.nr_iesire.toUpperCase())) || s.neachitat === p.suma
          );
          if (inv) {
            return {
              ...p,
              suggested_account: inv.cont_cli || "4111",
              matched_partner: inv.denumire,
              matched_invoice: inv.nr_iesire,
              confidence: hay.includes(inv.nr_iesire.toUpperCase()) ? "HIGH" : "MEDIUM",
            };
          }
          const cli = customers.find(
            (c) =>
              (c.cont_banca && hay.includes(c.cont_banca.toUpperCase())) ||
              (c.cod_fiscal && hay.includes(c.cod_fiscal.toUpperCase())) ||
              (c.denumire.length >= 4 && hay.includes(c.denumire.toUpperCase()))
          );
          if (cli) {
            return {
              ...p,
              suggested_account: cli.analitic || "4111",
              matched_partner: cli.denumire,
              matched_invoice: "",
              confidence: "MEDIUM",
            };
          }
        } else {
          const inv = openPurch.find(
            (s) => (s.nr_intrare && hay.includes(s.nr_intrare.toUpperCase())) || s.neachitat === p.suma
          );
          if (inv) {
            return {
              ...p,
              suggested_account: inv.cont_fur || "401",
              matched_partner: inv.denumire,
              matched_invoice: inv.nr_intrare,
              confidence: hay.includes(inv.nr_intrare.toUpperCase()) ? "HIGH" : "MEDIUM",
            };
          }
          const sup = suppliers.find(
            (s) =>
              (s.cont_banca && hay.includes(s.cont_banca.toUpperCase())) ||
              (s.cod_fiscal && hay.includes(s.cod_fiscal.toUpperCase())) ||
              (s.denumire.length >= 4 && hay.includes(s.denumire.toUpperCase()))
          );
          if (sup) {
            return {
              ...p,
              suggested_account: sup.analitic || "401",
              matched_partner: sup.denumire,
              matched_invoice: "",
              confidence: "MEDIUM",
            };
          }
        }
        return {
          ...p,
          suggested_account: "473",
          matched_partner: "",
          matched_invoice: "",
          confidence: "LOW",
        };
      }),
    };
  }

  // --- 9. SEPA pain.001.001.03 XML Payment Order Export ---
  exportSepaPain001(
    company: { name: string; cui: string; iban: string },
    input: {
      execution_date: string;
      msg_id?: string;
      payments: Array<{ creditor_name: string; creditor_iban: string; amount: string; reference: string }>;
    }
  ): { xml: string; count: number; total: string } {
    const escXml = (s: string) =>
      s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const valid = input.payments.filter((p) => p.creditor_iban.trim() && Number(p.amount) > 0);
    let total = Decimal.ZERO;
    for (const p of valid) total = total.add(Decimal.from(p.amount).round(2));
    const msgId = (input.msg_id || `PAIN-${Date.now()}`).slice(0, 35);
    const createdIso = new Date().toISOString().slice(0, 19);
    const txBlocks = valid
      .map(
        (p, idx) => `      <CdtTrfTxInf>
        <PmtId><EndToEndId>${escXml(`${msgId}-${idx + 1}`)}</EndToEndId></PmtId>
        <Amt><InstdAmt Ccy="RON">${Decimal.from(p.amount).round(2).toFixed(2)}</InstdAmt></Amt>
        <Cdtr><Nm>${escXml(p.creditor_name)}</Nm></Cdtr>
        <CdtrAcct><Id><IBAN>${escXml(p.creditor_iban.replace(/\s+/g, "").toUpperCase())}</IBAN></Id></CdtrAcct>
        <RmtInf><Ustrd>${escXml(p.reference)}</Ustrd></RmtInf>
      </CdtTrfTxInf>`
      )
      .join("\n");

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">
  <CstmrCdtTrfInitn>
    <GrpHdr>
      <MsgId>${escXml(msgId)}</MsgId>
      <CreDtTm>${createdIso}</CreDtTm>
      <NbOfTxs>${valid.length}</NbOfTxs>
      <CtrlSum>${total.toFixed(2)}</CtrlSum>
      <InitgPty><Nm>${escXml(company.name)}</Nm></InitgPty>
    </GrpHdr>
    <PmtInf>
      <PmtInfId>${escXml(msgId)}-1</PmtInfId>
      <PmtMtd>TRF</PmtMtd>
      <NbOfTxs>${valid.length}</NbOfTxs>
      <CtrlSum>${total.toFixed(2)}</CtrlSum>
      <ReqdExctnDt>${escXml(input.execution_date)}</ReqdExctnDt>
      <Dbtr><Nm>${escXml(company.name)}</Nm></Dbtr>
      <DbtrAcct><Id><IBAN>${escXml((company.iban || "RO00XXXX0000000000000000").replace(/\s+/g, "").toUpperCase())}</IBAN></Id></DbtrAcct>
${txBlocks}
    </PmtInf>
  </CstmrCdtTrfInitn>
</Document>
`;
    return { xml, count: valid.length, total: total.toFixed(2) };
  }

  // --- 10. Employee Cash-Advance Expense Reports (`deconturi_542`) ---
  listDeconturi(): Array<{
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
  }> {
    return this.db
      .query<
        {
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
        },
        []
      >(`SELECT * FROM deconturi_542 ORDER BY data DESC, id DESC`)
      .all();
  }

  createDecont(input: {
    nr: string;
    data: string;
    titular: string;
    scop?: string;
    avans_primit: string;
    lines: Array<{ data: string; nr_doc: string; explicatie: string; cont: string; suma: string }>;
  }) {
    this.periodLock.assertDateOpen(input.data, "Employee expense report (542)");
    const avans = Decimal.from(input.avans_primit || "0").round(2);
    let totalChelt = Decimal.ZERO;
    const postings: PostJournalLine[] = [];
    for (const l of input.lines) {
      const s = Decimal.from(l.suma).round(2);
      if (s.toMinorUnits(2) <= 0) continue;
      totalChelt = totalChelt.add(s);
      postings.push({
        data: l.data || input.data,
        cont_d: l.cont.trim() || "625",
        cont_c: "542",
        suma: s.toFixed(2),
        explicatie: `Decont ${input.nr} (${input.titular}): ${l.explicatie}`,
        ndp: l.nr_doc || input.nr,
        fel_d: "DEC",
        tip: "N",
      });
    }
    const rest = avans.sub(totalChelt).round(2);
    const tx = this.db.transaction(() => {
      const idNota =
        postings.length > 0
          ? this.journal.postSourceBatch({
              source_type: "TREZORERIE",
              source_id: `DEC542-${input.nr.trim()}-${Date.now()}`,
              posted_date: input.data,
              lines: postings,
            })
          : 0;
      const res = this.db
        .query(
          `INSERT INTO deconturi_542 (nr, data, titular, scop, avans_primit, total_cheltuit, rest_de_reglat, lines_json, id_nota)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.nr.trim(),
          input.data,
          input.titular.trim(),
          (input.scop ?? "").trim(),
          avans.toFixed(2),
          totalChelt.toFixed(2),
          rest.toFixed(2),
          JSON.stringify(input.lines),
          idNota
        );
      return this.db.query(`SELECT * FROM deconturi_542 WHERE id = ?`).get(Number(res.lastInsertRowid));
    });
    return tx();
  }

  deleteDecont(id: number): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM deconturi_542 WHERE id = ?`).run(id).changes > 0 };
  }
}
