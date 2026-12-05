import { jsPDF } from "jspdf";

/* ──────────────────────────────────────────────────────────────────────────
 * Catalogo PDF de productos (completo o ficha individual), generado en el
 * navegador con jsPDF a partir de la respuesta de GET /products.
 *
 * Estilo "lookbook": fondo calido, titulo manuscrito, fotos con marco blanco
 * tipo polaroid y una etiqueta blanca superpuesta con nombre, detalle y precio.
 *
 * Cada color que tenga su propia foto es una tarjeta independiente; los
 * colores sin foto se agrupan en una tarjeta con la portada del producto.
 * ────────────────────────────────────────────────────────────────────────── */

interface RawAttrValue { id: string; value: string; position?: number; attribute?: { name: string; position?: number } }
interface RawVariant {
  id: string; sku: string; sale_price: number | string; is_active?: boolean;
  stock?: { quantity: number | string }[];
  values?: { attribute_value: RawAttrValue }[];
}
export interface RawProduct {
  id: string; name: string; sku: string; sale_price: number | string;
  is_active?: boolean; is_published?: boolean; has_variants?: boolean;
  categories?: { name: string } | null;
  stock?: { quantity: number | string }[];
  product_images?: { id: string; url: string; attribute_value_id: string | null; is_cover: boolean }[];
  product_variants?: RawVariant[];
}

export interface CompanyInfo {
  company_name?: string | null;
  document_number?: string | null;
  address?: string | null;
  phone?: string | null;
}

export interface CatalogOptions {
  showPrices: boolean;
  onlyInStock: boolean;
  /** Titulo manuscrito de la primera pagina */
  title?: string;
  /** Fotos por fila: 2 (grandes) o 3 (compacto) */
  columns?: 2 | 3;
}

/** Una tarjeta del catalogo: un producto, o un color de un producto */
interface Card {
  title: string;
  detail: string[];
  priceMin: number;
  priceMax: number;
  imageUrl?: string;
  category: string;
  sortKey: string;
}

const isColorAttr = (name?: string) => !!name && /colou?r/i.test(name);
const sumStock = (rows?: { quantity: number | string }[]) => (rows ?? []).reduce((a, s) => a + Number(s.quantity || 0), 0);
const money = (v: number) => "$" + Math.round(v).toLocaleString("es-CO");
const cap = (s: string) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;

/* ── Datos ────────────────────────────────────────────────────────────────── */

interface ColorGroup {
  label: string;
  valueId?: string;
  position: number;
  sizeAttr: string;
  sizes: { label: string; key: number[]; inStock: boolean }[];
  prices: number[];
}

function groupVariants(p: RawProduct, onlyInStock: boolean): ColorGroup[] {
  const variants = (p.product_variants ?? []).filter(v => v.is_active !== false);
  const usable = onlyInStock ? variants.filter(v => sumStock(v.stock) > 0) : variants;
  const groups = new Map<string, ColorGroup>();
  for (const v of usable) {
    const vals = (v.values ?? []).map(x => x.attribute_value);
    const color = vals.find(a => isColorAttr(a.attribute?.name));
    const others = vals
      .filter(a => a !== color)
      .sort((a, b) => (a.attribute?.position ?? 0) - (b.attribute?.position ?? 0));
    const key = color?.id ?? "_";
    if (!groups.has(key)) {
      groups.set(key, {
        label: color?.value ?? "",
        valueId: color?.id,
        position: color?.position ?? 0,
        sizeAttr: [...new Set(others.map(o => o.attribute?.name).filter(Boolean))].join(" / "),
        sizes: [],
        prices: [],
      });
    }
    const g = groups.get(key)!;
    g.prices.push(Number(v.sale_price) || 0);
    const label = others.map(o => o.value).join(" / ");
    const inStock = sumStock(v.stock) > 0;
    const existing = g.sizes.find(s => s.label === label);
    if (existing) existing.inStock ||= inStock;
    else if (label) g.sizes.push({ label, key: others.map(o => o.position ?? 0), inStock });
  }
  return [...groups.values()]
    .sort((a, b) => a.position - b.position)
    .map(g => ({
      ...g,
      sizes: g.sizes.sort((a, b) => {
        for (let i = 0; i < Math.max(a.key.length, b.key.length); i++) {
          const d = (a.key[i] ?? 0) - (b.key[i] ?? 0);
          if (d) return d;
        }
        return a.label.localeCompare(b.label, "es", { numeric: true });
      }),
    }));
}

