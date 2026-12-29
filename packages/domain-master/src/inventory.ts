import { ConflictError } from "@libreconta/contracts";
import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { nextCode, nextRecno } from "./helpers.ts";

export interface ItemRow {
  _recno: number;
  cod: string;
  denumire: string;
  um: string;
  tva: string;
  tip: string;
  den_tip: string;
  pret_vanz: string;
  pret_v_tva: string;
  cod_bare: number;
  grupa: string;
  blocat: number;
  cod_nc?: string;
  stoc_min?: string;
  stoc_max?: string;
  is_sgr?: number;
  sgr_valoare?: string;
}

export interface CreateItemInput {
  cod?: string;
  denumire: string;
  um?: string;
  tva?: string; // e.g. "21.00", "11.00", "0.00" (Law 141/2025; historical: "19.00", "9.00", "5.00")
  tip?: string;
  den_tip?: string;
  pret_vanz?: string;   // net price
  pret_v_tva?: string;  // gross price (auto-computed from pret_vanz * (1 + tva/100) if omitted)
  cod_bare?: number;
  grupa?: string;
  cod_nc?: string;
  stoc_min?: string;
  stoc_max?: string;
  is_sgr?: boolean | number;
  sgr_valoare?: string;
}

export interface WarehouseRow {
  _recno: number;
  cod: string;
  denumire: string;
  gestionar: string;
  tip_eval: number; // 0 = cantitativ-valoric, 1 = global-valoric
  glob_371: string;
  glob_378: string;
  glob_707: string;
  glob_4428: string;
  glob_607: string;
  proctva: string;
}

export class ItemsRepo {
  constructor(private readonly db: DbHandle) {}

  list(filter?: { search?: string; includeBlocked?: boolean }): ItemRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (!filter?.includeBlocked) clauses.push("COALESCE(blocat, 0) = 0");
    if (filter?.search?.trim()) {
      const q = `%${filter.search.trim()}%`;
      clauses.push("(cod LIKE ? OR denumire LIKE ? OR CAST(cod_bare AS TEXT) LIKE ?)");
      params.push(q, q, q);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<ItemRow, string[]>(
        `SELECT _recno, cod, denumire, um, tva, tip, den_tip, pret_vanz, pret_v_tva, cod_bare, grupa, blocat,
                COALESCE(cod_nc, '') as cod_nc, COALESCE(stoc_min, '0') as stoc_min, COALESCE(stoc_max, '0') as stoc_max,
                COALESCE(is_sgr, 0) as is_sgr, COALESCE(sgr_valoare, '0.50') as sgr_valoare
         FROM articole ${where} ORDER BY denumire, cod`
      )
      .all(...params);
  }

  getByCode(cod: string): ItemRow | null {
    return (
      this.db
        .query<ItemRow, [string]>(
          `SELECT _recno, cod, denumire, um, tva, tip, den_tip, pret_vanz, pret_v_tva, cod_bare, grupa, blocat,
                  COALESCE(cod_nc, '') as cod_nc, COALESCE(stoc_min, '0') as stoc_min, COALESCE(stoc_max, '0') as stoc_max,
                  COALESCE(is_sgr, 0) as is_sgr, COALESCE(sgr_valoare, '0.50') as sgr_valoare
           FROM articole WHERE cod = ? LIMIT 1`
        )
        .get(cod.trim()) ?? null
    );
  }

  create(input: CreateItemInput): ItemRow {
    const cod = input.cod?.trim() || nextCode(this.db, "articole", "cod", 5);
    if (this.getByCode(cod)) throw new Error(`Item '${cod}' already exists`);

    const tva = Decimal.from(input.tva ?? "21.00");
    const mult = Decimal.from("1").add(tva.div("100", 6));
    let net: Decimal;
    let gross: Decimal;
    if (input.pret_vanz !== undefined) {
      net = Decimal.from(input.pret_vanz);
      gross = input.pret_v_tva !== undefined ? Decimal.from(input.pret_v_tva) : net.mul(mult).round(4);
    } else if (input.pret_v_tva !== undefined) {
      gross = Decimal.from(input.pret_v_tva);
      net = gross.div(mult, 4);
    } else {
      net = Decimal.ZERO;
      gross = Decimal.ZERO;
    }

    const recno = nextRecno(this.db, "articole");
    this.db
      .query(
        `INSERT INTO articole (
           _recno, cod, denumire, um, tva, tip, den_tip, pret_vanz, pret_v_tva, cod_bare, grupa, blocat,
           cod_nc, stoc_min, stoc_max, is_sgr, sgr_valoare
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
      )
      .run(
        recno,
        cod,
        input.denumire.trim(),
        (input.um ?? "BUC").trim(),
        tva.toFixed(2),
        (input.tip ?? "M").trim(),
        (input.den_tip ?? "Marfuri").trim(),
        net.toFixed(4),
        gross.toFixed(4),
        input.cod_bare ?? 0,
        (input.grupa ?? "").trim(),
        (input.cod_nc ?? "").trim(),
        (input.stoc_min ?? "0").trim() || "0",
        (input.stoc_max ?? "0").trim() || "0",
        input.is_sgr ? 1 : 0,
        (input.sgr_valoare ?? "0.50").trim() || "0.50"
      );
    return this.getByCode(cod)!;
  }

  update(cod: string, patch: Partial<CreateItemInput>): ItemRow {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Item '${code}' not found`);
    const tva = patch.tva !== undefined ? Decimal.from(patch.tva) : Decimal.from(existing.tva);
    const mult = Decimal.from("1").add(tva.div("100", 6));
    let net: Decimal;
    let gross: Decimal;
    if (patch.pret_vanz !== undefined) {
      net = Decimal.from(patch.pret_vanz);
      gross = patch.pret_v_tva !== undefined ? Decimal.from(patch.pret_v_tva) : net.mul(mult).round(4);
    } else if (patch.pret_v_tva !== undefined) {
      gross = Decimal.from(patch.pret_v_tva);
      net = gross.div(mult, 4);
    } else {
      net = Decimal.from(existing.pret_vanz);
      gross = patch.tva !== undefined ? net.mul(mult).round(4) : Decimal.from(existing.pret_v_tva);
    }
    this.db
      .query(
        `UPDATE articole
         SET denumire = ?, um = ?, tva = ?, tip = ?, den_tip = ?, pret_vanz = ?, pret_v_tva = ?,
             cod_bare = ?, grupa = ?, cod_nc = ?, stoc_min = ?, stoc_max = ?, is_sgr = ?, sgr_valoare = ?
         WHERE cod = ?`
      )
      .run(
        patch.denumire?.trim() ?? existing.denumire,
        patch.um !== undefined ? patch.um.trim() : existing.um,
        tva.toFixed(2),
        patch.tip !== undefined ? patch.tip.trim() : existing.tip,
        patch.den_tip !== undefined ? patch.den_tip.trim() : existing.den_tip,
        net.toFixed(4),
        gross.toFixed(4),
        patch.cod_bare !== undefined ? patch.cod_bare : existing.cod_bare,
        patch.grupa !== undefined ? patch.grupa.trim() : existing.grupa,
        patch.cod_nc !== undefined ? patch.cod_nc.trim() : (existing.cod_nc ?? ""),
        patch.stoc_min !== undefined ? (patch.stoc_min.trim() || "0") : (existing.stoc_min ?? "0"),
        patch.stoc_max !== undefined ? (patch.stoc_max.trim() || "0") : (existing.stoc_max ?? "0"),
        patch.is_sgr !== undefined ? (patch.is_sgr ? 1 : 0) : (existing.is_sgr ?? 0),
        patch.sgr_valoare !== undefined ? (patch.sgr_valoare.trim() || "0.50") : (existing.sgr_valoare ?? "0.50"),
        code
      );
    return this.getByCode(code)!;
  }

