import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import axios from "axios";
import {
    Boxes, Plus, Loader2, X, Search, ShoppingBag, Pencil, Ban, Banknote, Briefcase,
    TrendingUp, TrendingDown, CalendarDays, BarChart3, ChevronDown, Check, Power,
} from "lucide-react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, Cell } from "recharts";
import { api } from "../api/axios";
import { toast } from "../lib/toast";
import { useAuth } from "../auth/AuthContext";
import { useTheme } from "../theme/ThemeContext";

const cop = (v: number) =>
    new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", minimumFractionDigits: 0 }).format(v);
const fmtAxis = (v: number) => {
    if (v >= 1_000_000) return `$${(v / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
    if (v >= 1_000) return `$${(v / 1_000).toFixed(0)}k`;
    return `$${v}`;
};
const fmtQty = (n: number) => n.toLocaleString("es-CO", { maximumFractionDigits: 2 });
const errMsg = (e: unknown, fallback: string) => {
    if (axios.isAxiosError(e)) {
        const m = e.response?.data?.message;
        return Array.isArray(m) ? m.join(", ") : m || fallback;
    }
    return fallback;
};

const MONTHS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
const MONTHS_LONG = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const UNITS = ["unidad", "rollo", "paquete", "caja", "bolsa", "metro", "kilo", "litro", "galón"];

interface Supply {
    id: string;
    name: string;
    unit: string | null;
    lastCost: number | null;
    isActive: boolean;
    monthSpent: number;
    yearSpent: number;
    yearQuantity: number;
    lastPurchaseAt: string | null;
}

interface SupplyPurchase {
    id: string;
    supplyId: string;
    supplyName: string;
    unit: string | null;
    quantity: number;
    unitCost: number;
    total: number;
    paymentSource: "CASH" | "CARTERA";
    paymentMethod: "CASH" | "TRANSFER" | null;
    notes: string | null;
    status: "ACTIVE" | "CANCELLED";
    createdAt: string;
    userName: string | null;
}

interface Summary {
    year: number;
    month: number;
    monthTotal: number;
    previousMonthTotal: number | null;
    yearTotal: number;
    monthlyAverage: number;
    bySource: { CASH: { month: number; year: number }; CARTERA: { month: number; year: number } };
    months: { month: number; total: number }[];
    supplies: { id: string; name: string; unit: string | null; monthTotal: number; monthQuantity: number; yearTotal: number; yearQuantity: number }[];
}

const nowLocal = new Date();

export default function SuppliesPage() {
    const { hasPermission, user } = useAuth();
    const canManage = hasPermission("cash.manage") || user?.role === "ADMIN";
    const { theme } = useTheme();
    const isLight = theme === "light" || theme === "neon-light";
    const axisColor = isLight ? "#64748b" : "#ffffff60";
    const gridColor = isLight ? "#00000012" : "#ffffff10";
    const tooltipStyle = {
        backgroundColor: isLight ? "#ffffff" : "#0f172a",
        border: `1px solid ${isLight ? "#e2e8f0" : "#ffffff20"}`,
        borderRadius: "12px",
        color: isLight ? "#1e293b" : "#f1f5f9",
    };

    const [year, setYear] = useState(nowLocal.getFullYear());
    const [month, setMonth] = useState(nowLocal.getMonth() + 1);
    const [supplies, setSupplies] = useState<Supply[]>([]);
    const [summary, setSummary] = useState<Summary | null>(null);
    const [purchases, setPurchases] = useState<SupplyPurchase[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [search, setSearch] = useState("");
    const [showInactive, setShowInactive] = useState(false);

    const [purchaseFor, setPurchaseFor] = useState<string | null | undefined>(undefined); // undefined = cerrado, null = sin preselección
    const [editing, setEditing] = useState<Supply | null | undefined>(undefined); // undefined = cerrado, null = nuevo
    const [cancelling, setCancelling] = useState<string | null>(null);

    const load = useCallback(async () => {
        setIsLoading(true);
        try {
            const [s, sum, p] = await Promise.all([
                api.get<Supply[]>("/supplies"),
                api.get<Summary>("/supplies/summary", { params: { year, month } }),
                api.get<SupplyPurchase[]>("/supplies/purchases", { params: { year, month } }),
            ]);
            setSupplies(s.data);
            setSummary(sum.data);
            setPurchases(p.data);
        } catch (e) {
            toast.error(errMsg(e, "No se pudieron cargar los suministros."));
        } finally {
            setIsLoading(false);
        }
    }, [year, month]);

    useEffect(() => { load(); }, [load]);

    const periodBySupply = useMemo(() => new Map(summary?.supplies.map(s => [s.id, s]) ?? []), [summary]);

    const visibleSupplies = useMemo(() => {
        const q = search.trim().toLowerCase();
        return supplies
            .filter(s => showInactive || s.isActive)
            .filter(s => !q || s.name.toLowerCase().includes(q));
    }, [supplies, search, showInactive]);

    const delta = summary && summary.previousMonthTotal
        ? ((summary.monthTotal - summary.previousMonthTotal) / summary.previousMonthTotal) * 100
        : null;

    const handleCancel = async (p: SupplyPurchase) => {
        if (!window.confirm(`¿Anular la compra de ${p.supplyName} por ${cop(p.total)}? El dinero vuelve a ${p.paymentSource === "CASH" ? "la caja abierta" : "la cartera"}.`)) return;
        setCancelling(p.id);
        try {
            await api.post(`/supplies/purchases/${p.id}/cancel`);
            toast.success("Compra anulada");
            load();
        } catch (e) {
            toast.error(errMsg(e, "No se pudo anular la compra."));
        } finally {
            setCancelling(null);
        }
    };

    const toggleActive = async (s: Supply) => {
        try {
            await api.patch(`/supplies/${s.id}`, { isActive: !s.isActive });
            toast.success(s.isActive ? "Suministro desactivado" : "Suministro activado");
            load();
        } catch (e) {
            toast.error(errMsg(e, "No se pudo actualizar."));
        }
    };

    const years = Array.from({ length: 4 }, (_, i) => nowLocal.getFullYear() - i);
    const isCurrentMonth = year === nowLocal.getFullYear() && month === nowLocal.getMonth() + 1;

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                    <h1 className="text-2xl font-black text-app-text flex items-center gap-2"><Boxes className="text-app-accent" size={24} /> Suministros</h1>
                    <p className="text-app-text-muted text-sm mt-0.5">Insumos de uso interno (vinipel, cinta, bolsas…) y cuánto se gasta en ellos</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <div className="flex items-center gap-1 bg-app-card border border-app-border rounded-xl px-2 py-1.5">
                        <CalendarDays size={15} className="text-app-text-muted" />
                        <select value={month} onChange={e => setMonth(Number(e.target.value))} className="bg-transparent text-sm font-bold text-app-text focus:outline-none">
                            {MONTHS_LONG.map((m, i) => <option key={m} value={i + 1} className="bg-app-bg">{m}</option>)}
                        </select>
                        <select value={year} onChange={e => setYear(Number(e.target.value))} className="bg-transparent text-sm font-bold text-app-text focus:outline-none">
                            {years.map(y => <option key={y} value={y} className="bg-app-bg">{y}</option>)}
                        </select>
                    </div>
                    {canManage && (
                        <>
                            <button onClick={() => setEditing(null)} className="flex items-center gap-2 px-4 py-2.5 bg-app-card border border-app-border hover:border-app-accent/50 text-app-text font-bold rounded-xl text-sm transition-all">
                                <Plus size={16} /> Nuevo suministro
                            </button>
                            <button onClick={() => setPurchaseFor(null)} className="flex items-center gap-2 px-4 py-2.5 bg-app-accent hover:opacity-90 text-white font-bold rounded-xl text-sm transition-all shadow-lg shadow-app-accent/20">
                                <ShoppingBag size={16} /> Registrar compra
                            </button>
                        </>
                    )}
                </div>
            </div>

            {isLoading && !summary ? (
                <div className="py-24 flex justify-center"><Loader2 className="animate-spin text-app-accent" size={32} /></div>
            ) : (
                <>
                    {/* KPIs */}
                    <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                        <div className="bg-app-card border border-app-border rounded-2xl p-5">
                            <p className="text-[10px] font-black uppercase tracking-widest text-app-text-muted mb-1">Gastado en {MONTHS_LONG[month - 1].toLowerCase()}</p>
                            <p className="text-2xl font-black text-app-text">{cop(summary?.monthTotal ?? 0)}</p>
                            {delta !== null ? (
                                <p className={`text-[11px] font-bold mt-1 flex items-center gap-1 ${delta > 0 ? "text-rose-400" : "text-emerald-400"}`}>
                                    {delta > 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                                    {delta > 0 ? "+" : ""}{delta.toFixed(0)}% vs. mes anterior
                                </p>
                            ) : <p className="text-[11px] text-app-text-muted mt-1">Sin mes anterior para comparar</p>}
                        </div>
                        <div className="bg-app-card border border-app-border rounded-2xl p-5">
                            <p className="text-[10px] font-black uppercase tracking-widest text-app-text-muted mb-1">Gastado en {year}</p>
                            <p className="text-2xl font-black text-app-text">{cop(summary?.yearTotal ?? 0)}</p>
                            <p className="text-[11px] text-app-text-muted mt-1">Promedio {cop(summary?.monthlyAverage ?? 0)} / mes</p>
                        </div>
                        <div className="bg-app-card border border-app-border rounded-2xl p-5">
                            <p className="text-[10px] font-black uppercase tracking-widest text-app-text-muted mb-1 flex items-center gap-1"><Banknote size={12} /> Pagado desde caja</p>
                            <p className="text-2xl font-black text-app-text">{cop(summary?.bySource.CASH.month ?? 0)}</p>
                            <p className="text-[11px] text-app-text-muted mt-1">{cop(summary?.bySource.CASH.year ?? 0)} en el año</p>
                        </div>
                        <div className="bg-app-card border border-app-border rounded-2xl p-5">
                            <p className="text-[10px] font-black uppercase tracking-widest text-app-text-muted mb-1 flex items-center gap-1"><Briefcase size={12} /> Pagado desde cartera</p>
                            <p className="text-2xl font-black text-app-text">{cop(summary?.bySource.CARTERA.month ?? 0)}</p>
                            <p className="text-[11px] text-app-text-muted mt-1">{cop(summary?.bySource.CARTERA.year ?? 0)} en el año</p>
                        </div>
                    </div>

                    {/* Gráfica anual + top del año */}
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                        <div className="lg:col-span-2 bg-app-card border border-app-border rounded-2xl p-6">
                            <h3 className="font-bold text-app-text mb-4 flex items-center gap-2"><BarChart3 size={16} className="text-app-accent" /> Gasto mes a mes · {year}</h3>
                            <div className="h-60">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={(summary?.months ?? []).map(m => ({ ...m, label: MONTHS[m.month - 1] }))} margin={{ left: -10 }}>
                                        <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                                        <XAxis dataKey="label" stroke={axisColor} fontSize={10} />
                                        <YAxis stroke={axisColor} fontSize={10} tickFormatter={v => fmtAxis(Number(v))} />
                                        <Tooltip contentStyle={tooltipStyle} cursor={{ fill: gridColor }} formatter={(v) => [cop(Number(v)), "Gasto"]} />
                                        <Bar dataKey="total" radius={[4, 4, 0, 0]} barSize={22} onClick={(d) => { const m = (d as unknown as { month?: number }).month; if (m) setMonth(m); }} className="cursor-pointer">
                                            {(summary?.months ?? []).map(m => (
                                                <Cell key={m.month} fill={m.month === month ? "#6366f1" : (isLight ? "#c7d2fe" : "#6366f155")} />
                                            ))}
                                        </Bar>
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                            <p className="text-[11px] text-app-text-muted mt-2">Haz clic en una barra para ver ese mes.</p>
                        </div>

                        <div className="bg-app-card border border-app-border rounded-2xl p-6">
                            <h3 className="font-bold text-app-text mb-4">En qué se va · {MONTHS_LONG[month - 1].toLowerCase()}</h3>
                            {(() => {
                                const rows = (summary?.supplies ?? []).filter(s => s.monthTotal > 0).sort((a, b) => b.monthTotal - a.monthTotal);
                                const max = Math.max(1, ...rows.map(r => r.monthTotal));
                                if (rows.length === 0) return <p className="text-sm text-app-text-muted py-8 text-center">Sin compras de suministros este mes.</p>;
                                return (
                                    <div className="space-y-3">
                                        {rows.slice(0, 8).map(r => (
                                            <div key={r.id}>
                                                <div className="flex justify-between text-xs mb-1">
                                                    <span className="font-bold text-app-text truncate pr-2">{r.name}</span>
                                                    <span className="font-black text-app-text shrink-0">{cop(r.monthTotal)}</span>
                                                </div>
                                                <div className="h-2 bg-app-bg rounded-full overflow-hidden">
                                                    <div className="h-full bg-app-accent rounded-full" style={{ width: `${(r.monthTotal / max) * 100}%` }} />
                                                </div>
                                                <p className="text-[10px] text-app-text-muted mt-0.5">{fmtQty(r.monthQuantity)} {r.unit ?? "und"} · {((r.monthTotal / (summary?.monthTotal || 1)) * 100).toFixed(0)}% del mes</p>
                                            </div>
                                        ))}
                                    </div>
                                );
                            })()}
                        </div>
                    </div>

                    {/* Catálogo de suministros */}
                    <div className="bg-app-card border border-app-border rounded-2xl overflow-hidden">
                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-6 py-4 border-b border-app-border">
                            <h3 className="font-bold text-app-text">Mis suministros <span className="text-app-text-muted font-normal text-sm">({visibleSupplies.length})</span></h3>
                            <div className="flex items-center gap-3">
                                <label className="flex items-center gap-1.5 text-xs text-app-text-muted cursor-pointer select-none">
                                    <input type="checkbox" checked={showInactive} onChange={e => setShowInactive(e.target.checked)} className="accent-indigo-500" />
                                    Ver desactivados
                                </label>
                                <div className="relative">
                                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-app-text-muted" />
                                    <input value={search} onChange={e => setSearch(e.target.value)} placeholder="Buscar suministro…" className="bg-app-bg border border-app-border rounded-xl pl-8 pr-3 py-2 text-sm text-app-text focus:outline-none focus:ring-2 focus:ring-app-accent/30 w-56" />
                                </div>
                            </div>
                        </div>
                        {visibleSupplies.length === 0 ? (
                            <div className="py-14 text-center text-app-text-muted">
                                <Boxes size={40} className="mx-auto mb-3 opacity-20" />
                                <p className="text-sm font-bold">{supplies.length === 0 ? "Aún no tienes suministros" : "Ningún suministro coincide"}</p>
                                {supplies.length === 0 && canManage && <p className="text-xs mt-1 opacity-70">Crea el primero con "Nuevo suministro": vinipel, cinta, bolsas…</p>}
                            </div>
                        ) : (
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm">
                                    <thead>
                                        <tr className="text-[10px] uppercase tracking-widest text-app-text-muted border-b border-app-border">
                                            <th className="text-left font-black px-6 py-3">Suministro</th>
                                            <th className="text-right font-black px-3 py-3">Último costo</th>
                                            <th className="text-right font-black px-3 py-3">{MONTHS[month - 1]} {year}</th>
                                            <th className="text-right font-black px-3 py-3">Año {year}</th>
                                            <th className="text-right font-black px-6 py-3"></th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-app-border">
                                        {visibleSupplies.map(s => {
                                            const p = periodBySupply.get(s.id);
                                            return (
                                                <tr key={s.id} className={`hover:bg-app-bg/30 ${s.isActive ? "" : "opacity-50"}`}>
                                                    <td className="px-6 py-3">
                                                        <p className="font-bold text-app-text">{s.name}{!s.isActive && <span className="ml-2 text-[10px] font-black uppercase text-app-text-muted">desactivado</span>}</p>
                                                        <p className="text-[11px] text-app-text-muted">
                                                            {s.unit ? `Por ${s.unit}` : "Sin unidad"}
                                                            {s.lastPurchaseAt && ` · última compra ${new Date(s.lastPurchaseAt).toLocaleDateString("es-CO", { day: "numeric", month: "short" })}`}
                                                        </p>
                                                    </td>
                                                    <td className="px-3 py-3 text-right text-app-text-muted">{s.lastCost !== null ? cop(s.lastCost) : "—"}</td>
                                                    <td className="px-3 py-3 text-right">
                                                        <p className="font-bold text-app-text">{cop(p?.monthTotal ?? 0)}</p>
                                                        {!!p?.monthQuantity && <p className="text-[10px] text-app-text-muted">{fmtQty(p.monthQuantity)} {s.unit ?? "und"}</p>}
                                                    </td>
                                                    <td className="px-3 py-3 text-right">
                                                        <p className="font-black text-app-text">{cop(p?.yearTotal ?? 0)}</p>
                                                        {!!p?.yearQuantity && <p className="text-[10px] text-app-text-muted">{fmtQty(p.yearQuantity)} {s.unit ?? "und"}</p>}
                                                    </td>
                                                    <td className="px-6 py-3">
                                                        {canManage && (
                                                            <div className="flex items-center justify-end gap-1">
                                                                {s.isActive && (
                                                                    <button onClick={() => setPurchaseFor(s.id)} className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-app-accent/15 text-app-accent hover:bg-app-accent/25 text-xs font-bold">
                                                                        <ShoppingBag size={13} /> Comprar
                                                                    </button>
                                                                )}
                                                                <button onClick={() => setEditing(s)} title="Editar" className="p-1.5 rounded-lg text-app-text-muted hover:text-app-text hover:bg-app-bg"><Pencil size={14} /></button>
                                                                <button onClick={() => toggleActive(s)} title={s.isActive ? "Desactivar" : "Activar"} className="p-1.5 rounded-lg text-app-text-muted hover:text-app-text hover:bg-app-bg"><Power size={14} /></button>
                                                            </div>
                                                        )}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        )}
                    </div>

                    {/* Compras del mes */}
                    <div className="bg-app-card border border-app-border rounded-2xl overflow-hidden">
                        <div className="px-6 py-4 border-b border-app-border">
                            <h3 className="font-bold text-app-text">Compras de {MONTHS_LONG[month - 1].toLowerCase()} {year}</h3>
                            <p className="text-[11px] text-app-text-muted">Cada compra quedó registrada como gasto en la caja o en la cartera</p>
                        </div>
                        {purchases.length === 0 ? (
                            <p className="py-10 text-center text-sm text-app-text-muted">
                                {isCurrentMonth ? "Todavía no hay compras este mes." : "No hubo compras en este mes."}
                            </p>
                        ) : (
                            <div className="divide-y divide-app-border">
                                {purchases.map(p => {
                                    const cancelled = p.status === "CANCELLED";
                                    return (
                                        <div key={p.id} className={`flex items-center justify-between gap-4 px-6 py-3 ${cancelled ? "opacity-50" : ""}`}>
                                            <div className="flex items-center gap-3 min-w-0">
                                                <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${p.paymentSource === "CASH" ? "bg-amber-500/10 text-amber-400" : "bg-violet-500/10 text-violet-400"}`}>
                                                    {p.paymentSource === "CASH" ? <Banknote size={17} /> : <Briefcase size={17} />}
                                                </div>
                                                <div className="min-w-0">
                                                    <p className={`font-bold text-app-text text-sm truncate ${cancelled ? "line-through" : ""}`}>
                                                        {p.supplyName} <span className="font-normal text-app-text-muted">· {fmtQty(p.quantity)} {p.unit ?? "und"} × {cop(p.unitCost)}</span>
                                                    </p>
                                                    <p className="text-[11px] text-app-text-muted truncate">
                                                        {new Date(p.createdAt).toLocaleString("es-CO", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                                                        {" · "}{p.paymentSource === "CASH" ? "Caja" : `Cartera${p.paymentMethod === "TRANSFER" ? " (transferencias)" : ""}`}
                                                        {p.userName && ` · ${p.userName}`}
                                                        {p.notes && ` · ${p.notes}`}
                                                        {cancelled && " · ANULADA"}
                                                    </p>
                                                </div>
                                            </div>
                                            <div className="flex items-center gap-3 shrink-0">
                                                <span className="font-black text-rose-400">-{cop(p.total)}</span>
                                                {canManage && !cancelled && (
                                                    <button onClick={() => handleCancel(p)} disabled={cancelling === p.id} title="Anular" className="p-1.5 rounded-lg text-app-text-muted hover:text-rose-400 hover:bg-rose-500/10">
                                                        {cancelling === p.id ? <Loader2 size={14} className="animate-spin" /> : <Ban size={14} />}
                                                    </button>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </>
            )}

            {editing !== undefined && (
                <SupplyFormModal supply={editing} onClose={() => setEditing(undefined)} onSaved={() => { setEditing(undefined); load(); }} />
            )}
            {purchaseFor !== undefined && (
                <PurchaseModal
                    supplies={supplies.filter(s => s.isActive)}
                    initialSupplyId={purchaseFor}
                    onClose={() => setPurchaseFor(undefined)}
                    onSaved={() => { setPurchaseFor(undefined); load(); }}
                    onSupplyCreated={load}
                />
            )}
        </div>
    );
}

