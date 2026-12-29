import { ConflictError } from "@libreconta/contracts";
import type { DbHandle } from "@libreconta/db";
import { Decimal, isValidCui, isValidIban } from "@libreconta/shared";
import { AccountsRepo } from "./accounts.ts";
import { nextCode, nextRecno } from "./helpers.ts";

export interface PartnerRow {
  _recno: number;
  cod: string;
  denumire: string;
  cod_fiscal: string;
  reg_com: string;
  analitic: string;
  zs: number;
  judet: string;
  adresa: string;
  banca: string;
  cont_banca: string;
  tara: string;
  tel: string;
  email: string;
  is_tva: number;
  blocat: number;
  discount?: string;
  grupa?: string;
  agent_cod?: string;
  limita_credit?: string;
}

export interface CreatePartnerInput {
  cod?: string;
  denumire: string;
  cod_fiscal?: string;
  reg_com?: string;
  analitic?: string;
  zs?: number;
  judet?: string;
  adresa?: string;
  banca?: string;
  cont_banca?: string;
  tara?: string;
  tel?: string;
  email?: string;
  is_tva?: boolean;
  discount?: string;
  grupa?: string;
  agent_cod?: string;
  limita_credit?: string;
  /** Skip strict RO CUI/IBAN validation for foreign/non-RO partners. */
  validateRoIds?: boolean;
}

function validatePartnerIds(input: CreatePartnerInput): void {
  const tara = (input.tara ?? "RO").trim().toUpperCase();
  const strict = input.validateRoIds ?? tara === "RO";
  if (strict && input.cod_fiscal?.trim() && !isValidCui(input.cod_fiscal)) {
    throw new Error(`Invalid Romanian CUI/CIF: '${input.cod_fiscal}'`);
  }
  if (input.cont_banca?.trim() && !isValidIban(input.cont_banca)) {
    throw new Error(`Invalid IBAN: '${input.cont_banca}'`);
  }
}

export class SuppliersRepo {
  private readonly accounts: AccountsRepo;
  constructor(private readonly db: DbHandle) {
    this.accounts = new AccountsRepo(db);
  }

  list(filter?: { search?: string; includeBlocked?: boolean }): PartnerRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (!filter?.includeBlocked) clauses.push("COALESCE(blocat, 0) = 0");
    if (filter?.search?.trim()) {
      const q = `%${filter.search.trim()}%`;
      clauses.push("(cod LIKE ? OR denumire LIKE ? OR cod_fiscal LIKE ?)");
      params.push(q, q, q);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<PartnerRow, string[]>(
        `SELECT _recno, cod, denumire, cod_fiscal, reg_com, analitic, zs, judet, adresa, banca, cont_banca, tara, tel, email, is_tva, blocat,
                COALESCE(grupa, '') as grupa, COALESCE(agent_cod, '') as agent_cod
         FROM furnizori ${where} ORDER BY denumire, cod`
      )
      .all(...params);
  }

  getByCode(cod: string): PartnerRow | null {
    return (
      this.db
        .query<PartnerRow, [string]>(
          `SELECT _recno, cod, denumire, cod_fiscal, reg_com, analitic, zs, judet, adresa, banca, cont_banca, tara, tel, email, is_tva, blocat,
                  COALESCE(grupa, '') as grupa, COALESCE(agent_cod, '') as agent_cod
           FROM furnizori WHERE cod = ? LIMIT 1`
        )
        .get(cod.trim()) ?? null
    );
  }