/**
 * Con markSoldOut solo se listan las tallas con unidades, y un color sin
 * ninguna queda como "Agotado" (la ficha muestra todos los colores).
 */
function sizesText(g: ColorGroup, markSoldOut = false) {
  const sizes = markSoldOut ? g.sizes.filter(s => s.inStock) : g.sizes;
  if (markSoldOut && g.sizes.length && !sizes.length) return "Agotado";
  return sizes.length ? `${cap(g.sizeAttr || "Opciones")}: ${sizes.map(s => s.label).join("  ")}` : "";
}

function buildCards(p: RawProduct, opts: CatalogOptions, markSoldOut = false): Card[] {
  const images = p.product_images ?? [];
  const cover = images[0]?.url;
  const category = p.categories?.name || "Sin categoría";
  const base = { title: p.name, category, sortKey: p.name.toLowerCase() };

  if (!(p.has_variants && (p.product_variants ?? []).length)) {
    if (opts.onlyInStock && sumStock(p.stock) <= 0) return [];
    const price = Number(p.sale_price) || 0;
    return [{ ...base, detail: [`Ref. ${p.sku}`], priceMin: price, priceMax: price, imageUrl: cover }];
  }

  const groups = groupVariants(p, opts.onlyInStock);
  if (!groups.length) return [];

  const cards: Card[] = [];
  const withoutPhoto: ColorGroup[] = [];
  for (const g of groups) {
    const photo = g.valueId ? images.find(i => i.attribute_value_id === g.valueId)?.url : undefined;
    if (photo && g.label) {
      cards.push({
        ...base,
        sortKey: `${base.sortKey} ${String(g.position).padStart(4, "0")}`,
        detail: [cap(g.label), sizesText(g, markSoldOut)].filter(Boolean),
        priceMin: Math.min(...g.prices),
        priceMax: Math.max(...g.prices),
        imageUrl: photo,
      });
    } else {
      withoutPhoto.push(g);
    }
  }

  if (withoutPhoto.length) {
    const prices = withoutPhoto.flatMap(g => g.prices);
    // Un solo grupo sin color (ej. solo tallas o sabores): se listan sus opciones
    const detail = withoutPhoto.length === 1 && !withoutPhoto[0].label
      ? [sizesText(withoutPhoto[0], markSoldOut)]
      : [withoutPhoto.map(g => {
          const sizes = markSoldOut ? g.sizes.filter(x => x.inStock) : g.sizes;
          if (markSoldOut && g.sizes.length && !sizes.length) return `${cap(g.label)} (agotado)`;
          return cap(g.label) + (sizes.length ? ` (${sizes.map(x => x.label).join(" ")})` : "");
        }).join(" · ")];
    cards.push({
      ...base,
      sortKey: `${base.sortKey} 9999`,
      detail: detail.filter(Boolean),
      priceMin: Math.min(...prices),
      priceMax: Math.max(...prices),
      imageUrl: cover,
    });
  }
  return cards;
}

/* ── Imagenes ─────────────────────────────────────────────────────────────── */

interface LoadedImage { canvas: HTMLCanvasElement; jpeg?: string | null }

