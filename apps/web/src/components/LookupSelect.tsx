import { useMemo, useState } from "react";

export interface LookupOption {
  value: string;
  label: string;
  sublabel?: string;
}

/** Searchable ERP lookup combobox. */
export function LookupSelect({
  options,
  value,
  onChange,
  placeholder = "Selectează...",
  disabled = false,
}: {
  options: LookupOption[];
  value: string;
  onChange: (val: string) => void;
  placeholder?: string;
  disabled?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);

  const selected = useMemo(() => options.find((o) => o.value === value), [options, value]);
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options.slice(0, 60);
    return options
      .filter(
        (o) =>
          o.value.toLowerCase().includes(q) ||
          o.label.toLowerCase().includes(q) ||
          (o.sublabel ?? "").toLowerCase().includes(q)
      )
      .slice(0, 60);
  }, [options, query]);

  return (
    <div style={{ position: "relative" }}>
      <input
        className="input"
        disabled={disabled}
        value={open ? query : selected ? `${selected.value} — ${selected.label}` : ""}
        placeholder={placeholder}
        onFocus={() => {
          setQuery("");
          setOpen(true);
        }}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => setQuery(e.target.value)}
        style={{ width: "100%" }}
      />
      {open && (
        <div
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
            maxHeight: 220,
            overflowY: "auto",
            background: "var(--surface)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            boxShadow: "0 8px 20px rgba(0,0,0,0.12)",
            zIndex: 50,
          }}
        >
          {filtered.length === 0 ? (
            <div style={{ padding: 8, color: "var(--muted)" }}>Niciun rezultat</div>
          ) : (
            filtered.map((o) => (
              <div
                key={o.value}
                onMouseDown={() => {
                  onChange(o.value);
                  setOpen(false);
                }}
                style={{
                  padding: "6px 10px",
                  cursor: "pointer",
                  background: o.value === value ? "#e8f3f9" : undefined,
                  borderBottom: "1px solid #f0f2f5",
                }}
              >
                <strong>{o.value}</strong> — {o.label}
                {o.sublabel && <span style={{ color: "var(--muted)", marginLeft: 8 }}>{o.sublabel}</span>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
