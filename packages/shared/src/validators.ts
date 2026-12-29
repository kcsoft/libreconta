/**
 * Romanian fiscal & identity validators (CUI/CIF, CNP, IBAN).
 */

/** Validate a Romanian CUI / CIF (with optional "RO" prefix). */
export function isValidCui(raw: string): boolean {
  const clean = raw.trim().toUpperCase().replace(/^RO\s*/, "");
  if (!/^\d{2,10}$/.test(clean)) return false;
  const key = "753217532";
  const checkDigit = Number(clean[clean.length - 1]);
  const body = clean.slice(0, -1).padStart(9, "0");
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(body[i]) * Number(key[i]);
  }
  let expected = (sum * 10) % 11;
  if (expected === 10) expected = 0;
  return expected === checkDigit;
}

/** Validate a Romanian CNP (13-digit personal numeric code). */
export function isValidCnp(raw: string): boolean {
  const clean = raw.trim();
  if (!/^\d{13}$/.test(clean)) return false;
  const key = "279146358279";
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += Number(clean[i]) * Number(key[i]);
  }
  const rem = sum % 11;
  const expected = rem === 10 ? 1 : rem;
  return expected === Number(clean[12]);
}

/** Validate an IBAN (ISO 13616 mod-97 check; Romanian IBANs are 24 chars starting with RO). */
export function isValidIban(raw: string): boolean {
  const clean = raw.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(clean)) return false;
  if (clean.startsWith("RO") && clean.length !== 24) return false;
  const rearranged = clean.slice(4) + clean.slice(0, 4);
  let mod = 0;
  for (let i = 0; i < rearranged.length; i++) {
    const ch = rearranged.charCodeAt(i);
    const digits = ch >= 65 && ch <= 90 ? String(ch - 55) : rearranged[i]!;
    for (const d of digits) {
      mod = (mod * 10 + Number(d)) % 97;
    }
  }
  return mod === 1;
}
