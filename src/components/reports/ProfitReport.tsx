import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, ChevronUp, Layers, Loader2, Package, Search, Tag, X } from "lucide-react";
import { api } from "../../api/axios";

interface Totals { quantity: number; revenue: number; cost: number; profit: number; margin: number; }
interface VariantProfit extends Totals { id: string; label: string; sku: string; }
interface ProductProfit extends Totals {
  id: string; name: string; sku: string; categoryId: string | null; category: string;
  variants: VariantProfit[];
}
interface CategoryProfit extends Totals { id: string | null; name: string; productCount: number; }
interface ProfitData { total: Totals; categories: CategoryProfit[]; products: ProductProfit[]; }

const cop = (v: number) => new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", minimumFractionDigits: 0 }).format(v);
const marginColor = (m: number) => m >= 30 ? "text-emerald-400" : m >= 15 ? "text-yellow-400" : "text-red-400";
const NONE = "none";
const ZERO: Totals = { quantity: 0, revenue: 0, cost: 0, profit: 0, margin: 0 };

interface CategoryOption { key: string; name: string; stats: CategoryProfit | null; }

/** Select con buscador: todas las categorías, con su ganancia si tuvieron ventas */
function CategoryCombobox({ options, value, onChange }: {
  options: CategoryOption[];
  value: string | null;
  onChange: (key: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);

  const current = options.find(o => o.key === value);
  const term = q.trim().toLowerCase();
  const filtered = options.filter(o => !term || o.name.toLowerCase().includes(term));
  const pick = (key: string | null) => { onChange(key); setOpen(false); setQ(""); };

  return (
    <div ref={box} className="relative">
      <button type="button" onClick={() => setOpen(o => !o)}
        className="w-full flex items-center justify-between gap-2 bg-app-bg border border-app-border rounded-xl px-3 py-2.5 text-left hover:border-app-accent/50 transition-colors">
        <span className={`text-sm font-bold truncate ${current ? "text-app-text" : "text-app-text-muted"}`}>
          {current ? current.name : "Todas las categorías"}
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {current && (
            <span role="button" tabIndex={0} title="Quitar filtro"
              onClick={e => { e.stopPropagation(); pick(null); }}
              onKeyDown={e => { if (e.key === "Enter") { e.stopPropagation(); pick(null); } }}
              className="text-app-text-muted hover:text-rose-400"><X size={14} /></span>
          )}
          <ChevronDown size={14} className={`text-app-text-muted transition-transform ${open ? "rotate-180" : ""}`} />
        </span>
      </button>
      {open && (
        <div className="absolute z-30 left-0 right-0 mt-1 bg-app-bg border border-app-border rounded-xl shadow-2xl overflow-hidden">
          <div className="flex items-center gap-2 px-3 py-2 border-b border-app-border">
            <Search size={14} className="text-app-text-muted shrink-0" />
            <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar categoría..."
              className="bg-transparent text-sm text-app-text flex-1 min-w-0 focus:outline-none placeholder:text-app-text-muted" />
          </div>
          <div className="max-h-72 overflow-y-auto custom-scrollbar">
            {!term && (
              <button type="button" onClick={() => pick(null)}
                className="w-full flex items-center justify-between px-3 py-2 hover:bg-app-accent/10 text-left">
                <span className="text-sm font-bold text-app-text">Todas las categorías</span>
                {value === null && <Check size={14} className="text-app-accent" />}
              </button>
            )}
            {filtered.map(o => (
              <button type="button" key={o.key} onClick={() => pick(o.key)}
                className="w-full flex items-center justify-between gap-2 px-3 py-2 hover:bg-app-accent/10 text-left">
                <span className="flex items-center gap-2 min-w-0">
                  {value === o.key ? <Check size={14} className="text-app-accent shrink-0" /> : <span className="w-3.5 shrink-0" />}
                  <span className={`text-sm truncate ${o.stats ? "text-app-text font-bold" : "text-app-text-muted"}`}>{o.name}</span>
                </span>
                {o.stats
                  ? <span className={`text-xs font-black shrink-0 ${o.stats.profit >= 0 ? "text-emerald-400" : "text-red-400"}`}>{cop(o.stats.profit)}</span>
                  : <span className="text-[10px] text-app-text-muted shrink-0">sin ventas</span>}
              </button>
            ))}
            {filtered.length === 0 && <p className="px-3 py-3 text-xs text-app-text-muted text-center">Ninguna categoría coincide</p>}
          </div>
        </div>
      )}
    </div>
  );
}

function Kpis({ t, title }: { t: Totals; title: string }) {
  const items = [
    { label: "Ganancia", value: cop(t.profit), cls: "text-emerald-400" },
    { label: "Ventas", value: cop(t.revenue), cls: "text-app-text" },
    { label: "Costo", value: cop(t.cost), cls: "text-app-text-muted" },
    { label: "Margen", value: `${t.margin.toFixed(1)}%`, cls: marginColor(t.margin) },
    { label: "Unidades", value: t.quantity.toLocaleString("es-CO"), cls: "text-app-text" },
  ];
  return (
    <div>
      <p className="text-[10px] font-black uppercase tracking-widest text-app-text-muted mb-2">{title}</p>
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        {items.map(k => (
          <div key={k.label} className="bg-app-card border border-app-border rounded-2xl p-4">
            <p className="text-[10px] font-black uppercase tracking-widest text-app-text-muted mb-1">{k.label}</p>
            <p className={`text-lg font-black ${k.cls}`}>{k.value}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function ProfitReport({ start, end }: { start: string; end: string }) {
  const [data, setData] = useState<ProfitData | null>(null);
  // Rango cuyos datos ya llegaron: si no coincide con el actual, se está cargando
  const [loadedKey, setLoadedKey] = useState("");
  const [error, setError] = useState("");
  const key = `${start}|${end}`;
  const loading = loadedKey !== key;
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [openProduct, setOpenProduct] = useState<string | null>(null);
  const [allCategories, setAllCategories] = useState<{ id: string; name: string }[]>([]);

  useEffect(() => {
    api.get("/categories").then(res => setAllCategories(res.data)).catch(() => {});
  }, []);

  useEffect(() => {
    let cancelled = false;
    api.get(`/reports/profit-breakdown?startDate=${start}&endDate=${end}`)
      .then(res => { if (!cancelled) { setData(res.data); setError(""); } })
      .catch(() => { if (!cancelled) setError("No se pudieron cargar las ganancias"); })
      .finally(() => { if (!cancelled) setLoadedKey(`${start}|${end}`); });
    return () => { cancelled = true; };
  }, [start, end]);

  // Todas las categorías de la empresa, con sus números si vendieron en el rango
  const categoryOptions = useMemo<CategoryOption[]>(() => {
    const sold = new Map((data?.categories ?? []).map(c => [c.id ?? NONE, c] as const));
    const opts: CategoryOption[] = allCategories.map(c => ({ key: c.id, name: c.name, stats: sold.get(c.id) ?? null }));
    // Categorías con ventas que no vinieron en la lista (p. ej. "Sin categoría")
    for (const [key, c] of sold) if (!opts.some(o => o.key === key)) opts.push({ key, name: c.name, stats: c });
    return opts.sort((a, b) => a.name.localeCompare(b.name, "es"));
  }, [allCategories, data]);

  const selectedOption = categoryOptions.find(o => o.key === category) ?? null;
  const selectedCategory = selectedOption?.stats ?? null;

  const products = useMemo(() => {
    if (!data) return [];
    const q = search.trim().toLowerCase();
    return data.products.filter(p =>
      (category === null || (p.categoryId ?? NONE) === category)
      && (!q || p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q)
        || p.variants.some(v => v.sku.toLowerCase().includes(q))),
    );
  }, [data, category, search]);

  const focusedProduct = products.find(p => p.id === openProduct) ?? null;

  if (loading) {
    return <div className="flex justify-center py-20"><Loader2 size={32} className="animate-spin text-app-accent" /></div>;
  }
  if (error || !data) {
    return <div className="bg-app-card border border-app-border rounded-2xl p-10 text-center text-sm text-app-text-muted">{error || "Sin datos"}</div>;
  }
  if (!data.products.length) {
    return <div className="bg-app-card border border-app-border rounded-2xl p-10 text-center text-sm text-app-text-muted">No hay ventas en este rango de fechas.</div>;
  }

  const maxProfit = Math.max(...data.categories.map(c => Math.abs(c.profit)), 1);
  const kpiTitle = focusedProduct ? focusedProduct.name : selectedOption ? `Categoría: ${selectedOption.name}` : "Todas las categorías";
  const kpiTotals = focusedProduct ?? (selectedOption ? (selectedCategory ?? ZERO) : data.total);

  return (
    <div className="space-y-6">
      <Kpis t={kpiTotals} title={kpiTitle} />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Categorías */}
        <div className="bg-app-card border border-app-border rounded-2xl p-5 h-fit">
          <h3 className="font-bold text-app-text mb-3 flex items-center gap-2"><Tag size={16} className="text-violet-400" /> Ganancia por categoría</h3>
          <CategoryCombobox options={categoryOptions} value={category} onChange={k => { setCategory(k); setOpenProduct(null); }} />
          <p className="text-[10px] font-black uppercase tracking-widest text-app-text-muted mt-4 mb-2">Con ventas en el período</p>
          <div className="space-y-1.5">
            <button onClick={() => { setCategory(null); setOpenProduct(null); }}
              className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all ${category === null ? "bg-app-accent/15 border-app-accent/50" : "border-transparent hover:bg-app-bg"}`}>
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-app-text">Todas</span>
                <span className="text-sm font-black text-emerald-400">{cop(data.total.profit)}</span>
              </div>
            </button>
            {data.categories.map(c => {
              const key = c.id ?? NONE;
              const active = category === key;
              return (
                <button key={key} onClick={() => { setCategory(active ? null : key); setOpenProduct(null); }}
                  className={`w-full text-left px-3 py-2.5 rounded-xl border transition-all ${active ? "bg-app-accent/15 border-app-accent/50" : "border-transparent hover:bg-app-bg"}`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-app-text truncate">{c.name}</span>
                    <span className={`text-sm font-black shrink-0 ${c.profit >= 0 ? "text-emerald-400" : "text-red-400"}`}>{cop(c.profit)}</span>
                  </div>
                  <div className="mt-1.5 h-1.5 rounded-full bg-app-bg overflow-hidden">
                    <div className={`h-full rounded-full ${c.profit >= 0 ? "bg-emerald-500" : "bg-red-500"}`} style={{ width: `${(Math.abs(c.profit) / maxProfit) * 100}%` }} />
                  </div>
                  <div className="flex justify-between mt-1 text-[10px] text-app-text-muted">
                    <span>{c.productCount} productos · {c.quantity.toLocaleString("es-CO")} uds</span>
                    <span className={marginColor(c.margin)}>{c.margin.toFixed(1)}%</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Productos */}
        <div className="lg:col-span-2 bg-app-card border border-app-border rounded-2xl overflow-hidden h-fit">
          <div className="px-5 py-4 border-b border-app-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="font-bold text-app-text flex items-center gap-2">
              <Package size={16} className="text-cyan-400" />
              Ganancia por producto
              {selectedOption && <span className="text-xs font-bold text-app-accent">· {selectedOption.name}</span>}
            </h3>
            <div className="flex items-center gap-2 bg-app-bg border border-app-border rounded-xl px-3 py-2 sm:w-64">
              <Search size={14} className="text-app-text-muted shrink-0" />
              <input value={search} onChange={e => { setSearch(e.target.value); setOpenProduct(null); }}
                placeholder="Buscar producto o referencia..."
                className="bg-transparent text-sm text-app-text flex-1 min-w-0 focus:outline-none placeholder:text-app-text-muted" />
              {search && <button onClick={() => setSearch("")} className="text-app-text-muted hover:text-app-text"><X size={14} /></button>}
            </div>
          </div>

          <div className="hidden sm:grid grid-cols-12 gap-2 px-5 py-2 text-[10px] font-black uppercase text-app-text-muted tracking-widest border-b border-app-border">
            <span className="col-span-4">Producto</span>
            <span className="col-span-1 text-center">Uds.</span>
            <span className="col-span-2 text-right">Ventas</span>
            <span className="col-span-2 text-right">Costo</span>
            <span className="col-span-2 text-right">Ganancia</span>
            <span className="col-span-1 text-right">Margen</span>
          </div>

          <div className="divide-y divide-app-border max-h-[640px] overflow-y-auto custom-scrollbar">
            {products.length === 0 && (
              <p className="py-10 text-center text-sm text-app-text-muted">
                {selectedOption && !selectedCategory && !search
                  ? `La categoría ${selectedOption.name} no tiene ventas en este período.`
                  : "Ningún producto vendido coincide con la búsqueda."}
              </p>
            )}
            {products.map(p => {
              const open = openProduct === p.id;
              return (
                <div key={p.id}>
                  <button onClick={() => setOpenProduct(open ? null : p.id)}
                    className={`w-full text-left px-5 py-3 transition-colors ${open ? "bg-app-accent/10" : "hover:bg-app-bg/40"}`}>
                    <div className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center">
                      <div className="col-span-2 sm:col-span-4 min-w-0 flex items-center gap-2">
                        {p.variants.length > 0
                          ? (open ? <ChevronUp size={14} className="text-app-accent shrink-0" /> : <ChevronDown size={14} className="text-app-text-muted shrink-0" />)
                          : <span className="w-3.5 shrink-0" />}
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-app-text truncate">{p.name}</p>
                          <p className="text-[10px] text-app-text-muted truncate">
                            <span className="text-app-accent font-mono">{p.sku}</span>
                            {category === null && <span> · {p.category}</span>}
                          </p>
                        </div>
                      </div>
                      <span className="hidden sm:block col-span-1 text-center text-sm font-bold text-app-text">{p.quantity.toLocaleString("es-CO")}</span>
                      <span className="hidden sm:block col-span-2 text-right text-sm text-app-text">{cop(p.revenue)}</span>
                      <span className="hidden sm:block col-span-2 text-right text-xs text-app-text-muted">{cop(p.cost)}</span>
                      <span className={`col-span-1 sm:col-span-2 text-left sm:text-right text-sm font-black ${p.profit >= 0 ? "text-emerald-400" : "text-red-400"}`}>{cop(p.profit)}</span>
                      <span className={`col-span-1 text-right text-xs font-bold ${marginColor(p.margin)}`}>{p.margin.toFixed(1)}%</span>
                    </div>
                    <p className="sm:hidden text-[10px] text-app-text-muted mt-1 pl-5">{p.quantity} uds · ventas {cop(p.revenue)} · costo {cop(p.cost)}</p>
                  </button>

                  {open && p.variants.length > 0 && (
                    <div className="bg-app-bg/40 px-5 py-2">
                      <p className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-app-text-muted py-1.5"><Layers size={12} /> Por variante</p>
                      {p.variants.map(v => (
                        <div key={v.id} className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center py-1.5 border-t border-app-border/50 first:border-0">
                          <div className="col-span-2 sm:col-span-4 pl-5 min-w-0">
                            <p className="text-xs font-bold text-app-text truncate">{v.label}</p>
                            <p className="text-[10px] text-app-text-muted font-mono truncate">{v.sku}</p>
                          </div>
                          <span className="hidden sm:block col-span-1 text-center text-xs text-app-text">{v.quantity.toLocaleString("es-CO")}</span>
                          <span className="hidden sm:block col-span-2 text-right text-xs text-app-text">{cop(v.revenue)}</span>
                          <span className="hidden sm:block col-span-2 text-right text-[11px] text-app-text-muted">{cop(v.cost)}</span>
                          <span className={`col-span-1 sm:col-span-2 pl-5 sm:pl-0 text-left sm:text-right text-xs font-black ${v.profit >= 0 ? "text-emerald-400" : "text-red-400"}`}>{cop(v.profit)}</span>
                          <span className={`col-span-1 text-right text-[11px] font-bold ${marginColor(v.margin)}`}>{v.margin.toFixed(1)}%</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <p className="text-[11px] text-app-text-muted">
        La ganancia se calcula con el precio de venta registrado en cada factura menos el costo actual del producto o de la variante.
        Si cambiaste el costo después de vender, el reporte usa el costo nuevo.
      </p>
    </div>
  );
}
