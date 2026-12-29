import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { JournalRepo, type PostJournalLine } from "./journal.ts";
import { PeriodLockService } from "./period-guard.ts";

export interface FixedAssetRow {
  id: number;
  cod: string;
  denumire: string;
  clasa_cod: string;
  data_achizitie: string;
  data_punere: string;
  valoare_intrare: string;
  amortizare_cumulata: string;
  valoare_ramasa: string;
  durata_luni: number;
  metoda: "LINIARA" | "DEGRESIVA" | "ACCELERATA";
  cont_imob: string;
  cont_amort: string;
  cont_chelt: string;
  stare: "ACTIV" | "CASAT" | "VANDUT";
  data_iesire: string;
  observatii: string;
}

export interface DepreciationRunResult {
  year: number;
  month: number;
  assets_processed: number;
  total_depreciation: string;
  id_nota: number;
}

function monthEndIso(year: number, month: number): string {
  const mm = String(month).padStart(2, "0");
  const ld = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${mm}-${String(ld).padStart(2, "0")}`;
}

/**
 * Fixed Assets Register:
 * CRUD, monthly depreciation run (`6811 = 281x`), revaluation (`21x = 105` / `655 = 21x`),
 * and disposal/scrapping (`281x = 21x`, `6583 = 21x`).
 */
export class FixedAssetsService {
  private readonly journal: JournalRepo;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.journal = new JournalRepo(db);
    this.periodLock = new PeriodLockService(db);
  }

  list(filter?: { stare?: string; search?: string }): FixedAssetRow[] {
    const clauses: string[] = [];
    const params: string[] = [];
    if (filter?.stare?.trim()) {
      clauses.push("stare = ?");
      params.push(filter.stare.trim().toUpperCase());
    }
    if (filter?.search?.trim()) {
      clauses.push("(cod LIKE ? OR denumire LIKE ? OR clasa_cod LIKE ?)");
      const q = `%${filter.search.trim()}%`;
      params.push(q, q, q);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    return this.db
      .query<FixedAssetRow, string[]>(`SELECT * FROM imobilizari ${where} ORDER BY cod, id`)
      .all(...params);
  }

  getById(id: number): FixedAssetRow | null {
    return this.db.query<FixedAssetRow, [number]>(`SELECT * FROM imobilizari WHERE id = ?`).get(id) ?? null;
  }

  create(input: {
    cod: string;
    denumire: string;
    clasa_cod?: string;
    data_achizitie: string;
    data_punere?: string;
    valoare_intrare: string;
    amortizare_cumulata?: string;
    durata_luni: number;
    metoda?: "LINIARA" | "DEGRESIVA" | "ACCELERATA";
    cont_imob?: string;
    cont_amort?: string;
    cont_chelt?: string;
    observatii?: string;
  }): FixedAssetRow {
    const cod = input.cod.trim().toUpperCase();
    if (!cod || !input.denumire.trim()) throw new Error("Asset code and name are required");
    const valInt = Decimal.from(input.valoare_intrare).round(2);
    if (valInt.toMinorUnits(2) <= 0) throw new Error("Asset value must be positive");
    const amortInit = Decimal.from(input.amortizare_cumulata ?? "0").round(2);
    const valRam = valInt.sub(amortInit);
    const durata = Math.max(1, Math.trunc(input.durata_luni));

    const res = this.db
      .query(
        `INSERT INTO imobilizari (
           cod, denumire, clasa_cod, data_achizitie, data_punere,
           valoare_intrare, amortizare_cumulata, valoare_ramasa,
           durata_luni, metoda, cont_imob, cont_amort, cont_chelt, stare, data_iesire, observatii
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIV', '', ?)`
      )
      .run(
        cod,
        input.denumire.trim(),
        input.clasa_cod?.trim() || "2.2.9",
        input.data_achizitie,
        input.data_punere?.trim() || input.data_achizitie,
        valInt.toFixed(2),
        amortInit.toFixed(2),
        (valRam.cmp(Decimal.ZERO) > 0 ? valRam : Decimal.ZERO).toFixed(2),
        durata,
        input.metoda ?? "LINIARA",
        input.cont_imob?.trim() || "2131",
        input.cont_amort?.trim() || "2813",
        input.cont_chelt?.trim() || "6811",
        input.observatii?.trim() ?? ""
      );
    return this.getById(Number(res.lastInsertRowid))!;
  }

  update(
    id: number,
    patch: Partial<{
      denumire: string;
      clasa_cod: string;
      data_achizitie: string;
      data_punere: string;
      valoare_intrare: string;
      durata_luni: number;
      metoda: "LINIARA" | "DEGRESIVA" | "ACCELERATA";
      cont_imob: string;
      cont_amort: string;
      cont_chelt: string;
      observatii: string;
    }>
  ): FixedAssetRow {
    const existing = this.getById(id);
    if (!existing) throw new Error(`Fixed asset #${id} not found`);
    const valInt = patch.valoare_intrare ? Decimal.from(patch.valoare_intrare).round(2) : Decimal.from(existing.valoare_intrare);
    const amort = Decimal.from(existing.amortizare_cumulata);
    const ram = valInt.sub(amort);
    this.db
      .query(
        `UPDATE imobilizari
         SET denumire = ?, clasa_cod = ?, data_achizitie = ?, data_punere = ?,
             valoare_intrare = ?, valoare_ramasa = ?, durata_luni = ?, metoda = ?,
             cont_imob = ?, cont_amort = ?, cont_chelt = ?, observatii = ?
         WHERE id = ?`
      )
      .run(
        patch.denumire?.trim() || existing.denumire,
        patch.clasa_cod?.trim() || existing.clasa_cod,
        patch.data_achizitie || existing.data_achizitie,
        patch.data_punere || existing.data_punere,
        valInt.toFixed(2),
        (ram.cmp(Decimal.ZERO) > 0 ? ram : Decimal.ZERO).toFixed(2),
        patch.durata_luni !== undefined ? Math.max(1, Math.trunc(patch.durata_luni)) : existing.durata_luni,
        patch.metoda ?? existing.metoda,
        patch.cont_imob?.trim() || existing.cont_imob,
        patch.cont_amort?.trim() || existing.cont_amort,
        patch.cont_chelt?.trim() || existing.cont_chelt,
        patch.observatii !== undefined ? patch.observatii.trim() : existing.observatii,
        id
      );
    return this.getById(id)!;
  }

  delete(id: number): { deleted: boolean } {
    const tx = this.db.transaction(() => {
      this.db.query(`DELETE FROM imobilizari_amort WHERE asset_id = ?`).run(id);
      const res = this.db.query(`DELETE FROM imobilizari WHERE id = ?`).run(id);
      return res.changes > 0;
    });
    return { deleted: tx() };
  }

  /** Revalue a fixed asset (`21x = 105` for surplus, `655 = 21x` for decrease). */
  revalue(input: { id: number; data: string; new_value: string; notes?: string }): { asset: FixedAssetRow; id_nota: number } {
    this.periodLock.assertDateOpen(input.data, "Fixed asset revaluation");
    const asset = this.getById(input.id);
    if (!asset) throw new Error(`Fixed asset #${input.id} not found`);
    if (asset.stare !== "ACTIV") throw new Error("Only active assets can be revalued");

    const oldNet = Decimal.from(asset.valoare_ramasa);
    const targetNet = Decimal.from(input.new_value).round(2);
    const diff = targetNet.sub(oldNet);
    if (diff.toMinorUnits(2) === 0) throw new Error("New value equals current remaining value");

    const tx = this.db.transaction(() => {
      const line: PostJournalLine =
        diff.toMinorUnits(2) > 0
          ? {
              data: input.data,
              cont_d: asset.cont_imob,
              cont_c: "105",
              suma: diff.toFixed(2),
              explicatie: `Reevaluare plus ${asset.cod} (${asset.denumire})`,
              ndp: asset.cod,
              fel_d: "NC",
              tip: "N",
            }
          : {
              data: input.data,
              cont_d: "655",
              cont_c: asset.cont_imob,
              suma: Decimal.ZERO.sub(diff).toFixed(2),
              explicatie: `Reevaluare minus ${asset.cod} (${asset.denumire})`,
              ndp: asset.cod,
              fel_d: "NC",
              tip: "N",
            };

      const idNota = this.journal.postSourceBatch({
        source_type: "AMORTIZARE",
        source_id: `REEVAL-${asset.id}-${input.data}`,
        posted_date: input.data,
        lines: [line],
      });

      const newEntryVal = Decimal.from(asset.valoare_intrare).add(diff);
      this.db
        .query(`UPDATE imobilizari SET valoare_intrare = ?, valoare_ramasa = ?, observatii = ? WHERE id = ?`)
        .run(
          newEntryVal.toFixed(2),
          targetNet.toFixed(2),
          input.notes?.trim() || asset.observatii,
          asset.id
        );
      return { asset: this.getById(asset.id)!, id_nota: idNota };
    });
    return tx();
  }

  /** Dispose or scrap a fixed asset (`281x = 21x` + `6583 = 21x` for remaining net value). */
  dispose(input: {
    id: number;
    data: string;
    stare: "CASAT" | "VANDUT";
    notes?: string;
  }): { asset: FixedAssetRow; id_nota: number } {
    this.periodLock.assertDateOpen(input.data, "Fixed asset disposal");
    const asset = this.getById(input.id);
    if (!asset) throw new Error(`Fixed asset #${input.id} not found`);
    if (asset.stare !== "ACTIV") throw new Error(`Fixed asset ${asset.cod} is already ${asset.stare}`);

    const amort = Decimal.from(asset.amortizare_cumulata);
    const ram = Decimal.from(asset.valoare_ramasa);
    const lines: PostJournalLine[] = [];
    if (amort.toMinorUnits(2) > 0) {
      lines.push({
        data: input.data,
        cont_d: asset.cont_amort,
        cont_c: asset.cont_imob,
        suma: amort.toFixed(2),
        explicatie: `Scoatere din evidenta (amortizat) ${asset.cod} - ${asset.denumire}`,
        ndp: asset.cod,
        fel_d: "NC",
        tip: "N",
      });
    }
    if (ram.toMinorUnits(2) > 0) {
      lines.push({
        data: input.data,
        cont_d: "6583",
        cont_c: asset.cont_imob,
        suma: ram.toFixed(2),
        explicatie: `Scoatere din evidenta (neamortizat) ${asset.cod} - ${asset.denumire}`,
        ndp: asset.cod,
        fel_d: "NC",
        tip: "N",
      });
    }

    const tx = this.db.transaction(() => {
      const idNota = this.journal.postSourceBatch({
        source_type: "AMORTIZARE",
        source_id: `DISP-${asset.id}`,
        posted_date: input.data,
        lines,
      });
      this.db
        .query(`UPDATE imobilizari SET stare = ?, data_iesire = ?, valoare_ramasa = '0.00', observatii = ? WHERE id = ?`)
        .run(input.stare, input.data, input.notes?.trim() || asset.observatii, asset.id);
      return { asset: this.getById(asset.id)!, id_nota: idNota };
    });
    return tx();
  }

  /** Idempotent monthly depreciation run (`6811 = 281x`) for all active depreciable assets. */
  runMonthlyDepreciation(year: number, month: number): DepreciationRunResult {
    const toDate = monthEndIso(year, month);
    const periodKey = `${year}-${String(month).padStart(2, "0")}`;
    this.periodLock.assertDateOpen(toDate, "Monthly fixed asset depreciation");

    const tx = this.db.transaction(() => {
      // Revert prior run for this exact month so re-running is 100% idempotent
      const priorRows = this.db
        .query<{ asset_id: number; valoare: string }, [number, number]>(
          `SELECT asset_id, valoare FROM imobilizari_amort WHERE an = ? AND luna = ?`
        )
        .all(year, month);

      for (const pr of priorRows) {
        const a = this.getById(pr.asset_id);
        if (!a) continue;
        const prevAmort = Decimal.from(a.amortizare_cumulata).sub(pr.valoare);
        const prevRam = Decimal.from(a.valoare_ramasa).add(pr.valoare);
        this.db
          .query(`UPDATE imobilizari SET amortizare_cumulata = ?, valoare_ramasa = ? WHERE id = ?`)
          .run(
            (prevAmort.cmp(Decimal.ZERO) > 0 ? prevAmort : Decimal.ZERO).toFixed(2),
            prevRam.toFixed(2),
            a.id
          );
      }
      this.db.query(`DELETE FROM imobilizari_amort WHERE an = ? AND luna = ?`).run(year, month);
      this.journal.deleteSourceBatch("AMORTIZARE", periodKey);

      const assets = this.db
        .query<FixedAssetRow, [string]>(
          `SELECT * FROM imobilizari WHERE stare = 'ACTIV' AND data_punere <= ? ORDER BY cod`
        )
        .all(toDate);

      const postings: PostJournalLine[] = [];
      let totalDep = Decimal.ZERO;
      let count = 0;

      for (const a of assets) {
        const rem = Decimal.from(a.valoare_ramasa);
        if (rem.toMinorUnits(2) <= 0) continue;

        let monthly = Decimal.from(a.valoare_intrare).div(a.durata_luni, 2);
        if (a.metoda === "DEGRESIVA") {
          monthly = monthly.mul("1.5").round(2);
        } else if (a.metoda === "ACCELERATA" && Decimal.from(a.amortizare_cumulata).toMinorUnits(2) === 0) {
          monthly = Decimal.from(a.valoare_intrare).mul("0.5").div(12, 2);
        }
        if (monthly.cmp(rem) > 0) monthly = rem;
        if (monthly.toMinorUnits(2) <= 0) continue;

        const nextAmort = Decimal.from(a.amortizare_cumulata).add(monthly);
        const nextRem = rem.sub(monthly);

        this.db
          .query(`UPDATE imobilizari SET amortizare_cumulata = ?, valoare_ramasa = ? WHERE id = ?`)
          .run(nextAmort.toFixed(2), nextRem.toFixed(2), a.id);

        this.db
          .query(`INSERT INTO imobilizari_amort (asset_id, an, luna, valoare, id_nota) VALUES (?, ?, ?, ?, 0)`)
          .run(a.id, year, month, monthly.toFixed(2));

        postings.push({
          data: toDate,
          cont_d: a.cont_chelt || "6811",
          cont_c: a.cont_amort || "2813",
          suma: monthly.toFixed(2),
          explicatie: `Amortizare ${periodKey} — ${a.cod} (${a.denumire})`,
          ndp: `AM-${periodKey}`,
          fel_d: "INCH",
          tip: "Z",
        });

        totalDep = totalDep.add(monthly);
        count++;
      }

      const idNota = this.journal.postSourceBatch({
        source_type: "AMORTIZARE",
        source_id: periodKey,
        posted_date: toDate,
        lines: postings,
      });

      if (idNota > 0) {
        this.db
          .query(`UPDATE imobilizari_amort SET id_nota = ? WHERE an = ? AND luna = ?`)
          .run(idNota, year, month);
      }

      return {
        year,
        month,
        assets_processed: count,
        total_depreciation: totalDep.toFixed(2),
        id_nota: idNota,
      };
    });
    return tx();
  }

  listDepreciationHistory(assetId: number): Array<{ id: number; asset_id: number; an: number; luna: number; valoare: string; id_nota: number }> {
    return this.db
      .query<{ id: number; asset_id: number; an: number; luna: number; valoare: string; id_nota: number }, [number]>(
        `SELECT id, asset_id, an, luna, valoare, id_nota FROM imobilizari_amort WHERE asset_id = ? ORDER BY an DESC, luna DESC`
      )
      .all(assetId);
  }
}
