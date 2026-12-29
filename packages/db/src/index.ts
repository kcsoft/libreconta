export {
  BunSqliteDriver,
  defaultBunSqliteFactory,
  type DbHandle,
  type SqliteDriver,
  type SqliteDriverFactory,
  type SqlStatement,
  type SqlParam,
} from "./driver.ts";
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
export {
  WorkspaceManager,
  type CompanyRecord,
  type CreateCompanyInput,
  type UpdateCompanyProfileInput,
  type WorkspaceOptions,
} from "./workspace.ts";
export {
  AuthService,
  hashPassword,
  verifyPasswordHash,
  type SessionRecord,
  type UserPermissions,
  type UserRecord,
  type UserRole,
} from "./auth.ts";
