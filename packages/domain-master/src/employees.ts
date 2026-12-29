import { ConflictError } from "@libreconta/contracts";
import type { DbHandle } from "@libreconta/db";
import { Decimal, isValidCnp } from "@libreconta/shared";
import { nextCode, nextRecno } from "./helpers.ts";

export interface EmployeeRow {
  _recno: number;
  cod: string;
  nume: string;
  prenume: string;
  cn: string;
  functie: string;
  tip: string;
  funct_baza: number;
  ore_zi: number;
  ore_luna: number;
  salar_brut: number;
  sal_orar: string;
  grupa: string;
  cor?: string;
  contract_nr?: string;
  contract_data?: string;
  norma_ore?: number;
  iban?: string;
  banca?: string;
  grupa_cod?: string;
  categorie_d112?: string;
  nr_intretinuti?: number;
}

export interface CreateEmployeeInput {
  cod?: string;
  nume: string;
  prenume: string;
  cn: string;
  functie?: string;
  tip?: string;
  funct_baza?: boolean;
  ore_zi?: number;
  ore_luna?: number;
  salar_brut?: number | string;
  sal_orar?: string;
  grupa?: string;
  cor?: string;
  contract_nr?: string;
  contract_data?: string;
  norma_ore?: number;
  iban?: string;
  banca?: string;
  grupa_cod?: string;
  categorie_d112?: string;
  nr_intretinuti?: number;
}

export class EmployeesRepo {
  constructor(private readonly db: DbHandle) {}

  list(filter?: { search?: string }): EmployeeRow[] {
    const params: string[] = [];
    let where = "";
    if (filter?.search?.trim()) {
      const q = `%${filter.search.trim()}%`;
      where = "WHERE cod LIKE ? OR nume LIKE ? OR prenume LIKE ? OR cn LIKE ?";
      params.push(q, q, q, q);
    }
    return this.db
      .query<EmployeeRow, string[]>(
        `SELECT _recno, cod, nume, prenume, cn, functie, tip, funct_baza, ore_zi, ore_luna, salar_brut, sal_orar, grupa,
                COALESCE(cor, '') as cor, COALESCE(contract_nr, '') as contract_nr, COALESCE(contract_data, '') as contract_data,
                COALESCE(norma_ore, 8) as norma_ore, COALESCE(iban, '') as iban, COALESCE(banca, '') as banca,
                COALESCE(grupa_cod, '') as grupa_cod, COALESCE(categorie_d112, '1') as categorie_d112,
                COALESCE(nr_intretinuti, 0) as nr_intretinuti
         FROM salariati ${where} ORDER BY nume, prenume`
      )
      .all(...params);
  }

  getByCode(cod: string): EmployeeRow | null {
    return (
      this.db
        .query<EmployeeRow, [string]>(
          `SELECT _recno, cod, nume, prenume, cn, functie, tip, funct_baza, ore_zi, ore_luna, salar_brut, sal_orar, grupa,
                  COALESCE(cor, '') as cor, COALESCE(contract_nr, '') as contract_nr, COALESCE(contract_data, '') as contract_data,
                  COALESCE(norma_ore, 8) as norma_ore, COALESCE(iban, '') as iban, COALESCE(banca, '') as banca,
                  COALESCE(grupa_cod, '') as grupa_cod, COALESCE(categorie_d112, '1') as categorie_d112,
                  COALESCE(nr_intretinuti, 0) as nr_intretinuti
           FROM salariati WHERE cod = ? LIMIT 1`
        )
        .get(cod.trim()) ?? null
    );
  }

