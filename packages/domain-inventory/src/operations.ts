import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { nextRecno } from "@libreconta/domain-master";
import { JournalRepo, PeriodLockService, type PostJournalLine } from "@libreconta/domain-accounting";
import { StockLedgerService } from "./stock.ts";

export interface InventoryObjectRow {
  id: number;
  nr_bon: string;
  data: string;
  gestiune: string;
  cod_art: string;
  denumire: string;
  cantitate: string;
  pret: string;
  valoare: string;
  gestionar: string;
  stare: "IN_FOLOSINTA" | "CASAT";
  id_nota: number;
}

export interface StockSerialRow {
  id: number;
  cod_art: string;
  gestiune: string;
  lot: string;
  serial_no: string;
  data_intrare: string;
  data_expirare: string;
  status: "IN_STOC" | "IESIT";
  nr_doc_in: string;
  nr_doc_out: string;
}

export interface RepricingPvRow {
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
  id_nota: number;
}

export interface PhysicalInventoryRow {
  id: number;
  nr_inv: string;
  data: string;
  gestiune: string;
  cod_art: string;
  denumire: string;
  stoc_scriptic: string;
  stoc_faptic: string;
  diferenta: string;
  pret_unitar: string;
  valoare_diferenta: string;
  id_nota: number;
}

/**
 * Extended Inventory Operations (`bonuri_oi`, `preluare`, `stoc_desc`, `import_xls`, `s_special`,
 * `pv_pv`/`pv_general`, `loturi`/`serii`/`serii_ies`, `s_reglari`, `s_inventar`).
 */
