import type { DbHandle } from "@libreconta/db";
import { nextRecno } from "@libreconta/domain-master";
import type { MonthlyPayrollRun } from "./service.ts";

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface EmployerInfo {
  cif: string;      // numeric CUI without RO
  den: string;
  caen: string;
  adresa: string;
  tel?: string;
  email?: string;
}

export interface D112Options {
  rectificativa?: boolean;
  specialConditions?: boolean;
  db?: DbHandle;
  minWage?: number;
}

export function validateD112Run(employer: EmployerInfo, run: MonthlyPayrollRun): string[] {
  const issues: string[] = [];
  const cif = employer.cif.replace(/^RO/i, "").trim();
  if (!cif || !/^\d{2,10}$/.test(cif)) issues.push(`CUI angajator invalid: '${employer.cif}'`);
  if (run.payslips.length === 0) issues.push("Statul de salarii nu conține niciun asigurat.");
  for (const p of run.payslips) {
    if (!p.cnp || p.cnp.length !== 13) issues.push(`CNP invalid pentru ${p.nume} ${p.prenume} (${p.cod}).`);
  }
  return issues;
}

/**
 * Generate ANAF D112 XML (`declaratieUnica`) from a completed `MonthlyPayrollRun`,
 * including medical leave annexes (`asiguratD`) and rectifying flag (`d_rec`).
 */