  create(input: CreateEmployeeInput): EmployeeRow {
    if (!isValidCnp(input.cn)) {
      throw new Error(`Invalid Romanian CNP: '${input.cn}'`);
    }
    const cod = input.cod?.trim() || nextCode(this.db, "salariati", "cod", 5);
    if (this.getByCode(cod)) throw new Error(`Employee '${cod}' already exists`);

    const recno = nextRecno(this.db, "salariati");
    this.db
      .query(
        `INSERT INTO salariati (
           _recno, cod, nume, prenume, cn, functie, tip, funct_baza, ore_zi, ore_luna, salar_brut, sal_orar, grupa,
           cor, contract_nr, contract_data, norma_ore, iban, banca, grupa_cod, categorie_d112, nr_intretinuti
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        recno,
        cod,
        input.nume.trim(),
        input.prenume.trim(),
        input.cn.trim(),
        (input.functie ?? "").trim(),
        (input.tip ?? "Permanent").trim(),
        input.funct_baza === false ? 0 : 1,
        input.ore_zi ?? input.norma_ore ?? 8,
        input.ore_luna ?? 168,
        Math.round(Number(input.salar_brut ?? 0)),
        Decimal.from(input.sal_orar ?? "0").toFixed(4),
        (input.grupa ?? input.grupa_cod ?? "").trim(),
        (input.cor ?? "").trim(),
        (input.contract_nr ?? "").trim(),
        (input.contract_data ?? "").trim(),
        input.norma_ore ?? input.ore_zi ?? 8,
        (input.iban ?? "").replace(/\s+/g, "").toUpperCase(),
        (input.banca ?? "").trim(),
        (input.grupa_cod ?? input.grupa ?? "").trim(),
        (input.categorie_d112 ?? "1").trim() || "1",
        Math.max(0, Math.trunc(Number(input.nr_intretinuti ?? 0)))
      );
    return this.getByCode(cod)!;
  }

  update(cod: string, patch: Partial<CreateEmployeeInput>): EmployeeRow {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Employee '${code}' not found`);
    const nextCn = patch.cn !== undefined ? patch.cn.trim() : existing.cn;
    if (!isValidCnp(nextCn)) {
      throw new Error(`Invalid Romanian CNP: '${nextCn}'`);
    }
    this.db
      .query(
        `UPDATE salariati
         SET nume = ?, prenume = ?, cn = ?, functie = ?, ore_zi = ?, salar_brut = ?,
             cor = ?, contract_nr = ?, contract_data = ?, norma_ore = ?, iban = ?, banca = ?,
             grupa_cod = ?, grupa = ?, categorie_d112 = ?, nr_intretinuti = ?
         WHERE cod = ?`
      )
      .run(
        patch.nume?.trim() ?? existing.nume,
        patch.prenume?.trim() ?? existing.prenume,
        nextCn,
        patch.functie !== undefined ? patch.functie.trim() : existing.functie,
        patch.ore_zi !== undefined ? patch.ore_zi : (patch.norma_ore !== undefined ? patch.norma_ore : existing.ore_zi),
        patch.salar_brut !== undefined ? Math.round(Number(patch.salar_brut)) : existing.salar_brut,
        patch.cor !== undefined ? patch.cor.trim() : (existing.cor ?? ""),
        patch.contract_nr !== undefined ? patch.contract_nr.trim() : (existing.contract_nr ?? ""),
        patch.contract_data !== undefined ? patch.contract_data.trim() : (existing.contract_data ?? ""),
        patch.norma_ore !== undefined ? patch.norma_ore : (existing.norma_ore ?? existing.ore_zi),
        patch.iban !== undefined ? patch.iban.replace(/\s+/g, "").toUpperCase() : (existing.iban ?? ""),
        patch.banca !== undefined ? patch.banca.trim() : (existing.banca ?? ""),
        patch.grupa_cod !== undefined ? patch.grupa_cod.trim() : (existing.grupa_cod ?? ""),
        patch.grupa_cod !== undefined ? patch.grupa_cod.trim() : (patch.grupa !== undefined ? patch.grupa.trim() : existing.grupa),
        patch.categorie_d112 !== undefined ? (patch.categorie_d112.trim() || "1") : (existing.categorie_d112 ?? "1"),
        patch.nr_intretinuti !== undefined ? Math.max(0, Math.trunc(Number(patch.nr_intretinuti))) : (existing.nr_intretinuti ?? 0),
        code
      );
    return this.getByCode(code)!;
  }

  delete(cod: string): { deleted: boolean; cod: string } {
    const code = cod.trim();
    const existing = this.getByCode(code);
    if (!existing) throw new Error(`Employee '${code}' not found`);
    const used =
      this.db.query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM calcule WHERE cod = ?`).get(code)?.c ?? 0;
    if (used > 0) {
      throw new ConflictError(`Salariatul '${code}' nu poate fi șters: are ${used} state de salarii calculate.`);
    }
    this.db.query(`DELETE FROM salariati WHERE cod = ?`).run(code);
    return { deleted: true, cod: code };
  }
}
