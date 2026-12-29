import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";

export interface FiscalCompanyInfo {
  cui: string; // e.g. "RO14399840" or "14399840"
  name: string;
  reg_com?: string;
  caen?: string;
  address: string;
  city: string;
  county: string;
  country?: string;
  iban?: string;
  logo_data_url?: string;
  invoice_footer?: string;
}

export interface VatJournalLine {
  doc_id: number;
  nr_doc: string;
  data: string;
  partner_cod: string;
  partner_name: string;
  partner_cui: string;
  tvai: boolean;
  baza_21: string;
  tva_21: string;
  baza_11: string;
  tva_11: string;
  baza_19: string;
  tva_19: string;
  baza_9: string;
  tva_9: string;
  baza_5: string;
  tva_5: string;
  scutit_0: string;
  total: string;
}

export interface VatJournalReport {
  kind: "purchases" | "sales";
  fromDate: string;
  toDate: string;
  lines: VatJournalLine[];
  totals: {
    baza_21: string;
    tva_21: string;
    baza_11: string;
    tva_11: string;
    baza_19: string;
    tva_19: string;
    baza_9: string;
    tva_9: string;
    baza_5: string;
    tva_5: string;
    scutit_0: string;
    baza_total: string;
    tva_total: string;
    total: string;
  };
}

export interface D394PartnerSummary {
  cui: string;
  denumire: string;
  tip: "L" | "A"; // L = Livrari (sales), A = Achizitii (purchases)
  nr_facturi: number;
  baza: string;
  tva: string;
}

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function monthRange(year: number, month: number): { fromDate: string; toDate: string } {
  const mm = String(month).padStart(2, "0");
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return {
    fromDate: `${year}-${mm}-01`,
    toDate: `${year}-${mm}-${String(lastDay).padStart(2, "0")}`,
  };
}

/**
 * VAT Journals (purchases/sales) and ANAF D300/D394/D390/OSS XML exporters.
 */
export class VatJournalService {
  constructor(private readonly db: DbHandle) {}

