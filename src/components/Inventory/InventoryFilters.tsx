import { NavLink } from "react-router-dom";
import { scannerNormalize } from "../../utils/scannerFix";
import { Plus, Search, Filter, ScanLine, BookOpen } from "lucide-react";
import { useState, lazy, Suspense } from "react";

const BarcodeScanner = lazy(() => import("./BarcodeScanner"));

interface InventoryFiltersProps {
    searchQuery: string;
    setSearchQuery: (val: string) => void;
    filterType: "all" | "low" | "out" | "published" | "unpublished";
    setFilterType: (val: "all" | "low" | "out" | "published" | "unpublished") => void;
    filterCategory: string;
    setFilterCategory: (val: string) => void;
    categories: string[];
    canCreate?: boolean;
    /** Abre el generador del catalogo PDF */
    onCatalog?: () => void;
}

export default function InventoryFilters({ searchQuery, setSearchQuery, filterType, setFilterType, filterCategory, setFilterCategory, categories, canCreate = true, onCatalog }: InventoryFiltersProps) {
    const [showScanner, setShowScanner] = useState(false);

    const handleDetected = (code: string) => {
        setSearchQuery(code);
        setShowScanner(false);
    };

    return (
        <>
            <div className="bg-app-card backdrop-blur-md border border-app-border rounded-2xl p-4 md:p-6 shadow-xl space-y-5">
                {/* Cabecera y Botón Nuevo */}
                <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
                    <div className="flex items-center gap-2">
                        <div className="p-1.5 bg-app-accent/10 text-app-accent rounded-lg">
                            <Filter size={16} />
                        </div>
                        <h3 className="text-[10px] font-black text-app-text-muted uppercase tracking-[0.3em]">Gestión de Filtros</h3>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2 w-full sm:w-auto">
                    {onCatalog && (
                        <button
                            type="button"
                            onClick={onCatalog}
                            className="flex items-center gap-2 bg-pink-500/10 hover:bg-pink-500/20 text-pink-400 border border-pink-500/30 px-5 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all active:scale-95 w-full sm:w-auto justify-center"
                        >
                            <BookOpen size={16} />
                            Catálogo PDF
                        </button>
                    )}
                    {canCreate && (
                        <NavLink
                            to="/nuevo_producto"
                            className="group flex items-center gap-2 bg-app-accent hover:bg-app-accent-hover text-white px-5 py-3 rounded-xl text-[10px] font-black uppercase tracking-widest shadow-xl shadow-app-accent/20 transition-all active:scale-95 w-full sm:w-auto justify-center"
                        >
                            <Plus size={16} className="transition-transform group-hover:rotate-90" />
                            Nuevo Producto
                        </NavLink>
                    )}
                    </div>
                </div>

                {/* Fila de Controles */}
                <div className="flex flex-col md:flex-row gap-4">
                    {/* Opciones Rápidas */}
                    <div className="flex flex-1 gap-1 p-1 bg-app-bg rounded-xl border border-app-border">
                        <button
                            onClick={() => setFilterType("all")}
                            className={`flex-1 px-3 py-2 text-[10px] font-black uppercase tracking-tighter rounded-lg transition-all ${filterType === "all" ? "bg-app-accent text-white shadow-lg" : "text-app-text-muted hover:bg-app-accent/5"}`}>
                            Todos
                        </button>
                        <button
                            onClick={() => setFilterType("low")}
                            className={`flex-1 px-3 py-2 text-[10px] font-black uppercase tracking-tighter rounded-lg transition-all ${filterType === "low" ? "bg-amber-500 text-white shadow-lg" : "text-app-text-muted hover:bg-amber-500/5"}`}>
                            Bajos
                        </button>
                        <button
                            onClick={() => setFilterType("out")}
                            className={`flex-1 px-3 py-2 text-[10px] font-black uppercase tracking-tighter rounded-lg transition-all ${filterType === "out" ? "bg-rose-500 text-white shadow-lg" : "text-app-text-muted hover:bg-rose-500/5"}`}>
                            Agotados
                        </button>
                        <button
                            onClick={() => setFilterType("published")}
                            className={`flex-1 px-3 py-2 text-[10px] font-black uppercase tracking-tighter rounded-lg transition-all ${filterType === "published" ? "bg-cyan-500 text-white shadow-lg" : "text-app-text-muted hover:bg-cyan-500/5"}`}>
                            En web
                        </button>
                        <button
                            onClick={() => setFilterType("unpublished")}
                            className={`flex-1 px-3 py-2 text-[10px] font-black uppercase tracking-tighter rounded-lg transition-all ${filterType === "unpublished" ? "bg-slate-500 text-white shadow-lg" : "text-app-text-muted hover:bg-slate-500/5"}`}>
                            Sin publicar
                        </button>
                    </div>

                    {/* Búsqueda + Cámara */}
                    <div className="relative flex-[2] flex gap-2">
                        <div className="relative flex-1">
                            <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-app-text-muted opacity-40" size={18} />
                            <input
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(scannerNormalize(e.target.value))}
                                type="text"
                                placeholder="Buscar por SKU, barcode o nombre..."
                                className="w-full bg-app-bg border border-app-border rounded-xl pl-12 pr-4 py-3 text-app-text text-sm placeholder-app-text-muted/30 focus:outline-none focus:ring-2 focus:ring-app-accent/30 transition-all font-bold"
                            />
                        </div>
                        <button
                            onClick={() => setShowScanner(true)}
                            title="Escanear con cámara"
                            className="flex items-center justify-center w-12 h-12 bg-app-bg border border-app-border rounded-xl text-app-text-muted hover:text-app-accent hover:border-app-accent/40 transition-all shrink-0"
                        >
                            <ScanLine size={20} />
                        </button>
                    </div>

                    {/* Categoría */}
                    {categories.length > 0 && (
                        <select
                            value={filterCategory}
                            onChange={(e) => setFilterCategory(e.target.value)}
                            className="bg-app-bg border border-app-border rounded-xl px-4 py-3 text-app-text text-sm focus:outline-none focus:ring-2 focus:ring-app-accent/30 transition-all font-bold min-w-[160px]"
                        >
                            <option value="">Todas las categorías</option>
                            {categories.map(c => (
                                <option key={c} value={c}>{c}</option>
                            ))}
                        </select>
                    )}
                </div>
            </div>

            {showScanner && (
                <Suspense fallback={null}>
                    <BarcodeScanner
                        onDetected={handleDetected}
                        onClose={() => setShowScanner(false)}
                    />
                </Suspense>
            )}
        </>
    );
}
