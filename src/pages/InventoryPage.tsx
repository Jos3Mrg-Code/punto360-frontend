import { useEffect, useState } from "react";
import InventoryStats from "../components/Inventory/InventoryStats";
import InventoryFilters from "../components/Inventory/InventoryFilters";
import InventoryTable from "../components/Inventory/InventoryTable";
import { useAuth } from "../auth/AuthContext";
import { PackageOpen, X } from "lucide-react";
import { api } from "../api/axios";
import NewProductFields from "../components/products/NewProductFields";
import CatalogModal from "../components/Inventory/CatalogModal";
import { generateProductSheetPdf, type RawProduct } from "../lib/catalogPdf";
import { toast } from "../lib/toast";
import { variantPriceRange } from "../lib/variantPrice";

export interface ProductRow {
  id: string;
  sku: string;
  name: string;
  cost_price: number;
  sale_price: number;
  stockCount: number;
  /** Stock x precio de costo; en productos con variantes usa el precio de cada variante */
  stockCostValue: number;
  /** Stock x precio de venta; en productos con variantes usa el precio de cada variante */
  stockSaleValue: number;
  statusText: string;
  statusColor: string;
  is_active: boolean;
  unit_type: "UNIT" | "WEIGHT";
  category_id?: string;
  category_name?: string;
  is_consignment?: boolean;
  has_variants?: boolean;
  is_published?: boolean;
  barcode?: string | null;
  variantSkus?: string[];
  variantBarcodes?: string[];
  /** URL de la foto de portada, si tiene */
  coverUrl?: string | null;
  /** Precio mínimo y máximo de las variantes activas (solo productos con variantes) */
  priceMin?: number;
  priceMax?: number;
}

