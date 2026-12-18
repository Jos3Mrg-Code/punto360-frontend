import { Edit2, FileText, ImageOff, Loader2, PackageSearch, Power, PowerOff, Printer, ChevronLeft, ChevronRight, Globe, GlobeLock } from "lucide-react";
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { toast } from "../../lib/toast";
import { useAuth } from "../../auth/AuthContext";
import { api } from "../../api/axios";
import type { ProductRow } from "../../pages/InventoryPage";
import { formatProductPrice } from "../../lib/variantPrice";

interface InventoryTableProps {
  products: ProductRow[];
  isLoading: boolean;
  onRefresh: () => void;
  onEdit?: (product: ProductRow) => void;
  /** Genera la ficha PDF del producto; sheetLoadingId marca cual se esta generando */
  onSheet?: (product: ProductRow) => void;
  sheetLoadingId?: string | null;
  selectedIds?: string[];
  setSelectedIds?: (ids: string[]) => void;
}

const PAGE_SIZE = 20;

function Thumb({ url, size }: { url?: string | null; size: number }) {
  return (
    <div className="shrink-0 rounded-lg overflow-hidden border border-app-border bg-white flex items-center justify-center" style={{ width: size, height: size }}>
      {url
        ? <img src={url} alt="" loading="lazy" className="w-full h-full object-contain" />
        : <ImageOff size={size * 0.4} className="text-slate-300" />}
    </div>
  );
}