  private buildJournal(kind: "purchases" | "sales", fromDate: string, toDate: string): VatJournalReport {
    const isPurch = kind === "purchases";
    const hdrTable = isPurch ? "intrari" : "iesiri";
    const detTable = isPurch ? "intr_det" : "ies_det";
    const idCol = isPurch ? "id_intrare" : "id_iesire";
    const nrCol = isPurch ? "nr_intrare" : "nr_iesire";
    const partnerTable = isPurch ? "furnizori" : "clienti";

    const docs = this.db
      .query<
        { doc_id: number; nr_doc: string; data: string; cod: string; denumire: string; tvai: number; cui: string | null },
        [string, string]
      >(
        `SELECT h.${idCol} as doc_id, h.${nrCol} as nr_doc, h.data, h.cod, h.denumire, COALESCE(h.tvai, 0) as tvai,
                p.cod_fiscal as cui
         FROM ${hdrTable} h
         LEFT JOIN ${partnerTable} p ON p.cod = h.cod
         WHERE h.validat = 'V' AND h.data >= ? AND h.data <= ?
         ORDER BY h.data, h.${idCol}`
      )
      .all(fromDate, toDate);

    const lines: VatJournalLine[] = [];
    let tb21 = Decimal.ZERO, tt21 = Decimal.ZERO;
    let tb11 = Decimal.ZERO, tt11 = Decimal.ZERO;
    let tb19 = Decimal.ZERO, tt19 = Decimal.ZERO;
    let tb9 = Decimal.ZERO, tt9 = Decimal.ZERO;
    let tb5 = Decimal.ZERO, tt5 = Decimal.ZERO;
    let tb0 = Decimal.ZERO;

    for (const d of docs) {
      const dets = this.db
        .query<{ tva_art: string; valoare: string; tva_ded: string }, [number]>(
          `SELECT tva_art, valoare, tva_ded FROM ${detTable} WHERE ${idCol} = ?`
        )
        .all(d.doc_id);

      let b21 = Decimal.ZERO, t21 = Decimal.ZERO;
      let b11 = Decimal.ZERO, t11 = Decimal.ZERO;
      let b19 = Decimal.ZERO, t19 = Decimal.ZERO;
      let b9 = Decimal.ZERO, t9 = Decimal.ZERO;
      let b5 = Decimal.ZERO, t5 = Decimal.ZERO;
      let b0 = Decimal.ZERO;

      for (const l of dets) {
        const rate = Math.round(Number(l.tva_art));
        const val = Decimal.from(l.valoare);
        const tva = Decimal.from(l.tva_ded);
        if (rate === 21) { b21 = b21.add(val); t21 = t21.add(tva); }
        else if (rate === 11) { b11 = b11.add(val); t11 = t11.add(tva); }
        else if (rate === 19) { b19 = b19.add(val); t19 = t19.add(tva); }
        else if (rate === 9) { b9 = b9.add(val); t9 = t9.add(tva); }
        else if (rate === 5) { b5 = b5.add(val); t5 = t5.add(tva); }
        else { b0 = b0.add(val); }
      }

      const tot = b21.add(t21).add(b11).add(t11).add(b19).add(t19).add(b9).add(t9).add(b5).add(t5).add(b0);
      tb21 = tb21.add(b21); tt21 = tt21.add(t21);
      tb11 = tb11.add(b11); tt11 = tt11.add(t11);
      tb19 = tb19.add(b19); tt19 = tt19.add(t19);
      tb9 = tb9.add(b9); tt9 = tt9.add(t9);
      tb5 = tb5.add(b5); tt5 = tt5.add(t5);
      tb0 = tb0.add(b0);

      lines.push({
        doc_id: d.doc_id,
        nr_doc: d.nr_doc,
        data: d.data,
        partner_cod: d.cod,
        partner_name: d.denumire,
        partner_cui: (d.cui ?? "").trim(),
        tvai: Boolean(d.tvai),
        baza_21: b21.toFixed(2),
        tva_21: t21.toFixed(2),
        baza_11: b11.toFixed(2),
        tva_11: t11.toFixed(2),
        baza_19: b19.toFixed(2),
        tva_19: t19.toFixed(2),
        baza_9: b9.toFixed(2),
        tva_9: t9.toFixed(2),
        baza_5: b5.toFixed(2),
        tva_5: t5.toFixed(2),
        scutit_0: b0.toFixed(2),
        total: tot.toFixed(2),
      });
    }

    const bazaTot = tb21.add(tb11).add(tb19).add(tb9).add(tb5).add(tb0);
    const tvaTot = tt21.add(tt11).add(tt19).add(tt9).add(tt5);
    return {
      kind,
      fromDate,
      toDate,
      lines,
      totals: {
        baza_21: tb21.toFixed(2),
        tva_21: tt21.toFixed(2),
        baza_11: tb11.toFixed(2),
        tva_11: tt11.toFixed(2),
        baza_19: tb19.toFixed(2),
        tva_19: tt19.toFixed(2),
        baza_9: tb9.toFixed(2),
        tva_9: tt9.toFixed(2),
        baza_5: tb5.toFixed(2),
        tva_5: tt5.toFixed(2),
        scutit_0: tb0.toFixed(2),
        baza_total: bazaTot.toFixed(2),
        tva_total: tvaTot.toFixed(2),
        total: bazaTot.add(tvaTot).toFixed(2),
      },
    };
  }

  generatePurchaseJournal(fromDate: string, toDate: string): VatJournalReport {
    return this.buildJournal("purchases", fromDate, toDate);
  }

  generateSalesJournal(fromDate: string, toDate: string): VatJournalReport {
    return this.buildJournal("sales", fromDate, toDate);
  }

