import { useEffect, useState } from "react";
import { useAuth } from "../../auth/AuthContext";
import { api } from "../../api/axios";
import { PlusCircle, Loader2, Layers, Trash2, Plus, X, ChevronDown, ChevronUp, CheckCircle2, Sparkles, ScanLine } from "lucide-react";
import { toast } from "../../lib/toast";
import BarcodeScannerModal from "../ui/BarcodeScannerModal";
import ProductImagesManager from "./ProductImagesManager";
import { uploadPendingImages, type PendingImage } from "../../lib/productImages";
import type { ProductRow } from "../../pages/InventoryPage";
import { buildShortVariantSku, cartesian, sortVariantsByAttributes } from "../../utils/skuUtils";

interface AttributeValue { id: string; value: string; position: number; }
interface Attribute { id: string; name: string; values: AttributeValue[]; }
interface VariantRow {
  id: string;
  sku: string;
  barcode?: string | null;
  sale_price: number;
  cost_price: number;
  is_active: boolean;
  stock: { quantity: number }[];
  values: { attribute_value: { id: string; value: string; attribute: { name: string } } }[];
}
interface PendingVariant {
  label: string;
  sku: string;
  barcode: string;
  sale_price: string;
  cost_price: string;
  stock: string;
  valueIds: string[];
}
interface Category { id: string; name: string; }

export interface SavedProduct {
  id: string; name: string; sku: string; sale_price: number; has_variants: boolean;
  fromPurchaseStocks?: { sku: string; quantity: number; cost: number }[];
}

interface NewProductFieldsProps {
  initialData?: ProductRow;
  onSaveSuccess?: (product?: SavedProduct) => void;
  onCancel?: () => void;
  fromPurchase?: boolean;
}

// Chip de valor editable con doble clic
function EditableValueChip({ valueId, value, onRenamed }: { valueId: string; value: string; onRenamed: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [saving, setSaving] = useState(false);

  const save = async () => {
    const trimmed = draft.trim();
    if (!trimmed || trimmed === value) { setEditing(false); setDraft(value); return; }
    setSaving(true);
    try {
      await import("../../api/axios").then(m =>
        m.api.patch(`/products/attribute-values/${valueId}`, { value: trimmed })
      );
      setEditing(false);
      onRenamed();
    } catch { setDraft(value); setEditing(false); }
    finally { setSaving(false); }
  };

  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={e => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setEditing(false); setDraft(value); } }}
        className="px-2 py-0.5 bg-violet-500/20 text-violet-300 text-[11px] font-bold rounded-full border border-violet-500/50 outline-none w-24"
      />
    );
  }

  return (
    <span
      title="Doble clic para editar"
      onDoubleClick={() => { setDraft(value); setEditing(true); }}
      className={`px-2 py-0.5 bg-violet-500/10 text-violet-400 text-[11px] font-bold rounded-full border border-violet-500/20 cursor-pointer hover:bg-violet-500/20 transition-colors select-none ${saving ? 'opacity-50' : ''}`}
    >
      {value}
    </span>
  );
}

// Tarjeta de atributo con opción de agregar valores inline
function AttributeCard({ attr, productId, onDelete, onValueAdded }: {
  attr: Attribute;
  productId: string;
  onDelete: () => void;
  onValueAdded: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const [newVal, setNewVal] = useState("");
  const [saving, setSaving] = useState(false);

  const handleAdd = async () => {
    const val = newVal.trim();
    if (!val) return;
    setSaving(true);
    try {
      await import("../../api/axios").then(m =>
        m.api.post(`/products/${productId}/attributes/${attr.id}/values`, { value: val })
      );
      setNewVal(""); setAdding(false);
      onValueAdded();
    } catch { /* silencioso */ }
    finally { setSaving(false); }
  };

  return (
    <div className="bg-app-bg border border-app-border rounded-xl p-3">
      <div className="flex items-center justify-between mb-2">
        <span className="font-bold text-sm text-app-text">{attr.name}</span>
        <button type="button" onClick={onDelete} className="text-app-text-muted hover:text-rose-400 transition-colors">
          <Trash2 size={14} />
        </button>
      </div>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {attr.values.map(v => (
          <EditableValueChip key={v.id} valueId={v.id} value={v.value} onRenamed={onValueAdded} />
        ))}
      </div>
      {adding ? (
        <div className="flex gap-1.5 mt-1">
          <input
            autoFocus
            type="text"
            value={newVal}
            onChange={e => setNewVal(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAdd(); } if (e.key === 'Escape') { setAdding(false); setNewVal(""); } }}
            placeholder={`Nuevo ${attr.name.toLowerCase()}...`}
            className="flex-1 bg-app-card border border-violet-500/30 rounded-lg px-2.5 py-1.5 text-sm text-app-text focus:outline-none focus:border-violet-500/60"
          />
          <button type="button" onClick={handleAdd} disabled={saving || !newVal.trim()}
            className="px-3 py-1.5 bg-violet-600 hover:bg-violet-500 text-white rounded-lg text-xs font-bold disabled:opacity-40 transition-colors">
            {saving ? <Loader2 size={12} className="animate-spin" /> : "Agregar"}
          </button>
          <button type="button" onClick={() => { setAdding(false); setNewVal(""); }}
            className="px-2 py-1.5 text-app-text-muted hover:text-app-text rounded-lg transition-colors">
            <X size={14} />
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => setAdding(true)}
          className="flex items-center gap-1 text-[11px] text-violet-400 hover:text-violet-300 font-bold transition-colors mt-0.5">
          <Plus size={11} /> Agregar valor
        </button>
      )}
    </div>
  );
}

