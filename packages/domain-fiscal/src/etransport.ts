import type { DbHandle } from "@libreconta/db";
import type { FiscalCompanyInfo } from "./vat-journals.ts";

export interface ETransportRow {
  id: number;
  cod_uit: string;
  data: string;
  tip_operatiune: "AIC" | "LIC" | "IMP" | "EXP" | "TN";
  partener: string;
  cui_partener: string;
  nr_vehicul: string;
  greutate_bruta_kg: string;
  valoare_ron: string;
  cod_nc: string;
  stare: string;
  xml_payload: string;
}

function xmlEsc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** RO e-Transport UIT Declaration Service. */
export class ETransportService {
  constructor(private readonly db: DbHandle) {}

  list(): ETransportRow[] {
    return this.db.query<ETransportRow, []>(`SELECT * FROM etransport_uit ORDER BY data DESC, id DESC`).all();
  }

  create(
    company: FiscalCompanyInfo,
    input: {
      data: string;
      tip_operatiune: "AIC" | "LIC" | "IMP" | "EXP" | "TN";
      partener: string;
      cui_partener?: string;
      nr_vehicul: string;
      greutate_bruta_kg: string;
      valoare_ron: string;
      cod_nc: string;
    }
  ): ETransportRow {
    const rand = Math.random().toString(36).slice(2, 10).toUpperCase();
    const codUit = `UIT${input.data.replace(/-/g, "")}${rand}`;
    const cui = company.cui.replace(/^RO/i, "").trim();
    const xml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<eTransport xmlns="mfp:anaf:dgti:spv:req:etransport:v2" codDeclarant="${xmlEsc(cui)}" codUIT="${codUit}">\n` +
      `  <notificare codTipOperatiune="${input.tip_operatiune}" dataTransport="${input.data}">\n` +
      `    <partenerComercial denumire="${xmlEsc(input.partener)}" cod="${xmlEsc(input.cui_partener ?? "")}"/>\n` +
      `    <dateTransport nrVehicul="${xmlEsc(input.nr_vehicul.toUpperCase())}"/>\n` +
      `    <bunuriTransportate codTarifar="${xmlEsc(input.cod_nc)}" greutateBruta="${xmlEsc(input.greutate_bruta_kg)}" valoareLeiFaraTva="${xmlEsc(input.valoare_ron)}"/>\n` +
      `  </notificare>\n` +
      `</eTransport>\n`;

    const res = this.db
      .query(
        `INSERT INTO etransport_uit (
           cod_uit, data, tip_operatiune, partener, cui_partener,
           nr_vehicul, greutate_bruta_kg, valoare_ron, cod_nc, stare, xml_payload
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'GENERAT', ?)`
      )
      .run(
        codUit,
        input.data,
        input.tip_operatiune,
        input.partener.trim(),
        (input.cui_partener ?? "").trim(),
        input.nr_vehicul.trim().toUpperCase(),
        input.greutate_bruta_kg,
        input.valoare_ron,
        input.cod_nc.trim(),
        xml
      );
    return this.db.query<ETransportRow, [number]>(`SELECT * FROM etransport_uit WHERE id = ?`).get(Number(res.lastInsertRowid))!;
  }

  delete(id: number): { deleted: boolean } {
    const res = this.db.query(`DELETE FROM etransport_uit WHERE id = ?`).run(id);
    return { deleted: res.changes > 0 };
  }

  /** Live HTTP submission to ANAF RO e-Transport REST API (sandbox or production). */
  async submitToAnaf(
    id: number,
    companyCui: string,
    accessToken: string,
    sandbox = true
  ): Promise<{ row: ETransportRow; http_status: number; response_text: string }> {
    const row = this.db.query<ETransportRow, [number]>(`SELECT * FROM etransport_uit WHERE id = ?`).get(id);
    if (!row) throw new Error(`Declarația e-Transport #${id} nu a fost găsită.`);
    const cleanCui = companyCui.replace(/^RO/i, "").trim();
    const base = sandbox
      ? "https://api.anaf.ro/test/ETRANSPORT/ws/v1/upload/ETRANSPORT"
      : "https://api.anaf.ro/prod/ETRANSPORT/ws/v1/upload/ETRANSPORT";
    const url = `${base}/${encodeURIComponent(cleanCui)}/2`;
    const resp = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/xml; charset=utf-8",
      },
      body: row.xml_payload,
    });
    const text = await resp.text();
    const uitMatch = text.match(/"UIT"\s*:\s*"([^"]+)"/i) || text.match(/codUIT="([^"]+)"/i);
    const nextUit = uitMatch?.[1] || row.cod_uit;
    const nextState = resp.ok ? "TRANSMIS_ANAF" : `EROARE_HTTP_${resp.status}`;
    this.db.query(`UPDATE etransport_uit SET cod_uit = ?, stare = ? WHERE id = ?`).run(nextUit, nextState, id);
    return {
      row: this.db.query<ETransportRow, [number]>(`SELECT * FROM etransport_uit WHERE id = ?`).get(id)!,
      http_status: resp.status,
      response_text: text.slice(0, 500),
    };
  }
}
