import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-phase6-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Phase 6 — Payroll Depth & REGES Online", () => {
  test("full Phase 6 RPC integration suite", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "p6"));
    try {
      ws.createCompany({
        cod: "0001",
        nume: "PHASE6 PAYROLL SRL",
        cod_fiscal: "RO14399840",
        localitate: "Bucuresti",
        judet: "B",
        caen: "6201",
      });
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("p6pass");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "p6pass" }),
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

      // Seed employee
      await call({
        type: "employee.create",
        payload: { cod: "S01", nume: "POPESCU", prenume: "ION", cn: "1800101221144", salar_brut: 10000 },
      });

      // 1. Employee groups (`sal_gr`) & Payroll config (`sal_conf`)
      await call({ type: "payroll.groups.save", payload: { cod: "DEV", denumire: "Dezvoltare", cont_chelt: "641" } });
      const groups = await call<Array<{ cod: string }>>({ type: "payroll.groups.list" });
      expect(groups.length).toBe(1);

      const cfg = await call<{ min_wage: number; meal_voucher_value: string }>({
        type: "payroll.config.save",
        payload: { min_wage: 4050, meal_voucher_value: "40.00" },
      });
      expect(cfg.min_wage).toBe(4050);

      // 2. Timesheet (`pontaj`) & Leaves (`sal_concedii` with Employer vs FNUASS split)
      const ts = await call<{ zile_lucrate: number }>({
        type: "payroll.timesheet.save",
        payload: {
          year: 2026,
          month: 3,
          emp_cod: "S01",
          zile_lucrate: 14,
          ore_lucrate: 112,
          ore_supl: 4,
          ore_noapte: 0,
          zile_co: 0,
          zile_cm: 7,
          zile_cfs: 0,
          observatii: "CM 7 zile",
        },
      });
      expect(ts.zile_lucrate).toBe(14);

      const cm = await call<{ suma_angajator: string; suma_fnuass: string }>({
        type: "payroll.leaves.create",
        payload: {
          emp_cod: "S01",
          tip: "CM",
          data_start: "2026-03-10",
          data_end: "2026-03-18",
          zile: 7,
          baza_zilnica: "400.00",
          procent_indemnizatie: "75",
          certificat_nr: "CM-12345",
        },
      });
      // 75% of 400 = 300/day -> 5 days employer = 1500.00, 2 days FNUASS = 600.00
      expect(cm.suma_angajator).toBe("1500.00");
      expect(cm.suma_fnuass).toBe("600.00");

      // 3. Bonuses, deductions, vouchers & per diems (`sal_sporuri_retineri`)
      const bn = await call<{ id: number; kind: string }>({
        type: "payroll.bonuses.save",
        payload: { emp_cod: "S01", kind: "SPOR", denumire: "Spor vechime", mod: "PROCENT", valoare: "10" },
      });
      expect(bn.kind).toBe("SPOR");

      // 4. Piece-rate (`sal_calcul`), Net<->Gross simulator (`sal_sim`), Bulk update (`sal_ch`)
      const piece = await call<{ total_gross: string }>({
        type: "payroll.pieceRate",
        payload: { units_produced: "100", rate_per_unit: "45.50", bonus_pct: "10" },
      });
      expect(piece.total_gross).toBe("5005.00");

      const sim = await call<{ brut: number; net: number }>({
        type: "payroll.simulate",
        payload: { direction: "NET_TO_GROSS", amount: 5850 },
      });
      expect(sim.net).toBe(5850);
      expect(sim.brut).toBe(10000);

      const bulk = await call<{ updated: number }>({
        type: "payroll.bulkUpdateSalaries",
        payload: { mode: "PERCENT", value: "10" },
      });
      expect(bulk.updated).toBe(1);

      // 5. Run monthly payroll, record payment (`sal_plata`), export bank card file (`sal_card`), income certificate (`sal_adeverinta`)
      await call({
        type: "payroll.run",
        payload: {
          year: 2026,
          month: 3,
          inputs: [{ cod: "S01", nume: "POPESCU", prenume: "ION", cnp: "1800101221144", baseSalary: 11000, workingDaysInMonth: 21, workedDays: 21 }],
        },
      });

      const pay = await call<{ id_nota: number; suma: string }>({
        type: "payroll.payments.record",
        payload: { year: 2026, month: 3, emp_cod: "S01", tip: "LICHIDARE", data: "2026-04-05", suma: "6435.00", iban: "RO49AAAA1B31007593840000" },
      });
      expect(pay.id_nota).toBeGreaterThan(0);

      const card = await call<{ filename: string; count: number; total: string }>({
        type: "payroll.exportCardFile",
        payload: { year: 2026, month: 3, bankFormat: "BT" },
      });
      expect(card.count).toBe(1);
      expect(card.filename).toBe("salarii_card_BT_2026_03.csv");

      const cert = await call<{ html: string; data: { emp_cod: string; months: unknown[] } }>({
        type: "payroll.incomeCertificateHtml",
        payload: { emp_cod: "S01" },
      });
      expect(cert.html).toContain("ADEVERINȚĂ DE VENIT");
      expect(cert.html).toContain("POPESCU ION");
      expect(cert.data.months.length).toBe(1);

      // 6. REGES Online (`sal_rev`, `sal_rev_init`, `sal_rev_msg`)
      await call({
        type: "reges.config.save",
        payload: { api_url: "https://reges.inspectiamuncii.ro/api/v1", cui_angajator: "RO14399840", token: "demo-token", auto_sync: 1 },
      });
      const regMsg = await call<{ id: number; status: string; payload_xml: string }>({
        type: "reges.submit",
        payload: { tip: "TRANSMITERE" },
      });
      expect(regMsg.status).toBe("TRANSMIS_LOCAL_QUEUE");
      expect(regMsg.payload_xml).toContain("1800101221144");
    } finally {
      ws.close();
    }
  });
});
