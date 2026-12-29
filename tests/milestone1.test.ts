import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Decimal, decodeCp1250, isValidCnp, isValidCui, isValidIban } from "@libreconta/shared";
import { AuthService, WorkspaceManager } from "@libreconta/db";
import { importDbfDirectory } from "@libreconta/dbf-import";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-m1-test-"));
afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("@libreconta/shared", () => {
  test("Decimal exact accounting arithmetic and VFP HALF_UP rounding", () => {
    expect(Decimal.from("0.1").add("0.2").toFixed(2)).toBe("0.30");
    expect(Decimal.from("100.00").mul("0.19").toFixed(2)).toBe("19.00");
    expect(Decimal.from("1.005").round(2).toFixed(2)).toBe("1.01");
    expect(Decimal.from("-1.005").round(2).toFixed(2)).toBe("-1.01");
    expect(Decimal.from("100").div("3", 2).toFixed(2)).toBe("33.33");
  });

  test("Windows-1250 decoding with Romanian diacritics", () => {
    // 0xE3=ă, 0xE2=â, 0xEE=î, 0xBA=ş, 0xFE=ţ
    const bytes = new Uint8Array([0x53, 0x61, 0x67, 0xe3, 0x20, 0xba, 0xfe]);
    expect(decodeCp1250(bytes, false)).toBe("Sagă şţ");
    expect(decodeCp1250(bytes, true)).toBe("Sagă șț");
  });

  test("Romanian CUI, CNP, and IBAN validators", () => {
    expect(isValidCui("RO14399840")).toBe(true); // valid RO CUI (Dante International / eMAG)
    expect(isValidCui("14399840")).toBe(true);
    expect(isValidCui("14399841")).toBe(false);
    expect(isValidCnp("1800101221144")).toBe(true);
    expect(isValidCnp("1800101221145")).toBe(false);
    expect(isValidIban("RO49AAAA1B31007593840000")).toBe(true);
    expect(isValidIban("RO49AAAA1B31007593840001")).toBe(false);
  });
});

describe("@libreconta/db — WorkspaceManager & AuthService", () => {
  test("multi-company workspace, ATTACH isolation, backup, and RBAC", () => {
    const ws = new WorkspaceManager(join(tmpRoot, "ws1"));
    const auth = new AuthService(ws.configDb);

    const admin = auth.ensureDefaultAdmin("secret123");
    expect(admin.tip).toBe("Admin");
    expect(auth.authenticate("admin", "secret123")?.cod).toBe("0001");
    expect(auth.authenticate("admin", "wrong")).toBeNull();

    // Legacy '#'-padded password auto-upgrade
    ws.configDb
      .query(`INSERT INTO oameni (cod, utilizator, legacy_parola, tip, drs) VALUES ('0002', 'CONTABIL', 'pass1###############', 'Utilizator', 0)`)
      .run();
    const contabil = auth.authenticate("CONTABIL", "pass1");
    expect(contabil).not.toBeNull();
    expect(auth.hasPermission(contabil!, "dra")).toBe(true);
    expect(auth.hasPermission(contabil!, "drs")).toBe(false);

    const c1 = ws.createCompany({ cod: "0001", nume: "ACME SRL", cod_fiscal: "RO14399840" });
    const c2 = ws.createCompany({ cod: "0002", nume: "BETA SRL" });
    expect(ws.listCompanies().length).toBe(2);

    expect(auth.canAccessCompany(admin, c1.cod)).toBe(true);
    expect(auth.canAccessCompany(contabil!, c1.cod)).toBe(false);
    auth.grantCompanyAccess(contabil!.cod, c1.cod);
    expect(auth.canAccessCompany(contabil!, c1.cod)).toBe(true);
    expect(auth.canAccessCompany(contabil!, c2.cod)).toBe(false);

    const db = ws.openCompany(c1.cod);
    const attached = db.query<{ name: string }, []>(`PRAGMA database_list`).all().map((r) => r.name);
    expect(attached).toContain("main");
    expect(attached).toContain("cfg");
    expect(attached).toContain("ref");

    const cfgRow = db.query<{ nume: string }, [string]>(`SELECT nume FROM cfg.firme WHERE cod = ?`).get("0001");
    expect(cfgRow?.nume).toBe("ACME SRL");

    const backupPath = ws.backupCompany(c1.cod);
    expect(existsSync(backupPath)).toBe(true);

    ws.close();
  });
});

const legacySagaFixtureRoot = resolve(
  process.env.SAGA_DBF_FIXTURE_DIR ?? resolve(import.meta.dir, "../../win/sc")
);
const hasLegacySagaFixtures =
  existsSync(join(legacySagaFixtureRoot, "FreeTab")) && existsSync(join(legacySagaFixtureRoot, "clona"));

describe("@libreconta/dbf-import — SAGA to LibreConta DBF migration", () => {
  test.skipIf(!hasLegacySagaFixtures)(
    "imports all 129 FreeTab DBFs and 195 clona DBFs losslessly with 100% row verification",
    () => {
      const ws = new WorkspaceManager(join(tmpRoot, "migrated"));

      const ftReport = importDbfDirectory(join(legacySagaFixtureRoot, "FreeTab"), ws.freetabDbPath, {
        applyCompanyIndexes: false,
      });
      expect(ftReport.tablesImported).toBe(129);
      expect(ftReport.allVerified).toBe(true);
      expect(ftReport.totalRowsImported).toBeGreaterThan(10_000);

      ws.createCompany({ cod: "0001", nume: "Clona Template" });
      const clonaReport = importDbfDirectory(join(legacySagaFixtureRoot, "clona"), ws.companyDbPath("0001"), {
        applyCompanyIndexes: true,
      });
    expect(clonaReport.tablesImported).toBe(195);
    expect(clonaReport.allVerified).toBe(true);
    expect(clonaReport.indexesCreated).toBeGreaterThan(10);

    // Verify cross-database query across company.db + ref (freetab.db) + cfg (config.db)
    const db = ws.openCompany("0001");
    const pcscCount = db.query<{ c: number }, []>(`SELECT COUNT(*) as c FROM ref.pcsc`).get()!;
    expect(pcscCount.c).toBeGreaterThan(100);
    const sampleAccount = db.query<{ cont: string; denumire: string }, []>(`SELECT cont, denumire FROM ref.pcsc LIMIT 1`).get()!;
    expect(sampleAccount.cont.length).toBeGreaterThan(0);

    console.log(
      `[Parity OK] FreeTab: ${ftReport.tablesImported} tables / ${ftReport.totalRowsImported.toLocaleString()} rows (${ftReport.durationMs}ms); ` +
        `clona: ${clonaReport.tablesImported} tables / ${clonaReport.totalRowsImported.toLocaleString()} rows / ${clonaReport.indexesCreated} indexes (${clonaReport.durationMs}ms)`
    );

    ws.close();
  });
});
