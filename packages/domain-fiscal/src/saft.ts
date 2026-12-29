import type { DbHandle } from "@libreconta/db";
import { Decimal, isValidCui } from "@libreconta/shared";
import { JournalRepo, TrialBalanceService } from "@libreconta/domain-accounting";
import type { FiscalCompanyInfo } from "./vat-journals.ts";

function xmlEscape(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface SaftConsistencyIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
}

export interface SaftTaxCodeRow {
  code: string;
  tax_type: string;
  description: string;
  rate_percent: string;
  direction: string;
}

export interface SaftSettingsRow {
  variant: "L" | "T" | "A" | "C";
  include_assets: number;
  include_stock: number;
  third_party_owner: string;
  excise_json: string;
}

/** Persistent SAF-T tax code mapping & advanced settings (`saft_taxcodes`, `saft_setari`, `saft_artaccize`, `saft_selectie`). */
export class SaftConfigRepo {
  constructor(private readonly db: DbHandle) {}

  listTaxCodes(): SaftTaxCodeRow[] {
    return this.db
      .query<SaftTaxCodeRow, []>(`SELECT code, tax_type, description, rate_percent, direction FROM saft_tax_codes ORDER BY code`)
      .all();
  }

  upsertTaxCode(row: SaftTaxCodeRow): SaftTaxCodeRow {
    this.db
      .query(
        `INSERT INTO saft_tax_codes (code, tax_type, description, rate_percent, direction)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(code) DO UPDATE SET
           tax_type = excluded.tax_type,
           description = excluded.description,
           rate_percent = excluded.rate_percent,
           direction = excluded.direction`
      )
      .run(row.code.trim(), row.tax_type.trim() || "300", row.description.trim(), row.rate_percent.trim(), row.direction.trim() || "BOTH");
    return row;
  }

  deleteTaxCode(code: string): { deleted: boolean } {
    const res = this.db.query(`DELETE FROM saft_tax_codes WHERE code = ?`).run(code.trim());
    return { deleted: res.changes > 0 };
  }

  getSettings(): SaftSettingsRow {
    const r = this.db.query<SaftSettingsRow, []>(`SELECT variant, include_assets, include_stock, third_party_owner, excise_json FROM saft_settings WHERE id = 1`).get();
    return r ?? { variant: "L", include_assets: 1, include_stock: 1, third_party_owner: "", excise_json: "[]" };
  }

  saveSettings(patch: Partial<SaftSettingsRow>): SaftSettingsRow {
    const cur = this.getSettings();
    this.db
      .query(
        `INSERT INTO saft_settings (id, variant, include_assets, include_stock, third_party_owner, excise_json)
         VALUES (1, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           variant = excluded.variant,
           include_assets = excluded.include_assets,
           include_stock = excluded.include_stock,
           third_party_owner = excluded.third_party_owner,
           excise_json = excluded.excise_json`
      )
      .run(
        patch.variant ?? cur.variant,
        patch.include_assets !== undefined ? patch.include_assets : cur.include_assets,
        patch.include_stock !== undefined ? patch.include_stock : cur.include_stock,
        patch.third_party_owner !== undefined ? patch.third_party_owner : cur.third_party_owner,
        patch.excise_json !== undefined ? patch.excise_json : cur.excise_json
      );
    return this.getSettings();
  }
}

/**
 * ANAF D406 SAF-T XML generator, validator, and consistency checker.
 */
export class SaftService {
  private readonly tb: TrialBalanceService;
  private readonly journal: JournalRepo;

  constructor(private readonly db: DbHandle) {
    this.tb = new TrialBalanceService(db);
    this.journal = new JournalRepo(db);
  }

