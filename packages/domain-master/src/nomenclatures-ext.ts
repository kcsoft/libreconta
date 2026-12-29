import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";

export interface ItemTypeRow {
  cod: string;
  denumire: string;
  cont_stoc: string;
  cont_venit: string;
  cont_chelt: string;
}

export interface CustomerItemCodeRow {
  id: number;
  client_cod: string;
  item_cod: string;
  client_item_cod: string;
  pret_special: string;
}

export interface DeliveryAddressRow {
  id: number;
  client_cod: string;
  denumire: string;
  adresa: string;
  localitate: string;
  judet: string;
  tara: string;
}

export type ExtCatalogKind = "grupe" | "agenti" | "filiale" | "masini" | "norme" | "actionari";

const ALLOWED_EXT_CATALOGS = new Set<ExtCatalogKind>([
  "grupe",
  "agenti",
  "filiale",
  "masini",
  "norme",
  "actionari",
]);

function assertCatalogKind(kind: string): ExtCatalogKind {
  if (!ALLOWED_EXT_CATALOGS.has(kind as ExtCatalogKind)) {
    throw new Error(`Invalid extended catalog kind: '${kind}'`);
  }
  return kind as ExtCatalogKind;
}

/**
 * Extended Master Data (`art_tip`, `art_cl`, `cl_adr`, `grupe`, `agenti`, `filiale`,
 * `masini`, `norme`, `actionari`, `articole_tva`, `articole_p`, `get_pret_storno`).
 */
export class ExtendedMasterRepo {
  constructor(private readonly db: DbHandle) {}

  // --- Item types (`art_tip`) ---
  listItemTypes(): ItemTypeRow[] {
    return this.db.query<ItemTypeRow, []>(`SELECT * FROM art_tip ORDER BY cod`).all();
  }

  saveItemType(row: ItemTypeRow): ItemTypeRow {
    this.db
      .query(
        `INSERT INTO art_tip (cod, denumire, cont_stoc, cont_venit, cont_chelt) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(cod) DO UPDATE SET denumire=excluded.denumire, cont_stoc=excluded.cont_stoc, cont_venit=excluded.cont_venit, cont_chelt=excluded.cont_chelt`
      )
      .run(row.cod.trim().toUpperCase(), row.denumire.trim(), row.cont_stoc.trim(), row.cont_venit.trim(), row.cont_chelt.trim());
    return row;
  }