  /**
   * Create a supplier:
   * - Auto-assigns 5-digit zero-padded COD via MAXCOD if omitted
   * - Validates Romanian CUI and IBAN
   * - Atomically creates analytic account `401.<COD>` in `conturi`
   */
  create(input: CreatePartnerInput, syntheticRoot = "401"): PartnerRow {
    validatePartnerIds(input);
    const tx = this.db.transaction(() => {
      const cod = input.cod?.trim() || nextCode(this.db, "furnizori", "cod", 5);
      if (this.getByCode(cod)) throw new Error(`Supplier '${cod}' already exists`);
      const analitic = input.analitic?.trim() || `${syntheticRoot}.${cod}`;
      const recno = nextRecno(this.db, "furnizori");
      this.db
        .query(
          `INSERT INTO furnizori (_recno, cod, denumire, cod_fiscal, reg_com, analitic, zs, judet, adresa, banca, cont_banca, tara, tel, email, is_tva, blocat, grupa, agent_cod)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
        )
        .run(
          recno,
          cod,
          input.denumire.trim(),
          (input.cod_fiscal ?? "").trim().toUpperCase(),
          (input.reg_com ?? "").trim(),
          analitic,
          input.zs ?? 0,
          (input.judet ?? "").trim(),
          (input.adresa ?? "").trim(),
          (input.banca ?? "").trim(),
          (input.cont_banca ?? "").replace(/\s+/g, "").toUpperCase(),
          (input.tara ?? "RO").trim().toUpperCase(),
          (input.tel ?? "").trim(),
          (input.email ?? "").trim(),
          input.is_tva ? 1 : 0,
          (input.grupa ?? "").trim(),
          (input.agent_cod ?? "").trim()
        );
      this.accounts.ensureAnalytic(analitic, input.denumire.trim(), "P");
      return this.getByCode(cod)!;
    });
    return tx();
  }

  update(cod: string, patch: Partial<CreatePartnerInput>): PartnerRow {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Supplier '${code}' not found`);
    validatePartnerIds({
      denumire: patch.denumire ?? existing.denumire,
      cod_fiscal: patch.cod_fiscal ?? existing.cod_fiscal,
      cont_banca: patch.cont_banca ?? existing.cont_banca,
      tara: patch.tara ?? existing.tara,
      validateRoIds: patch.validateRoIds,
    });
    this.db
      .query(
        `UPDATE furnizori
         SET denumire = ?, cod_fiscal = ?, reg_com = ?, zs = ?, judet = ?, adresa = ?,
             banca = ?, cont_banca = ?, tara = ?, tel = ?, email = ?, is_tva = ?, grupa = ?, agent_cod = ?
         WHERE cod = ?`
      )
      .run(
        patch.denumire?.trim() ?? existing.denumire,
        patch.cod_fiscal !== undefined ? patch.cod_fiscal.trim().toUpperCase() : existing.cod_fiscal,
        patch.reg_com !== undefined ? patch.reg_com.trim() : existing.reg_com,
        patch.zs !== undefined ? patch.zs : existing.zs,
        patch.judet !== undefined ? patch.judet.trim() : existing.judet,
        patch.adresa !== undefined ? patch.adresa.trim() : existing.adresa,
        patch.banca !== undefined ? patch.banca.trim() : existing.banca,
        patch.cont_banca !== undefined ? patch.cont_banca.replace(/\s+/g, "").toUpperCase() : existing.cont_banca,
        patch.tara !== undefined ? patch.tara.trim().toUpperCase() || "RO" : existing.tara,
        patch.tel !== undefined ? patch.tel.trim() : existing.tel,
        patch.email !== undefined ? patch.email.trim() : existing.email,
        patch.is_tva !== undefined ? (patch.is_tva ? 1 : 0) : existing.is_tva,
        patch.grupa !== undefined ? patch.grupa.trim() : (existing.grupa ?? ""),
        patch.agent_cod !== undefined ? patch.agent_cod.trim() : (existing.agent_cod ?? ""),
        code
      );
    return this.getByCode(code)!;
  }

  delete(cod: string): { deleted: boolean; cod: string } {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Supplier '${code}' not found`);
    const used = this.db.query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM intrari WHERE cod = ?`).get(code)?.c ?? 0;
    if (used > 0) {
      throw new ConflictError(`Furnizorul '${code}' nu poate fi șters: are ${used} facturi de intrare asociate.`);
    }
    this.db.query(`DELETE FROM furnizori WHERE cod = ?`).run(code);
    return { deleted: true, cod: code };
  }
}

export class CustomersRepo {
  private readonly accounts: AccountsRepo;
  constructor(private readonly db: DbHandle) {
    this.accounts = new AccountsRepo(db);
  }

  list(filter?: { search?: string; includeBlocked?: boolean }): PartnerRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (!filter?.includeBlocked) clauses.push("COALESCE(blocat, 0) = 0");
    if (filter?.search?.trim()) {
      const q = `%${filter.search.trim()}%`;
      clauses.push("(cod LIKE ? OR denumire LIKE ? OR cod_fiscal LIKE ?)");
      params.push(q, q, q);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<PartnerRow, string[]>(
        `SELECT _recno, cod, denumire, cod_fiscal, reg_com, analitic, zs, discount, judet, adresa, banca, cont_banca, tara, tel, email, is_tva, blocat,
                COALESCE(grupa, '') as grupa, COALESCE(agent_cod, '') as agent_cod, COALESCE(limita_credit, '0.00') as limita_credit
         FROM clienti ${where} ORDER BY denumire, cod`
      )
      .all(...params);
  }

  getByCode(cod: string): PartnerRow | null {
    return (
      this.db
        .query<PartnerRow, [string]>(
          `SELECT _recno, cod, denumire, cod_fiscal, reg_com, analitic, zs, discount, judet, adresa, banca, cont_banca, tara, tel, email, is_tva, blocat,
                  COALESCE(grupa, '') as grupa, COALESCE(agent_cod, '') as agent_cod, COALESCE(limita_credit, '0.00') as limita_credit
           FROM clienti WHERE cod = ? LIMIT 1`
        )
        .get(cod.trim()) ?? null
    );
  }