export default function InventoryPage() {
    const { user, hasPermission } = useAuth();
    const canManageInventory = hasPermission("inventory.manage") || user?.role === "ADMIN";
    const canCreateProduct = canManageInventory || user?.role === "CAJERO";
    
    // Core State
    const [allProducts, setAllProducts] = useState<ProductRow[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    
    // Filtros de UI
    const [searchQuery, setSearchQuery] = useState("");
    const [filterType, setFilterType] = useState<"all" | "low" | "out" | "published" | "unpublished">("all");
    const [selectedIds, setSelectedIds] = useState<string[]>([]);
    const [filterCategory, setFilterCategory] = useState("");

    // Edición Pop-up
    const [editingProduct, setEditingProduct] = useState<ProductRow | null>(null);

    // Catalogo PDF: necesita la respuesta completa (variantes, atributos, fotos)
    const [rawProducts, setRawProducts] = useState<RawProduct[]>([]);
    const [showCatalog, setShowCatalog] = useState(false);
    const [sheetLoadingId, setSheetLoadingId] = useState<string | null>(null);

    // Las fotos se guardan al instante, asi que al cerrar sin "Guardar" igual se refresca
    const closeEdit = () => {
        setEditingProduct(null);
        fetchProducts();
    };

    const handleSheet = async (row: ProductRow) => {
        const raw = rawProducts.find(p => p.id === row.id);
        if (!raw) return;
        setSheetLoadingId(row.id);
        try {
            const info = await api.get("/companies/receipt-info").then(r => r.data).catch(() => ({}));
            await generateProductSheetPdf(raw, info);
        } catch (e: any) {
            toast.error(e.message || "No se pudo generar la ficha");
        } finally {
            setSheetLoadingId(null);
        }
    };

    // Fetch Central
    const fetchProducts = async () => {
        setIsLoading(true);
        try {
            const res = await api.get("/products");
            setRawProducts(res.data);
            
            const mapped = res.data.map((p: any) => {
                const currentStock = p.has_variants
                    ? (p.product_variants ?? []).flatMap((v: any) => v.stock ?? []).reduce((sum: number, s: any) => sum + Number(s.quantity), 0)
                    : p.stock && p.stock.length > 0 ? Number(p.stock[0].quantity) : 0;

                // Valor del stock a costo y a precio de venta. Las variantes
                // pueden tener precios propios, asi que se valoran una por una.
                let stockCostValue = 0;
                let stockSaleValue = 0;
                if (p.has_variants) {
                    for (const v of p.product_variants ?? []) {
                        const qty = (v.stock ?? []).reduce((sum: number, s: any) => sum + Number(s.quantity), 0);
                        stockCostValue += qty * Number(v.cost_price ?? p.cost_price ?? 0);
                        stockSaleValue += qty * Number(v.sale_price ?? p.sale_price ?? 0);
                    }
                } else {
                    stockCostValue = currentStock * Number(p.cost_price ?? 0);
                    stockSaleValue = currentStock * Number(p.sale_price ?? 0);
                }
                
                let statusText = "Activo";
                let statusColor = "bg-emerald-500/20 text-emerald-400 border-emerald-500/20";
      
                if (currentStock === 0) {
                  statusText = "SIN STOCK";
                  statusColor = "bg-rose-500/20 text-rose-400 border-rose-500/20";
                } else if (currentStock <= 5) {
                  statusText = "Stock Bajo";
                  statusColor = "bg-amber-500/20 text-amber-400 border-amber-500/20";
                } else if (!p.is_active) {
                  statusText = "Inactivo";
                  statusColor = "bg-slate-500/20 text-app-text-muted border-slate-500/20";
                }
      
                return {
                  id: p.id,
                  sku: p.sku,
                  name: p.name,
                  cost_price: p.cost_price,
                  sale_price: p.sale_price,
                  stockCount: currentStock,
                  stockCostValue,
                  stockSaleValue,
                  statusText,
                  statusColor,
                  is_active: p.is_active,
                  unit_type: p.unit_type || "UNIT",
                  category_id: p.category_id,
                  category_name: p.categories?.name ?? "",
                  is_consignment: p.is_consignment ?? false,
                  has_variants: p.has_variants ?? false,
                  ...variantPriceRange(p),
                  is_published: p.is_published ?? false,
                  barcode: p.barcode ?? null,
                  variantSkus: (p.product_variants ?? []).map((v: any) => v.sku).filter(Boolean),
                  variantBarcodes: (p.product_variants ?? []).map((v: any) => v.barcode).filter(Boolean),
                  // El backend ya las ordena con la portada primero
                  coverUrl: p.product_images?.[0]?.url ?? null,
                };
            });
            setAllProducts(mapped);
        } catch (error) {
            console.error("Error fetching products", error);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchProducts();
    }, []);

    // Derived States
    // Ambito que el usuario esta mirando: categoria y busqueda.
    // No incluye el filtro de estado a proposito: ese filtro es una vista
    // sobre estas mismas cifras, y si tambien las moviera se perderia la
    // referencia de cuantos productos hay en total.
    const scopedProducts = allProducts.filter(p => {
        const q = searchQuery.toLowerCase();
        const matchesSearch = searchQuery
            ? p.name.toLowerCase().includes(q)
              || p.sku.toLowerCase().includes(q)
              || (p.barcode ?? "").toLowerCase().includes(q)
              || (p.variantSkus ?? []).some(x => x.toLowerCase().includes(q))
              || (p.variantBarcodes ?? []).some(b => b.toLowerCase().includes(q))
            : true;
        const matchesCategory = filterCategory ? p.category_name === filterCategory : true;
        return matchesSearch && matchesCategory;
    });

    const totalProducts = scopedProducts.length;
    const lowStockCount = scopedProducts.filter(p => p.stockCount > 0 && p.stockCount <= 5).length;
    const outOfStockCount = scopedProducts.filter(p => p.stockCount === 0).length;

    // Categorías únicas para el filtro
    const categories = [...new Set(allProducts.map(p => p.category_name).filter(Boolean))].sort() as string[];

    // Filter Logic
    const filteredProducts = scopedProducts.filter(p => {
        if (filterType === "low") return p.stockCount > 0 && p.stockCount <= 5;
        if (filterType === "out") return p.stockCount === 0;
        if (filterType === "published") return !!p.is_published;
        if (filterType === "unpublished") return !p.is_published;
        return true;
    });

    return (
        <>
            <div className="space-y-6">
                
                {/* Título */}
                <div className="flex items-center gap-3 mb-6">
                    <div className="p-2 bg-cyan-500/20 text-cyan-400 rounded-lg">
                        <PackageOpen size={28} />
                    </div>
                    <div>
                        <h1 className="text-3xl font-bold text-app-text drop-shadow-md">Inventario</h1>
                        <p className="text-app-text-muted text-sm font-medium">Gestiona los productos de {user?.companyName || "tu negocio"}</p>
                    </div>
                </div>

                {/* Stats */}
                <InventoryStats 
                   published={scopedProducts.filter(p => p.is_published).length}
                   scopeLabel={filterCategory || (searchQuery ? `"${searchQuery}"` : "")}
                   total={totalProducts} 
                   lowStock={lowStockCount} 
                   outOfStock={outOfStockCount} 
                   valorizado={scopedProducts}
                />

                {/* Filtros */}
                <InventoryFilters
                   searchQuery={searchQuery}
                   setSearchQuery={setSearchQuery}
                   filterType={filterType}
                   setFilterType={setFilterType}
                   filterCategory={filterCategory}
                   setFilterCategory={setFilterCategory}
                   categories={categories}
                   canCreate={canCreateProduct}
                   onCatalog={() => setShowCatalog(true)}
                />

                {/* Tabla */}
                <InventoryTable 
                   products={filteredProducts} 
                   isLoading={isLoading} 
                   onRefresh={fetchProducts}
                   onEdit={(p) => setEditingProduct(p)}
                   onSheet={handleSheet}
                   sheetLoadingId={sheetLoadingId}
                   selectedIds={selectedIds}
                   setSelectedIds={setSelectedIds}
                />

            </div>

            {showCatalog && (
                <CatalogModal
                    products={rawProducts}
                    categories={categories}
                    initialCategory={filterCategory}
                    onClose={() => setShowCatalog(false)}
                />
            )}

            {/* Modal de Edición Glassmorphism */}
            {editingProduct && (
                <div className="fixed inset-0 z-50 flex justify-center items-center p-4">
                    <div className="absolute inset-0 bg-app-bg backdrop-blur-sm" onClick={closeEdit}></div>
                    <div className="relative w-full max-w-4xl bg-app-bg rounded-2xl shadow-2xl border border-app-border max-h-[90vh] overflow-y-auto">
                        <div className="sticky top-0 z-10 flex justify-between items-center p-4 bg-app-bg/90 backdrop-blur border-b border-app-border">
                            <h2 className="text-xl font-bold text-app-text">Editar Producto</h2>
                            <button onClick={closeEdit} className="p-2 text-app-text-muted hover:text-app-text bg-app-card rounded-lg transition-colors">
                                <X size={20} />
                            </button>
                        </div>
                        <div className="p-4">
                            <NewProductFields 
                                initialData={editingProduct} 
                                onSaveSuccess={() => {
                                    fetchProducts();
                                    setEditingProduct(null);
                                }}
                                onCancel={closeEdit}
                            />
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
