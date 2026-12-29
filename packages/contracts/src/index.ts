/**
 * Shared zero-dependency RPC contracts, DTOs, error taxonomy, and runtime envelope validator
 * shared between `@libreconta/app-server` and frontend clients (`apps/web`, Tauri desktop).
 */

export class AuthorizationError extends Error {
  readonly statusCode = 403;
  constructor(message: string) {
    super(message);
    this.name = "AuthorizationError";
  }
}

export class ValidationError extends Error {
  readonly statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class ConflictError extends Error {
  readonly statusCode = 409;
  constructor(message: string) {
    super(message);
    this.name = "ConflictError";
  }
}

export type UserRole = "Admin" | "Utilizator" | "Agent";

export interface UserPermissions {
  dra: boolean;
  dre: boolean;
  drs: boolean;
  drval: boolean;
  drdeval: boolean;
  drpl: boolean;
  dr1: boolean;
  dr2: boolean;
}

export interface UserRecord {
  cod: string;
  utilizator: string;
  nume: string;
  prenume: string;
  tip: UserRole;
  cod_f: string;
  permissions: UserPermissions;
}

export interface CompanyRecord {
  cod: string;
  nume: string;
  cod_fiscal: string;
  reg_com: string;
  cale: string;
  adresa: string;
  localitate: string;
  judet: string;
  tara: string;
  caen: string;
  iban: string;
  banca: string;
  is_tva: number;
  is_tvai: number;
  preluat: number;
  blocat: number;
  archived?: number;
  has_password?: boolean;
  created_at: string;
}

export interface CreateCompanyPayload {
  cod: string;
  nume: string;
  cod_fiscal?: string;
  reg_com?: string;
  adresa?: string;
  localitate?: string;
  judet?: string;
  tara?: string;
  caen?: string;
  iban?: string;
  banca?: string;
  is_tva?: boolean;
  is_tvai?: boolean;
}

export interface UpdateCompanyProfilePayload {
  nume?: string;
  cod_fiscal?: string;
  reg_com?: string;
  adresa?: string;
  localitate?: string;
  judet?: string;
  tara?: string;
  caen?: string;
  iban?: string;
  banca?: string;
  is_tva?: boolean;
  is_tvai?: boolean;
}

export interface DocumentLinePayload {
  cod: string;
  denumire: string;
  gestiune?: string;
  um?: string;
  cantitate: string;
  pret_unita: string;
  tva_art: string;
  cont: string;
  discount_pct?: string;
  nedeductibil?: boolean;
}

export type TreasuryKind = "cash" | "bank";
export type ValuationMethod = "FIFO" | "CMP";

export interface PayslipCommandInput {
  cod: string;
  nume: string;
  prenume: string;
  cnp: string;
  baseSalary: number;
  workingDaysInMonth: number;
  workedDays: number;
  vacationDays?: number;
  vacationDailyAvg?: number;
  medicalLeaveEmployerDays?: number;
  medicalLeaveFnuassDays?: number;
  medicalLeaveDailyBase?: number;
  bonuses?: number;
  mealVouchers?: number;
  dependentsCount?: number;
  isBaseFunction?: boolean;
  isTaxExempt?: boolean;
  advancePaid?: number;
  garnishments?: number;
}

export type AppCommand =
  // Workspace & Companies
  | { type: "company.list" }
  | { type: "company.create"; payload: CreateCompanyPayload }
  | { type: "company.updateProfile"; payload: UpdateCompanyProfilePayload }
  | { type: "company.settings.get" }
  | {
      type: "company.settings.saveSociet";
      payload: {
        profile?: UpdateCompanyProfilePayload;
        societ: Record<string, string | number | boolean>;
      };
    }
  | { type: "company.settings.saveAutoAccounts"; payload: Record<string, string> }
  | { type: "company.settings.resetAutoAccounts" }
  | { type: "company.backup" }
  | { type: "company.archive"; payload: { cod: string; archived: boolean } }
  | { type: "company.delete"; payload: { cod: string } }
  | { type: "company.copy"; payload: { sourceCod: string; targetCod: string; targetName: string } }
  | { type: "company.setPassword"; payload: { cod: string; password: string } }
  | { type: "company.verifyPassword"; payload: { cod: string; password: string } }
  | { type: "period.status"; payload: { year: number; month: number } }
  // Users & RBAC (`admin` / `admin_special`)
  | { type: "user.list" }
  | {
      type: "user.create";
      payload: {
        cod?: string;
        utilizator: string;
        password: string;
        nume?: string;
        prenume?: string;
        tip?: UserRole;
        permissions?: Partial<UserPermissions>;
      };
    }
  | {
      type: "user.update";
      payload: {
        cod: string;
        utilizator?: string;
        password?: string;
        nume?: string;
        prenume?: string;
        tip?: UserRole;
        permissions?: Partial<UserPermissions>;
      };
    }
  | { type: "user.delete"; payload: { cod: string } }
  | { type: "user.companies.get"; payload: { userCod: string } }
  | { type: "user.companies.set"; payload: { userCod: string; companyCodes: string[] } }
  // Document Series (`marje`), Tax Regime History (`adsoc_tva`), Saved Selections (`selver`)
  | { type: "docSeries.list"; payload?: { doc_type?: string } }
  | {
      type: "docSeries.create";
      payload: {
        doc_type: string;
        series: string;
        branch?: string;
        start_no?: number;
        end_no?: number;
        current_no?: number;
        active?: boolean;
      };
    }
  | {
      type: "docSeries.update";
      payload: {
        id: number;
        series?: string;
        branch?: string;
        start_no?: number;
        end_no?: number;
        current_no?: number;
        active?: boolean;
      };
    }
  | { type: "docSeries.delete"; payload: { id: number } }
  | { type: "docSeries.next"; payload: { doc_type: string; branch?: string } }
  | { type: "taxRegime.list" }
  | {
      type: "taxRegime.create";
      payload: {
        valid_from: string;
        valid_to?: string;
        vat_regime: "LUNAR" | "TRIMESTRIAL" | "NEPLATITOR";
        is_tvai?: boolean;
        profit_tax_regime: "MICRO" | "PROFIT" | "ONG";
        notes?: string;
      };
    }
  | {
      type: "taxRegime.update";
      payload: {
        id: number;
        valid_from?: string;
        valid_to?: string;
        vat_regime?: "LUNAR" | "TRIMESTRIAL" | "NEPLATITOR";
        is_tvai?: boolean;
        profit_tax_regime?: "MICRO" | "PROFIT" | "ONG";
        notes?: string;
      };
    }
  | { type: "taxRegime.delete"; payload: { id: number } }
  | { type: "selection.list"; payload?: { screen?: string } }
  | { type: "selection.save"; payload: { screen: string; name: string; filters: Record<string, string> } }
  | { type: "selection.delete"; payload: { id: number } }
  // Master Data
  | { type: "account.list"; payload?: { search?: string; includeBlocked?: boolean } }
  | {
      type: "account.create";
      payload: {
        cont: string;
        denumire: string;
        tip?: "A" | "P" | "B";
        deb_init?: string;
        cred_init?: string;
        cont_inch?: string;
        cod_valuta?: string;
      };
    }
  | {
      type: "account.update";
      payload: {
        cont: string;
        denumire?: string;
        tip?: "A" | "P" | "B";
        deb_init?: string;
        cred_init?: string;
        cod_valuta?: string;
      };
    }
  | { type: "account.delete"; payload: { cont: string } }
  | { type: "supplier.list"; payload?: { search?: string; includeBlocked?: boolean } }
  | {
      type: "supplier.create";
      payload: {
        cod?: string;
        denumire: string;
        cod_fiscal?: string;
        reg_com?: string;
        analitic?: string;
        zs?: number;
        judet?: string;
        adresa?: string;
        banca?: string;
        cont_banca?: string;
        tara?: string;
        tel?: string;
        email?: string;
        is_tva?: boolean;
        discount?: string;
        grupa?: string;
        agent_cod?: string;
        validateRoIds?: boolean;
      };
    }
  | {
      type: "supplier.update";
      payload: {
        cod: string;
        denumire?: string;
        cod_fiscal?: string;
        reg_com?: string;
        zs?: number;
        judet?: string;
        adresa?: string;
        banca?: string;
        cont_banca?: string;
        tara?: string;
        tel?: string;
        email?: string;
        is_tva?: boolean;
        grupa?: string;
        agent_cod?: string;
        validateRoIds?: boolean;
      };
    }
  | { type: "supplier.delete"; payload: { cod: string } }
  | { type: "customer.list"; payload?: { search?: string; includeBlocked?: boolean } }
  | {
      type: "customer.create";
      payload: {
        cod?: string;
        denumire: string;
        cod_fiscal?: string;
        reg_com?: string;
        analitic?: string;
        zs?: number;
        judet?: string;
        adresa?: string;
        banca?: string;
        cont_banca?: string;
        tara?: string;
        tel?: string;
        email?: string;
        is_tva?: boolean;
        discount?: string;
        grupa?: string;
        agent_cod?: string;
        limita_credit?: string;
        validateRoIds?: boolean;
      };
    }
  | {
      type: "customer.update";
      payload: {
        cod: string;
        denumire?: string;
        cod_fiscal?: string;
        reg_com?: string;
        zs?: number;
        judet?: string;
        adresa?: string;
        banca?: string;
        cont_banca?: string;
        tara?: string;
        tel?: string;
        email?: string;
        is_tva?: boolean;
        discount?: string;
        grupa?: string;
        agent_cod?: string;
        limita_credit?: string;
        validateRoIds?: boolean;
      };
    }
  | { type: "customer.delete"; payload: { cod: string } }
  | { type: "item.list"; payload?: { search?: string; includeBlocked?: boolean } }
  | {
      type: "item.create";
      payload: {
        cod?: string;
        denumire: string;
        um?: string;
        tva?: string;
        tip?: string;
        den_tip?: string;
        pret_vanz?: string;
        pret_v_tva?: string;
        cod_bare?: number;
        grupa?: string;
        cod_nc?: string;
        stoc_min?: string;
        stoc_max?: string;
        is_sgr?: boolean | number;
        sgr_valoare?: string;
      };
    }
  | {
      type: "item.update";
      payload: {
        cod: string;
        denumire?: string;
        um?: string;
        tva?: string;
        tip?: string;
        den_tip?: string;
        pret_vanz?: string;
        pret_v_tva?: string;
        cod_bare?: number;
        grupa?: string;
        cod_nc?: string;
        stoc_min?: string;
        stoc_max?: string;
        is_sgr?: boolean | number;
        sgr_valoare?: string;
      };
    }
  | { type: "item.delete"; payload: { cod: string } }
  | { type: "warehouse.list" }
  | {
      type: "warehouse.create";
      payload: { cod?: string; denumire: string; gestionar?: string; tip_eval?: number; proctva?: string };
    }
  | {
      type: "warehouse.update";
      payload: { cod: string; denumire?: string; gestionar?: string; tip_eval?: number; proctva?: string };
    }
  | { type: "warehouse.delete"; payload: { cod: string } }
  | { type: "employee.list"; payload?: { search?: string } }
  | {
      type: "employee.create";
      payload: {
        cod?: string;
        nume: string;
        prenume: string;
        cn: string;
        functie?: string;
        salar_brut?: number | string;
        funct_baza?: boolean;
        ore_zi?: number;
        cor?: string;
        contract_nr?: string;
        contract_data?: string;
        norma_ore?: number;
        iban?: string;
        banca?: string;
        grupa_cod?: string;
        categorie_d112?: string;
        nr_intretinuti?: number;
        datai?: string;
      };
    }
  | {
      type: "employee.update";
      payload: {
        cod: string;
        nume?: string;
        prenume?: string;
        cn?: string;
        functie?: string;
        ore_zi?: number;
        salar_brut?: number | string;
        cor?: string;
        contract_nr?: string;
        contract_data?: string;
        norma_ore?: number;
        iban?: string;
        banca?: string;
        grupa_cod?: string;
        categorie_d112?: string;
        nr_intretinuti?: number;
      };
    }
  | { type: "employee.delete"; payload: { cod: string } }
  | { type: "reference.summary" }
  | { type: "statutory.rates"; payload?: { asOfDate?: string } }
  // Accounting & Documents
  | { type: "purchase.list"; payload?: { fromDate?: string; toDate?: string } }
  | { type: "purchase.get"; payload: { id_intrare: number } }
  | {
      type: "purchase.create";
      payload: {
        nr_intrare: string;
        nr_nir?: string;
        supplier_cod: string;
        data: string;
        scadent?: string;
        tvai?: boolean;
        cod_valuta?: string;
        curs?: string;
        doc_kind?: string;
        taxare_inversa?: boolean;
        agent_cod?: string;
        lines: DocumentLinePayload[];
      };
    }
  | { type: "purchase.validate"; payload: { id_intrare: number } }
  | { type: "purchase.unvalidate"; payload: { id_intrare: number } }
  | {
      type: "purchase.update";
      payload: {
        id_intrare: number;
        nr_intrare: string;
        nr_nir?: string;
        supplier_cod: string;
        data: string;
        scadent?: string;
        tvai?: boolean;
        cod_valuta?: string;
        curs?: string;
        doc_kind?: string;
        taxare_inversa?: boolean;
        agent_cod?: string;
        lines: DocumentLinePayload[];
      };
    }
  | { type: "purchase.delete"; payload: { id_intrare: number } }
  | { type: "purchase.storno"; payload: { id_intrare: number; data?: string } }
  | { type: "sale.list"; payload?: { fromDate?: string; toDate?: string } }
  | { type: "sale.get"; payload: { id_iesire: number } }
  | {
      type: "sale.create";
      payload: {
        nr_iesire: string;
        customer_cod: string;
        data: string;
        scadent?: string;
        tvai?: boolean;
        cod_valuta?: string;
        curs?: string;
        doc_kind?: string;
        delivery_address?: string;
        delegate_name?: string;
        vehicle_no?: string;
        agent_cod?: string;
        lines: DocumentLinePayload[];
      };
    }
  | { type: "sale.validate"; payload: { id_iesire: number; method?: ValuationMethod } }
  | { type: "sale.unvalidate"; payload: { id_iesire: number } }
  | {
      type: "sale.update";
      payload: {
        id_iesire: number;
        nr_iesire: string;
        customer_cod: string;
        data: string;
        scadent?: string;
        tvai?: boolean;
        cod_valuta?: string;
        curs?: string;
        doc_kind?: string;
        delivery_address?: string;
        delegate_name?: string;
        vehicle_no?: string;
        agent_cod?: string;
        lines: DocumentLinePayload[];
      };
    }
  | { type: "sale.delete"; payload: { id_iesire: number } }
  | { type: "sale.storno"; payload: { id_iesire: number; data?: string } }
  | {
      type: "treasury.paySupplier";
      payload: {
        id_intrare: number;
        data: string;
        suma: string;
        nr_doc: string;
        kind: TreasuryKind;
        settlement_curs?: string;
      };
    }
  | {
      type: "treasury.collectCustomer";
      payload: {
        id_iesire: number;
        data: string;
        suma: string;
        nr_doc: string;
        kind: TreasuryKind;
        settlement_curs?: string;
      };
    }
  | { type: "treasury.register"; payload: { account: string; fromDate: string; toDate: string } }
  | { type: "treasury.documentSettlements"; payload: { kind: "purchase" | "sale"; doc_id: number } }
  | {
      type: "treasury.postOperation";
      payload: {
        data: string;
        account: string;
        direction: "in" | "out";
        counterpart_account: string;
        suma: string;
        nr_doc: string;
        fel_d?: string;
        explicatie?: string;
        cod_valuta?: string;
        curs?: string;
        suma_val?: string;
        partner_cod?: string;
      };
    }
  | {
      type: "treasury.settleFifo";
      payload: {
        kind: "supplier" | "customer";
        partner_cod: string;
        data: string;
        suma: string;
        nr_doc: string;
        instrument: TreasuryKind;
        treasury_account?: string;
        settlement_curs?: string;
        explicatie?: string;
      };
    }
  | { type: "partners.aging"; payload: { kind: "supplier" | "customer"; asOfDate: string; partner_cod?: string } }
  | {
      type: "partners.settleAdvance";
      payload: {
        kind: "supplier" | "customer";
        doc_id: number;
        data: string;
        suma: string;
        nr_doc?: string;
        advance_account?: string;
        explicatie?: string;
      };
    }
  | {
      type: "partners.writeOffResidual";
      payload: {
        kind: "supplier" | "customer";
        doc_id: number;
        data: string;
        nr_doc?: string;
        counterpart_account?: string;
        explicatie?: string;
      };
    }
  | { type: "journal.list"; payload?: { fromDate?: string; toDate?: string } }
  | {
      type: "journal.post";
      payload: {
        data: string;
        cont_d: string;
        cont_c: string;
        suma: string;
        explicatie?: string;
        ndp?: string;
        fel_d?: string;
        cod_valuta?: string;
        curs?: string;
        suma_val?: string;
        cod?: string;
      };
    }
  | {
      type: "journal.update";
      payload: {
        id_nota: number;
        data: string;
        cont_d: string;
        cont_c: string;
        suma: string;
        explicatie?: string;
        ndp?: string;
        fel_d?: string;
        cod_valuta?: string;
        curs?: string;
        suma_val?: string;
        cod?: string;
      };
    }
  | { type: "journal.delete"; payload: { id_nota: number } }
  | { type: "journal.ledger"; payload: { cont: string; fromDate: string; toDate: string } }
  | { type: "journal.currencyLedger"; payload: { cont: string; currency: string; fromDate: string; toDate: string } }
  | { type: "journal.regenerate"; payload: { fromDate: string; toDate: string } }
  // Fixed Assets (`imobilizari_clase` / `imobilizari`) & Deferred 471/472 (`cv_avans`)
  | { type: "assetClass.list"; payload?: { search?: string } }
  | {
      type: "assetClass.create";
      payload: {
        cod: string;
        denumire: string;
        durata_min_ani: number;
        durata_max_ani: number;
        cont_imob: string;
        cont_amort: string;
      };
    }
  | {
      type: "assetClass.update";
      payload: {
        cod: string;
        denumire?: string;
        durata_min_ani?: number;
        durata_max_ani?: number;
        cont_imob?: string;
        cont_amort?: string;
      };
    }
  | { type: "assetClass.delete"; payload: { cod: string } }
  | { type: "fixedAsset.list"; payload?: { stare?: string; search?: string } }
  | {
      type: "fixedAsset.create";
      payload: {
        cod: string;
        denumire: string;
        clasa_cod?: string;
        data_achizitie: string;
        data_punere?: string;
        valoare_intrare: string;
        amortizare_cumulata?: string;
        durata_luni: number;
        metoda?: "LINIARA" | "DEGRESIVA" | "ACCELERATA";
        cont_imob?: string;
        cont_amort?: string;
        cont_chelt?: string;
        observatii?: string;
      };
    }
  | {
      type: "fixedAsset.update";
      payload: {
        id: number;
        denumire?: string;
        clasa_cod?: string;
        data_achizitie?: string;
        data_punere?: string;
        valoare_intrare?: string;
        durata_luni?: number;
        metoda?: "LINIARA" | "DEGRESIVA" | "ACCELERATA";
        cont_imob?: string;
        cont_amort?: string;
        cont_chelt?: string;
        observatii?: string;
      };
    }
  | { type: "fixedAsset.delete"; payload: { id: number } }
  | { type: "fixedAsset.revalue"; payload: { id: number; data: string; new_value: string; notes?: string } }
  | { type: "fixedAsset.dispose"; payload: { id: number; data: string; stare: "CASAT" | "VANDUT"; notes?: string } }
  | { type: "fixedAsset.depreciate"; payload: { year: number; month: number } }
  | { type: "deferred.list"; payload?: { tip?: "CHELTUIALA" | "VENIT"; stare?: string; search?: string } }
  | {
      type: "deferred.create";
      payload: {
        tip: "CHELTUIALA" | "VENIT";
        descriere: string;
        nr_doc?: string;
        data_start: string;
        nr_luni: number;
        valoare_totala: string;
        cont_avans?: string;
        cont_coresp: string;
      };
    }
  | { type: "deferred.delete"; payload: { id: number } }
  | { type: "deferred.allocate"; payload: { year: number; month: number } }
  // Month/Year-End Closing (`inchidere`)
  | { type: "closing.closeVat"; payload: { year: number; month: number } }
  | { type: "closing.closeIncomeExpense"; payload: { year: number; month: number } }
  | { type: "closing.revalueFx"; payload: { year: number; month: number; rates?: Record<string, string> } }
  | { type: "closing.dischargeRetail"; payload: { year: number; month: number } }
  | {
      type: "closing.computeTax";
      payload: {
        year: number;
        month: number;
        regime: "MICRO" | "PROFIT";
        ratePercent?: string;
        nonDeductible?: string;
        sponsorship?: string;
        protocol?: string;
      };
    }
  | { type: "closing.closeYearEnd"; payload: { year: number } }
  | { type: "closing.reopenYearEnd"; payload: { year: number } }
  | {
      type: "closing.taxDeclaration";
      payload: { form: "D100" | "D101" | "D094" | "D392" | "D700" | "D177" | "D710"; year: number; month: number };
    }
  | { type: "closing.reopenMonth"; payload: { year: number; month: number } }
  | {
      type: "trialBalance.generate";
      payload: { fromDate: string; toDate: string; syntheticOnly?: boolean; currency?: string; accountPrefix?: string };
    }
  | {
      type: "trialBalance.compare";
      payload: { fromA: string; toA: string; fromB: string; toB: string; syntheticOnly?: boolean };
    }
  // Inventory
  | { type: "stock.balance"; payload: { cod_art: string; gestiune: string } }
  | {
      type: "stock.receive";
      payload: {
        doc_id: number;
        data: string;
        cod_art: string;
        gestiune: string;
        cantitate: string;
        pret: string;
        nr_doc?: string;
      };
    }
  | {
      type: "stock.consume";
      payload: {
        nr: string;
        data: string;
        gestiune: string;
        method?: ValuationMethod;
        lines: Array<{ cod_art: string; denumire: string; cantitate: string; cont_che?: string; cont_stoc?: string }>;
      };
    }
  | { type: "stock.consume.unvalidate"; payload: { voucher_id: number } }
  | { type: "stock.recalculate"; payload: { cod_art: string; gestiune: string; method?: ValuationMethod } }
  | {
      type: "stock.transfer";
      payload: {
        nr: string;
        data: string;
        from_warehouse: string;
        to_warehouse: string;
        method?: ValuationMethod;
        explicatie?: string;
        lines: Array<{ cod_art: string; cantitate: string }>;
      };
    }
  | { type: "stock.transfer.list"; payload?: { fromDate?: string; toDate?: string } }
  | { type: "stock.transfer.unvalidate"; payload: { id: number } }
  | { type: "stock.openLots"; payload: { cod_art: string; gestiune: string } }
  | { type: "stock.consume.list"; payload?: { fromDate?: string; toDate?: string; gestiune?: string } }
  | { type: "stock.oi.list"; payload?: { stare?: string } }
  | {
      type: "stock.oi.putIntoUse";
      payload: {
        nr_bon: string;
        data: string;
        gestiune: string;
        cod_art: string;
        denumire: string;
        cantitate: string;
        gestionar?: string;
      };
    }
  | { type: "stock.oi.scrap"; payload: { id: number } }
  | {
      type: "stock.opening.receive";
      payload: {
        data: string;
        rows: Array<{ cod_art: string; gestiune: string; cantitate: string; pret: string; lot?: string }>;
      };
    }
  | {
      type: "stock.manualDischarge";
      payload: {
        lot_id_u: number;
        data: string;
        cantitate: string;
        nr_doc: string;
        cont_che?: string;
        cont_stoc?: string;
        explicatie?: string;
      };
    }
  | { type: "stock.importText"; payload: { data: string; text: string } }
  | { type: "stock.reprice.list" }
  | {
      type: "stock.reprice.create";
      payload: {
        nr_pv: string;
        data: string;
        gestiune: string;
        cod_art: string;
        cantitate: string;
        pret_vechi: string;
        pret_nou: string;
        tva_percent?: string;
      };
    }
  | { type: "stock.special.mergeItem"; payload: { from_cod: string; to_cod: string } }
  | { type: "stock.serial.list"; payload?: { cod_art?: string; gestiune?: string; status?: string } }
  | {
      type: "stock.serial.record";
      payload: {
        cod_art: string;
        gestiune: string;
        lot?: string;
        serial_no: string;
        data_intrare: string;
        data_expirare?: string;
        nr_doc_in?: string;
      };
    }
  | { type: "stock.serial.issue"; payload: { id: number; nr_doc_out: string } }
  | { type: "stock.inventory.list" }
  | {
      type: "stock.inventory.record";
      payload: {
        nr_inv: string;
        data: string;
        gestiune: string;
        cod_art: string;
        denumire?: string;
        stoc_faptic: string;
        pret_unitar?: string;
      };
    }
  | { type: "stock.report.situation"; payload?: { gestiune?: string; grupa?: string; asOfDate?: string } }
  | {
      type: "stock.report.card";
      payload: { cod_art: string; gestiune?: string; fromDate?: string; toDate?: string };
    }
  | { type: "stock.report.warehouse"; payload: { gestiune: string; fromDate: string; toDate: string } }
  | { type: "stock.report.supply"; payload: { fromDate: string; toDate: string } }
  | { type: "stock.report.sales"; payload: { fromDate: string; toDate: string } }
  | { type: "stock.report.sgr"; payload: { fromDate: string; toDate: string } }
  // Production & BOM Recipes
  | { type: "production.recipe.list" }
  | {
      type: "production.recipe.save";
      payload: {
        finished_cod: string;
        finished_name: string;
        um?: string;
        gestiune: string;
        ingredients: Array<{ cod: string; denumire: string; um: string; cantitate: string; gestiune: string }>;
      };
    }
  | { type: "production.recipe.delete"; payload: { finished_cod: string } }
  | { type: "production.order.list"; payload?: { fromDate?: string; toDate?: string } }
  | {
      type: "production.produce";
      payload: {
        nr_doc: string;
        data: string;
        finished_cod: string;
        target_warehouse: string;
        quantity: string;
        method?: ValuationMethod;
      };
    }
  | { type: "production.unvalidate"; payload: { doc_id: number; data: string } }
  // Payroll
  | { type: "payroll.get"; payload: { year: number; month: number } }
  | { type: "payroll.run"; payload: { year: number; month: number; inputs: PayslipCommandInput[] } }
  | {
      type: "payroll.revisal";
      payload?: {
        contracts?: Array<{
          cod_sal: string;
          cnp: string;
          nume: string;
          prenume: string;
          nr_contract: string;
          data_contract: string;
          data_inceput: string;
          cor: string;
          salariu_brut: number;
          ore_zi?: number;
          operation?: "AdaugareContract" | "ModificareContract" | "IncetareContract";
        }>;
      };
    }
  // Fiscal & Reports
  | { type: "vatJournal.sales"; payload: { fromDate: string; toDate: string } }
  | { type: "vatJournal.purchases"; payload: { fromDate: string; toDate: string } }
  | { type: "fiscal.d300"; payload: { year: number; month: number } }
  | { type: "fiscal.d394"; payload: { year: number; month: number; rectificativa?: boolean } }
  | { type: "fiscal.d390"; payload: { year: number; month: number; rectificativa?: boolean } }
  | { type: "fiscal.oss"; payload: { fromDate: string; toDate: string } }
  | { type: "fiscal.tvaiUnsettled"; payload: { asOfDate: string } }
  | { type: "fiscal.efactura"; payload: { id_iesire: number } }
  | { type: "spv.config.get" }
  | {
      type: "spv.config.save";
      payload: { access_token?: string; refresh_token?: string; sandbox?: boolean; cert_thumbprint?: string };
    }
  | { type: "efactura.history"; payload?: { limit?: number } }
  | { type: "efactura.upload"; payload: { id_iesire: number } }
  | { type: "efactura.listMessages"; payload?: { days?: number } }
  | { type: "efactura.checkStatus"; payload: { index_incarcare: string } }
  | { type: "efactura.importXml"; payload: { xml: string; default_account?: string } }
  | { type: "efactura.previewHtml"; payload: { xml: string } }
  | { type: "fiscal.saft"; payload: { fromDate: string; toDate: string; variant?: "L" | "T" | "A" | "C" } }
  | { type: "saft.taxCodes.list" }
  | {
      type: "saft.taxCodes.upsert";
      payload: { code: string; tax_type: string; description: string; rate_percent: string; direction: string };
    }
  | { type: "saft.taxCodes.delete"; payload: { code: string } }
  | { type: "saft.settings.get" }
  | {
      type: "saft.settings.save";
      payload: {
        variant?: "L" | "T" | "A" | "C";
        include_assets?: number;
        include_stock?: number;
        third_party_owner?: string;
        excise_json?: string;
      };
    }
  | { type: "bilant.compute"; payload: { form: "F10" | "F20" | "F30" | "F40"; year: number } }
  | { type: "bilant.exportXml"; payload: { year: number } }
  | {
      type: "bilant.formula.save";
      payload: { form: "F10" | "F20" | "F30" | "F40"; row_code: string; label: string; formula: string };
    }
  | { type: "bilant.formula.delete"; payload: { id: number } }
  | { type: "etransport.list" }
  | {
      type: "etransport.create";
      payload: {
        data: string;
        tip_operatiune: "AIC" | "LIC" | "IMP" | "EXP" | "TN";
        partener: string;
        cui_partener?: string;
        nr_vehicul: string;
        greutate_bruta_kg: string;
        valoare_ron: string;
        cod_nc: string;
      };
    }
  | { type: "etransport.delete"; payload: { id: number } }
  | { type: "etransport.submit"; payload: { id: number } }
  | { type: "fiscal.intrastat"; payload: { year: number; month: number; flow: "A" | "E" } }
  | {
      type: "fiscal.d112";
      payload: { year: number; month: number; rectificativa?: boolean; specialConditions?: boolean };
    }
  | { type: "fiscal.d205"; payload: { year: number } }
  | { type: "fiscal.lookupAnaf"; payload: { cui: string; date?: string } }
  | { type: "fiscal.checkVies"; payload: { countryCode: string; vatNumber: string } }
  | { type: "fx.list" }
  | { type: "fx.upsert"; payload: { cod: string; curs_an: string; denumire?: string } }
  | { type: "fx.syncBnr"; payload?: { xml?: string } }
  | { type: "report.trialBalanceHtml"; payload: { fromDate: string; toDate: string; syntheticOnly?: boolean } }
  | { type: "report.vatJournalHtml"; payload: { kind: "purchases" | "sales"; fromDate: string; toDate: string } }
  | { type: "report.ledgerHtml"; payload: { cont: string; fromDate: string; toDate: string } }
  | { type: "report.payrollHtml"; payload: { year: number; month: number } }
  | { type: "report.cashRegisterHtml"; payload: { account: string; fromDate: string; toDate: string } }
  | {
      type: "report.partnerConfirmationHtml";
      payload: { kind: "supplier" | "customer"; asOfDate: string; partner_cod?: string };
    }
  | { type: "report.invoiceHtml"; payload: { id_iesire: number } }
  | { type: "report.nirHtml"; payload: { id_intrare: number } }
  | { type: "report.accountingNoteHtml"; payload: { id_nota: number } }
  | { type: "report.documentNoteHtml"; payload: { kind: "purchase" | "sale"; doc_id: number } }
  | {
      type: "report.voucherHtml";
      payload: {
        type: "CH" | "DP" | "DI" | "OP";
        nr: string;
        data: string;
        partner: string;
        suma: string;
        currency?: string;
        explicatie: string;
        cont_d?: string;
        cont_c?: string;
      };
    }
  | { type: "report.batchDocumentsHtml"; payload: { kind: "purchases" | "sales"; fromDate: string; toDate: string } }
  | { type: "report.carteaMare"; payload: { fromDate: string; toDate: string } }
  | { type: "report.carteaMareHtml"; payload: { fromDate: string; toDate: string } }
  | { type: "report.inventoryRegister"; payload: { asOfDate: string } }
  | { type: "report.inventoryRegisterHtml"; payload: { asOfDate: string } }
  | { type: "report.multiLedgerHtml"; payload: { accounts: string[]; fromDate: string; toDate: string } }
  | {
      type: "report.exportExcel";
      payload: {
        sheets: Array<{
          name: string;
          headers: string[];
          rows: Array<Array<string | number | null>>;
        }>;
      };
    }
  | {
      type: "report.labelsHtml";
      payload: {
        items: Array<{ cod: string; denumire: string; pret: string; um?: string; barcode?: string; copies?: number }>;
      };
    }
  | { type: "report.payslipsHtml"; payload: { year: number; month: number; emp_cod?: string } }
  | { type: "report.fnuassClaimHtml"; payload: { year: number; month: number } }
  | { type: "report.stockCardHtml"; payload: { cod_art: string; gestiune?: string; fromDate: string; toDate: string } }
  | { type: "report.warehouseReportHtml"; payload: { gestiune: string; fromDate: string; toDate: string } }
  | { type: "report.physicalInventoryHtml"; payload: { data: string; gestiune?: string } }
  | { type: "report.consumptionVoucherHtml"; payload: { nr_doc: string; data: string; gestiune: string } }
  | { type: "report.transferNoteHtml"; payload: { id: number } }
  | { type: "report.productionVoucherHtml"; payload: { doc_id: number } }
  | { type: "report.repricingPvHtml"; payload: { id: number } }
  | { type: "report.deliveryNoteHtml"; payload: { id_iesire: number } }
  | { type: "report.warrantyCertHtml"; payload: { id_iesire: number; warranty_months?: number } }
  | { type: "report.fixedAssetCardHtml"; payload: { asset_id: number } }
  | {
      type: "report.expenseReportHtml";
      payload: {
        nr: string;
        data: string;
        titular: string;
        scop?: string;
        avans_primit?: string;
        lines: Array<{ data: string; nr_doc: string; explicatie: string; cont?: string; suma: string }>;
      };
    }
  // Phase 5: Extended Master Data & Commercial Flows
  | { type: "masterExt.itemTypes.list" }
  | {
      type: "masterExt.itemTypes.save";
      payload: { cod: string; denumire: string; cont_stoc: string; cont_venit: string; cont_chelt: string };
    }
  | { type: "masterExt.itemTypes.delete"; payload: { cod: string } }
  | { type: "masterExt.customerItemCodes.list"; payload?: { client_cod?: string } }
  | {
      type: "masterExt.customerItemCodes.save";
      payload: { client_cod: string; item_cod: string; client_item_cod: string; pret_special?: string };
    }
  | { type: "masterExt.customerItemCodes.delete"; payload: { id: number } }
  | { type: "masterExt.deliveryAddresses.list"; payload?: { client_cod?: string } }
  | {
      type: "masterExt.deliveryAddresses.save";
      payload: { client_cod: string; denumire: string; adresa: string; localitate: string; judet: string; tara: string };
    }
  | { type: "masterExt.deliveryAddresses.delete"; payload: { id: number } }
  | {
      type: "masterExt.catalog.list";
      payload: { kind: "grupe" | "agenti" | "filiale" | "masini" | "norme" | "actionari" };
    }
  | {
      type: "masterExt.catalog.upsert";
      payload: { kind: "grupe" | "agenti" | "filiale" | "masini" | "norme" | "actionari"; data: Record<string, string> };
    }
  | {
      type: "masterExt.catalog.delete";
      payload: { kind: "grupe" | "agenti" | "filiale" | "masini" | "norme" | "actionari"; key: string };
    }
  | { type: "masterExt.bulkVatChange"; payload: { fromRate: string; toRate: string } }
  | { type: "masterExt.calcSalePrice"; payload: { cost: string; markupPercent: string; vatPercent: string } }
  | { type: "masterExt.lookupStornoPrice"; payload: { cod_art: string; gestiune?: string } }
  | { type: "commercial.contracts.list" }
  | {
      type: "commercial.contracts.create";
      payload: {
        nr: string;
        tip: "CLIENT" | "FURNIZOR";
        partner_cod: string;
        partner_name: string;
        data_start: string;
        data_end: string;
        frecventa: "LUNAR" | "TRIMESTRIAL" | "ANUAL";
        zi_facturare: number;
        valoare: string;
        tva_pct: string;
        cont: string;
        descriere: string;
      };
    }
  | { type: "commercial.contracts.delete"; payload: { id: number } }
  | { type: "commercial.contracts.generateRecurring"; payload: { year: number; month: number } }
  | { type: "commercial.orders.list"; payload?: { tip?: string } }
  | {
      type: "commercial.orders.create";
      payload: {
        tip: "OFERTA" | "COMANDA_CLIENT" | "COMANDA_FURNIZOR";
        nr: string;
        data: string;
        partner_cod: string;
        partner_name: string;
        lines: DocumentLinePayload[];
        observatii?: string;
      };
    }
  | { type: "commercial.orders.delete"; payload: { id: number } }
  | { type: "commercial.orders.convertToInvoice"; payload: { order_id: number; nr_invoice: string; data: string } }
  | { type: "commercial.dvi.list" }
  | {
      type: "commercial.dvi.create";
      payload: {
        nr_dvi: string;
        data: string;
        id_intrare?: number;
        taxe_vamale: string;
        comision_vamal?: string;
        transport_extern?: string;
        tva_vama: string;
        pozitii?: Array<{ cod_nc: string; valoare: string; taxa_pct: string }>;
        facturi_asociate?: string[];
      };
    }
  | { type: "commercial.cheques.list"; payload?: { stare?: string } }
  | {
      type: "commercial.cheques.create";
      payload: {
        tip: "EMIS" | "PRIMIT";
        instrument: "CEC" | "BO";
        serie_nr: string;
        data_emitere: string;
        data_scadenta: string;
        partner_cod: string;
        partner_name: string;
        banca: string;
        suma: string;
      };
    }
  | { type: "commercial.cheques.settle"; payload: { id: number; data: string; bank_account?: string } }
  | {
      type: "commercial.importBankStatement";
      payload: { text: string; bank_account?: string; default_date: string };
    }
  | {
      type: "commercial.autoMatchBankStatement";
      payload: { text: string; default_date: string };
    }
  | {
      type: "commercial.exportSepaPain001";
      payload: {
        execution_date: string;
        msg_id?: string;
        payments: Array<{ creditor_name: string; creditor_iban: string; amount: string; reference: string }>;
      };
    }
  | { type: "treasury.decont.list" }
  | {
      type: "treasury.decont.create";
      payload: {
        nr: string;
        data: string;
        titular: string;
        scop?: string;
        avans_primit: string;
        lines: Array<{ data: string; nr_doc: string; explicatie: string; cont: string; suma: string }>;
      };
    }
  | { type: "treasury.decont.delete"; payload: { id: number } }
  | { type: "fixedAsset.history"; payload: { asset_id: number } }
  | { type: "closing.checklist"; payload: { year: number; month: number } }
  | { type: "commercial.monetar.list" }
  | {
      type: "commercial.monetar.save";
      payload: { data: string; gestiune?: string; denominations: Record<string, number> };
    }
  | {
      type: "commercial.importCashRegisterZ";
      payload: { data: string; nr_z: string; total_21?: string; total_11?: string; total_19?: string; total_9?: string; total_5?: string; total_0?: string };
    }
  // Phase 6: Payroll Depth & REGES Online
  | { type: "payroll.groups.list" }
  | { type: "payroll.prepareInputs"; payload: { year: number; month: number; workingDaysInMonth?: number } }
  | { type: "payroll.groups.save"; payload: { cod: string; denumire: string; cont_chelt: string } }
  | { type: "payroll.groups.delete"; payload: { cod: string } }
  | { type: "payroll.config.get" }
  | {
      type: "payroll.config.save";
      payload: {
        min_wage?: number;
        min_wage_tax_free?: number;
        cas_rate?: string;
        cass_rate?: string;
        income_tax_rate?: string;
        cam_rate?: string;
        meal_voucher_value?: string;
        cont_salarii?: string;
        cont_cam?: string;
      };
    }
  | { type: "payroll.timesheet.list"; payload: { year: number; month: number } }
  | {
      type: "payroll.timesheet.save";
      payload: {
        year: number;
        month: number;
        emp_cod: string;
        zile_lucrate: number;
        ore_lucrate: number;
        ore_supl: number;
        ore_noapte: number;
        zile_co: number;
        zile_cm: number;
        zile_cfs: number;
        observatii: string;
        days_json?: string;
      };
    }
  | { type: "payroll.dependents.list"; payload?: { emp_cod?: string } }
  | { type: "payroll.dependents.save"; payload: { emp_cod: string; nume: string; cnp?: string; relatie?: string } }
  | { type: "payroll.dependents.delete"; payload: { id: number } }
  | { type: "payroll.addenda.list"; payload?: { emp_cod?: string } }
  | {
      type: "payroll.addenda.save";
      payload: {
        emp_cod: string;
        nr_act: string;
        data_act: string;
        data_efect: string;
        descriere?: string;
        salariu_nou?: string;
        functie_noua?: string;
      };
    }
  | { type: "payroll.addenda.delete"; payload: { id: number } }
  | { type: "payroll.leaves.list"; payload?: { emp_cod?: string } }
  | {
      type: "payroll.leaves.create";
      payload: {
        emp_cod: string;
        tip: "CO" | "CM" | "CFS";
        data_start: string;
        data_end: string;
        zile: number;
        cod_indemnizatie?: string;
        baza_zilnica: string;
        procent_indemnizatie?: string;
        certificat_nr?: string;
      };
    }
  | { type: "payroll.leaves.delete"; payload: { id: number } }
  | { type: "payroll.bonuses.list"; payload?: { emp_cod?: string; kind?: string } }
  | {
      type: "payroll.bonuses.save";
      payload: { emp_cod: string; kind: "SPOR" | "RETINERE" | "TICHET" | "DIURNA"; denumire: string; mod: "SUMA" | "PROCENT"; valoare: string };
    }
  | { type: "payroll.bonuses.delete"; payload: { id: number } }
  | { type: "payroll.pieceRate"; payload: { units_produced: string; rate_per_unit: string; bonus_pct?: string } }
  | { type: "payroll.bulkUpdateSalaries"; payload: { mode: "PERCENT" | "FIXED"; value: string; grupa_cod?: string } }
  | {
      type: "payroll.simulate";
      payload: { direction: "GROSS_TO_NET" | "NET_TO_GROSS"; amount: number; dependentsCount?: number; mealVouchers?: number };
    }
  | { type: "payroll.payments.list"; payload: { year: number; month: number } }
  | {
      type: "payroll.payments.record";
      payload: { year: number; month: number; emp_cod: string; tip: "AVANS" | "LICHIDARE"; data: string; suma: string; iban?: string; treasury_account?: string };
    }
  | { type: "payroll.exportCardFile"; payload: { year: number; month: number; bankFormat?: "CSV_RO" | "BT" | "ING" } }
  | { type: "payroll.incomeCertificateHtml"; payload: { emp_cod: string; limitMonths?: number } }
  | { type: "reges.config.get" }
  | { type: "reges.config.save"; payload: { api_url?: string; cui_angajator?: string; token?: string; auto_sync?: number } }
  | { type: "reges.messages.list" }
  | { type: "reges.submit"; payload?: { tip?: string; emp_cod?: string } }
  // Phase 7: Maintenance, Migrations, Import/Export, KPIs, Alarms, SMTP
  | {
      type: "maintenance.run";
      payload: {
        action: "integrity_check" | "reindex_vacuum" | "recalculate_balances" | "delete_closed_year";
        year?: number;
      };
    }
  | {
      type: "maintenance.importOpeningBalances";
      payload: { data: string; rows: Array<{ cont: string; debit?: string; credit?: string; explicatie?: string }> };
    }
  | { type: "maintenance.importCsv"; payload: { target: "journal" | "customers" | "suppliers" | "items"; csvText: string; defaultDate: string } }
  | {
      type: "maintenance.exportCsv";
      payload: { target: "accounts" | "customers" | "suppliers" | "items" | "journal" | "purchases" | "sales" };
    }
  | { type: "dashboard.kpis"; payload: { fromDate: string; toDate: string } }
  | { type: "alarms.list" }
  | {
      type: "alarms.create";
      payload: { titlu: string; categorie: "FISCAL" | "SCADENTA" | "CONTRACTE" | "GENERAL"; data_scadenta: string; observatii: string };
    }
  | { type: "alarms.resolve"; payload: { id: number } }
  | { type: "alarms.delete"; payload: { id: number } }
  | { type: "alarms.generateAuto"; payload?: { asOfDate?: string } }
  | { type: "mail.config.get" }
  | {
      type: "mail.config.save";
      payload: { host?: string; port?: number; secure?: number; username?: string; password?: string; from_email?: string; from_name?: string };
    }
  | { type: "mail.log.list" }
  | { type: "mail.send"; payload: { to_email: string; subject: string; body: string; html_body?: string } }
  | { type: "migration.list" }
  | {
      type: "migration.runWizard";
      payload: { source_path: string; mode?: string; dry_run?: boolean };
    }
  // Admin & Audit
  | {
      type: "audit.list";
      payload?: {
        limit?: number;
        actor?: string;
        action?: string;
        entityType?: string;
        entityId?: string;
        fromDate?: string;
        toDate?: string;
      };
    };

export type CommandType = AppCommand["type"];
export type CommandByType<T extends CommandType> = Extract<AppCommand, { type: T }>;
export type CommandPayload<T extends CommandType> = T extends CommandType
  ? CommandByType<T> extends { payload: infer P }
    ? P
    : CommandByType<T> extends { payload?: infer P }
      ? P | undefined
      : undefined
  : never;

export interface RpcRequestEnvelope {
  companyCod: string;
  command: AppCommand;
}

const KNOWN_COMMAND_TYPES = new Set<string>([
  "company.list",
  "company.create",
  "company.updateProfile",
  "company.settings.get",
  "company.settings.saveSociet",
  "company.settings.saveAutoAccounts",
  "company.settings.resetAutoAccounts",
  "company.backup",
  "company.archive",
  "company.delete",
  "company.copy",
  "company.setPassword",
  "company.verifyPassword",
  "period.status",
  "user.list",
  "user.create",
  "user.update",
  "user.delete",
  "user.companies.get",
  "user.companies.set",
  "docSeries.list",
  "docSeries.create",
  "docSeries.update",
  "docSeries.delete",
  "docSeries.next",
  "taxRegime.list",
  "taxRegime.create",
  "taxRegime.update",
  "taxRegime.delete",
  "selection.list",
  "selection.save",
  "selection.delete",
  "account.list",
  "account.create",
  "account.update",
  "account.delete",
  "supplier.list",
  "supplier.create",
  "supplier.update",
  "supplier.delete",
  "customer.list",
  "customer.create",
  "customer.update",
  "customer.delete",
  "item.list",
  "item.create",
  "item.update",
  "item.delete",
  "warehouse.list",
  "warehouse.create",
  "warehouse.update",
  "warehouse.delete",
  "employee.list",
  "employee.create",
  "employee.update",
  "employee.delete",
  "reference.summary",
  "statutory.rates",
  "purchase.list",
  "purchase.get",
  "purchase.create",
  "purchase.update",
  "purchase.delete",
  "purchase.storno",
  "purchase.validate",
  "purchase.unvalidate",
  "sale.list",
  "sale.get",
  "sale.create",
  "sale.update",
  "sale.delete",
  "sale.storno",
  "sale.validate",
  "sale.unvalidate",
  "treasury.paySupplier",
  "treasury.collectCustomer",
  "treasury.register",
  "treasury.documentSettlements",
  "treasury.postOperation",
  "treasury.settleFifo",
  "treasury.decont.list",
  "treasury.decont.create",
  "treasury.decont.delete",
  "partners.aging",
  "partners.settleAdvance",
  "partners.writeOffResidual",
  "journal.list",
  "journal.post",
  "journal.update",
  "journal.delete",
  "journal.ledger",
  "journal.currencyLedger",
  "journal.regenerate",
  "assetClass.list",
  "assetClass.create",
  "assetClass.update",
  "assetClass.delete",
  "fixedAsset.list",
  "fixedAsset.create",
  "fixedAsset.update",
  "fixedAsset.delete",
  "fixedAsset.revalue",
  "fixedAsset.dispose",
  "fixedAsset.depreciate",
  "fixedAsset.history",
  "deferred.list",
  "deferred.create",
  "deferred.delete",
  "deferred.allocate",
  "closing.closeVat",
  "closing.closeIncomeExpense",
  "closing.revalueFx",
  "closing.dischargeRetail",
  "closing.computeTax",
  "closing.closeYearEnd",
  "closing.reopenYearEnd",
  "closing.taxDeclaration",
  "closing.reopenMonth",
  "closing.checklist",
  "trialBalance.generate",
  "trialBalance.compare",
  "stock.balance",
  "stock.receive",
  "stock.consume",
  "stock.consume.unvalidate",
  "stock.recalculate",
  "stock.transfer",
  "stock.transfer.list",
  "stock.transfer.unvalidate",
  "stock.openLots",
  "stock.consume.list",
  "stock.oi.list",
  "stock.oi.putIntoUse",
  "stock.oi.scrap",
  "stock.opening.receive",
  "stock.manualDischarge",
  "stock.importText",
  "stock.reprice.list",
  "stock.reprice.create",
  "stock.special.mergeItem",
  "stock.serial.list",
  "stock.serial.record",
  "stock.serial.issue",
  "stock.inventory.list",
  "stock.inventory.record",
  "stock.report.situation",
  "stock.report.card",
  "stock.report.warehouse",
  "stock.report.supply",
  "stock.report.sales",
  "stock.report.sgr",
  "production.recipe.list",
  "production.recipe.save",
  "production.recipe.delete",
  "production.order.list",
  "production.produce",
  "production.unvalidate",
  "payroll.get",
  "payroll.run",
  "payroll.revisal",
  "vatJournal.sales",
  "vatJournal.purchases",
  "fiscal.d300",
  "fiscal.d394",
  "fiscal.d390",
  "fiscal.oss",
  "fiscal.tvaiUnsettled",
  "fiscal.efactura",
  "spv.config.get",
  "spv.config.save",
  "efactura.history",
  "efactura.upload",
  "efactura.listMessages",
  "efactura.checkStatus",
  "efactura.importXml",
  "efactura.previewHtml",
  "fiscal.saft",
  "saft.taxCodes.list",
  "saft.taxCodes.upsert",
  "saft.taxCodes.delete",
  "saft.settings.get",
  "saft.settings.save",
  "bilant.compute",
  "bilant.exportXml",
  "bilant.formula.save",
  "bilant.formula.delete",
  "etransport.list",
  "etransport.create",
  "etransport.delete",
  "etransport.submit",
  "fiscal.intrastat",
  "fiscal.d112",
  "fiscal.d205",
  "fiscal.lookupAnaf",
  "fiscal.checkVies",
  "fx.list",
  "fx.upsert",
  "fx.syncBnr",
  "report.trialBalanceHtml",
  "report.vatJournalHtml",
  "report.ledgerHtml",
  "report.payrollHtml",
  "report.cashRegisterHtml",
  "report.partnerConfirmationHtml",
  "report.invoiceHtml",
  "report.nirHtml",
  "report.accountingNoteHtml",
  "report.documentNoteHtml",
  "report.voucherHtml",
  "report.batchDocumentsHtml",
  "report.carteaMare",
  "report.carteaMareHtml",
  "report.inventoryRegister",
  "report.inventoryRegisterHtml",
  "report.multiLedgerHtml",
  "report.exportExcel",
  "report.labelsHtml",
  "report.payslipsHtml",
  "report.fnuassClaimHtml",
  "report.stockCardHtml",
  "report.warehouseReportHtml",
  "report.physicalInventoryHtml",
  "report.consumptionVoucherHtml",
  "report.transferNoteHtml",
  "report.productionVoucherHtml",
  "report.repricingPvHtml",
  "report.deliveryNoteHtml",
  "report.warrantyCertHtml",
  "report.fixedAssetCardHtml",
  "report.expenseReportHtml",
  "masterExt.itemTypes.list",
  "masterExt.itemTypes.save",
  "masterExt.itemTypes.delete",
  "masterExt.customerItemCodes.list",
  "masterExt.customerItemCodes.save",
  "masterExt.customerItemCodes.delete",
  "masterExt.deliveryAddresses.list",
  "masterExt.deliveryAddresses.save",
  "masterExt.deliveryAddresses.delete",
  "masterExt.catalog.list",
  "masterExt.catalog.upsert",
  "masterExt.catalog.delete",
  "masterExt.bulkVatChange",
  "masterExt.calcSalePrice",
  "masterExt.lookupStornoPrice",
  "commercial.contracts.list",
  "commercial.contracts.create",
  "commercial.contracts.delete",
  "commercial.contracts.generateRecurring",
  "commercial.orders.list",
  "commercial.orders.create",
  "commercial.orders.delete",
  "commercial.orders.convertToInvoice",
  "commercial.dvi.list",
  "commercial.dvi.create",
  "commercial.cheques.list",
  "commercial.cheques.create",
  "commercial.cheques.settle",
  "commercial.importBankStatement",
  "commercial.autoMatchBankStatement",
  "commercial.exportSepaPain001",
  "commercial.monetar.list",
  "commercial.monetar.save",
  "commercial.importCashRegisterZ",
  "payroll.groups.list",
  "payroll.prepareInputs",
  "payroll.groups.save",
  "payroll.prepareInputs",
  "payroll.groups.delete",
  "payroll.config.get",
  "payroll.config.save",
  "payroll.timesheet.list",
  "payroll.timesheet.save",
  "payroll.dependents.list",
  "payroll.dependents.save",
  "payroll.dependents.delete",
  "payroll.addenda.list",
  "payroll.addenda.save",
  "payroll.addenda.delete",
  "payroll.leaves.list",
  "payroll.leaves.create",
  "payroll.leaves.delete",
  "payroll.bonuses.list",
  "payroll.bonuses.save",
  "payroll.bonuses.delete",
  "payroll.pieceRate",
  "payroll.bulkUpdateSalaries",
  "payroll.simulate",
  "payroll.payments.list",
  "payroll.payments.record",
  "payroll.exportCardFile",
  "payroll.incomeCertificateHtml",
  "reges.config.get",
  "reges.config.save",
  "reges.messages.list",
  "reges.submit",
  "maintenance.run",
  "maintenance.importOpeningBalances",
  "maintenance.importCsv",
  "maintenance.exportCsv",
  "dashboard.kpis",
  "alarms.list",
  "alarms.create",
  "alarms.resolve",
  "alarms.delete",
  "alarms.generateAuto",
  "mail.config.get",
  "mail.config.save",
  "mail.log.list",
  "mail.send",
  "migration.list",
  "migration.runWizard",
  "audit.list",
]);

const COMMANDS_REQUIRING_PAYLOAD = new Set<string>([
  "company.create",
  "company.updateProfile",
  "company.settings.saveSociet",
  "company.settings.saveAutoAccounts",
  "company.archive",
  "company.delete",
  "company.copy",
  "company.setPassword",
  "company.verifyPassword",
  "period.status",
  "user.create",
  "user.update",
  "user.delete",
  "user.companies.get",
  "user.companies.set",
  "docSeries.create",
  "docSeries.update",
  "docSeries.delete",
  "docSeries.next",
  "taxRegime.create",
  "taxRegime.update",
  "taxRegime.delete",
  "selection.save",
  "selection.delete",
  "account.create",
  "account.update",
  "account.delete",
  "supplier.create",
  "supplier.update",
  "supplier.delete",
  "customer.create",
  "customer.update",
  "customer.delete",
  "item.create",
  "item.update",
  "item.delete",
  "warehouse.create",
  "warehouse.update",
  "warehouse.delete",
  "employee.create",
  "employee.update",
  "employee.delete",
  "purchase.get",
  "purchase.create",
  "purchase.update",
  "purchase.delete",
  "purchase.storno",
  "purchase.validate",
  "purchase.unvalidate",
  "sale.get",
  "sale.create",
  "sale.update",
  "sale.delete",
  "sale.storno",
  "sale.validate",
  "sale.unvalidate",
  "treasury.paySupplier",
  "treasury.collectCustomer",
  "treasury.register",
  "treasury.documentSettlements",
  "treasury.postOperation",
  "treasury.settleFifo",
  "treasury.decont.create",
  "treasury.decont.delete",
  "partners.aging",
  "partners.settleAdvance",
  "partners.writeOffResidual",
  "journal.post",
  "journal.update",
  "journal.delete",
  "journal.ledger",
  "journal.currencyLedger",
  "journal.regenerate",
  "assetClass.create",
  "assetClass.update",
  "assetClass.delete",
  "fixedAsset.create",
  "fixedAsset.update",
  "fixedAsset.delete",
  "fixedAsset.revalue",
  "fixedAsset.dispose",
  "fixedAsset.depreciate",
  "fixedAsset.history",
  "deferred.create",
  "deferred.delete",
  "deferred.allocate",
  "closing.closeVat",
  "closing.closeIncomeExpense",
  "closing.revalueFx",
  "closing.dischargeRetail",
  "closing.computeTax",
  "closing.closeYearEnd",
  "closing.reopenYearEnd",
  "closing.taxDeclaration",
  "closing.reopenMonth",
  "closing.checklist",
  "trialBalance.generate",
  "trialBalance.compare",
  "stock.balance",
  "stock.receive",
  "stock.consume",
  "stock.consume.unvalidate",
  "stock.recalculate",
  "stock.transfer",
  "stock.transfer.unvalidate",
  "stock.openLots",
  "stock.oi.putIntoUse",
  "stock.oi.scrap",
  "stock.opening.receive",
  "stock.manualDischarge",
  "stock.importText",
  "stock.reprice.create",
  "stock.special.mergeItem",
  "stock.serial.record",
  "stock.serial.issue",
  "stock.inventory.record",
  "stock.report.card",
  "stock.report.warehouse",
  "stock.report.supply",
  "stock.report.sales",
  "stock.report.sgr",
  "production.recipe.save",
  "production.recipe.delete",
  "production.produce",
  "production.unvalidate",
  "payroll.get",
  "payroll.run",
  "vatJournal.sales",
  "vatJournal.purchases",
  "fiscal.d300",
  "fiscal.d394",
  "fiscal.d390",
  "fiscal.oss",
  "fiscal.tvaiUnsettled",
  "fiscal.efactura",
  "spv.config.save",
  "efactura.upload",
  "efactura.checkStatus",
  "efactura.importXml",
  "efactura.previewHtml",
  "fiscal.saft",
  "saft.taxCodes.upsert",
  "saft.taxCodes.delete",
  "saft.settings.save",
  "bilant.compute",
  "bilant.exportXml",
  "bilant.formula.save",
  "bilant.formula.delete",
  "etransport.create",
  "etransport.delete",
  "etransport.submit",
  "fiscal.intrastat",
  "fiscal.d112",
  "fiscal.d205",
  "fiscal.lookupAnaf",
  "fiscal.checkVies",
  "fx.upsert",
  "report.trialBalanceHtml",
  "report.vatJournalHtml",
  "report.ledgerHtml",
  "report.payrollHtml",
  "report.cashRegisterHtml",
  "report.partnerConfirmationHtml",
  "report.invoiceHtml",
  "report.nirHtml",
  "report.accountingNoteHtml",
  "report.documentNoteHtml",
  "report.voucherHtml",
  "report.batchDocumentsHtml",
  "report.carteaMare",
  "report.carteaMareHtml",
  "report.inventoryRegister",
  "report.inventoryRegisterHtml",
  "report.multiLedgerHtml",
  "report.exportExcel",
  "report.labelsHtml",
  "report.payslipsHtml",
  "report.fnuassClaimHtml",
  "report.stockCardHtml",
  "report.warehouseReportHtml",
  "report.physicalInventoryHtml",
  "report.consumptionVoucherHtml",
  "report.transferNoteHtml",
  "report.productionVoucherHtml",
  "report.repricingPvHtml",
  "report.deliveryNoteHtml",
  "report.warrantyCertHtml",
  "report.fixedAssetCardHtml",
  "report.expenseReportHtml",
  "masterExt.itemTypes.save",
  "masterExt.itemTypes.delete",
  "masterExt.customerItemCodes.save",
  "masterExt.customerItemCodes.delete",
  "masterExt.deliveryAddresses.save",
  "masterExt.deliveryAddresses.delete",
  "masterExt.catalog.list",
  "masterExt.catalog.upsert",
  "masterExt.catalog.delete",
  "masterExt.bulkVatChange",
  "masterExt.calcSalePrice",
  "masterExt.lookupStornoPrice",
  "commercial.contracts.create",
  "commercial.contracts.delete",
  "commercial.contracts.generateRecurring",
  "commercial.orders.create",
  "commercial.orders.delete",
  "commercial.orders.convertToInvoice",
  "commercial.dvi.create",
  "commercial.cheques.create",
  "commercial.cheques.settle",
  "commercial.importBankStatement",
  "commercial.autoMatchBankStatement",
  "commercial.exportSepaPain001",
  "commercial.monetar.save",
  "commercial.importCashRegisterZ",
  "payroll.groups.save",
  "payroll.prepareInputs",
  "payroll.groups.delete",
  "payroll.config.save",
  "payroll.timesheet.list",
  "payroll.timesheet.save",
  "payroll.dependents.save",
  "payroll.dependents.delete",
  "payroll.addenda.save",
  "payroll.addenda.delete",
  "payroll.leaves.create",
  "payroll.leaves.delete",
  "payroll.bonuses.save",
  "payroll.bonuses.delete",
  "payroll.pieceRate",
  "payroll.bulkUpdateSalaries",
  "payroll.simulate",
  "payroll.payments.list",
  "payroll.payments.record",
  "payroll.exportCardFile",
  "payroll.incomeCertificateHtml",
  "reges.config.save",
  "maintenance.run",
  "maintenance.importOpeningBalances",
  "maintenance.importCsv",
  "maintenance.exportCsv",
  "dashboard.kpis",
  "alarms.create",
  "alarms.resolve",
  "alarms.delete",
  "mail.config.save",
  "mail.send",
  "migration.runWizard",
]);

/** Runtime validator for incoming JSON-RPC request bodies. */
export function validateRpcEnvelope(raw: unknown): RpcRequestEnvelope {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new ValidationError("RPC request body must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.companyCod !== "string") {
    throw new ValidationError("Field 'companyCod' must be a string");
  }
  const cmd = obj.command;
  if (!cmd || typeof cmd !== "object" || Array.isArray(cmd)) {
    throw new ValidationError("Field 'command' must be an object");
  }
  const cmdObj = cmd as Record<string, unknown>;
  if (typeof cmdObj.type !== "string" || !KNOWN_COMMAND_TYPES.has(cmdObj.type)) {
    throw new ValidationError(`Unknown or invalid RPC command type: '${String(cmdObj.type)}'`);
  }
  if (COMMANDS_REQUIRING_PAYLOAD.has(cmdObj.type)) {
    if (!cmdObj.payload || typeof cmdObj.payload !== "object" || Array.isArray(cmdObj.payload)) {
      throw new ValidationError(`Command '${cmdObj.type}' requires a JSON object 'payload'`);
    }
  } else if (
    cmdObj.payload !== undefined &&
    (typeof cmdObj.payload !== "object" || cmdObj.payload === null || Array.isArray(cmdObj.payload))
  ) {
    throw new ValidationError(`Command '${cmdObj.type}' payload must be a JSON object when provided`);
  }
  return {
    companyCod: obj.companyCod,
    command: cmdObj as unknown as AppCommand,
  };
}
