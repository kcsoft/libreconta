import { ConflictError } from "@libreconta/contracts";
import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { CustomersRepo, SuppliersRepo, nextRecno } from "@libreconta/domain-master";
import { JournalRepo, type PostJournalLine } from "./journal.ts";
import { PeriodLockService } from "./period-guard.ts";

/**
 * Port interface decoupling `@libreconta/domain-accounting` from `@libreconta/domain-inventory`
 * so invoice validation/unvalidation atomically coordinates stock lots and COGS
 * without circular package dependencies.
 */
export interface StockMovementPort {
  receiveForPurchase(input: {
    doc_id: number;
    data: string;
    nr_doc: string;
    cod_art: string;
    gestiune: string;
    cantitate: string;
    pret: string;
  }): number;
  reversePurchaseReceipts(doc_id: number): number;
  consumeForSale(input: {
    doc_id: number;
    data: string;
    nr_doc: string;
    cod_art: string;
    gestiune: string;
    cantitate: string;
    method?: "FIFO" | "CMP";
  }): { total_cost: string; unit_cost: string };
  reverseSaleConsumptions(doc_id: number): number;
}

export interface DocumentLineInput {
  cod: string;
  denumire: string;
  gestiune?: string;
  um?: string;
  cantitate: string;
  pret_unita: string; // in document currency (`cod_valuta`, defaults to RON)
  tva_art: string;    // VAT rate %, e.g. "21"
  cont: string;       // expense/stock account ("371", "628") for purchases; revenue account ("707", "704") for sales
  discount_pct?: string;
  nedeductibil?: boolean;
}

export interface PurchaseDocRow {
  id_intrare: number;
  nr_intrare: string;
  nr_nir: string;
  cod: string;
  denumire: string;
  data: string;
  scadent: string;
  baza_tva: string;
  tva: string;
  total: string;
  neachitat: string;
  neachitat_bani: number;
  tva_neexigibil_bani: number;
  cod_valuta: string;
  curs_micro: number;
  validat: string;
  cont_fur: string;
  tvai: number;
  doc_kind: string;
  taxare_inversa: number;
  agent_cod: string;
}

export interface SaleDocRow {
  id_iesire: number;
  nr_iesire: string;
  cod: string;
  denumire: string;
  data: string;
  scadent: string;
  baza_tva: string;
  tva: string;
  total: string;
  neachitat: string;
  neachitat_bani: number;
  tva_neexigibil_bani: number;
  cod_valuta: string;
  curs_micro: number;
  validat: string;
  cont_cli: string;
  tvai: number;
  doc_kind: string;
  delivery_address: string;
  delegate_name: string;
  vehicle_no: string;
  agent_cod: string;
}

export class PurchasesService {
  private readonly journal: JournalRepo;
  private readonly suppliers: SuppliersRepo;
  private readonly periodLock: PeriodLockService;

  constructor(
    private readonly db: DbHandle,
    private readonly stockPort?: StockMovementPort
  ) {
    this.journal = new JournalRepo(db);
    this.suppliers = new SuppliersRepo(db as any);
    this.periodLock = new PeriodLockService(db);
  }

  private nextId(): number {
    const r = this.db.query<{ m: number | null }>(`SELECT MAX(id_intrare) as m FROM intrari`).get();
    return (r?.m ?? 0) + 1;
  }

