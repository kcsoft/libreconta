import {
  ArrowLeftRight,
  Banknote,
  BarChart3,
  BookOpen,
  BookText,
  Boxes,
  Briefcase,
  Building,
  Building2,
  CalendarClock,
  ClipboardList,
  Clock,
  Database,
  Factory,
  FileBarChart2,
  FileCheck,
  FileCode2,
  FileInput,
  FileOutput,
  FileSpreadsheet,
  FolderOpen,
  Hash,
  HelpCircle,
  History,
  Keyboard,
  Landmark,
  Layers,
  Library,
  Lock,
  Package,
  Receipt,
  Route,
  Scale,
  Send,
  Settings,
  ShieldCheck,
  ShoppingCart,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wallet,
  Warehouse,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import type { UserPermissions } from "../api/rpc";

export type ModuleId =
  // Fișiere
  | "accounts"
  | "suppliers"
  | "customers"
  | "items"
  | "warehouses"
  | "employees"
  | "extended_master"
  // Operații
  | "purchases"
  | "sales"
  | "commercial"
  | "treasury"
  | "cheques_bank"
  | "journal"
  | "fixed_assets"
  | "deferred"
  | "stock"
  | "production"
  | "payroll"
  | "closing"
  // Situații - Listări
  | "trial_balance"
  | "account_ledger"
  | "gl_books"
  | "bilant"
  | "partner_balances"
  | "stock_reports"
  | "vat_journals"
  | "saft"
  | "dashboard_kpi"
  // Diverse
  | "fiscal_xml"
  | "efactura_spv"
  | "etransport"
  | "fx_rates"
  // Administrare
  | "audit_log"
  | "companies_admin"
  | "users_admin"
  | "doc_series"
  | "maintenance_utils"
  // Ajutor
  | "help";

export interface MenuItemDef {
  id: ModuleId;
  label: string;
  domain: string;
  icon: LucideIcon;
  shortcut?: string;
  requiredPerm?: keyof UserPermissions;
  /** Whether opening this module requires an active company. Defaults to `true`. */
  requiresCompany?: boolean;
  /** Render a visual separator line above this item in dropdown menus. */
  separatorBefore?: boolean;
}

export interface MenuDomainDef {
  key: string;
  label: string;
  icon: LucideIcon;
  items: MenuItemDef[];
}

export const LIBRECONTA_MENU: readonly MenuDomainDef[] = [
  {
    key: "fisiere",
    label: "Fișiere",
    icon: FolderOpen,
    items: [
      { id: "accounts", label: "Plan conturi", domain: "Fișiere", icon: BookOpen },
      { id: "suppliers", label: "Furnizori", domain: "Fișiere", icon: Truck },
      { id: "customers", label: "Clienți", domain: "Fișiere", icon: Users },
      { id: "items", label: "Articole", domain: "Fișiere", icon: Package, separatorBefore: true },
      { id: "warehouses", label: "Gestiuni", domain: "Fișiere", icon: Warehouse },
      { id: "employees", label: "Salariați", domain: "Fișiere", icon: UserCheck, separatorBefore: true },
      { id: "extended_master", label: "Nomenclatoare extinse & Utilitare", domain: "Fișiere", icon: Database },
    ],
  },
  {
    key: "operatii",
    label: "Operații",
    icon: Briefcase,
    items: [
      { id: "purchases", label: "Intrări (Facturi furnizori)", domain: "Operații", icon: FileInput },
      { id: "sales", label: "Ieșiri (Facturi clienți)", domain: "Operații", icon: FileOutput },
      { id: "commercial", label: "Contracte, Comenzi, DVI & POS", domain: "Operații", icon: ShoppingCart },
      { id: "treasury", label: "Casă & Bancă (Încasări / Plăți)", domain: "Operații", icon: Landmark, requiredPerm: "drpl", separatorBefore: true },
      { id: "cheques_bank", label: "Cecuri/BO, Extrase MT940 & Monetar", domain: "Operații", icon: Banknote, requiredPerm: "drpl" },
      { id: "journal", label: "Registru jurnal", domain: "Operații", icon: BookText, separatorBefore: true },
      { id: "fixed_assets", label: "Imobilizări & Catalog HG 2139", domain: "Operații", icon: Building2 },
      { id: "deferred", label: "Cheltuieli & Venituri în avans (471/472)", domain: "Operații", icon: CalendarClock },
      { id: "stock", label: "Stocuri, Consumuri & Transferuri", domain: "Operații", icon: Boxes, separatorBefore: true },
      { id: "production", label: "Producție & Rețete (BOM)", domain: "Operații", icon: Factory },
      { id: "payroll", label: "State salarii", domain: "Operații", icon: Wallet, separatorBefore: true },
      { id: "closing", label: "Închidere lună (TVA / 121)", domain: "Operații", icon: Lock, requiredPerm: "drval" },
    ],
  },
  {
    key: "situatii",
    label: "Situații - Listări",
    icon: BarChart3,
    items: [
      { id: "trial_balance", label: "Balanță de verificare", domain: "Situații - Listări", icon: Scale },
      { id: "account_ledger", label: "Fișă de cont", domain: "Situații - Listări", icon: FileSpreadsheet },
      { id: "gl_books", label: "Cartea Mare & Registrul Inventar", domain: "Situații - Listări", icon: Library },
      { id: "bilant", label: "Bilanț anual (F10–F40)", domain: "Situații - Listări", icon: FileBarChart2 },
      { id: "partner_balances", label: "Situație furnizori / clienți (Aging)", domain: "Situații - Listări", icon: Clock, separatorBefore: true },
      { id: "stock_reports", label: "Rapoarte Stocuri, Fișă Magazie & SGR", domain: "Situații - Listări", icon: ClipboardList },
      { id: "vat_journals", label: "Jurnale TVA (Cumpărări / Vânzări)", domain: "Situații - Listări", icon: Receipt },
      { id: "saft", label: "Declarația 406 (SAF-T)", domain: "Situații - Listări", icon: FileCode2, separatorBefore: true },
      { id: "dashboard_kpi", label: "Indicatori & Grafice (KPI)", domain: "Situații - Listări", icon: TrendingUp },
    ],
  },
  {
    key: "diverse",
    label: "Diverse",
    icon: Layers,
    items: [
      { id: "fiscal_xml", label: "Declarații ANAF (D300 / D394 / D390 / D112 / D205)", domain: "Diverse", icon: FileCheck },
      { id: "efactura_spv", label: "RO e-Factura SPV & Import XML", domain: "Diverse", icon: Send },
      { id: "etransport", label: "RO e-Transport (UIT)", domain: "Diverse", icon: Route },
      { id: "fx_rates", label: "Cursuri valutare (BNR)", domain: "Diverse", icon: ArrowLeftRight, separatorBefore: true },
    ],
  },
  {
    key: "administrare",
    label: "Administrare",
    icon: Settings,
    items: [
      { id: "companies_admin", label: "Configurare societăți & Backup", domain: "Administrare", icon: Building, requiresCompany: false },
      { id: "users_admin", label: "Administrare utilizatori & Drepturi", domain: "Administrare", icon: ShieldCheck, requiresCompany: false },
      { id: "doc_series", label: "Serii documente & Regim TVA", domain: "Administrare", icon: Hash },
      { id: "maintenance_utils", label: "Mentenanță, Import/Export, Migrare & Alarme", domain: "Administrare", icon: Wrench, separatorBefore: true },
      { id: "audit_log", label: "Jurnal audit (Audit Log)", domain: "Administrare", icon: History },
    ],
  },
  {
    key: "ajutor",
    label: "Ajutor",
    icon: HelpCircle,
    items: [{ id: "help", label: "Scurtături & Ghid rapid", domain: "Ajutor", icon: Keyboard, requiresCompany: false }],
  },
];

export const ALL_MENU_ITEMS: MenuItemDef[] = LIBRECONTA_MENU.flatMap((d) => d.items);

export function moduleRequiresCompany(id: ModuleId): boolean {
  const def = ALL_MENU_ITEMS.find((i) => i.id === id);
  return def?.requiresCompany !== false;
}