  validateConsistency(company: FiscalCompanyInfo, fromDate: string, toDate: string): SaftConsistencyIssue[] {
    const issues: SaftConsistencyIssue[] = [];
    if (!isValidCui(company.cui)) {
      issues.push({ severity: "error", code: "SAFT_CUI", message: `Invalid company CUI: ${company.cui}` });
    }
    if (!company.name?.trim()) {
      issues.push({ severity: "error", code: "SAFT_XSD_HEADER", message: "Header.Company.Name is required by ANAF D406 XSD" });
    }
    if (!company.city?.trim()) {
      issues.push({ severity: "warning", code: "SAFT_XSD_CITY", message: "Header.Company.Address.City is recommended by ANAF D406 XSD" });
    }
    const bal = this.tb.generate(fromDate, toDate, { syntheticOnly: false });
    if (!bal.totals.balanced) {
      issues.push({
        severity: "error",
        code: "SAFT_UNBALANCED",
        message: `Trial balance is unbalanced (${bal.totals.sf_d} D vs ${bal.totals.sf_c} C)`,
      });
    }
    try {
      const tcCount = this.db.query<{ c: number }, []>(`SELECT COUNT(*) as c FROM saft_tax_codes`).get()?.c ?? 0;
      if (tcCount === 0) {
        issues.push({ severity: "warning", code: "SAFT_TAX_TABLE", message: "MasterFiles.TaxTable has no configured SAF-T tax codes" });
      }
    } catch {
      // ignore if table absent
    }
    return issues;
  }

