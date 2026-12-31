import {
  AuthorizationError,
  ConflictError,
  ValidationError,
  type AppCommand,
} from "@libreconta/contracts";
import {
  AuthService,
  type DbHandle,
  type UserPermissions,
  type UserRecord,
  type WorkspaceLike,
} from "@libreconta/db/browser";
import {
  AccountsRepo,
  AssetClassesRepo,
  CompanySettingsRepo,
  CustomersRepo,
  DocSeriesRepo,
  EmployeesRepo,
  ExtendedMasterRepo,
  ItemsRepo,
  ReferenceRepo,
  SavedSelectionsRepo,
  SuppliersRepo,
  TaxRegimeRepo,
  WarehousesRepo,
} from "@libreconta/domain-master";
import {
  CommercialService,
  DeferredService,
  FixedAssetsService,
  GlReportsService,
  JournalRepo,
  MaintenanceUtilitiesService,
  MonthEndClosingService,
  PartnerBalancesService,
  PeriodLockService,
  PurchasesService,
  RegenerateJournalService,
  SalesService,
  TreasuryService,
  TrialBalanceService,
} from "@libreconta/domain-accounting";
import {
  ConsumptionService,
  InventoryOperationsService,
  ProductionService,
  StockLedgerService,
  StockReportsService,
  TransferService,
  createInventoryStockPort,
} from "@libreconta/domain-inventory";
import {
  PayrollExtendedService,
  PayrollService,
  generateD112Xml,
  generateD205Xml,
  generateRevisalXml,
  validateD112Run,
} from "@libreconta/domain-payroll";
import {
  BilantService,
  EFacturaHistoryRepo,
  EFacturaSpvClient,
  ETransportService,
  IntrastatService,
  SaftConfigRepo,
  SaftService,
  SpvConfigRepo,
  VatJournalService,
  buildEFacturaUblXml,
  checkEuViesVat,
  fetchBnrFxRates,
  lookupAnafTaxpayer,
  parseBnrFxXml,
  parseUblInvoiceXml,
  type FiscalCompanyInfo,
} from "@libreconta/domain-fiscal";
import {
  exportSpreadsheetXml,
  renderAccountLedgerHtml,
  renderAccountingNoteHtml,
  renderBatchDocumentsHtml,
  renderCarteaMareHtml,
  renderCashRegisterHtml,
  renderConsumptionVoucherHtml,
  renderDeliveryNoteHtml,
  renderDocumentHtml,
  renderExpenseReportHtml,
  renderFixedAssetCardHtml,
  renderFnuassClaimHtml,
  renderIncomeCertificateHtml,
  renderInventoryRegisterHtml,
  renderLabelsHtml,
  renderMultiAccountLedgerHtml,
  renderPartnerConfirmationHtml,
  renderPayrollSheetHtml,
  renderPayslipsHtml,
  renderPhysicalInventoryHtml,
  renderProductionVoucherHtml,
  renderRepricingPvHtml,
  renderStockCardHtml,
  renderTaxDeclarationHtml,
  renderTransferNoteHtml,
  renderTrialBalanceHtml,
  renderVatJournalHtml,
  renderVoucherHtml,
  renderWarehouseReportHtml,
  renderWarrantyCertHtml,
  type PrintableDocumentData,
} from "@libreconta/reporting";
import { AuditLogger } from "./audit.ts";

export { AuthorizationError, ConflictError, ValidationError, type AppCommand };

export interface LibreContaRuntimeHooks {
  sendSmtp?: (
    cfg: {
      host: string;
      port: number;
      secure?: boolean | number;
      username?: string;
      password?: string;
      from_email: string;
      from_name?: string;
    },
    msg: { to_email: string; subject: string; body: string; html_body?: string }
  ) => Promise<{ ok: boolean; response: string }>;
  runDbfMigration?: (
    companyCod: string,
    input: { source_path: string; dry_run?: boolean }
  ) => Promise<{ tables_imported: number; rows_imported: number; status: string; details: string }>;
}

/**
 * Application Use-Case & Guard Boundary (`@libreconta/app-server`).
 * Enforces authentication, `DR_F` company access, granular RBAC permissions,
 * cross-domain Accounting <-> Inventory wiring, and atomic transactional `audit_log` recording.
 */
export class LibreContaApplication {
  readonly auth: AuthService;

  constructor(
    readonly workspace: WorkspaceLike,
    private readonly hooks?: LibreContaRuntimeHooks
  ) {
    this.auth = new AuthService(workspace.configDriver);
  }

  private getFiscalCompanyInfo(companyCod: string): FiscalCompanyInfo {
    const rec = this.workspace.getCompany(companyCod);
    let logo_data_url = "";
    let invoice_footer = "";
    try {
      const db = this.workspace.openCompanyDriver(companyCod);
      const row = db
        .query<{ logo_data_url?: string; invoice_footer?: string }>(
          `SELECT logo_data_url, invoice_footer FROM societ LIMIT 1`
        )
        .get();
      if (row) {
        logo_data_url = String(row.logo_data_url ?? "");
        invoice_footer = String(row.invoice_footer ?? "");
      }
    } catch {
      // ignore if societ not initialized yet
    }
    return {
      cui: rec?.cod_fiscal || "RO00000000",
      name: rec?.nume || `Company ${companyCod}`,
      reg_com: rec?.reg_com || "",
      caen: rec?.caen || "6201",
      address: rec?.adresa || "Romania",
      city: rec?.localitate || "Bucuresti",
      county: rec?.judet || "B",
      country: rec?.tara || "RO",
      iban: rec?.iban || "",
      logo_data_url,
      invoice_footer,
    };
  }

  private assertAccess(actor: UserRecord, companyCod: string, requiredPerm?: keyof UserPermissions): DbHandle {
    if (!this.auth.canAccessCompany(actor, companyCod)) {
      throw new AuthorizationError(`User '${actor.utilizator}' does not have access to company '${companyCod}'`);
    }
    if (requiredPerm && !this.auth.hasPermission(actor, requiredPerm)) {
      throw new AuthorizationError(
        `User '${actor.utilizator}' lacks required permission '${requiredPerm.toUpperCase()}'`
      );
    }
    // Always returns a pooled, runtime-agnostic SqliteDriver (never closes other companies' handles)
    return this.workspace.openCompanyDriver(companyCod);
  }

  /**
   * Execute a domain mutation and its `audit_log` entry atomically inside a single SQLite transaction
   * (Unit-of-Work pattern: if either domain write or audit write fails, both roll back).
   */
  private runAuditedMutation<T>(
    db: DbHandle,
    actor: UserRecord,
    action: string,
    entityType: string,
    work: () => { result: T; entityId: string | number; details?: Record<string, unknown> }
  ): T {
    const tx = db.transaction(() => {
      const { result, entityId, details } = work();
      new AuditLogger(db).record(actor, action, entityType, entityId, details ?? {});
      return result;
    });
    return tx();
  }