export function generateD112Xml(
  employer: EmployerInfo,
  run: MonthlyPayrollRun,
  options?: D112Options
): string {
  const cif = employer.cif.replace(/^RO/i, "").trim();
  const dRec = options?.rectificativa ? "1" : "0";
  const condSpec = options?.specialConditions ? "2" : "1";
  const minWage = options?.minWage ?? 4050;
  const ym = `${run.year}-${String(run.month).padStart(2, "0")}`;

  // Optional enrichment from DB: employee work-schedule (`norma_ore`, `categorie_d112`) & CNAS medical certificates (`sal_concedii`)
  const empMeta = new Map<string, { norma_ore: number; categorie_d112: string }>();
  const cmByEmp = new Map<
    string,
    Array<{ certificat_nr: string; cod_indemnizatie: string; data_start: string; data_end: string; zile: number; suma_angajator: string; suma_fnuass: string }>
  >();
  if (options?.db) {
    try {
      for (const r of options.db
        .query<{ cod: string; norma_ore: number; categorie_d112: string }, []>(
          `SELECT cod, COALESCE(norma_ore, 8) as norma_ore, COALESCE(categorie_d112, '1') as categorie_d112 FROM salariati`
        )
        .all()) {
        empMeta.set(r.cod, { norma_ore: r.norma_ore, categorie_d112: r.categorie_d112 });
      }
      for (const c of options.db
        .query<
          { emp_cod: string; certificat_nr: string; cod_indemnizatie: string; data_start: string; data_end: string; zile: number; suma_angajator: string; suma_fnuass: string },
          [string, string]
        >(
          `SELECT emp_cod, certificat_nr, cod_indemnizatie, data_start, data_end, zile, suma_angajator, suma_fnuass
           FROM sal_concedii WHERE tip = 'CM' AND (substr(data_start, 1, 7) = ? OR substr(data_end, 1, 7) = ?)`
        )
        .all(ym, ym)) {
        const arr = cmByEmp.get(c.emp_cod) ?? [];
        arr.push(c);
        cmByEmp.set(c.emp_cod, arr);
      }
    } catch {
      // ignore if optional tables absent
    }
  }

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<declaratieUnica xmlns="mfp:anaf:dgti:d112:declaratie:v1" luna_r="${run.month}" an_r="${run.year}" d_rec="${dRec}" nume_declar="${xmlEscape(employer.den)}">`,
    `  <angajator cif="${xmlEscape(cif)}" den="${xmlEscape(employer.den)}" caen="${xmlEscape(employer.caen)}" adrSoc="${xmlEscape(employer.adresa)}">`,
    `    <angajatorA codOblig="602" codBugetar="20A470100" datorat="${run.totals.impozit}" deductibil="0" dePlata="${run.totals.impozit}"/>`,
    `    <angajatorA codOblig="412" codBugetar="5502" datorat="${run.totals.cas}" deductibil="0" dePlata="${run.totals.cas}"/>`,
    `    <angajatorA codOblig="432" codBugetar="5502" datorat="${run.totals.cass}" deductibil="0" dePlata="${run.totals.cass}"/>`,
    `    <angajatorA codOblig="480" codBugetar="20A470500" datorat="${run.totals.cam}" deductibil="0" dePlata="${run.totals.cam}"/>`,
    `  </angajator>`,
  ];

  // Group by CNP to support multiple contracts per insured person (`asiguratB1`)
  const byCnp = new Map<string, typeof run.payslips>();
  for (const p of run.payslips) {
    const key = p.cnp || p.cod;
    const arr = byCnp.get(key) ?? [];
    arr.push(p);
    byCnp.set(key, arr);
  }

  for (const [, contracts] of byCnp) {
    const primary = contracts[0]!;
    lines.push(
      `  <asigurat cnpAsig="${xmlEscape(primary.cnp)}" numeAsig="${xmlEscape(primary.nume)}" prenAsig="${xmlEscape(primary.prenume)}" nrContracte="${contracts.length}">`
    );
    for (const p of contracts) {
      const meta = empMeta.get(p.cod) ?? { norma_ore: 8, categorie_d112: "1" };
      const isPartTimeOverTax = meta.norma_ore < 8 && p.brut > 0 && p.brut < minWage;
      const ptDiffBase = isPartTimeOverTax ? Math.max(0, minWage - p.brut) : 0;
      const ptCasDiff = Math.round(ptDiffBase * 0.25);
      const ptCassDiff = Math.round(ptDiffBase * 0.10);
      lines.push(
        `    <asiguratA A_1="${xmlEscape(meta.categorie_d112)}" A_2="${condSpec}" A_4="${meta.norma_ore}" A_13="${p.brut}" A_14="${p.cas_base}" A_15="${p.cas}" A_16="${p.cass_base}" A_17="${p.cass}" A_18="${p.ded_pers}" A_19="${p.baza_impozit}" A_20="${p.impozit}"/>`
      );
      if (isPartTimeOverTax) {
        lines.push(
          `    <asiguratB4 B4_1="${ptDiffBase}" B4_2="${ptCasDiff}" B4_3="${ptCassDiff}"/>`
        );
      }
      const certs = cmByEmp.get(p.cod) ?? [];
      if (certs.length > 0) {
        for (const c of certs) {
          lines.push(
            `    <asiguratD D_1="${xmlEscape(c.certificat_nr || "01")}" D_4="${c.data_start}" D_5="${c.data_end}" D_9="${xmlEscape(c.cod_indemnizatie || "01")}" D_11="${c.zile}" D_14="${Math.round(Number(c.suma_angajator) || 0)}" D_15="${Math.round(Number(c.suma_fnuass) || 0)}"/>`
          );
        }
      } else if (p.fs_cm + p.ass_cm > 0) {
        lines.push(`    <asiguratD D_1="01" D_14="${p.fs_cm}" D_15="${p.ass_cm}"/>`);
      }
    }
    lines.push(`  </asigurat>`);
  }
  lines.push(`</declaratieUnica>`);
  return lines.join("\n") + "\n";
}

/**
 * Generate ANAF annual Declaration 205 aggregating yearly salary income & tax per employee CNP.
 */
export function generateD205Xml(
  employer: EmployerInfo,
  year: number,
  db: DbHandle
): {
  year: number;
  rows: Array<{ cnp: string; nume: string; venit_brut: number; baza_impozit: number; impozit: number }>;
  xml: string;
} {
  const fromId = year * 100 + 1;
  const toId = year * 100 + 12;
  const raw = db
    .query<{ cnp: string; nume: string; prenume: string; brut: number; baza: number; imp: number }, [number, number]>(
      `SELECT COALESCE(s.cn, c.cod) as cnp, c.nume, c.prenume,
              SUM(CAST(c.brut AS REAL)) as brut,
              SUM(CAST(c.baza_calc AS REAL)) as baza,
              SUM(CAST(c.impozit AS REAL)) as imp
       FROM calcule c
       LEFT JOIN salariati s ON s.cod = c.cod
       WHERE c.id >= ? AND c.id <= ?
       GROUP BY COALESCE(s.cn, c.cod)
       ORDER BY c.nume, c.prenume`
    )
    .all(fromId, toId);

  const rows = raw.map((r) => ({
    cnp: r.cnp,
    nume: `${r.nume} ${r.prenume}`.trim(),
    venit_brut: Math.round(r.brut),
    baza_impozit: Math.round(r.baza),
    impozit: Math.round(r.imp),
  }));

  const cif = employer.cif.replace(/^RO/i, "").trim();
  const totalImp = rows.reduce((a, r) => a + r.impozit, 0);
  const xmlLines = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<declaratie205 xmlns="mfp:anaf:dgti:d205:declaratie:v4" an="${year}" cif="${xmlEscape(cif)}" den="${xmlEscape(employer.den)}" totalImpozit="${totalImp}">`,
  ];
  for (const r of rows) {
    xmlLines.push(
      `  <beneficiar tipVenit="07" cnp="${xmlEscape(r.cnp)}" nume="${xmlEscape(r.nume)}" venitBrut="${r.venit_brut}" bazaCalcul="${r.baza_impozit}" impozitRetinut="${r.impozit}"/>`
    );
  }
  xmlLines.push(`</declaratie205>`);
  return { year, rows, xml: xmlLines.join("\n") + "\n" };
}