export class InventoryOperationsService {
  private readonly stock: StockLedgerService;
  private readonly journal: JournalRepo;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.stock = new StockLedgerService(db);
    this.journal = new JournalRepo(db);
    this.periodLock = new PeriodLockService(db);
  }

  // --- 1. Inventory Objects Put Into Use (`bonuri_oi` / `s_oi`: 603 = 303 + 8035 tracking) ---
  listOI(stare?: string): InventoryObjectRow[] {
    if (stare?.trim()) {
      return this.db
        .query<InventoryObjectRow, [string]>(`SELECT * FROM obiecte_inventar WHERE stare = ? ORDER BY data DESC, id DESC`)
        .all(stare.trim().toUpperCase());
    }
    return this.db.query<InventoryObjectRow, []>(`SELECT * FROM obiecte_inventar ORDER BY data DESC, id DESC`).all();
  }

  putIntoUseOI(input: {
    nr_bon: string;
    data: string;
    gestiune: string;
    cod_art: string;
    denumire: string;
    cantitate: string;
    gestionar?: string;
  }): InventoryObjectRow {
    this.periodLock.assertDateOpen(input.data, "Put inventory object into use");
    const tx = this.db.transaction(() => {
      const docId = Date.now() % 1_000_000;
      const c = this.stock.consumeStock({
        doc_id: docId,
        data: input.data,
        cod_art: input.cod_art,
        gestiune: input.gestiune,
        cantitate: input.cantitate,
        method: "FIFO",
        tip_doc: "OI",
        nr_doc: input.nr_bon,
      });
      const idNota = this.journal.postSourceBatch({
        source_type: "BON_CONSUM",
        source_id: `OI-${input.nr_bon}-${docId}`,
        posted_date: input.data,
        lines: [
          {
            data: input.data,
            cont_d: "603",
            cont_c: "303",
            suma: c.total_cost,
            explicatie: `Dare in folosinta OI ${input.nr_bon} - ${input.denumire} (8035)`,
            ndp: input.nr_bon,
            fel_d: "OI",
            tip: "N",
          },
        ],
      });
      const res = this.db
        .query(
          `INSERT INTO obiecte_inventar (nr_bon, data, gestiune, cod_art, denumire, cantitate, pret, valoare, gestionar, stare, id_nota)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'IN_FOLOSINTA', ?)`
        )
        .run(
          input.nr_bon.trim(),
          input.data,
          input.gestiune.trim(),
          input.cod_art.trim(),
          input.denumire.trim(),
          c.quantity,
          c.unit_cost,
          c.total_cost,
          input.gestionar?.trim() ?? "",
          idNota
        );
      return this.db.query<InventoryObjectRow, [number]>(`SELECT * FROM obiecte_inventar WHERE id = ?`).get(Number(res.lastInsertRowid))!;
    });
    return tx();
  }

  scrapOI(id: number): InventoryObjectRow {
    this.db.query(`UPDATE obiecte_inventar SET stare = 'CASAT' WHERE id = ?`).run(id);
    const row = this.db.query<InventoryObjectRow, [number]>(`SELECT * FROM obiecte_inventar WHERE id = ?`).get(id);
    if (!row) throw new Error(`Inventory object #${id} not found`);
    return row;
  }

  // --- 2. Opening Stock (`preluare`) ---
  receiveOpeningStock(input: {
    data: string;
    rows: Array<{ cod_art: string; gestiune: string; cantitate: string; pret: string; lot?: string }>;
  }): { imported: number } {
    this.periodLock.assertDateOpen(input.data, "Opening stock entry");
    const tx = this.db.transaction(() => {
      let count = 0;
      for (const r of input.rows) {
        if (!r.cod_art.trim() || Number(r.cantitate) <= 0) continue;
        const idU = this.stock.receiveGoods({
          doc_id: 0,
          data: input.data,
          cod_art: r.cod_art.trim(),
          gestiune: r.gestiune.trim(),
          cantitate: r.cantitate,
          pret: r.pret,
          tip_doc: "SI",
          nr_doc: "PRELUARE",
        });
        if (r.lot?.trim()) {
          this.db.query(`UPDATE miscari SET lot = ? WHERE id_u = ?`).run(r.lot.trim(), idU);
        }
        count++;
      }
      return { imported: count };
    });
    return tx();
  }

  // --- 3. Manual Stock Discharge (`stoc_desc`) from an explicit lot `id_u` ---
  manualDischarge(input: {
    lot_id_u: number;
    data: string;
    cantitate: string;
    nr_doc: string;
    cont_che?: string;
    cont_stoc?: string;
    explicatie?: string;
  }): { id_nota: number; cost: string; remaining_lot_qty: string } {
    this.periodLock.assertDateOpen(input.data, "Manual stock discharge");
    const lot = this.db
      .query<{ id_u: number; cod_art: string; gestiune: string; cant_nesti_milli: number; pret_micro: number }, [number]>(
        `SELECT id_u, cod_art, gestiune, COALESCE(cant_nesti_milli, 0) as cant_nesti_milli, COALESCE(pret_micro, 0) as pret_micro
         FROM miscari WHERE id_u = ?`
      )
      .get(input.lot_id_u);
    if (!lot) throw new Error(`Stock lot #${input.lot_id_u} not found`);
    const qty = Decimal.from(input.cantitate);
    const qtyMilli = qty.toMinorUnits(3);
    if (qtyMilli <= 0 || qtyMilli > lot.cant_nesti_milli) {
      throw new Error(`Invalid discharge quantity ${input.cantitate} (available: ${Decimal.fromMinorUnits(lot.cant_nesti_milli, 3).toFixed(3)})`);
    }

    const tx = this.db.transaction(() => {
      const remMilli = lot.cant_nesti_milli - qtyMilli;
      const unitCost = Decimal.fromMinorUnits(lot.pret_micro, 4);
      const cost = qty.mul(unitCost).round(2);
      this.db
        .query(`UPDATE miscari SET cant_nesti = ?, cant_nesti_milli = ? WHERE id_u = ?`)
        .run(Decimal.fromMinorUnits(remMilli, 3).toFixed(3), remMilli, lot.id_u);

      const maxRow = this.db.query<{ m: number | null }>(`SELECT MAX(id_u) as m FROM miscari`).get();
      const outIdU = (maxRow?.m ?? 0) + 1;
      const negQty = Decimal.ZERO.sub(qty);

      this.db
        .query(
          `INSERT INTO miscari (
             _recno, id_u, id, data, cod_art, gestiune, cantitate, cant_milli,
             cant_nesti, cant_nesti_milli, pret, pret_micro, tip_doc, nr_doc, suma_desc, suma_desc_bani
           ) VALUES (?, ?, 0, ?, ?, ?, ?, ?, '0.000', 0, ?, ?, 'DM', ?, ?, ?)`
        )
        .run(
          nextRecno(this.db, "miscari"),
          outIdU,
          input.data,
          lot.cod_art,
          lot.gestiune,
          negQty.toFixed(3),
          -qtyMilli,
          unitCost.toFixed(4),
          lot.pret_micro,
          input.nr_doc.trim(),
          cost.toFixed(2),
          cost.toMinorUnits(2)
        );

      this.db
        .query(
          `INSERT INTO stock_lot_allocations (out_id_u, in_id_u, qty_milli, unit_cost_micro, cost_bani)
           VALUES (?, ?, ?, ?, ?)`
        )
        .run(outIdU, lot.id_u, qtyMilli, lot.pret_micro, cost.toMinorUnits(2));

      const idNota = this.journal.postSourceBatch({
        source_type: "BON_CONSUM",
        source_id: `DM-${outIdU}`,
        posted_date: input.data,
        lines: [
          {
            data: input.data,
            cont_d: input.cont_che?.trim() || "607",
            cont_c: input.cont_stoc?.trim() || "371",
            suma: cost.toFixed(2),
            explicatie: input.explicatie?.trim() || `Descarcare manuala lot #${lot.id_u} (${lot.cod_art})`,
            ndp: input.nr_doc,
            fel_d: "DM",
            tip: "N",
          },
        ],
      });
      return {
        id_nota: idNota,
        cost: cost.toFixed(2),
        remaining_lot_qty: Decimal.fromMinorUnits(remMilli, 3).toFixed(3),
      };
    });
    return tx();
  }

  // --- 4. Import Stock from CSV / TSV / TXT (`import_xls` / `import_inventar`) ---
  importStockText(input: { data: string; text: string }): { imported: number; skipped: number } {
    this.periodLock.assertDateOpen(input.data, "Import stock");
    const lines = input.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    const parsed: Array<{ cod_art: string; gestiune: string; cantitate: string; pret: string; lot?: string }> = [];
    let skipped = 0;
    for (const line of lines) {
      const parts = line.split(/[;,\t]/).map((s) => s.trim());
      if (parts.length < 4) {
        skipped++;
        continue;
      }
      if (parts[0]!.toLowerCase().includes("cod") && isNaN(Number(parts[2]))) {
        continue; // header row
      }
      const qty = Number(parts[2]);
      const pret = Number(parts[3]);
      if (!parts[0] || !parts[1] || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(pret) || pret < 0) {
        skipped++;
        continue;
      }
      parsed.push({ cod_art: parts[0]!, gestiune: parts[1]!, cantitate: String(qty), pret: String(pret), lot: parts[4] });
    }
    const res = this.receiveOpeningStock({ data: input.data, rows: parsed });
    return { imported: res.imported, skipped };
  }

  // --- 5. Retail Repricing PV (`pv_pv` / `pv_general`: 371 = 378 + 4428) ---
  listRepricings(): RepricingPvRow[] {
    return this.db.query<RepricingPvRow, []>(`SELECT * FROM pv_repricing ORDER BY data DESC, id DESC`).all();
  }

  repriceRetail(input: {
    nr_pv: string;
    data: string;
    gestiune: string;
    cod_art: string;
    cantitate: string;
    pret_vechi: string;
    pret_nou: string;
    tva_percent?: string;
  }): RepricingPvRow {
    this.periodLock.assertDateOpen(input.data, "Retail repricing PV");
    const qty = Decimal.from(input.cantitate);
    const oldP = Decimal.from(input.pret_vechi);
    const newP = Decimal.from(input.pret_nou);
    const diffGross = newP.sub(oldP).mul(qty).round(2);
    if (diffGross.toMinorUnits(2) === 0) throw new Error("New price equals old price");

    const vatRate = Decimal.from(input.tva_percent ?? "21");
    const divisor = Decimal.from("100").add(vatRate);
    const diffVat = diffGross.mul(vatRate).div(divisor, 2);
    const diffMarkup = diffGross.sub(diffVat).round(2);

    const tx = this.db.transaction(() => {
      const postings: PostJournalLine[] = [];
      const absMarkup = diffMarkup.toMinorUnits(2) >= 0 ? diffMarkup : Decimal.ZERO.sub(diffMarkup);
      const absVat = diffVat.toMinorUnits(2) >= 0 ? diffVat : Decimal.ZERO.sub(diffVat);
      const isIncrease = diffGross.toMinorUnits(2) > 0;

      if (absMarkup.toMinorUnits(2) > 0) {
        postings.push({
          data: input.data,
          cont_d: isIncrease ? "371" : "378",
          cont_c: isIncrease ? "378" : "371",
          suma: absMarkup.toFixed(2),
          explicatie: `PV schimbare pret ${input.nr_pv} (${input.cod_art}) - adaos 378`,
          ndp: input.nr_pv,
          fel_d: "PV",
          tip: "N",
        });
      }
      if (absVat.toMinorUnits(2) > 0) {
        postings.push({
          data: input.data,
          cont_d: isIncrease ? "371" : "4428",
          cont_c: isIncrease ? "4428" : "371",
          suma: absVat.toFixed(2),
          explicatie: `PV schimbare pret ${input.nr_pv} (${input.cod_art}) - TVA 4428`,
          ndp: input.nr_pv,
          fel_d: "PV",
          tip: "N",
        });
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "MANUAL",
        source_id: `PV-${input.nr_pv}-${Date.now()}`,
        posted_date: input.data,
        lines: postings,
      });

      const res = this.db
        .query(
          `INSERT INTO pv_repricing (nr_pv, data, gestiune, cod_art, cantitate, pret_vechi, pret_nou, dif_adaos_378, dif_tva_4428, id_nota)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.nr_pv.trim(),
          input.data,
          input.gestiune.trim(),
          input.cod_art.trim(),
          qty.toFixed(3),
          oldP.toFixed(2),
          newP.toFixed(2),
          diffMarkup.toFixed(2),
          diffVat.toFixed(2),
          idNota
        );
      return this.db.query<RepricingPvRow, [number]>(`SELECT * FROM pv_repricing WHERE id = ?`).get(Number(res.lastInsertRowid))!;
    });
    return tx();
  }

  // --- 6. Bulk Stock Special Operations (`s_special`: merge item code or reclassify warehouse) ---
  bulkMergeItem(fromCod: string, toCod: string): { updated_rows: number } {
    const a = fromCod.trim();
    const b = toCod.trim();
    if (!a || !b || a === b) throw new Error("Source and target item codes must differ");
    const res = this.db.query(`UPDATE miscari SET cod_art = ? WHERE cod_art = ?`).run(b, a);
    return { updated_rows: res.changes };
  }

  // --- 7. Lots & Serial Numbers (`loturi`, `serii`, `serii_ies`) ---
  listSerials(filter?: { cod_art?: string; gestiune?: string; status?: string }): StockSerialRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter?.cod_art?.trim()) {
      clauses.push("cod_art = ?");
      params.push(filter.cod_art.trim());
    }
    if (filter?.gestiune?.trim()) {
      clauses.push("gestiune = ?");
      params.push(filter.gestiune.trim());
    }
    if (filter?.status?.trim()) {
      clauses.push("status = ?");
      params.push(filter.status.trim().toUpperCase());
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db.query<StockSerialRow, string[]>(`SELECT * FROM stock_serials ${where} ORDER BY id DESC`).all(...params);
  }

  recordSerial(input: {
    cod_art: string;
    gestiune: string;
    lot?: string;
    serial_no: string;
    data_intrare: string;
    data_expirare?: string;
    nr_doc_in?: string;
  }): StockSerialRow {
    const res = this.db
      .query(
        `INSERT INTO stock_serials (cod_art, gestiune, lot, serial_no, data_intrare, data_expirare, status, nr_doc_in, nr_doc_out)
         VALUES (?, ?, ?, ?, ?, ?, 'IN_STOC', ?, '')`
      )
      .run(
        input.cod_art.trim(),
        input.gestiune.trim(),
        input.lot?.trim() ?? "",
        input.serial_no.trim(),
        input.data_intrare,
        input.data_expirare?.trim() ?? "",
        input.nr_doc_in?.trim() ?? ""
      );
    return this.db.query<StockSerialRow, [number]>(`SELECT * FROM stock_serials WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  issueSerial(id: number, nrDocOut: string): StockSerialRow {
    this.db.query(`UPDATE stock_serials SET status = 'IESIT', nr_doc_out = ? WHERE id = ?`).run(nrDocOut.trim(), id);
    const row = this.db.query<StockSerialRow, [number]>(`SELECT * FROM stock_serials WHERE id = ?`).get(id);
    if (!row) throw new Error(`Serial #${id} not found`);
    return row;
  }

  // --- 8. Physical Inventory (`s_inventar`) & Stock Adjustments (`s_reglari`) ---
  listPhysicalInventory(): PhysicalInventoryRow[] {
    return this.db.query<PhysicalInventoryRow, []>(`SELECT * FROM inventar_fizic ORDER BY data DESC, id DESC`).all();
  }

  recordPhysicalInventory(input: {
    nr_inv: string;
    data: string;
    gestiune: string;
    cod_art: string;
    denumire?: string;
    stoc_faptic: string;
    pret_unitar?: string;
  }): PhysicalInventoryRow {
    this.periodLock.assertDateOpen(input.data, "Physical inventory adjustment");
    const bal = this.stock.getStockBalance(input.cod_art, input.gestiune);
    const scriptic = Decimal.from(bal.quantity);
    const faptic = Decimal.from(input.stoc_faptic);
    const diff = faptic.sub(scriptic);
    const unitPrice =
      input.pret_unitar && Number(input.pret_unitar) > 0
        ? Decimal.from(input.pret_unitar)
        : Decimal.from(bal.avg_cost || "0");
    const valDiff = diff.mul(unitPrice).round(2);

    const tx = this.db.transaction(() => {
      let idNota = 0;
      if (diff.toMinorUnits(3) > 0) {
        this.stock.receiveGoods({
          doc_id: Date.now() % 1_000_000,
          data: input.data,
          cod_art: input.cod_art,
          gestiune: input.gestiune,
          cantitate: diff.toFixed(3),
          pret: unitPrice.toFixed(4),
          tip_doc: "INV+",
          nr_doc: input.nr_inv,
        });
        if (valDiff.toMinorUnits(2) > 0) {
          idNota = this.journal.postSourceBatch({
            source_type: "MANUAL",
            source_id: `INV-PLUS-${input.nr_inv}-${input.cod_art}-${Date.now()}`,
            posted_date: input.data,
            lines: [
              {
                data: input.data,
                cont_d: "371",
                cont_c: "607",
                suma: valDiff.toFixed(2),
                explicatie: `Plus inventar ${input.nr_inv} - ${input.cod_art}`,
                ndp: input.nr_inv,
                fel_d: "INV",
                tip: "N",
              },
            ],
          });
        }
      } else if (diff.toMinorUnits(3) < 0) {
        const shortage = Decimal.ZERO.sub(diff);
        const c = this.stock.consumeStock({
          doc_id: Date.now() % 1_000_000,
          data: input.data,
          cod_art: input.cod_art,
          gestiune: input.gestiune,
          cantitate: shortage.toFixed(3),
          method: "FIFO",
          tip_doc: "INV-",
          nr_doc: input.nr_inv,
        });
        idNota = this.journal.postSourceBatch({
          source_type: "MANUAL",
          source_id: `INV-MINUS-${input.nr_inv}-${input.cod_art}-${Date.now()}`,
          posted_date: input.data,
          lines: [
            {
              data: input.data,
              cont_d: "607",
              cont_c: "371",
              suma: c.total_cost,
              explicatie: `Minus inventar ${input.nr_inv} - ${input.cod_art}`,
              ndp: input.nr_inv,
              fel_d: "INV",
              tip: "N",
            },
          ],
        });
      }

      const res = this.db
        .query(
          `INSERT INTO inventar_fizic (nr_inv, data, gestiune, cod_art, denumire, stoc_scriptic, stoc_faptic, diferenta, pret_unitar, valoare_diferenta, id_nota)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.nr_inv.trim(),
          input.data,
          input.gestiune.trim(),
          input.cod_art.trim(),
          input.denumire?.trim() || input.cod_art.trim(),
          scriptic.toFixed(3),
          faptic.toFixed(3),
          diff.toFixed(3),
          unitPrice.toFixed(4),
          valDiff.toFixed(2),
          idNota
        );
      return this.db.query<PhysicalInventoryRow, [number]>(`SELECT * FROM inventar_fizic WHERE id = ?`).get(Number(res.lastInsertRowid))!;
    });
    return tx();
  }
}
