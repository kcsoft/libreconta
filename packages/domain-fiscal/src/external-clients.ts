import { Decimal } from "@libreconta/shared";

/**
 * External Romanian & EU fiscal/FX clients (replaces ControlLibrary2015.ANAF.MFinante, VIES, and BNR downloaders).
 * All clients accept an optional `fetchImpl` for offline/deterministic testing.
 */

export interface AnafTaxpayerInfo {
  cui: number;
  denumire: string;
  adresa: string;
  scpTVA: boolean;
  statusTvaIncasare: boolean;
  statusInactivi: boolean;
  statusRO_e_Factura: boolean;
}

export async function lookupAnafTaxpayer(
  cui: string,
  date = new Date().toISOString().slice(0, 10),
  fetchImpl: typeof fetch = fetch
): Promise<AnafTaxpayerInfo | null> {
  const numCui = Number.parseInt(cui.replace(/^RO/i, "").trim(), 10);
  if (Number.isNaN(numCui)) throw new Error(`Invalid CUI: ${cui}`);
  const res = await fetchImpl("https://webservicesp.anaf.ro/PlatitorTvaRest/api/v8/ws/tva", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify([{ cui: numCui, data: date }]),
  });
  const json = (await res.json()) as { found?: Array<Record<string, any>> };
  const item = json.found?.[0];
  if (!item) return null;
  return {
    cui: item.date_generale?.cui ?? numCui,
    denumire: item.date_generale?.denumire ?? "",
    adresa: item.date_generale?.adresa ?? "",
    scpTVA: Boolean(item.inregistrare_scop_Tva?.scpTVA),
    statusTvaIncasare: Boolean(item.inregistrare_RTVAI?.statusTvaIncasare),
    statusInactivi: Boolean(item.stare_inactiv?.statusInactivi),
    statusRO_e_Factura: Boolean(item.date_generale?.statusRO_e_Factura),
  };
}

export interface ViesCheckResult {
  valid: boolean;
  countryCode: string;
  vatNumber: string;
  name: string;
  address: string;
}

export async function checkEuViesVat(
  countryCode: string,
  vatNumber: string,
  fetchImpl: typeof fetch = fetch
): Promise<ViesCheckResult> {
  const res = await fetchImpl("https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ countryCode: countryCode.toUpperCase(), vatNumber: vatNumber.trim() }),
  });
  const json = (await res.json()) as Record<string, any>;
  return {
    valid: Boolean(json.valid),
    countryCode: json.countryCode ?? countryCode.toUpperCase(),
    vatNumber: json.vatNumber ?? vatNumber,
    name: json.name ?? "",
    address: json.address ?? "",
  };
}

export interface BnrFxRates {
  date: string;
  rates: Record<string, string>; // currency -> RON rate per 1 unit (adjusted for multiplier)
}

/** Parse BNR `nbrfxrates.xml` XML into exact currency -> RON rates. */
export function parseBnrFxXml(xml: string): BnrFxRates {
  const dateMatch = xml.match(/<Cube\s+date="([^"]+)"/);
  const date = dateMatch?.[1] ?? "";
  const rates: Record<string, string> = { RON: "1.0000" };
  const re = /<Rate\s+currency="([A-Z]{3})"(?:\s+multiplier="(\d+)")?>([0-9.]+)<\/Rate>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null) {
    const cur = m[1]!;
    const mult = m[2] ? m[2] : "1";
    rates[cur] = Decimal.from(m[3]!).div(mult, 4).toFixed(4);
  }
  return { date, rates };
}

export async function fetchBnrFxRates(fetchImpl: typeof fetch = fetch): Promise<BnrFxRates> {
  const res = await fetchImpl("https://www.bnr.ro/nbrfxrates.xml");
  return parseBnrFxXml(await res.text());
}