export default function InventoryTable({ products, isLoading, onRefresh, onEdit, onSheet, sheetLoadingId, selectedIds = [], setSelectedIds }: InventoryTableProps) {
  const { hasPermission, user } = useAuth();
  const navigate = useNavigate();
  const canViewFinancials = hasPermission("reports.view");
  const canManageInventory = hasPermission("inventory.manage") || user?.role === "ADMIN";
  const canEditProduct = canManageInventory;
  // Publicar en la web no implica poder editar ni desactivar productos
  const canPublishProducts = canManageInventory || user?.role === "CAJERO";
  const [page, setPage] = useState(1);

  const goToLabels = (p: ProductRow) => {
    navigate("/etiquetas", { state: { product: { id: p.id, name: p.name, sku: p.sku, sale_price: p.sale_price, barcode: p.barcode, quantity: p.stockCount } } });
  };

  const totalPages = Math.ceil(products.length / PAGE_SIZE);
  const paginated = products.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => { setPage(1); }, [products.length]);

  const toggleOne = (id: string) => {
    if (!setSelectedIds) return;
    setSelectedIds(selectedIds.includes(id) ? selectedIds.filter((x: string) => x !== id) : [...selectedIds, id]);
  };

  // Selecciona solo lo visible en la página: marcar 800 productos de golpe
  // casi nunca es lo que se quiere
  const pageIds = paginated.map(p => p.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every(id => selectedIds.includes(id));
  const togglePage = () => {
    if (!setSelectedIds) return;
    setSelectedIds(allPageSelected
      ? selectedIds.filter((id: string) => !pageIds.includes(id))
      : [...new Set([...selectedIds, ...pageIds])]);
  };

  const handleTogglePublish = async (p: ProductRow) => {
    try {
      await api.patch(`/products/${p.id}/publish`, { is_published: !p.is_published });
      toast.success(p.is_published ? "Retirado de la web" : "Publicado en la web");
      onRefresh();
    } catch {
      toast.error("No se pudo cambiar la publicación");
    }
  };

  const handleBulkPublish = async (isPublished: boolean) => {
    try {
      const res = await api.patch("/products/publish-bulk", { ids: selectedIds, is_published: isPublished });
      toast.success(`${res.data.updated} producto(s) ${isPublished ? "publicados" : "retirados"}`);
      setSelectedIds?.([]);
      onRefresh();
    } catch {
      toast.error("No se pudo actualizar la selección");
    }
  };



  const handleToggleStatus = async (id: string, currentStatus: boolean) => {
    const confirmMessage = currentStatus 
        ? "¿Estás seguro que deseas desactivar este producto? No aparecerá en la caja registradora." 
        : "¿Deseas reactivar este producto?";
        
    if (!window.confirm(confirmMessage)) return;

    try {
      await api.patch(`/products/${id}/toggle`);
      onRefresh(); // Dispara la recarga de la tabla en el padre
    } catch (error) {
      console.error("Error cambiando estado del producto", error);
      toast.error("No se pudo cambiar el estado del producto");
    }
  };

  if (isLoading) {
    return <div className="text-center py-10 text-app-text-muted">Cargando inventario...</div>;
  }

  if (products.length === 0) {
    return (
      <div className="bg-app-card backdrop-blur-md border border-app-border rounded-2xl p-12 text-center shadow-xl">
         <PackageSearch className="mx-auto text-app-text-muted mb-4" size={48} />
         <h3 className="text-xl font-medium text-app-text">Inventario Vacío o Sin Resultados</h3>
         <p className="text-app-text-muted mt-2">No se encontraron productos con estos filtros.</p>
      </div>
    );
  }

  return (
    <>
      <div className="bg-app-card backdrop-blur-md border border-app-border rounded-2xl shadow-xl overflow-hidden min-w-0">
        
        {/* VISTA DESKTOP: TABLA */}
      {canPublishProducts && selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 px-6 py-3 bg-cyan-500/10 border-b border-cyan-500/20">
          <span className="text-[11px] font-black text-cyan-400 uppercase tracking-widest">
            {selectedIds.length} seleccionado{selectedIds.length !== 1 ? 's' : ''}
          </span>
          <div className="flex gap-2 ml-auto">
            <button
              onClick={() => handleBulkPublish(true)}
              className="px-4 py-2 rounded-lg bg-cyan-500 text-white font-black text-[10px] uppercase tracking-widest flex items-center gap-2 hover:bg-cyan-600 transition-all active:scale-95"
            >
              <Globe size={13} /> Publicar en web
            </button>
            <button
              onClick={() => handleBulkPublish(false)}
              className="px-4 py-2 rounded-lg border border-app-border text-app-text-muted font-black text-[10px] uppercase tracking-widest flex items-center gap-2 hover:text-app-text transition-all active:scale-95"
            >
              <GlobeLock size={13} /> Retirar
            </button>
            <button
              onClick={() => setSelectedIds?.([])}
              className="px-3 py-2 rounded-lg text-app-text-muted font-black text-[10px] uppercase tracking-widest hover:text-app-text transition-all"
            >
              Limpiar
            </button>
          </div>
        </div>
      )}

        <div className="hidden md:block overflow-x-auto w-full">
          <table className="w-full text-sm text-left">
            <thead className="bg-app-accent/5 text-app-text-muted border-b border-app-border">
              <tr>
                {canPublishProducts && (
                  <th className="pl-6 pr-2 py-4 w-10">
                    <input
                      type="checkbox"
                      checked={allPageSelected}
                      onChange={togglePage}
                      className="w-4 h-4 accent-cyan-500 cursor-pointer"
                      title="Seleccionar los de esta pagina"
                    />
                  </th>
                )}
                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest">SKU</th>
                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest">Producto</th>
                {canViewFinancials && <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest">Precio</th>}
                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-center">Stock</th>
                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-center">Estado</th>
                <th className="px-6 py-4 text-[10px] font-black uppercase tracking-widest text-right">Acciones</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-app-border/20 text-app-text">
              {paginated.map((p) => (
                <tr
                  key={p.id}
                  className={`transition-all group ${!p.is_active ? 'bg-app-bg opacity-50' : p.stockCount === 0 ? 'bg-rose-500/5 hover:bg-rose-500/10' : 'hover:bg-app-accent/5'}`}
                >
                  {canPublishProducts && (
                    <td className="pl-6 pr-2 py-4">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(p.id)}
                        onChange={() => toggleOne(p.id)}
                        className="w-4 h-4 accent-cyan-500 cursor-pointer"
                      />
                    </td>
                  )}
                  <td className="px-6 py-4 font-mono text-app-accent font-black tracking-tighter">{p.sku}</td>
                  <td className="px-6 py-4 font-black text-xs uppercase tracking-tight">
                    <div className="flex items-center gap-3"><Thumb url={p.coverUrl} size={36} /><span>{p.name}</span></div>
                  </td>
                  {canViewFinancials && <td className="px-6 py-4 font-black whitespace-nowrap">{formatProductPrice(p.sale_price, p)}</td>}
                  <td className="px-6 py-4 text-center">
                    <span className="font-black text-base">{p.stockCount.toLocaleString()}</span>
                    {p.unit_type === 'WEIGHT' && <span className="text-[10px] text-app-text-muted ml-1 font-black uppercase">Kg</span>}
                  </td>
                  <td className="px-6 py-4 text-center">
                    <span className={`px-3 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest border ${p.statusColor}`}>
                      {p.statusText}
                    </span>
                  </td>
                  <td className="px-6 py-4 text-right space-x-2 opacity-50 group-hover:opacity-100 transition-opacity">
                    {onSheet && (
                      <button
                         onClick={() => onSheet(p)}
                         disabled={sheetLoadingId === p.id}
                         className="p-2 bg-pink-500/10 text-pink-400 hover:bg-pink-500/20 rounded-lg transition-all"
                         title="Ficha PDF"
                      >
                        {sheetLoadingId === p.id ? <Loader2 size={16} className="animate-spin" /> : <FileText size={16} />}
                      </button>
                    )}
                    <button 
                       onClick={() => goToLabels(p)}
                       className="p-2 bg-app-accent/10 text-app-accent hover:bg-app-accent/20 rounded-lg transition-all" 
                       title="Etiquetar"
                    >
                      <Printer size={16} />
                    </button>
                    {canEditProduct && (
                      <button
                         onClick={() => onEdit?.(p)}
                         className="p-2 bg-blue-500/10 text-blue-400 hover:bg-blue-500/20 rounded-lg transition-all"
                         title="Editar"
                      >
                        <Edit2 size={16} />
                      </button>
                    )}
                    {canPublishProducts && <button
                       onClick={() => handleTogglePublish(p)}
                       className={`p-2 rounded-lg transition-all ${p.is_published ? 'bg-cyan-500/10 text-cyan-400 hover:bg-cyan-500/20' : 'bg-app-bg text-app-text-muted hover:text-app-text'}`}
                       title={p.is_published ? "Publicado en la web - clic para retirar" : "No publicado - clic para publicar en la web"}
                    >
                      {p.is_published ? <Globe size={16} /> : <GlobeLock size={16} />}
                    </button>}
                    {canManageInventory && <button
                       onClick={() => handleToggleStatus(p.id, p.is_active)}
                       className={`p-2 rounded-lg transition-all ${p.is_active ? 'bg-rose-500/10 text-rose-400 hover:bg-rose-500/20' : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'}`}
                       title={p.is_active ? "Desactivar" : "Reactivar"}
                    >
                      {p.is_active ? <PowerOff size={16} /> : <Power size={16} />}
                    </button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* VISTA MÓVIL: CARDS */}
        <div className="md:hidden divide-y divide-app-border">
            {paginated.map((p) => (
                <div key={p.id} className={`p-4 flex flex-col gap-3 ${!p.is_active ? 'bg-app-bg opacity-50' : p.stockCount === 0 ? 'bg-rose-500/5' : ''}`}>
                    <div className="flex justify-between items-start">
                        <div className="flex items-center gap-3 min-w-0">
                            <Thumb url={p.coverUrl} size={44} />
                            <div className="flex flex-col gap-1 min-w-0">
                                <span className="font-mono text-[10px] text-app-accent font-black tracking-tighter uppercase">{p.sku}</span>
                                <h4 className="font-black text-xs uppercase tracking-tight text-app-text truncate">{p.name}</h4>
                            </div>
                        </div>
                        <div className="flex flex-col items-end">
                            {canViewFinancials && <span className="font-black text-base text-app-text">{formatProductPrice(p.sale_price, p)}</span>}
                            <span className={`px-2 py-0.5 rounded-md text-[8px] font-black uppercase tracking-widest border ${p.statusColor} mt-1`}>
                              {p.statusText}
                            </span>
                        </div>
                    </div>
                    
                    <div className="flex justify-between items-center bg-app-accent/5 p-3 rounded-xl border border-app-border/50">
                        <div className="flex flex-col">
                            <span className="text-[9px] font-black text-app-text-muted uppercase tracking-widest">Stock Disponible</span>
                            <div className="flex items-baseline gap-1">
                                <span className="text-xl font-black text-app-text">{p.stockCount.toLocaleString()}</span>
                                <span className="text-[10px] font-black text-app-text-muted uppercase">{p.unit_type === 'WEIGHT' ? 'Kg' : 'Un.'}</span>
                            </div>
                        </div>
                        <div className="flex gap-2">
                          {canEditProduct && (
                            <button
                                onClick={() => onEdit?.(p)}
                                className="p-3 bg-blue-500/10 text-blue-400 rounded-xl"
                            >
                                <Edit2 size={18} />
                            </button>
                          )}
                          {onSheet && (
                            <button
                                onClick={() => onSheet(p)}
                                disabled={sheetLoadingId === p.id}
                                className="p-3 bg-pink-500/10 text-pink-400 rounded-xl"
                                title="Ficha PDF"
                            >
                                {sheetLoadingId === p.id ? <Loader2 size={18} className="animate-spin" /> : <FileText size={18} />}
                            </button>
                          )}
                          <button
                              onClick={() => goToLabels(p)}
                              className="p-3 bg-app-accent/10 text-app-accent rounded-xl"
                          >
                              <Printer size={18} />
                          </button>
                          {canPublishProducts && (
                            <button
                                onClick={() => handleTogglePublish(p)}
                                className={`p-3 rounded-xl ${p.is_published ? 'bg-cyan-500/10 text-cyan-400' : 'bg-app-bg text-app-text-muted'}`}
                                title={p.is_published ? "Retirar de la web" : "Publicar en la web"}
                            >
                                {p.is_published ? <Globe size={18} /> : <GlobeLock size={18} />}
                            </button>
                          )}
                          {canManageInventory && (
                            <button
                                onClick={() => handleToggleStatus(p.id, p.is_active)}
                                className={`p-3 rounded-xl ${p.is_active ? 'bg-rose-500/10 text-rose-400' : 'bg-emerald-500/10 text-emerald-400'}`}
                            >
                                {p.is_active ? <PowerOff size={18} /> : <Power size={18} />}
                            </button>
                          )}
                        </div>
                    </div>
                </div>
            ))}
        </div>
      </div>

      {/* Paginación */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between px-6 py-3 border-t border-app-border bg-app-bg/30">
          <span className="text-xs text-app-text-muted font-medium">
            {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, products.length)} de {products.length} productos
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page === 1}
              className="p-2 rounded-lg text-app-text-muted hover:text-app-text hover:bg-app-card disabled:opacity-30 disabled:cursor-not-allowed transition-all"
            >
              <ChevronLeft size={16} />
            </button>
            {Array.from({ length: totalPages }, (_, i) => i + 1)
              .filter(n => n === 1 || n === totalPages || Math.abs(n - page) <= 1)
              .reduce<(number | '...')[]>((acc, n, idx, arr) => {
                if (idx > 0 && n - (arr[idx - 1] as number) > 1) acc.push('...');
                acc.push(n);
                return acc;
              }, [])
              .map((n, i) => n === '...'
                ? <span key={`e${i}`} className="px-1 text-app-text-muted text-xs">…</span>
                : <button
                    key={n}
                    onClick={() => setPage(n as number)}
                    className={`w-8 h-8 rounded-lg text-xs font-bold transition-all ${page === n ? 'bg-app-accent text-white shadow-md' : 'text-app-text-muted hover:text-app-text hover:bg-app-card'}`}
                  >{n}</button>
              )
            }
            <button
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              disabled={page === totalPages}
              className="p-2 rounded-lg text-app-text-muted hover:text-app-text hover:bg-app-card disabled:opacity-30 disabled:cursor-not-allowed transition-all"
            >
              <ChevronRight size={16} />
            </button>
          </div>
        </div>
      )}

    </>
  );
}