function loadImage(url: string, maxPx: number): Promise<LoadedImage | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      const scale = Math.min(1, maxPx / Math.max(img.naturalWidth, img.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) return resolve(null);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve({ canvas });
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function loadAll(urls: (string | undefined)[], maxPx: number, onProgress?: (done: number, total: number) => void) {
  const unique = [...new Set(urls.filter((u): u is string => !!u))];
  const result = new Map<string, LoadedImage | null>();
  let done = 0;
  const queue = [...unique];
  const worker = async () => {
    while (queue.length) {
      const url = queue.shift()!;
      result.set(url, await loadImage(url, maxPx));
      onProgress?.(++done, unique.length);
    }
  };
  await Promise.all(Array.from({ length: Math.min(6, unique.length) }, worker));
  return result;
}

/** La foto completa en JPEG (se calcula una vez por imagen) */
function fullJpeg(img: LoadedImage): string | null {
  if (img.jpeg === undefined) {
    try { img.jpeg = img.canvas.toDataURL("image/jpeg", 0.82); } catch { img.jpeg = null; }
  }
  return img.jpeg;
}

/**
 * Titulo manuscrito: jsPDF solo trae fuentes basicas, asi que se dibuja con
 * una fuente script del sistema en un canvas y se inserta como imagen.
 */
function scriptTitle(text: string, color: string): { data: string; ratio: number } | null {
  const font = `"Snell Roundhand", "Segoe Script", "Brush Script MT", "Dancing Script", "Apple Chancery", cursive`;
  const size = 160;
  const measure = document.createElement("canvas").getContext("2d");
  if (!measure) return null;
  measure.font = `${size}px ${font}`;
  const w = Math.ceil(measure.measureText(text).width) + size;
  const h = Math.ceil(size * 1.6);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.font = `${size}px ${font}`;
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.textAlign = "center";
  ctx.fillText(text, w / 2, h / 2);
  return { data: canvas.toDataURL("image/png"), ratio: w / h };
}

/* ── Estilo ───────────────────────────────────────────────────────────────── */

const PAGE_W = 210;
const PAGE_H = 297;
const BG: [number, number, number] = [234, 230, 224];
const INK: [number, number, number] = [88, 86, 82];
const SOFT: [number, number, number] = [128, 124, 118];
const LINE: [number, number, number] = [196, 191, 184];
const TITLE_HEX = "#6e6a64";

type Doc = jsPDF & { GState: new (o: { opacity: number }) => unknown; setGState: (g: unknown) => jsPDF };

function withOpacity(doc: jsPDF, opacity: number, draw: () => void) {
  const d = doc as Doc;
  d.setGState(new d.GState({ opacity }));
  draw();
  d.setGState(new d.GState({ opacity: 1 }));
}

function paintPage(doc: jsPDF) {
  doc.setFillColor(...BG);
  doc.rect(0, 0, PAGE_W, PAGE_H, "F");
  // Esquinas decorativas en linea fina
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.35);
  doc.line(PAGE_W - 14, PAGE_H - 40, PAGE_W - 14, PAGE_H - 14);
  doc.line(PAGE_W - 40, PAGE_H - 14, PAGE_W - 14, PAGE_H - 14);
  doc.line(14, 14, 14, 40);
  doc.line(14, 14, 40, 14);
}

function priceText(c: Card) {
  return c.priceMin === c.priceMax ? money(c.priceMin) : `DESDE ${money(c.priceMin)}`;
}

const BOX_RATIO = 1.12;     // alto maximo del marco / ancho (fotos verticales de celular caben enteras)
const LABEL_GAP = 3.5;      // espacio entre la foto y la etiqueta (mm)

function labelHeight(showPrices: boolean) { return showPrices ? 24 : 18; }
function cardHeight(w: number, showPrices: boolean) { return w * BOX_RATIO + LABEL_GAP + labelHeight(showPrices); }

function drawCard(doc: jsPDF, card: Card, imgs: Map<string, LoadedImage | null>, x: number, y: number, w: number, showPrices: boolean) {
  const boxH = w * BOX_RATIO;
  const inset = 2.6;

  // La foto va completa (sin recorte): el marco se ajusta a su proporcion
  // dentro de la caja y se apoya abajo, para que las etiquetas de una fila queden alineadas.
  const img = card.imageUrl ? imgs.get(card.imageUrl) : null;
  const data = img ? fullJpeg(img) : null;
  const maxW = w - inset * 2, maxH = boxH - inset * 2;
  let pw = maxW, ph = maxH;
  if (data && img) {
    const aspect = img.canvas.width / img.canvas.height;
    if (aspect > maxW / maxH) { pw = maxW; ph = maxW / aspect; } else { ph = maxH; pw = maxH * aspect; }
  }
  const fw = pw + inset * 2, fh = ph + inset * 2;
  const fx = x + (w - fw) / 2, fy = y + boxH - fh;

  // Marco blanco con sombra suave
  withOpacity(doc, 0.1, () => { doc.setFillColor(0, 0, 0); doc.rect(fx + 0.8, fy + 1.2, fw, fh, "F"); });
  doc.setFillColor(255, 255, 255);
  doc.rect(fx, fy, fw, fh, "F");

  if (data) {
    doc.addImage(data, "JPEG", fx + inset, fy + inset, pw, ph, undefined, "FAST");
  } else {
    doc.setFillColor(242, 239, 235);
    doc.rect(fx + inset, fy + inset, pw, ph, "F");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...SOFT);
    doc.text("Sin foto", x + w / 2, fy + inset + ph / 2, { align: "center" });
  }

  // Etiqueta blanca debajo de la foto, del mismo ancho que el marco
  const lw = Math.max(fw, w * 0.7);
  const lh = labelHeight(showPrices);
  const lx = x + (w - lw) / 2;
  const ly = y + boxH + LABEL_GAP;
  withOpacity(doc, 0.1, () => { doc.setFillColor(0, 0, 0); doc.roundedRect(lx + 0.3, ly + 1.2, lw, lh, 3.2, 3.2, "F"); });
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(lx, ly, lw, lh, 3.2, 3.2, "F");

  const cx = lx + lw / 2;
  const tw = lw - 7;
  let ty = ly + 5.2;

  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.4);
  doc.setTextColor(...INK);
  const title: string[] = doc.splitTextToSize(card.title.toUpperCase(), tw);
  const titleLines = title.slice(0, 2);
  if (title.length > 2) titleLines[1] = titleLines[1].replace(/\s*\S*$/, "") + "…";
  doc.text(titleLines, cx, ty, { align: "center", lineHeightFactor: 1.15 });
  ty += titleLines.length * 3.5 + 0.6;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.9);
  doc.setTextColor(...SOFT);
  const detail: string[] = card.detail.flatMap(d => doc.splitTextToSize(d, tw) as string[]);
  const maxDetail = titleLines.length > 1 ? 1 : 2;
  const shown = detail.slice(0, maxDetail);
  if (detail.length > maxDetail) shown[maxDetail - 1] = shown[maxDetail - 1].replace(/\s*\S*$/, "") + " …";
  doc.text(shown, cx, ty, { align: "center", lineHeightFactor: 1.2 });

  if (showPrices) {
    const sepY = ly + lh - 7.6;
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.3);
    doc.line(lx, sepY, lx + lw, sepY);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.8);
    doc.setTextColor(...INK);
    doc.text(priceText(card), cx, ly + lh - 3.1, { align: "center" });
  }
}

