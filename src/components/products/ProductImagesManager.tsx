import { useEffect, useRef, useState } from "react";
import { ImagePlus, Camera, Star, Trash2, ChevronLeft, ChevronRight, Loader2, Images } from "lucide-react";
import { api } from "../../api/axios";
import { toast } from "../../lib/toast";
import { compressImage } from "../../lib/imageCompress";
import type { PendingImage, ProductImage } from "../../lib/productImages";


interface ValueOption { id: string; label: string; }

interface Props {
  /** null mientras el producto no se ha guardado: las fotos quedan pendientes */
  productId: string | null;
  canEdit: boolean;
  /** Cambia cuando se agregan/renombran atributos, para recargar la lista de colores */
  attributesVersion?: string | number;
  pending?: PendingImage[];
  onPendingChange?: (images: PendingImage[]) => void;
}

const MAX_IMAGES = 15;

/** Los colores suelen llamarse "Color"; si el producto no tiene, se ofrecen todos los valores */
function buildValueOptions(attributes: { id: string; name: string; values: { id: string; value: string }[] }[]): ValueOption[] {
  const colorAttrs = attributes.filter(a => /colou?r/i.test(a.name));
  const source = colorAttrs.length ? colorAttrs : attributes;
  const showAttrName = source.length > 1;
  return source.flatMap(a => a.values.map(v => ({ id: v.id, label: showAttrName ? `${a.name}: ${v.value}` : v.value })));
}

