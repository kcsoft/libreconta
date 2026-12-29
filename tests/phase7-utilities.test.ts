import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-phase7-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Phase 7 — Data Maintenance, Migrations, KPIs, Alarms & SMTP", () => {
  test("full Phase 7 RPC integration suite", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "p7"));
    try {
      ws.createCompany({
        cod: "0001",
        nume: "PHASE7 UTILS SRL",
        cod_fiscal: "RO14399840",
        localitate: "Bucuresti",
        judet: "B",
        caen: "6201",
      });
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("p7pass");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "p7pass" }),
        })
      );
      const { token } = (await loginRes.json()) as { token: string };

      const call = async <T = any>(command: unknown): Promise<T> => {
        const res = await rpc.handleRequest(
          new Request("http://127.0.0.1/rpc", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ companyCod: "0001", command }),
          })
        );
        const body = (await res.json()) as { ok: boolean; data?: T; error?: string };
        if (!body.ok) {
          throw new Error(`RPC failed (${(command as { type: string }).type}): ${body.error}`);
        }
        return body.data as T;
      };

      // 1. Opening balances import (`prel` via 891)
      const ob = await call<{ id_nota: number; lines_posted: number }>({
        type: "maintenance.importOpeningBalances",
        payload: {
          data: "2026-01-01",
          rows: [
            { cont: "5121", debit: "25000.00" },
            { cont: "1012", credit: "25000.00" },
          ],
        },
      });
      expect(ob.lines_posted).toBe(2);

      // 2. Generic CSV import (`import`) & CSV export (`export`)
      const imp = await call<{ imported: number }>({
        type: "maintenance.importCsv",
        payload: {
          target: "journal",
          defaultDate: "2026-02-10",
          csvText: "data;cont_d;cont_c;suma;explicatie;nr\n2026-02-10;4111;704;10000.00;Venit servicii;F1\n2026-02-12;628;401;3000.00;Cheltuieli terti;F2",
        },
      });
      expect(imp.imported).toBe(2);

      const exp = await call<{ filename: string; rowCount: number; csv: string }>({
        type: "maintenance.exportCsv",
        payload: { target: "journal" },
      });
      expect(exp.rowCount).toBeGreaterThanOrEqual(4);
      expect(exp.csv).toContain("704");

      // 3. Management KPIs & Monthly Chart (`indicatori` / `grafic`)
      const kpi = await call<{ revenue: string; expenses: string; net_profit: string; cash_and_bank: string; monthly_series: unknown[] }>({
        type: "dashboard.kpis",
        payload: { fromDate: "2026-01-01", toDate: "2026-12-31" },
      });
      expect(kpi.revenue).toBe("10000.00");
      expect(kpi.expenses).toBe("3000.00");
      expect(kpi.net_profit).toBe("7000.00");
      expect(kpi.cash_and_bank).toBe("25000.00");
      expect(kpi.monthly_series.length).toBeGreaterThanOrEqual(1);

      // 4. DB Maintenance (`rebuild`: integrity_check, reindex_vacuum, recalculate_balances, delete_closed_year)
      const ic = await call<{ ok: boolean }>({ type: "maintenance.run", payload: { action: "integrity_check" } });
      expect(ic.ok).toBe(true);
      const rv = await call<{ ok: boolean }>({ type: "maintenance.run", payload: { action: "reindex_vacuum" } });
      expect(rv.ok).toBe(true);
      const rb = await call<{ ok: boolean }>({ type: "maintenance.run", payload: { action: "recalculate_balances" } });
      expect(rb.ok).toBe(true);
      const dy = await call<{ ok: boolean }>({ type: "maintenance.run", payload: { action: "delete_closed_year", year: 2020 } });
      expect(dy.ok).toBe(true);

      // 5. Alarms (`alarme`)
      const al = await call<{ id: number; stare: string }>({
        type: "alarms.create",
        payload: { titlu: "Depunere D300", categorie: "FISCAL", data_scadenta: "2026-03-25", observatii: "Termen 25" },
      });
      expect(al.stare).toBe("ACTIVA");
      const resAl = await call<{ stare: string }>({ type: "alarms.resolve", payload: { id: al.id } });
      expect(resAl.stare).toBe("REZOLVATA");

      // 6. SMTP config & mail queue (`mail`)
      await call({
        type: "mail.config.save",
        payload: { host: "smtp.example.ro", port: 587, username: "facturi@example.ro", from_email: "facturi@example.ro" },
      });
      const mail = await call<{ id: number; status: string }>({
        type: "mail.send",
        payload: { to_email: "client@example.ro", subject: "Factura F1", body: "Atasam factura F1." },
      });
      expect(mail.status).toBe("QUEUED_SMTP");

      // 7. Legacy SAGA Migration Wizard (`transfer_lg`)
      const mig = await call<{ id: number; status: string }>({
        type: "migration.runWizard",
        payload: { source_path: "/legacy/saga/0001", dry_run: true },
      });
      expect(mig.status).toBe("VALIDAT_DRY_RUN");
    } finally {
      ws.close();
    }
  });
});
