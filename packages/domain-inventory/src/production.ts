import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { nextRecno } from "@libreconta/domain-master";
import { JournalRepo, PeriodLockService, type PostJournalLine } from "@libreconta/domain-accounting";
import { StockLedgerService, type ValuationMethod } from "./stock.ts";

export interface RecipeIngredient {
  cod: string;
  denumire: string;
  um: string;
  cantitate: string;
  gestiune: string;
}

export interface RecipeSummary {
  cod_art: string;
  denumire: string;
  um: string;
  gestiune: string;
  ingredients: RecipeIngredient[];
}

export interface ProductionOrderRow {
  doc_id: number;
  nr_doc: string;
  data: string;
  cod_art: string;
  gestiune: string;
  cantitate: string;
  pret: string;
  valoare: string;
}

export interface ProductionOrderResult {
  doc_id: number;
  finished_cod: string;
  quantity_produced: string;
  total_production_cost: string;
  unit_production_cost: string;
  id_nota: number;
}

export class ProductionService {
  private readonly stock: StockLedgerService;
  private readonly journal: JournalRepo;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.stock = new StockLedgerService(db);
    this.journal = new JournalRepo(db);
    this.periodLock = new PeriodLockService(db);
  }

  defineRecipe(input: {
    finished_cod: string;
    finished_name: string;
    um?: string;
    gestiune: string;
    ingredients: RecipeIngredient[];
  }): void {
    const tx = this.db.transaction(() => {
      this.db.query(`DELETE FROM art_ante WHERE cod_art = ?`).run(input.finished_cod);
      this.db.query(`DELETE FROM art_a_det WHERE cod_art = ?`).run(input.finished_cod);

      this.db
        .query(
          `INSERT INTO art_ante (_recno, cod_art, operatie, denumire, um, cantitate, gestiune, suma_r)
           VALUES (?, ?, 'PROD', ?, ?, '1.000', ?, '0.00')`
        )
        .run(
          nextRecno(this.db, "art_ante"),
          input.finished_cod,
          input.finished_name,
          input.um ?? "BUC",
          input.gestiune
        );

      for (const ing of input.ingredients) {
        this.db
          .query(
            `INSERT INTO art_a_det (_recno, cod_art, cod_r, cod, denumire, um, cantitate, gestiune)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            nextRecno(this.db, "art_a_det"),
            input.finished_cod,
            input.finished_cod,
            ing.cod,
            ing.denumire,
            ing.um,
            Decimal.from(ing.cantitate).toFixed(3),
            ing.gestiune
          );
      }
    });
    tx();
  }

  getRecipe(finishedCod: string): RecipeIngredient[] {
    return this.db
      .query<RecipeIngredient, [string]>(
        `SELECT cod, denumire, um, cantitate, gestiune FROM art_a_det WHERE cod_art = ? ORDER BY _recno`
      )
      .all(finishedCod);
  }

  listRecipes(): RecipeSummary[] {
    const headers = this.db
      .query<{ cod_art: string; denumire: string; um: string; gestiune: string }, []>(
        `SELECT cod_art, denumire, um, gestiune FROM art_ante WHERE operatie = 'PROD' OR operatie = '' ORDER BY cod_art`
      )
      .all();
    return headers.map((h) => ({
      ...h,
      ingredients: this.getRecipe(h.cod_art),
    }));
  }

  deleteRecipe(finishedCod: string): { deleted: boolean } {
    const tx = this.db.transaction(() => {
      const r1 = this.db.query(`DELETE FROM art_ante WHERE cod_art = ?`).run(finishedCod);
      this.db.query(`DELETE FROM art_a_det WHERE cod_art = ?`).run(finishedCod);
      return r1.changes > 0;
    });
    return { deleted: tx() };
  }

  listOrders(filter?: { fromDate?: string; toDate?: string }): ProductionOrderRow[] {
    const clauses: string[] = ["tip_doc = 'P'"];
    const params: string[] = [];
    if (filter?.fromDate) {
      clauses.push("data >= ?");
      params.push(filter.fromDate);
    }
    if (filter?.toDate) {
      clauses.push("data <= ?");
      params.push(filter.toDate);
    }
    const rows = this.db
      .query<
        { doc_id: number; nr_doc: string; data: string; cod_art: string; gestiune: string; cantitate: string; pret: string },
        string[]
      >(
        `SELECT id as doc_id, nr_doc, data, cod_art, gestiune, cantitate, pret
         FROM miscari
         WHERE ${clauses.join(" AND ")}
         ORDER BY data DESC, id DESC`
      )
      .all(...params);
    return rows.map((r) => ({
      ...r,
      valoare: Decimal.from(r.cantitate).mul(r.pret).round(2).toFixed(2),
    }));
  }

  produce(input: {
    nr_doc: string;
    data: string;
    finished_cod: string;
    target_warehouse: string;
    quantity: string;
    method?: ValuationMethod;
  }): ProductionOrderResult {
    this.periodLock.assertDateOpen(input.data, "Production order");
    const qty = Decimal.from(input.quantity);
    if (qty.cmp(Decimal.ZERO) <= 0) throw new Error("Production quantity must be positive");
    const ingredients = this.getRecipe(input.finished_cod);
    if (ingredients.length === 0) throw new Error(`No recipe found for '${input.finished_cod}'`);

    const tx = this.db.transaction(() => {
      const docId = this.journal.nextNotaId();
      let totalCost = Decimal.ZERO;
      const postings: PostJournalLine[] = [];

      for (const ing of ingredients) {
        const need = Decimal.from(ing.cantitate).mul(qty);
        const c = this.stock.consumeStock({
          doc_id: docId,
          data: input.data,
          cod_art: ing.cod,
          gestiune: ing.gestiune,
          cantitate: need.toFixed(3),
          method: input.method ?? "FIFO",
          tip_doc: "PR",
          nr_doc: input.nr_doc,
        });
        totalCost = totalCost.add(c.total_cost);
        postings.push({
          data: input.data,
          cont_d: "601",
          cont_c: "301",
          suma: c.total_cost,
          explicatie: `Consum productie ${input.nr_doc} - ${ing.denumire}`,
          ndp: input.nr_doc,
          fel_d: "BP",
          tip: "N",
        });
      }

      const unitCost = totalCost.div(qty, 4);
      this.stock.receiveGoods({
        doc_id: docId,
        data: input.data,
        cod_art: input.finished_cod,
        gestiune: input.target_warehouse,
        cantitate: qty.toFixed(3),
        pret: unitCost.toFixed(4),
        tip_doc: "P",
        nr_doc: input.nr_doc,
      });

      postings.push({
        data: input.data,
        cont_d: "345",
        cont_c: "711",
        suma: totalCost.toFixed(2),
        explicatie: `Obtinere produse finite ${input.nr_doc} (${input.finished_cod})`,
        ndp: input.nr_doc,
        fel_d: "BP",
        tip: "N",
      });

      const idNota = this.journal.postSourceBatch({
        source_type: "PRODUCTIE",
        source_id: docId,
        posted_date: input.data,
        lines: postings,
      });
      return {
        doc_id: docId,
        finished_cod: input.finished_cod,
        quantity_produced: qty.toFixed(3),
        total_production_cost: totalCost.toFixed(2),
        unit_production_cost: unitCost.toFixed(4),
        id_nota: idNota,
      };
    });
    return tx();
  }

  /** Atomically reverse a production order (removes unconsumed finished-goods lot, restores raw material lots, deletes GL batch). */
  unvalidate(docId: number, data: string): void {
    this.periodLock.assertDateOpen(data, "Reverse production order");
    const tx = this.db.transaction(() => {
      this.stock.removeInboundByDocument("P", docId);
      this.stock.reverseOutboundByDocument("PR", docId);
      this.journal.deleteSourceBatch("PRODUCTIE", docId);
    });
    tx();
  }
}