export default function NewProductFields({ initialData, onSaveSuccess, onCancel, fromPurchase = false }: NewProductFieldsProps) {
  const { user, hasPermission } = useAuth();
  const isEdit = !!initialData;
  const canManageImages = hasPermission("inventory.manage") || user?.role === "ADMIN";
  // Fotos elegidas antes de crear el producto; se suben justo despues del POST
  const [pendingImages, setPendingImages] = useState<PendingImage[]>([]);
  const [activeProductId, setActiveProductId] = useState<string | null>(initialData?.id ?? null);
  const [productJustCreated, setProductJustCreated] = useState(false);

  const [categories, setCategories] = useState<Category[]>([]);
  const [showScanner, setShowScanner] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isCreatingCategory, setIsCreatingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");

  // Stocks ingresados durante creación desde compras
  const [purchaseStocksSnapshot, setPurchaseStocksSnapshot] = useState<{ sku: string; quantity: number; cost: number }[]>([]);

  // Variantes
  const [showVariants, setShowVariants] = useState(false);
  const [attributes, setAttributes] = useState<Attribute[]>([]);
  const [variants, setVariants] = useState<VariantRow[]>([]);
  const [newAttrName, setNewAttrName] = useState("");
  const [newAttrValues, setNewAttrValues] = useState("");
  const [addingAttr, setAddingAttr] = useState(false);

  // Plantillas de atributos predeterminados
  interface AttrTemplate { id: string; name: string; values: string[]; }
  const [templates, setTemplates] = useState<AttrTemplate[]>([]);
  const [showTemplates, setShowTemplates] = useState(false);
  const [newTmplName, setNewTmplName] = useState("");
  const [newTmplValues, setNewTmplValues] = useState("");

  const fetchTemplates = async () => {
    try { const r = await api.get("/products/attribute-templates"); setTemplates(r.data); } catch { /* silencioso */ }
  };

  // Variantes pendientes de confirmar (generación automática)
  const [pendingVariants, setPendingVariants] = useState<PendingVariant[]>([]);
  const [savingPending, setSavingPending] = useState(false);
  const [addToQueue, setAddToQueue] = useState(true);

  const [form, setForm] = useState({
    name: "",
    sku: "",
    barcode: "",
    category_id: "",
    cost_price: "",
    sale_price: "",
    unit_type: "UNIT",
    stock: "",
    is_active: true,
    is_consignment: false,
    has_variants: true,
  });

  const canEditStock = (!isEdit || user?.role === "ADMIN") && !form.has_variants;
  const canEditVariantStock = user?.role === "ADMIN";
  // Cambiar unidad↔peso en un producto ya existente puede dejar el stock/historial
  // en unidades mezcladas, así que solo ADMIN puede tocarlo después de creado.
  const canEditUnitType = !isEdit || user?.role === "ADMIN";

  const fetchCategoriesAndSku = async () => {
    try {
      if (isEdit) {
        const catRes = await api.get("/categories");
        setCategories(catRes.data);
        setForm({
          name: initialData.name,
          sku: initialData.sku,
          barcode: initialData.barcode || "",
          category_id: initialData.category_id || "",
          cost_price: String(initialData.cost_price),
          sale_price: String(initialData.sale_price),
          unit_type: initialData.unit_type || "UNIT",
          stock: String(initialData.stockCount),
          is_active: initialData.is_active,
          is_consignment: initialData.is_consignment ?? false,
          has_variants: initialData.has_variants ?? false,
        });
      } else {
        const [catRes, skuRes] = await Promise.all([
          api.get("/categories"),
          api.get("/products/next-sku"),
        ]);
        setCategories(catRes.data);
        setForm((prev) => ({ ...prev, sku: skuRes.data.sku }));
      }
    } catch (error) {
      console.error("Error cargando datos iniciales:", error);
    }
  };

  useEffect(() => { fetchCategoriesAndSku(); }, [initialData]);

  const handleCreateCategory = async () => {
    if (!newCategoryName.trim()) return;
    try {
      setIsCreatingCategory(true);
      const res = await api.post("/categories", { name: newCategoryName });
      setCategories([...categories, res.data]);
      setForm({ ...form, category_id: res.data.id });
      setNewCategoryName("");
    } catch {
      console.error("Error creando categoría");
    } finally {
      setIsCreatingCategory(false);
    }
  };

  /**
   * Guarda un precio o el stock de una variante desde su campo en línea. Compara
   * contra el último valor guardado (no contra el de cuando se abrió el formulario),
   * para que volver a un precio anterior también se guarde. Un campo vacío o
   * negativo no se guarda: el campo vuelve a su valor.
   */
  const saveVariantNumber = async (
    input: HTMLInputElement,
    v: VariantRow,
    field: "sale_price" | "cost_price" | "stock",
  ) => {
    const current = field === "stock" ? Number(v.stock[0]?.quantity ?? 0) : Number(v[field] ?? 0);
    const raw = input.value.trim();
    const val = Number(raw);
    if (raw === "" || !Number.isFinite(val) || val < 0) { input.value = String(current); return; }
    if (val === current) return;
    try {
      if (field === "stock") {
        await api.patch(`/products/${activeProductId}/variants/${v.id}/stock`, { quantity: val });
      } else {
        await api.put(`/products/${activeProductId}/variants/${v.id}`, { [field]: val });
      }
      setVariants(prev => prev.map(x => x.id !== v.id ? x
        : field === "stock" ? { ...x, stock: [{ ...(x.stock[0] ?? {}), quantity: val }, ...x.stock.slice(1)] }
        : { ...x, [field]: val }));
      toast.success(field === "sale_price" ? "Precio de venta actualizado" : field === "cost_price" ? "Precio de costo actualizado" : "Stock actualizado");
    } catch {
      input.value = String(current);
      toast.error(field === "stock" ? "Error al guardar stock" : "Error al guardar el precio");
    }
  };

  /** Enter en un campo en línea lo guarda (el form bloquea el submit con Enter). */
  const blurOnEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") e.currentTarget.blur();
  };

  const fetchVariantData = async (productId: string) => {
    const [attrRes, varRes] = await Promise.all([
      api.get(`/products/${productId}/attributes`),
      api.get(`/products/${productId}/variants`),
    ]);
    setAttributes(attrRes.data);
    setVariants(sortVariantsByAttributes(varRes.data));
    setShowVariants(true);
  };

  const handleAddAttribute = async () => {
    if (!activeProductId || !newAttrName.trim() || !newAttrValues.trim()) return;
    const values = newAttrValues.split(",").map(v => v.trim()).filter(Boolean);
    if (values.length === 0) return;
    setAddingAttr(true);
    try {
      await api.post(`/products/${activeProductId}/attributes`, { name: newAttrName, values });
      setNewAttrName("");
      setNewAttrValues("");
      setPendingVariants([]); // resetear pendientes al cambiar atributos
      await fetchVariantData(activeProductId);
      toast.success("Atributo agregado");
    } catch (e: any) {
      toast.error(e.response?.data?.message || "Error al agregar atributo");
    } finally { setAddingAttr(false); }
  };

  const handleDeleteAttribute = async (attrId: string) => {
    if (!activeProductId) return;
    if (!window.confirm("¿Eliminar este atributo y todas sus variantes?")) return;
    try {
      await api.delete(`/products/${activeProductId}/attributes/${attrId}`);
      setPendingVariants([]);
      await fetchVariantData(activeProductId);
      toast.success("Atributo eliminado");
    } catch { toast.error("Error al eliminar atributo"); }
  };

  const handleDeleteVariant = async (variantId: string) => {
    if (!activeProductId) return;
    if (!window.confirm("¿Eliminar esta variante?")) return;
    try {
      await api.delete(`/products/${activeProductId}/variants/${variantId}`);
      await fetchVariantData(activeProductId);
      toast.success("Variante eliminada");
    } catch { toast.error("Error al eliminar variante"); }
  };

  // Generar producto cartesiano de todos los atributos
  const handleGenerateVariants = () => {
    if (attributes.length === 0) return;

    const perAttr = attributes.map(a => a.values);
    const combos = cartesian(perAttr);

    // Filtrar combinaciones que ya existen
    const existingValueSets = variants.map(v =>
      v.values.map(x => x.attribute_value.id).sort().join("|")
    );

    const usedSkus = new Set<string>();
    let hasDuplicates = false;

    // Ordenar combos por posición original del primer atributo (color),
    // luego por posición del segundo (talla) — respeta el orden de creación del usuario
    const sortedCombos = [...combos].sort((a, b) => {
      const lastA = a[a.length - 1].position;
      const lastB = b[b.length - 1].position;
      if (lastA !== lastB) return lastA - lastB;
      return a[0].position - b[0].position;
    });

    const newPending: PendingVariant[] = sortedCombos
      .map(combo => {
        const valueIds = combo.map(v => v.id);
        const key = [...valueIds].sort().join("|");
        if (existingValueSets.includes(key)) return null;

        const label = combo.map(v => v.value).join(" / ");
        let sku = buildShortVariantSku(form.sku, combo.map(v => v.value));

        if (usedSkus.has(sku)) {
          hasDuplicates = true;
          let i = 2;
          while (usedSkus.has(`${sku}${i}`)) i++;
          sku = `${sku}${i}`;
        }
        usedSkus.add(sku);

        return { label, sku, barcode: "", sale_price: form.sale_price, cost_price: form.cost_price, stock: "", valueIds };
      })
      .filter((x): x is PendingVariant => x !== null);

    if (newPending.length === 0) {
      toast.info("Todas las combinaciones ya existen");
      return;
    }

    if (hasDuplicates) {
      toast.warning("Algunos SKUs generados eran iguales — se les agregó un sufijo. Revísalos antes de guardar.");
    }

    setPendingVariants(newPending);
  };

  const updatePending = (idx: number, field: keyof PendingVariant, value: string) => {
    setPendingVariants(prev => prev.map((p, i) => i === idx ? { ...p, [field]: value } : p));
  };

  const removePending = (idx: number) => {
    setPendingVariants(prev => prev.filter((_, i) => i !== idx));
  };

  const handleSavePendingVariants = async () => {
    if (!activeProductId || pendingVariants.length === 0) return;
    setSavingPending(true);
    const snapshot = [...pendingVariants];
    try {
      if (fromPurchase) {
        setPurchaseStocksSnapshot(snapshot.map(v => ({
          sku: v.sku,
          quantity: Number(v.stock) || 0,
          cost: Number(v.cost_price) || 0,
        })));
      }
      const res = await api.post(`/products/${activeProductId}/variants/batch`, {
        variants: snapshot.map(v => ({
          sku: v.sku,
          barcode: v.barcode || undefined,
          sale_price: Number(v.sale_price),
          cost_price: Number(v.cost_price) || 0,
          stock: fromPurchase ? 0 : (Number(v.stock) || 0),
          attribute_value_ids: v.valueIds,
        })),
      });
      const { created, errors, duplicateSkus } = res.data as { created: number; errors: number; duplicateSkus: string[] };
      if (errors === 0) {
        toast.success(`${created} variante${created !== 1 ? "s" : ""} creada${created !== 1 ? "s" : ""}`);
      } else {
        toast.warning(`${created} creadas. ${errors} SKU${errors !== 1 ? "s" : ""} ya existía${errors !== 1 ? "n" : ""}: ${duplicateSkus.join(", ")}`);
      }

      if (addToQueue && created > 0) {
        const items = snapshot
          .filter(v => Number(v.stock) > 0)
          .map(v => ({
            label: form.name,
            sku: v.sku,
            quantity: Number(v.stock),
            sale_price: Number(v.sale_price) || 0,
          }));
        try {
          await api.post("/print-queue", { items });
          toast.success("Agregado a cola de impresión");
        } catch { /* silencioso */ }
      }
    } catch { toast.error("Error al crear variantes"); }
    setPendingVariants([]);
    await fetchVariantData(activeProductId);
    setSavingPending(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setIsLoading(true);
      const payload = {
        ...form,
        cost_price: form.is_consignment ? 0 : Number(form.cost_price),
        sale_price: form.is_consignment ? 0 : Number(form.sale_price),
        stock: form.is_consignment ? 0 : Number(form.stock),
      };

      if (isEdit && initialData?.id) {
        await api.put(`/products/${initialData.id}`, payload);
        toast.success("Producto actualizado exitosamente");
        if (onSaveSuccess) onSaveSuccess();
      } else {
        const stockEntered = Number(form.stock) || 0;
        const res = await api.post("/products", {
          ...payload,
          stock: fromPurchase ? 0 : payload.stock,
        });
        const newProductId: string = res.data.id;

        if (pendingImages.length) {
          const failed = await uploadPendingImages(newProductId, pendingImages);
          setPendingImages([]);
          if (failed) toast.warning(`${failed} foto(s) no se pudieron subir; puedes intentarlo al editar el producto`);
        }

        if (form.has_variants) {
          setActiveProductId(newProductId);
          setProductJustCreated(true);
          setShowVariants(true);
          // Auto-aplicar plantillas de atributos predeterminadas
          try {
            await api.post(`/products/${newProductId}/apply-templates`);
          } catch { /* sin plantillas o error ignorado */ }
          toast.success("Producto creado. Ahora agrega sus variantes.");
        } else {
          toast.success("Producto creado exitosamente");
          if (onSaveSuccess) onSaveSuccess({
            id: newProductId, name: res.data.name, sku: res.data.sku, sale_price: res.data.sale_price, has_variants: false,
            fromPurchaseStocks: fromPurchase ? [{ sku: res.data.sku, quantity: stockEntered, cost: Number(form.cost_price) || 0 }] : undefined,
          });
        }
      }
    } catch (error) {
      console.error(error);
      toast.error("Error al procesar el producto");
    } finally {
      setIsLoading(false);
    }
  };

  const cost = parseFloat(form.cost_price) || 0;
  const sale = parseFloat(form.sale_price) || 0;
  const margin = cost > 0 && sale > 0 ? ((sale - cost) / cost) * 100 : null;
  const marginColor = margin === null ? '' : margin >= 30 ? 'text-emerald-400' : margin >= 10 ? 'text-amber-400' : 'text-rose-400';
  const showVariantPanel = !!activeProductId && form.has_variants;

  return (
    <>
    <form
      onSubmit={handleSubmit}
      onKeyDown={(e) => {
        // Un lector de código de barras termina el escaneo con un Enter — sin esto,
        // ese Enter dispara el submit nativo del form (guarda el producto principal
        // y cierra el modal) en vez de solo dejar el código escrito en su campo.
        if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
          e.preventDefault();
        }
      }}
      className="bg-app-card border border-app-border rounded-2xl p-6 shadow-2xl"
    >

      {/* Banner post-creación */}
      {productJustCreated && (
        <div className="flex items-center gap-3 mb-6 px-4 py-3 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300">
          <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
          <p className="text-sm font-medium">Producto creado correctamente. Agrega los atributos y variantes, y cuando termines pulsa <strong>Finalizar</strong>.</p>
        </div>
      )}

      {/* Campos del producto */}
      {!productJustCreated && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-8">

          {/* Columna Izquierda */}
          <div className="space-y-5">
            <h3 className="text-xl font-semibold text-app-text mb-4 border-b border-app-border pb-2">Datos Principales</h3>

            <div>
              <label className="block text-sm font-medium text-app-text-muted mb-1">Nombre del Producto</label>
              <input
                required
                className="w-full bg-app-bg border border-app-border rounded-xl px-4 py-3 text-app-text placeholder-app-text-muted/50 focus:outline-none focus:ring-2 focus:ring-app-accent/50 transition-all"
                placeholder="Ej. Tenis Deportivos Azules"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-app-text-muted mb-1">SKU (Código)</label>
              <input
                disabled
                className="w-full bg-app-bg/50 border border-app-border rounded-xl px-4 py-3 text-app-accent font-mono focus:outline-none"
                value={form.sku || "Cargando..."}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-app-text-muted mb-1">Código de Barras <span className="opacity-50 font-normal">(opcional)</span></label>
              <div className="flex gap-2">
                <input
                  type="text"
                  className="flex-1 bg-app-bg border border-app-border rounded-xl px-4 py-3 text-app-text font-mono placeholder-app-text-muted/40 focus:outline-none focus:ring-2 focus:ring-app-accent/50 transition-all"
                  placeholder="Ej. 7702009040393"
                  value={form.barcode}
                  onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                />
                <button type="button" onClick={() => setShowScanner(true)} title="Escanear con cámara"
                  className="px-3 bg-app-bg border border-app-border rounded-xl text-app-text-muted hover:text-app-accent hover:border-app-accent/50 transition-colors">
                  <ScanLine size={20} />
                </button>
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-app-text-muted mb-1">Categoría</label>
              <select
                required
                value={form.category_id}
                onChange={(e) => setForm({ ...form, category_id: e.target.value })}
                className="w-full bg-app-bg border border-app-border rounded-xl px-4 py-3 text-app-text focus:outline-none focus:ring-2 focus:ring-app-accent/50 transition-all"
              >
                <option value="">Seleccione una categoría...</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>{cat.name}</option>
                ))}
              </select>
              <div className="mt-3 flex gap-2">
                <input
                  placeholder="O nombra una categoría nueva..."
                  value={newCategoryName}
                  onChange={(e) => setNewCategoryName(e.target.value)}
                  className="flex-1 bg-app-bg border border-app-border rounded-lg px-3 py-2 text-sm text-app-text focus:outline-none focus:border-app-accent/50"
                />
                <button
                  type="button" onClick={handleCreateCategory}
                  disabled={isCreatingCategory || !newCategoryName.trim()}
                  className="px-3 py-2 bg-app-accent/10 hover:bg-app-accent/20 text-app-accent rounded-lg flex items-center gap-2 focus:outline-none transition-colors border border-app-accent/20"
                >
                  {isCreatingCategory ? <Loader2 size={16} className="animate-spin" /> : <PlusCircle size={16} />}
                  <span className="text-sm font-medium">Crear</span>
                </button>
              </div>
            </div>
          </div>

          {/* Columna Derecha */}
          <div className="space-y-5">
            <h3 className="text-xl font-semibold text-app-text mb-4 border-b border-app-border pb-2">Precios y Stock</h3>

           {form.is_consignment ? (
             <div className="flex items-center gap-3 px-4 py-3 rounded-xl border border-amber-500/30 bg-amber-500/10">
               <span className="text-amber-400 text-sm">El precio lo ingresa el cajero en cada venta.</span>
             </div>
           ) : (
             <>
               <div className="grid grid-cols-2 gap-4">
                 <div>
                   <label className="block text-sm font-medium text-app-text-muted mb-1">Precio Costo ($)</label>
                   <input
                     required
                     type="number" step="0.01"
                     className="w-full bg-app-bg border border-app-border rounded-xl px-4 py-3 text-app-text focus:outline-none focus:ring-2 focus:ring-app-accent/50 transition-all"
                     placeholder="0.00"
                     value={form.cost_price}
                     onChange={(e) => setForm({ ...form, cost_price: e.target.value })}
                   />
                 </div>
                 <div>
                   <label className="block text-sm font-medium text-app-text-muted mb-1">Precio Venta ($)</label>
                   <input
                     required
                     type="number" step="0.01"
                     className="w-full bg-app-bg border border-app-border rounded-xl px-4 py-3 text-emerald-400 font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all"
                     placeholder="0.00"
                     value={form.sale_price}
                     onChange={(e) => setForm({ ...form, sale_price: e.target.value })}
                   />
                 </div>
               </div>

               {margin !== null && (
                 <div className={`flex items-center justify-between px-4 py-3 rounded-xl border ${margin >= 30 ? 'bg-emerald-500/10 border-emerald-500/20' : margin >= 10 ? 'bg-amber-500/10 border-amber-500/20' : 'bg-rose-500/10 border-rose-500/20'}`}>
                   <span className="text-xs font-bold text-app-text-muted uppercase tracking-widest">Rentabilidad</span>
                   <span className={`text-xl font-black ${marginColor}`}>{margin.toFixed(1)}%</span>
                 </div>
               )}
             </>
           )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="col-span-full">
                <label className="block text-sm font-medium text-app-accent mb-1">Forma de Venta</label>
                <select
                  disabled={!canEditUnitType}
                  className={`w-full border border-app-border rounded-xl px-4 py-3 focus:outline-none transition-all ${!canEditUnitType ? 'bg-app-bg/50 text-app-text-muted cursor-not-allowed' : 'bg-app-bg text-app-text focus:ring-2 focus:ring-app-accent/50'}`}
                  value={form.unit_type}
                  onChange={(e) => setForm({ ...form, unit_type: e.target.value })}
                >
                  <option value="UNIT">Por Unidad / Pieza (1, 2, 3)</option>
                  <option value="WEIGHT">A Granel / Fracciones (Kg, Lts, Mts)</option>
                </select>
              </div>

             {!form.is_consignment && (
               <div>
                 <label className="block flex justify-between text-sm font-medium text-app-text-muted mb-1">
                     Stock {form.unit_type === "WEIGHT" ? "(Cantidad ej. 1.5)" : "(Unidades)"}
                 </label>
                 <input
                   required
                   type="number"
                   step={form.unit_type === "WEIGHT" ? "0.001" : "1"}
                   disabled={!canEditStock}
                   className={`w-full border rounded-xl px-4 py-3 focus:outline-none transition-all ${!canEditStock ? 'bg-app-bg/30 border-rose-500/20 text-app-text-muted cursor-not-allowed' : 'bg-app-bg border-app-border text-app-text focus:ring-2 focus:ring-app-accent/50'}`}
                   placeholder={form.unit_type === "WEIGHT" ? "Ej. 25.500" : "Ej. 50"}
                   value={form.stock}
                   onChange={(e) => setForm({ ...form, stock: e.target.value })}
                 />
               </div>
             )}
              <div>
                <label className="block text-sm font-medium text-app-text-muted mb-1">Estado</label>
                <select
                  className="w-full bg-app-bg border border-app-border rounded-xl px-4 py-3 text-app-text focus:outline-none transition-all"
                  value={form.is_active ? "yes" : "no"}
                  onChange={(e) => setForm({ ...form, is_active: e.target.value === "yes" })}
                >
                  <option value="yes">Activo (Venta)</option>
                  <option value="no">Inactivo (Pausado)</option>
                </select>
              </div>

              <div className="col-span-full">
                <button
                  type="button"
                  onClick={() => setForm({ ...form, is_consignment: !form.is_consignment })}
                  className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border transition-all ${form.is_consignment ? 'bg-amber-500/10 border-amber-500/40 text-amber-400' : 'bg-app-bg border-app-border text-app-text-muted'}`}
                >
                  <div className="text-left">
                    <p className="text-sm font-medium">Producto de Consignación</p>
                    <p className="text-xs opacity-70">No descuenta inventario al vender</p>
                  </div>
                  <div className={`w-10 h-6 rounded-full transition-all flex items-center px-1 ${form.is_consignment ? 'bg-amber-500 justify-end' : 'bg-app-border justify-start'}`}>
                    <div className="w-4 h-4 rounded-full bg-white shadow" />
                  </div>
                </button>
              </div>

              <div className="col-span-full">
                <button
                  type="button"
                  onClick={() => setForm({ ...form, has_variants: !form.has_variants })}
                  className={`w-full flex items-center justify-between px-4 py-3 rounded-xl border transition-all ${form.has_variants ? 'bg-violet-500/10 border-violet-500/40 text-violet-400' : 'bg-app-bg border-app-border text-app-text-muted'}`}
                >
                  <div className="text-left">
                    <p className="text-sm font-medium">¿Producto con variantes?</p>
                    <p className="text-xs opacity-70">Talla, Color u otros atributos</p>
                  </div>
                  <div className={`w-10 h-6 rounded-full transition-all flex items-center px-1 ${form.has_variants ? 'bg-violet-500 justify-end' : 'bg-app-border justify-start'}`}>
                    <div className="w-4 h-4 rounded-full bg-white shadow" />
                  </div>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ── Fotos ── */}
      <ProductImagesManager
        productId={activeProductId}
        canEdit={canManageImages}
        attributesVersion={attributes.map(a => a.values.map(v => v.id + v.value).join(",")).join("|")}
        pending={pendingImages}
        onPendingChange={setPendingImages}
      />

      {/* ── Panel de Variantes ── */}
      {showVariantPanel && (
        <div className={productJustCreated ? "" : "mt-8 border-t border-app-border pt-6"}>

          {/* Toggle colapsable (solo en edición normal) */}
          {!productJustCreated && (
            <button
              type="button"
              onClick={() => {
                if (!showVariants) fetchVariantData(activeProductId!);
                else setShowVariants(false);
              }}
              className="flex items-center gap-3 w-full text-left group"
            >
              <div className="p-2 bg-violet-500/10 text-violet-400 rounded-lg group-hover:bg-violet-500/20 transition-colors">
                <Layers size={18} />
              </div>
              <div className="flex-1">
                <p className="font-bold text-app-text text-sm">Variantes del producto</p>
                <p className="text-xs text-app-text-muted">Talla, Color u otros atributos</p>
              </div>
              {showVariants ? <ChevronUp size={16} className="text-app-text-muted" /> : <ChevronDown size={16} className="text-app-text-muted" />}
            </button>
          )}

          {(showVariants || productJustCreated) && (
            <div className={`space-y-6 ${productJustCreated ? "" : "mt-4"}`}>

              {/* ── Atributos existentes ── */}
              {attributes.length > 0 && (
                <div className="space-y-2">
                  {attributes.map(attr => (
                    <AttributeCard
                      key={attr.id}
                      attr={attr}
                      productId={activeProductId!}
                      onDelete={() => handleDeleteAttribute(attr.id)}
                      onValueAdded={() => fetchVariantData(activeProductId!)}
                    />
                  ))}
                </div>
              )}

              {/* ── Plantillas de atributos ── */}
              <div className="bg-app-bg border border-app-border rounded-xl overflow-hidden">
                <button
                  type="button"
                  onClick={() => { setShowTemplates(v => !v); if (!showTemplates) fetchTemplates(); }}
                  className="w-full flex items-center justify-between px-4 py-3 text-xs font-black uppercase tracking-widest text-app-text-muted hover:text-app-text transition-colors"
                >
                  <span>Plantillas predeterminadas</span>
                  <span className="text-[10px] text-violet-400">{showTemplates ? "▲ Ocultar" : "▼ Gestionar"}</span>
                </button>
                {showTemplates && (
                  <div className="border-t border-app-border px-4 pb-4 pt-3 space-y-3">
                    {templates.length === 0 && <p className="text-xs text-app-text-muted">Sin plantillas. Agrega una abajo.</p>}
                    {templates.map(t => (
                      <div key={t.id} className="flex items-center justify-between gap-2 bg-app-card rounded-lg px-3 py-2">
                        <div>
                          <span className="text-sm font-bold text-app-text">{t.name}</span>
                          <span className="ml-2 text-[11px] text-app-text-muted">{t.values.join(", ")}</span>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.delete(`/products/attribute-templates/${t.id}`);
                            fetchTemplates();
                          }}
                          className="text-app-text-muted hover:text-rose-400 transition-colors shrink-0"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    ))}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                      <input
                        type="text" placeholder="Nombre (ej. Talla)"
                        value={newTmplName} onChange={e => setNewTmplName(e.target.value)}
                        className="bg-app-card border border-app-border rounded-lg px-3 py-2 text-sm text-app-text focus:outline-none focus:border-violet-500/50"
                      />
                      <input
                        type="text" placeholder="Valores: 35, 36, 37, 38"
                        value={newTmplValues} onChange={e => setNewTmplValues(e.target.value)}
                        className="bg-app-card border border-app-border rounded-lg px-3 py-2 text-sm text-app-text focus:outline-none focus:border-violet-500/50"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!newTmplName.trim() || !newTmplValues.trim()}
                      onClick={async () => {
                        const vals = newTmplValues.split(",").map(v => v.trim()).filter(Boolean);
                        await api.post("/products/attribute-templates", { name: newTmplName.trim(), values: vals });
                        setNewTmplName(""); setNewTmplValues("");
                        fetchTemplates();
                        toast.success("Plantilla guardada");
                      }}
                      className="flex items-center gap-2 px-4 py-2 bg-violet-500/10 hover:bg-violet-500/20 text-violet-400 rounded-lg text-sm font-bold transition-colors border border-violet-500/20 disabled:opacity-40"
                    >
                      <Plus size={13} /> Guardar plantilla
                    </button>
                  </div>
                )}
              </div>

              {/* ── Agregar atributo ── */}
              <div className="bg-app-bg border border-app-border rounded-xl p-4 space-y-3">
                <p className="text-xs font-black uppercase tracking-widest text-app-text-muted">Agregar atributo</p>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text" placeholder="Nombre (ej. Talla)"
                    value={newAttrName} onChange={e => setNewAttrName(e.target.value)}
                    className="bg-app-card border border-app-border rounded-lg px-3 py-2 text-sm text-app-text focus:outline-none focus:border-violet-500/50"
                  />
                  <input
                    type="text" placeholder="Valores: S, M, L, XL"
                    value={newAttrValues} onChange={e => setNewAttrValues(e.target.value)}
                    onKeyDown={e => e.key === "Enter" && (e.preventDefault(), handleAddAttribute())}
                    className="bg-app-card border border-app-border rounded-lg px-3 py-2 text-sm text-app-text focus:outline-none focus:border-violet-500/50"
                  />
                </div>
                <button
                  type="button" onClick={handleAddAttribute}
                  disabled={addingAttr || !newAttrName.trim() || !newAttrValues.trim()}
                  className="flex items-center gap-2 px-4 py-2 bg-violet-500/10 hover:bg-violet-500/20 text-violet-400 rounded-lg text-sm font-bold transition-colors border border-violet-500/20 disabled:opacity-40"
                >
                  {addingAttr ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                  Agregar atributo
                </button>
              </div>

              {/* ── Botón generar variantes ── */}
              {attributes.length > 0 && (
                <button
                  type="button"
                  onClick={handleGenerateVariants}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-violet-600 hover:bg-violet-500 text-white rounded-xl font-black text-sm transition-colors shadow-lg shadow-violet-900/30"
                >
                  <Sparkles size={16} />
                  Generar variantes automáticamente
                  <span className="text-violet-300 text-xs font-normal">
                    ({attributes.reduce((acc, a) => acc * a.values.length, 1)} combinaciones)
                  </span>
                </button>
              )}

              {/* ── Lista editable de variantes pendientes ── */}
              {pendingVariants.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-black uppercase tracking-widest text-violet-400">
                      Variantes generadas — edita y confirma
                    </p>
                    <button
                      type="button"
                      onClick={() => setPendingVariants([])}
                      className="text-xs text-app-text-muted hover:text-rose-400 transition-colors"
                    >
                      Cancelar
                    </button>
                  </div>

                  {/* Cabecera */}
                  <div className="grid grid-cols-12 gap-2 px-2 text-[10px] font-bold text-app-text-muted uppercase">
                    <span className="col-span-2">Combinación</span>
                    <span className="col-span-2">SKU</span>
                    <span className="col-span-2">Cód. barras</span>
                    <span className="col-span-2 text-center">Costo</span>
                    <span className="col-span-2 text-center">Venta</span>
                    <span className="col-span-1 text-center">Stock</span>
                    <span className="col-span-1" />
                  </div>

                  {pendingVariants.map((v, idx) => (
                    <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-app-bg border border-violet-500/20 rounded-xl px-3 py-2">
                      <div className="col-span-2">
                        <p className="text-xs font-bold text-violet-300">{v.label}</p>
                      </div>
                      <div className="col-span-2">
                        <input
                          type="text" value={v.sku}
                          onChange={e => updatePending(idx, "sku", e.target.value)}
                          className="w-full bg-app-card border border-app-border rounded-lg px-2 py-1.5 text-xs font-mono text-app-accent focus:outline-none focus:border-violet-500/50"
                        />
                      </div>
                      <div className="col-span-2">
                        <input
                          type="text" value={v.barcode} placeholder="Opcional"
                          onChange={e => updatePending(idx, "barcode", e.target.value)}
                          className="w-full bg-app-card border border-app-border rounded-lg px-2 py-1.5 text-xs font-mono text-app-text placeholder-app-text-muted/40 focus:outline-none focus:border-violet-500/50"
                        />
                      </div>
                      <div className="col-span-2">
                        <input
                          type="number" value={v.cost_price}
                          onChange={e => updatePending(idx, "cost_price", e.target.value)}
                          className="w-full bg-app-card border border-app-border rounded-lg px-2 py-1.5 text-xs text-app-text text-center focus:outline-none focus:border-violet-500/50"
                        />
                      </div>
                      <div className="col-span-2">
                        <input
                          type="number" value={v.sale_price}
                          onChange={e => updatePending(idx, "sale_price", e.target.value)}
                          className="w-full bg-app-card border border-emerald-500/20 rounded-lg px-2 py-1.5 text-xs text-emerald-400 font-bold text-center focus:outline-none focus:border-emerald-500/50"
                        />
                      </div>
                      <div className="col-span-1">
                        <input
                          type="number" value={v.stock} placeholder="0"
                          onChange={e => updatePending(idx, "stock", e.target.value)}
                          className="w-full bg-app-card border border-app-border rounded-lg px-2 py-1.5 text-xs text-app-text text-center focus:outline-none focus:border-violet-500/50"
                        />
                      </div>
                      <div className="col-span-1 flex justify-end">
                        <button type="button" onClick={() => removePending(idx)} className="text-app-text-muted hover:text-rose-400 transition-colors">
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  ))}

                  <label className="flex items-center gap-2 cursor-pointer select-none py-1">
                    <input
                      type="checkbox"
                      checked={addToQueue}
                      onChange={e => setAddToQueue(e.target.checked)}
                      className="w-4 h-4 accent-violet-500 rounded"
                    />
                    <span className="text-xs text-app-text-muted font-medium">Agregar a cola de impresión</span>
                  </label>

                  <button
                    type="button"
                    onClick={handleSavePendingVariants}
                    disabled={savingPending || pendingVariants.length === 0}
                    className="w-full flex items-center justify-center gap-2 py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-black text-sm transition-colors shadow-lg shadow-emerald-900/20 disabled:opacity-40"
                  >
                    {savingPending ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                    Confirmar {pendingVariants.length} variante{pendingVariants.length !== 1 ? "s" : ""}
                  </button>
                </div>
              )}

              {/* ── Variantes ya guardadas ── */}
              {variants.length > 0 && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs font-black uppercase tracking-widest text-app-text-muted">Variantes guardadas ({variants.length})</p>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm("¿Actualizar el SKU y código de barras de todas las variantes al formato corto de impresión?")) return;
                        try {
                          const res = await api.post(`/products/${activeProductId}/migrate-variant-skus`);
                          toast.success(`${res.data.updated} variante(s) actualizadas`);
                          fetchVariantData(activeProductId!);
                        } catch { toast.error("Error al migrar SKUs"); }
                      }}
                      className="text-[10px] font-bold text-amber-400 hover:text-amber-300 border border-amber-500/30 rounded-lg px-2 py-1 transition-colors"
                    >
                      Generar códigos cortos
                    </button>
                  </div>
                  {variants.map(v => (
                    <div key={v.id} className="flex items-center justify-between bg-app-bg border border-app-border rounded-xl px-4 py-3">
                      <div>
                        <div className="flex flex-wrap gap-1 mb-1">
                          {v.values.map((x, i) => (
                            <span key={i} className="px-1.5 py-0.5 bg-violet-500/10 text-violet-400 text-[10px] font-bold rounded">
                              {x.attribute_value.attribute.name}: {x.attribute_value.value}
                            </span>
                          ))}
                        </div>
                        <span className="font-mono text-app-accent text-xs">{v.sku}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <div className="text-right">
                          {canEditVariantStock ? (
                            <div className="flex items-center gap-1 mb-1 justify-end">
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                defaultValue={v.cost_price ?? 0}
                                title="Precio de costo"
                                onKeyDown={blurOnEnter}
                                onBlur={(e) => saveVariantNumber(e.currentTarget, v, "cost_price")}
                                className="w-16 bg-app-bg border border-app-border rounded-lg px-1.5 py-0.5 text-[11px] text-center text-app-text-muted focus:outline-none focus:border-app-accent/50"
                              />
                              <span className="text-app-text-muted text-xs">/</span>
                              <input
                                type="number"
                                min="0"
                                step="0.01"
                                defaultValue={v.sale_price ?? 0}
                                title="Precio de venta"
                                onKeyDown={blurOnEnter}
                                onBlur={(e) => saveVariantNumber(e.currentTarget, v, "sale_price")}
                                className="w-16 bg-app-bg border border-app-border rounded-lg px-1.5 py-0.5 text-[11px] text-center text-emerald-400 font-bold focus:outline-none focus:border-app-accent/50"
                              />
                            </div>
                          ) : (
                            <p className="text-emerald-400 font-black text-sm">${Number(v.sale_price).toLocaleString()}</p>
                          )}
                          {canEditVariantStock ? (
                            <input
                              type="number"
                              min="0"
                              step="1"
                              defaultValue={v.stock[0]?.quantity ?? 0}
                              onKeyDown={blurOnEnter}
                              onBlur={(e) => saveVariantNumber(e.currentTarget, v, "stock")}
                              className="w-16 bg-app-bg border border-app-border rounded-lg px-2 py-0.5 text-xs text-center text-app-text focus:outline-none focus:border-app-accent/50"
                            />
                          ) : (
                            <p className="text-app-text-muted text-[10px]">{v.stock[0]?.quantity ?? 0} un. stock</p>
                          )}
                        </div>
                        <input
                          type="text"
                          defaultValue={v.barcode ?? ""}
                          placeholder="Cód. barras"
                          onBlur={async (e) => {
                            const val = e.target.value.trim();
                            if (val === (v.barcode ?? "")) return;
                            try {
                              await api.put(`/products/${activeProductId}/variants/${v.id}`, { barcode: val || null });
                              setVariants(prev => prev.map(x => x.id === v.id ? { ...x, barcode: val || null } : x));
                              toast.success("Código de barras guardado");
                            } catch { toast.error("Error al guardar código de barras"); }
                          }}
                          className="w-32 bg-app-bg border border-app-border rounded-lg px-2 py-1 text-xs font-mono text-app-text placeholder-app-text-muted/40 focus:outline-none focus:border-app-accent/50"
                        />
                        <button type="button" onClick={() => handleDeleteVariant(v.id)} className="text-app-text-muted hover:text-rose-400 transition-colors">
                          <X size={16} />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ── Botones ── */}
      <div className="mt-8 pt-6 border-t border-app-border flex justify-end gap-4">
        {onCancel && !productJustCreated && (
          <button
            type="button" onClick={onCancel}
            className="px-6 py-3 rounded-xl border border-app-border text-app-text-muted hover:bg-app-accent/5 hover:text-app-text transition-all font-medium"
          >
            Cancelar
          </button>
        )}

        {productJustCreated ? (
          <button
            type="button"
            onClick={() => { if (onSaveSuccess) onSaveSuccess(activeProductId ? { id: activeProductId, name: form.name, sku: form.sku, sale_price: Number(form.sale_price), has_variants: true, fromPurchaseStocks: fromPurchase ? purchaseStocksSnapshot : undefined } : undefined); }}
            className="px-6 py-3 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white shadow-lg shadow-emerald-500/20 transition-all font-semibold flex items-center gap-2"
          >
            <CheckCircle2 size={18} />
            Finalizar
          </button>
        ) : (
          <button
            type="submit" disabled={isLoading}
            className="px-6 py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-blue-600 hover:from-cyan-500 hover:to-blue-500 text-white shadow-lg shadow-cyan-500/20 transition-all font-semibold flex items-center gap-2"
          >
            {isLoading && <Loader2 size={18} className="animate-spin" />}
            {isEdit ? "Guardar Cambios" : form.has_variants ? "Guardar y agregar variantes" : "Guardar Producto"}
          </button>
        )}
      </div>

    </form>

    {showScanner && (
      <BarcodeScannerModal
        onScan={(code) => { setForm(f => ({ ...f, barcode: code })); setShowScanner(false); }}
        onClose={() => setShowScanner(false)}
      />
    )}
    </>
  );
}
