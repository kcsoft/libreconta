import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Bell, HardDriveDownload, LogOut, Plus, Search, X } from "lucide-react";
import { ALL_MENU_ITEMS, moduleRequiresCompany, LIBRECONTA_MENU, type ModuleId } from "../navigation/menu";
import { useSession } from "../state/session";
import { CommandPalette } from "./CommandPalette";

export interface AppShellProps {
  renderModule: (id: ModuleId, openTab: (id: ModuleId) => void) => ReactNode;
}

export function AppShell({ renderModule }: AppShellProps) {
  const { user, companies, activeCompany, year, month, signOut, selectCompany, setPeriod, refreshCompanies, rpc } =
    useSession();
  const [openTabs, setOpenTabs] = useState<ModuleId[]>(["trial_balance"]);
  const [activeTab, setActiveTab] = useState<ModuleId>("trial_balance");
  const [openMenu, setOpenMenu] = useState<string | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [newCoOpen, setNewCoOpen] = useState(false);
  const [periodClosed, setPeriodClosed] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [activeAlarms, setActiveAlarms] = useState(0);

  useEffect(() => {
    if (!activeCompany) {
      setActiveAlarms(0);
      return;
    }
    void rpc<Array<{ stare: string }>>("alarms.list")
      .then((list) => setActiveAlarms(list.filter((a) => a.stare === "ACTIVA").length))
      .catch(() => setActiveAlarms(0));
  }, [activeCompany, rpc]);

  // New company form state
  const [coCod, setCoCod] = useState("");
  const [coName, setCoName] = useState("");
  const [coCui, setCoCui] = useState("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteOpen((v) => !v);
      }
      if (e.key === "Escape") {
        setOpenMenu(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (!activeCompany) {
      setPeriodClosed(false);
      return;
    }
    rpc<{ closed: boolean }>("period.status", { year, month })
      .then((s) => setPeriodClosed(s.closed))
      .catch(() => setPeriodClosed(false));
  }, [activeCompany, year, month, rpc]);

  // Ensure company-specific tabs cannot stay active when no company is open
  useEffect(() => {
    if (!activeCompany && moduleRequiresCompany(activeTab)) {
      setOpenTabs((prev) => prev.filter((t) => !moduleRequiresCompany(t)));
      setActiveTab("companies_admin");
    }
  }, [activeCompany, activeTab]);

  function openTab(id: ModuleId) {
    if (!activeCompany && moduleRequiresCompany(id)) {
      setToast("Selectează sau creează o societate pentru a deschide acest modul.");
      setOpenMenu(null);
      return;
    }
    setOpenTabs((prev) => (prev.includes(id) ? prev : [...prev, id]));
    setActiveTab(id);
    setOpenMenu(null);
  }

  function closeTab(id: ModuleId) {
    setOpenTabs((prev) => {
      const next = prev.filter((t) => t !== id);
      if (activeTab === id) setActiveTab(next[next.length - 1] ?? "help");
      return next;
    });
  }

  async function handleBackup() {
    if (!activeCompany) {
      setToast("Selectează o societate înainte de a face backup.");
      return;
    }
    try {
      const res = await rpc<{ path: string }>("company.backup");
      setToast(`Backup salvat: ${res.path}`);
      setTimeout(() => setToast(null), 4000);
    } catch (err) {
      setToast(`Eroare backup: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async function handleCreateCompany(e: FormEvent) {
    e.preventDefault();
    try {
      const newCod = coCod.trim();
      await rpc("company.create", { cod: newCod, nume: coName, cod_fiscal: coCui });
      await refreshCompanies();
      setCoCod("");
      setCoName("");
      setCoCui("");
      setNewCoOpen(false);
    } catch (err) {
      setToast(err instanceof Error ? err.message : String(err));
    }
  }

  return (
    <div style={{ minHeight: "100vh", display: "grid", gridTemplateRows: "42px 34px 1fr 28px" }}>
      {/* Top 6-domain Menu Bar */}
      <header className="topbar" onMouseLeave={() => setOpenMenu(null)}>
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <strong style={{ marginRight: 12, letterSpacing: 0.3 }}>LibreConta</strong>
          {LIBRECONTA_MENU.map((dom) => {
            const DomIcon = dom.icon;
            return (
              <div key={dom.key} style={{ position: "relative" }}>
                <button
                  className="menu-pad"
                  onClick={() => setOpenMenu(openMenu === dom.key ? null : dom.key)}
                  onMouseEnter={() => openMenu && setOpenMenu(dom.key)}
                >
                  <DomIcon size={14} strokeWidth={1.9} aria-hidden="true" />
                  <span>{dom.label}</span>
                </button>
                {openMenu === dom.key && (
                  <div className="menu-dropdown">
                    {dom.items.map((item) => {
                      const locked = !activeCompany && moduleRequiresCompany(item.id);
                      const ItemIcon = item.icon;
                      return (
                        <Fragment key={item.id}>
                          {item.separatorBefore && <div className="menu-separator" role="separator" />}
                          <button
                            className="menu-item"
                            disabled={locked}
                            title={locked ? "Selectează sau creează o societate mai întâi" : undefined}
                            style={locked ? { opacity: 0.45, cursor: "not-allowed" } : undefined}
                            onClick={() => openTab(item.id)}
                          >
                            <ItemIcon size={15} strokeWidth={1.85} className="menu-item-icon" aria-hidden="true" />
                            <span>{item.label}</span>
                          </button>
                        </Fragment>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          {activeCompany && (
            <button
              className="btn-ghost"
              onClick={() => openTab("maintenance_utils")}
              title="Alarme & termene active"
              style={activeAlarms > 0 ? { color: "#fde047", fontWeight: 700 } : undefined}
            >
              <Bell size={13} strokeWidth={2} aria-hidden="true" />
              <span>{activeAlarms}</span>
            </button>
          )}
          <button className="btn-ghost" onClick={() => setPaletteOpen(true)} title="Căutare modul (Cmd/Ctrl+K)">
            <Search size={13} strokeWidth={2} aria-hidden="true" />
            <span>⌘K Căutare</span>
          </button>
          <select
            value={activeCompany?.cod ?? ""}
            onChange={(e) => selectCompany(e.target.value)}
            style={{ padding: "4px 8px", borderRadius: 4, border: "none", maxWidth: 220 }}
          >
            <option value="">— Fără societate —</option>
            {companies.map((c) => (
              <option key={c.cod} value={c.cod}>
                {c.cod} — {c.nume}
              </option>
            ))}
          </select>
          {user?.tip === "Admin" && (
            <button className="btn-ghost" onClick={() => setNewCoOpen(true)} title="Adaugă firmă nouă">
              <Plus size={13} strokeWidth={2.2} aria-hidden="true" />
              <span>Firmă</span>
            </button>
          )}
          <div style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
            <select
              value={month}
              onChange={(e) => setPeriod(year, Number(e.target.value))}
              style={{ padding: "3px 5px", borderRadius: 4, border: "none" }}
            >
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <option key={m} value={m}>
                  {String(m).padStart(2, "0")}
                </option>
              ))}
            </select>
            <input
              type="number"
              value={year}
              onChange={(e) => setPeriod(Number(e.target.value), month)}
              style={{ width: 62, padding: "3px 5px", borderRadius: 4, border: "none" }}
            />
            <span className={`badge ${periodClosed ? "badge-err" : "badge-ok"}`}>
              {periodClosed ? "Lună închisă" : "Deschisă"}
            </span>
          </div>
          <button className="btn-ghost" onClick={signOut}>
            <LogOut size={13} strokeWidth={2} aria-hidden="true" />
            <span>Ieșire ({user?.utilizator})</span>
          </button>
        </div>
      </header>

      {/* Multi-Tab MDI Strip */}
      <nav className="tabbar">
        {openTabs.map((id) => {
          const def = ALL_MENU_ITEMS.find((i) => i.id === id);
          const TabIcon = def?.icon;
          const isActive = id === activeTab;
          return (
            <div key={id} className={`tab ${isActive ? "tab-active" : ""}`} onClick={() => setActiveTab(id)}>
              {TabIcon && <TabIcon size={13} strokeWidth={1.9} aria-hidden="true" />}
              <span>{def?.label ?? id}</span>
              <button
                className="tab-close"
                aria-label={`Închide ${def?.label ?? id}`}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(id);
                }}
              >
                <X size={13} strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          );
        })}
      </nav>

      {/* Active Workspace View */}
      <main style={{ padding: 14, overflow: "auto" }}>
        {toast && (
          <div className="card" style={{ marginBottom: 10, borderColor: "var(--primary)", background: "#eef7fc" }}>
            {toast}
          </div>
        )}
        {openTabs.length === 0 ? (
          <div className="card">
            {!activeCompany ? (
              <div style={{ display: "grid", gap: 10 }}>
                <strong>Nicio societate deschisă.</strong>
                <span style={{ color: "var(--muted)" }}>
                  Selectează o societate existentă din bara de sus sau creează una nouă pentru a accesa modulele de contabilitate, stocuri, salarii și declarații.
                </span>
                <div style={{ display: "flex", gap: 8 }}>
                  {user?.tip === "Admin" && (
                    <button className="btn btn-primary" onClick={() => setNewCoOpen(true)}>
                      + Creează firmă nouă
                    </button>
                  )}
                  <button className="btn" onClick={() => openTab("companies_admin")}>
                    Configurare societăți
                  </button>
                </div>
              </div>
            ) : (
              "Selectează un modul din meniul de sus sau apasă Cmd/Ctrl+K."
            )}
          </div>
        ) : !activeCompany && moduleRequiresCompany(activeTab) ? (
          <div className="card">
            <strong>Nicio societate deschisă.</strong> Selectează o societate din bara de sus pentru a accesa acest modul.
          </div>
        ) : (
          renderModule(activeTab, openTab)
        )}
      </main>

      {/* Status Bar */}
      <footer className="statusbar">
        <span>
          Societate: <strong>{activeCompany?.nume ?? "-"}</strong> ({activeCompany?.cod_fiscal || "fără CUI"})
        </span>
        <div style={{ display: "flex", gap: 14, alignItems: "center" }}>
          <button
            className="link-btn"
            onClick={handleBackup}
            disabled={!activeCompany}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              ...(!activeCompany ? { opacity: 0.45, cursor: "not-allowed" } : {}),
            }}
          >
            <HardDriveDownload size={13} strokeWidth={1.9} aria-hidden="true" />
            <span>Backup rapid SQLite</span>
          </button>
          <span>
            Utilizator: {user?.utilizator} [{user?.tip}]
          </span>
        </div>
      </footer>

      <CommandPalette open={paletteOpen} hasActiveCompany={Boolean(activeCompany)} onClose={() => setPaletteOpen(false)} onSelect={openTab} />

      {newCoOpen && (
        <div className="modal-backdrop" onClick={() => setNewCoOpen(false)}>
          <div className="modal-box" style={{ width: 380 }} onClick={(e) => e.stopPropagation()}>
            <h3 style={{ marginTop: 0 }}>Firmă nouă</h3>
            <form onSubmit={handleCreateCompany} style={{ display: "grid", gap: 10 }}>
              <label style={{ display: "grid", gap: 4 }}>
                <span>Cod (4 cifre)</span>
                <input className="input" value={coCod} onChange={(e) => setCoCod(e.target.value)} required placeholder="0002" />
              </label>
              <label style={{ display: "grid", gap: 4 }}>
                <span>Denumire</span>
                <input className="input" value={coName} onChange={(e) => setCoName(e.target.value)} required placeholder="SC DEMO SRL" />
              </label>
              <label style={{ display: "grid", gap: 4 }}>
                <span>CUI / CIF</span>
                <input className="input" value={coCui} onChange={(e) => setCoCui(e.target.value)} placeholder="RO14399840" />
              </label>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
                <button type="button" className="btn" onClick={() => setNewCoOpen(false)}>
                  Anulare
                </button>
                <button type="submit" className="btn btn-primary">
                  Salvare
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
