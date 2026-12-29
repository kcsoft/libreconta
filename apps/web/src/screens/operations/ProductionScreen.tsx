import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { DeleteIconButton, EditIconButton } from "../../components/ActionIcons";
import { DataTable, type ColumnDef } from "../../components/DataTable";
import { HtmlPrintPreviewModal } from "../../components/HtmlPrintPreview";
import { LookupSelect, type LookupOption } from "../../components/LookupSelect";
import { PermissionGate } from "../../components/PermissionGate";
import { useSession } from "../../state/session";

interface RecipeIngredient {
  cod: string;
  denumire: string;
  um: string;
  cantitate: string;
  gestiune: string;
}

interface RecipeSummary {
  cod_art: string;
  denumire: string;
  um: string;
  gestiune: string;
  ingredients: RecipeIngredient[];
}

interface ProductionOrderRow {
  doc_id: number;
  nr_doc: string;
  data: string;
  cod_art: string;
  gestiune: string;
  cantitate: string;
  pret: string;
  valoare: string;
}

export function ProductionScreen() {
  const { activeCompany, year, month, rpc } = useSession();
  const [tab, setTab] = useState<"recipes" | "orders">("recipes");
  const [recipes, setRecipes] = useState<RecipeSummary[]>([]);
  const [orders, setOrders] = useState<ProductionOrderRow[]>([]);
  const [items, setItems] = useState<Array<{ cod: string; denumire: string; um?: string }>>([]);

  // Recipe editor state
  const [finishedCod, setFinishedCod] = useState("");
  const [finishedName, setFinishedName] = useState("");
  const [um, setUm] = useState("BUC");
  const [gestiune, setGestiune] = useState("PF");
  const [ingredients, setIngredients] = useState<RecipeIngredient[]>([
    { cod: "", denumire: "", um: "KG", cantitate: "1.000", gestiune: "MP" },
  ]);

  // Production order state
  const [nrDoc, setNrDoc] = useState("BP-1");
  const [orderCod, setOrderCod] = useState("");
  const [targetWh, setTargetWh] = useState("PF");
  const [quantity, setQuantity] = useState("1");
  const [method, setMethod] = useState<"FIFO" | "CMP">("FIFO");

  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [printHtml, setPrintHtml] = useState<{ title: string; html: string } | null>(null);

  const mm = String(month).padStart(2, "0");
  const date = `${year}-${mm}-15`;

  const loadRecipes = useCallback(async () => {
    if (!activeCompany) return;
    const list = await rpc<RecipeSummary[]>("production.recipe.list");
    setRecipes(list);
    if (!orderCod && list.length > 0) {
      setOrderCod(list[0]!.cod_art);
      setTargetWh(list[0]!.gestiune || "PF");
    }
  }, [activeCompany, rpc, orderCod]);

  const loadOrders = useCallback(async () => {
    if (!activeCompany) return;
    setOrders(await rpc<ProductionOrderRow[]>("production.order.list"));
  }, [activeCompany, rpc]);

  useEffect(() => {
    loadRecipes();
    loadOrders();
  }, [loadRecipes, loadOrders]);

  useEffect(() => {
    if (!activeCompany) return;
    void rpc<Array<{ cod: string; denumire: string; um?: string }>>("item.list").then(setItems);
  }, [activeCompany, rpc]);

  const itemOptions = useMemo<LookupOption[]>(
    () => items.map((i) => ({ value: i.cod, label: `${i.cod} — ${i.denumire}`, sublabel: i.um || undefined })),
    [items]
  );

  function addIngredientRow() {
    setIngredients((prev) => [...prev, { cod: "", denumire: "", um: "KG", cantitate: "1.000", gestiune: "MP" }]);
  }

  function updateIngredient(index: number, patch: Partial<RecipeIngredient>) {
    setIngredients((prev) => prev.map((ing, i) => (i === index ? { ...ing, ...patch } : ing)));
  }

  function removeIngredient(index: number) {
    setIngredients((prev) => prev.filter((_, i) => i !== index));
  }

  function loadRecipeIntoForm(r: RecipeSummary) {
    setFinishedCod(r.cod_art);
    setFinishedName(r.denumire);
    setUm(r.um || "BUC");
    setGestiune(r.gestiune || "PF");
    setIngredients(
      r.ingredients.length > 0
        ? r.ingredients
        : [{ cod: "", denumire: "", um: "KG", cantitate: "1.000", gestiune: "MP" }]
    );
  }

  async function handleSaveRecipe(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    const validIngs = ingredients.filter((i) => i.cod.trim() && Number(i.cantitate) > 0);
    if (validIngs.length === 0) {
      setErr("Adaugă cel puțin un ingredient valid în rețetă.");
      return;
    }
    try {
      await rpc("production.recipe.save", {
        finished_cod: finishedCod.trim(),
        finished_name: finishedName.trim(),
        um: um.trim() || "BUC",
        gestiune: gestiune.trim(),
        ingredients: validIngs.map((i) => ({
          cod: i.cod.trim(),
          denumire: i.denumire.trim() || i.cod.trim(),
          um: i.um.trim() || "BUC",
          cantitate: i.cantitate,
          gestiune: i.gestiune.trim() || "MP",
        })),
      });
      setMsg(`Rețeta pentru '${finishedCod.trim()}' (${validIngs.length} ingrediente) a fost salvată.`);
      await loadRecipes();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleDeleteRecipe(cod: string) {
    if (!window.confirm(`Ștergeți rețeta de producție pentru '${cod}'?`)) return;
    setErr(null);
    setMsg(null);
    try {
      await rpc("production.recipe.delete", { finished_cod: cod });
      setMsg(`Rețeta '${cod}' a fost ștearsă.`);
      await loadRecipes();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleProduce(e: FormEvent) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    try {
      const res = await rpc<{
        doc_id: number;
        finished_cod: string;
        quantity_produced: string;
        total_production_cost: string;
        unit_production_cost: string;
      }>("production.produce", {
        nr_doc: nrDoc.trim(),
        data: date,
        finished_cod: orderCod,
        target_warehouse: targetWh.trim(),
        quantity,
        method,
      });
      setMsg(
        `Bon predare ${nrDoc} (#${res.doc_id}): ${res.quantity_produced} x ${res.finished_cod}, cost total ${res.total_production_cost} RON (${res.unit_production_cost} RON/UM).`
      );
      await loadOrders();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  async function handleUnvalidateOrder(row: ProductionOrderRow) {
    if (!window.confirm(`Devalidați bonul de predare ${row.nr_doc} (#${row.doc_id})?`)) return;
    setErr(null);
    setMsg(null);
    try {
      await rpc("production.unvalidate", { doc_id: row.doc_id, data: row.data });
      setMsg(`Bonul de predare ${row.nr_doc} a fost devalidat și stocurile au fost restaurate.`);
      await loadOrders();
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  const recipeCols: ColumnDef<RecipeSummary>[] = [
    { key: "cod_art", header: "Produs finit", render: (r) => <strong>{r.cod_art}</strong> },
    { key: "denumire", header: "Denumire" },
    { key: "um", header: "UM" },
    { key: "gestiune", header: "Gestiune PF" },
    {
      key: "ingredients",
      header: "Ingrediente (BOM)",
      render: (r) => r.ingredients.map((i) => `${i.cod} (${i.cantitate} ${i.um})`).join(", "),
      exportValue: (r) => r.ingredients.map((i) => `${i.cod}:${i.cantitate}`).join("; "),
    },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 6 }}>
          <EditIconButton onClick={() => loadRecipeIntoForm(r)} />
          <PermissionGate perm="drs">
            <DeleteIconButton onClick={() => handleDeleteRecipe(r.cod_art)} />
          </PermissionGate>
        </div>
      ),
    },
  ];

  const orderCols: ColumnDef<ProductionOrderRow>[] = [
    { key: "data", header: "Data" },
    { key: "nr_doc", header: "Nr. Bon", render: (r) => <strong>{r.nr_doc}</strong> },
    { key: "cod_art", header: "Produs finit" },
    { key: "gestiune", header: "Gestiune" },
    { key: "cantitate", header: "Cantitate", align: "right" },
    { key: "pret", header: "Cost unitar", align: "right" },
    { key: "valoare", header: "Valoare totală", align: "right" },
    {
      key: "_actions",
      header: "Acțiuni",
      render: (r) => (
        <div style={{ display: "flex", gap: 4 }}>
          <button
            type="button"
            className="btn"
            style={{ padding: "2px 8px" }}
            onClick={async () => {
              const res = await rpc<{ html: string }>("report.productionVoucherHtml", { doc_id: r.doc_id });
              setPrintHtml({ title: `Bon de predare ${r.nr_doc}`, html: res.html });
            }}
          >
            Bon predare
          </button>
          <PermissionGate perm="drdeval">
            <button
              type="button"
              className="btn"
              style={{ padding: "2px 8px", color: "var(--danger)" }}
              onClick={() => handleUnvalidateOrder(r)}
            >
              Devalidează
            </button>
          </PermissionGate>
        </div>
      ),
    },
  ];

  return (
    <div style={{ display: "grid", gap: 12 }}>
      <div style={{ display: "flex", gap: 8 }}>
        <button className={`btn ${tab === "recipes" ? "btn-primary" : ""}`} onClick={() => setTab("recipes")}>
          Rețete de producție (BOM)
        </button>
        <button className={`btn ${tab === "orders" ? "btn-primary" : ""}`} onClick={() => setTab("orders")}>
          Predări / Producție ({orders.length})
        </button>
      </div>

      {msg && <div className="card" style={{ borderColor: "var(--success)", background: "#ecfdf3", color: "var(--success)" }}>{msg}</div>}
      {err && <div className="card" style={{ borderColor: "var(--danger)", color: "var(--danger)" }}>{err}</div>}

      {tab === "recipes" ? (
        <div style={{ display: "grid", gap: 12 }}>
          <PermissionGate perm="dra">
            <form onSubmit={handleSaveRecipe} className="card" style={{ display: "grid", gap: 10 }}>
              <h3 style={{ margin: 0 }}>Definire rețetă de producție</h3>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Cod produs finit</span>
                  <input className="input" value={finishedCod} onChange={(e) => setFinishedCod(e.target.value)} required style={{ width: 130 }} />
                </label>
                <label style={{ display: "grid", gap: 3, flex: 1, minWidth: 180 }}>
                  <span>Denumire produs</span>
                  <input className="input" value={finishedName} onChange={(e) => setFinishedName(e.target.value)} required />
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>UM</span>
                  <input className="input" value={um} onChange={(e) => setUm(e.target.value)} style={{ width: 70 }} />
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Gestiune PF</span>
                  <input className="input" value={gestiune} onChange={(e) => setGestiune(e.target.value)} required style={{ width: 90 }} />
                </label>
              </div>

              <div style={{ display: "grid", gap: 6 }}>
                <strong>Ingrediente necesare per 1 UM:</strong>
                {ingredients.map((ing, idx) => (
                  <div key={idx} style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
                    <div style={{ minWidth: 200 }}>
                      <LookupSelect
                        options={itemOptions}
                        value={ing.cod}
                        onChange={(cod) => {
                          const found = items.find((i) => i.cod === cod);
                          updateIngredient(idx, {
                            cod,
                            denumire: found?.denumire ?? ing.denumire,
                            um: found?.um || ing.um,
                          });
                        }}
                        placeholder="Alege materie primă..."
                      />
                    </div>
                    <input
                      className="input"
                      placeholder="Denumire"
                      value={ing.denumire}
                      onChange={(e) => updateIngredient(idx, { denumire: e.target.value })}
                      style={{ flex: 1, minWidth: 150 }}
                    />
                    <input
                      className="input"
                      placeholder="UM"
                      value={ing.um}
                      onChange={(e) => updateIngredient(idx, { um: e.target.value })}
                      style={{ width: 65 }}
                    />
                    <input
                      className="input num"
                      placeholder="Cant."
                      value={ing.cantitate}
                      onChange={(e) => updateIngredient(idx, { cantitate: e.target.value })}
                      style={{ width: 90 }}
                    />
                    <input
                      className="input"
                      placeholder="Gestiune MP"
                      value={ing.gestiune}
                      onChange={(e) => updateIngredient(idx, { gestiune: e.target.value })}
                      style={{ width: 90 }}
                    />
                    {ingredients.length > 1 && (
                      <button type="button" className="btn" onClick={() => removeIngredient(idx)}>
                        ×
                      </button>
                    )}
                  </div>
                ))}
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="btn" onClick={addIngredientRow}>
                    + Adaugă ingredient
                  </button>
                  <button type="submit" className="btn btn-primary">
                    Salvează rețeta
                  </button>
                </div>
              </div>
            </form>
          </PermissionGate>

          <DataTable
            rows={recipes}
            columns={recipeCols}
            rowKey={(r) => r.cod_art}
            exportFilename="retete-productie.csv"
            emptyMessage="Nu există rețete definite."
          />
        </div>
      ) : (
        <div style={{ display: "grid", gap: 12 }}>
          <PermissionGate perm="drval">
            <form onSubmit={handleProduce} className="card" style={{ display: "grid", gap: 10 }}>
              <h3 style={{ margin: 0 }}>Bon de predare / Obținere produse finite (601=301, 345=711)</h3>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "flex-end" }}>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Nr. Bon</span>
                  <input className="input" value={nrDoc} onChange={(e) => setNrDoc(e.target.value)} required style={{ width: 100 }} />
                </label>
                <label style={{ display: "grid", gap: 3, minWidth: 200 }}>
                  <span>Rețetă produs finit</span>
                  <select className="input" value={orderCod} onChange={(e) => setOrderCod(e.target.value)} required>
                    <option value="">-- Alege rețeta --</option>
                    {recipes.map((r) => (
                      <option key={r.cod_art} value={r.cod_art}>
                        {r.cod_art} — {r.denumire}
                      </option>
                    ))}
                  </select>
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Gestiune destinație</span>
                  <input className="input" value={targetWh} onChange={(e) => setTargetWh(e.target.value)} required style={{ width: 100 }} />
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Cantitate produsă</span>
                  <input className="input num" value={quantity} onChange={(e) => setQuantity(e.target.value)} required style={{ width: 100 }} />
                </label>
                <label style={{ display: "grid", gap: 3 }}>
                  <span>Metodă</span>
                  <select className="input" value={method} onChange={(e) => setMethod(e.target.value as "FIFO" | "CMP")}>
                    <option value="FIFO">FIFO</option>
                    <option value="CMP">CMP</option>
                  </select>
                </label>
                <button type="submit" className="btn btn-primary" disabled={!orderCod}>
                  + Generează producție
                </button>
              </div>
            </form>
          </PermissionGate>

          <DataTable
            rows={orders}
            columns={orderCols}
            rowKey={(r) => r.doc_id}
            exportFilename={`productie-${year}-${mm}.csv`}
            emptyMessage="Nu există bonuri de predare înregistrate."
          />
        </div>
      )}

      {printHtml && (
        <HtmlPrintPreviewModal
          title={printHtml.title}
          html={printHtml.html}
          onClose={() => setPrintHtml(null)}
        />
      )}
    </div>
  );
}