  delete(cod: string): { deleted: boolean; cod: string } {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Item '${code}' not found`);
    const used =
      this.db.query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM miscari WHERE cod_art = ?`).get(code)?.c ?? 0;
    if (used > 0) {
      throw new ConflictError(`Articolul '${code}' nu poate fi șters: are ${used} mișcări de stoc înregistrate.`);
    }
    this.db.query(`DELETE FROM articole WHERE cod = ?`).run(code);
    return { deleted: true, cod: code };
  }
}

export class WarehousesRepo {
  constructor(private readonly db: DbHandle) {}

  list(): WarehouseRow[] {
    return this.db
      .query<WarehouseRow, []>(
        `SELECT _recno, cod, denumire, gestionar, tip_eval, glob_371, glob_378, glob_707, glob_4428, glob_607, proctva
         FROM gestiuni ORDER BY cod`
      )
      .all();
  }

  getByCode(cod: string): WarehouseRow | null {
    return (
      this.db
        .query<WarehouseRow, [string]>(
          `SELECT _recno, cod, denumire, gestionar, tip_eval, glob_371, glob_378, glob_707, glob_4428, glob_607, proctva
           FROM gestiuni WHERE cod = ? LIMIT 1`
        )
        .get(cod.trim()) ?? null
    );
  }

  create(input: { cod?: string; denumire: string; gestionar?: string; tip_eval?: number; proctva?: string }): WarehouseRow {
    const cod = input.cod?.trim() || nextCode(this.db, "gestiuni", "cod", 4);
    if (this.getByCode(cod)) throw new Error(`Warehouse '${cod}' already exists`);
    const recno = nextRecno(this.db, "gestiuni");
    this.db
      .query(
        `INSERT INTO gestiuni (_recno, cod, denumire, gestionar, tip_eval, glob_371, glob_378, glob_707, glob_4428, glob_607, proctva)
         VALUES (?, ?, ?, ?, ?, '371', '378', '707', '4428', '607', ?)`
      )
      .run(
        recno,
        cod,
        input.denumire.trim(),
        (input.gestionar ?? "").trim(),
        input.tip_eval ?? 0,
        Decimal.from(input.proctva ?? "21.00").toFixed(2)
      );
    return this.getByCode(cod)!;
  }

  update(
    cod: string,
    patch: { denumire?: string; gestionar?: string; tip_eval?: number; proctva?: string }
  ): WarehouseRow {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Warehouse '${code}' not found`);
    this.db
      .query(`UPDATE gestiuni SET denumire = ?, gestionar = ?, tip_eval = ?, proctva = ? WHERE cod = ?`)
      .run(
        patch.denumire?.trim() ?? existing.denumire,
        patch.gestionar !== undefined ? patch.gestionar.trim() : existing.gestionar,
        patch.tip_eval !== undefined ? patch.tip_eval : existing.tip_eval,
        patch.proctva !== undefined ? Decimal.from(patch.proctva).toFixed(2) : existing.proctva,
        code
      );
    return this.getByCode(code)!;
  }

  delete(cod: string): { deleted: boolean; cod: string } {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Warehouse '${code}' not found`);
    const used =
      this.db.query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM miscari WHERE gestiune = ?`).get(code)?.c ?? 0;
    if (used > 0) {
      throw new ConflictError(`Gestiunea '${code}' nu poate fi ștearsă: are ${used} mișcări de stoc înregistrate.`);
    }
    this.db.query(`DELETE FROM gestiuni WHERE cod = ?`).run(code);
    return { deleted: true, cod: code };
  }
}