  list(filter?: { fromDate?: string; toDate?: string }): PurchaseDocRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter?.fromDate) {
      clauses.push("data >= ?");
      params.push(filter.fromDate);
    }
    if (filter?.toDate) {
      clauses.push("data <= ?");
      params.push(filter.toDate);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<PurchaseDocRow, string[]>(
        `SELECT id_intrare, nr_intrare, nr_nir, cod, denumire, data, scadent, baza_tva, tva, total, neachitat,
                COALESCE(neachitat_bani, 0) as neachitat_bani,
                COALESCE(tva_neexigibil_bani, 0) as tva_neexigibil_bani,
                COALESCE(cod_valuta, 'RON') as cod_valuta,
                COALESCE(curs_micro, 10000) as curs_micro,
                validat, cont_fur, COALESCE(tvai, 0) as tvai,
                COALESCE(doc_kind, 'FACTURA') as doc_kind,
                COALESCE(taxare_inversa, 0) as taxare_inversa,
                COALESCE(agent_cod, '') as agent_cod
         FROM intrari ${where} ORDER BY data DESC, id_intrare DESC`
      )
      .all(...params);
  }

  getWithLines(id: number): { header: PurchaseDocRow; lines: Array<Record<string, unknown>> } | null {
    const header = this.getById(id);
    if (!header) return null;
    const lines = this.db
      .query<Record<string, unknown>, [number]>(
        `SELECT id_u, cod, denumire, gestiune, um, cantitate, pret_unita, tva_art, valoare, tva_ded, cont,
                COALESCE(discount_pct, '0') as discount_pct,
                COALESCE(nedeductibil, 0) as nedeductibil
         FROM intr_det WHERE id_intrare = ? ORDER BY id_u`
      )
      .all(id);
    return { header, lines };
  }

  getById(id: number): PurchaseDocRow | null {
    return (
      this.db
        .query<PurchaseDocRow, [number]>(
          `SELECT id_intrare, nr_intrare, nr_nir, cod, denumire, data, scadent, baza_tva, tva, total, neachitat,
                  COALESCE(neachitat_bani, 0) as neachitat_bani,
                  COALESCE(tva_neexigibil_bani, 0) as tva_neexigibil_bani,
                  COALESCE(cod_valuta, 'RON') as cod_valuta,
                  COALESCE(curs_micro, 10000) as curs_micro,
                  validat, cont_fur, COALESCE(tvai, 0) as tvai,
                  COALESCE(doc_kind, 'FACTURA') as doc_kind,
                  COALESCE(taxare_inversa, 0) as taxare_inversa,
                  COALESCE(agent_cod, '') as agent_cod
           FROM intrari WHERE id_intrare = ? LIMIT 1`
        )
        .get(id) ?? null
    );
  }

  create(input: {
    nr_intrare: string;
    nr_nir?: string;
    supplier_cod: string;
    data: string;
    scadent?: string;
    tvai?: boolean;
    cod_valuta?: string;
    curs?: string;
    doc_kind?: string;
    taxare_inversa?: boolean;
    agent_cod?: string;
    lines: DocumentLineInput[];
  }): PurchaseDocRow {
    this.periodLock.assertDateOpen(input.data, "Create purchase invoice");
    const sup = this.suppliers.getByCode(input.supplier_cod);
    if (!sup) throw new Error(`Supplier '${input.supplier_cod}' not found`);
    if (input.lines.length === 0) throw new Error("Purchase invoice requires at least one line");

    const valuta = (input.cod_valuta ?? "RON").trim().toUpperCase() || "RON";
    const curs = valuta === "RON" ? Decimal.from("1.0000") : Decimal.from(input.curs ?? "1.0000");

    const tx = this.db.transaction(() => {
      const id = this.nextId();
      let bazaTotal = Decimal.ZERO;
      let tvaTotal = Decimal.ZERO;

      let nextDetId =
        (this.db.query<{ m: number | null }>(`SELECT MAX(id_u) as m FROM intr_det`).get()?.m ?? 0) + 1;

      for (const l of input.lines) {
        const qty = Decimal.from(l.cantitate);
        const puRon = Decimal.from(l.pret_unita).mul(curs).round(4);
        const discPct = Decimal.from(l.discount_pct ?? "0");
        const factor = Decimal.from("100").sub(discPct).div("100", 6);
        const rate = Decimal.from(l.tva_art);
        const val = qty.mul(puRon).mul(factor).round(2);
        const tva = val.mul(rate).div("100", 2);
        bazaTotal = bazaTotal.add(val);
        tvaTotal = tvaTotal.add(tva);

        this.db
          .query(
            `INSERT INTO intr_det (
               _recno, id_u, id_intrare, cod, denumire, gestiune, um, tva_art, cantitate, pret_unita,
               valoare, valoare_bani, tva_ded, tva_bani, cont, discount_pct, nedeductibil
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            nextRecno(this.db, "intr_det"),
            nextDetId++,
            id,
            l.cod,
            l.denumire,
            l.gestiune ?? "",
            l.um ?? "BUC",
            rate.toFixed(2),
            qty.toFixed(3),
            puRon.toFixed(4),
            val.toFixed(2),
            val.toMinorUnits(2),
            tva.toFixed(2),
            tva.toMinorUnits(2),
            l.cont,
            discPct.toFixed(2),
            l.nedeductibil ? 1 : 0
          );
      }

      const isReverseCharge = Boolean(input.taxare_inversa);
      const total = isReverseCharge ? bazaTotal : bazaTotal.add(tvaTotal);
      const tvaBani = tvaTotal.toMinorUnits(2);
      const totalBani = total.toMinorUnits(2);

      this.db
        .query(
          `INSERT INTO intrari (
             _recno, id_intrare, nr_nir, nr_intrare, cod, denumire, tvai, data, scadent,
             neachitat, neachitat_bani, baza_tva, baza_bani, transp_lei, tva, tva_bani,
             tva_neexigibil_bani, total, total_bani, cod_valuta, curs_micro, validat, cont_fur, tip,
             doc_kind, taxare_inversa, agent_cod
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '0.00', ?, ?, ?, ?, ?, ?, ?, '', ?, 'F', ?, ?, ?)`
        )
        .run(
          nextRecno(this.db, "intrari"),
          id,
          input.nr_nir ?? "",
          input.nr_intrare.trim(),
          sup.cod,
          sup.denumire,
          input.tvai ? 1 : 0,
          input.data,
          input.scadent ?? input.data,
          total.toFixed(2),
          totalBani,
          bazaTotal.toFixed(2),
          bazaTotal.toMinorUnits(2),
          tvaTotal.toFixed(2),
          tvaBani,
          input.tvai && !isReverseCharge ? tvaBani : 0,
          total.toFixed(2),
          totalBani,
          valuta,
          curs.toMinorUnits(4),
          sup.analitic || "401",
          (input.doc_kind ?? "FACTURA").trim() || "FACTURA",
          isReverseCharge ? 1 : 0,
          (input.agent_cod ?? "").trim()
        );
      return this.getById(id)!;
    });
    return tx();
  }

  /** Validate purchase invoice and atomically post source-scoped `INTRARE` batch into `registru` (+ stock NIR lots if wired). */
  validate(idIntrare: number): PurchaseDocRow {
    const doc = this.getById(idIntrare);
    if (!doc) throw new Error(`Purchase ${idIntrare} not found`);
    this.periodLock.assertDateOpen(doc.data, "Validate purchase invoice");
    if (doc.validat === "V") return doc;

    const lines = this.db
      .query<
        { cod: string; gestiune: string; cantitate: string; pret_unita: string; cont: string; valoare: string; tva_ded: string },
        [number]
      >(
        `SELECT cod, COALESCE(gestiune, '') as gestiune, cantitate, pret_unita, cont, valoare, tva_ded
         FROM intr_det WHERE id_intrare = ? ORDER BY id_u`
      )
      .all(idIntrare);

    const vatAccount = doc.tvai ? "4428" : "4426";
    const cursStr = Decimal.fromMinorUnits(doc.curs_micro, 4).toFixed(4);
    const postings: PostJournalLine[] = [];

    for (const l of lines) {
      postings.push({
        data: doc.data,
        cont_d: l.cont,
        cont_c: doc.cont_fur,
        suma: l.valoare,
        cod_valuta: doc.cod_valuta !== "RON" ? doc.cod_valuta : "",
        curs: doc.cod_valuta !== "RON" ? cursStr : "0.0000",
        explicatie: `Factura intrare ${doc.nr_intrare} - ${doc.denumire}`,
        ndp: doc.nr_intrare,
        fel_d: "FF",
        tip: "I",
        cod: doc.cod,
      });
      if (Decimal.from(l.tva_ded).toMinorUnits(2) !== 0) {
        postings.push({
          data: doc.data,
          cont_d: doc.taxare_inversa ? "4426" : vatAccount,
          cont_c: doc.taxare_inversa ? "4427" : doc.cont_fur,
          suma: l.tva_ded,
          explicatie: `${doc.taxare_inversa ? "TVA taxare inversă" : "TVA intrare"} ${doc.nr_intrare} - ${doc.denumire}`,
          ndp: doc.nr_intrare,
          fel_d: "FF",
          tip: "I",
          cod: doc.cod,
        });
      }
    }

    const tx = this.db.transaction(() => {
      if (this.stockPort) {
        for (const l of lines) {
          if (l.gestiune.trim() && l.cont.trim().startsWith("3") && Decimal.from(l.cantitate).toMinorUnits(3) > 0) {
            this.stockPort.receiveForPurchase({
              doc_id: idIntrare,
              data: doc.data,
              nr_doc: doc.nr_nir || doc.nr_intrare,
              cod_art: l.cod,
              gestiune: l.gestiune,
              cantitate: l.cantitate,
              pret: l.pret_unita,
            });
          }
        }
      }
      this.journal.postSourceBatch({
        source_type: "INTRARE",
        source_id: idIntrare,
        posted_date: doc.data,
        lines: postings,
      });
      this.db.query(`UPDATE intrari SET validat = 'V' WHERE id_intrare = ?`).run(idIntrare);
      return this.getById(idIntrare)!;
    });
    return tx();
  }

  /** Unvalidate purchase invoice and delete ONLY its `INTRARE` batch from `registru` (+ stock NIR lots if unconsumed). */
  unvalidate(idIntrare: number): PurchaseDocRow {
    const doc = this.getById(idIntrare);
    if (!doc) throw new Error(`Purchase ${idIntrare} not found`);
    this.periodLock.assertDateOpen(doc.data, "Unvalidate purchase invoice");

    const totalBani = Decimal.from(doc.total).toMinorUnits(2);
    const unpaidBani = doc.neachitat_bani || Decimal.from(doc.neachitat).toMinorUnits(2);
    if (totalBani > 0 && unpaidBani < totalBani) {
      throw new ConflictError(
        `Cannot unvalidate purchase invoice '${doc.nr_intrare}': settlements already exist (unpaid ${doc.neachitat} of ${doc.total})`
      );
    }

    const tx = this.db.transaction(() => {
      if (this.stockPort) {
        this.stockPort.reversePurchaseReceipts(idIntrare);
      }
      this.journal.deleteSourceBatch("INTRARE", idIntrare);
      this.db.query(`UPDATE intrari SET validat = '' WHERE id_intrare = ?`).run(idIntrare);
      return this.getById(idIntrare)!;
    });
    return tx();
  }

  /** Delete an unvalidated purchase invoice draft and its detail lines. */
  delete(idIntrare: number): { deleted: boolean; id_intrare: number } {
    const doc = this.getById(idIntrare);
    if (!doc) throw new Error(`Purchase ${idIntrare} not found`);
    this.periodLock.assertDateOpen(doc.data, "Delete purchase invoice");
    if (doc.validat === "V") {
      throw new ConflictError(`Factura de intrare '${doc.nr_intrare}' este validată; devalidați-o înainte de ștergere.`);
    }
    const tx = this.db.transaction(() => {
      this.db.query(`DELETE FROM intr_det WHERE id_intrare = ?`).run(idIntrare);
      this.db.query(`DELETE FROM intrari WHERE id_intrare = ?`).run(idIntrare);
      return { deleted: true, id_intrare: idIntrare };
    });
    return tx();
  }

  /** Create a draft storno (credit-note reversal) from a validated purchase invoice (`<nr>s` with negated quantities). */
  storno(idIntrare: number, data?: string): PurchaseDocRow {
    const full = this.getWithLines(idIntrare);
    if (!full) throw new Error(`Purchase ${idIntrare} not found`);
    if (full.header.validat !== "V") {
      throw new ConflictError(`Factura de intrare '${full.header.nr_intrare}' trebuie să fie validată pentru stornare.`);
    }
    const stornoDate = data?.trim() || new Date().toISOString().slice(0, 10);
    const cursStr = Decimal.fromMinorUnits(full.header.curs_micro, 4).toFixed(4);
    const negLines: DocumentLineInput[] = full.lines.map((l) => {
      const q = Decimal.from(String(l.cantitate ?? "0"));
      const puRon = Decimal.from(String(l.pret_unita ?? "0"));
      const puCurr =
        full.header.cod_valuta !== "RON" && full.header.curs_micro > 0
          ? puRon.div(Decimal.from(cursStr), 4)
          : puRon;
      return {
        cod: String(l.cod ?? ""),
        denumire: String(l.denumire ?? ""),
        gestiune: String(l.gestiune ?? ""),
        um: String(l.um ?? "BUC"),
        cantitate: Decimal.ZERO.sub(q).toFixed(3),
        pret_unita: puCurr.toFixed(4),
        tva_art: String(l.tva_art ?? "21"),
        cont: String(l.cont ?? "628"),
      };
    });
    return this.create({
      nr_intrare: `${full.header.nr_intrare}s`,
      nr_nir: full.header.nr_nir ? `${full.header.nr_nir}s` : "",
      supplier_cod: full.header.cod,
      data: stornoDate,
      scadent: stornoDate,
      tvai: Boolean(full.header.tvai),
      cod_valuta: full.header.cod_valuta,
      curs: cursStr,
      lines: negLines,
    });
  }

  /** Replace an unvalidated purchase invoice draft header & lines. */
  update(
    idIntrare: number,
    input: {
      nr_intrare: string;
      nr_nir?: string;
      supplier_cod: string;
      data: string;
      scadent?: string;
      tvai?: boolean;
      cod_valuta?: string;
      curs?: string;
      doc_kind?: string;
      taxare_inversa?: boolean;
      agent_cod?: string;
      lines: DocumentLineInput[];
    }
  ): PurchaseDocRow {
    const existing = this.getById(idIntrare);
    if (!existing) throw new Error(`Purchase ${idIntrare} not found`);
    this.periodLock.assertDateOpen(existing.data, "Edit purchase invoice");
    this.periodLock.assertDateOpen(input.data, "Edit purchase invoice");
    if (existing.validat === "V") {
      throw new ConflictError(`Factura de intrare '${existing.nr_intrare}' este validată; devalidați-o înainte de editare.`);
    }
    const sup = this.suppliers.getByCode(input.supplier_cod);
    if (!sup) throw new Error(`Supplier '${input.supplier_cod}' not found`);
    if (input.lines.length === 0) throw new Error("Purchase invoice requires at least one line");

    const valuta = (input.cod_valuta ?? "RON").trim().toUpperCase() || "RON";
    const curs = valuta === "RON" ? Decimal.from("1.0000") : Decimal.from(input.curs ?? "1.0000");

    const tx = this.db.transaction(() => {
      this.db.query(`DELETE FROM intr_det WHERE id_intrare = ?`).run(idIntrare);
      let bazaTotal = Decimal.ZERO;
      let tvaTotal = Decimal.ZERO;
      let nextDetId =
        (this.db.query<{ m: number | null }>(`SELECT MAX(id_u) as m FROM intr_det`).get()?.m ?? 0) + 1;

      for (const l of input.lines) {
        const qty = Decimal.from(l.cantitate);
        const puRon = Decimal.from(l.pret_unita).mul(curs).round(4);
        const discPct = Decimal.from(l.discount_pct ?? "0");
        const factor = Decimal.from("100").sub(discPct).div("100", 6);
        const rate = Decimal.from(l.tva_art);
        const val = qty.mul(puRon).mul(factor).round(2);
        const tva = val.mul(rate).div("100", 2);
        bazaTotal = bazaTotal.add(val);
        tvaTotal = tvaTotal.add(tva);
        this.db
          .query(
            `INSERT INTO intr_det (
               _recno, id_u, id_intrare, cod, denumire, gestiune, um, tva_art, cantitate, pret_unita,
               valoare, valoare_bani, tva_ded, tva_bani, cont, discount_pct, nedeductibil
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            nextRecno(this.db, "intr_det"),
            nextDetId++,
            idIntrare,
            l.cod,
            l.denumire,
            l.gestiune ?? "",
            l.um ?? "BUC",
            rate.toFixed(2),
            qty.toFixed(3),
            puRon.toFixed(4),
            val.toFixed(2),
            val.toMinorUnits(2),
            tva.toFixed(2),
            tva.toMinorUnits(2),
            l.cont,
            discPct.toFixed(2),
            l.nedeductibil ? 1 : 0
          );
      }
      const isReverseCharge = Boolean(input.taxare_inversa);
      const total = isReverseCharge ? bazaTotal : bazaTotal.add(tvaTotal);
      const tvaBani = tvaTotal.toMinorUnits(2);
      const totalBani = total.toMinorUnits(2);
      this.db
        .query(
          `UPDATE intrari SET
             nr_nir = ?, nr_intrare = ?, cod = ?, denumire = ?, tvai = ?, data = ?, scadent = ?,
             neachitat = ?, neachitat_bani = ?, baza_tva = ?, baza_bani = ?, tva = ?, tva_bani = ?,
             tva_neexigibil_bani = ?, total = ?, total_bani = ?, cod_valuta = ?, curs_micro = ?, cont_fur = ?,
             doc_kind = ?, taxare_inversa = ?, agent_cod = ?
           WHERE id_intrare = ?`
        )
        .run(
          input.nr_nir ?? existing.nr_nir,
          input.nr_intrare.trim(),
          sup.cod,
          sup.denumire,
          input.tvai ? 1 : 0,
          input.data,
          input.scadent ?? input.data,
          total.toFixed(2),
          totalBani,
          bazaTotal.toFixed(2),
          bazaTotal.toMinorUnits(2),
          tvaTotal.toFixed(2),
          tvaBani,
          input.tvai && !isReverseCharge ? tvaBani : 0,
          total.toFixed(2),
          totalBani,
          valuta,
          curs.toMinorUnits(4),
          sup.analitic || "401",
          (input.doc_kind ?? existing.doc_kind ?? "FACTURA").trim() || "FACTURA",
          isReverseCharge ? 1 : 0,
          (input.agent_cod ?? existing.agent_cod ?? "").trim(),
          idIntrare
        );
      return this.getById(idIntrare)!;
    });
    return tx();
  }
}