function spacedWidth(doc: jsPDF, text: string, space: number) {
  return doc.getTextWidth(text) + text.length * space;
}

function sectionHeading(doc: jsPDF, text: string, y: number) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(...SOFT);
  const label = text.toUpperCase();
  const tw = spacedWidth(doc, label, 1.2);
  doc.setCharSpace(1.2);
  doc.text(label, PAGE_W / 2 - tw / 2, y);
  doc.setCharSpace(0);
  doc.setDrawColor(...LINE);
  doc.setLineWidth(0.3);
  doc.line(30, y - 1.3, PAGE_W / 2 - tw / 2 - 5, y - 1.3);
  doc.line(PAGE_W / 2 + tw / 2 + 5, y - 1.3, PAGE_W - 30, y - 1.3);
}

function drawTitleBlock(doc: jsPDF, title: string, subtitle: string, y: number) {
  const t = scriptTitle(title, TITLE_HEX);
  let h: number;
  if (t) {
    // Alto ~30mm, sin pasarse del ancho util
    let tw = 30 * t.ratio, th = 30;
    if (tw > PAGE_W - 40) { tw = PAGE_W - 40; th = tw / t.ratio; }
    doc.addImage(t.data, "PNG", (PAGE_W - tw) / 2, y, tw, th);
    h = th;
  } else {
    doc.setFont("times", "italic");
    doc.setFontSize(34);
    doc.setTextColor(...INK);
    doc.text(title, PAGE_W / 2, y + 18, { align: "center" });
    h = 26;
  }
  if (subtitle) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(...SOFT);
    const label = subtitle.toUpperCase();
    const tw = spacedWidth(doc, label, 1.5);
    doc.setCharSpace(1.5);
    doc.text(label, PAGE_W / 2 - tw / 2, y + h + 1);
    doc.setCharSpace(0);
    h += 6;
  }
  return h;
}

function drawFooters(doc: jsPDF, company: CompanyInfo) {
  const total = doc.getNumberOfPages();
  const parts = [company.company_name, company.phone && `Tel. ${company.phone}`, company.address].filter(Boolean).join("   ·   ");
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7);
    doc.setTextColor(...SOFT);
    if (parts) doc.text(parts, PAGE_W / 2, PAGE_H - 8, { align: "center" });
    if (total > 1) doc.text(`${i} / ${total}`, PAGE_W - 22, PAGE_H - 8, { align: "right" });
  }
}

function fileSafe(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "catalogo";
}

/* ── Catalogo completo ────────────────────────────────────────────────────── */