  generateSaftXml(
    company: FiscalCompanyInfo,
    fromDate: string,
    toDate: string,
    options?: { variant?: "L" | "T" | "A" | "C" }
  ): string {
    const bal = this.tb.generate(fromDate, toDate, { syntheticOnly: false });
    const entries = this.journal.listEntries({ fromDate, toDate, onlyValidated: true });
    const cui = company.cui.replace(/^RO/i, "").trim();
    const settings = (() => {
      try {
        return new SaftConfigRepo(this.db).getSettings();
      } catch {
        return { variant: "L" as const, include_assets: 1, include_stock: 1, third_party_owner: "", excise_json: "[]" };
      }
    })();
    const variant = options?.variant ?? settings.variant;
    const taxCodes = (() => {
      try {
        return new SaftConfigRepo(this.db).listTaxCodes();
      } catch {
        return [];
      }
    })();

    const customers = this.db
      .query<{ cod: string; denumire: string; cod_fiscal: string; analitic: string }, []>(
        `SELECT cod, denumire, cod_fiscal, analitic FROM clienti ORDER BY cod`
      )
      .all();
    const suppliers = this.db
      .query<{ cod: string; denumire: string; cod_fiscal: string; analitic: string }, []>(
        `SELECT cod, denumire, cod_fiscal, analitic FROM furnizori ORDER BY cod`
      )
      .all();
    const products = this.db
      .query<{ cod: string; denumire: string; um: string }, []>(`SELECT cod, denumire, um FROM articole ORDER BY cod`)
      .all();
    const assets = (() => {
      try {
        return this.db
          .query<{ cod: string; denumire: string; cont_imob: string; data_achizitie: string; valoare_intrare: string }, []>(
            `SELECT cod, denumire, cont_imob, data_achizitie, valoare_intrare FROM imobilizari ORDER BY cod`
          )
          .all();
      } catch {
        return [];
      }
    })();
    const sales = this.db
      .query<{ id_iesire: number; nr_iesire: string; data: string; cod: string; total: string }, [string, string]>(
        `SELECT id_iesire, nr_iesire, data, cod, total FROM iesiri WHERE validat = 'V' AND data >= ? AND data <= ? ORDER BY data`
      )
      .all(fromDate, toDate);
    const purchases = this.db
      .query<{ id_intrare: number; nr_intrare: string; data: string; cod: string; total: string }, [string, string]>(
        `SELECT id_intrare, nr_intrare, data, cod, total FROM intrari WHERE validat = 'V' AND data >= ? AND data <= ? ORDER BY data`
      )
      .all(fromDate, toDate);

    let totalDebit = Decimal.ZERO;
    for (const e of entries) totalDebit = totalDebit.add(e.suma);

    const out: string[] = [
      `<?xml version="1.0" encoding="UTF-8"?>`,
      `<AuditFile xmlns="urn:StandardAuditFile-Taxation-Financial:RO">`,
      `  <Header>`,
      `    <AuditFileVersion>2.0</AuditFileVersion>`,
      `    <AuditFileCountry>RO</AuditFileCountry>`,
      `    <AuditFileDateCreated>${new Date().toISOString().slice(0, 10)}</AuditFileDateCreated>`,
      `    <SoftwareCompanyName>LibreConta</SoftwareCompanyName>`,
      `    <SoftwareID>LibreConta</SoftwareID>`,
      `    <SoftwareVersion>0.1.0</SoftwareVersion>`,
      `    <Company>`,
      `      <RegistrationNumber>${xmlEscape(cui)}</RegistrationNumber>`,
      `      <Name>${xmlEscape(company.name)}</Name>`,
      `      <Address><StreetName>${xmlEscape(company.address)}</StreetName><City>${xmlEscape(company.city)}</City><Country>RO</Country></Address>`,
      `    </Company>`,
      `    <DefaultCurrencyCode>RON</DefaultCurrencyCode>`,
      `    <SelectionCriteria><SelectionStartDate>${fromDate}</SelectionStartDate><SelectionEndDate>${toDate}</SelectionEndDate><DocumentType>${variant}</DocumentType></SelectionCriteria>`,
      `    <TaxAccountingBasis>A</TaxAccountingBasis>`,
      `  </Header>`,
      `  <MasterFiles>`,
      `    <GeneralLedgerAccounts>`,
    ];

    for (const l of bal.lines) {
      out.push(
        `      <Account>`,
        `        <AccountID>${xmlEscape(l.cont)}</AccountID>`,
        `        <AccountDescription>${xmlEscape(l.denumire || l.cont)}</AccountDescription>`,
        `        <StandardAccountID>${xmlEscape(l.cont.split(".")[0]!)}</StandardAccountID>`,
        `        <AccountType>${xmlEscape(l.tip)}</AccountType>`,
        `        <OpeningDebitBalance>${l.si_d}</OpeningDebitBalance>`,
        `        <OpeningCreditBalance>${l.si_c}</OpeningCreditBalance>`,
        `        <ClosingDebitBalance>${l.sf_d}</ClosingDebitBalance>`,
        `        <ClosingCreditBalance>${l.sf_c}</ClosingCreditBalance>`,
        `      </Account>`
      );
    }
    out.push(`    </GeneralLedgerAccounts>`, `    <Customers>`);
    for (const c of customers) {
      out.push(
        `      <Customer><CompanyStructure><RegistrationNumber>${xmlEscape(c.cod_fiscal || c.cod)}</RegistrationNumber><Name>${xmlEscape(c.denumire)}</Name></CompanyStructure><CustomerID>${xmlEscape(c.cod)}</CustomerID><AccountID>${xmlEscape(c.analitic || "4111")}</AccountID></Customer>`
      );
    }
    out.push(`    </Customers>`, `    <Suppliers>`);
    for (const s of suppliers) {
      out.push(
        `      <Supplier><CompanyStructure><RegistrationNumber>${xmlEscape(s.cod_fiscal || s.cod)}</RegistrationNumber><Name>${xmlEscape(s.denumire)}</Name></CompanyStructure><SupplierID>${xmlEscape(s.cod)}</SupplierID><AccountID>${xmlEscape(s.analitic || "401")}</AccountID></Supplier>`
      );
    }
    out.push(`    </Suppliers>`);
    if (taxCodes.length > 0) {
      out.push(`    <TaxTable><TaxTableEntry><TaxType>300</TaxType><Description>TVA</Description>`);
      for (const tc of taxCodes) {
        out.push(
          `      <TaxCodeDetails><TaxCode>${xmlEscape(tc.code)}</TaxCode><Description>${xmlEscape(tc.description)}</Description><TaxPercentage>${xmlEscape(tc.rate_percent)}</TaxPercentage></TaxCodeDetails>`
        );
      }
      out.push(`    </TaxTableEntry></TaxTable>`);
    }
    if (products.length > 0) {
      out.push(`    <Products>`);
      for (const p of products) {
        out.push(
          `      <Product><ProductCode>${xmlEscape(p.cod)}</ProductCode><Description>${xmlEscape(p.denumire)}</Description><UOMBase>${xmlEscape(p.um || "BUC")}</UOMBase></Product>`
        );
      }
      out.push(`    </Products>`);
    }
    if (settings.include_assets && assets.length > 0) {
      out.push(`    <Assets>`);
      for (const a of assets) {
        out.push(
          `      <Asset><AssetID>${xmlEscape(a.cod)}</AssetID><AccountID>${xmlEscape(a.cont_imob)}</AccountID><Description>${xmlEscape(a.denumire)}</Description><DateOfAcquisition>${a.data_achizitie}</DateOfAcquisition><AcquisitionAndProductionCostsBegin>${a.valoare_intrare}</AcquisitionAndProductionCostsBegin></Asset>`
        );
      }
      out.push(`    </Assets>`);
    }
    const owners = (() => {
      try {
        return this.db
          .query<{ id: number; nume: string; cnp_cui: string; procent_parti: string }, []>(
            `SELECT id, nume, cnp_cui, procent_parti FROM actionari ORDER BY id`
          )
          .all();
      } catch {
        return [];
      }
    })();
    if (owners.length > 0) {
      out.push(`    <Owners>`);
      for (const o of owners) {
        out.push(
          `      <Owner><OwnerID>${o.id}</OwnerID><RegistrationNumber>${xmlEscape(o.cnp_cui || String(o.id))}</RegistrationNumber><Name>${xmlEscape(o.nume)}</Name><OwnershipPercentage>${xmlEscape(o.procent_parti)}</OwnershipPercentage></Owner>`
        );
      }
      out.push(`    </Owners>`);
    }
    if (settings.include_stock) {
      const stockRows = (() => {
        try {
          return this.db
            .query<{ gestiune: string; cod_art: string; qty: number; val: number }, [string]>(
              `SELECT gestiune, cod_art,
                      SUM(CASE WHEN tip = 'I' THEN CAST(cantitate AS REAL) ELSE -CAST(cantitate AS REAL) END) as qty,
                      SUM(CASE WHEN tip = 'I' THEN CAST(valoare AS REAL) ELSE -CAST(valoare AS REAL) END) as val
               FROM miscari WHERE data <= ? GROUP BY gestiune, cod_art HAVING qty > 0.0001`
            )
            .all(toDate);
        } catch {
          return [];
        }
      })();
      if (stockRows.length > 0) {
        out.push(`    <PhysicalStock>`);
        for (const st of stockRows) {
          out.push(
            `      <PhysicalStockEntry><WarehouseID>${xmlEscape(st.gestiune)}</WarehouseID><ProductCode>${xmlEscape(st.cod_art)}</ProductCode><OpeningStockQuantity>0.000</OpeningStockQuantity><ClosingStockQuantity>${st.qty.toFixed(3)}</ClosingStockQuantity><ClosingStockValue>${Math.max(0, st.val).toFixed(2)}</ClosingStockValue></PhysicalStockEntry>`
          );
        }
        out.push(`    </PhysicalStock>`);
      }
    }
    out.push(
      `  </MasterFiles>`,
      `  <GeneralLedgerEntries>`,
      `    <NumberOfEntries>${entries.length}</NumberOfEntries>`,
      `    <TotalDebit>${totalDebit.toFixed(2)}</TotalDebit>`,
      `    <TotalCredit>${totalDebit.toFixed(2)}</TotalCredit>`,
      `    <Journal>`,
      `      <JournalID>RJ</JournalID>`,
      `      <Description>Registru Jurnal</Description>`,
      `      <Type>G</Type>`
    );

    for (const e of entries) {
      out.push(
        `      <Transaction>`,
        `        <TransactionID>${e.id_nota}-${e._recno}</TransactionID>`,
        `        <TransactionDate>${e.data}</TransactionDate>`,
        `        <Description>${xmlEscape(e.explicatie)}</Description>`,
        `        <Line><RecordID>D</RecordID><AccountID>${xmlEscape(e.id_cont_d)}</AccountID><DebitAmount><Amount>${e.suma}</Amount></DebitAmount></Line>`,
        `        <Line><RecordID>C</RecordID><AccountID>${xmlEscape(e.id_cont_c)}</AccountID><CreditAmount><Amount>${e.suma}</Amount></CreditAmount></Line>`,
        `      </Transaction>`
      );
    }

    const payments = entries.filter((e) => e.tip === "B" || e.tip === "C");
    const movements = (() => {
      try {
        return this.db
          .query<{ id_u: number; data: string; tip_doc: string; nr_doc: string; gestiune: string; cod_art: string; cantitate: string; valoare: string }, [string, string]>(
            `SELECT id_u, data, COALESCE(tip_doc, tip) as tip_doc, COALESCE(nr_doc, '') as nr_doc, gestiune, cod_art, cantitate, valoare
             FROM miscari WHERE data >= ? AND data <= ? ORDER BY data, id_u`
          )
          .all(fromDate, toDate);
      } catch {
        return [];
      }
    })();
    const assetTx = (() => {
      try {
        const yFrom = Number(fromDate.slice(0, 4));
        const mFrom = Number(fromDate.slice(5, 7));
        const yTo = Number(toDate.slice(0, 4));
        const mTo = Number(toDate.slice(5, 7));
        return this.db
          .query<{ id: number; cod: string; an: number; luna: number; valoare: string }, [number, number]>(
            `SELECT a.id, i.cod, a.an, a.luna, a.valoare
             FROM imobilizari_amort a JOIN imobilizari i ON i.id = a.asset_id
             WHERE (a.an * 100 + a.luna) >= ? AND (a.an * 100 + a.luna) <= ?
             ORDER BY a.an, a.luna, a.id`
          )
          .all(yFrom * 100 + mFrom, yTo * 100 + mTo);
      } catch {
        return [];
      }
    })();

    out.push(`    </Journal>`, `  </GeneralLedgerEntries>`, `  <SourceDocuments>`);
    out.push(`    <SalesInvoices><NumberOfEntries>${sales.length}</NumberOfEntries>`);
    for (const s of sales) {
      out.push(
        `      <Invoice><InvoiceNo>${xmlEscape(s.nr_iesire)}</InvoiceNo><CustomerInfo><CustomerID>${xmlEscape(s.cod)}</CustomerID></CustomerInfo><InvoiceDate>${s.data}</InvoiceDate><DocumentTotals><GrossTotal>${s.total}</GrossTotal></DocumentTotals></Invoice>`
      );
    }
    out.push(`    </SalesInvoices>`, `    <PurchaseInvoices><NumberOfEntries>${purchases.length}</NumberOfEntries>`);
    for (const p of purchases) {
      out.push(
        `      <Invoice><InvoiceNo>${xmlEscape(p.nr_intrare)}</InvoiceNo><SupplierInfo><SupplierID>${xmlEscape(p.cod)}</SupplierID></SupplierInfo><InvoiceDate>${p.data}</InvoiceDate><DocumentTotals><GrossTotal>${p.total}</GrossTotal></DocumentTotals></Invoice>`
      );
    }
    out.push(`    </PurchaseInvoices>`);
    out.push(`    <Payments><NumberOfEntries>${payments.length}</NumberOfEntries>`);
    for (const pm of payments) {
      out.push(
        `      <Payment><PaymentRefNo>${xmlEscape(pm.ndp || String(pm.id_nota))}</PaymentRefNo><TransactionDate>${pm.data}</TransactionDate><PaymentMethod>${pm.tip === "C" ? "01" : "03"}</PaymentMethod><Description>${xmlEscape(pm.explicatie)}</Description><Amount>${pm.suma}</Amount></Payment>`
      );
    }
    out.push(`    </Payments>`);
    if (settings.include_stock && movements.length > 0) {
      out.push(`    <MovementOfGoods><NumberOfMovementLines>${movements.length}</NumberOfMovementLines>`);
      for (const mv of movements) {
        out.push(
          `      <StockMovement><MovementReference>${xmlEscape(mv.nr_doc || String(mv.id_u))}</MovementReference><MovementDate>${mv.data}</MovementDate><MovementType>${xmlEscape(mv.tip_doc)}</MovementType><Line><ProductCode>${xmlEscape(mv.cod_art)}</ProductCode><WarehouseID>${xmlEscape(mv.gestiune)}</WarehouseID><Quantity>${mv.cantitate}</Quantity><BookValue>${mv.valoare}</BookValue></Line></StockMovement>`
        );
      }
      out.push(`    </MovementOfGoods>`);
    }
    if (settings.include_assets && assetTx.length > 0) {
      out.push(`    <AssetTransactions><NumberOfAssetTransactions>${assetTx.length}</NumberOfAssetTransactions>`);
      for (const at of assetTx) {
        const dt = `${at.an}-${String(at.luna).padStart(2, "0")}-28`;
        out.push(
          `      <AssetTransaction><AssetTransactionID>DEP-${at.id}</AssetTransactionID><AssetID>${xmlEscape(at.cod)}</AssetID><AssetTransactionType>20</AssetTransactionType><AssetTransactionDate>${dt}</AssetTransactionDate><AssetTransactionValuations><AssetTransactionValuation><AssetValuationType>1</AssetValuationType><AssetTransactionAmount>${at.valoare}</AssetTransactionAmount></AssetTransactionValuation></AssetTransactionValuations></AssetTransaction>`
        );
      }
      out.push(`    </AssetTransactions>`);
    }
    out.push(`  </SourceDocuments>`, `</AuditFile>`);
    return out.join("\n") + "\n";
  }
}
