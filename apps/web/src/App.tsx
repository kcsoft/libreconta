import { useEffect, useState, type FormEvent } from "react";
import { checkHealth, IS_STATIC_MODE, IS_TAURI, type HealthStatus } from "./api/rpc";
import { AppShell } from "./components/AppShell";
import type { ModuleId } from "./navigation/menu";
import { AccountLedgerScreen } from "./screens/accounting/AccountLedgerScreen";
import { ChequesBankScreen } from "./screens/accounting/ChequesBankScreen";
import { ClosingScreen } from "./screens/accounting/ClosingScreen";
import { DeferredScreen } from "./screens/accounting/DeferredScreen";
import { DocumentsScreen } from "./screens/accounting/DocumentsScreen";
import { FixedAssetsScreen } from "./screens/accounting/FixedAssetsScreen";
import { JournalScreen } from "./screens/accounting/JournalScreen";
import { TreasuryScreen } from "./screens/accounting/TreasuryScreen";
import { AuditLogScreen, CompaniesAdminScreen, HelpScreen } from "./screens/admin/AdminScreens";
import { DocSeriesScreen } from "./screens/admin/DocSeriesScreen";
import { MaintenanceUtilitiesScreen } from "./screens/admin/MaintenanceUtilitiesScreen";
import { UsersAdminScreen } from "./screens/admin/UsersAdminScreen";
import { EFacturaSpvScreen } from "./screens/fiscal/EFacturaSpvScreen";
import { ETransportScreen } from "./screens/fiscal/ETransportScreen";
import { FiscalDeclarationsScreen } from "./screens/fiscal/FiscalDeclarationsScreen";
import { FxRatesScreen } from "./screens/fiscal/FxRatesScreen";
import { AccountsScreen } from "./screens/master/AccountsScreen";
import { EmployeesScreen } from "./screens/master/EmployeesScreen";
import { ExtendedMasterScreen } from "./screens/master/ExtendedMasterScreen";
import { ItemsScreen } from "./screens/master/ItemsScreen";
import { PartnersScreen } from "./screens/master/PartnersScreen";
import { WarehousesScreen } from "./screens/master/WarehousesScreen";
import { CommercialScreen } from "./screens/operations/CommercialScreen";
import { PayrollScreen } from "./screens/operations/PayrollScreen";
import { ProductionScreen } from "./screens/operations/ProductionScreen";
import { StockScreen } from "./screens/operations/StockScreen";
import { BilantScreen } from "./screens/reports/BilantScreen";
import { DashboardKpiScreen } from "./screens/reports/DashboardKpiScreen";
import { GlBooksScreen } from "./screens/reports/GlBooksScreen";
import { PartnerBalancesScreen } from "./screens/reports/PartnerBalancesScreen";
import { StockReportsScreen } from "./screens/reports/StockReportsScreen";
import { TrialBalanceScreen } from "./screens/reports/TrialBalanceScreen";
import { VatJournalsScreen } from "./screens/reports/VatJournalsScreen";
import { useSession } from "./state/session";