  deleteItemType(cod: string): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM art_tip WHERE cod = ?`).run(cod.trim().toUpperCase()).changes > 0 };
  }

  // --- Customer-specific item codes (`art_cl`) ---
  listCustomerItemCodes(clientCod?: string): CustomerItemCodeRow[] {
    if (clientCod?.trim()) {
      return this.db.query<CustomerItemCodeRow, [string]>(`SELECT * FROM art_cl WHERE client_cod = ? ORDER BY item_cod`).all(clientCod.trim());
    }
    return this.db.query<CustomerItemCodeRow, []>(`SELECT * FROM art_cl ORDER BY client_cod, item_cod`).all();
  }

  saveCustomerItemCode(input: { client_cod: string; item_cod: string; client_item_cod: string; pret_special?: string }): CustomerItemCodeRow {
    this.db
      .query(
        `INSERT INTO art_cl (client_cod, item_cod, client_item_cod, pret_special) VALUES (?, ?, ?, ?)
         ON CONFLICT(client_cod, item_cod) DO UPDATE SET client_item_cod=excluded.client_item_cod, pret_special=excluded.pret_special`
      )
      .run(input.client_cod.trim(), input.item_cod.trim(), input.client_item_cod.trim(), Decimal.from(input.pret_special ?? "0").toFixed(2));
    return this.db
      .query<CustomerItemCodeRow, [string, string]>(`SELECT * FROM art_cl WHERE client_cod = ? AND item_cod = ?`)
      .get(input.client_cod.trim(), input.item_cod.trim())!;
  }

  deleteCustomerItemCode(id: number): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM art_cl WHERE id = ?`).run(id).changes > 0 };
  }

  // --- Customer delivery addresses (`cl_adr`) ---
  listDeliveryAddresses(clientCod?: string): DeliveryAddressRow[] {
    if (clientCod?.trim()) {
      return this.db.query<DeliveryAddressRow, [string]>(`SELECT * FROM cl_adr WHERE client_cod = ? ORDER BY id`).all(clientCod.trim());
    }
    return this.db.query<DeliveryAddressRow, []>(`SELECT * FROM cl_adr ORDER BY client_cod, id`).all();
  }

  saveDeliveryAddress(input: Omit<DeliveryAddressRow, "id">): DeliveryAddressRow {
    const res = this.db
      .query(`INSERT INTO cl_adr (client_cod, denumire, adresa, localitate, judet, tara) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(input.client_cod.trim(), input.denumire.trim(), input.adresa.trim(), input.localitate.trim(), input.judet.trim(), input.tara.trim() || "RO");
    return this.db.query<DeliveryAddressRow, [number]>(`SELECT * FROM cl_adr WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  deleteDeliveryAddress(id: number): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM cl_adr WHERE id = ?`).run(id).changes > 0 };
  }

  // --- Bulk VAT rate change (`articole_tva`) ---
  bulkChangeItemVat(fromRate: string, toRate: string): { updated: number } {
    const newRateDec = Decimal.from(toRate);
    const items = this.db
      .query<{ cod: string; pret_vanz: string }, [string]>(`SELECT cod, pret_vanz FROM articole WHERE CAST(tva AS REAL) = CAST(? AS REAL)`)
      .all(fromRate);
    const factor = Decimal.from("1").add(newRateDec.div("100", 4));
    const tx = this.db.transaction(() => {
      for (const it of items) {
        const gross = Decimal.from(it.pret_vanz || "0").mul(factor).round(2).toFixed(2);
        this.db.query(`UPDATE articole SET tva = ?, pret_v_tva = ? WHERE cod = ?`).run(toRate, gross, it.cod);
      }
      return items.length;
    });
    return { updated: tx() };
  }

  // --- Sale Price Calculator (`articole_p`) ---
  calculateSalePrice(cost: string, markupPercent: string, vatPercent: string): {
    net_price: string;
    vat_amount: string;
    gross_price: string;
  } {
    const c = Decimal.from(cost);
    const net = c.mul(Decimal.from("1").add(Decimal.from(markupPercent).div("100", 4))).round(2);
    const vat = net.mul(Decimal.from(vatPercent).div("100", 4)).round(2);
    return {
      net_price: net.toFixed(2),
      vat_amount: vat.toFixed(2),
      gross_price: net.add(vat).toFixed(2),
    };
  }

  // --- Original Receipt Cost Lookup for Storno (`get_pret_storno`) ---
  lookupStornoPrice(codArt: string, gestiune?: string): { pret_intrare: string; data: string; nr_doc: string } | null {
    const row = gestiune?.trim()
      ? this.db
          .query<{ pret: string; data: string; nr_doc: string }, [string, string]>(
            `SELECT pret, data, nr_doc FROM miscari WHERE cod_art = ? AND gestiune = ? AND tip_doc IN ('I','SI','P') ORDER BY data DESC, id_u DESC LIMIT 1`
          )
          .get(codArt.trim(), gestiune.trim())
      : this.db
          .query<{ pret: string; data: string; nr_doc: string }, [string]>(
            `SELECT pret, data, nr_doc FROM miscari WHERE cod_art = ? AND tip_doc IN ('I','SI','P') ORDER BY data DESC, id_u DESC LIMIT 1`
          )
          .get(codArt.trim());
    return row ? { pret_intrare: row.pret, data: row.data, nr_doc: row.nr_doc } : null;
  }

  // --- Generic Extended Nomenclatures (`grupe`, `agenti`, `filiale`, `masini`, `norme`, `actionari`) ---
  listCatalog(kind: ExtCatalogKind): Array<Record<string, unknown>> {
    const safeKind = assertCatalogKind(kind);
    return this.db.query<Record<string, unknown>, []>(`SELECT * FROM ${safeKind}`).all();
  }

  upsertCatalog(kind: ExtCatalogKind, data: Record<string, string>): Record<string, unknown> {
    const safeKind = assertCatalogKind(kind);
    if (safeKind === "grupe") {
      this.db
        .query(`INSERT INTO grupe (tip, cod, denumire) VALUES (?, ?, ?) ON CONFLICT(tip, cod) DO UPDATE SET denumire=excluded.denumire`)
        .run((data.tip || "ARTICOLE").toUpperCase(), (data.cod || "").trim(), (data.denumire || "").trim());
    } else if (safeKind === "agenti") {
      this.db
        .query(`INSERT INTO agenti (cod, nume, telefon, email, comision_pct) VALUES (?, ?, ?, ?, ?) ON CONFLICT(cod) DO UPDATE SET nume=excluded.nume, telefon=excluded.telefon, email=excluded.email, comision_pct=excluded.comision_pct`)
        .run((data.cod || "").trim(), (data.nume || "").trim(), data.telefon || "", data.email || "", data.comision_pct || "0.00");
    } else if (safeKind === "filiale") {
      this.db
        .query(`INSERT INTO filiale (cod, denumire, adresa, localitate, responsabil) VALUES (?, ?, ?, ?, ?) ON CONFLICT(cod) DO UPDATE SET denumire=excluded.denumire, adresa=excluded.adresa, localitate=excluded.localitate, responsabil=excluded.responsabil`)
        .run((data.cod || "").trim(), (data.denumire || "").trim(), data.adresa || "", data.localitate || "", data.responsabil || "");
    } else if (safeKind === "masini") {
      this.db
        .query(`INSERT INTO masini (nr_inmatr, marca, sofer, consum_normat) VALUES (?, ?, ?, ?) ON CONFLICT(nr_inmatr) DO UPDATE SET marca=excluded.marca, sofer=excluded.sofer, consum_normat=excluded.consum_normat`)
        .run((data.nr_inmatr || "").trim().toUpperCase(), data.marca || "", data.sofer || "", data.consum_normat || "0.00");
    } else if (safeKind === "norme") {
      this.db
        .query(`INSERT INTO norme (cod, denumire, um, cantitate_norma) VALUES (?, ?, ?, ?) ON CONFLICT(cod) DO UPDATE SET denumire=excluded.denumire, um=excluded.um, cantitate_norma=excluded.cantitate_norma`)
        .run((data.cod || "").trim(), (data.denumire || "").trim(), data.um || "BUC", data.cantitate_norma || "1.000");
    } else if (safeKind === "actionari") {
      this.db
        .query(`INSERT INTO actionari (nume, cnp_cui, procent_parti, valoare_aport, iban) VALUES (?, ?, ?, ?, ?)`)
        .run((data.nume || "").trim(), data.cnp_cui || "", data.procent_parti || "100.00", data.valoare_aport || "0.00", data.iban || "");
    }
    return data;
  }

  deleteCatalog(kind: ExtCatalogKind, key: string): { deleted: boolean } {
    const safeKind = assertCatalogKind(kind);
    const col =
      safeKind === "grupe" || safeKind === "actionari"
        ? "id"
        : safeKind === "masini"
          ? "nr_inmatr"
          : "cod";
    return { deleted: this.db.query(`DELETE FROM ${safeKind} WHERE ${col} = ?`).run(key).changes > 0 };
  }
}
