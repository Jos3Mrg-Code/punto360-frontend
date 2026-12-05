import { useMemo, useState } from "react";
import { BookOpen, Loader2, X } from "lucide-react";
import { api } from "../../api/axios";
import { toast } from "../../lib/toast";
import { generateCatalogPdf, type RawProduct } from "../../lib/catalogPdf";

interface Props {
  products: RawProduct[];
  categories: string[];
  initialCategory?: string;
  onClose: () => void;
}

function Toggle({ label, hint, value, onChange }: { label: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button type="button" onClick={() => onChange(!value)}
      className="w-full flex items-center justify-between gap-4 bg-app-card border border-app-border rounded-2xl px-4 py-3 text-left">
      <div>
        <p className="text-sm font-bold text-app-text">{label}</p>
        <p className="text-[11px] text-app-text-muted">{hint}</p>
      </div>
      <span className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${value ? 'bg-pink-500' : 'bg-app-border'}`}>
        <span className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white transition-transform ${value ? 'translate-x-5' : 'translate-x-0'}`} />
      </span>
    </button>
  );
}

export default function CatalogModal({ products, categories, initialCategory = "", onClose }: Props) {
  const [category, setCategory] = useState(initialCategory);
  const [title, setTitle] = useState("Catálogo");
  const [columns, setColumns] = useState<2 | 3>(2);
  const [onlyInStock, setOnlyInStock] = useState(true);
  const [onlyPublished, setOnlyPublished] = useState(false);
  const [showPrices, setShowPrices] = useState(true);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);

  const selected = useMemo(() => products.filter(p =>
    p.is_active !== false
    && (!category || p.categories?.name === category)
    && (!onlyPublished || p.is_published)
  ), [products, category, onlyPublished]);

  const withPhoto = selected.filter(p => p.product_images?.length).length;

  const generate = async () => {
    setBusy(true);
    setProgress(null);
    try {
      const info = await api.get("/companies/receipt-info").then(r => r.data).catch(() => ({}));
      await generateCatalogPdf(selected, info, { showPrices, onlyInStock, title, columns }, (done, total) => setProgress({ done, total }));
      toast.success("Catálogo generado");
      onClose();
    } catch (e: any) {
      toast.error(e.message || "No se pudo generar el catálogo");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex justify-center items-center p-4">
      <div className="absolute inset-0 bg-black/60 backdrop-blur-md" onClick={() => !busy && onClose()} />
      <div className="relative w-full max-w-md bg-app-bg rounded-3xl shadow-2xl border border-app-border p-6">
        <button onClick={onClose} disabled={busy} className="absolute top-4 right-4 p-2 text-app-text-muted hover:text-app-text rounded-lg">
          <X size={18} />
        </button>
        <div className="w-14 h-14 rounded-2xl bg-pink-500/10 text-pink-400 flex items-center justify-center mb-4">
          <BookOpen size={28} />
        </div>
        <h2 className="text-xl font-black text-app-text tracking-tight">Catálogo en PDF</h2>
        <p className="text-xs text-app-text-muted mb-5">Cada color con su propia foto, sus tallas y su precio.</p>

        <label className="block text-[10px] font-black uppercase text-app-text-muted tracking-widest mb-2">Título</label>
        <input value={title} onChange={e => setTitle(e.target.value)} maxLength={40} placeholder="Catálogo de ofertas"
          className="w-full bg-app-card border border-app-border rounded-2xl px-4 py-3 text-sm text-app-text mb-4 focus:outline-none" />

        <label className="block text-[10px] font-black uppercase text-app-text-muted tracking-widest mb-2">Categoría</label>
        <select value={category} onChange={e => setCategory(e.target.value)}
          className="w-full bg-app-card border border-app-border rounded-2xl px-4 py-3 text-sm text-app-text mb-4 focus:outline-none">
          <option value="">Todas las categorías</option>
          {categories.map(c => <option key={c} value={c}>{c}</option>)}
        </select>

        <label className="block text-[10px] font-black uppercase text-app-text-muted tracking-widest mb-2">Fotos por fila</label>
        <div className="grid grid-cols-2 gap-2 mb-4">
          {([2, 3] as const).map(c => (
            <button key={c} type="button" onClick={() => setColumns(c)}
              className={`py-2.5 rounded-xl border text-xs font-bold transition-colors ${columns === c ? 'bg-pink-500/15 border-pink-500/50 text-pink-400' : 'bg-app-card border-app-border text-app-text-muted'}`}>
              {c === 2 ? "2 · fotos grandes" : "3 · compacto"}
            </button>
          ))}
        </div>

        <div className="space-y-2 mb-5">
          <Toggle label="Solo con stock" hint="Oculta productos agotados y las tallas sin unidades" value={onlyInStock} onChange={setOnlyInStock} />
          <Toggle label="Solo publicados en web" hint="Los mismos productos que ve la tienda en línea" value={onlyPublished} onChange={setOnlyPublished} />
          <Toggle label="Mostrar precios" hint="Apágalo para enviar el catálogo sin precios" value={showPrices} onChange={setShowPrices} />
        </div>

        <p className="text-[11px] text-app-text-muted mb-4">
          {selected.length} productos seleccionados · {withPhoto} con foto
          {onlyInStock && " · los agotados se omiten al generar"}
        </p>

        <button onClick={generate} disabled={busy || !selected.length}
          className="w-full py-4 rounded-xl bg-pink-500 hover:bg-pink-600 disabled:opacity-50 text-white font-black uppercase text-[11px] tracking-widest flex items-center justify-center gap-2 transition-colors">
          {busy && <Loader2 size={16} className="animate-spin" />}
          {busy
            ? progress ? `Cargando fotos ${progress.done}/${progress.total}` : "Generando…"
            : "Generar PDF"}
        </button>
      </div>
    </div>
  );
}