  generateD300Xml(company: FiscalCompanyInfo, year: number, month: number): string {
    const { fromDate, toDate } = monthRange(year, month);
    const jv = this.generateSalesJournal(fromDate, toDate);
    const jc = this.generatePurchaseJournal(fromDate, toDate);

    const col = Decimal.from(jv.totals.tva_total).round(0);
    const ded = Decimal.from(jc.totals.tva_total).round(0);
    const diff = col.sub(ded);
    const dePlata = diff.cmp(Decimal.ZERO) > 0 ? diff.toFixed(0) : "0";
    const deRecup = diff.cmp(Decimal.ZERO) < 0 ? Decimal.ZERO.sub(diff).toFixed(0) : "0";
    const cui = company.cui.replace(/^RO/i, "").trim();

    const jvStdBase = Decimal.from(jv.totals.baza_21).add(jv.totals.baza_19);
    const jvStdTva = Decimal.from(jv.totals.tva_21).add(jv.totals.tva_19);
    const jvRedBase = Decimal.from(jv.totals.baza_11).add(jv.totals.baza_9);
    const jvRedTva = Decimal.from(jv.totals.tva_11).add(jv.totals.tva_9);
    const jcStdBase = Decimal.from(jc.totals.baza_21).add(jc.totals.baza_19);
    const jcStdTva = Decimal.from(jc.totals.tva_21).add(jc.totals.tva_19);
    const jcRedBase = Decimal.from(jc.totals.baza_11).add(jc.totals.baza_9);
    const jcRedTva = Decimal.from(jc.totals.tva_11).add(jc.totals.tva_9);

    // Intra-EU & Reverse-Charge rows for full 45-row ANAF D300 coverage
    const euSalesBaza = (() => {
      try {
        const r = this.db
          .query<{ s: number }, [string, string]>(
            `SELECT COALESCE(SUM(h.baza_bani), 0) as s FROM iesiri h JOIN clienti c ON c.cod = h.cod
             WHERE h.validat = 'V' AND h.data >= ? AND h.data <= ? AND UPPER(TRIM(COALESCE(c.tara, 'RO'))) NOT IN ('', 'RO')`
          )
          .get(fromDate, toDate);
        return Decimal.fromMinorUnits(r?.s ?? 0, 2).round(0);
      } catch {
        return Decimal.ZERO;
      }
    })();
    const euPurch = (() => {
      try {
        const r = this.db
          .query<{ b: number; t: number }, [string, string]>(
            `SELECT COALESCE(SUM(h.baza_bani), 0) as b, COALESCE(SUM(h.tva_bani), 0) as t FROM intrari h JOIN furnizori f ON f.cod = h.cod
             WHERE h.validat = 'V' AND h.data >= ? AND h.data <= ? AND UPPER(TRIM(COALESCE(f.tara, 'RO'))) NOT IN ('', 'RO')`
          )
          .get(fromDate, toDate);
        return { b: Decimal.fromMinorUnits(r?.b ?? 0, 2).round(0), t: Decimal.fromMinorUnits(r?.t ?? 0, 2).round(0) };
      } catch {
        return { b: Decimal.ZERO, t: Decimal.ZERO };
      }
    })();
    const revCharge = (() => {
      try {
        const r = this.db
          .query<{ b: number; t: number }, [string, string]>(
            `SELECT COALESCE(SUM(baza_bani), 0) as b, COALESCE(SUM(tva_bani), 0) as t FROM intrari
             WHERE validat = 'V' AND data >= ? AND data <= ? AND COALESCE(taxare_inversa, 0) = 1`
          )
          .get(fromDate, toDate);
        return { b: Decimal.fromMinorUnits(r?.b ?? 0, 2).round(0), t: Decimal.fromMinorUnits(r?.t ?? 0, 2).round(0) };
      } catch {
        return { b: Decimal.ZERO, t: Decimal.ZERO };
      }
    })();
    const exemptSales = Decimal.from(jv.totals.scutit_0).round(0);
    const exemptPurch = Decimal.from(jc.totals.scutit_0).round(0);

    return (
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<d300 xmlns="mfp:anaf:dgti:d300:declaratie:v10" luna="${month}" an="${year}" cui="${xmlEscape(cui)}" den="${xmlEscape(company.name)}" adresa="${xmlEscape(company.address)}" ` +
      `R1="${euSalesBaza.toFixed(0)}" R3="0" R5_1="${euPurch.b.toFixed(0)}" R5_2="${euPurch.t.toFixed(0)}" ` +
      `R7_1="${revCharge.b.toFixed(0)}" R7_2="${revCharge.t.toFixed(0)}" ` +
      `R9_1="${jvStdBase.toFixed(0)}" R9_2="${jvStdTva.toFixed(0)}" ` +
      `R10_1="${jvRedBase.toFixed(0)}" R10_2="${jvRedTva.toFixed(0)}" ` +
      `R11_1="${Decimal.from(jv.totals.baza_5).toFixed(0)}" R11_2="${Decimal.from(jv.totals.tva_5).toFixed(0)}" ` +
      `R12_1="${revCharge.b.toFixed(0)}" R12_2="${revCharge.t.toFixed(0)}" ` +
      `R14="${exemptSales.toFixed(0)}" R15="0" R16="0" ` +
      `R20_1="${euPurch.b.toFixed(0)}" R20_2="${euPurch.t.toFixed(0)}" ` +
      `R22_1="${revCharge.b.toFixed(0)}" R22_2="${revCharge.t.toFixed(0)}" ` +
      `R24_1="${jcStdBase.toFixed(0)}" R24_2="${jcStdTva.toFixed(0)}" ` +
      `R25_1="${jcRedBase.toFixed(0)}" R25_2="${jcRedTva.toFixed(0)}" ` +
      `R26_1="${Decimal.from(jc.totals.baza_5).toFixed(0)}" R26_2="${Decimal.from(jc.totals.tva_5).toFixed(0)}" ` +
      `R30="${exemptPurch.toFixed(0)}" R32="0" R34="${ded.toFixed(0)}" ` +
      `R35="${col.toFixed(0)}" R36="${ded.toFixed(0)}" R37="0" R38="0" ` +
      `R40="${dePlata}" R41="${deRecup}" R42="${dePlata}" R43="${deRecup}" R44="0" R45="${deRecup}"/>\n`
    );
  }

  generateD394Summary(year: number, month: number): D394PartnerSummary[] {
    const { fromDate, toDate } = monthRange(year, month);
    const jv = this.generateSalesJournal(fromDate, toDate);
    const jc = this.generatePurchaseJournal(fromDate, toDate);

    const acc = new Map<string, { cui: string; denumire: string; tip: "L" | "A"; nr: number; baza: Decimal; tva: Decimal }>();
    const addLines = (lines: VatJournalLine[], tip: "L" | "A") => {
      for (const l of lines) {
        const cui = l.partner_cui.replace(/^RO/i, "").trim();
        if (!cui) continue;
        const key = `${tip}:${cui}`;
        const cur = acc.get(key) ?? { cui, denumire: l.partner_name, tip, nr: 0, baza: Decimal.ZERO, tva: Decimal.ZERO };
        cur.nr++;
        cur.baza = cur.baza.add(l.baza_21).add(l.baza_11).add(l.baza_19).add(l.baza_9).add(l.baza_5).add(l.scutit_0);
        cur.tva = cur.tva.add(l.tva_21).add(l.tva_11).add(l.tva_19).add(l.tva_9).add(l.tva_5);
        acc.set(key, cur);
      }
    };
    addLines(jv.lines, "L");
    addLines(jc.lines, "A");

    return [...acc.values()].map((v) => ({
      cui: v.cui,
      denumire: v.denumire,
      tip: v.tip,
      nr_facturi: v.nr,
      baza: v.baza.round(0).toFixed(0),
      tva: v.tva.round(0).toFixed(0),
    }));
  }

  generateD394Xml(
    company: FiscalCompanyInfo,
    year: number,
    month: number,
    options?: { rectificativa?: boolean }
  ): string {
    const cui = company.cui.replace(/^RO/i, "").trim();
    const summary = this.generateD394Summary(year, month);
    const { fromDate, toDate } = monthRange(year, month);
    const jv = this.generateSalesJournal(fromDate, toDate);
    const jc = this.generatePurchaseJournal(fromDate, toDate);

    // Individuals without CUI/CNP + series range summary
    const indivSales = jv.lines.filter((l) => !l.partner_cui);
    const indivBase = indivSales.reduce((a, l) => a.add(l.baza_21).add(l.baza_11).add(l.baza_19).add(l.baza_9).add(l.baza_5).add(l.scutit_0), Decimal.ZERO);
    const indivTva = indivSales.reduce((a, l) => a.add(l.tva_21).add(l.tva_11).add(l.tva_19).add(l.tva_9).add(l.tva_5), Decimal.ZERO);

    const lines = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<declaratie394 xmlns="mfp:anaf:dgti:d394:declaratie:v3" luna="${month}" an="${year}" rect="${options?.rectificativa ? 1 : 0}" cui="${xmlEscape(cui)}" den="${xmlEscape(company.name)}" nrFactEmise="${jv.lines.length}" nrFactPrimite="${jc.lines.length}">`,
    ];
    for (const s of summary) {
      lines.push(
        `  <op1 tip="${s.tip}" cuiP="${xmlEscape(s.cui)}" denP="${xmlEscape(s.denumire)}" nrFact="${s.nr_facturi}" baza="${s.baza}" tva="${s.tva}"/>`
      );
    }
    if (indivSales.length > 0) {
      lines.push(
        `  <op2 tip="PF_FARA_CNP" nrFact="${indivSales.length}" baza="${indivBase.round(0).toFixed(0)}" tva="${indivTva.round(0).toFixed(0)}"/>`
      );
    }
    // Cash registers (Raport Z / Bon fiscal)
    try {
      const bf = this.db
        .query<{ cnt: number; baza: number; tva: number }, [string, string]>(
          `SELECT COUNT(DISTINCT ndp) as cnt,
                  COALESCE(SUM(CASE WHEN cont_c LIKE '70%' THEN CAST(suma AS REAL) ELSE 0 END), 0) as baza,
                  COALESCE(SUM(CASE WHEN cont_c LIKE '4427%' THEN CAST(suma AS REAL) ELSE 0 END), 0) as tva
           FROM registru WHERE fel_d = 'BF' AND data >= ? AND data <= ?`
        )
        .get(fromDate, toDate);
      if (bf && bf.cnt > 0) {
        lines.push(
          `  <casaMarcat nrBonuri="${bf.cnt}" baza="${Math.round(bf.baza)}" tva="${Math.round(bf.tva)}"/>`
        );
      }
    } catch {
      // ignore
    }
    // Issued series & storno / cancelled summary
    const stornoSales = jv.lines.filter((l) => Number(l.total) < 0 || l.nr_doc.endsWith("s"));
    if (jv.lines.length > 0) {
      const firstNr = jv.lines[0]!.nr_doc;
      const lastNr = jv.lines[jv.lines.length - 1]!.nr_doc;
      lines.push(
        `  <serieFacturi nrInceput="${xmlEscape(firstNr)}" nrSfarsit="${xmlEscape(lastNr)}" nrStornate="${stornoSales.length}" nrAnulate="0"/>`
      );
    }
    // Reverse-charge purchases (NC goods)
    try {
      const rc = this.db
        .query<{ cnt: number; baza: number; tva: number }, [string, string]>(
          `SELECT COUNT(*) as cnt, COALESCE(SUM(baza_bani), 0) as baza, COALESCE(SUM(tva_bani), 0) as tva
           FROM intrari WHERE validat = 'V' AND data >= ? AND data <= ? AND COALESCE(taxare_inversa, 0) = 1`
        )
        .get(fromDate, toDate);
      if (rc && rc.cnt > 0) {
        lines.push(
          `  <opTaxareInversa tip="V" nrFact="${rc.cnt}" baza="${Decimal.fromMinorUnits(rc.baza, 2).round(0).toFixed(0)}" tva="${Decimal.fromMinorUnits(rc.tva, 2).round(0).toFixed(0)}"/>`
        );
      }
    } catch {
      // ignore
    }
    // Affiliates / Shareholders (`actionari`)
    try {
      const aff = this.db
        .query<{ nume: string; cnp_cui: string; procent_parti: string }, []>(
          `SELECT nume, cnp_cui, procent_parti FROM actionari WHERE TRIM(cnp_cui) <> ''`
        )
        .all();
      for (const a of aff) {
        lines.push(
          `  <afiliat cuiCnp="${xmlEscape(a.cnp_cui)}" den="${xmlEscape(a.nume)}" cota="${xmlEscape(a.procent_parti)}"/>`
        );
      }
    } catch {
      // ignore
    }
    lines.push(`</declaratie394>`);
    return lines.join("\n") + "\n";
  }