/* ─────────────── Modal crear / editar suministro ─────────────── */

function SupplyFormModal({ supply, onClose, onSaved, initialName = "" }: {
    supply: Supply | null;
    onClose: () => void;
    onSaved: (created?: { id: string }) => void;
    initialName?: string;
}) {
    const [name, setName] = useState(supply?.name ?? initialName);
    const [unit, setUnit] = useState(supply?.unit ?? "unidad");
    const [saving, setSaving] = useState(false);

    const save = async () => {
        if (!name.trim()) return toast.error("Escribe el nombre del suministro.");
        setSaving(true);
        try {
            if (supply) {
                await api.patch(`/supplies/${supply.id}`, { name: name.trim(), unit: unit.trim() });
                toast.success("Suministro actualizado");
                onSaved();
            } else {
                const res = await api.post<{ id: string }>("/supplies", { name: name.trim(), unit: unit.trim() || undefined });
                toast.success("Suministro creado");
                onSaved(res.data);
            }
        } catch (e) {
            toast.error(errMsg(e, "No se pudo guardar el suministro."));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[110] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={onClose} />
            <div className="relative w-full max-w-md bg-app-bg border border-app-border rounded-3xl shadow-2xl p-6">
                <div className="flex items-center justify-between mb-6">
                    <h2 className="text-lg font-black text-app-text">{supply ? "Editar suministro" : "Nuevo suministro"}</h2>
                    <button onClick={onClose} className="text-app-text-muted hover:text-app-text"><X size={20} /></button>
                </div>
                <div className="space-y-4">
                    <div>
                        <label className="block text-xs font-bold text-app-text-muted uppercase tracking-widest mb-1.5">Nombre</label>
                        <input autoFocus value={name} onChange={e => setName(e.target.value)} onKeyDown={e => e.key === "Enter" && save()} placeholder="Ej: Vinipel, Cinta transparente, Bolsas medianas" className="w-full bg-app-card border border-app-border rounded-xl px-4 py-3 text-app-text text-sm focus:outline-none focus:ring-2 focus:ring-app-accent/30" />
                    </div>
                    <div>
                        <label className="block text-xs font-bold text-app-text-muted uppercase tracking-widest mb-1.5">Se compra por</label>
                        <div className="flex flex-wrap gap-1.5">
                            {UNITS.map(u => (
                                <button key={u} type="button" onClick={() => setUnit(u)} className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all ${unit === u ? "bg-app-accent text-white border-app-accent" : "bg-app-card border-app-border text-app-text-muted hover:text-app-text"}`}>{u}</button>
                            ))}
                        </div>
                        <input value={unit} onChange={e => setUnit(e.target.value)} placeholder="u otra unidad…" className="mt-2 w-full bg-app-card border border-app-border rounded-xl px-4 py-2 text-app-text text-sm focus:outline-none focus:ring-2 focus:ring-app-accent/30" />
                    </div>
                </div>
                <div className="flex gap-3 mt-6">
                    <button onClick={onClose} className="flex-1 py-3 rounded-xl border border-app-border text-app-text-muted font-bold text-sm hover:text-app-text">Cancelar</button>
                    <button onClick={save} disabled={saving} className="flex-1 py-3 rounded-xl bg-app-accent hover:opacity-90 text-white font-black text-sm flex items-center justify-center gap-2 disabled:opacity-60">
                        {saving ? <Loader2 size={16} className="animate-spin" /> : <Check size={16} />} Guardar
                    </button>
                </div>
            </div>
        </div>
    );
}

/* ─────────────── Modal registrar compra ─────────────── */

function PurchaseModal({ supplies, initialSupplyId, onClose, onSaved, onSupplyCreated }: {
    supplies: Supply[];
    initialSupplyId: string | null;
    onClose: () => void;
    onSaved: () => void;
    onSupplyCreated: () => void;
}) {
    const [localSupplies, setLocalSupplies] = useState(supplies);
    const [supplyId, setSupplyId] = useState<string | null>(initialSupplyId);
    const [quantity, setQuantity] = useState("1");
    const [total, setTotal] = useState("");
    const [source, setSource] = useState<"CASH" | "CARTERA">("CASH");
    const [method, setMethod] = useState<"CASH" | "TRANSFER">("CASH");
    const [notes, setNotes] = useState("");
    const [saving, setSaving] = useState(false);
    const [cashOpen, setCashOpen] = useState<boolean | null>(null);
    const [cartera, setCartera] = useState<{ balance: number; transfer: number } | null>(null);
    const [creatingName, setCreatingName] = useState<string | null>(null);

    const supply = localSupplies.find(s => s.id === supplyId) ?? null;

    useEffect(() => {
        let cancelled = false;
        api.get("/cash-registers/current")
            .then(r => { if (!cancelled) setCashOpen(!!r.data && r.data.status === "OPEN"); })
            .catch(() => { if (!cancelled) setCashOpen(false); });
        api.get<{ balance: number; movements: { type: string; amount: string; reason: string }[] }>("/cartera")
            .then(r => {
                if (cancelled) return;
                const transfer = r.data.movements
                    .filter(m => m.reason.includes("Transferencia"))
                    .reduce((s, m) => m.type === "INCOME" ? s + Number(m.amount) : s - Number(m.amount), 0);
                setCartera({ balance: r.data.balance, transfer });
            })
            .catch(() => { if (!cancelled) setCartera(null); });
        return () => { cancelled = true; };
    }, []);

    // Al elegir un suministro, proponer su último costo como valor total.
    const pickSupply = (s: Supply) => {
        setSupplyId(s.id);
        const q = Number(quantity) || 1;
        if (!total && s.lastCost) setTotal(String(Math.round(s.lastCost * q)));
    };

    const qty = Number(quantity);
    const amount = Number(total);
    const unitCost = qty > 0 && amount > 0 ? amount / qty : 0;
    const carteraAvailable = cartera ? (method === "TRANSFER" ? cartera.transfer : cartera.balance) : null;
    const sourceProblem =
        source === "CASH" && cashOpen === false ? "No hay caja abierta. Ábrela o paga desde cartera." :
        source === "CARTERA" && carteraAvailable !== null && amount > carteraAvailable ? `La cartera solo tiene ${cop(Math.max(0, carteraAvailable))} disponibles${method === "TRANSFER" ? " en transferencias" : ""}.` :
        null;
    const canSave = !!supply && qty > 0 && amount >= 1 && !sourceProblem && !saving;

    const save = async () => {
        if (!canSave || !supply) return;
        setSaving(true);
        try {
            await api.post("/supplies/purchases", {
                supplyId: supply.id,
                quantity: qty,
                total: amount,
                paymentSource: source,
                paymentMethod: source === "CARTERA" ? method : undefined,
                notes: notes.trim() || undefined,
            });
            toast.success(`Gasto registrado: ${supply.name} por ${cop(amount)}`);
            onSaved();
        } catch (e) {
            toast.error(errMsg(e, "No se pudo registrar la compra."));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4">
            <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={onClose} />
            <div className="relative w-full max-w-lg bg-app-bg border border-app-border rounded-3xl shadow-2xl p-6 max-h-[92vh] overflow-y-auto">
                <div className="flex items-center justify-between mb-5">
                    <div>
                        <h2 className="text-lg font-black text-app-text">Registrar compra de suministro</h2>
                        <p className="text-xs text-app-text-muted mt-0.5">Queda como gasto en la caja o en la cartera</p>
                    </div>
                    <button onClick={onClose} className="text-app-text-muted hover:text-app-text"><X size={20} /></button>
                </div>

                <div className="space-y-4">
                    <div>
                        <label className="block text-xs font-bold text-app-text-muted uppercase tracking-widest mb-1.5">Suministro</label>
                        <SupplyCombobox supplies={localSupplies} value={supply} onPick={pickSupply} onCreate={setCreatingName} />
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="block text-xs font-bold text-app-text-muted uppercase tracking-widest mb-1.5">Cantidad {supply?.unit ? `(${supply.unit})` : ""}</label>
                            <input type="number" min="0" step="any" value={quantity} onChange={e => setQuantity(e.target.value)} className="w-full bg-app-card border border-app-border rounded-xl px-4 py-3 text-app-text text-lg font-black focus:outline-none focus:ring-2 focus:ring-app-accent/30" />
                        </div>
                        <div>
                            <label className="block text-xs font-bold text-app-text-muted uppercase tracking-widest mb-1.5">Valor total</label>
                            <div className="relative">
                                <span className="absolute left-4 top-1/2 -translate-y-1/2 text-app-accent font-bold">$</span>
                                <input type="number" min="0" value={total} onChange={e => setTotal(e.target.value)} placeholder="0" className="w-full bg-app-card border border-app-border rounded-xl pl-8 pr-4 py-3 text-app-text text-lg font-black focus:outline-none focus:ring-2 focus:ring-app-accent/30" />
                            </div>
                        </div>
                    </div>
                    {unitCost > 0 && (
                        <p className="text-xs text-app-text-muted -mt-2">
                            {cop(unitCost)} por {supply?.unit ?? "unidad"}
                            {supply?.lastCost ? <> · antes {cop(supply.lastCost)}</> : null}
                        </p>
                    )}

                    <div>
                        <label className="block text-xs font-bold text-app-text-muted uppercase tracking-widest mb-1.5">Se paga desde</label>
                        <div className="grid grid-cols-2 gap-2">
                            <button type="button" onClick={() => setSource("CASH")} className={`p-3 rounded-xl border text-left transition-all ${source === "CASH" ? "border-amber-500/60 bg-amber-500/10" : "border-app-border bg-app-card hover:border-app-text-muted/40"}`}>
                                <p className="font-black text-sm text-app-text flex items-center gap-1.5"><Banknote size={15} className="text-amber-400" /> Caja</p>
                                <p className="text-[11px] text-app-text-muted mt-0.5">{cashOpen === null ? "Revisando…" : cashOpen ? "Caja abierta · se descuenta del cierre" : "No hay caja abierta"}</p>
                            </button>
                            <button type="button" onClick={() => setSource("CARTERA")} className={`p-3 rounded-xl border text-left transition-all ${source === "CARTERA" ? "border-violet-500/60 bg-violet-500/10" : "border-app-border bg-app-card hover:border-app-text-muted/40"}`}>
                                <p className="font-black text-sm text-app-text flex items-center gap-1.5"><Briefcase size={15} className="text-violet-400" /> Cartera</p>
                                <p className="text-[11px] text-app-text-muted mt-0.5">{cartera ? `Saldo ${cop(cartera.balance)}` : "Revisando…"}</p>
                            </button>
                        </div>
                        {source === "CARTERA" && (
                            <div className="flex gap-1 mt-2 bg-app-card p-1 rounded-xl border border-app-border w-fit">
                                {(["CASH", "TRANSFER"] as const).map(m => (
                                    <button key={m} type="button" onClick={() => setMethod(m)} className={`px-3 py-1 rounded-lg text-xs font-bold ${method === m ? "bg-violet-500 text-white" : "text-app-text-muted hover:text-app-text"}`}>
                                        {m === "CASH" ? "Efectivo" : `Transferencias${cartera ? ` (${cop(Math.max(0, cartera.transfer))})` : ""}`}
                                    </button>
                                ))}
                            </div>
                        )}
                        {sourceProblem && amount > 0 && <p className="text-xs text-rose-400 font-bold mt-2">{sourceProblem}</p>}
                        {source === "CASH" && cashOpen === false && !(amount > 0) && <p className="text-xs text-rose-400 font-bold mt-2">{sourceProblem}</p>}
                    </div>

                    <div>
                        <label className="block text-xs font-bold text-app-text-muted uppercase tracking-widest mb-1.5">Nota (opcional)</label>
                        <input value={notes} onChange={e => setNotes(e.target.value)} placeholder="Ej: Comprado en el almacén de la esquina" className="w-full bg-app-card border border-app-border rounded-xl px-4 py-2.5 text-app-text text-sm focus:outline-none focus:ring-2 focus:ring-app-accent/30" />
                    </div>
                </div>

                <div className="flex gap-3 mt-6">
                    <button onClick={onClose} className="flex-1 py-3 rounded-xl border border-app-border text-app-text-muted font-bold text-sm hover:text-app-text">Cancelar</button>
                    <button onClick={save} disabled={!canSave} className="flex-1 py-3 rounded-xl bg-app-accent hover:opacity-90 text-white font-black text-sm flex items-center justify-center gap-2 disabled:opacity-40 disabled:cursor-not-allowed">
                        {saving ? <Loader2 size={16} className="animate-spin" /> : <ShoppingBag size={16} />}
                        {amount > 0 ? `Registrar gasto de ${cop(amount)}` : "Registrar gasto"}
                    </button>
                </div>
            </div>

            {creatingName !== null && (
                <SupplyFormModal
                    supply={null}
                    initialName={creatingName}
                    onClose={() => setCreatingName(null)}
                    onSaved={async (created) => {
                        setCreatingName(null);
                        onSupplyCreated();
                        if (created) {
                            const r = await api.get<Supply[]>("/supplies");
                            const active = r.data.filter(s => s.isActive);
                            setLocalSupplies(active);
                            setSupplyId(created.id);
                        }
                    }}
                />
            )}
        </div>
    );
}

/* ─────────────── Select con buscador ─────────────── */

function SupplyCombobox({ supplies, value, onPick, onCreate }: {
    supplies: Supply[];
    value: Supply | null;
    onPick: (s: Supply) => void;
    onCreate: (name: string) => void;
}) {
    const [open, setOpen] = useState(!value);
    const [q, setQ] = useState("");
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const onDoc = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
        document.addEventListener("mousedown", onDoc);
        return () => document.removeEventListener("mousedown", onDoc);
    }, [open]);

    const filtered = supplies.filter(s => s.name.toLowerCase().includes(q.trim().toLowerCase()));
    const exact = supplies.some(s => s.name.toLowerCase() === q.trim().toLowerCase());

    return (
        <div ref={ref} className="relative">
            <button type="button" onClick={() => setOpen(o => !o)} className="w-full flex items-center justify-between bg-app-card border border-app-border rounded-xl px-4 py-3 text-sm text-left focus:outline-none focus:ring-2 focus:ring-app-accent/30">
                <span className={value ? "font-bold text-app-text" : "text-app-text-muted"}>{value ? value.name : "Elige un suministro…"}</span>
                <ChevronDown size={16} className="text-app-text-muted" />
            </button>
            {open && (
                <div className="absolute z-20 mt-1 w-full bg-app-bg border border-app-border rounded-xl shadow-2xl overflow-hidden">
                    <div className="p-2 border-b border-app-border relative">
                        <Search size={14} className="absolute left-5 top-1/2 -translate-y-1/2 text-app-text-muted" />
                        <input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Buscar o crear…" className="w-full bg-app-card border border-app-border rounded-lg pl-8 pr-3 py-2 text-sm text-app-text focus:outline-none" />
                    </div>
                    <div className="max-h-56 overflow-y-auto">
                        {filtered.map(s => (
                            <button key={s.id} type="button" onClick={() => { onPick(s); setOpen(false); setQ(""); }} className="w-full flex items-center justify-between px-4 py-2.5 text-sm hover:bg-app-card text-left">
                                <span className="text-app-text font-bold flex items-center gap-2">
                                    {value?.id === s.id && <Check size={14} className="text-app-accent" />}{s.name}
                                </span>
                                <span className="text-[11px] text-app-text-muted">{s.lastCost ? `${cop(s.lastCost)} / ${s.unit ?? "und"}` : s.unit ?? ""}</span>
                            </button>
                        ))}
                        {filtered.length === 0 && !q.trim() && <p className="px-4 py-3 text-xs text-app-text-muted">Aún no hay suministros.</p>}
                        {!exact && (
                            <button type="button" onClick={() => { onCreate(q.trim()); setOpen(false); }} className="w-full flex items-center gap-2 px-4 py-2.5 text-sm text-app-accent font-bold hover:bg-app-card border-t border-app-border">
                                <Plus size={14} /> {q.trim() ? `Crear "${q.trim()}"` : "Crear suministro nuevo"}
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