export class SalesService {
  private readonly journal: JournalRepo;
  private readonly customers: CustomersRepo;
  private readonly periodLock: PeriodLockService;

  constructor(
    private readonly db: DbHandle,
    private readonly stockPort?: StockMovementPort
  ) {
    this.journal = new JournalRepo(db);
    this.customers = new CustomersRepo(db as any);
    this.periodLock = new PeriodLockService(db);
  }

  /** Clean sequential ID starting at 1 — `journal_batches` provenance prevents any collision with `intrari`! */
  private nextId(): number {
    const r = this.db.query<{ m: number | null }>(`SELECT MAX(id_iesire) as m FROM iesiri`).get()?.m ?? 0;
    return r + 1;
  }

  list(filter?: { fromDate?: string; toDate?: string }): SaleDocRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter?.fromDate) {
      clauses.push("data >= ?");
      params.push(filter.fromDate);
    }
    if (filter?.toDate) {
      clauses.push("data <= ?");
      params.push(filter.toDate);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<SaleDocRow, string[]>(
        `SELECT id_iesire, nr_iesire, cod, denumire, data, scadent, baza_tva, tva, total, neachitat,
                COALESCE(neachitat_bani, 0) as neachitat_bani,
                COALESCE(tva_neexigibil_bani, 0) as tva_neexigibil_bani,
                COALESCE(cod_valuta, 'RON') as cod_valuta,
                COALESCE(curs_micro, 10000) as curs_micro,
                validat, cont_cli, COALESCE(tvai, 0) as tvai,
                COALESCE(doc_kind, 'FACTURA') as doc_kind,
                COALESCE(delivery_address, '') as delivery_address,
                COALESCE(delegate_name, '') as delegate_name,
                COALESCE(vehicle_no, '') as vehicle_no,
                COALESCE(agent_cod, '') as agent_cod
         FROM iesiri ${where} ORDER BY data DESC, id_iesire DESC`
      )
      .all(...params);
  }

  getWithLines(id: number): { header: SaleDocRow; lines: Array<Record<string, unknown>> } | null {
    const header = this.getById(id);
    if (!header) return null;
    const lines = this.db
      .query<Record<string, unknown>, [number]>(
        `SELECT id_u, cod, denumire, gestiune, um, cantitate, pret_unita, tva_art, valoare, tva_ded, cont,
                COALESCE(discount_pct, '0') as discount_pct
         FROM ies_det WHERE id_iesire = ? ORDER BY id_u`
      )
      .all(id);
    return { header, lines };
  }

  getById(id: number): SaleDocRow | null {
    return (
      this.db
        .query<SaleDocRow, [number]>(
          `SELECT id_iesire, nr_iesire, cod, denumire, data, scadent, baza_tva, tva, total, neachitat,
                  COALESCE(neachitat_bani, 0) as neachitat_bani,
                  COALESCE(tva_neexigibil_bani, 0) as tva_neexigibil_bani,
                  COALESCE(cod_valuta, 'RON') as cod_valuta,
                  COALESCE(curs_micro, 10000) as curs_micro,
                  validat, cont_cli, COALESCE(tvai, 0) as tvai,
                  COALESCE(doc_kind, 'FACTURA') as doc_kind,
                  COALESCE(delivery_address, '') as delivery_address,
                  COALESCE(delegate_name, '') as delegate_name,
                  COALESCE(vehicle_no, '') as vehicle_no,
                  COALESCE(agent_cod, '') as agent_cod
           FROM iesiri WHERE id_iesire = ? LIMIT 1`
        )
        .get(id) ?? null
    );
  }

  create(input: {
    nr_iesire: string;
    customer_cod: string;
    data: string;
    scadent?: string;
    tvai?: boolean;
    cod_valuta?: string;
    curs?: string;
    doc_kind?: string;
    delivery_address?: string;
    delegate_name?: string;
    vehicle_no?: string;
    agent_cod?: string;
    lines: DocumentLineInput[];
  }): SaleDocRow {
    this.periodLock.assertDateOpen(input.data, "Create sales invoice");
    const cli = this.customers.getByCode(input.customer_cod);
    if (!cli) throw new Error(`Customer '${input.customer_cod}' not found`);
    if (input.lines.length === 0) throw new Error("Sales invoice requires at least one line");

    const valuta = (input.cod_valuta ?? "RON").trim().toUpperCase() || "RON";
    const curs = valuta === "RON" ? Decimal.from("1.0000") : Decimal.from(input.curs ?? "1.0000");

    const tx = this.db.transaction(() => {
      const id = this.nextId();
      let bazaTotal = Decimal.ZERO;
      let tvaTotal = Decimal.ZERO;

      let nextDetId =
        (this.db.query<{ m: number | null }>(`SELECT MAX(id_u) as m FROM ies_det`).get()?.m ?? 0) + 1;

      for (const l of input.lines) {
        const qty = Decimal.from(l.cantitate);
        const puRon = Decimal.from(l.pret_unita).mul(curs).round(4);
        const discPct = Decimal.from(l.discount_pct ?? "0");
        const factor = Decimal.from("100").sub(discPct).div("100", 6);
        const rate = Decimal.from(l.tva_art);
        const val = qty.mul(puRon).mul(factor).round(2);
        const tva = val.mul(rate).div("100", 2);
        bazaTotal = bazaTotal.add(val);
        tvaTotal = tvaTotal.add(tva);

        this.db
          .query(
            `INSERT INTO ies_det (
               _recno, id_u, id_iesire, gestiune, cod, denumire, um, tva_art, cantitate, pret_unita,
               valoare, valoare_bani, tva_ded, tva_bani, cont, discount_pct
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            nextRecno(this.db, "ies_det"),
            nextDetId++,
            id,
            l.gestiune ?? "",
            l.cod,
            l.denumire,
            l.um ?? "BUC",
            rate.toFixed(2),
            qty.toFixed(3),
            puRon.toFixed(4),
            val.toFixed(2),
            val.toMinorUnits(2),
            tva.toFixed(2),
            tva.toMinorUnits(2),
            l.cont,
            discPct.toFixed(2)
          );
      }

      const total = bazaTotal.add(tvaTotal);
      const tvaBani = tvaTotal.toMinorUnits(2);
      const totalBani = total.toMinorUnits(2);

      this.db
        .query(
          `INSERT INTO iesiri (
             _recno, nr_iesire, id_iesire, cod, denumire, tvai, data, scadent,
             baza_tva, baza_bani, tva, tva_bani, tva_neexigibil_bani, validat,
             total, total_bani, neachitat, neachitat_bani, cod_valuta, curs_micro, adaos, cont_cli, tip,
             doc_kind, delivery_address, delegate_name, vehicle_no, agent_cod
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, '0.00', ?, 'F', ?, ?, ?, ?, ?)`
        )
        .run(
          nextRecno(this.db, "iesiri"),
          input.nr_iesire.trim(),
          id,
          cli.cod,
          cli.denumire,
          input.tvai ? 1 : 0,
          input.data,
          input.scadent ?? input.data,
          bazaTotal.toFixed(2),
          bazaTotal.toMinorUnits(2),
          tvaTotal.toFixed(2),
          tvaBani,
          input.tvai ? tvaBani : 0,
          total.toFixed(2),
          totalBani,
          total.toFixed(2),
          totalBani,
          valuta,
          curs.toMinorUnits(4),
          cli.analitic || "4111",
          (input.doc_kind ?? "FACTURA").trim() || "FACTURA",
          (input.delivery_address ?? "").trim(),
          (input.delegate_name ?? "").trim(),
          (input.vehicle_no ?? "").trim(),
          (input.agent_cod ?? "").trim()
        );
      return this.getById(id)!;
    });
    return tx();
  }

  validate(idIesire: number, options?: { method?: "FIFO" | "CMP" }): SaleDocRow {
    const doc = this.getById(idIesire);
    if (!doc) throw new Error(`Sale ${idIesire} not found`);
    this.periodLock.assertDateOpen(doc.data, "Validate sales invoice");
    if (doc.validat === "V") return doc;

    const lines = this.db
      .query<
        { cod: string; denumire: string; gestiune: string; cantitate: string; cont: string; valoare: string; tva_ded: string },
        [number]
      >(
        `SELECT cod, denumire, COALESCE(gestiune, '') as gestiune, cantitate, cont, valoare, tva_ded
         FROM ies_det WHERE id_iesire = ? ORDER BY id_u`
      )
      .all(idIesire);

    const vatAccount = doc.tvai ? "4428" : "4427";
    const cursStr = Decimal.fromMinorUnits(doc.curs_micro, 4).toFixed(4);

    const tx = this.db.transaction(() => {
      const postings: PostJournalLine[] = [];

      for (const l of lines) {
        postings.push({
          data: doc.data,
          cont_d: doc.cont_cli,
          cont_c: l.cont,
          suma: l.valoare,
          cod_valuta: doc.cod_valuta !== "RON" ? doc.cod_valuta : "",
          curs: doc.cod_valuta !== "RON" ? cursStr : "0.0000",
          explicatie: `Factura iesire ${doc.nr_iesire} - ${doc.denumire}`,
          ndp: doc.nr_iesire,
          fel_d: "FF",
          tip: "E",
          cod: doc.cod,
        });
        if (Decimal.from(l.tva_ded).toMinorUnits(2) !== 0) {
          postings.push({
            data: doc.data,
            cont_d: doc.cont_cli,
            cont_c: vatAccount,
            suma: l.tva_ded,
            explicatie: `TVA iesire ${doc.nr_iesire} - ${doc.denumire}`,
            ndp: doc.nr_iesire,
            fel_d: "FF",
            tip: "E",
            cod: doc.cod,
          });
        }

        // Cross-domain stock discharge & COGS posting when a warehouse is specified on goods/finished-product lines
        if (
          this.stockPort &&
          l.gestiune.trim() &&
          Decimal.from(l.cantitate).toMinorUnits(3) > 0 &&
          (l.cont.startsWith("707") || l.cont.startsWith("701"))
        ) {
          const cogs = this.stockPort.consumeForSale({
            doc_id: idIesire,
            data: doc.data,
            nr_doc: doc.nr_iesire,
            cod_art: l.cod,
            gestiune: l.gestiune,
            cantitate: l.cantitate,
            method: options?.method ?? "FIFO",
          });
          if (Decimal.from(cogs.total_cost).toMinorUnits(2) > 0) {
            const isFinished = l.cont.startsWith("701");
            postings.push({
              data: doc.data,
              cont_d: isFinished ? "711" : "607",
              cont_c: isFinished ? "345" : "371",
              suma: cogs.total_cost,
              explicatie: `Descarcare gestiune ${doc.nr_iesire} - ${l.denumire}`,
              ndp: doc.nr_iesire,
              fel_d: "FF",
              tip: "E",
              cod: doc.cod,
            });
          }
        }
      }

      this.journal.postSourceBatch({
        source_type: "IESIRE",
        source_id: idIesire,
        posted_date: doc.data,
        lines: postings,
      });
      this.db.query(`UPDATE iesiri SET validat = 'V' WHERE id_iesire = ?`).run(idIesire);
      return this.getById(idIesire)!;
    });
    return tx();
  }

  unvalidate(idIesire: number): SaleDocRow {
    const doc = this.getById(idIesire);
    if (!doc) throw new Error(`Sale ${idIesire} not found`);
    this.periodLock.assertDateOpen(doc.data, "Unvalidate sales invoice");

    const totalBani = Decimal.from(doc.total).toMinorUnits(2);
    const unpaidBani = doc.neachitat_bani || Decimal.from(doc.neachitat).toMinorUnits(2);
    if (totalBani > 0 && unpaidBani < totalBani) {
      throw new ConflictError(
        `Cannot unvalidate sales invoice '${doc.nr_iesire}': collections already exist (unpaid ${doc.neachitat} of ${doc.total})`
      );
    }

    const tx = this.db.transaction(() => {
      if (this.stockPort) {
        this.stockPort.reverseSaleConsumptions(idIesire);
      }
      this.journal.deleteSourceBatch("IESIRE", idIesire);
      this.db.query(`UPDATE iesiri SET validat = '' WHERE id_iesire = ?`).run(idIesire);
      return this.getById(idIesire)!;
    });
    return tx();
  }

  /** Delete an unvalidated sales invoice draft and its detail lines. */
  delete(idIesire: number): { deleted: boolean; id_iesire: number } {
    const doc = this.getById(idIesire);
    if (!doc) throw new Error(`Sale ${idIesire} not found`);
    this.periodLock.assertDateOpen(doc.data, "Delete sales invoice");
    if (doc.validat === "V") {
      throw new ConflictError(`Factura de ieșire '${doc.nr_iesire}' este validată; devalidați-o înainte de ștergere.`);
    }
    const tx = this.db.transaction(() => {
      this.db.query(`DELETE FROM ies_det WHERE id_iesire = ?`).run(idIesire);
      this.db.query(`DELETE FROM iesiri WHERE id_iesire = ?`).run(idIesire);
      return { deleted: true, id_iesire: idIesire };
    });
    return tx();
  }

  /** Create a draft storno (credit-note reversal) from a validated sales invoice (`<nr>s` with negated quantities). */
  storno(idIesire: number, data?: string): SaleDocRow {
    const full = this.getWithLines(idIesire);
    if (!full) throw new Error(`Sale ${idIesire} not found`);
    if (full.header.validat !== "V") {
      throw new ConflictError(`Factura de ieșire '${full.header.nr_iesire}' trebuie să fie validată pentru stornare.`);
    }
    const stornoDate = data?.trim() || new Date().toISOString().slice(0, 10);
    const cursStr = Decimal.fromMinorUnits(full.header.curs_micro, 4).toFixed(4);
    const negLines: DocumentLineInput[] = full.lines.map((l) => {
      const q = Decimal.from(String(l.cantitate ?? "0"));
      const puRon = Decimal.from(String(l.pret_unita ?? "0"));
      const puCurr =
        full.header.cod_valuta !== "RON" && full.header.curs_micro > 0
          ? puRon.div(Decimal.from(cursStr), 4)
          : puRon;
      return {
        cod: String(l.cod ?? ""),
        denumire: String(l.denumire ?? ""),
        gestiune: String(l.gestiune ?? ""),
        um: String(l.um ?? "BUC"),
        cantitate: Decimal.ZERO.sub(q).toFixed(3),
        pret_unita: puCurr.toFixed(4),
        tva_art: String(l.tva_art ?? "21"),
        cont: String(l.cont ?? "704"),
      };
    });
    return this.create({
      nr_iesire: `${full.header.nr_iesire}s`,
      customer_cod: full.header.cod,
      data: stornoDate,
      scadent: stornoDate,
      tvai: Boolean(full.header.tvai),
      cod_valuta: full.header.cod_valuta,
      curs: cursStr,
      lines: negLines,
    });
  }

  /** Replace an unvalidated sales invoice draft header & lines. */
  update(
    idIesire: number,
    input: {
      nr_iesire: string;
      customer_cod: string;
      data: string;
      scadent?: string;
      tvai?: boolean;
      cod_valuta?: string;
      curs?: string;
      doc_kind?: string;
      delivery_address?: string;
      delegate_name?: string;
      vehicle_no?: string;
      agent_cod?: string;
      lines: DocumentLineInput[];
    }
  ): SaleDocRow {
    const existing = this.getById(idIesire);
    if (!existing) throw new Error(`Sale ${idIesire} not found`);
    this.periodLock.assertDateOpen(existing.data, "Edit sales invoice");
    this.periodLock.assertDateOpen(input.data, "Edit sales invoice");
    if (existing.validat === "V") {
      throw new ConflictError(`Factura de ieșire '${existing.nr_iesire}' este validată; devalidați-o înainte de editare.`);
    }
    const cli = this.customers.getByCode(input.customer_cod);
    if (!cli) throw new Error(`Customer '${input.customer_cod}' not found`);
    if (input.lines.length === 0) throw new Error("Sales invoice requires at least one line");

    const valuta = (input.cod_valuta ?? "RON").trim().toUpperCase() || "RON";
    const curs = valuta === "RON" ? Decimal.from("1.0000") : Decimal.from(input.curs ?? "1.0000");

    const tx = this.db.transaction(() => {
      this.db.query(`DELETE FROM ies_det WHERE id_iesire = ?`).run(idIesire);
      let bazaTotal = Decimal.ZERO;
      let tvaTotal = Decimal.ZERO;
      let nextDetId =
        (this.db.query<{ m: number | null }>(`SELECT MAX(id_u) as m FROM ies_det`).get()?.m ?? 0) + 1;

      for (const l of input.lines) {
        const qty = Decimal.from(l.cantitate);
        const puRon = Decimal.from(l.pret_unita).mul(curs).round(4);
        const discPct = Decimal.from(l.discount_pct ?? "0");
        const factor = Decimal.from("100").sub(discPct).div("100", 6);
        const rate = Decimal.from(l.tva_art);
        const val = qty.mul(puRon).mul(factor).round(2);
        const tva = val.mul(rate).div("100", 2);
        bazaTotal = bazaTotal.add(val);
        tvaTotal = tvaTotal.add(tva);
        this.db
          .query(
            `INSERT INTO ies_det (
               _recno, id_u, id_iesire, gestiune, cod, denumire, um, tva_art, cantitate, pret_unita,
               valoare, valoare_bani, tva_ded, tva_bani, cont, discount_pct
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            nextRecno(this.db, "ies_det"),
            nextDetId++,
            idIesire,
            l.gestiune ?? "",
            l.cod,
            l.denumire,
            l.um ?? "BUC",
            rate.toFixed(2),
            qty.toFixed(3),
            puRon.toFixed(4),
            val.toFixed(2),
            val.toMinorUnits(2),
            tva.toFixed(2),
            tva.toMinorUnits(2),
            l.cont,
            discPct.toFixed(2)
          );
      }
      const total = bazaTotal.add(tvaTotal);
      const tvaBani = tvaTotal.toMinorUnits(2);
      const totalBani = total.toMinorUnits(2);
      this.db
        .query(
          `UPDATE iesiri SET
             nr_iesire = ?, cod = ?, denumire = ?, tvai = ?, data = ?, scadent = ?,
             baza_tva = ?, baza_bani = ?, tva = ?, tva_bani = ?, tva_neexigibil_bani = ?,
             total = ?, total_bani = ?, neachitat = ?, neachitat_bani = ?, cod_valuta = ?, curs_micro = ?, cont_cli = ?,
             doc_kind = ?, delivery_address = ?, delegate_name = ?, vehicle_no = ?, agent_cod = ?
           WHERE id_iesire = ?`
        )
        .run(
          input.nr_iesire.trim(),
          cli.cod,
          cli.denumire,
          input.tvai ? 1 : 0,
          input.data,
          input.scadent ?? input.data,
          bazaTotal.toFixed(2),
          bazaTotal.toMinorUnits(2),
          tvaTotal.toFixed(2),
          tvaBani,
          input.tvai ? tvaBani : 0,
          total.toFixed(2),
          totalBani,
          total.toFixed(2),
          totalBani,
          valuta,
          curs.toMinorUnits(4),
          cli.analitic || "4111",
          (input.doc_kind ?? existing.doc_kind ?? "FACTURA").trim() || "FACTURA",
          (input.delivery_address ?? existing.delivery_address ?? "").trim(),
          (input.delegate_name ?? existing.delegate_name ?? "").trim(),
          (input.vehicle_no ?? existing.vehicle_no ?? "").trim(),
          (input.agent_cod ?? existing.agent_cod ?? "").trim(),
          idIesire
        );
      return this.getById(idIesire)!;
    });
    return tx();
  }
}
