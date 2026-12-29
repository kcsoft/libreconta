import { useEffect, useMemo, useState } from "react";
import { ALL_MENU_ITEMS, moduleRequiresCompany, type ModuleId } from "../navigation/menu";

/** Keyboard-first Cmd/Ctrl+K command palette to open any module instantly. */
export function CommandPalette({
  open,
  hasActiveCompany,
  onClose,
  onSelect,
}: {
  open: boolean;
  hasActiveCompany: boolean;
  onClose: () => void;
  onSelect: (id: ModuleId) => void;
}) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (open) setQuery("");
  }, [open]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return ALL_MENU_ITEMS;
    return ALL_MENU_ITEMS.filter(
      (i) => i.label.toLowerCase().includes(q) || i.domain.toLowerCase().includes(q) || i.id.includes(q)
    );
  }, [query]);

  if (!open) return null;

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" style={{ width: 520, padding: 12 }} onClick={(e) => e.stopPropagation()}>
        <input
          autoFocus
          className="input"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            if (e.key === "Enter") {
              const firstAllowed = matches.find((m) => hasActiveCompany || !moduleRequiresCompany(m.id));
              if (firstAllowed) {
                onSelect(firstAllowed.id);
                onClose();
              }
            }
          }}
          placeholder="Deschide modul (ex: Furnizori, Balanță, Intrări, Salarii, SAF-T)..."
          style={{ width: "100%", marginBottom: 8 }}
        />
        <div style={{ maxHeight: 320, overflowY: "auto" }}>
          {matches.map((m) => {
            const locked = !hasActiveCompany && moduleRequiresCompany(m.id);
            const Icon = m.icon;
            return (
              <div
                key={m.id}
                onClick={() => {
                  if (locked) return;
                  onSelect(m.id);
                  onClose();
                }}
                title={locked ? "Selectează sau creează o societate mai întâi" : undefined}
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 10,
                  padding: "8px 10px",
                  cursor: locked ? "not-allowed" : "pointer",
                  opacity: locked ? 0.45 : 1,
                  borderRadius: 4,
                }}
                className="palette-item"
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                  <Icon size={15} strokeWidth={1.85} style={{ color: "var(--muted)", flexShrink: 0 }} aria-hidden="true" />
                  <strong>{m.label}</strong>
                </span>
                <span style={{ color: "var(--muted)", fontSize: 12 }}>
                  {locked ? "Necesită firmă" : m.domain}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
