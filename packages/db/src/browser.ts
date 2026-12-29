/**
 * Browser-safe entrypoint for `@libreconta/db` — zero `bun:*` or `node:*` imports.
 * Used by both `@libreconta/app-server` (`LibreContaApplication`) and the browser SQLite-WASM Web Worker (`build:static`).
 */

import type { SqliteDriver } from "./driver-types.ts";

export type {
  DbHandle,
  SqliteDriver,
  SqliteDriverFactory,
  SqlParam,
  SqlStatement,
} from "./driver-types.ts";

export {
  AuthService,
  hashPassword,
  verifyPasswordHash,
  type SessionRecord,
  type UserPermissions,
  type UserRecord,
  type UserRole,
} from "./auth.ts";

export {
  COMPANY_BASE_DDL,
  DEFAULT_RO_ACCOUNTS,
  FREETAB_BASE_DDL,
  ensureBaseCompanySchema,
  ensureFreetabSchema,
} from "./company-schema.ts";

export { runCompanyMigrations } from "./migrations.ts";

export {
  CONFIG_DB_DDL,
  CORE_COMPANY_INDEXES,
  applyCoreIndexes,
  buildCreateTableSql,
  quoteIdent,
  userFields,
  vfpFieldToSqliteType,
  type VfpFieldDef,
  type VfpTableSchema,
} from "./schema.ts";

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

export interface CreateCompanyInput {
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

export interface UpdateCompanyProfileInput {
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

/**
 * Runtime-agnostic workspace port satisfied by both `WorkspaceManager` (Bun/Node filesystem)
 * and `BrowserWorkspaceManager` (SQLite-WASM + OPFS in Web Worker).
 */
export interface WorkspaceLike {
  readonly configDriver: SqliteDriver;
  listCompanies(): CompanyRecord[];
  getCompany(cod: string): CompanyRecord | null;
  createCompany(input: CreateCompanyInput): CompanyRecord;
  updateCompanyProfile(cod: string, patch: UpdateCompanyProfileInput): CompanyRecord;
  openCompanyDriver(cod: string): SqliteDriver;
  backupCompany(cod: string): string;
  archiveCompany(cod: string, archived: boolean): CompanyRecord;
  deleteCompany(cod: string): { deleted: boolean };
  copyCompany(sourceCod: string, targetCod: string, targetName: string): CompanyRecord;
  setCompanyPassword(cod: string, password: string): void;
  verifyCompanyPassword(cod: string, password: string): boolean;
  close(): void;
}
