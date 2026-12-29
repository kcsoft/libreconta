import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-phase1-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Phase 1 — Core Accounting, Treasury, Partner Aging, Series, Users & Print", () => {
  test("full Phase 1 RPC integration suite", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "p1"));
    try {
      ws.createCompany({
        cod: "0001",
        nume: "PHASE1 SRL",
        cod_fiscal: "RO14399840",
        localitate: "Bucuresti",
        judet: "B",
        caen: "6201",
      });
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("p1pass");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "p1pass" }),
        })
      );
      const { token } = (await loginRes.json()) as { token: string };

      const call = async (command: unknown, expectedStatus = 200) => {
        const res = await rpc.handleRequest(
          new Request("http://127.0.0.1/rpc", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ companyCod: "0001", command }),
          })
        );
        const body = (await res.json()) as { ok: boolean; data?: any; error?: string };
        if (res.status !== expectedStatus) {
          throw new Error(`RPC ${(command as any).type} returned ${res.status}: ${body.error}`);
        }
        return body;
      };

      // 1. Daily Cash / Bank Register (`casa1` / `casa_val`) + Voucher Print
      await call({
        type: "treasury.postOperation",
        payload: {
          data: "2026-04-02",
          account: "5311",
          direction: "in",
          counterpart_account: "5121",
          suma: "5000.00",
          nr_doc: "DI-1",
          fel_d: "DI",
          explicatie: "Ridicare numerar din banca",
        },
      });
      await call({
        type: "treasury.postOperation",
        payload: {
          data: "2026-04-03",
          account: "5311",
          direction: "out",
          counterpart_account: "542",
          suma: "1200.00",
          nr_doc: "DP-1",
          fel_d: "DP",
          explicatie: "Avans spre decontare",
        },
      });
      const reg = await call({
        type: "treasury.register",
        payload: { account: "5311", fromDate: "2026-04-01", toDate: "2026-04-30" },
      });
      expect(reg.data.total_incasari).toBe("5000.00");
      expect(reg.data.total_plati).toBe("1200.00");
      expect(reg.data.closing_balance).toBe("3800.00");

      const regHtml = await call({
        type: "report.cashRegisterHtml",
        payload: { account: "5311", fromDate: "2026-04-01", toDate: "2026-04-30" },
      });
      expect(regHtml.data.html).toContain("Registru de Casa");

      const voucherHtml = await call({
        type: "report.voucherHtml",
        payload: {
          type: "DP",
          nr: "DP-1",
          data: "2026-04-03",
          partner: "542",
          suma: "1200.00",
          explicatie: "Avans spre decontare",
        },
      });
      expect(voucherHtml.data.html).toContain("DISPOZIȚIE DE PLATĂ");

      // 2. Document Numbering Series (`marje`)
      const ser = await call({
        type: "docSeries.create",
        payload: { doc_type: "FACTURA_IESIRE", series: "FV", branch: "SEDIU", start_no: 1, end_no: 999 },
      });
      const n1 = await call({ type: "docSeries.next", payload: { doc_type: "FACTURA_IESIRE", branch: "SEDIU" } });
      const n2 = await call({ type: "docSeries.next", payload: { doc_type: "FACTURA_IESIRE", branch: "SEDIU" } });
      expect(n1.data.formatted).toBe("FV-0001");
      expect(n2.data.formatted).toBe("FV-0002");

      // 3. Create customer + 2 sales invoices -> test FIFO settlement, Aging, Advance, Residual, Print
      const cli = await call({
        type: "customer.create",
        payload: { denumire: "CLIENT TEST SRL", cod_fiscal: "RO14399840", is_tva: true },
      });
      const s1 = await call({
        type: "sale.create",
        payload: {
          nr_iesire: n1.data.formatted,
          customer_cod: cli.data.cod,
          data: "2026-03-01",
          scadent: "2026-03-15",
          lines: [{ cod: "SRV", denumire: "Consultanta", cantitate: "1", pret_unita: "1000.00", tva_art: "19", cont: "704" }],
        },
      });
      await call({ type: "sale.validate", payload: { id_iesire: s1.data.id_iesire } });

      const s2 = await call({
        type: "sale.create",
        payload: {
          nr_iesire: n2.data.formatted,
          customer_cod: cli.data.cod,
          data: "2026-04-01",
          scadent: "2026-04-30",
          lines: [{ cod: "SRV", denumire: "Mentenanta", cantitate: "1", pret_unita: "500.00", tva_art: "19", cont: "704" }],
        },
      });
      await call({ type: "sale.validate", payload: { id_iesire: s2.data.id_iesire } });

      // Aging as of 2026-04-20: s1 (1190) is 36 days overdue (31-60), s2 (595) is current
      const aging = await call({
        type: "partners.aging",
        payload: { kind: "customer", asOfDate: "2026-04-20" },
      });
      expect(aging.data.totals.d31_60).toBe("1190.00");
      expect(aging.data.totals.current).toBe("595.00");
      expect(aging.data.totals.total_unpaid).toBe("1785.00");

      const confHtml = await call({
        type: "report.partnerConfirmationHtml",
        payload: { kind: "customer", asOfDate: "2026-04-20", partner_cod: cli.data.cod },
      });
      expect(confHtml.data.html).toContain("Confirmare Sold");

      // FIFO settlement of 1300 RON -> settles s1 (1190) in full + 110 on s2 (leaving 485)
      const fifo = await call({
        type: "treasury.settleFifo",
        payload: {
          kind: "customer",
          partner_cod: cli.data.cod,
          data: "2026-04-21",
          suma: "1300.00",
          nr_doc: "OP-100",
          instrument: "bank",
        },
      });
      expect(fifo.data.total_allocated).toBe("1300.00");
      expect(fifo.data.settled_invoices.length).toBe(2);
      expect(fifo.data.settled_invoices[0].remaining_unpaid).toBe("0.00");
      expect(fifo.data.settled_invoices[1].remaining_unpaid).toBe("485.00");

      // Advance matching (419 -> 4111) for 480 RON, leaving 5.00 RON residual
      const adv = await call({
        type: "partners.settleAdvance",
        payload: { kind: "customer", doc_id: s2.data.id_iesire, data: "2026-04-22", suma: "480.00" },
      });
      expect(adv.data.remaining_unpaid).toBe("5.00");

      // Residual balance write-off (6588 -> 4111) for remaining 5.00 RON
      const wo = await call({
        type: "partners.writeOffResidual",
        payload: { kind: "customer", doc_id: s2.data.id_iesire, data: "2026-04-23" },
      });
      expect(wo.data.written_off).toBe("5.00");

      // Invoice print + Batch documents print + Accounting note print
      const invHtml = await call({ type: "report.invoiceHtml", payload: { id_iesire: s1.data.id_iesire } });
      expect(invHtml.data.html).toContain("FV-0001");
      const batchHtml = await call({
        type: "report.batchDocumentsHtml",
        payload: { kind: "sales", fromDate: "2026-03-01", toDate: "2026-04-30" },
      });
      expect(batchHtml.data.html).toContain("FV-0002");
      const noteHtml = await call({ type: "report.accountingNoteHtml", payload: { id_nota: wo.data.id_nota } });
      expect(noteHtml.data.html).toContain("Notă Contabilă");

      // 4. Tax Regime History (`adsoc_tva`) & Saved Selections (`selver`)
      const tr = await call({
        type: "taxRegime.create",
        payload: { valid_from: "2026-01-01", vat_regime: "LUNAR", is_tvai: false, profit_tax_regime: "MICRO" },
      });
      expect((await call({ type: "taxRegime.list" })).data.length).toBe(1);
      await call({ type: "taxRegime.delete", payload: { id: tr.data.id } });

      const sel = await call({
        type: "selection.save",
        payload: { screen: "registru", name: "Doar 5311", filters: { cont_d: "5311" } },
      });
      expect((await call({ type: "selection.list", payload: { screen: "registru" } })).data.length).toBe(1);
      await call({ type: "selection.delete", payload: { id: sel.data.id } });
      await call({ type: "docSeries.delete", payload: { id: ser.data.id } });

      // 5. User CRUD + Company Access (`admin` / `admin_special`)
      const u = await call({
        type: "user.create",
        payload: { utilizator: "CONTABIL", password: "pw1", nume: "Ionescu", prenume: "Ana", tip: "Utilizator" },
      });
      await call({ type: "user.companies.set", payload: { userCod: u.data.cod, companyCodes: ["0001"] } });
      const uComps = await call({ type: "user.companies.get", payload: { userCod: u.data.cod } });
      expect(uComps.data).toEqual(["0001"]);
      await call({ type: "user.delete", payload: { cod: u.data.cod } });

      // 6. Company lifecycle (`activ` / `activ_pass`)
      const copied = await call({
        type: "company.copy",
        payload: { sourceCod: "0001", targetCod: "0002", targetName: "PHASE1 COPY SRL" },
      });
      expect(copied.data.cod).toBe("0002");
      await call({ type: "company.setPassword", payload: { cod: "0002", password: "vault" } });
      expect((await call({ type: "company.verifyPassword", payload: { cod: "0002", password: "wrong" } })).data.valid).toBe(false);
      expect((await call({ type: "company.verifyPassword", payload: { cod: "0002", password: "vault" } })).data.valid).toBe(true);
      await call({ type: "company.archive", payload: { cod: "0002", archived: true } });
      await call({ type: "company.delete", payload: { cod: "0002" } });

      // 7. Filtered Audit Log (`jurnal_op`)
      const filteredAudit = await call({
        type: "audit.list",
        payload: { actor: "ADMIN", action: "treasury.settleFifo" },
      });
      expect(filteredAudit.data.length).toBeGreaterThanOrEqual(1);
    } finally {
      ws.close();
    }
  });
});
