import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useSession } from "../state/session";

export interface ColumnDef<T> {
  key: string;
  header: string;
  align?: "left" | "right" | "center";
  render?: (row: T) => ReactNode;
  sortValue?: (row: T) => string | number;
  exportValue?: (row: T) => string | number;
  footer?: ReactNode;
}

function downloadFile(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function downloadCsv(filename: string, headers: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => {
    const s = String(v ?? "");
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = "\uFEFF" + [headers.map(esc).join(","), ...rows.map((r) => r.map(esc).join(","))].join("\r\n");
  downloadFile(filename, csv, "text/csv;charset=utf-8;");
}

export function DataTable<T extends Record<string, any>>({
  rows,
  columns,
  rowKey,
  searchPlaceholder = "Căutare rapidă...",
  exportFilename,
  filterScreen,
  toolbarExtra,
  emptyMessage = "Nu există înregistrări.",
}: {
  rows: T[];
  columns: ColumnDef<T>[];
  rowKey: (row: T, index: number) => string | number;
  searchPlaceholder?: string;
  exportFilename?: string;
  filterScreen?: string;
  toolbarExtra?: ReactNode;
  emptyMessage?: string;
}) {
  const { activeCompany, rpc } = useSession();
  const [search, setSearch] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [colFilters, setColFilters] = useState<Record<string, string>>({});
  const [savedSelections, setSavedSelections] = useState<Array<{ id: number; name: string; filters_json: string }>>([]);
  const [selName, setSelName] = useState("");
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [excelBusy, setExcelBusy] = useState(false);

  const screenKey = filterScreen || exportFilename?.replace(/\.[^.]+$/, "") || "";

  useEffect(() => {
    if (!showFilters || !screenKey || !activeCompany) return;
    rpc<Array<{ id: number; name: string; filters_json: string }>>("selection.list", { screen: screenKey })
      .then(setSavedSelections)
      .catch(() => {});
  }, [showFilters, screenKey, activeCompany, rpc]);

  const filterableCols = useMemo(
    () => columns.filter((c) => c.key !== "_actions" && c.key !== "actions"),
    [columns]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const activeColFilters = Object.entries(colFilters).filter(([, v]) => v.trim() !== "");
    let list = rows.filter((r) => {
      if (q) {
        const matchesGlobal = columns.some((c) => {
          const val = c.exportValue ? c.exportValue(r) : r[c.key];
          return String(val ?? "").toLowerCase().includes(q);
        });
        if (!matchesGlobal) return false;
      }
      for (const [key, term] of activeColFilters) {
        const col = columns.find((c) => c.key === key);
        const val = col?.exportValue ? col.exportValue(r) : r[key];
        if (!String(val ?? "").toLowerCase().includes(term.trim().toLowerCase())) {
          return false;
        }
      }
      return true;
    });

    if (sortKey) {
      const col = columns.find((c) => c.key === sortKey);
      list = [...list].sort((a, b) => {
        const va = col?.sortValue ? col.sortValue(a) : a[sortKey];
        const vb = col?.sortValue ? col.sortValue(b) : b[sortKey];
        const cmp =
          typeof va === "number" && typeof vb === "number"
            ? va - vb
            : String(va ?? "").localeCompare(String(vb ?? ""), "ro");
        return sortDir === "asc" ? cmp : -cmp;
      });
    }
    return list;
  }, [rows, columns, search, colFilters, sortKey, sortDir]);

  async function handleSaveSelection() {
    if (!screenKey || !selName.trim()) return;
    await rpc("selection.save", { screen: screenKey, name: selName.trim(), filters: colFilters });
    setSelName("");
    const next = await rpc<Array<{ id: number; name: string; filters_json: string }>>("selection.list", {
      screen: screenKey,
    });
    setSavedSelections(next);
  }

  async function handleDeleteSelection(id: number) {
    await rpc("selection.delete", { id });
    setSavedSelections((prev) => prev.filter((s) => s.id !== id));
  }

  function toggleSort(key: string) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  function handleExportCsv() {
    if (!exportFilename) return;
    const exportCols = columns.filter((c) => c.key !== "_actions");
    const headers = exportCols.map((c) => c.header);
    const data = filtered.map((r) =>
      exportCols.map((c) => (c.exportValue ? c.exportValue(r) : (r[c.key] ?? "")))
    );
    downloadCsv(exportFilename, headers, data);
  }

  async function handleExportExcel() {
    if (!exportFilename) return;
    setExcelBusy(true);
    try {
      const exportCols = columns.filter((c) => c.key !== "_actions");
      const headers = exportCols.map((c) => c.header);
      const data = filtered.map((r) =>
        exportCols.map((c) => {
          const v = c.exportValue ? c.exportValue(r) : (r[c.key] ?? "");
          return v === undefined ? null : v;
        })
      );
      const sheetName = exportFilename.replace(/\.[^.]+$/, "").slice(0, 31) || "Raport";
      const res = await rpc<{ xml: string }>("report.exportExcel", {
        sheets: [{ name: sheetName, headers, rows: data }],
      });
      const xlsName = exportFilename.replace(/\.csv$/i, "") + ".xls";
      downloadFile(xlsName, res.xml, "application/vnd.ms-excel;charset=utf-8;");
    } finally {
      setExcelBusy(false);
    }
  }

  const hasFooter = columns.some((c) => c.footer !== undefined);

  return (
    <div style={{ display: "grid", gap: 8 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <input
            className="input"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={searchPlaceholder}
            style={{ width: 240 }}
          />
          <button
            type="button"
            className={`btn ${showFilters ? "btn-primary" : ""}`}
            onClick={() => setShowFilters((v) => !v)}
          >
            Filtrare{Object.values(colFilters).some((v) => v.trim()) ? " ●" : ""}
          </button>
          <span style={{ color: "var(--muted)", fontSize: 12 }}>
            {filtered.length} / {rows.length} rânduri
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          {toolbarExtra}
          {exportFilename && (
            <>
              <button type="button" className="btn" onClick={handleExportCsv}>
                Export CSV
              </button>
              <button type="button" className="btn" onClick={handleExportExcel} disabled={excelBusy}>
                {excelBusy ? "Export..." : "Export Excel"}
              </button>
            </>
          )}
        </div>
      </div>

      {showFilters && (
        <div className="card" style={{ display: "grid", gap: 8, padding: 10 }}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "flex-end" }}>
            {filterableCols.slice(0, 8).map((c) => (
              <label key={c.key} style={{ display: "grid", gap: 2 }}>
                <span style={{ fontSize: 11, color: "var(--muted)" }}>{c.header}</span>
                <input
                  className="input"
                  value={colFilters[c.key] ?? ""}
                  onChange={(e) => setColFilters((prev) => ({ ...prev, [c.key]: e.target.value }))}
                  placeholder={`Filtru ${c.header}...`}
                  style={{ width: 130 }}
                />
              </label>
            ))}
            <button type="button" className="btn" onClick={() => setColFilters({})}>
              Resetează
            </button>
          </div>
          {screenKey && (
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center", fontSize: 12 }}>
              <input
                className="input"
                value={selName}
                onChange={(e) => setSelName(e.target.value)}
                placeholder="Nume selecție salvată..."
                style={{ width: 180 }}
              />
              <button type="button" className="btn" onClick={handleSaveSelection} disabled={!selName.trim()}>
                Salvează selecție
              </button>
              {savedSelections.map((s) => (
                <span key={s.id} style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "2px 8px" }}
                    onClick={() => {
                      try {
                        setColFilters(JSON.parse(s.filters_json));
                      } catch {
                        setColFilters({});
                      }
                    }}
                  >
                    {s.name}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    style={{ padding: "2px 5px", color: "var(--danger)" }}
                    onClick={() => handleDeleteSelection(s.id)}
                    title="Șterge selecție"
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="table-wrap">
        <table className="erp-table">
          <thead>
            <tr>
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={c.align === "right" ? "num" : undefined}
                  style={{ cursor: "pointer", userSelect: "none", textAlign: c.align ?? "left" }}
                  onClick={() => toggleSort(c.key)}
                >
                  {c.header}
                  {sortKey === c.key ? (sortDir === "asc" ? " ▲" : " ▼") : ""}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={columns.length} style={{ textAlign: "center", color: "var(--muted)", padding: 20 }}>
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              filtered.map((r, i) => (
                <tr key={rowKey(r, i)}>
                  {columns.map((c) => (
                    <td
                      key={c.key}
                      className={c.align === "right" ? "num" : undefined}
                      style={{ textAlign: c.align ?? "left" }}
                    >
                      {c.render ? c.render(r) : String(r[c.key] ?? "")}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
          {hasFooter && (
            <tfoot>
              <tr>
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={c.align === "right" ? "num" : undefined}
                    style={{ textAlign: c.align ?? "left" }}
                  >
                    {c.footer ?? ""}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
