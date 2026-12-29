import type { DbHandle } from "@libreconta/db";
import { Decimal } from "@libreconta/shared";
import { JournalRepo, type PostJournalLine } from "./journal.ts";
import { PeriodLockService } from "./period-guard.ts";

export interface AlarmRow {
  id: number;
  titlu: string;
  categorie: "FISCAL" | "SCADENTA" | "CONTRACTE" | "GENERAL";
  data_scadenta: string;
  stare: "ACTIVA" | "REZOLVATA";
  observatii: string;
}

export interface SmtpConfigRow {
  id: number;
  host: string;
  port: number;
  secure: number;
  username: string;
  password: string;
  from_email: string;
  from_name: string;
}

export interface MailLogRow {
  id: number;
  sent_at: string;
  to_email: string;
  subject: string;
  status: string;
  error_msg: string;
}

export interface MigrationJobRow {
  id: number;
  created_at: string;
  source_path: string;
  mode: string;
  tables_imported: number;
  rows_imported: number;
  status: string;
  details: string;
}

export interface KpiDashboardResult {
  fromDate: string;
  toDate: string;
  revenue: string;
  expenses: string;
  net_profit: string;
  profit_margin_pct: string;
  cash_and_bank: string;
  receivables: string;
  payables: string;
  monthly_series: Array<{ month: string; revenue: number; expenses: number; profit: number }>;
}

/**
 * Phase 7 — Data Maintenance, Legacy Migration Jobs, Opening Balances & Generic Import/Export,
 * Management KPIs & Charts, Alarms/Memento, and SMTP Email Service.
 */
export class MaintenanceUtilitiesService {
  private readonly journal: JournalRepo;
  private readonly periodLock: PeriodLockService;

  constructor(private readonly db: DbHandle) {
    this.journal = new JournalRepo(db);
    this.periodLock = new PeriodLockService(db);
  }

  // --- 1. Database Maintenance (`rebuild`) ---
  runMaintenance(
    action: "integrity_check" | "reindex_vacuum" | "recalculate_balances" | "delete_closed_year",
    options?: { year?: number }
  ): { ok: boolean; action: string; summary: string; details?: Record<string, unknown> } {
    if (action === "integrity_check") {
      const check = this.db.query<{ integrity_check: string }, []>(`PRAGMA integrity_check`).all();
      const ok = check.length === 1 && check[0]!.integrity_check.toLowerCase() === "ok";
      const journalCount = this.db.query<{ c: number }, []>(`SELECT COUNT(*) AS c FROM registru`).get()?.c ?? 0;
      return {
        ok,
        action,
        summary: ok ? `Integritate SQLite OK (${journalCount} note în registru).` : `Probleme integritate: ${check.map((r) => r.integrity_check).join("; ")}`,
        details: { integrity: check, journalCount },
      };
    }

    if (action === "reindex_vacuum") {
      this.db.query(`REINDEX`).run();
      this.db.query(`VACUUM`).run();
      return { ok: true, action, summary: "REINDEX și VACUUM executate cu succes." };
    }

    if (action === "recalculate_balances") {
      const tx = this.db.transaction(() => {
        // Reconcile scaled minor-unit columns (`neachitat_bani`, `suma_bani`) from canonical decimal strings
        const purchFixed = this.db
          .query(
            `UPDATE intrari
             SET neachitat_bani = CAST(ROUND(CAST(COALESCE(neachitat, '0') AS REAL) * 100) AS INTEGER)
             WHERE COALESCE(neachitat_bani, 0) != CAST(ROUND(CAST(COALESCE(neachitat, '0') AS REAL) * 100) AS INTEGER)`
          )
          .run().changes;
        const salesFixed = this.db
          .query(
            `UPDATE iesiri
             SET neachitat_bani = CAST(ROUND(CAST(COALESCE(neachitat, '0') AS REAL) * 100) AS INTEGER)
             WHERE COALESCE(neachitat_bani, 0) != CAST(ROUND(CAST(COALESCE(neachitat, '0') AS REAL) * 100) AS INTEGER)`
          )
          .run().changes;
        const regFixed = this.db
          .query(
            `UPDATE registru
             SET suma_bani = CAST(ROUND(CAST(COALESCE(suma, '0') AS REAL) * 100) AS INTEGER)
             WHERE COALESCE(suma_bani, 0) != CAST(ROUND(CAST(COALESCE(suma, '0') AS REAL) * 100) AS INTEGER)`
          )
          .run().changes;
        return { purchFixed, salesFixed, regFixed };
      });
      const fixed = tx();
      const salesCount = this.db.query<{ c: number }, []>(`SELECT COUNT(*) AS c FROM iesiri`).get()?.c ?? 0;
      const purchCount = this.db.query<{ c: number }, []>(`SELECT COUNT(*) AS c FROM intrari`).get()?.c ?? 0;
      const stockCount = this.db.query<{ c: number }, []>(`SELECT COUNT(*) AS c FROM miscari`).get()?.c ?? 0;
      return {
        ok: true,
        action,
        summary: `Solduri și corelații verificate (${purchCount} intrări [${fixed.purchFixed} reglate], ${salesCount} ieșiri [${fixed.salesFixed} reglate], ${stockCount} mișcări stoc).`,
        details: { purchCount, salesCount, stockCount, ...fixed },
      };
    }

    // delete_closed_year
    const year = options?.year;
    if (!year || year >= new Date().getFullYear()) {
      throw new Error("Puteți șterge doar un an fiscal anterior anului curent.");
    }
    const prefix = `${year}-%`;
    const tx = this.db.transaction(() => {
      const regDel = this.db.query(`DELETE FROM registru WHERE data LIKE ?`).run(prefix).changes;
      const batchDel = this.db.query(`DELETE FROM journal_batches WHERE posted_date LIKE ?`).run(prefix).changes;
      const calcDel = this.db.query(`DELETE FROM calcule WHERE id >= ? AND id <= ?`).run(year * 100 + 1, year * 100 + 12).changes;
      return { regDel, batchDel, calcDel };
    });
    const res = tx();
    return {
      ok: true,
      action,
      summary: `Anul ${year} arhivat/șters (${res.regDel} note contabile, ${res.batchDel} loturi jurnal, ${res.calcDel} înregistrări state salarii).`,
      details: res,
    };
  }