  async dispatch(actor: UserRecord, companyCod: string, cmd: AppCommand): Promise<unknown> {
    switch (cmd.type) {
      // --- Workspace & Companies ---
      case "company.list": {
        const all = this.workspace.listCompanies();
        return all.filter((c) => this.auth.canAccessCompany(actor, c.cod));
      }
      case "company.create": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can create companies");
        }
        return this.workspace.createCompany(cmd.payload);
      }
      case "company.updateProfile": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can update company fiscal profile");
        }
        const updated = this.workspace.updateCompanyProfile(companyCod, cmd.payload);
        const db = this.workspace.openCompanyDriver(companyCod);
        new AuditLogger(db).record(actor, cmd.type, "company", companyCod, { ...cmd.payload });
        return updated;
      }
      case "company.settings.get": {
        const db = this.assertAccess(actor, companyCod);
        const repo = new CompanySettingsRepo(db);
        return {
          company: this.workspace.getCompany(companyCod),
          societ: repo.getSociet(),
          autoAccounts: repo.getAutoAccounts(),
        };
      }
      case "company.settings.saveSociet": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can update company settings");
        }
        const db = this.assertAccess(actor, companyCod);
        const repo = new CompanySettingsRepo(db);
        const societ = this.runAuditedMutation(db, actor, cmd.type, "societ", () => {
          const saved = repo.saveSociet(cmd.payload.societ as any);
          return { result: saved, entityId: companyCod, details: { caen: saved.cod_caen, plata_tva: saved.plata_tva } };
        });
        const addrParts = [
          societ.strada && `Str. ${societ.strada}`,
          societ.nr && `nr. ${societ.nr}`,
          societ.bl && `bl. ${societ.bl}`,
          societ.sc && `sc. ${societ.sc}`,
          societ.et && `et. ${societ.et}`,
          societ.ap && `ap. ${societ.ap}`,
          societ.sect && `sector ${societ.sect}`,
        ].filter(Boolean);
        const company = this.workspace.updateCompanyProfile(companyCod, {
          ...cmd.payload.profile,
          adresa: addrParts.length ? addrParts.join(", ") : cmd.payload.profile?.adresa,
          localitate: societ.localitate || cmd.payload.profile?.localitate,
          judet: societ.a_jud || cmd.payload.profile?.judet,
          caen: societ.cod_caen || cmd.payload.profile?.caen,
          banca: societ.b1 || cmd.payload.profile?.banca,
          iban: societ.c1 || cmd.payload.profile?.iban,
          is_tva: societ.plata_tva !== 3,
          is_tvai: Boolean(societ.is_tvai),
        });
        return { company, societ };
      }
      case "company.settings.saveAutoAccounts": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can modify Conturi automate");
        }
        const db = this.assertAccess(actor, companyCod);
        return this.runAuditedMutation(db, actor, cmd.type, "c_conf", () => {
          const result = new CompanySettingsRepo(db).saveAutoAccounts(cmd.payload);
          return { result, entityId: companyCod, details: { updatedKeys: Object.keys(cmd.payload).length } };
        });
      }
      case "company.settings.resetAutoAccounts": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can reset Conturi automate");
        }
        const db = this.assertAccess(actor, companyCod);
        return this.runAuditedMutation(db, actor, cmd.type, "c_conf", () => {
          const result = new CompanySettingsRepo(db).resetAutoAccounts();
          return { result, entityId: companyCod };
        });
      }
      case "company.backup": {
        const db = this.assertAccess(actor, companyCod);
        const path = this.workspace.backupCompany(companyCod);
        new AuditLogger(db).record(actor, cmd.type, "company", companyCod, { path });
        return { path };
      }
      case "company.archive": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can archive or restore companies");
        }
        return this.workspace.archiveCompany(cmd.payload.cod, cmd.payload.archived);
      }
      case "company.delete": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can delete companies");
        }
        return this.workspace.deleteCompany(cmd.payload.cod);
      }
      case "company.copy": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can copy companies");
        }
        return this.workspace.copyCompany(cmd.payload.sourceCod, cmd.payload.targetCod, cmd.payload.targetName);
      }
      case "company.setPassword": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can set company passwords");
        }
        this.workspace.setCompanyPassword(cmd.payload.cod, cmd.payload.password);
        return { ok: true, has_password: Boolean(cmd.payload.password) };
      }
      case "company.verifyPassword": {
        const valid = this.workspace.verifyCompanyPassword(cmd.payload.cod, cmd.payload.password);
        return { valid };
      }
      case "period.status": {
        const db = this.assertAccess(actor, companyCod);
        return new PeriodLockService(db).isMonthClosed(cmd.payload.year, cmd.payload.month);
      }

      // --- Users & RBAC (`admin` / `admin_special`) ---
      case "user.list": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can manage users");
        }
        return this.auth.listUsers();
      }
      case "user.create": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can create users");
        }
        const cod = cmd.payload.cod?.trim() || this.auth.nextUserCode();
        return this.auth.createUser({ ...cmd.payload, cod });
      }
      case "user.update": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can update users");
        }
        const { cod, ...patch } = cmd.payload;
        return this.auth.updateUser(cod, patch);
      }
      case "user.delete": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can delete users");
        }
        return this.auth.deleteUser(cmd.payload.cod);
      }
      case "user.companies.get": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can inspect company access rights");
        }
        return this.auth.listUserCompanies(cmd.payload.userCod);
      }
      case "user.companies.set": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can modify company access rights");
        }
        return this.auth.setUserCompanies(cmd.payload.userCod, cmd.payload.companyCodes);
      }

      // --- Document Series (`marje`), Tax Regime (`adsoc_tva`), Saved Selections (`selver`) ---
      case "docSeries.list": {
        const db = this.assertAccess(actor, companyCod);
        return new DocSeriesRepo(db).list(cmd.payload?.doc_type);
      }
      case "docSeries.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "doc_series", () => {
          const result = new DocSeriesRepo(db).create(cmd.payload);
          return { result, entityId: result.id, details: { doc_type: result.doc_type, series: result.series } };
        });
      }
      case "docSeries.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "doc_series", () => {
          const { id, ...patch } = cmd.payload;
          const result = new DocSeriesRepo(db).update(id, patch);
          return { result, entityId: result.id, details: { series: result.series } };
        });
      }
      case "docSeries.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "doc_series", () => {
          const result = new DocSeriesRepo(db).delete(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "docSeries.next": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "doc_series", () => {
          const result = new DocSeriesRepo(db).allocateNext(cmd.payload.doc_type, cmd.payload.branch);
          return { result, entityId: result.id, details: { formatted: result.formatted } };
        });
      }
      case "taxRegime.list": {
        const db = this.assertAccess(actor, companyCod);
        return new TaxRegimeRepo(db).list();
      }
      case "taxRegime.create": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can modify tax regime history");
        }
        const db = this.assertAccess(actor, companyCod);
        return this.runAuditedMutation(db, actor, cmd.type, "tax_regime_history", () => {
          const result = new TaxRegimeRepo(db).create(cmd.payload);
          return { result, entityId: result.id, details: { valid_from: result.valid_from, vat: result.vat_regime } };
        });
      }
      case "taxRegime.update": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can modify tax regime history");
        }
        const db = this.assertAccess(actor, companyCod);
        return this.runAuditedMutation(db, actor, cmd.type, "tax_regime_history", () => {
          const { id, ...patch } = cmd.payload;
          const result = new TaxRegimeRepo(db).update(id, patch);
          return { result, entityId: result.id };
        });
      }
      case "taxRegime.delete": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can modify tax regime history");
        }
        const db = this.assertAccess(actor, companyCod);
        return this.runAuditedMutation(db, actor, cmd.type, "tax_regime_history", () => {
          const result = new TaxRegimeRepo(db).delete(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "selection.list": {
        const db = this.assertAccess(actor, companyCod);
        return new SavedSelectionsRepo(db).list(cmd.payload?.screen);
      }
      case "selection.save": {
        const db = this.assertAccess(actor, companyCod);
        return new SavedSelectionsRepo(db).save(cmd.payload);
      }
      case "selection.delete": {
        const db = this.assertAccess(actor, companyCod);
        return new SavedSelectionsRepo(db).delete(cmd.payload.id);
      }

      // --- Master Data ---
      case "account.list": {
        const db = this.assertAccess(actor, companyCod);
        return new AccountsRepo(db).list(cmd.payload);
      }
      case "account.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "conturi", () => {
          const result = new AccountsRepo(db).create(cmd.payload);
          return { result, entityId: result.cont, details: { denumire: result.denumire } };
        });
      }
      case "account.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "conturi", () => {
          const { cont, ...patch } = cmd.payload;
          const result = new AccountsRepo(db).update(cont, patch);
          return { result, entityId: result.cont, details: { denumire: result.denumire } };
        });
      }
      case "account.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "conturi", () => {
          const result = new AccountsRepo(db).delete(cmd.payload.cont);
          return { result, entityId: cmd.payload.cont };
        });
      }
      case "supplier.list": {
        const db = this.assertAccess(actor, companyCod);
        return new SuppliersRepo(db).list(cmd.payload);
      }
      case "supplier.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "furnizori", () => {
          const result = new SuppliersRepo(db).create(cmd.payload);
          return { result, entityId: result.cod, details: { denumire: result.denumire } };
        });
      }
      case "supplier.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "furnizori", () => {
          const { cod, ...patch } = cmd.payload;
          const result = new SuppliersRepo(db).update(cod, patch);
          return { result, entityId: result.cod, details: { denumire: result.denumire } };
        });
      }
      case "supplier.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "furnizori", () => {
          const result = new SuppliersRepo(db).delete(cmd.payload.cod);
          return { result, entityId: cmd.payload.cod };
        });
      }
      case "customer.list": {
        const db = this.assertAccess(actor, companyCod);
        return new CustomersRepo(db).list(cmd.payload);
      }
      case "customer.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "clienti", () => {
          const result = new CustomersRepo(db).create(cmd.payload);
          return { result, entityId: result.cod, details: { denumire: result.denumire } };
        });
      }
      case "customer.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "clienti", () => {
          const { cod, ...patch } = cmd.payload;
          const result = new CustomersRepo(db).update(cod, patch);
          return { result, entityId: result.cod, details: { denumire: result.denumire } };
        });
      }
      case "customer.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "clienti", () => {
          const result = new CustomersRepo(db).delete(cmd.payload.cod);
          return { result, entityId: cmd.payload.cod };
        });
      }
      case "item.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ItemsRepo(db).list(cmd.payload);
      }
      case "item.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "articole", () => {
          const result = new ItemsRepo(db).create(cmd.payload);
          return { result, entityId: result.cod, details: { denumire: result.denumire } };
        });
      }
      case "item.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "articole", () => {
          const { cod, ...patch } = cmd.payload;
          const result = new ItemsRepo(db).update(cod, patch);
          return { result, entityId: result.cod, details: { denumire: result.denumire } };
        });
      }
      case "item.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "articole", () => {
          const result = new ItemsRepo(db).delete(cmd.payload.cod);
          return { result, entityId: cmd.payload.cod };
        });
      }
      case "warehouse.list": {
        const db = this.assertAccess(actor, companyCod);
        return new WarehousesRepo(db).list();
      }
      case "warehouse.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "gestiuni", () => {
          const result = new WarehousesRepo(db).create(cmd.payload);
          return { result, entityId: result.cod, details: { denumire: result.denumire } };
        });
      }
      case "warehouse.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "gestiuni", () => {
          const { cod, ...patch } = cmd.payload;
          const result = new WarehousesRepo(db).update(cod, patch);
          return { result, entityId: result.cod, details: { denumire: result.denumire } };
        });
      }
      case "warehouse.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "gestiuni", () => {
          const result = new WarehousesRepo(db).delete(cmd.payload.cod);
          return { result, entityId: cmd.payload.cod };
        });
      }
      case "employee.list": {
        const db = this.assertAccess(actor, companyCod);
        return new EmployeesRepo(db).list(cmd.payload);
      }
      case "employee.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "salariati", () => {
          const result = new EmployeesRepo(db).create(cmd.payload);
          return { result, entityId: result.cod, details: { nume: `${result.nume} ${result.prenume}` } };
        });
      }
      case "employee.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "salariati", () => {
          const { cod, ...patch } = cmd.payload;
          const result = new EmployeesRepo(db).update(cod, patch);
          return { result, entityId: result.cod, details: { nume: `${result.nume} ${result.prenume}` } };
        });
      }
      case "employee.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "salariati", () => {
          const result = new EmployeesRepo(db).delete(cmd.payload.cod);
          return { result, entityId: cmd.payload.cod };
        });
      }
      case "reference.summary": {
        const db = this.assertAccess(actor, companyCod);
        const ref = new ReferenceRepo(db);
        return {
          counties: ref.listCounties(),
          currencies: ref.listCurrencies(),
          units: ref.listUnits(),
        };
      }
      case "statutory.rates": {
        const db = this.assertAccess(actor, companyCod);
        const ref = new ReferenceRepo(db);
        const asOf = cmd.payload?.asOfDate;
        return {
          vatRates: ref.getEffectiveVatRates(asOf),
          payrollRates: ref.getEffectivePayrollRates(asOf),
        };
      }

      // --- Accounting & Documents (cross-domain wired with Inventory StockMovementPort) ---
      case "purchase.list": {
        const db = this.assertAccess(actor, companyCod);
        return new PurchasesService(db).list(cmd.payload);
      }
      case "purchase.get": {
        const db = this.assertAccess(actor, companyCod);
        return new PurchasesService(db).getWithLines(cmd.payload.id_intrare);
      }
      case "purchase.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "intrari", () => {
          const result = new PurchasesService(db, createInventoryStockPort(db)).create(cmd.payload);
          return { result, entityId: result.id_intrare, details: { nr: result.nr_intrare, total: result.total } };
        });
      }
      case "purchase.validate": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "intrari", () => {
          const result = new PurchasesService(db, createInventoryStockPort(db)).validate(cmd.payload.id_intrare);
          return { result, entityId: result.id_intrare, details: { nr: result.nr_intrare } };
        });
      }
      case "purchase.unvalidate": {
        const db = this.assertAccess(actor, companyCod, "drdeval");
        return this.runAuditedMutation(db, actor, cmd.type, "intrari", () => {
          const result = new PurchasesService(db, createInventoryStockPort(db)).unvalidate(cmd.payload.id_intrare);
          return { result, entityId: result.id_intrare, details: { nr: result.nr_intrare } };
        });
      }
      case "purchase.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "intrari", () => {
          const { id_intrare, ...input } = cmd.payload;
          const result = new PurchasesService(db, createInventoryStockPort(db)).update(id_intrare, input);
          return { result, entityId: result.id_intrare, details: { nr: result.nr_intrare, total: result.total } };
        });
      }
      case "purchase.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "intrari", () => {
          const result = new PurchasesService(db, createInventoryStockPort(db)).delete(cmd.payload.id_intrare);
          return { result, entityId: cmd.payload.id_intrare };
        });
      }
      case "purchase.storno": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "intrari", () => {
          const result = new PurchasesService(db, createInventoryStockPort(db)).storno(
            cmd.payload.id_intrare,
            cmd.payload.data
          );
          return { result, entityId: result.id_intrare, details: { nr: result.nr_intrare, from: cmd.payload.id_intrare } };
        });
      }
      case "sale.list": {
        const db = this.assertAccess(actor, companyCod);
        return new SalesService(db).list(cmd.payload);
      }
      case "sale.get": {
        const db = this.assertAccess(actor, companyCod);
        return new SalesService(db).getWithLines(cmd.payload.id_iesire);
      }
      case "sale.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "iesiri", () => {
          const result = new SalesService(db, createInventoryStockPort(db)).create(cmd.payload);
          return { result, entityId: result.id_iesire, details: { nr: result.nr_iesire, total: result.total } };
        });
      }
      case "sale.validate": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "iesiri", () => {
          const result = new SalesService(db, createInventoryStockPort(db)).validate(cmd.payload.id_iesire, {
            method: cmd.payload.method,
          });
          return { result, entityId: result.id_iesire, details: { nr: result.nr_iesire } };
        });
      }
      case "sale.unvalidate": {
        const db = this.assertAccess(actor, companyCod, "drdeval");
        return this.runAuditedMutation(db, actor, cmd.type, "iesiri", () => {
          const result = new SalesService(db, createInventoryStockPort(db)).unvalidate(cmd.payload.id_iesire);
          return { result, entityId: result.id_iesire, details: { nr: result.nr_iesire } };
        });
      }
      case "sale.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "iesiri", () => {
          const { id_iesire, ...input } = cmd.payload;
          const result = new SalesService(db, createInventoryStockPort(db)).update(id_iesire, input);
          return { result, entityId: result.id_iesire, details: { nr: result.nr_iesire, total: result.total } };
        });
      }
      case "sale.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "iesiri", () => {
          const result = new SalesService(db, createInventoryStockPort(db)).delete(cmd.payload.id_iesire);
          return { result, entityId: cmd.payload.id_iesire };
        });
      }
      case "sale.storno": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "iesiri", () => {
          const result = new SalesService(db, createInventoryStockPort(db)).storno(
            cmd.payload.id_iesire,
            cmd.payload.data
          );
          return { result, entityId: result.id_iesire, details: { nr: result.nr_iesire, from: cmd.payload.id_iesire } };
        });
      }
      case "treasury.paySupplier": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, "intrari", () => {
          const result = new TreasuryService(db).paySupplierInvoice(cmd.payload);
          return {
            result,
            entityId: cmd.payload.id_intrare,
            details: { suma: cmd.payload.suma, id_nota: result.id_nota },
          };
        });
      }
      case "treasury.collectCustomer": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, "iesiri", () => {
          const result = new TreasuryService(db).collectCustomerInvoice(cmd.payload);
          return {
            result,
            entityId: cmd.payload.id_iesire,
            details: { suma: cmd.payload.suma, id_nota: result.id_nota },
          };
        });
      }
      case "treasury.register": {
        const db = this.assertAccess(actor, companyCod);
        return new TreasuryService(db).getRegister(cmd.payload);
      }
      case "treasury.documentSettlements": {
        const db = this.assertAccess(actor, companyCod);
        const isPurch = cmd.payload.kind === "purchase";
        const doc = isPurch
          ? new PurchasesService(db).getById(cmd.payload.doc_id)
          : new SalesService(db).getById(cmd.payload.doc_id);
        if (!doc) return [];
        const nr = isPurch ? (doc as { nr_intrare: string }).nr_intrare : (doc as { nr_iesire: string }).nr_iesire;
        const cont = isPurch ? (doc as { cont_fur: string }).cont_fur : (doc as { cont_cli: string }).cont_cli;
        return db
          .query<
            { id_nota: number; data: string; ndp: string; fel_d: string; cont_d: string; cont_c: string; suma: string; explicatie: string },
            [string, string, string]
          >(
            `SELECT id_nota, data, ndp, fel_d, cont_d, cont_c, suma, explicatie
             FROM registru
             WHERE (cont_d = ? OR cont_c = ?) AND tip IN ('B', 'C') AND explicatie LIKE ?
             ORDER BY data ASC, id_nota ASC`
          )
          .all(cont, cont, `%${nr}%`);
      }
      case "treasury.postOperation": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, "registru", () => {
          const result = new TreasuryService(db).postOperation(cmd.payload);
          return {
            result,
            entityId: result.id_nota,
            details: { account: cmd.payload.account, direction: cmd.payload.direction, suma: cmd.payload.suma },
          };
        });
      }
      case "treasury.settleFifo": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, cmd.payload.kind === "supplier" ? "intrari" : "iesiri", () => {
          const result = new TreasuryService(db).settlePartnerFifo(cmd.payload);
          return {
            result,
            entityId: cmd.payload.partner_cod,
            details: { allocated: result.total_allocated, count: result.settled_invoices.length },
          };
        });
      }
      case "partners.aging": {
        const db = this.assertAccess(actor, companyCod);
        return new PartnerBalancesService(db).getAgingReport(cmd.payload);
      }
      case "partners.settleAdvance": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, cmd.payload.kind === "supplier" ? "intrari" : "iesiri", () => {
          const result = new PartnerBalancesService(db).settleAdvance(cmd.payload);
          return { result, entityId: cmd.payload.doc_id, details: { suma: cmd.payload.suma, id_nota: result.id_nota } };
        });
      }
      case "partners.writeOffResidual": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, cmd.payload.kind === "supplier" ? "intrari" : "iesiri", () => {
          const result = new PartnerBalancesService(db).writeOffResidual(cmd.payload);
          return { result, entityId: cmd.payload.doc_id, details: { written_off: result.written_off } };
        });
      }
      case "journal.list": {
        const db = this.assertAccess(actor, companyCod);
        return new JournalRepo(db).listEntries(cmd.payload);
      }
      case "journal.post": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "registru", () => {
          const result = new JournalRepo(db).createManualEntry(cmd.payload);
          return {
            result,
            entityId: result.id_nota,
            details: { cont_d: result.cont_d, cont_c: result.cont_c, suma: result.suma },
          };
        });
      }
      case "journal.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "registru", () => {
          const { id_nota, ...patch } = cmd.payload;
          const result = new JournalRepo(db).updateManualEntry(id_nota, patch);
          return {
            result,
            entityId: result.id_nota,
            details: { cont_d: result.cont_d, cont_c: result.cont_c, suma: result.suma },
          };
        });
      }
      case "journal.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "registru", () => {
          const result = new JournalRepo(db).deleteManualEntry(cmd.payload.id_nota);
          return { result, entityId: cmd.payload.id_nota };
        });
      }
      case "journal.ledger": {
        const db = this.assertAccess(actor, companyCod);
        return new JournalRepo(db).accountLedger(cmd.payload.cont, cmd.payload.fromDate, cmd.payload.toDate);
      }
      case "journal.currencyLedger": {
        const db = this.assertAccess(actor, companyCod);
        return new GlReportsService(db).currencyAccountLedger(
          cmd.payload.cont,
          cmd.payload.currency,
          cmd.payload.fromDate,
          cmd.payload.toDate
        );
      }
      case "journal.regenerate": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "registru", () => {
          const result = new RegenerateJournalService(db, createInventoryStockPort(db)).regenerateRange(
            cmd.payload.fromDate,
            cmd.payload.toDate
          );
          return { result, entityId: `${cmd.payload.fromDate}:${cmd.payload.toDate}`, details: { ...result } };
        });
      }

      // --- Fixed Assets (`imobilizari_clase` / `imobilizari`) & Deferred 471/472 (`cv_avans`) ---
      case "assetClass.list": {
        const db = this.assertAccess(actor, companyCod);
        return new AssetClassesRepo(db).list(cmd.payload?.search);
      }
      case "assetClass.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "imobilizari_clase", () => {
          const result = new AssetClassesRepo(db).create(cmd.payload);
          return { result, entityId: result.cod };
        });
      }
      case "assetClass.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "imobilizari_clase", () => {
          const { cod, ...patch } = cmd.payload;
          const result = new AssetClassesRepo(db).update(cod, patch);
          return { result, entityId: result.cod };
        });
      }
      case "assetClass.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "imobilizari_clase", () => {
          const result = new AssetClassesRepo(db).delete(cmd.payload.cod);
          return { result, entityId: cmd.payload.cod };
        });
      }
      case "fixedAsset.list": {
        const db = this.assertAccess(actor, companyCod);
        return new FixedAssetsService(db).list(cmd.payload);
      }
      case "fixedAsset.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "imobilizari", () => {
          const result = new FixedAssetsService(db).create(cmd.payload);
          return { result, entityId: result.id, details: { cod: result.cod, valoare: result.valoare_intrare } };
        });
      }
      case "fixedAsset.update": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "imobilizari", () => {
          const { id, ...patch } = cmd.payload;
          const result = new FixedAssetsService(db).update(id, patch);
          return { result, entityId: result.id };
        });
      }
      case "fixedAsset.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "imobilizari", () => {
          const result = new FixedAssetsService(db).delete(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "fixedAsset.revalue": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "imobilizari", () => {
          const result = new FixedAssetsService(db).revalue(cmd.payload);
          return { result, entityId: cmd.payload.id, details: { new_value: cmd.payload.new_value, id_nota: result.id_nota } };
        });
      }
      case "fixedAsset.dispose": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "imobilizari", () => {
          const result = new FixedAssetsService(db).dispose(cmd.payload);
          return { result, entityId: cmd.payload.id, details: { stare: cmd.payload.stare, id_nota: result.id_nota } };
        });
      }
      case "fixedAsset.depreciate": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "imobilizari", () => {
          const result = new FixedAssetsService(db).runMonthlyDepreciation(cmd.payload.year, cmd.payload.month);
          return { result, entityId: `${cmd.payload.year}-${cmd.payload.month}`, details: { total: result.total_depreciation } };
        });
      }
      case "deferred.list": {
        const db = this.assertAccess(actor, companyCod);
        return new DeferredService(db).list(cmd.payload);
      }
      case "deferred.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "cv_avans", () => {
          const result = new DeferredService(db).create(cmd.payload);
          return { result, entityId: result.id, details: { tip: result.tip, total: result.valoare_totala } };
        });
      }
      case "deferred.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "cv_avans", () => {
          const result = new DeferredService(db).delete(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "deferred.allocate": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "cv_avans", () => {
          const result = new DeferredService(db).runMonthlyAllocation(cmd.payload.year, cmd.payload.month);
          return { result, entityId: `${cmd.payload.year}-${cmd.payload.month}`, details: { count: result.items_allocated } };
        });
      }

      // --- Closing (`inchidere`) ---
      case "closing.closeVat": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "inchideri", () => {
          const result = new MonthEndClosingService(db).closeVat(cmd.payload.year, cmd.payload.month);
          return { result, entityId: `${cmd.payload.year}-${cmd.payload.month}`, details: { ...result } };
        });
      }
      case "closing.closeIncomeExpense": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "inchideri", () => {
          const result = new MonthEndClosingService(db).closeIncomeExpense(cmd.payload.year, cmd.payload.month);
          return { result, entityId: `${cmd.payload.year}-${cmd.payload.month}`, details: { ...result } };
        });
      }
      case "closing.revalueFx": {
        const db = this.assertAccess(actor, companyCod, "drval");
        const rates =
          cmd.payload.rates ??
          Object.fromEntries(new ReferenceRepo(db).listCurrencies().map((c) => [c.cod.toUpperCase(), c.curs_an]));
        return this.runAuditedMutation(db, actor, cmd.type, "inchideri", () => {
          const result = new MonthEndClosingService(db).revalueFx(cmd.payload.year, cmd.payload.month, rates);
          return { result, entityId: `${cmd.payload.year}-${cmd.payload.month}`, details: { ...result } };
        });
      }
      case "closing.dischargeRetail": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "inchideri", () => {
          const result = new MonthEndClosingService(db).dischargeRetailGoods(cmd.payload.year, cmd.payload.month);
          return { result, entityId: `${cmd.payload.year}-${cmd.payload.month}`, details: { ...result } };
        });
      }
      case "closing.computeTax": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "inchideri", () => {
          const result = new MonthEndClosingService(db).computeAndPostTax(cmd.payload);
          return { result, entityId: `${cmd.payload.year}-${cmd.payload.month}`, details: { ...result } };
        });
      }
      case "closing.closeYearEnd": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "inchideri", () => {
          const result = new MonthEndClosingService(db).closeYearEnd(cmd.payload.year);
          return { result, entityId: String(cmd.payload.year), details: { ...result } };
        });
      }
      case "closing.reopenYearEnd": {
        const db = this.assertAccess(actor, companyCod, "drdeval");
        return this.runAuditedMutation(db, actor, cmd.type, "inchideri", () => {
          new MonthEndClosingService(db).reopenYearEnd(cmd.payload.year);
          return { result: { reopened: true, year: cmd.payload.year }, entityId: String(cmd.payload.year) };
        });
      }
      case "closing.taxDeclaration": {
        const db = this.assertAccess(actor, companyCod);
        const co = this.getFiscalCompanyInfo(companyCod);
        const mm = String(cmd.payload.month).padStart(2, "0");
        const ld = new Date(Date.UTC(cmd.payload.year, cmd.payload.month, 0)).getUTCDate();
        const fromDate = `${cmd.payload.year}-01-01`;
        const toDate = `${cmd.payload.year}-${mm}-${String(ld).padStart(2, "0")}`;
        const tb = new TrialBalanceService(db).generate(fromDate, toDate, { syntheticOnly: true });
        const findBal = (cont: string, side: "d" | "c") => {
          const l = tb.lines.find((x) => x.cont === cont);
          return l ? (side === "d" ? l.sf_d : l.sf_c) : "0.00";
        };
        const turnover = tb.lines
          .filter((l) => l.cont.startsWith("70"))
          .reduce((acc, l) => acc + Number(l.ts_c) - Number(l.ts_d), 0)
          .toFixed(2);
        const titles: Record<string, string> = {
          D100: "Obligații de plată la bugetul de stat",
          D101: "Declarație anuală privind impozitul pe profit",
          D094: "Declarație privind cifra de afaceri (perioadă fiscală TVA)",
          D392: "Declarație informativă privind livrările și achizițiile (Art. 310)",
          D700: "Declarație de mențiuni (modificare vector fiscal)",
          D177: "Cerere redirecționare impozit pe profit/micro (sponsorizare)",
          D710: "Declarație rectificativă obligații la bugetul de stat",
        };
        const rows = [
          { label: "Cifră de afaceri cumulată (70x)", value: turnover },
          { label: "Impozit pe profit datorat (4411)", value: findBal("4411", "c") },
          { label: "Impozit venit microîntreprindere (4418)", value: findBal("4418", "c") },
          { label: "TVA de plată (4423)", value: findBal("4423", "c") },
          { label: "TVA de recuperat (4424)", value: findBal("4424", "d") },
          { label: "Rezultat net curent (121)", value: (Number(findBal("121", "c")) - Number(findBal("121", "d"))).toFixed(2) },
        ];
        const html = renderTaxDeclarationHtml(co, {
          form: cmd.payload.form,
          title: titles[cmd.payload.form] ?? cmd.payload.form,
          periodLabel: `${mm}/${cmd.payload.year}`,
          rows,
        });
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<declaratie form="${cmd.payload.form}" an="${cmd.payload.year}" luna="${cmd.payload.month}" cui="${co.cui.replace(/^RO/i, "")}" cifraAfaceri="${turnover}" impozitProfit="${findBal("4411", "c")}" impozitMicro="${findBal("4418", "c")}"/>\n`;
        return { form: cmd.payload.form, html, xml, rows };
      }
      case "closing.reopenMonth": {
        const db = this.assertAccess(actor, companyCod, "drdeval");
        return this.runAuditedMutation(db, actor, cmd.type, "inchideri", () => {
          new MonthEndClosingService(db).reopenMonth(cmd.payload.year, cmd.payload.month);
          return { result: { reopened: true }, entityId: `${cmd.payload.year}-${cmd.payload.month}` };
        });
      }
      case "trialBalance.generate": {
        const db = this.assertAccess(actor, companyCod);
        return new TrialBalanceService(db).generate(cmd.payload.fromDate, cmd.payload.toDate, {
          syntheticOnly: cmd.payload.syntheticOnly,
          currency: cmd.payload.currency,
          accountPrefix: cmd.payload.accountPrefix,
        });
      }
      case "trialBalance.compare": {
        const db = this.assertAccess(actor, companyCod);
        return new TrialBalanceService(db).compare(
          cmd.payload.fromA,
          cmd.payload.toA,
          cmd.payload.fromB,
          cmd.payload.toB,
          cmd.payload.syntheticOnly
        );
      }

      // --- Inventory ---
      case "stock.balance": {
        const db = this.assertAccess(actor, companyCod);
        return new StockLedgerService(db).getStockBalance(cmd.payload.cod_art, cmd.payload.gestiune);
      }
      case "stock.receive": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "miscari", () => {
          const idU = new StockLedgerService(db).receiveGoods(cmd.payload);
          return {
            result: { id_u: idU },
            entityId: idU,
            details: { cod_art: cmd.payload.cod_art, qty: cmd.payload.cantitate },
          };
        });
      }
      case "stock.consume": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "bonuri", () => {
          const result = new ConsumptionService(db).createAndValidate(cmd.payload);
          return {
            result,
            entityId: result.voucher.id,
            details: { nr: result.voucher.nr, valoare: result.voucher.valoare },
          };
        });
      }
      case "stock.consume.unvalidate": {
        const db = this.assertAccess(actor, companyCod, "drdeval");
        return this.runAuditedMutation(db, actor, cmd.type, "bonuri", () => {
          const result = new ConsumptionService(db).unvalidate(cmd.payload.voucher_id);
          return { result, entityId: result.id, details: { nr: result.nr } };
        });
      }
      case "stock.recalculate": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "miscari", () => {
          const deltas = new StockLedgerService(db).recalculateItemStock(
            cmd.payload.cod_art,
            cmd.payload.gestiune,
            cmd.payload.method ?? "FIFO"
          );
          return {
            result: { deltas },
            entityId: `${cmd.payload.gestiune}:${cmd.payload.cod_art}`,
            details: { changed: deltas.length },
          };
        });
      }
      case "stock.transfer": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "transferuri", () => {
          const result = new TransferService(db).transfer(cmd.payload);
          return { result, entityId: result.id, details: { nr: result.nr, total: result.total_value } };
        });
      }
      case "stock.transfer.list": {
        const db = this.assertAccess(actor, companyCod);
        return new TransferService(db).list(cmd.payload);
      }
      case "stock.transfer.unvalidate": {
        const db = this.assertAccess(actor, companyCod, "drdeval");
        return this.runAuditedMutation(db, actor, cmd.type, "transferuri", () => {
          const result = new TransferService(db).unvalidate(cmd.payload.id);
          return { result, entityId: result.id, details: { nr: result.nr } };
        });
      }
      case "stock.openLots": {
        const db = this.assertAccess(actor, companyCod);
        return new StockLedgerService(db).getOpenLots(cmd.payload.cod_art, cmd.payload.gestiune);
      }
      case "stock.consume.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ConsumptionService(db).list(cmd.payload);
      }
      case "stock.oi.list": {
        const db = this.assertAccess(actor, companyCod);
        return new InventoryOperationsService(db).listOI(cmd.payload?.stare);
      }
      case "stock.oi.putIntoUse": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "obiecte_inventar", () => {
          const result = new InventoryOperationsService(db).putIntoUseOI(cmd.payload);
          return { result, entityId: result.id, details: { nr: result.nr_bon, val: result.valoare } };
        });
      }
      case "stock.oi.scrap": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "obiecte_inventar", () => {
          const result = new InventoryOperationsService(db).scrapOI(cmd.payload.id);
          return { result, entityId: result.id };
        });
      }
      case "stock.opening.receive": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "miscari", () => {
          const result = new InventoryOperationsService(db).receiveOpeningStock(cmd.payload);
          return { result, entityId: cmd.payload.data, details: { imported: result.imported } };
        });
      }
      case "stock.manualDischarge": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "miscari", () => {
          const result = new InventoryOperationsService(db).manualDischarge(cmd.payload);
          return { result, entityId: cmd.payload.lot_id_u, details: { cost: result.cost } };
        });
      }
      case "stock.importText": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "miscari", () => {
          const result = new InventoryOperationsService(db).importStockText(cmd.payload);
          return { result, entityId: cmd.payload.data, details: { ...result } };
        });
      }
      case "stock.reprice.list": {
        const db = this.assertAccess(actor, companyCod);
        return new InventoryOperationsService(db).listRepricings();
      }
      case "stock.reprice.create": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "pv_repricing", () => {
          const result = new InventoryOperationsService(db).repriceRetail(cmd.payload);
          return { result, entityId: result.id, details: { nr_pv: result.nr_pv } };
        });
      }
      case "stock.special.mergeItem": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "miscari", () => {
          const result = new InventoryOperationsService(db).bulkMergeItem(cmd.payload.from_cod, cmd.payload.to_cod);
          return { result, entityId: `${cmd.payload.from_cod}->${cmd.payload.to_cod}`, details: { ...result } };
        });
      }
      case "stock.serial.list": {
        const db = this.assertAccess(actor, companyCod);
        return new InventoryOperationsService(db).listSerials(cmd.payload);
      }
      case "stock.serial.record": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return new InventoryOperationsService(db).recordSerial(cmd.payload);
      }
      case "stock.serial.issue": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return new InventoryOperationsService(db).issueSerial(cmd.payload.id, cmd.payload.nr_doc_out);
      }
      case "stock.inventory.list": {
        const db = this.assertAccess(actor, companyCod);
        return new InventoryOperationsService(db).listPhysicalInventory();
      }
      case "stock.inventory.record": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "inventar_fizic", () => {
          const result = new InventoryOperationsService(db).recordPhysicalInventory(cmd.payload);
          return { result, entityId: result.id, details: { diff: result.diferenta } };
        });
      }
      case "stock.report.situation": {
        const db = this.assertAccess(actor, companyCod);
        return new StockReportsService(db).stockSituation(cmd.payload);
      }
      case "stock.report.card": {
        const db = this.assertAccess(actor, companyCod);
        return new StockReportsService(db).itemStockCard(cmd.payload);
      }
      case "stock.report.warehouse": {
        const db = this.assertAccess(actor, companyCod);
        return new StockReportsService(db).warehouseManagementReport(cmd.payload);
      }
      case "stock.report.supply": {
        const db = this.assertAccess(actor, companyCod);
        return new StockReportsService(db).supplyReport(cmd.payload.fromDate, cmd.payload.toDate);
      }
      case "stock.report.sales": {
        const db = this.assertAccess(actor, companyCod);
        return new StockReportsService(db).salesAnalysisReport(cmd.payload.fromDate, cmd.payload.toDate);
      }
      case "stock.report.sgr": {
        const db = this.assertAccess(actor, companyCod);
        return new StockReportsService(db).sgrPackagingReport(cmd.payload.fromDate, cmd.payload.toDate);
      }

      // --- Production & BOM Recipes ---
      case "production.recipe.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ProductionService(db).listRecipes();
      }
      case "production.recipe.save": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "art_ante", () => {
          const svc = new ProductionService(db);
          svc.defineRecipe(cmd.payload);
          return {
            result: { saved: true, finished_cod: cmd.payload.finished_cod },
            entityId: cmd.payload.finished_cod,
            details: { ingredients: cmd.payload.ingredients.length },
          };
        });
      }
      case "production.recipe.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "art_ante", () => {
          const result = new ProductionService(db).deleteRecipe(cmd.payload.finished_cod);
          return { result, entityId: cmd.payload.finished_cod };
        });
      }
      case "production.order.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ProductionService(db).listOrders(cmd.payload);
      }
      case "production.produce": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "miscari", () => {
          const result = new ProductionService(db).produce(cmd.payload);
          return {
            result,
            entityId: result.doc_id,
            details: { finished_cod: result.finished_cod, qty: result.quantity_produced, cost: result.total_production_cost },
          };
        });
      }
      case "production.unvalidate": {
        const db = this.assertAccess(actor, companyCod, "drdeval");
        return this.runAuditedMutation(db, actor, cmd.type, "miscari", () => {
          new ProductionService(db).unvalidate(cmd.payload.doc_id, cmd.payload.data);
          return { result: { unvalidated: true, doc_id: cmd.payload.doc_id }, entityId: cmd.payload.doc_id };
        });
      }

      // --- Payroll ---
      case "payroll.get": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollService(db).getMonthlyPayroll(cmd.payload.year, cmd.payload.month);
      }
      case "payroll.run": {
        const db = this.assertAccess(actor, companyCod, "drval");
        return this.runAuditedMutation(db, actor, cmd.type, "calcule", () => {
          const run = new PayrollService(db).runMonthlyPayroll(cmd.payload.year, cmd.payload.month, cmd.payload.inputs);
          const co = this.getFiscalCompanyInfo(companyCod);
          const d112Xml = generateD112Xml(
            { cif: co.cui, den: co.name, caen: co.caen || "6201", adresa: co.address },
            run
          );
          return {
            result: { run, d112Xml },
            entityId: `${cmd.payload.year}-${cmd.payload.month}`,
            details: { brut: run.totals.brut },
          };
        });
      }
      case "payroll.revisal": {
        const db = this.assertAccess(actor, companyCod);
        const co = this.getFiscalCompanyInfo(companyCod);
        const today = new Date().toISOString().slice(0, 10);
        const contracts =
          cmd.payload?.contracts && cmd.payload.contracts.length > 0
            ? cmd.payload.contracts
            : new EmployeesRepo(db).list().map((e) => ({
                cod_sal: e.cod,
                cnp: e.cn,
                nume: e.nume,
                prenume: e.prenume,
                nr_contract: e.cod,
                data_contract: today,
                data_inceput: today,
                cor: "251202",
                salariu_brut: e.salar_brut,
                ore_zi: e.ore_zi || 8,
                operation: "AdaugareContract" as const,
              }));
        return this.runAuditedMutation(db, actor, cmd.type, "revisal_ist", () => {
          const result = generateRevisalXml(
            { cif: co.cui, den: co.name, caen: co.caen || "6201", adresa: co.address },
            contracts,
            db
          );
          return { result, entityId: result.messageId, details: { contracts: contracts.length } };
        });
      }

      // --- Fiscal & Reports ---
      case "vatJournal.sales": {
        const db = this.assertAccess(actor, companyCod);
        return new VatJournalService(db).generateSalesJournal(cmd.payload.fromDate, cmd.payload.toDate);
      }
      case "vatJournal.purchases": {
        const db = this.assertAccess(actor, companyCod);
        return new VatJournalService(db).generatePurchaseJournal(cmd.payload.fromDate, cmd.payload.toDate);
      }
      case "fiscal.d300": {
        const db = this.assertAccess(actor, companyCod);
        const xml = new VatJournalService(db).generateD300Xml(
          this.getFiscalCompanyInfo(companyCod),
          cmd.payload.year,
          cmd.payload.month
        );
        return { xml };
      }
      case "fiscal.d394": {
        const db = this.assertAccess(actor, companyCod);
        const xml = new VatJournalService(db).generateD394Xml(
          this.getFiscalCompanyInfo(companyCod),
          cmd.payload.year,
          cmd.payload.month,
          { rectificativa: cmd.payload.rectificativa }
        );
        return { xml };
      }
      case "fiscal.d390": {
        const db = this.assertAccess(actor, companyCod);
        const xml = new VatJournalService(db).generateD390Xml(
          this.getFiscalCompanyInfo(companyCod),
          cmd.payload.year,
          cmd.payload.month,
          cmd.payload.rectificativa
        );
        return { xml };
      }
      case "fiscal.oss": {
        const db = this.assertAccess(actor, companyCod);
        return new VatJournalService(db).generateOssJournal(cmd.payload.fromDate, cmd.payload.toDate);
      }
      case "fiscal.tvaiUnsettled": {
        const db = this.assertAccess(actor, companyCod);
        return new VatJournalService(db).getTvaiUnsettledSummary(cmd.payload.asOfDate);
      }
      case "fiscal.efactura": {
        const db = this.assertAccess(actor, companyCod);
        const xml = buildEFacturaUblXml(db, this.getFiscalCompanyInfo(companyCod), cmd.payload.id_iesire);
        return { xml };
      }
      case "spv.config.get": {
        const db = this.assertAccess(actor, companyCod);
        return new SpvConfigRepo(db).get();
      }
      case "spv.config.save": {
        if (actor.tip !== "Admin") {
          throw new AuthorizationError("Only Admin users can configure SPV credentials");
        }
        const db = this.assertAccess(actor, companyCod);
        return this.runAuditedMutation(db, actor, cmd.type, "spv_config", () => {
          const result = new SpvConfigRepo(db).save(cmd.payload);
          return { result, entityId: companyCod, details: { sandbox: result.sandbox } };
        });
      }
      case "efactura.history": {
        const db = this.assertAccess(actor, companyCod);
        return new EFacturaHistoryRepo(db).list(cmd.payload?.limit ?? 200);
      }
      case "efactura.upload": {
        const db = this.assertAccess(actor, companyCod, "drval");
        const cfg = new SpvConfigRepo(db).get();
        if (!cfg.access_token) {
          throw new ValidationError("Token-ul OAuth ANAF SPV nu este configurat (Configurare SPV).");
        }
        const co = this.getFiscalCompanyInfo(companyCod);
        const xml = buildEFacturaUblXml(db, co, cmd.payload.id_iesire);
        const client = new EFacturaSpvClient(cfg.access_token, { sandbox: Boolean(cfg.sandbox) });
        const res = await client.uploadInvoice(co.cui, xml, db, cmd.payload.id_iesire);
        new AuditLogger(db).record(actor, cmd.type, "efact_ist", cmd.payload.id_iesire, { index: res.index_incarcare });
        return res;
      }
      case "efactura.listMessages": {
        const db = this.assertAccess(actor, companyCod);
        const cfg = new SpvConfigRepo(db).get();
        if (!cfg.access_token) {
          throw new ValidationError("Token-ul OAuth ANAF SPV nu este configurat.");
        }
        const co = this.getFiscalCompanyInfo(companyCod);
        const client = new EFacturaSpvClient(cfg.access_token, { sandbox: Boolean(cfg.sandbox) });
        return await client.listMessages(co.cui, cmd.payload?.days ?? 30);
      }
      case "efactura.checkStatus": {
        const db = this.assertAccess(actor, companyCod);
        const cfg = new SpvConfigRepo(db).get();
        if (!cfg.access_token) {
          throw new ValidationError("Token-ul OAuth ANAF SPV nu este configurat.");
        }
        const client = new EFacturaSpvClient(cfg.access_token, { sandbox: Boolean(cfg.sandbox) });
        return await client.checkStatus(cmd.payload.index_incarcare);
      }
      case "efactura.importXml": {
        const db = this.assertAccess(actor, companyCod, "dra");
        const parsed = parseUblInvoiceXml(cmd.payload.xml);
        return this.runAuditedMutation(db, actor, cmd.type, "intrari", () => {
          const supRepo = new SuppliersRepo(db);
          const cleanCui = parsed.supplierCui.replace(/^RO/i, "").trim();
          let supplier = supRepo
            .list()
            .find((s) => s.cod_fiscal.replace(/^RO/i, "").trim() === cleanCui && cleanCui !== "");
          if (!supplier) {
            supplier = supRepo.create({
              denumire: parsed.supplierName,
              cod_fiscal: parsed.supplierCui,
              is_tva: parsed.supplierCui.toUpperCase().startsWith("RO"),
              validateRoIds: false,
            });
          }
          const doc = new PurchasesService(db, createInventoryStockPort(db)).create({
            nr_intrare: parsed.nr,
            supplier_cod: supplier.cod,
            data: parsed.issueDate,
            scadent: parsed.dueDate,
            cod_valuta: parsed.currency,
            lines: parsed.lines.map((l) => ({
              ...l,
              cont: cmd.payload.default_account?.trim() || "628",
            })),
          });
          new EFacturaHistoryRepo(db).record(doc.id_intrare, parsed.nr, "IMPORT");
          return {
            result: { purchase: doc, parsed },
            entityId: doc.id_intrare,
            details: { nr: doc.nr_intrare, supplier: supplier.denumire },
          };
        });
      }
      case "efactura.previewHtml": {
        this.assertAccess(actor, companyCod);
        const parsed = parseUblInvoiceXml(cmd.payload.xml);
        const lines = parsed.lines.map((l) => {
          const discPct = Number(l.discount_pct || 0);
          const base = Number(l.cantitate) * Number(l.pret_unita) * (1 - discPct / 100);
          const vat = (base * Number(l.tva_art)) / 100;
          return {
            cod: l.cod,
            denumire: l.denumire,
            um: l.um || "BUC",
            cantitate: l.cantitate,
            pret_unita: l.pret_unita,
            tva_art: l.tva_art,
            valoare: base.toFixed(2),
            tva: vat.toFixed(2),
          };
        });
        const baza = lines.reduce((s, l) => s + Number(l.valoare), 0);
        const tva = lines.reduce((s, l) => s + Number(l.tva), 0);
        return {
          html: renderDocumentHtml(this.getFiscalCompanyInfo(companyCod), {
            kind: "nir",
            nr: parsed.nr,
            data: parsed.issueDate,
            scadent: parsed.dueDate,
            partner_name: parsed.supplierName,
            partner_cui: parsed.supplierCui,
            currency: parsed.currency || "RON",
            baza: baza.toFixed(2),
            tva: tva.toFixed(2),
            total: (baza + tva).toFixed(2),
            lines,
          }),
        };
      }
      case "fiscal.saft": {
        const db = this.assertAccess(actor, companyCod);
        const svc = new SaftService(db);
        const co = this.getFiscalCompanyInfo(companyCod);
        const issues = svc.validateConsistency(co, cmd.payload.fromDate, cmd.payload.toDate);
        const xml = svc.generateSaftXml(co, cmd.payload.fromDate, cmd.payload.toDate, {
          variant: cmd.payload.variant,
        });
        return { issues, xml };
      }
      case "saft.taxCodes.list": {
        const db = this.assertAccess(actor, companyCod);
        return new SaftConfigRepo(db).listTaxCodes();
      }
      case "saft.taxCodes.upsert": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return new SaftConfigRepo(db).upsertTaxCode(cmd.payload);
      }
      case "saft.taxCodes.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return new SaftConfigRepo(db).deleteTaxCode(cmd.payload.code);
      }
      case "saft.settings.get": {
        const db = this.assertAccess(actor, companyCod);
        return new SaftConfigRepo(db).getSettings();
      }
      case "saft.settings.save": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return new SaftConfigRepo(db).saveSettings(cmd.payload);
      }
      case "bilant.compute": {
        const db = this.assertAccess(actor, companyCod);
        return new BilantService(db).compute(cmd.payload.form, cmd.payload.year);
      }
      case "bilant.exportXml": {
        const db = this.assertAccess(actor, companyCod);
        return { xml: new BilantService(db).generateXml(this.getFiscalCompanyInfo(companyCod), cmd.payload.year) };
      }
      case "bilant.formula.save": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return new BilantService(db).saveFormula(cmd.payload);
      }
      case "bilant.formula.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return new BilantService(db).deleteFormula(cmd.payload.id);
      }
      case "etransport.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ETransportService(db).list();
      }
      case "etransport.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "etransport_uit", () => {
          const result = new ETransportService(db).create(this.getFiscalCompanyInfo(companyCod), cmd.payload);
          return { result, entityId: result.id, details: { cod_uit: result.cod_uit } };
        });
      }
      case "etransport.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "etransport_uit", () => {
          const result = new ETransportService(db).delete(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "etransport.submit": {
        const db = this.assertAccess(actor, companyCod, "drval");
        const cfg = new SpvConfigRepo(db).get();
        if (!cfg.access_token) {
          throw new ValidationError("Token-ul OAuth ANAF SPV nu este configurat (Configurare SPV).");
        }
        const co = this.getFiscalCompanyInfo(companyCod);
        const res = await new ETransportService(db).submitToAnaf(
          cmd.payload.id,
          co.cui,
          cfg.access_token,
          Boolean(cfg.sandbox)
        );
        new AuditLogger(db).record(actor, cmd.type, "etransport_uit", cmd.payload.id, { status: res.row.stare });
        return res;
      }
      case "fiscal.intrastat": {
        const db = this.assertAccess(actor, companyCod);
        return new IntrastatService(db).generate(
          this.getFiscalCompanyInfo(companyCod),
          cmd.payload.year,
          cmd.payload.month,
          cmd.payload.flow
        );
      }
      case "fiscal.d112": {
        const db = this.assertAccess(actor, companyCod);
        const run = new PayrollService(db).getMonthlyPayroll(cmd.payload.year, cmd.payload.month);
        if (!run) {
          throw new ValidationError(`Nu există stat de salarii calculat pentru ${cmd.payload.month}/${cmd.payload.year}`);
        }
        const co = this.getFiscalCompanyInfo(companyCod);
        const empInfo = { cif: co.cui, den: co.name, caen: co.caen || "6201", adresa: co.address };
        const issues = validateD112Run(empInfo, run);
        const xml = generateD112Xml(empInfo, run, {
          rectificativa: cmd.payload.rectificativa,
          specialConditions: cmd.payload.specialConditions,
          db,
        });
        return { issues, xml };
      }
      case "fiscal.d205": {
        const db = this.assertAccess(actor, companyCod);
        const co = this.getFiscalCompanyInfo(companyCod);
        return generateD205Xml(
          { cif: co.cui, den: co.name, caen: co.caen || "6201", adresa: co.address },
          cmd.payload.year,
          db
        );
      }
      case "fiscal.lookupAnaf": {
        this.assertAccess(actor, companyCod);
        return await lookupAnafTaxpayer(cmd.payload.cui, cmd.payload.date);
      }
      case "fiscal.checkVies": {
        this.assertAccess(actor, companyCod);
        return await checkEuViesVat(cmd.payload.countryCode, cmd.payload.vatNumber);
      }
      case "fx.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ReferenceRepo(db).listCurrencies();
      }
      case "fx.upsert": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "valute", () => {
          const result = new ReferenceRepo(db).upsertCurrencyRate(
            cmd.payload.cod,
            cmd.payload.curs_an,
            cmd.payload.denumire
          );
          return { result, entityId: result.cod, details: { curs_an: result.curs_an } };
        });
      }
      case "fx.syncBnr": {
        const db = this.assertAccess(actor, companyCod, "dre");
        const parsed = cmd.payload?.xml ? parseBnrFxXml(cmd.payload.xml) : await fetchBnrFxRates();
        const ref = new ReferenceRepo(db);
        let updated = 0;
        const tx = db.transaction(() => {
          for (const [cod, rate] of Object.entries(parsed.rates)) {
            ref.upsertCurrencyRate(cod, rate);
            updated++;
          }
          new AuditLogger(db).record(actor, cmd.type, "valute", parsed.date || "BNR", { updated });
        });
        tx();
        return {
          date: parsed.date,
          updated,
          rates: parsed.rates,
          currencies: ref.listCurrencies(),
        };
      }
      case "report.trialBalanceHtml": {
        const db = this.assertAccess(actor, companyCod);
        const report = new TrialBalanceService(db).generate(cmd.payload.fromDate, cmd.payload.toDate, {
          syntheticOnly: cmd.payload.syntheticOnly,
        });
        return { html: renderTrialBalanceHtml(this.getFiscalCompanyInfo(companyCod), report) };
      }
      case "report.vatJournalHtml": {
        const db = this.assertAccess(actor, companyCod);
        const svc = new VatJournalService(db);
        const report =
          cmd.payload.kind === "purchases"
            ? svc.generatePurchaseJournal(cmd.payload.fromDate, cmd.payload.toDate)
            : svc.generateSalesJournal(cmd.payload.fromDate, cmd.payload.toDate);
        return { html: renderVatJournalHtml(this.getFiscalCompanyInfo(companyCod), report) };
      }
      case "report.ledgerHtml": {
        const db = this.assertAccess(actor, companyCod);
        const lines = new JournalRepo(db).accountLedger(cmd.payload.cont, cmd.payload.fromDate, cmd.payload.toDate);
        return {
          html: renderAccountLedgerHtml(
            this.getFiscalCompanyInfo(companyCod),
            cmd.payload.cont,
            cmd.payload.fromDate,
            cmd.payload.toDate,
            lines
          ),
        };
      }
      case "report.payrollHtml": {
        const db = this.assertAccess(actor, companyCod);
        const run = new PayrollService(db).getMonthlyPayroll(cmd.payload.year, cmd.payload.month);
        if (!run) {
          throw new ValidationError(
            `Nu există stat de salarii calculat pentru ${String(cmd.payload.month).padStart(2, "0")}/${cmd.payload.year}`
          );
        }
        return { html: renderPayrollSheetHtml(this.getFiscalCompanyInfo(companyCod), run) };
      }
      case "report.cashRegisterHtml": {
        const db = this.assertAccess(actor, companyCod);
        const report = new TreasuryService(db).getRegister(cmd.payload);
        return { html: renderCashRegisterHtml(this.getFiscalCompanyInfo(companyCod), report) };
      }
      case "report.partnerConfirmationHtml": {
        const db = this.assertAccess(actor, companyCod);
        const report = new PartnerBalancesService(db).getAgingReport(cmd.payload);
        const partnerName = cmd.payload.partner_cod
          ? report.partners[0]?.partner_name
          : undefined;
        return { html: renderPartnerConfirmationHtml(this.getFiscalCompanyInfo(companyCod), report, partnerName) };
      }
      case "report.invoiceHtml": {
        const db = this.assertAccess(actor, companyCod);
        const data = new SalesService(db).getWithLines(cmd.payload.id_iesire);
        if (!data) throw new ValidationError(`Factura #${cmd.payload.id_iesire} nu a fost găsită`);
        const printable: PrintableDocumentData = {
          kind: "invoice",
          nr: data.header.nr_iesire,
          data: data.header.data,
          scadent: data.header.scadent,
          partner_name: data.header.denumire,
          partner_cui: data.header.cod,
          currency: data.header.cod_valuta || "RON",
          baza: data.header.baza_tva,
          tva: data.header.tva,
          total: data.header.total,
          lines: data.lines.map((l) => ({
            cod: String(l.cod ?? ""),
            denumire: String(l.denumire ?? ""),
            um: String(l.um ?? "BUC"),
            cantitate: String(l.cantitate ?? "0"),
            pret_unita: String(l.pret_unita ?? "0"),
            tva_art: String(l.tva_art ?? "0"),
            valoare: String(l.valoare ?? "0"),
            tva: String(l.tva_ded ?? "0"),
            cont: String(l.cont ?? ""),
          })),
        };
        return { html: renderDocumentHtml(this.getFiscalCompanyInfo(companyCod), printable) };
      }
      case "report.nirHtml": {
        const db = this.assertAccess(actor, companyCod);
        const data = new PurchasesService(db).getWithLines(cmd.payload.id_intrare);
        if (!data) throw new ValidationError(`Intrarea #${cmd.payload.id_intrare} nu a fost găsită`);
        const printable: PrintableDocumentData = {
          kind: "nir",
          nr: data.header.nr_intrare,
          nr_nir: data.header.nr_nir || data.header.nr_intrare,
          data: data.header.data,
          scadent: data.header.scadent,
          partner_name: data.header.denumire,
          partner_cui: data.header.cod,
          currency: data.header.cod_valuta || "RON",
          baza: data.header.baza_tva,
          tva: data.header.tva,
          total: data.header.total,
          lines: data.lines.map((l) => ({
            cod: String(l.cod ?? ""),
            denumire: String(l.denumire ?? ""),
            um: String(l.um ?? "BUC"),
            cantitate: String(l.cantitate ?? "0"),
            pret_unita: String(l.pret_unita ?? "0"),
            tva_art: String(l.tva_art ?? "0"),
            valoare: String(l.valoare ?? "0"),
            tva: String(l.tva_ded ?? "0"),
            cont: String(l.cont ?? ""),
          })),
        };
        return { html: renderDocumentHtml(this.getFiscalCompanyInfo(companyCod), printable) };
      }
      case "report.accountingNoteHtml": {
        const db = this.assertAccess(actor, companyCod);
        const all = new JournalRepo(db).listEntries({ onlyValidated: false });
        const entries = all.filter((e) => e.id_nota === cmd.payload.id_nota);
        if (entries.length === 0) throw new ValidationError(`Nota contabilă #${cmd.payload.id_nota} nu a fost găsită`);
        return { html: renderAccountingNoteHtml(this.getFiscalCompanyInfo(companyCod), cmd.payload.id_nota, entries) };
      }
      case "report.documentNoteHtml": {
        const db = this.assertAccess(actor, companyCod);
        const srcType = cmd.payload.kind === "purchase" ? "INTRARE" : "IESIRE";
        const batch = db
          .query<{ id: number }, [string, string]>(
            `SELECT id FROM journal_batches WHERE source_type = ? AND source_id = ? LIMIT 1`
          )
          .get(srcType, String(cmd.payload.doc_id));
        if (!batch) {
          throw new ValidationError("Nu există notă contabilă / notă de calcul pentru acest document (verificați dacă este validat).");
        }
        const entries = new JournalRepo(db)
          .listEntries({ onlyValidated: false })
          .filter((e) => e.batch_id === batch.id || e.id_nota === batch.id);
        if (entries.length === 0) {
          throw new ValidationError(`Nota contabilă #${batch.id} nu conține linii.`);
        }
        return { html: renderAccountingNoteHtml(this.getFiscalCompanyInfo(companyCod), batch.id, entries) };
      }
      case "report.voucherHtml": {
        this.assertAccess(actor, companyCod);
        return { html: renderVoucherHtml(this.getFiscalCompanyInfo(companyCod), cmd.payload) };
      }
      case "report.payslipsHtml": {
        const db = this.assertAccess(actor, companyCod);
        const run = new PayrollService(db).getMonthlyPayroll(cmd.payload.year, cmd.payload.month);
        if (!run) {
          throw new ValidationError(
            `Nu există stat de salarii calculat pentru ${String(cmd.payload.month).padStart(2, "0")}/${cmd.payload.year}`
          );
        }
        return { html: renderPayslipsHtml(this.getFiscalCompanyInfo(companyCod), run, cmd.payload.emp_cod) };
      }
      case "report.fnuassClaimHtml": {
        const db = this.assertAccess(actor, companyCod);
        const ym = `${cmd.payload.year}-${String(cmd.payload.month).padStart(2, "0")}`;
        const rows = db
          .query<
            {
              emp_cod: string;
              nume: string;
              prenume: string;
              cn: string;
              certificat_nr: string;
              cod_indemnizatie: string;
              data_start: string;
              data_end: string;
              zile: number;
              suma_angajator: string;
              suma_fnuass: string;
            },
            [string, string]
          >(
            `SELECT c.emp_cod, COALESCE(s.nume, '') as nume, COALESCE(s.prenume, '') as prenume, COALESCE(s.cn, '') as cn,
                    c.certificat_nr, c.cod_indemnizatie, c.data_start, c.data_end, c.zile, c.suma_angajator, c.suma_fnuass
             FROM sal_concedii c
             LEFT JOIN salariati s ON s.cod = c.emp_cod
             WHERE c.tip = 'CM' AND (substr(c.data_start, 1, 7) = ? OR substr(c.data_end, 1, 7) = ?)
             ORDER BY c.data_start ASC`
          )
          .all(ym, ym);
        const totalAng = rows.reduce((s, r) => s + (Number(r.suma_angajator) || 0), 0);
        const totalFn = rows.reduce((s, r) => s + (Number(r.suma_fnuass) || 0), 0);
        return {
          html: renderFnuassClaimHtml(this.getFiscalCompanyInfo(companyCod), {
            year: cmd.payload.year,
            month: cmd.payload.month,
            leaves: rows.map((r) => ({
              emp_cod: r.emp_cod,
              emp_name: `${r.nume} ${r.prenume}`.trim() || r.emp_cod,
              cnp: r.cn,
              certificat_nr: r.certificat_nr,
              cod_indemnizatie: r.cod_indemnizatie,
              data_start: r.data_start,
              data_end: r.data_end,
              zile: r.zile,
              suma_angajator: r.suma_angajator,
              suma_fnuass: r.suma_fnuass,
            })),
            total_angajator: totalAng.toFixed(2),
            total_fnuass: totalFn.toFixed(2),
          }),
        };
      }
      case "report.stockCardHtml": {
        const db = this.assertAccess(actor, companyCod);
        const rows = new StockReportsService(db).itemStockCard(cmd.payload);
        return {
          html: renderStockCardHtml(this.getFiscalCompanyInfo(companyCod), {
            ...cmd.payload,
            rows,
          }),
        };
      }
      case "report.warehouseReportHtml": {
        const db = this.assertAccess(actor, companyCod);
        const rep = new StockReportsService(db).warehouseManagementReport(cmd.payload);
        return {
          html: renderWarehouseReportHtml(this.getFiscalCompanyInfo(companyCod), rep),
        };
      }
      case "report.physicalInventoryHtml": {
        const db = this.assertAccess(actor, companyCod);
        const saved = db
          .query<
            {
              gestiune: string;
              cod_art: string;
              stoc_scriptic: string;
              stoc_faptic: string;
              diferenta: string;
              pret_unitar: string;
              valoare_dif: string;
            },
            string[]
          >(
            cmd.payload.gestiune
              ? `SELECT gestiune, cod_art, stoc_scriptic, stoc_faptic, diferenta, pret_unitar, valoare_dif FROM inventar_fizic WHERE data = ? AND gestiune = ? ORDER BY gestiune, cod_art`
              : `SELECT gestiune, cod_art, stoc_scriptic, stoc_faptic, diferenta, pret_unitar, valoare_dif FROM inventar_fizic WHERE data = ? ORDER BY gestiune, cod_art`
          )
          .all(...(cmd.payload.gestiune ? [cmd.payload.data, cmd.payload.gestiune] : [cmd.payload.data]));
        const itemsMap = new Map(new ItemsRepo(db).list().map((i) => [i.cod, i.denumire]));
        const rows =
          saved.length > 0
            ? saved.map((s) => ({ ...s, denumire: itemsMap.get(s.cod_art) ?? s.cod_art }))
            : new StockReportsService(db)
                .stockSituation({ gestiune: cmd.payload.gestiune, asOfDate: cmd.payload.data })
                .map((st) => ({
                  gestiune: st.gestiune,
                  cod_art: st.cod_art,
                  denumire: st.denumire,
                  stoc_scriptic: st.quantity,
                  stoc_faptic: "",
                  diferenta: "",
                  pret_unitar: st.avg_cost,
                  valoare_dif: "",
                }));
        return {
          html: renderPhysicalInventoryHtml(this.getFiscalCompanyInfo(companyCod), {
            data: cmd.payload.data,
            gestiune: cmd.payload.gestiune,
            rows,
          }),
        };
      }
      case "report.consumptionVoucherHtml": {
        const db = this.assertAccess(actor, companyCod);
        const rows = db
          .query<
            { cod_art: string; cantitate: string; pret: string; valoare: string },
            [string, string, string]
          >(
            `SELECT cod_art, cantitate, pret, valoare
             FROM miscari
             WHERE nr_doc = ? AND data = ? AND gestiune = ? AND tip = 'I'
             ORDER BY id_u ASC`
          )
          .all(cmd.payload.nr_doc, cmd.payload.data, cmd.payload.gestiune);
        const header = new ConsumptionService(db)
          .list({ fromDate: cmd.payload.data, toDate: cmd.payload.data, gestiune: cmd.payload.gestiune })
          .find((r) => r.nr === cmd.payload.nr_doc);
        if (rows.length === 0 && !header) {
          throw new ValidationError(`Bonul de consum ${cmd.payload.nr_doc} nu a fost găsit.`);
        }
        const itemsMap = new Map(new ItemsRepo(db).list().map((i) => [i.cod, i.denumire]));
        const lines =
          rows.length > 0
            ? rows.map((r) => ({
                cod_art: r.cod_art,
                denumire: itemsMap.get(r.cod_art) ?? r.cod_art,
                cantitate: r.cantitate,
                pret: r.pret,
                valoare: r.valoare,
              }))
            : [
                {
                  cod_art: "-",
                  denumire: header!.explicatie || "Consum materiale",
                  cantitate: "1",
                  pret: header!.valoare,
                  valoare: header!.valoare,
                },
              ];
        const total = lines.reduce((s, r) => s + (Number(r.valoare) || 0), 0);
        return {
          html: renderConsumptionVoucherHtml(this.getFiscalCompanyInfo(companyCod), {
            nr_doc: cmd.payload.nr_doc,
            data: cmd.payload.data,
            gestiune: cmd.payload.gestiune,
            lines,
            total: total.toFixed(2),
          }),
        };
      }
      case "report.transferNoteHtml": {
        const db = this.assertAccess(actor, companyCod);
        const tr = new TransferService(db).list().find((t) => t.id === cmd.payload.id);
        if (!tr) throw new ValidationError(`Nota de transfer #${cmd.payload.id} nu a fost găsită.`);
        return {
          html: renderTransferNoteHtml(this.getFiscalCompanyInfo(companyCod), {
            nr: tr.nr,
            data: tr.data,
            from_warehouse: tr.gestiune1,
            to_warehouse: tr.gestiune2,
            explicatie: tr.explicatie,
            total_value: tr.valoare,
          }),
        };
      }
      case "report.productionVoucherHtml": {
        const db = this.assertAccess(actor, companyCod);
        const ord = new ProductionService(db).listOrders().find((o) => o.doc_id === cmd.payload.doc_id);
        if (!ord) throw new ValidationError(`Bonul de predare #${cmd.payload.doc_id} nu a fost găsit.`);
        return { html: renderProductionVoucherHtml(this.getFiscalCompanyInfo(companyCod), ord) };
      }
      case "report.repricingPvHtml": {
        const db = this.assertAccess(actor, companyCod);
        const pv = new InventoryOperationsService(db).listRepricings().find((p) => p.id === cmd.payload.id);
        if (!pv) throw new ValidationError(`PV schimbare preț #${cmd.payload.id} nu a fost găsit.`);
        return { html: renderRepricingPvHtml(this.getFiscalCompanyInfo(companyCod), pv) };
      }
      case "report.deliveryNoteHtml": {
        const db = this.assertAccess(actor, companyCod);
        const data = new SalesService(db).getWithLines(cmd.payload.id_iesire);
        if (!data) throw new ValidationError(`Documentul #${cmd.payload.id_iesire} nu a fost găsit.`);
        return {
          html: renderDeliveryNoteHtml(this.getFiscalCompanyInfo(companyCod), {
            kind: "invoice",
            nr: data.header.nr_iesire,
            data: data.header.data,
            partner_name: data.header.denumire,
            partner_cui: data.header.cod,
            currency: data.header.cod_valuta || "RON",
            baza: data.header.baza_tva,
            tva: data.header.tva,
            total: data.header.total,
            delivery_address: data.header.delivery_address,
            delegate_name: data.header.delegate_name,
            vehicle_no: data.header.vehicle_no,
            lines: data.lines.map((l) => ({
              cod: String(l.cod ?? ""),
              denumire: String(l.denumire ?? ""),
              um: String(l.um ?? "BUC"),
              cantitate: String(l.cantitate ?? "0"),
              pret_unita: String(l.pret_unita ?? "0"),
              tva_art: String(l.tva_art ?? "0"),
              valoare: String(l.valoare ?? "0"),
              tva: String(l.tva_ded ?? "0"),
            })),
          }),
        };
      }
      case "report.warrantyCertHtml": {
        const db = this.assertAccess(actor, companyCod);
        const data = new SalesService(db).getWithLines(cmd.payload.id_iesire);
        if (!data) throw new ValidationError(`Factura #${cmd.payload.id_iesire} nu a fost găsită.`);
        return {
          html: renderWarrantyCertHtml(this.getFiscalCompanyInfo(companyCod), {
            kind: "invoice",
            nr: data.header.nr_iesire,
            data: data.header.data,
            partner_name: data.header.denumire,
            partner_cui: data.header.cod,
            currency: data.header.cod_valuta || "RON",
            baza: data.header.baza_tva,
            tva: data.header.tva,
            total: data.header.total,
            warranty_months: cmd.payload.warranty_months,
            lines: data.lines.map((l) => ({
              cod: String(l.cod ?? ""),
              denumire: String(l.denumire ?? ""),
              um: String(l.um ?? "BUC"),
              cantitate: String(l.cantitate ?? "0"),
              pret_unita: String(l.pret_unita ?? "0"),
              tva_art: String(l.tva_art ?? "0"),
              valoare: String(l.valoare ?? "0"),
              tva: String(l.tva_ded ?? "0"),
            })),
          }),
        };
      }
      case "report.fixedAssetCardHtml": {
        const db = this.assertAccess(actor, companyCod);
        const asset = db
          .query<
            {
              cod: string;
              denumire: string;
              clasa_cod: string;
              data_achizitie: string;
              data_punere: string;
              valoare_intrare: string;
              amortizare_cumulata: string;
              valoare_ramasa: string;
              durata_luni: number;
              metoda: string;
              cont_imob: string;
              cont_amort: string;
              cont_chelt: string;
              stare: string;
            },
            [number]
          >(
            `SELECT cod, denumire, clasa_cod, data_achizitie, data_punere, valoare_intrare, amortizare_cumulata,
                    valoare_ramasa, durata_luni, metoda, cont_imob, cont_amort, cont_chelt, stare
             FROM imobilizari WHERE id = ? LIMIT 1`
          )
          .get(cmd.payload.asset_id);
        if (!asset) throw new ValidationError(`Mijlocul fix #${cmd.payload.asset_id} nu a fost găsit.`);
        const history = db
          .query<{ an: number; luna: number; valoare: string; id_nota: number }, [number]>(
            `SELECT an, luna, valoare, id_nota FROM imobilizari_amort WHERE asset_id = ? ORDER BY an ASC, luna ASC`
          )
          .all(cmd.payload.asset_id);
        return { html: renderFixedAssetCardHtml(this.getFiscalCompanyInfo(companyCod), { asset, history }) };
      }
      case "report.expenseReportHtml": {
        this.assertAccess(actor, companyCod);
        return { html: renderExpenseReportHtml(this.getFiscalCompanyInfo(companyCod), cmd.payload) };
      }
      case "report.batchDocumentsHtml": {
        const db = this.assertAccess(actor, companyCod);
        const docs: PrintableDocumentData[] = [];
        if (cmd.payload.kind === "sales") {
          const svc = new SalesService(db);
          const list = svc.list({ fromDate: cmd.payload.fromDate, toDate: cmd.payload.toDate });
          for (const h of list) {
            const full = svc.getWithLines(h.id_iesire);
            if (!full) continue;
            docs.push({
              kind: "invoice",
              nr: full.header.nr_iesire,
              data: full.header.data,
              scadent: full.header.scadent,
              partner_name: full.header.denumire,
              partner_cui: full.header.cod,
              currency: full.header.cod_valuta || "RON",
              baza: full.header.baza_tva,
              tva: full.header.tva,
              total: full.header.total,
              lines: full.lines.map((l) => ({
                cod: String(l.cod ?? ""),
                denumire: String(l.denumire ?? ""),
                um: String(l.um ?? "BUC"),
                cantitate: String(l.cantitate ?? "0"),
                pret_unita: String(l.pret_unita ?? "0"),
                tva_art: String(l.tva_art ?? "0"),
                valoare: String(l.valoare ?? "0"),
                tva: String(l.tva_ded ?? "0"),
              })),
            });
          }
        } else {
          const svc = new PurchasesService(db);
          const list = svc.list({ fromDate: cmd.payload.fromDate, toDate: cmd.payload.toDate });
          for (const h of list) {
            const full = svc.getWithLines(h.id_intrare);
            if (!full) continue;
            docs.push({
              kind: "nir",
              nr: full.header.nr_intrare,
              nr_nir: full.header.nr_nir || full.header.nr_intrare,
              data: full.header.data,
              scadent: full.header.scadent,
              partner_name: full.header.denumire,
              partner_cui: full.header.cod,
              currency: full.header.cod_valuta || "RON",
              baza: full.header.baza_tva,
              tva: full.header.tva,
              total: full.header.total,
              lines: full.lines.map((l) => ({
                cod: String(l.cod ?? ""),
                denumire: String(l.denumire ?? ""),
                um: String(l.um ?? "BUC"),
                cantitate: String(l.cantitate ?? "0"),
                pret_unita: String(l.pret_unita ?? "0"),
                tva_art: String(l.tva_art ?? "0"),
                valoare: String(l.valoare ?? "0"),
                tva: String(l.tva_ded ?? "0"),
              })),
            });
          }
        }
        return {
          html: renderBatchDocumentsHtml(
            this.getFiscalCompanyInfo(companyCod),
            cmd.payload.kind === "sales" ? "Tipărire Facturi Ieșiri (Interval)" : "Tipărire NIR-uri Intrări (Interval)",
            cmd.payload.fromDate,
            cmd.payload.toDate,
            docs
          ),
        };
      }
      case "report.carteaMare": {
        const db = this.assertAccess(actor, companyCod);
        return new GlReportsService(db).generalLedgerBook(cmd.payload.fromDate, cmd.payload.toDate);
      }
      case "report.carteaMareHtml": {
        const db = this.assertAccess(actor, companyCod);
        const rows = new GlReportsService(db).generalLedgerBook(cmd.payload.fromDate, cmd.payload.toDate);
        return {
          html: renderCarteaMareHtml(this.getFiscalCompanyInfo(companyCod), cmd.payload.fromDate, cmd.payload.toDate, rows),
        };
      }
      case "report.inventoryRegister": {
        const db = this.assertAccess(actor, companyCod);
        return new GlReportsService(db).inventoryRegister(cmd.payload.asOfDate);
      }
      case "report.inventoryRegisterHtml": {
        const db = this.assertAccess(actor, companyCod);
        const data = new GlReportsService(db).inventoryRegister(cmd.payload.asOfDate);
        return { html: renderInventoryRegisterHtml(this.getFiscalCompanyInfo(companyCod), data) };
      }
      case "report.multiLedgerHtml": {
        const db = this.assertAccess(actor, companyCod);
        const sheets = new GlReportsService(db).multiAccountLedger(
          cmd.payload.accounts,
          cmd.payload.fromDate,
          cmd.payload.toDate
        );
        return {
          html: renderMultiAccountLedgerHtml(
            this.getFiscalCompanyInfo(companyCod),
            cmd.payload.fromDate,
            cmd.payload.toDate,
            sheets
          ),
        };
      }
      case "report.exportExcel": {
        this.assertAccess(actor, companyCod);
        return { xml: exportSpreadsheetXml(cmd.payload.sheets) };
      }
      case "report.labelsHtml": {
        this.assertAccess(actor, companyCod);
        return { html: renderLabelsHtml(this.getFiscalCompanyInfo(companyCod), cmd.payload.items) };
      }

      // --- Phase 5: Extended Master Data & Commercial Flows ---
      case "masterExt.itemTypes.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ExtendedMasterRepo(db).listItemTypes();
      }
      case "masterExt.itemTypes.save": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "art_tip", () => {
          const result = new ExtendedMasterRepo(db).saveItemType(cmd.payload);
          return { result, entityId: result.cod };
        });
      }
      case "masterExt.itemTypes.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "art_tip", () => {
          const result = new ExtendedMasterRepo(db).deleteItemType(cmd.payload.cod);
          return { result, entityId: cmd.payload.cod };
        });
      }
      case "masterExt.customerItemCodes.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ExtendedMasterRepo(db).listCustomerItemCodes(cmd.payload?.client_cod);
      }
      case "masterExt.customerItemCodes.save": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "art_cl", () => {
          const result = new ExtendedMasterRepo(db).saveCustomerItemCode(cmd.payload);
          return { result, entityId: result.id };
        });
      }
      case "masterExt.customerItemCodes.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "art_cl", () => {
          const result = new ExtendedMasterRepo(db).deleteCustomerItemCode(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "masterExt.deliveryAddresses.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ExtendedMasterRepo(db).listDeliveryAddresses(cmd.payload?.client_cod);
      }
      case "masterExt.deliveryAddresses.save": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "cl_adr", () => {
          const result = new ExtendedMasterRepo(db).saveDeliveryAddress(cmd.payload);
          return { result, entityId: result.id };
        });
      }
      case "masterExt.deliveryAddresses.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "cl_adr", () => {
          const result = new ExtendedMasterRepo(db).deleteDeliveryAddress(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "masterExt.catalog.list": {
        const db = this.assertAccess(actor, companyCod);
        return new ExtendedMasterRepo(db).listCatalog(cmd.payload.kind);
      }
      case "masterExt.catalog.upsert": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, cmd.payload.kind, () => {
          const result = new ExtendedMasterRepo(db).upsertCatalog(cmd.payload.kind, cmd.payload.data);
          return { result, entityId: cmd.payload.data.cod || cmd.payload.data.nr_inmatr || cmd.payload.data.nume || cmd.payload.kind };
        });
      }
      case "masterExt.catalog.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, cmd.payload.kind, () => {
          const result = new ExtendedMasterRepo(db).deleteCatalog(cmd.payload.kind, cmd.payload.key);
          return { result, entityId: cmd.payload.key };
        });
      }
      case "masterExt.bulkVatChange": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "articole", () => {
          const result = new ExtendedMasterRepo(db).bulkChangeItemVat(cmd.payload.fromRate, cmd.payload.toRate);
          return { result, entityId: `${cmd.payload.fromRate}->${cmd.payload.toRate}` };
        });
      }
      case "masterExt.calcSalePrice": {
        const db = this.assertAccess(actor, companyCod);
        return new ExtendedMasterRepo(db).calculateSalePrice(
          cmd.payload.cost,
          cmd.payload.markupPercent,
          cmd.payload.vatPercent
        );
      }
      case "masterExt.lookupStornoPrice": {
        const db = this.assertAccess(actor, companyCod);
        return new ExtendedMasterRepo(db).lookupStornoPrice(cmd.payload.cod_art, cmd.payload.gestiune);
      }
      case "commercial.contracts.list": {
        const db = this.assertAccess(actor, companyCod);
        return new CommercialService(db).listContracts();
      }
      case "commercial.contracts.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "contracte", () => {
          const result = new CommercialService(db, createInventoryStockPort(db)).createContract(cmd.payload);
          return { result, entityId: result.id, details: { nr: result.nr } };
        });
      }
      case "commercial.contracts.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "contracte", () => {
          const result = new CommercialService(db).deleteContract(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "commercial.contracts.generateRecurring": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "contracte", () => {
          const result = new CommercialService(db, createInventoryStockPort(db)).generateRecurringInvoices(cmd.payload.year, cmd.payload.month);
          return { result, entityId: `${cmd.payload.year}-${cmd.payload.month}` };
        });
      }
      case "commercial.orders.list": {
        const db = this.assertAccess(actor, companyCod);
        return new CommercialService(db).listOrders(cmd.payload?.tip);
      }
      case "commercial.orders.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "comenzi", () => {
          const result = new CommercialService(db).createOrder(cmd.payload);
          return { result, entityId: result.id, details: { nr: result.nr, tip: result.tip } };
        });
      }
      case "commercial.orders.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "comenzi", () => {
          const result = new CommercialService(db).deleteOrder(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "commercial.orders.convertToInvoice": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "comenzi", () => {
          const result = new CommercialService(db, createInventoryStockPort(db)).convertOrderToInvoice(
            cmd.payload.order_id,
            cmd.payload.nr_invoice,
            cmd.payload.data
          );
          return { result, entityId: cmd.payload.order_id, details: { invoice_id: result.invoice_id } };
        });
      }
      case "commercial.dvi.list": {
        const db = this.assertAccess(actor, companyCod);
        return new CommercialService(db).listDvi();
      }
      case "commercial.dvi.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "dvi_import", () => {
          const result = new CommercialService(db).createDvi(cmd.payload);
          return { result, entityId: result.dvi.id, details: { nr_dvi: result.dvi.nr_dvi } };
        });
      }
      case "commercial.cheques.list": {
        const db = this.assertAccess(actor, companyCod);
        return new CommercialService(db).listCheques(cmd.payload?.stare);
      }
      case "commercial.cheques.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "cecuri", () => {
          const result = new CommercialService(db).createCheque(cmd.payload);
          return { result, entityId: result.id, details: { serie_nr: result.serie_nr } };
        });
      }
      case "commercial.cheques.settle": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, "cecuri", () => {
          const result = new CommercialService(db).settleCheque(
            cmd.payload.id,
            cmd.payload.data,
            cmd.payload.bank_account
          );
          return { result, entityId: cmd.payload.id, details: { id_nota: result.id_nota } };
        });
      }
      case "commercial.importBankStatement": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, "registru", () => {
          const result = new CommercialService(db).importBankStatement(cmd.payload);
          return { result, entityId: cmd.payload.default_date, details: { imported: result.imported } };
        });
      }
      case "commercial.autoMatchBankStatement": {
        const db = this.assertAccess(actor, companyCod);
        return new CommercialService(db).autoMatchBankStatement(cmd.payload);
      }
      case "commercial.exportSepaPain001": {
        this.assertAccess(actor, companyCod);
        const co = this.getFiscalCompanyInfo(companyCod);
        return new CommercialService(this.workspace.openCompanyDriver(companyCod)).exportSepaPain001(
          { name: co.name, cui: co.cui, iban: co.iban || "" },
          cmd.payload
        );
      }
      case "treasury.decont.list": {
        const db = this.assertAccess(actor, companyCod);
        return new CommercialService(db).listDeconturi();
      }
      case "treasury.decont.create": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, "deconturi_542", () => {
          const result = new CommercialService(db).createDecont(cmd.payload) as { id: number; nr: string };
          return { result, entityId: result.id, details: { nr: result.nr } };
        });
      }
      case "treasury.decont.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "deconturi_542", () => {
          const result = new CommercialService(db).deleteDecont(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "fixedAsset.history": {
        const db = this.assertAccess(actor, companyCod);
        return new FixedAssetsService(db).listDepreciationHistory(cmd.payload.asset_id);
      }
      case "closing.checklist": {
        const db = this.assertAccess(actor, companyCod);
        const { year, month } = cmd.payload;
        const mm = String(month).padStart(2, "0");
        const ld = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const fromDate = `${year}-${mm}-01`;
        const toDate = `${year}-${mm}-${String(ld).padStart(2, "0")}`;
        const unvalPurch =
          db
            .query<{ c: number }, [string, string]>(
              `SELECT COUNT(*) as c FROM intrari WHERE data >= ? AND data <= ? AND validat <> 'V'`
            )
            .get(fromDate, toDate)?.c ?? 0;
        const unvalSales =
          db
            .query<{ c: number }, [string, string]>(
              `SELECT COUNT(*) as c FROM iesiri WHERE data >= ? AND data <= ? AND validat <> 'V'`
            )
            .get(fromDate, toDate)?.c ?? 0;
        const activeAssets =
          db.query<{ c: number }, []>(`SELECT COUNT(*) as c FROM imobilizari WHERE stare = 'ACTIV'`).get()?.c ?? 0;
        const depDone =
          db
            .query<{ c: number }, [number, number]>(
              `SELECT COUNT(*) as c FROM imobilizari_amort WHERE an = ? AND luna = ?`
            )
            .get(year, month)?.c ?? 0;
        const activeDeferred =
          db.query<{ c: number }, []>(`SELECT COUNT(*) as c FROM cv_avans WHERE stare = 'ACTIV'`).get()?.c ?? 0;
        const defDone =
          db
            .query<{ c: number }, [number, number]>(
              `SELECT COUNT(*) as c FROM cv_avans_aloc WHERE an = ? AND luna = ?`
            )
            .get(year, month)?.c ?? 0;
        const payrollDone = Boolean(new PayrollService(db).getMonthlyPayroll(year, month));
        const periodKey = `${year}-${mm}`;
        const vatClosed = Boolean(
          db
            .query<{ id: number }, [string]>(
              `SELECT id FROM journal_batches WHERE source_type = 'INCHIDERE_TVA' AND source_id = ? LIMIT 1`
            )
            .get(periodKey)
        );
        const ieClosed = Boolean(
          db
            .query<{ id: number }, [string]>(
              `SELECT id FROM journal_batches WHERE source_type = 'INCHIDERE_121' AND source_id = ? LIMIT 1`
            )
            .get(periodKey)
        );
        const locked = new PeriodLockService(db).isMonthClosed(year, month).closed;
        return {
          year,
          month,
          unvalidated_purchases: unvalPurch,
          unvalidated_sales: unvalSales,
          active_assets: activeAssets,
          assets_depreciated: activeAssets === 0 || depDone > 0,
          active_deferred: activeDeferred,
          deferred_allocated: activeDeferred === 0 || defDone > 0,
          payroll_calculated: payrollDone,
          vat_closed: vatClosed,
          income_expense_closed: ieClosed,
          period_locked: locked,
        };
      }
      case "commercial.monetar.list": {
        const db = this.assertAccess(actor, companyCod);
        return new CommercialService(db).listMonetar();
      }
      case "commercial.monetar.save": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "monetar", () => {
          const result = new CommercialService(db).saveMonetar(cmd.payload);
          return { result, entityId: result.id, details: { total: result.total } };
        });
      }
      case "commercial.importCashRegisterZ": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "registru", () => {
          const result = new CommercialService(db).importCashRegisterZ(cmd.payload);
          return { result, entityId: cmd.payload.nr_z, details: { total_gross: result.total_gross } };
        });
      }

      // --- Phase 6: Payroll Depth & REGES Online ---
      case "payroll.prepareInputs": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).prepareMonthlyInputs(
          cmd.payload.year,
          cmd.payload.month,
          cmd.payload.workingDaysInMonth
        );
      }
      case "payroll.groups.list": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).listGroups();
      }
      case "payroll.groups.save": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_grupe", () => {
          const result = new PayrollExtendedService(db).saveGroup(cmd.payload);
          return { result, entityId: result.cod };
        });
      }
      case "payroll.groups.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_grupe", () => {
          const result = new PayrollExtendedService(db).deleteGroup(cmd.payload.cod);
          return { result, entityId: cmd.payload.cod };
        });
      }
      case "payroll.config.get": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).getConfig();
      }
      case "payroll.config.save": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_config", () => {
          const result = new PayrollExtendedService(db).saveConfig(cmd.payload);
          return { result, entityId: 1 };
        });
      }
      case "payroll.timesheet.list": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).listTimesheet(cmd.payload.year, cmd.payload.month);
      }
      case "payroll.timesheet.save": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_pontaj", () => {
          const result = new PayrollExtendedService(db).saveTimesheet(cmd.payload);
          return { result, entityId: `${cmd.payload.year}-${cmd.payload.month}:${cmd.payload.emp_cod}` };
        });
      }
      case "payroll.dependents.list": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).listDependents(cmd.payload?.emp_cod);
      }
      case "payroll.dependents.save": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_intretinuti", () => {
          const result = new PayrollExtendedService(db).saveDependent(cmd.payload);
          return { result, entityId: result.id };
        });
      }
      case "payroll.dependents.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_intretinuti", () => {
          const result = new PayrollExtendedService(db).deleteDependent(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "payroll.addenda.list": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).listAddenda(cmd.payload?.emp_cod);
      }
      case "payroll.addenda.save": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_acte_aditionale", () => {
          const result = new PayrollExtendedService(db).saveAddendum(cmd.payload);
          return { result, entityId: result.id };
        });
      }
      case "payroll.addenda.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_acte_aditionale", () => {
          const result = new PayrollExtendedService(db).deleteAddendum(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "payroll.leaves.list": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).listLeaves(cmd.payload?.emp_cod);
      }
      case "payroll.leaves.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_concedii", () => {
          const result = new PayrollExtendedService(db).createLeave(cmd.payload);
          return { result, entityId: result.id };
        });
      }
      case "payroll.leaves.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_concedii", () => {
          const result = new PayrollExtendedService(db).deleteLeave(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "payroll.bonuses.list": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).listBonusesDeductions(cmd.payload?.emp_cod, cmd.payload?.kind);
      }
      case "payroll.bonuses.save": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_sporuri_retineri", () => {
          const result = new PayrollExtendedService(db).saveBonusDeduction(cmd.payload);
          return { result, entityId: result.id };
        });
      }
      case "payroll.bonuses.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_sporuri_retineri", () => {
          const result = new PayrollExtendedService(db).deleteBonusDeduction(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "payroll.pieceRate": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).computePieceRate(cmd.payload);
      }
      case "payroll.bulkUpdateSalaries": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "salariati", () => {
          const result = new PayrollExtendedService(db).bulkUpdateSalaries(cmd.payload);
          return { result, entityId: `${cmd.payload.mode}:${cmd.payload.value}` };
        });
      }
      case "payroll.simulate": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).simulateNetGross(cmd.payload);
      }
      case "payroll.payments.list": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).listPayments(cmd.payload.year, cmd.payload.month);
      }
      case "payroll.payments.record": {
        const db = this.assertAccess(actor, companyCod, "drpl");
        return this.runAuditedMutation(db, actor, cmd.type, "sal_plati", () => {
          const result = new PayrollExtendedService(db).recordPayment(cmd.payload);
          return { result, entityId: result.id, details: { emp_cod: result.emp_cod, suma: result.suma } };
        });
      }
      case "payroll.exportCardFile": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).exportBankCardFile(cmd.payload.year, cmd.payload.month, cmd.payload.bankFormat);
      }
      case "payroll.incomeCertificateHtml": {
        const db = this.assertAccess(actor, companyCod);
        const data = new PayrollExtendedService(db).getIncomeCertificateData(cmd.payload.emp_cod, cmd.payload.limitMonths);
        return { html: renderIncomeCertificateHtml(this.getFiscalCompanyInfo(companyCod), data), data };
      }
      case "reges.config.get": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).getRegesConfig();
      }
      case "reges.config.save": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "reges_config", () => {
          const result = new PayrollExtendedService(db).saveRegesConfig(cmd.payload);
          return { result, entityId: 1 };
        });
      }
      case "reges.messages.list": {
        const db = this.assertAccess(actor, companyCod);
        return new PayrollExtendedService(db).listRegesMessages();
      }
      case "reges.submit": {
        const db = this.assertAccess(actor, companyCod, "dra");
        const co = this.getFiscalCompanyInfo(companyCod);
        const result = await new PayrollExtendedService(db).submitRegesLive(
          { cif: co.cui, den: co.name, caen: co.caen || "6201", adresa: co.address },
          cmd.payload?.tip || "TRANSMITERE",
          cmd.payload?.emp_cod
        );
        new AuditLogger(db).record(actor, cmd.type, "reges_mesaje", result.id, { status: result.status });
        return result;
      }

      // --- Phase 7: Maintenance, Migrations, Import/Export, KPIs, Alarms, SMTP ---
      case "maintenance.run": {
        const db = this.assertAccess(actor, companyCod, "drval");
        const result = new MaintenanceUtilitiesService(db).runMaintenance(cmd.payload.action, { year: cmd.payload.year });
        new AuditLogger(db).record(actor, cmd.type, "maintenance", cmd.payload.action, { ok: result.ok });
        return result;
      }
      case "maintenance.importOpeningBalances": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "registru", () => {
          const result = new MaintenanceUtilitiesService(db).importOpeningBalances(cmd.payload);
          return { result, entityId: result.id_nota, details: { lines: result.lines_posted } };
        });
      }
      case "maintenance.importCsv": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "registru", () => {
          const result = new MaintenanceUtilitiesService(db).importGenericCsv(cmd.payload);
          return { result, entityId: cmd.payload.target, details: { imported: result.imported } };
        });
      }
      case "maintenance.exportCsv": {
        const db = this.assertAccess(actor, companyCod);
        return new MaintenanceUtilitiesService(db).exportTableCsv(cmd.payload.target);
      }
      case "dashboard.kpis": {
        const db = this.assertAccess(actor, companyCod);
        return new MaintenanceUtilitiesService(db).computeKpis(cmd.payload.fromDate, cmd.payload.toDate);
      }
      case "alarms.list": {
        const db = this.assertAccess(actor, companyCod);
        return new MaintenanceUtilitiesService(db).listAlarms();
      }
      case "alarms.create": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return this.runAuditedMutation(db, actor, cmd.type, "alarme", () => {
          const result = new MaintenanceUtilitiesService(db).createAlarm(cmd.payload);
          return { result, entityId: result.id };
        });
      }
      case "alarms.resolve": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "alarme", () => {
          const result = new MaintenanceUtilitiesService(db).resolveAlarm(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "alarms.delete": {
        const db = this.assertAccess(actor, companyCod, "drs");
        return this.runAuditedMutation(db, actor, cmd.type, "alarme", () => {
          const result = new MaintenanceUtilitiesService(db).deleteAlarm(cmd.payload.id);
          return { result, entityId: cmd.payload.id };
        });
      }
      case "alarms.generateAuto": {
        const db = this.assertAccess(actor, companyCod, "dra");
        return new MaintenanceUtilitiesService(db).generateAutomaticAlarms(cmd.payload?.asOfDate);
      }
      case "mail.config.get": {
        const db = this.assertAccess(actor, companyCod);
        return new MaintenanceUtilitiesService(db).getSmtpConfig();
      }
      case "mail.config.save": {
        const db = this.assertAccess(actor, companyCod, "dre");
        return this.runAuditedMutation(db, actor, cmd.type, "smtp_config", () => {
          const result = new MaintenanceUtilitiesService(db).saveSmtpConfig(cmd.payload);
          return { result, entityId: 1 };
        });
      }
      case "mail.log.list": {
        const db = this.assertAccess(actor, companyCod);
        return new MaintenanceUtilitiesService(db).listMailLog();
      }
      case "mail.send": {
        const db = this.assertAccess(actor, companyCod, "dra");
        const svc = new MaintenanceUtilitiesService(db);
        const queued = svc.queueEmail(cmd.payload);
        const cfg = svc.getSmtpConfig();
        let finalRow = queued;
        if (cfg.host && this.hooks?.sendSmtp) {
          try {
            const res = await this.hooks.sendSmtp(cfg, cmd.payload);
            finalRow = svc.updateMailLogStatus(queued.id, "TRIMIS_SMTP", res.response.slice(0, 300));
          } catch (e) {
            finalRow = svc.updateMailLogStatus(
              queued.id,
              "EROARE_SMTP",
              e instanceof Error ? e.message : String(e)
            );
          }
        }
        new AuditLogger(db).record(actor, cmd.type, "mail_log", finalRow.id, {
          to: finalRow.to_email,
          status: finalRow.status,
        });
        return finalRow;
      }
      case "migration.list": {
        const db = this.assertAccess(actor, companyCod);
        return new MaintenanceUtilitiesService(db).listMigrationJobs();
      }
      case "migration.runWizard": {
        const db = this.assertAccess(actor, companyCod, "drval");
        if (this.hooks?.runDbfMigration) {
          const runRes = await this.hooks.runDbfMigration(companyCod, {
            source_path: cmd.payload.source_path,
            dry_run: cmd.payload.dry_run,
          });
          const recorded = new MaintenanceUtilitiesService(db).recordMigrationJob({
            source_path: cmd.payload.source_path,
            mode: cmd.payload.mode || "DBF_IMPORT",
            ...runRes,
          });
          new AuditLogger(db).record(actor, cmd.type, "migration_jobs", recorded.id, { status: recorded.status });
          return recorded;
        }
        return this.runAuditedMutation(db, actor, cmd.type, "migration_jobs", () => {
          const result = new MaintenanceUtilitiesService(db).recordMigrationJob({
            source_path: cmd.payload.source_path,
            mode: cmd.payload.mode || "DBF_IMPORT",
            tables_imported: cmd.payload.dry_run ? 0 : 129,
            rows_imported: 0,
            status: cmd.payload.dry_run ? "VALIDAT_DRY_RUN" : "PREGATIT_IMPORT_DBF",
            details: `Sursă SAGA legacy: ${cmd.payload.source_path} (CLI: bun run import-dbf -- "${cmd.payload.source_path}")`,
          });
          return { result, entityId: result.id };
        });
      }

      // --- Admin & Audit ---
      case "audit.list": {
        const db = this.assertAccess(actor, companyCod);
        return new AuditLogger(db).listFiltered(cmd.payload);
      }
    }
  }
}