export default function ProductImagesManager({ productId, canEdit, attributesVersion = 0, pending = [], onPendingChange }: Props) {
  const [images, setImages] = useState<ProductImage[]>([]);
  const [valueOptions, setValueOptions] = useState<ValueOption[]>([]);
  const [loading, setLoading] = useState(false);
  const [uploading, setUploading] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);

  const isPending = !productId;

  const load = async () => {
    if (!productId) return;
    setLoading(true);
    await refresh();
    setLoading(false);
  };

  /**
   * Recarga sin el indicador de carga. Solo se usa al abrir el producto y para
   * resincronizar si un cambio falla: lo normal es actualizar la lista en pantalla
   * al instante y guardar por detrás, sin volver a descargar todas las fotos.
   */
  const refresh = async () => {
    if (!productId) return;
    try {
      const [imgRes, attrRes] = await Promise.all([
        api.get(`/products/${productId}/images`),
        api.get(`/products/${productId}/attributes`),
      ]);
      setImages(imgRes.data);
      setValueOptions(buildValueOptions(attrRes.data));
    } catch {
      toast.error("No se pudieron cargar las fotos");
    }
  };

  useEffect(() => { load(); }, [productId, attributesVersion]);

  const total = isPending ? pending.length : images.length;

  const handleFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    const list = Array.from(files).slice(0, Math.max(0, MAX_IMAGES - total));
    if (list.length < files.length) toast.warning(`Máximo ${MAX_IMAGES} fotos por producto`);

    if (isPending) {
      const added: PendingImage[] = [];
      for (const f of list) {
        try { added.push({ ...(await compressImage(f)), key: Math.random().toString(36).slice(2) }); }
        catch (e: any) { toast.error(e.message || "No se pudo leer la imagen"); }
      }
      onPendingChange?.([...pending, ...added]);
      return;
    }

    setUploading(list.length);
    for (const f of list) {
      try {
        const c = await compressImage(f);
        const res = await api.post(`/products/${productId}/images`, { data: c.base64, content_type: c.contentType });
        setImages(prev => [...prev, res.data]);
      } catch (e: any) {
        toast.error(e.response?.data?.message || e.message || "No se pudo subir la foto");
      } finally {
        setUploading(n => n - 1);
      }
    }
  };

  /** Cambia el color de una foto: se ve al instante y, si el servidor falla, vuelve atrás */
  const setImageValue = async (id: string, attribute_value_id: string | null) => {
    const before = images;
    setImages(prev => prev.map(i => i.id === id ? { ...i, attribute_value_id } : i));
    try {
      await api.patch(`/products/${productId}/images/${id}`, { attribute_value_id });
    } catch (e: any) {
      setImages(before);
      toast.error(e.response?.data?.message || "No se pudo cambiar el color de la foto");
    }
  };

  /** La portada va primero; las demás conservan su orden (igual que lo devuelve el servidor) */
  const setCover = async (id: string) => {
    const before = images;
    setImages(prev => {
      const cover = prev.find(i => i.id === id);
      if (!cover) return prev;
      return [{ ...cover, is_cover: true }, ...prev.filter(i => i.id !== id).map(i => ({ ...i, is_cover: false }))];
    });
    try {
      await api.patch(`/products/${productId}/images/${id}`, { is_cover: true });
    } catch (e: any) {
      setImages(before);
      toast.error(e.response?.data?.message || "No se pudo cambiar la portada");
    }
  };

  const removeImage = async (id: string) => {
    if (!confirm("¿Eliminar esta foto?")) return;
    const before = images;
    // Si se borra la portada, la siguiente pasa a serlo (el servidor hace lo mismo)
    setImages(prev => prev.filter(i => i.id !== id).map((i, idx) => idx === 0 && !prev.some(p => p.id !== id && p.is_cover) ? { ...i, is_cover: true } : i));
    try {
      await api.delete(`/products/${productId}/images/${id}`);
    } catch (e: any) {
      setImages(before);
      toast.error(e.response?.data?.message || "No se pudo eliminar la foto");
    }
  };

  const move = async (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= images.length) return;
    const next = [...images];
    [next[index], next[target]] = [next[target], next[index]];
    setImages(next);
    try {
      await api.patch(`/products/${productId}/images/reorder`, { ids: next.map(i => i.id) });
    } catch {
      toast.error("No se pudo cambiar el orden");
      refresh();
    }
  };

  const items = isPending
    ? pending.map((p, i) => ({ key: p.key, url: p.previewUrl, is_cover: i === 0, attribute_value_id: null as string | null, id: p.key }))
    : images.map(i => ({ key: i.id, ...i }));

  return (
    <div className="mt-8 border-t border-app-border pt-6">
      <div className="flex items-center gap-3 mb-4">
        <div className="p-2 bg-pink-500/10 text-pink-400 rounded-lg"><Images size={18} /></div>
        <div className="flex-1">
          <p className="font-bold text-app-text text-sm">Fotos del producto</p>
          <p className="text-xs text-app-text-muted">
            La primera es la portada. Asigna un color a una foto y se usará para todas las tallas de ese color.
          </p>
        </div>
        <span className="text-[10px] font-black text-app-text-muted uppercase tracking-widest">{total}/{MAX_IMAGES}</span>
      </div>

      {loading ? (
        <div className="flex justify-center py-6"><Loader2 className="animate-spin text-app-text-muted" size={20} /></div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
          {items.map((img, index) => (
            <div key={img.key} className={`relative rounded-xl overflow-hidden border bg-app-card ${img.is_cover ? 'border-amber-400/60' : 'border-app-border'}`}>
              <div className="aspect-square bg-white">
                <img src={img.url} alt="" loading="lazy" className="w-full h-full object-contain" />
              </div>

              {img.is_cover && (
                <span className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded-full bg-amber-400 text-black text-[9px] font-black uppercase tracking-widest">Portada</span>
              )}

              {canEdit && (
                <div className="p-2 space-y-2">
                  {!isPending && valueOptions.length > 0 && (
                    <select
                      value={img.attribute_value_id ?? ""}
                      onChange={e => setImageValue(img.id, e.target.value || null)}
                      className="w-full bg-app-bg border border-app-border rounded-lg px-2 py-1 text-[11px] text-app-text focus:outline-none"
                    >
                      <option value="">Foto general</option>
                      {valueOptions.map(o => <option key={o.id} value={o.id}>{o.label}</option>)}
                    </select>
                  )}
                  <div className="flex items-center justify-between">
                    {!isPending ? (
                      <div className="flex gap-1">
                        <button type="button" title="Mover a la izquierda" disabled={index === 0} onClick={() => move(index, -1)}
                          className="p-1 rounded-md text-app-text-muted hover:text-app-text disabled:opacity-30"><ChevronLeft size={14} /></button>
                        <button type="button" title="Mover a la derecha" disabled={index === items.length - 1} onClick={() => move(index, 1)}
                          className="p-1 rounded-md text-app-text-muted hover:text-app-text disabled:opacity-30"><ChevronRight size={14} /></button>
                        {!img.is_cover && (
                          <button type="button" title="Usar como portada" onClick={() => setCover(img.id)}
                            className="p-1 rounded-md text-app-text-muted hover:text-amber-400"><Star size={14} /></button>
                        )}
                      </div>
                    ) : <span />}
                    <button type="button" title="Eliminar"
                      onClick={() => isPending ? onPendingChange?.(pending.filter(p => p.key !== img.key)) : removeImage(img.id)}
                      className="p-1 rounded-md text-app-text-muted hover:text-rose-400"><Trash2 size={14} /></button>
                  </div>
                </div>
              )}
            </div>
          ))}

          {Array.from({ length: uploading }).map((_, i) => (
            <div key={`up-${i}`} className="aspect-square rounded-xl border border-dashed border-app-border flex items-center justify-center">
              <Loader2 className="animate-spin text-app-text-muted" size={20} />
            </div>
          ))}

          {canEdit && total < MAX_IMAGES && (
            <div className="aspect-square rounded-xl border border-dashed border-app-border flex flex-col items-stretch justify-center gap-2 p-3">
              <button type="button" onClick={() => fileInput.current?.click()}
                className="flex items-center justify-center gap-2 py-2 rounded-lg bg-pink-500/10 text-pink-400 hover:bg-pink-500/20 text-xs font-bold transition-colors">
                <ImagePlus size={14} /> Subir fotos
              </button>
              <button type="button" onClick={() => cameraInput.current?.click()}
                className="flex items-center justify-center gap-2 py-2 rounded-lg bg-app-card border border-app-border text-app-text-muted hover:text-app-text text-xs font-bold transition-colors">
                <Camera size={14} /> Tomar foto
              </button>
            </div>
          )}
        </div>
      )}

      {isPending && pending.length > 0 && (
        <p className="text-[11px] text-app-text-muted mt-3">Las fotos se subirán al guardar el producto. Podrás asignar colores después.</p>
      )}

      <input ref={fileInput} type="file" accept="image/*" multiple hidden
        onChange={e => { handleFiles(e.target.files); e.target.value = ""; }} />
      <input ref={cameraInput} type="file" accept="image/*" capture="environment" hidden
        onChange={e => { handleFiles(e.target.files); e.target.value = ""; }} />
    </div>
  );
}