  // --- 2. Opening Balance Import (`prel`) ---
  importOpeningBalances(input: {
    data: string;
    rows: Array<{ cont: string; debit?: string; credit?: string; explicatie?: string }>;
  }): { id_nota: number; lines_posted: number } {
    this.periodLock.assertDateOpen(input.data, "Opening balance import");
    const postings: PostJournalLine[] = [];
    for (const r of input.rows) {
      const cont = r.cont.trim();
      if (!cont) continue;
      const d = Decimal.from(r.debit || "0").round(2);
      const c = Decimal.from(r.credit || "0").round(2);
      if (d.toMinorUnits(2) > 0) {
        postings.push({
          data: input.data,
          cont_d: cont,
          cont_c: "891",
          suma: d.toFixed(2),
          explicatie: r.explicatie || `Preluare sold inițial debitor ${cont}`,
          ndp: "SOLD-INIT",
          fel_d: "SI",
          tip: "N",
        });
      }
      if (c.toMinorUnits(2) > 0) {
        postings.push({
          data: input.data,
          cont_d: "891",
          cont_c: cont,
          suma: c.toFixed(2),
          explicatie: r.explicatie || `Preluare sold inițial creditor ${cont}`,
          ndp: "SOLD-INIT",
          fel_d: "SI",
          tip: "N",
        });
      }
    }
    if (postings.length === 0) throw new Error("Nu există solduri nenule de preluat.");
    const idNota = this.journal.postSourceBatch({
      source_type: "MANUAL",
      source_id: `PREL-${input.data}-${Date.now()}`,
      posted_date: input.data,
      lines: postings,
    });
    return { id_nota: idNota, lines_posted: postings.length };
  }

