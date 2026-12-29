import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";

export interface TrialBalanceLine {
  cont: string;
  denumire: string;
  tip: string;
  si_d: string;
  si_c: string;
  rp_d: string;
  rp_c: string;
  rc_d: string;
  rc_c: string;
  ts_d: string;
  ts_c: string;
  sf_d: string;
  sf_c: string;
}

export interface TrialBalanceReport {
  fromDate: string;
  toDate: string;
  syntheticOnly: boolean;
  lines: TrialBalanceLine[];
  totals: {
    si_d: string;
    si_c: string;
    rp_d: string;
    rp_c: string;
    rc_d: string;
    rc_c: string;
    ts_d: string;
    ts_c: string;
    sf_d: string;
    sf_c: string;
    balanced: boolean;
  };
}

interface AccAccumBani {
  cont: string;
  denumire: string;
  tip: string;
  si_d: number;
  si_c: number;
  rp_d: number;
  rp_c: number;
  rc_d: number;
  rc_c: number;
}

const fmt = (bani: number): string => Decimal.fromMinorUnits(bani, 2).toFixed(2);

/**
 * High-performance SQL-aggregated Trial Balance.
 * Sums 64-bit integer `suma_bani` directly inside SQLite C (`GROUP BY` account),
 * avoiding hydrating hundreds of thousands of `registru` rows into JS memory.
 */
export class TrialBalanceService {
  constructor(private readonly db: DbHandle) {}