export async function generateCatalogPdf(
  products: RawProduct[],
  company: CompanyInfo,
  opts: CatalogOptions,
  onProgress?: (done: number, total: number) => void,
) {
  const cards = products.filter(p => p.is_active !== false).flatMap(p => buildCards(p, opts));
  if (!cards.length) throw new Error("No hay productos que cumplan los filtros");

  const imgs = await loadAll(cards.map(c => c.imageUrl), 900, onProgress);

  const byCat = new Map<string, Card[]>();
  for (const c of cards) {
    if (!byCat.has(c.category)) byCat.set(c.category, []);
    byCat.get(c.category)!.push(c);
  }
  const cats = [...byCat.keys()].sort((a, b) =>
    a === "Sin categoría" ? 1 : b === "Sin categoría" ? -1 : a.localeCompare(b, "es"));

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  paintPage(doc);

  const cols = opts.columns === 3 ? 3 : 2;
  const marginX = cols === 3 ? 18 : 26, gapX = cols === 3 ? 8 : 12, gapY = 9;
  const w = (PAGE_W - marginX * 2 - gapX * (cols - 1)) / cols;
  const ch = cardHeight(w, opts.showPrices);
  const headingH = 11;
  const top = 18, bottom = PAGE_H - 16;

  let y = 16 + drawTitleBlock(doc, opts.title?.trim() || "Catálogo", company.company_name || "", 16) + 8;

  const newPage = () => { doc.addPage(); paintPage(doc); y = top; };

  for (const cat of cats) {
    const list = byCat.get(cat)!.sort((a, b) => a.sortKey.localeCompare(b.sortKey, "es", { numeric: true }));
    // El encabezado nunca queda solo al final de una hoja
    if (y + headingH + ch > bottom) newPage();
    if (cats.length > 1) { sectionHeading(doc, cat, y + 4); y += headingH; }
    for (let i = 0; i < list.length; i += cols) {
      if (y + ch > bottom) {
        newPage();
        if (cats.length > 1) { sectionHeading(doc, `${cat} (cont.)`, y + 4); y += headingH; }
      }
      const row = list.slice(i, i + cols);
      // Una fila incompleta va centrada
      const startX = (PAGE_W - (row.length * w + (row.length - 1) * gapX)) / 2;
      row.forEach((c, k) => drawCard(doc, c, imgs, startX + k * (w + gapX), y, w, opts.showPrices));
      y += ch + gapY;
    }
  }

  drawFooters(doc, company);
  doc.save(`catalogo-${fileSafe(company.company_name || "productos")}.pdf`);
}

/* ── Ficha individual ─────────────────────────────────────────────────────── */

export async function generateProductSheetPdf(product: RawProduct, company: CompanyInfo) {
  // Todos los colores: cada uno con sus tallas disponibles, o "Agotado"
  let cards = buildCards(product, { showPrices: true, onlyInStock: false }, true);
  if (!cards.length) throw new Error("No se pudo preparar el producto");
  // El nombre ya va en el titulo de la hoja: cada tarjeta de color se rotula con el color
  cards = cards.map(c => c.detail.length > 1 ? { ...c, title: c.detail[0], detail: c.detail.slice(1) } : c);

  const imgs = await loadAll(cards.map(c => c.imageUrl), 1200);

  const doc = new jsPDF({ unit: "mm", format: "a4" });
  paintPage(doc);

  const min = Math.min(...cards.map(c => c.priceMin));
  const max = Math.max(...cards.map(c => c.priceMax));
  const priceLine = min === max ? money(min) : `Desde ${money(min)}`;

  let y = 16 + drawTitleBlock(doc, cap(product.name.trim().toLowerCase()), `${priceLine}   ·   Ref. ${product.sku}`, 16) + 8;

  // Columnas segun cuantos colores haya, para que la ficha quepa en una hoja
  const n = cards.length;
  // 1 → una grande; 2 → una fila; 3-4 → 2 por fila (2 filas caben); 5+ → 3 por fila
  const cols = n === 1 ? 1 : n <= 4 ? 2 : 3;
  const gapX = cols === 3 ? 8 : 12, gapY = 9;
  const w = cols === 1 ? 110 : n <= 2 ? (PAGE_W - 36 - gapX) / 2 : cols === 2 ? 68 : (PAGE_W - 36 - gapX * 2) / 3;
  const ch = cardHeight(w, true);
  for (let i = 0; i < n; i += cols) {
    if (y + ch > PAGE_H - 16) { doc.addPage(); paintPage(doc); y = 18; }
    const row = cards.slice(i, i + cols);
    const rowW = row.length * w + (row.length - 1) * gapX;
    const startX = (PAGE_W - rowW) / 2;
    row.forEach((c, k) => drawCard(doc, c, imgs, startX + k * (w + gapX), y, w, true));
    y += ch + gapY;
  }

  drawFooters(doc, company);
  doc.save(`${fileSafe(product.name)}.pdf`);
}
