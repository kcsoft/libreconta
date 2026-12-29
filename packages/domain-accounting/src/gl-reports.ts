import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { JournalRepo, type LedgerLine } from "./journal.ts";
import { TrialBalanceService } from "./trial-balance.ts";

export interface CarteaMareRow {
  cont: string;
  denumire: string;
  si_d: string;
  si_c: string;
  rulaj_d: string;
  rulaj_c: string;
  sf_d: string;
  sf_c: string;
  corespondenti_debit: string;
  corespondenti_credit: string;
}

export interface InventoryRegisterRow {
  clasa: string;
  cont: string;
  denumire: string;
  tip: string;
  valoare_contabila: string;
  valoare_inventar: string;
  diferenta: string;
}

/**
 * General Ledger Book (Cartea Mare),
 * Statutory Inventory Register (Registrul Inventar),
 * and multi-account / currency account ledger helpers.
 */
export class GlReportsService {
  private readonly tb: TrialBalanceService;
  private readonly journal: JournalRepo;

  constructor(private readonly db: DbHandle) {
    this.tb = new TrialBalanceService(db);
    this.journal = new JournalRepo(db);
  }

  /** Cartea Mare: per-synthetic-account period totals + counterpart accounts breakdown. */
  generalLedgerBook(fromDate: string, toDate: string): CarteaMareRow[] {
    const tb = this.tb.generate(fromDate, toDate, { syntheticOnly: true });
    const entries = this.journal.listEntries({ fromDate, toDate, onlyValidated: true });

    const debCorr = new Map<string, Set<string>>();
    const credCorr = new Map<string, Set<string>>();
    for (const e of entries) {
      const d = e.id_cont_d.split(".")[0]!;
      const c = e.id_cont_c.split(".")[0]!;
      if (!debCorr.has(d)) debCorr.set(d, new Set());
      debCorr.get(d)!.add(c);
      if (!credCorr.has(c)) credCorr.set(c, new Set());
      credCorr.get(c)!.add(d);
    }

    return tb.lines.map((l) => ({
      cont: l.cont,
      denumire: l.denumire,
      si_d: l.si_d,
      si_c: l.si_c,
      rulaj_d: Decimal.from(l.rp_d).add(l.rc_d).toFixed(2),
      rulaj_c: Decimal.from(l.rp_c).add(l.rc_c).toFixed(2),
      sf_d: l.sf_d,
      sf_c: l.sf_c,
      corespondenti_debit: [...(debCorr.get(l.cont) ?? [])].sort().join(", "),
      corespondenti_credit: [...(credCorr.get(l.cont) ?? [])].sort().join(", "),
    }));
  }

  /** Registrul Inventar: statutory year-end/as-of balance sheet register (Classes 1–5). */
  inventoryRegister(asOfDate: string): {
    asOfDate: string;
    rows: InventoryRegisterRow[];
    total_activ: string;
    total_pasiv: string;
  } {
    const yearStart = `${asOfDate.slice(0, 4)}-01-01`;
    const tb = this.tb.generate(yearStart, asOfDate, { syntheticOnly: false });
    const rows: InventoryRegisterRow[] = [];
    let totalActiv = Decimal.ZERO;
    let totalPasiv = Decimal.ZERO;

    const classNames: Record<string, string> = {
      "1": "Clasa 1 — Capitaluri, provizioane, împrumuturi",
      "2": "Clasa 2 — Active imobilizate",
      "3": "Clasa 3 — Stocuri și producție în curs",
      "4": "Clasa 4 — Conturi de terți",
      "5": "Clasa 5 — Conturi de trezorerie",
    };

    for (const l of tb.lines) {
      const cls = l.cont.slice(0, 1);
      if (!classNames[cls]) continue;
      const sfD = Decimal.from(l.sf_d);
      const sfC = Decimal.from(l.sf_c);
      const val = sfD.cmp(Decimal.ZERO) > 0 ? sfD : sfC;
      if (val.toMinorUnits(2) === 0) continue;
      if (sfD.cmp(Decimal.ZERO) > 0) totalActiv = totalActiv.add(sfD);
      else totalPasiv = totalPasiv.add(sfC);

      rows.push({
        clasa: classNames[cls]!,
        cont: l.cont,
        denumire: l.denumire,
        tip: sfD.cmp(Decimal.ZERO) > 0 ? "Activ (D)" : "Pasiv (C)",
        valoare_contabila: val.toFixed(2),
        valoare_inventar: val.toFixed(2),
        diferenta: "0.00",
      });
    }

    return {
      asOfDate,
      rows,
      total_activ: totalActiv.toFixed(2),
      total_pasiv: totalPasiv.toFixed(2),
    };
  }

  /** Multi-account batch ledger. */
  multiAccountLedger(
    accounts: string[],
    fromDate: string,
    toDate: string
  ): Array<{ cont: string; lines: LedgerLine[] }> {
    return accounts
      .map((c) => c.trim())
      .filter(Boolean)
      .map((cont) => ({
        cont,
        lines: this.journal.accountLedger(cont, fromDate, toDate),
      }));
  }

  /** Currency-filtered account ledger (fișă cont în valută). */
  currencyAccountLedger(cont: string, currency: string, fromDate: string, toDate: string): LedgerLine[] {
    const trimmed = cont.trim();
    const cur = currency.trim().toUpperCase();
    const prefix = `${trimmed}.%`;
    const rows = this.db
      .query<
        {
          id_nota: number;
          data: string;
          ndp: string;
          fel_d: string;
          explicatie: string;
          id_cont_d: string;
          id_cont_c: string;
          suma_val: string;
        },
        [string, string, string, string, string, string, string]
      >(
        `SELECT id_nota, data, ndp, fel_d, explicatie, id_cont_d, id_cont_c, suma_val
         FROM registru
         WHERE validat = 'V' AND data >= ? AND data <= ? AND UPPER(TRIM(cod_valuta)) = ?
           AND (id_cont_d = ? OR id_cont_d LIKE ? OR id_cont_c = ? OR id_cont_c LIKE ?)
         ORDER BY data, id_nota, _recno`
      )
      .all(fromDate, toDate, cur, trimmed, prefix, trimmed, prefix);

    let running = Decimal.ZERO;
    return rows.map((r) => {
      const isD = r.id_cont_d === trimmed || r.id_cont_d.startsWith(`${trimmed}.`);
      const isC = r.id_cont_c === trimmed || r.id_cont_c.startsWith(`${trimmed}.`);
      const amt = Decimal.from(r.suma_val || "0").round(2);
      const deb = isD ? amt : Decimal.ZERO;
      const cred = isC ? amt : Decimal.ZERO;
      running = running.add(deb).sub(cred);
      return {
        data: r.data,
        id_nota: r.id_nota,
        ndp: r.ndp,
        fel_d: r.fel_d,
        explicatie: `${r.explicatie} (${cur})`,
        corespondent: isD ? r.id_cont_c : r.id_cont_d,
        debit: deb.toFixed(2),
        credit: cred.toFixed(2),
        sold_d: running.cmp(Decimal.ZERO) > 0 ? running.toFixed(2) : "0.00",
        sold_c: running.cmp(Decimal.ZERO) < 0 ? Decimal.ZERO.sub(running).toFixed(2) : "0.00",
      };
    });
  }
}