export interface RevisalContractInput {
  cod_sal: string;
  cnp: string;
  nume: string;
  prenume: string;
  nr_contract: string;
  data_contract: string; // YYYY-MM-DD
  data_inceput: string;  // YYYY-MM-DD
  cor: string;           // 6-digit Romanian COR occupation code
  salariu_brut: number;
  ore_zi?: number;
  operation?: "AdaugareContract" | "ModificareContract" | "IncetareContract";
}

function generateUuidV4(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  const b = new Uint8Array(16);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(b);
  } else {
    for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  }
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Generate Inspectia Muncii Revisal / REGES-Online XML and optionally log the submission in `revisal_ist`.
 */
export function generateRevisalXml(
  employer: EmployerInfo,
  contracts: RevisalContractInput[],
  db?: DbHandle
): { messageId: string; xml: string } {
  const messageId = generateUuidV4();
  const nowIso = new Date().toISOString().slice(0, 19);
  const cif = employer.cif.replace(/^RO/i, "").trim();

  const lines: string[] = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<XmlReport xmlns="http://schemas.datacontract.org/2004/07/Revisal.Entities" MessageId="${messageId}" GeneratedAt="${nowIso}">`,
    `  <Angajator CUI="${xmlEscape(cif)}" Denumire="${xmlEscape(employer.den)}" CAEN="${xmlEscape(employer.caen)}"/>`,
    `  <Contracte>`,
  ];

  for (const c of contracts) {
    const op = c.operation ?? "AdaugareContract";
    lines.push(
      `    <Contract Operatiune="${op}" NumarContract="${xmlEscape(c.nr_contract)}" DataContract="${c.data_contract}" DataInceput="${c.data_inceput}" COR="${xmlEscape(c.cor)}" Salariu="${Math.round(c.salariu_brut)}" NormaOreZi="${c.ore_zi ?? 8}">`,
      `      <Salariat CNP="${xmlEscape(c.cnp)}" Nume="${xmlEscape(c.nume)}" Prenume="${xmlEscape(c.prenume)}"/>`,
      `    </Contract>`
    );

    if (db) {
      db.query(
        `INSERT INTO revisal_ist (_recno, responseid, messageid, operation, success, descriere, data_mesaj, citit, ref, tip, cod_sal)
         VALUES (?, '', ?, ?, 1, ?, ?, 0, ?, 'CONTRACT', ?)`
      ).run(
        nextRecno(db, "revisal_ist"),
        messageId,
        op,
        `Contract ${c.nr_contract} (${c.nume} ${c.prenume})`,
        nowIso,
        c.nr_contract,
        c.cod_sal
      );
    }
  }

  lines.push(`  </Contracte>`, `</XmlReport>`);
  return { messageId, xml: lines.join("\n") + "\n" };
}
