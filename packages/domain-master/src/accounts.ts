import { ConflictError } from "@libreconta/contracts";
import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { nextRecno } from "./helpers.ts";

export type AccountType = "A" | "P" | "B";

export interface AccountRow {
  _recno: number;
  cont: string;
  denumire: string;
  tip: AccountType;
  deb_init: string;
  cred_init: string;
  deb_prec: string;
  cred_prec: string;
  cont_inch: string;
  cod_valuta: string;
  blocat: number;
}

export interface CreateAccountInput {
  cont: string;
  denumire: string;
  tip?: AccountType;
  deb_init?: string;
  cred_init?: string;
  cont_inch?: string;
  cod_valuta?: string;
}

export class AccountsRepo {
  constructor(private readonly db: DbHandle) {}

  list(filter?: { search?: string; includeBlocked?: boolean }): AccountRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (!filter?.includeBlocked) {
      clauses.push("COALESCE(blocat, 0) = 0");
    }
    if (filter?.search?.trim()) {
      const q = `%${filter.search.trim()}%`;
      clauses.push("(cont LIKE ? OR denumire LIKE ?)");
      params.push(q, q);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<AccountRow, string[]>(
        `SELECT _recno, cont, denumire, tip, deb_init, cred_init, deb_prec, cred_prec, cont_inch, cod_valuta, blocat
         FROM conturi ${where} ORDER BY cont`
      )
      .all(...params);
  }

  getByCode(cont: string): AccountRow | null {
    return (
      this.db
        .query<AccountRow, [string]>(
          `SELECT _recno, cont, denumire, tip, deb_init, cred_init, deb_prec, cred_prec, cont_inch, cod_valuta, blocat
           FROM conturi WHERE cont = ? LIMIT 1`
        )
        .get(cont.trim()) ?? null
    );
  }

  /** Return all analytic sub-accounts of a synthetic account (e.g. `401` -> `401.00001`, `401.00002`). */
  listAnalytics(parentCont: string): AccountRow[] {
    return this.db
      .query<AccountRow, [string]>(
        `SELECT _recno, cont, denumire, tip, deb_init, cred_init, deb_prec, cred_prec, cont_inch, cod_valuta, blocat
         FROM conturi WHERE cont LIKE ? ORDER BY cont`
      )
      .all(`${parentCont.trim()}.%`);
  }

  create(input: CreateAccountInput): AccountRow {
    const cont = input.cont.trim();
    if (!cont) throw new Error("Account code (cont) is required");
    if (this.getByCode(cont)) throw new Error(`Account '${cont}' already exists`);

    // Inherit tip from parent synthetic account if not specified
    let tip: AccountType = input.tip ?? "B";
    if (!input.tip && cont.includes(".")) {
      const parent = this.getByCode(cont.split(".")[0]!);
      if (parent) tip = parent.tip;
    }

    const recno = nextRecno(this.db, "conturi");
    const debInit = Decimal.from(input.deb_init ?? "0");
    const credInit = Decimal.from(input.cred_init ?? "0");
    this.db
      .query(
        `INSERT INTO conturi (_recno, cont, denumire, tip, deb_init, cred_init, deb_init_bani, cred_init_bani, deb_prec, cred_prec, cont_inch, cod_valuta, blocat)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, '0.00', '0.00', ?, ?, 0)`
      )
      .run(
        recno,
        cont,
        input.denumire.trim(),
        tip,
        debInit.toFixed(2),
        credInit.toFixed(2),
        debInit.toMinorUnits(2),
        credInit.toMinorUnits(2),
        input.cont_inch ?? "",
        input.cod_valuta ?? ""
      );
    return this.getByCode(cont)!;
  }

  /** Ensure an analytic sub-account exists (used when creating suppliers `401.<COD>` or customers `4111.<COD>`). */
  ensureAnalytic(cont: string, denumire: string, fallbackTip: AccountType): AccountRow {
    const existing = this.getByCode(cont);
    if (existing) return existing;
    return this.create({ cont, denumire, tip: fallbackTip });
  }

  setBlocked(cont: string, blocked: boolean): void {
    this.db.query(`UPDATE conturi SET blocat = ? WHERE cont = ?`).run(blocked ? 1 : 0, cont.trim());
  }

  update(
    cont: string,
    patch: { denumire?: string; tip?: AccountType; deb_init?: string; cred_init?: string; cod_valuta?: string }
  ): AccountRow {
    const code = cont.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Account '${code}' not found`);
    const debInit = patch.deb_init !== undefined ? Decimal.from(patch.deb_init) : Decimal.from(existing.deb_init);
    const credInit = patch.cred_init !== undefined ? Decimal.from(patch.cred_init) : Decimal.from(existing.cred_init);
    this.db
      .query(
        `UPDATE conturi
         SET denumire = ?, tip = ?, deb_init = ?, cred_init = ?, deb_init_bani = ?, cred_init_bani = ?, cod_valuta = ?
         WHERE cont = ?`
      )
      .run(
        patch.denumire?.trim() ?? existing.denumire,
        patch.tip ?? existing.tip,
        debInit.toFixed(2),
        credInit.toFixed(2),
        debInit.toMinorUnits(2),
        credInit.toMinorUnits(2),
        patch.cod_valuta !== undefined ? patch.cod_valuta.trim() : existing.cod_valuta,
        code
      );
    return this.getByCode(code)!;
  }

  delete(cont: string): { deleted: boolean; cont: string } {
    const code = cont.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Account '${code}' not found`);

    const usedInGl =
      this.db
        .query<{ c: number }, [string, string]>(
          `SELECT COUNT(*) as c FROM registru WHERE id_cont_d = ? OR id_cont_c = ?`
        )
        .get(code, code)?.c ?? 0;
    if (usedInGl > 0) {
      throw new ConflictError(`Contul '${code}' nu poate fi șters: există ${usedInGl} înregistrări în Registrul Jurnal.`);
    }
    const children = this.listAnalytics(code);
    if (children.length > 0) {
      throw new ConflictError(`Contul '${code}' nu poate fi șters: are ${children.length} analitice asociate.`);
    }
    this.db.query(`DELETE FROM conturi WHERE cont = ?`).run(code);
    return { deleted: true, cont: code };
  }
}