  create(input: CreatePartnerInput, syntheticRoot = "4111"): PartnerRow {
    validatePartnerIds(input);
    const tx = this.db.transaction(() => {
      const cod = input.cod?.trim() || nextCode(this.db, "clienti", "cod", 5);
      if (this.getByCode(cod)) throw new Error(`Customer '${cod}' already exists`);
      const analitic = input.analitic?.trim() || `${syntheticRoot}.${cod}`;
      const recno = nextRecno(this.db, "clienti");
      this.db
        .query(
          `INSERT INTO clienti (_recno, cod, denumire, cod_fiscal, reg_com, analitic, zs, discount, judet, adresa, banca, cont_banca, tara, tel, email, is_tva, blocat, grupa, agent_cod, limita_credit)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        )
        .run(
          recno,
          cod,
          input.denumire.trim(),
          (input.cod_fiscal ?? "").trim().toUpperCase(),
          (input.reg_com ?? "").trim(),
          analitic,
          input.zs ?? 0,
          Decimal.from(input.discount ?? "0").toFixed(2),
          (input.judet ?? "").trim(),
          (input.adresa ?? "").trim(),
          (input.banca ?? "").trim(),
          (input.cont_banca ?? "").replace(/\s+/g, "").toUpperCase(),
          (input.tara ?? "RO").trim().toUpperCase(),
          (input.tel ?? "").trim(),
          (input.email ?? "").trim(),
          input.is_tva ? 1 : 0,
          (input.grupa ?? "").trim(),
          (input.agent_cod ?? "").trim(),
          Decimal.from(input.limita_credit ?? "0").toFixed(2)
        );
      this.accounts.ensureAnalytic(analitic, input.denumire.trim(), "A");
      return this.getByCode(cod)!;
    });
    return tx();
  }

  update(cod: string, patch: Partial<CreatePartnerInput>): PartnerRow {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Customer '${code}' not found`);
    validatePartnerIds({
      denumire: patch.denumire ?? existing.denumire,
      cod_fiscal: patch.cod_fiscal ?? existing.cod_fiscal,
      cont_banca: patch.cont_banca ?? existing.cont_banca,
      tara: patch.tara ?? existing.tara,
      validateRoIds: patch.validateRoIds,
    });
    this.db
      .query(
        `UPDATE clienti
         SET denumire = ?, cod_fiscal = ?, reg_com = ?, zs = ?, discount = ?, judet = ?, adresa = ?,
             banca = ?, cont_banca = ?, tara = ?, tel = ?, email = ?, is_tva = ?, grupa = ?, agent_cod = ?, limita_credit = ?
         WHERE cod = ?`
      )
      .run(
        patch.denumire?.trim() ?? existing.denumire,
        patch.cod_fiscal !== undefined ? patch.cod_fiscal.trim().toUpperCase() : existing.cod_fiscal,
        patch.reg_com !== undefined ? patch.reg_com.trim() : existing.reg_com,
        patch.zs !== undefined ? patch.zs : existing.zs,
        patch.discount !== undefined ? Decimal.from(patch.discount).toFixed(2) : (existing.discount ?? "0.00"),
        patch.judet !== undefined ? patch.judet.trim() : existing.judet,
        patch.adresa !== undefined ? patch.adresa.trim() : existing.adresa,
        patch.banca !== undefined ? patch.banca.trim() : existing.banca,
        patch.cont_banca !== undefined ? patch.cont_banca.replace(/\s+/g, "").toUpperCase() : existing.cont_banca,
        patch.tara !== undefined ? patch.tara.trim().toUpperCase() || "RO" : existing.tara,
        patch.tel !== undefined ? patch.tel.trim() : existing.tel,
        patch.email !== undefined ? patch.email.trim() : existing.email,
        patch.is_tva !== undefined ? (patch.is_tva ? 1 : 0) : existing.is_tva,
        patch.grupa !== undefined ? patch.grupa.trim() : (existing.grupa ?? ""),
        patch.agent_cod !== undefined ? patch.agent_cod.trim() : (existing.agent_cod ?? ""),
        patch.limita_credit !== undefined ? Decimal.from(patch.limita_credit).toFixed(2) : (existing.limita_credit ?? "0.00"),
        code
      );
    return this.getByCode(code)!;
  }

  delete(cod: string): { deleted: boolean; cod: string } {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Customer '${code}' not found`);
    const used = this.db.query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM iesiri WHERE cod = ?`).get(code)?.c ?? 0;
    if (used > 0) {
      throw new ConflictError(`Clientul '${code}' nu poate fi șters: are ${used} facturi de ieșire asociate.`);
    }
    this.db.query(`DELETE FROM clienti WHERE cod = ?`).run(code);
    return { deleted: true, cod: code };
  }
}
