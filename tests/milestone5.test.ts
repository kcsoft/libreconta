import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Database } from "bun:sqlite";
import { WorkspaceManager } from "@libreconta/db";
import { TrialBalanceService } from "@libreconta/domain-accounting";
import {
  DEFAULT_RO_RATES_2026,
  PayrollService,
  calculatePayslip,
  generateD112Xml,
  generateRevisalXml,
} from "@libreconta/domain-payroll";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-m5-test-"));
let ws: WorkspaceManager;
let db: Database;

beforeAll(() => {
  ws = new WorkspaceManager(tmpRoot);
  ws.createCompany({ cod: "0001", nume: "SALARII DEMO SRL", cod_fiscal: "RO14399840" });
  db = ws.openCompany("0001");
});

afterAll(() => {
  ws.close();
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("@libreconta/domain-payroll — Milestone 5 Romanian Payroll, D112 & Revisal", () => {
  test("exact Romanian gross-to-net calculations (standard 10,000 RON + minimum wage 4,050 RON with 300 RON facility)", () => {
    const pStd = calculatePayslip({
      cod: "00001",
      nume: "Popescu",
      prenume: "Ion",
      cnp: "1800101221144",
      baseSalary: 10000,
      workingDaysInMonth: 21,
      workedDays: 21,
      advancePaid: 1000,
    });
    expect(pStd.brut).toBe(10000);
    expect(pStd.cas).toBe(2500);
    expect(pStd.cass).toBe(1000);
    expect(pStd.ded_pers).toBe(0);
    expect(pStd.impozit).toBe(650);
    expect(pStd.net).toBe(5850);
    expect(pStd.rest_plata).toBe(4850);
    expect(pStd.cam).toBe(225);

    const pMin = calculatePayslip(
      {
        cod: "00002",
        nume: "Ionescu",
        prenume: "Maria",
        cnp: "2850505221144",
        baseSalary: 4050,
        workingDaysInMonth: 21,
        workedDays: 21,
        dependentsCount: 0,
        isBaseFunction: true,
      },
      DEFAULT_RO_RATES_2026
    );
    expect(pMin.tax_free_deduction).toBe(300);
    expect(pMin.cas_base).toBe(3750);
    expect(pMin.cas).toBe(938);     // ROUND(3750 * 0.25)
    expect(pMin.cass).toBe(375);    // ROUND(3750 * 0.10)
    expect(pMin.ded_pers).toBe(810); // 20% * 4050
    expect(pMin.impozit).toBe(163); // ROUND((3750 - 938 - 375 - 810) * 0.10)
    expect(pMin.net).toBe(2574);    // 4050 - 938 - 375 - 163
    expect(pMin.cam).toBe(84);      // ROUND(3750 * 0.0225)
  });

  test("monthly payroll persists to calcule, posts balanced accounting note, and exports D112 + Revisal XML", () => {
    const payroll = new PayrollService(db);
    const tb = new TrialBalanceService(db);

    const run = payroll.runMonthlyPayroll(2026, 5, [
      {
        cod: "00001",
        nume: "Popescu",
        prenume: "Ion",
        cnp: "1800101221144",
        baseSalary: 10000,
        workingDaysInMonth: 21,
        workedDays: 16,
        vacationDays: 5,
      },
      {
        cod: "00002",
        nume: "Ionescu",
        prenume: "Maria",
        cnp: "2850505221144",
        baseSalary: 4050,
        workingDaysInMonth: 21,
        workedDays: 21,
      },
    ]);

    expect(run.payslips.length).toBe(2);
    expect(run.totals.brut).toBe(14050);

    const savedRows = db.query<{ c: number }, []>(`SELECT COUNT(*) as c FROM calcule WHERE id = 202605`).get()!;
    expect(savedRows.c).toBe(2);

    const bal = tb.generate("2026-05-01", "2026-05-31", { syntheticOnly: true });
    expect(bal.totals.balanced).toBe(true);
    const byCont = new Map(bal.lines.map((l) => [l.cont, l]));
    expect(byCont.get("641")?.sf_d).toBe("14050.00");
    expect(byCont.get("421")?.sf_c).toBe(`${run.totals.rest_plata}.00`);
    expect(byCont.get("436")?.sf_c).toBe(`${run.totals.cam}.00`);

    const employer = {
      cif: "RO14399840",
      den: "SALARII DEMO SRL",
      caen: "6201",
      adresa: "Bucuresti, Sector 1",
    };

    const d112 = generateD112Xml(employer, run);
    expect(d112).toContain(`luna_r="5" an_r="2026"`);
    expect(d112).toContain(`cnpAsig="1800101221144"`);
    expect(d112).toContain(`codOblig="480"`);

    const rev = generateRevisalXml(
      employer,
      [
        {
          cod_sal: "00001",
          cnp: "1800101221144",
          nume: "Popescu",
          prenume: "Ion",
          nr_contract: "CIM-001",
          data_contract: "2026-05-01",
          data_inceput: "2026-05-01",
          cor: "251202",
          salariu_brut: 10000,
        },
      ],
      db
    );
    expect(rev.xml).toContain(`NumarContract="CIM-001"`);
    const revLog = db.query<{ c: number }, [string]>(`SELECT COUNT(*) as c FROM revisal_ist WHERE messageid = ?`).get(rev.messageId)!;
    expect(revLog.c).toBe(1);
  });
});