  // --- 3. Generic CSV Import & Export (`import` / `export`) ---
  importGenericCsv(input: {
    target: "journal" | "customers" | "suppliers" | "items";
    csvText: string;
    defaultDate: string;
  }): { imported: number } {
    const lines = input.csvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (input.target === "customers" || input.target === "suppliers") {
      const tbl = input.target === "customers" ? "clienti" : "furnizori";
      const baseAcct = input.target === "customers" ? "4111" : "401";
      let imported = 0;
      const tx = this.db.transaction(() => {
        for (let i = 0; i < lines.length; i++) {
          const cols = lines[i]!.split(/[;,\t]/).map((s) => s.trim());
          if (cols.length < 2) continue;
          if (cols[0]!.toLowerCase().includes("cod") && cols[1]!.toLowerCase().includes("den")) continue;
          const cod = cols[0] || `IMP${Date.now() % 10000}${i}`;
          const den = cols[1]!;
          const cui = cols[2] || "";
          const iban = cols[3] || "";
          const exists = this.db.query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM ${tbl} WHERE cod = ?`).get(cod)?.c ?? 0;
          if (exists > 0) continue;
          const nextRec = (this.db.query<{ m: number | null }>(`SELECT MAX(_recno) as m FROM ${tbl}`).get()?.m ?? 0) + 1;
          this.db
            .query(
              `INSERT INTO ${tbl} (_recno, cod, denumire, cod_fiscal, cont_banca, analitic, tara, zs, is_tva)
               VALUES (?, ?, ?, ?, ?, ?, 'RO', 30, 1)`
            )
            .run(nextRec, cod, den, cui, iban, `${baseAcct}.${cod}`);
          imported++;
        }
      });
      tx();
      return { imported };
    }
    if (input.target === "items") {
      let imported = 0;
      const tx = this.db.transaction(() => {
        for (let i = 0; i < lines.length; i++) {
          const cols = lines[i]!.split(/[;,\t]/).map((s) => s.trim());
          if (cols.length < 2) continue;
          if (cols[0]!.toLowerCase().includes("cod") && cols[1]!.toLowerCase().includes("den")) continue;
          const cod = cols[0] || `ART${Date.now() % 10000}${i}`;
          const den = cols[1]!;
          const um = cols[2] || "BUC";
          const tva = cols[3] || "21.00";
          const pret = cols[4] || "0.00";
          const exists = this.db.query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM articole WHERE cod = ?`).get(cod)?.c ?? 0;
          if (exists > 0) continue;
          const nextRec = (this.db.query<{ m: number | null }>(`SELECT MAX(_recno) as m FROM articole`).get()?.m ?? 0) + 1;
          const gross = Decimal.from(pret).mul(Decimal.from("100").add(tva)).div("100", 2).toFixed(2);
          this.db
            .query(
              `INSERT INTO articole (_recno, cod, denumire, um, tva, pret_vanz, pret_v_tva, tip, den_tip)
               VALUES (?, ?, ?, ?, ?, ?, ?, '01', 'Marfa')`
            )
            .run(nextRec, cod, den, um, tva, pret, gross);
          imported++;
        }
      });
      tx();
      return { imported };
    }
    this.periodLock.assertDateOpen(input.defaultDate, "Generic CSV import");
    const postings: PostJournalLine[] = [];
    for (let i = 0; i < lines.length; i++) {
      const cols = lines[i]!.split(/[;,\t]/).map((s) => s.trim());
      if (cols.length < 4) continue;
      if (cols[0]!.toLowerCase().includes("data") && isNaN(Number(cols[3]))) continue;
      const amt = Decimal.from(cols[3]!.replace(",", ".")).round(2);
      if (amt.toMinorUnits(2) <= 0) continue;
      postings.push({
        data: cols[0] || input.defaultDate,
        cont_d: cols[1]!,
        cont_c: cols[2]!,
        suma: amt.toFixed(2),
        explicatie: cols[4] || `Import CSV linia ${i + 1}`,
        ndp: cols[5] || `IMP-${i + 1}`,
        fel_d: "IMP",
        tip: "N",
      });
    }
    if (postings.length > 0) {
      this.journal.postSourceBatch({
        source_type: "MANUAL",
        source_id: `IMP-CSV-${Date.now()}`,
        posted_date: input.defaultDate,
        lines: postings,
      });
    }
    return { imported: postings.length };
  }

  exportTableCsv(target: "accounts" | "customers" | "suppliers" | "items" | "journal" | "purchases" | "sales"): {
    filename: string;
    csv: string;
    rowCount: number;
  } {
    const tableMap: Record<typeof target, string> = {
      accounts: "plan_c",
      customers: "clienti",
      suppliers: "furnizor",
      items: "articole",
      journal: "registru",
      purchases: "intrari",
      sales: "iesiri",
    };
    const tbl = tableMap[target];
    if (!tbl) {
      throw new Error(`Invalid export target: '${String(target)}'`);
    }
    const rows = this.db.query<Record<string, unknown>, []>(`SELECT * FROM ${tbl} LIMIT 5000`).all();
    if (rows.length === 0) {
      return { filename: `${target}.csv`, csv: "", rowCount: 0 };
    }
    const headers = Object.keys(rows[0]!);
    const esc = (v: unknown) => {
      const s = String(v ?? "");
      return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csvLines = [headers.join(";"), ...rows.map((r) => headers.map((h) => esc(r[h])).join(";"))];
    return { filename: `${target}_export.csv`, csv: csvLines.join("\n"), rowCount: rows.length };
  }

  // --- 4. Management KPIs & Monthly Chart Series (`indicatori` / `grafic`) ---
  computeKpis(fromDate: string, toDate: string): KpiDashboardResult {
    const entries = this.db
      .query<{ data: string; cont_d: string; cont_c: string; suma: string }, [string, string]>(
        `SELECT data, cont_d, cont_c, suma FROM registru WHERE data >= ? AND data <= ?`
      )
      .all(fromDate, toDate);

    let rev = Decimal.ZERO;
    let exp = Decimal.ZERO;
    let cash = Decimal.ZERO;
    let rec = Decimal.ZERO;
    let pay = Decimal.ZERO;
    const byMonth = new Map<string, { rev: Decimal; exp: Decimal }>();

    for (const e of entries) {
      const amt = Decimal.from(e.suma || "0");
      const ym = e.data.slice(0, 7);
      if (!byMonth.has(ym)) byMonth.set(ym, { rev: Decimal.ZERO, exp: Decimal.ZERO });
      const bucket = byMonth.get(ym)!;

      // Exclude 121 closing entries from revenue/expense KPIs
      if (e.cont_c.startsWith("7") && !e.cont_d.startsWith("121")) {
        rev = rev.add(amt);
        bucket.rev = bucket.rev.add(amt);
      }
      if (e.cont_d.startsWith("6") && !e.cont_c.startsWith("121")) {
        exp = exp.add(amt);
        bucket.exp = bucket.exp.add(amt);
      }
      if (e.cont_d.startsWith("512") || e.cont_d.startsWith("531")) cash = cash.add(amt);
      if (e.cont_c.startsWith("512") || e.cont_c.startsWith("531")) cash = cash.sub(amt);
      if (e.cont_d.startsWith("411")) rec = rec.add(amt);
      if (e.cont_c.startsWith("411")) rec = rec.sub(amt);
      if (e.cont_c.startsWith("401")) pay = pay.add(amt);
      if (e.cont_d.startsWith("401")) pay = pay.sub(amt);
    }

    const profit = rev.sub(exp);
    const margin = rev.toMinorUnits(2) > 0 ? profit.mul("100").div(rev, 2) : Decimal.ZERO;
    const monthly_series = Array.from(byMonth.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, v]) => ({
        month,
        revenue: Number(v.rev.round(2).toFixed(2)),
        expenses: Number(v.exp.round(2).toFixed(2)),
        profit: Number(v.rev.sub(v.exp).round(2).toFixed(2)),
      }));

    return {
      fromDate,
      toDate,
      revenue: rev.round(2).toFixed(2),
      expenses: exp.round(2).toFixed(2),
      net_profit: profit.round(2).toFixed(2),
      profit_margin_pct: margin.round(2).toFixed(2),
      cash_and_bank: cash.round(2).toFixed(2),
      receivables: rec.round(2).toFixed(2),
      payables: pay.round(2).toFixed(2),
      monthly_series,
    };
  }

  // --- 5. Alarms & Memento (`alarme`) ---
  listAlarms(): AlarmRow[] {
    return this.db.query<AlarmRow, []>(`SELECT * FROM alarme ORDER BY stare ASC, data_scadenta ASC`).all();
  }

  createAlarm(input: Omit<AlarmRow, "id" | "stare">): AlarmRow {
    const res = this.db
      .query(`INSERT INTO alarme (titlu, categorie, data_scadenta, stare, observatii) VALUES (?, ?, ?, 'ACTIVA', ?)`)
      .run(input.titlu.trim(), input.categorie, input.data_scadenta, input.observatii || "");
    return this.db.query<AlarmRow, [number]>(`SELECT * FROM alarme WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  resolveAlarm(id: number): AlarmRow {
    this.db.query(`UPDATE alarme SET stare = 'REZOLVATA' WHERE id = ?`).run(id);
    return this.db.query<AlarmRow, [number]>(`SELECT * FROM alarme WHERE id = ?`).get(id)!;
  }

  deleteAlarm(id: number): { deleted: boolean } {
    return { deleted: this.db.query(`DELETE FROM alarme WHERE id = ?`).run(id).changes > 0 };
  }

  /** Automatically generate deduplicated alarms from due invoices, ANAF 25th filing deadlines, expiring stock lots & ending leaves. */
  generateAutomaticAlarms(asOfDate?: string): { created: number; alarms: AlarmRow[] } {
    const today = asOfDate?.trim() || new Date().toISOString().slice(0, 10);
    const addDaysIso = (iso: string, days: number) => {
      const dt = new Date(`${iso}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() + days);
      return dt.toISOString().slice(0, 10);
    };
    const in7Days = addDaysIso(today, 7);
    const in30Days = addDaysIso(today, 30);

    const candidates: Array<{ titlu: string; categorie: AlarmRow["categorie"]; data_scadenta: string; observatii: string }> = [];

    // 1. Monthly 25th ANAF statutory filing deadline
    const ym = today.slice(0, 7);
    candidates.push({
      titlu: `Termen declarații ANAF D300 / D394 / D112 (${ym})`,
      categorie: "FISCAL",
      data_scadenta: `${ym}-25`,
      observatii: "Depunere și plată obligații lunare până pe 25.",
    });

    // 2. Overdue / upcoming supplier & customer invoices
    try {
      const duePurch = this.db
        .query<{ nr_intrare: string; denumire: string; scadent: string; neachitat: string }, [string]>(
          `SELECT nr_intrare, denumire, scadent, neachitat FROM intrari WHERE validat = 'V' AND CAST(neachitat AS REAL) > 0 AND scadent <= ? ORDER BY scadent LIMIT 25`
        )
        .all(in7Days);
      for (const p of duePurch) {
        candidates.push({
          titlu: `Scadență plată furnizor ${p.nr_intrare} — ${p.denumire}`,
          categorie: "SCADENTA",
          data_scadenta: p.scadent || today,
          observatii: `Rest de plată: ${p.neachitat} RON`,
        });
      }
      const dueSales = this.db
        .query<{ nr_iesire: string; denumire: string; scadent: string; neachitat: string }, [string]>(
          `SELECT nr_iesire, denumire, scadent, neachitat FROM iesiri WHERE validat = 'V' AND CAST(neachitat AS REAL) > 0 AND scadent <= ? ORDER BY scadent LIMIT 25`
        )
        .all(in7Days);
      for (const s of dueSales) {
        candidates.push({
          titlu: `Scadență încasare client ${s.nr_iesire} — ${s.denumire}`,
          categorie: "SCADENTA",
          data_scadenta: s.scadent || today,
          observatii: `Rest de încasat: ${s.neachitat} RON`,
        });
      }
    } catch {
      // ignore
    }

    // 3. Expiring stock lots (`stock_serials`)
    try {
      const expLots = this.db
        .query<{ cod_art: string; lot: string; serial_no: string; data_expirare: string }, [string]>(
          `SELECT cod_art, lot, serial_no, data_expirare FROM stock_serials WHERE status = 'IN_STOC' AND data_expirare <> '' AND data_expirare <= ? LIMIT 25`
        )
        .all(in30Days);
      for (const l of expLots) {
        candidates.push({
          titlu: `Expirare lot ${l.cod_art} (${l.lot || l.serial_no})`,
          categorie: "GENERAL",
          data_scadenta: l.data_expirare,
          observatii: `Serie ${l.serial_no} expiră la ${l.data_expirare}`,
        });
      }
    } catch {
      // ignore
    }

    // 4. Ending medical / maternity leaves (`sal_concedii`)
    try {
      const leaves = this.db
        .query<{ emp_cod: string; tip: string; data_end: string; certificat_nr: string }, [string, string]>(
          `SELECT emp_cod, tip, data_end, certificat_nr FROM sal_concedii WHERE data_end >= ? AND data_end <= ? LIMIT 25`
        )
        .all(today, in7Days);
      for (const lv of leaves) {
        candidates.push({
          titlu: `Finalizare concediu ${lv.tip} salariat ${lv.emp_cod}`,
          categorie: "CONTRACTE",
          data_scadenta: lv.data_end,
          observatii: lv.certificat_nr ? `Certificat ${lv.certificat_nr}` : "",
        });
      }
    } catch {
      // ignore
    }

    let created = 0;
    for (const c of candidates) {
      const exists =
        this.db
          .query<{ id: number }, [string, string]>(
            `SELECT id FROM alarme WHERE titlu = ? AND data_scadenta = ? LIMIT 1`
          )
          .get(c.titlu, c.data_scadenta) ?? null;
      if (!exists) {
        this.createAlarm(c);
        created++;
      }
    }
    return { created, alarms: this.listAlarms() };
  }

  updateMailLogStatus(id: number, status: string, errorMsg: string): MailLogRow {
    this.db.query(`UPDATE mail_log SET status = ?, error_msg = ? WHERE id = ?`).run(status, errorMsg, id);
    return this.db.query<MailLogRow, [number]>(`SELECT * FROM mail_log WHERE id = ?`).get(id)!;
  }

  // --- 6. SMTP Mail Config & Log (`mail`) ---
  getSmtpConfig(): SmtpConfigRow {
    return (
      this.db.query<SmtpConfigRow, []>(`SELECT * FROM smtp_config WHERE id = 1`).get() ?? {
        id: 1,
        host: "",
        port: 587,
        secure: 0,
        username: "",
        password: "",
        from_email: "",
        from_name: "LibreConta",
      }
    );
  }

  saveSmtpConfig(cfg: Partial<SmtpConfigRow>): SmtpConfigRow {
    const cur = this.getSmtpConfig();
    const next = { ...cur, ...cfg, id: 1 };
    this.db
      .query(
        `INSERT INTO smtp_config (id, host, port, secure, username, password, from_email, from_name) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET host=excluded.host, port=excluded.port, secure=excluded.secure, username=excluded.username, password=excluded.password, from_email=excluded.from_email, from_name=excluded.from_name`
      )
      .run(next.host, next.port, next.secure ? 1 : 0, next.username, next.password, next.from_email, next.from_name);
    return this.getSmtpConfig();
  }

  listMailLog(): MailLogRow[] {
    return this.db.query<MailLogRow, []>(`SELECT * FROM mail_log ORDER BY id DESC LIMIT 100`).all();
  }

  queueEmail(input: { to_email: string; subject: string; body: string }): MailLogRow {
    const cfg = this.getSmtpConfig();
    const status = cfg.host ? "QUEUED_SMTP" : "SIMULAT_FARA_SMTP";
    const msg = cfg.host
      ? `Pregătit pentru expediere via ${cfg.host}:${cfg.port} către ${input.to_email}`
      : "Server SMTP neconfigurat; mesaj înregistrat în jurnalul local.";
    const res = this.db
      .query(`INSERT INTO mail_log (to_email, subject, status, error_msg) VALUES (?, ?, ?, ?)`)
      .run(input.to_email.trim(), input.subject.trim(), status, msg);
    return this.db.query<MailLogRow, [number]>(`SELECT * FROM mail_log WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  // --- 7. Legacy SAGA Migration Wizard Log (`transfer_lg`) ---
  listMigrationJobs(): MigrationJobRow[] {
    return this.db.query<MigrationJobRow, []>(`SELECT * FROM migration_jobs ORDER BY id DESC LIMIT 50`).all();
  }

  recordMigrationJob(input: {
    source_path: string;
    mode?: string;
    tables_imported: number;
    rows_imported: number;
    status: string;
    details: string;
  }): MigrationJobRow {
    const res = this.db
      .query(`INSERT INTO migration_jobs (source_path, mode, tables_imported, rows_imported, status, details) VALUES (?, ?, ?, ?, ?, ?)`)
      .run(input.source_path, input.mode || "DBF_IMPORT", input.tables_imported, input.rows_imported, input.status, input.details);
    return this.db.query<MigrationJobRow, [number]>(`SELECT * FROM migration_jobs WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }
}