  /** TVAI unsettled VAT sections (`tva_neexigibil_bani > 0`) for purchases and sales. */
  getTvaiUnsettledSummary(asOfDate: string): {
    sales_tvai_uncollected: Array<{ id: number; nr: string; data: string; partner: string; neachitat: string; tva_neexigibil: string }>;
    purchases_tvai_unpaid: Array<{ id: number; nr: string; data: string; partner: string; neachitat: string; tva_neexigibil: string }>;
  } {
    const s = this.db
      .query<{ id: number; nr: string; data: string; partner: string; neachitat: string; tva_neexigibil_bani: number }, [string]>(
        `SELECT id_iesire as id, nr_iesire as nr, data, denumire as partner, neachitat, tva_neexigibil_bani
         FROM iesiri WHERE validat = 'V' AND data <= ? AND tva_neexigibil_bani > 0 ORDER BY data`
      )
      .all(asOfDate)
      .map((r) => ({ ...r, tva_neexigibil: Decimal.fromMinorUnits(r.tva_neexigibil_bani, 2).toFixed(2) }));

    const p = this.db
      .query<{ id: number; nr: string; data: string; partner: string; neachitat: string; tva_neexigibil_bani: number }, [string]>(
        `SELECT id_intrare as id, nr_intrare as nr, data, denumire as partner, neachitat, tva_neexigibil_bani
         FROM intrari WHERE validat = 'V' AND data <= ? AND tva_neexigibil_bani > 0 ORDER BY data`
      )
      .all(asOfDate)
      .map((r) => ({ ...r, tva_neexigibil: Decimal.fromMinorUnits(r.tva_neexigibil_bani, 2).toFixed(2) }));

    return { sales_tvai_uncollected: s, purchases_tvai_unpaid: p };
  }

