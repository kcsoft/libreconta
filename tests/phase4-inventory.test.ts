import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WorkspaceManager } from "@libreconta/db";
import { LibreContaApplication, LibreContaRpcHandler } from "@libreconta/app-server";

const tmpRoot = mkdtempSync(join(tmpdir(), "libreconta-phase4-"));

afterAll(() => {
  rmSync(tmpRoot, { recursive: true, force: true });
});

describe("Phase 4 — Inventory Operations, Serials, PV Repricing, Physical Inventory & Stock Reports", () => {
  test("full Phase 4 RPC integration suite", async () => {
    const ws = new WorkspaceManager(join(tmpRoot, "p4"));
    try {
      ws.createCompany({
        cod: "0001",
        nume: "PHASE4 SRL",
        cod_fiscal: "RO14399840",
        localitate: "Bucuresti",
        judet: "B",
        caen: "4711",
      });
      const app = new LibreContaApplication(ws);
      const rpc = new LibreContaRpcHandler(app);
      app.auth.ensureDefaultAdmin("p4pass");

      const loginRes = await rpc.handleRequest(
        new Request("http://127.0.0.1/auth/login", {
          method: "POST",
          body: JSON.stringify({ username: "ADMIN", password: "p4pass" }),
        })
      );
      const { token } = (await loginRes.json()) as { token: string };

      const call = async (command: unknown) => {
        const res = await rpc.handleRequest(
          new Request("http://127.0.0.1/rpc", {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
            body: JSON.stringify({ companyCod: "0001", command }),
          })
        );
        const body = (await res.json()) as { ok: boolean; data?: any; error?: string };
        if (res.status !== 200) {
          throw new Error(`RPC ${(command as any).type} returned ${res.status}: ${body.error}`);
        }
        return body;
      };

      // 1. Opening stock (`preluare`) + CSV import (`import_xls`)
      const openRes = await call({
        type: "stock.opening.receive",
        payload: {
          data: "2026-06-01",
          rows: [
            { cod_art: "APA-SGR", gestiune: "MAG", cantitate: "100", pret: "2.00", lot: "L1" },
            { cod_art: "SCULA", gestiune: "MP", cantitate: "5", pret: "150.00" },
          ],
        },
      });
      expect(openRes.data.imported).toBe(2);

      const csvRes = await call({
        type: "stock.importText",
        payload: {
          data: "2026-06-02",
          text: "cod_art,gestiune,cantitate,pret,lot\nFAINA,MP,40,4.00,LOT-F",
        },
      });
      expect(csvRes.data.imported).toBe(1);

      // 2. Inventory object put into use (`bonuri_oi` -> 603=303) & scrap
      const oi = await call({
        type: "stock.oi.putIntoUse",
        payload: {
          nr_bon: "OI-1",
          data: "2026-06-03",
          gestiune: "MP",
          cod_art: "SCULA",
          denumire: "Trusa scule",
          cantitate: "2",
          gestionar: "Ion",
        },
      });
      expect(oi.data.valoare).toBe("300.00");
      const oiScrapped = await call({ type: "stock.oi.scrap", payload: { id: oi.data.id } });
      expect(oiScrapped.data.stare).toBe("CASAT");

      // 3. Manual stock discharge (`stoc_desc`) from open lot
      const lots = await call({ type: "stock.openLots", payload: { cod_art: "FAINA", gestiune: "MP" } });
      expect(lots.data.length).toBe(1);
      const dm = await call({
        type: "stock.manualDischarge",
        payload: { lot_id_u: lots.data[0].id_u, data: "2026-06-04", cantitate: "10", nr_doc: "DM-1" },
      });
      expect(dm.data.cost).toBe("40.00");
      expect(dm.data.remaining_lot_qty).toBe("30.000");

      // 4. Retail repricing PV (`pv_pv` -> 378/4428)
      const pv = await call({
        type: "stock.reprice.create",
        payload: {
          nr_pv: "PV-1",
          data: "2026-06-05",
          gestiune: "MAG",
          cod_art: "APA-SGR",
          cantitate: "100",
          pret_vechi: "3.00",
          pret_nou: "3.50",
          tva_percent: "19",
        },
      });
      expect(Number(pv.data.dif_adaos_378) + Number(pv.data.dif_tva_4428)).toBeCloseTo(50, 2);

      // 5. Serial numbers (`loturi` / `serii` / `serii_ies`)
      const ser = await call({
        type: "stock.serial.record",
        payload: { cod_art: "SCULA", gestiune: "MP", lot: "L-S", serial_no: "SN-900", data_intrare: "2026-06-01" },
      });
      const serOut = await call({ type: "stock.serial.issue", payload: { id: ser.data.id, nr_doc_out: "F-10" } });
      expect(serOut.data.status).toBe("IESIT");

      // 6. Physical inventory (`s_inventar`: scriptic 30 vs faptic 28 -> shortage -2)
      const inv = await call({
        type: "stock.inventory.record",
        payload: { nr_inv: "INV-1", data: "2026-06-10", gestiune: "MP", cod_art: "FAINA", stoc_faptic: "28" },
      });
      expect(inv.data.diferenta).toBe("-2.000");

      // 7. Stock reports (`s_situatie`, `s_fise`, `stoc_rgest`, `s_ambalaje`)
      const sit = await call({ type: "stock.report.situation", payload: { asOfDate: "2026-06-30" } });
      expect(sit.data.some((r: any) => r.cod_art === "FAINA" && r.quantity === "28.000")).toBe(true);

      const card = await call({
        type: "stock.report.card",
        payload: { cod_art: "FAINA", gestiune: "MP", fromDate: "2026-06-01", toDate: "2026-06-30" },
      });
      expect(card.data.length).toBeGreaterThanOrEqual(2);

      const whRep = await call({
        type: "stock.report.warehouse",
        payload: { gestiune: "MP", fromDate: "2026-06-01", toDate: "2026-06-30" },
      });
      expect(Number(whRep.data.total_intrari)).toBeGreaterThan(0);

      // SGR item check
      await call({ type: "item.create", payload: { cod: "APA-SGR", denumire: "Apa plata SGR 0.5L", um: "BUC", tva: "9" } });
      const sgr = await call({
        type: "stock.report.sgr",
        payload: { fromDate: "2026-06-01", toDate: "2026-06-30" },
      });
      expect(sgr.data.length).toBe(1);
      expect(sgr.data[0].net_sgr_value).toBe("50.00");
    } finally {
      ws.close();
    }
  });
});