  generate(
    fromDate: string,
    toDate: string,
    options?: { syntheticOnly?: boolean; currency?: string; accountPrefix?: string }
  ): TrialBalanceReport {
    const syntheticOnly = Boolean(options?.syntheticOnly);
    const currency = options?.currency?.trim().toUpperCase() || "";
    const accountPrefix = options?.accountPrefix?.trim() || "";
    const yearStart = `${fromDate.slice(0, 4)}-01-01`;
    const normalize = (c: string) => (syntheticOnly ? c.split(".")[0]! : c);

    const accounts = this.db
      .query<{ cont: string; denumire: string; tip: string; deb_init_bani: number; cred_init_bani: number }>(
        `SELECT cont, denumire, tip, COALESCE(deb_init_bani, 0) as deb_init_bani, COALESCE(cred_init_bani, 0) as cred_init_bani
         FROM conturi ORDER BY cont`
      )
      .all();

    const map = new Map<string, AccAccumBani>();
    const getOrCreate = (rawCont: string): AccAccumBani => {
      const key = normalize(rawCont.trim());
      let acc = map.get(key);
      if (!acc) {
        acc = { cont: key, denumire: "", tip: "B", si_d: 0, si_c: 0, rp_d: 0, rp_c: 0, rc_d: 0, rc_c: 0 };
        map.set(key, acc);
      }
      return acc;
    };

    for (const a of accounts) {
      const acc = getOrCreate(a.cont);
      if (!acc.denumire || a.cont === acc.cont) {
        acc.denumire = a.denumire;
        acc.tip = a.tip;
      }
      acc.si_d += a.deb_init_bani;
      acc.si_c += a.cred_init_bani;
    }

    // Native SQLite C aggregation over indexed integer `suma_bani`!
    const curClause = currency ? " AND UPPER(TRIM(cod_valuta)) = ?" : "";
    const amtCol = currency ? "suma_val_bani" : "suma_bani";
    const curParams = currency ? [currency] : [];

    const debitSums = this.db
      .query<{ cont: string; rp: number; rc: number }, string[]>(
        `SELECT TRIM(id_cont_d) as cont,
                COALESCE(SUM(CASE WHEN data < ? THEN ${amtCol} ELSE 0 END), 0) as rp,
                COALESCE(SUM(CASE WHEN data >= ? THEN ${amtCol} ELSE 0 END), 0) as rc
         FROM registru
         WHERE validat = 'V' AND data >= ? AND data <= ? AND TRIM(id_cont_d) != ''${curClause}
         GROUP BY TRIM(id_cont_d)`
      )
      .all(fromDate, fromDate, yearStart, toDate, ...curParams);

    for (const d of debitSums) {
      const acc = getOrCreate(d.cont);
      acc.rp_d += d.rp;
      acc.rc_d += d.rc;
    }

    const creditSums = this.db
      .query<{ cont: string; rp: number; rc: number }, string[]>(
        `SELECT TRIM(id_cont_c) as cont,
                COALESCE(SUM(CASE WHEN data < ? THEN ${amtCol} ELSE 0 END), 0) as rp,
                COALESCE(SUM(CASE WHEN data >= ? THEN ${amtCol} ELSE 0 END), 0) as rc
         FROM registru
         WHERE validat = 'V' AND data >= ? AND data <= ? AND TRIM(id_cont_c) != ''${curClause}
         GROUP BY TRIM(id_cont_c)`
      )
      .all(fromDate, fromDate, yearStart, toDate, ...curParams);

    for (const c of creditSums) {
      const acc = getOrCreate(c.cont);
      acc.rp_c += c.rp;
      acc.rc_c += c.rc;
    }

    const lines: TrialBalanceLine[] = [];
    let t_si_d = 0, t_si_c = 0;
    let t_rp_d = 0, t_rp_c = 0;
    let t_rc_d = 0, t_rc_c = 0;
    let t_ts_d = 0, t_ts_c = 0;
    let t_sf_d = 0, t_sf_c = 0;

    for (const acc of [...map.values()].sort((a, b) => a.cont.localeCompare(b.cont))) {
      if (accountPrefix && !acc.cont.startsWith(accountPrefix)) continue;
      if (currency) {
        acc.si_d = 0;
        acc.si_c = 0;
      }
      const ts_d = acc.si_d + acc.rp_d + acc.rc_d;
      const ts_c = acc.si_c + acc.rp_c + acc.rc_c;
      if (ts_d === 0 && ts_c === 0) continue;

      const diff = ts_d - ts_c;
      const sf_d = diff > 0 ? diff : 0;
      const sf_c = diff < 0 ? -diff : 0;

      t_si_d += acc.si_d; t_si_c += acc.si_c;
      t_rp_d += acc.rp_d; t_rp_c += acc.rp_c;
      t_rc_d += acc.rc_d; t_rc_c += acc.rc_c;
      t_ts_d += ts_d;     t_ts_c += ts_c;
      t_sf_d += sf_d;     t_sf_c += sf_c;

      lines.push({
        cont: acc.cont,
        denumire: acc.denumire,
        tip: acc.tip,
        si_d: fmt(acc.si_d),
        si_c: fmt(acc.si_c),
        rp_d: fmt(acc.rp_d),
        rp_c: fmt(acc.rp_c),
        rc_d: fmt(acc.rc_d),
        rc_c: fmt(acc.rc_c),
        ts_d: fmt(ts_d),
        ts_c: fmt(ts_c),
        sf_d: fmt(sf_d),
        sf_c: fmt(sf_c),
      });
    }

    const balanced =
      t_si_d === t_si_c &&
      t_rp_d === t_rp_c &&
      t_rc_d === t_rc_c &&
      t_ts_d === t_ts_c &&
      t_sf_d === t_sf_c;

    return {
      fromDate,
      toDate,
      syntheticOnly,
      lines,
      totals: {
        si_d: fmt(t_si_d),
        si_c: fmt(t_si_c),
        rp_d: fmt(t_rp_d),
        rp_c: fmt(t_rp_c),
        rc_d: fmt(t_rc_d),
        rc_c: fmt(t_rc_c),
        ts_d: fmt(t_ts_d),
        ts_c: fmt(t_ts_c),
        sf_d: fmt(t_sf_d),
        sf_c: fmt(t_sf_c),
        balanced,
      },
    };
  }

  /** Comparative Trial Balance between two periods (variance on ending net balance). */
  compare(
    fromA: string,
    toA: string,
    fromB: string,
    toB: string,
    syntheticOnly = true
  ): Array<{
    cont: string;
    denumire: string;
    sold_a: string;
    sold_b: string;
    variatie: string;
  }> {
    const a = this.generate(fromA, toA, { syntheticOnly });
    const b = this.generate(fromB, toB, { syntheticOnly });
    const mapA = new Map(a.lines.map((l) => [l.cont, l]));
    const mapB = new Map(b.lines.map((l) => [l.cont, l]));
    const keys = [...new Set([...mapA.keys(), ...mapB.keys()])].sort((x, y) => x.localeCompare(y));
    return keys.map((cont) => {
      const la = mapA.get(cont);
      const lb = mapB.get(cont);
      const netA = la ? Decimal.from(la.sf_d).sub(la.sf_c) : Decimal.ZERO;
      const netB = lb ? Decimal.from(lb.sf_d).sub(lb.sf_c) : Decimal.ZERO;
      return {
        cont,
        denumire: lb?.denumire || la?.denumire || "",
        sold_a: netA.toFixed(2),
        sold_b: netB.toFixed(2),
        variatie: netB.sub(netA).toFixed(2),
      };
    });
  }
}