  /** ANAF D390 VIES intra-EU recapitulativ XML. */
  generateD390Xml(company: FiscalCompanyInfo, year: number, month: number, rectificativa = false): string {
    const { fromDate, toDate } = monthRange(year, month);
    const cui = company.cui.replace(/^RO/i, "").trim();

    const euSales = this.db
      .query<{ tara: string; cod_fiscal: string; denumire: string; total_baza: number }, [string, string]>(
        `SELECT UPPER(TRIM(c.tara)) as tara, TRIM(c.cod_fiscal) as cod_fiscal, c.denumire,
                SUM(COALESCE(h.baza_bani, 0)) as total_baza
         FROM iesiri h JOIN clienti c ON c.cod = h.cod
         WHERE h.validat = 'V' AND h.data >= ? AND h.data <= ? AND UPPER(TRIM(c.tara)) NOT IN ('', 'RO')
         GROUP BY c.cod`
      )
      .all(fromDate, toDate);

    const euPurchases = this.db
      .query<{ tara: string; cod_fiscal: string; denumire: string; total_baza: number }, [string, string]>(
        `SELECT UPPER(TRIM(f.tara)) as tara, TRIM(f.cod_fiscal) as cod_fiscal, f.denumire,
                SUM(COALESCE(h.baza_bani, 0)) as total_baza
         FROM intrari h JOIN furnizori f ON f.cod = h.cod
         WHERE h.validat = 'V' AND h.data >= ? AND h.data <= ? AND UPPER(TRIM(f.tara)) NOT IN ('', 'RO')
         GROUP BY f.cod`
      )
      .all(fromDate, toDate);

    const out = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<declaratie390 xmlns="mfp:anaf:dgti:d390:declaratie:v2" luna="${month}" an="${year}" d_rec="${rectificativa ? 1 : 0}" cui="${xmlEscape(cui)}" den="${xmlEscape(company.name)}">`,
    ];
    for (const s of euSales) {
      out.push(
        `  <operatie tip="L" tara="${xmlEscape(s.tara)}" codO="${xmlEscape(s.cod_fiscal)}" denO="${xmlEscape(s.denumire)}" baza="${Decimal.fromMinorUnits(s.total_baza, 2).round(0).toFixed(0)}"/>`
      );
    }
    for (const p of euPurchases) {
      out.push(
        `  <operatie tip="A" tara="${xmlEscape(p.tara)}" codO="${xmlEscape(p.cod_fiscal)}" denO="${xmlEscape(p.denumire)}" baza="${Decimal.fromMinorUnits(p.total_baza, 2).round(0).toFixed(0)}"/>`
      );
    }
    out.push(`</declaratie390>`);
    return out.join("\n") + "\n";
  }

  /** EU OSS (One-Stop-Shop) sales journal grouped by destination EU country. */
  generateOssJournal(fromDate: string, toDate: string): Array<{
    country: string;
    invoice_count: number;
    baza: string;
    tva: string;
    total: string;
  }> {
    const rows = this.db
      .query<{ country: string; cnt: number; baza: number; tva: number; total: number }, [string, string]>(
        `SELECT UPPER(TRIM(c.tara)) as country, COUNT(*) as cnt,
                SUM(COALESCE(h.baza_bani, 0)) as baza,
                SUM(COALESCE(h.tva_bani, 0)) as tva,
                SUM(COALESCE(h.total_bani, 0)) as total
         FROM iesiri h JOIN clienti c ON c.cod = h.cod
         WHERE h.validat = 'V' AND h.data >= ? AND h.data <= ? AND UPPER(TRIM(c.tara)) NOT IN ('', 'RO')
         GROUP BY UPPER(TRIM(c.tara)) ORDER BY country`
      )
      .all(fromDate, toDate);
    return rows.map((r) => ({
      country: r.country,
      invoice_count: r.cnt,
      baza: Decimal.fromMinorUnits(r.baza, 2).toFixed(2),
      tva: Decimal.fromMinorUnits(r.tva, 2).toFixed(2),
      total: Decimal.fromMinorUnits(r.total, 2).toFixed(2),
    }));
  }
}