export function App() {
  const { user, signIn } = useSession();
  const [serverStatus, setServerStatus] = useState<"checking" | "online" | "offline">("checking");
  const [serverCompanies, setServerCompanies] = useState<number>(0);
  const [storageMode, setStorageMode] = useState<HealthStatus["storage"]>(undefined);
  const [initError, setInitError] = useState<string | null>(null);
  const [username, setUsername] = useState("ADMIN");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    checkHealth()
      .then((h) => {
        setServerStatus("online");
        setServerCompanies(h.companies);
        setStorageMode(h.storage);
        setInitError(null);
      })
      .catch((err) => {
        setServerStatus("offline");
        setInitError(err instanceof Error ? err.message : String(err));
      });
  }, []);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(username, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!user) {
    return (
      <div style={{ minHeight: "100vh", display: "grid", placeItems: "center", padding: 24 }}>
        <div className="card" style={{ width: 380 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
            <h2 style={{ margin: 0, color: "var(--primary)" }}>LibreConta</h2>
            <span className={`badge ${serverStatus === "online" ? "badge-ok" : "badge-err"}`}>
              {serverStatus === "checking"
                ? IS_TAURI
                  ? "Inițializare bază de date..."
                  : IS_STATIC_MODE
                    ? "Inițializare SQLite WASM..."
                    : "Verificare server..."
                : serverStatus === "online"
                  ? IS_TAURI
                    ? `SQLite Local (${serverCompanies} firme)`
                    : IS_STATIC_MODE
                      ? `SQLite WASM · ${storageMode === "opfs" ? "OPFS" : storageMode === "indexeddb" ? "IndexedDB" : "Memorie"} (${serverCompanies} firme)`
                      : `Server online (${serverCompanies} firme)`
                  : IS_TAURI
                    ? "Eroare stocare locală"
                    : IS_STATIC_MODE
                      ? "Eroare SQLite WASM"
                      : "Server offline (4310)"}
            </span>
          </div>
          <p style={{ margin: "0 0 16px", color: "var(--muted)" }}>
            {IS_TAURI ? (
              <>
                Aplicație desktop cu bază de date <code>SQLite</code> integrată local (fără server extern).
              </>
            ) : IS_STATIC_MODE ? (
              <>
                Mod static 100% în browser (<code>SQLite WASM + {storageMode === "opfs" ? "OPFS" : storageMode === "indexeddb" ? "IndexedDB" : "OPFS / IndexedDB"}</code>). Datele sunt salvate local în browser.
              </>
            ) : (
              <>
                Autentificare în serverul local <code>@libreconta/app-server</code>.
              </>
            )}
          </p>
          <form onSubmit={handleLogin} style={{ display: "grid", gap: 10 }}>
            <label style={{ display: "grid", gap: 4 }}>
              <span>Utilizator</span>
              <input className="input" value={username} onChange={(e) => setUsername(e.target.value)} required />
            </label>
            <label style={{ display: "grid", gap: 4 }}>
              <span>Parolă</span>
              <input
                className="input"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="(implicit goală pentru ADMIN)"
              />
            </label>
            {(error || initError) && (
              <div style={{ color: "var(--danger)", fontWeight: 500, wordBreak: "break-word" }}>
                {error || initError}
              </div>
            )}
            <button type="submit" className="btn btn-primary" disabled={busy || serverStatus !== "online"}>
              {busy ? "Autentificare..." : "Conectare"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <AppShell
      renderModule={(id: ModuleId) => {
        switch (id) {
          case "accounts":
            return <AccountsScreen />;
          case "suppliers":
            return <PartnersScreen kind="supplier" />;
          case "customers":
            return <PartnersScreen kind="customer" />;
          case "items":
            return <ItemsScreen />;
          case "warehouses":
            return <WarehousesScreen />;
          case "employees":
            return <EmployeesScreen />;
          case "extended_master":
            return <ExtendedMasterScreen />;
          case "purchases":
            return <DocumentsScreen kind="purchase" />;
          case "sales":
            return <DocumentsScreen kind="sale" />;
          case "commercial":
            return <CommercialScreen />;
          case "treasury":
            return <TreasuryScreen />;
          case "cheques_bank":
            return <ChequesBankScreen />;
          case "journal":
            return <JournalScreen />;
          case "fixed_assets":
            return <FixedAssetsScreen />;
          case "deferred":
            return <DeferredScreen />;
          case "account_ledger":
            return <AccountLedgerScreen />;
          case "gl_books":
            return <GlBooksScreen />;
          case "bilant":
            return <BilantScreen />;
          case "dashboard_kpi":
            return <DashboardKpiScreen />;
          case "maintenance_utils":
            return <MaintenanceUtilitiesScreen />;
          case "closing":
            return <ClosingScreen />;
          case "trial_balance":
            return <TrialBalanceScreen />;
          case "partner_balances":
            return <PartnerBalancesScreen />;
          case "stock_reports":
            return <StockReportsScreen />;
          case "vat_journals":
            return <VatJournalsScreen />;
          case "saft":
            return <FiscalDeclarationsScreen defaultFocus="saft" />;
          case "fiscal_xml":
            return <FiscalDeclarationsScreen defaultFocus="anaf" />;
          case "efactura_spv":
            return <EFacturaSpvScreen />;
          case "etransport":
            return <ETransportScreen />;
          case "fx_rates":
            return <FxRatesScreen />;
          case "stock":
            return <StockScreen />;
          case "production":
            return <ProductionScreen />;
          case "payroll":
            return <PayrollScreen />;
          case "audit_log":
            return <AuditLogScreen />;
          case "companies_admin":
            return <CompaniesAdminScreen />;
          case "users_admin":
            return <UsersAdminScreen />;
          case "doc_series":
            return <DocSeriesScreen />;
          case "help":
            return <HelpScreen />;
        }
      }}
    />
  );
}
