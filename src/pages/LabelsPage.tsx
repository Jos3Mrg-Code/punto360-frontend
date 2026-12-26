import { useState, useEffect, useRef, useCallback } from "react";
import { useLocation } from "react-router-dom";
import { api } from "../api/axios";
import JsBarcode from "jsbarcode";
import { Tag, Settings, Printer, Search, Plus, Trash2, Save, CheckCircle2, Wifi, WifiOff, ChevronDown, ExternalLink, Clock, X, PrinterCheck, ZoomIn, ZoomOut, RefreshCw } from "lucide-react";
import { toast } from "../lib/toast";
import { stripAccents, shortVariantCode } from "../utils/skuUtils";

interface LabelConfig {
    labelWidthMm: number;
    labelHeightMm: number;
    columns: number;
    marginMm: number;
    pageWidthMm: number;
    showName: boolean;
    showSku: boolean;
    showPrice: boolean;
    showBarcode: boolean;
    showVariant: boolean;
    printerName: string;
    printMode: "zpl" | "browser";
    /** Lenguaje de la impresora termica. Zebra habla ZPL; TSC, Jaltech y
     *  similares hablan TSPL. Ausente equivale a "zpl" (comportamiento previo). */
    printerLang?: "zpl" | "tspl";
    /** Separacion entre etiquetas del rollo (TSPL: avance entre etiquetas) */
    gapMm?: number;
    /** Gap horizontal entre columnas en TSPL, en mm. 0 = etiquetas pegadas. */
    columnGapMm?: number;
    /** Desplazamiento horizontal de todo el contenido en TSPL (dots). Positivo = hacia la derecha. */
    offsetXDots?: number;
    dpi: 203 | 300;
}

const DEFAULT_CONFIG: LabelConfig = {
    labelWidthMm: 36.1,
    labelHeightMm: 19.1,
    columns: 3,
    marginMm: 1.3,
    pageWidthMm: 110.8,
    showName: true,
    showSku: true,
    showPrice: true,
    showBarcode: true,
    showVariant: true,
    printerName: "",
    printMode: "browser",
    printerLang: "zpl",
    gapMm: 2,
    columnGapMm: 0,
    dpi: 203,
};

const PRESETS = [
    { label: "Bartender", sub: "36×19 mm", w: 36.1, h: 19.1 },
    { label: "Estándar",  sub: "50×30 mm", w: 50,   h: 30   },
    { label: "Rollo",     sub: "62×29 mm", w: 62,   h: 29   },
    { label: "Mini",      sub: "40×25 mm", w: 40,   h: 25   },
    { label: "Grande",    sub: "100×50 mm",w: 100,  h: 50   },
];

interface LabelProduct {
    id: string; name: string; sku: string;
    sale_price: number; barcode?: string | null; quantity: number;
    /** Descripción legible de la variante, ej. "NEGRO / 35". Vacío si el producto no tiene variantes. */
    variant?: string;
}
interface ProductVariant {
    id: string; sku: string; barcode?: string | null;
    sale_price?: number | null; stockCount: number;
    /** Etiqueta legible de los atributos de la variante, ej. "NEGRO / 35" */
    variantLabel?: string;
}
interface Product {
    id: string; name: string; sku: string;
    sale_price: number; barcode?: string | null; stockCount: number;
    has_variants: boolean; variants?: ProductVariant[];
}

const COP = (v: number) =>
    new Intl.NumberFormat("es-CO", { style: "currency", currency: "COP", minimumFractionDigits: 0 }).format(v);

const mmToIn = (mm: number) => mm / 25.4;

// Ordena SKUs agrupando por color (parte alfa al final) y luego por talla (dígitos)
// Ej: F87935PERLAC, F87936PERLAC, F87935PERLAN, F87936PERLAN
function skuSortKey(sku: string): string {
    const m = sku.match(/^([A-Z]+)(\d+)([A-Z].*)$/i);
    if (!m) return sku;
    const digits = m[2]; // ej. "87935"
    const color  = m[3]; // ej. "PERLAC"
    const talla  = digits.slice(-2).padStart(4, "0"); // últimos 2 dígitos = talla
    return `${color}${talla}`; // "PERLAC0035" → agrupa por color primero
}


// ── HTML generator ────────────────────────────────────────────────────────────
// Pre-genera los barcodes en el cliente (JsBarcode ya importado) e incrusta
// el SVG directamente — sin CDN externo ni window.onload async que duplique.
// autoPrint=false → HTML estático para QZ Tray; autoPrint=true → browser print
function buildLabelHtml(products: LabelProduct[], config: LabelConfig, autoPrint = true): string {
    const wIn     = mmToIn(config.labelWidthMm);
    const hIn     = mmToIn(config.labelHeightMm);
    const padIn   = mmToIn(config.marginMm);
    const pageWIn = mmToIn(config.pageWidthMm);
    const bcH = Math.floor(hIn * 72 * 0.52);

    const bcCache = new Map<string, string>();
    const renderBc = (value: string): string => {
        if (bcCache.has(value)) return bcCache.get(value)!;
        const svgEl = document.createElementNS("http://www.w3.org/2000/svg", "svg");
        try {
            JsBarcode(svgEl, value, { format: "CODE128", width: 1, height: bcH, displayValue: false, margin: 0 });
            const s = svgEl as SVGSVGElement;
            const w = s.getAttribute("width") || "200";
            const h = s.getAttribute("height") || String(bcH);
            s.setAttribute("viewBox", `0 0 ${w} ${h}`);
            s.removeAttribute("width");
            s.removeAttribute("height");
            s.setAttribute("style", "width:72%;max-width:72%;height:auto;display:block;margin:0 auto;");
            const out = s.outerHTML;
            bcCache.set(value, out);
            return out;
        } catch { return ""; }
    };

    const rows: LabelProduct[][] = [];
    for (let i = 0; i < products.length; i += config.columns) rows.push(products.slice(i, i + config.columns));

    const body = rows.map(row => `<div class="row">${
        row.map(p => {
            const bv = (p.barcode || p.sku).replace(/[<>&"]/g, c => ({ "<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;" }[c]!));
            const variant = (p.variant || "").replace(/[<>&"]/g, c => ({ "<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;" }[c]!));
            return `<div class="label"><div class="inner">${
                config.showName    ? `<p class="name">${p.name}</p>`  : ""
            }${config.showVariant && variant ? `<p class="variant">${variant}</p>` : ""
            }${config.showBarcode  ? renderBc(bv)                     : ""
            }${config.showSku      ? `<p class="sku">${p.sku}</p>`    : ""
            }${config.showPrice    ? `<p class="price">${COP(p.sale_price)}</p>` : ""
            }</div></div>`;
        }).join("")
    }</div>`).join("");

    const namePt   = Math.max(7,  Math.round(hIn * 72 * 0.12));
    const variantPt = Math.max(6, Math.round(hIn * 72 * 0.09));
    const skuPt    = Math.max(5,  Math.round(hIn * 72 * 0.07));
    const pricePt = Math.max(7,  Math.round(hIn * 72 * 0.11));
    const printScript = autoPrint ? `<script>setTimeout(function(){window.print();},300);</script>` : "";

    return `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>Etiquetas</title>
<style>
*{margin:0;padding:0;box-sizing:border-box;}
@page{size:${pageWIn}in ${hIn}in;margin:0;}
html,body{margin:0;padding:0;background:white;font-family:Arial,sans-serif;width:${pageWIn}in;}
.row{display:flex;width:${pageWIn}in;height:${hIn}in;page-break-after:always;}
.row:last-child{page-break-after:avoid;}
.label{display:table;width:${wIn}in;height:${hIn}in;overflow:hidden;}
.inner{display:table-cell;vertical-align:middle;text-align:center;padding:${padIn}in;}
.name{font-size:${namePt}pt;font-weight:bold;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-transform:uppercase;display:block;}
.variant{font-size:${variantPt}pt;font-weight:bold;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-transform:uppercase;display:block;}
.sku{font-size:${skuPt}pt;color:#333;font-weight:bold;display:block;}
.price{font-size:${pricePt}pt;font-weight:bold;display:block;}
</style></head><body>${body}${printScript}</body></html>`;
}

// ── QZ Tray helpers (dynamic import para no crashear el módulo) ───────────────
async function getQZ() {
    const mod = await import("qz-tray");
    return (mod.default ?? mod) as any;
}

async function connectQZ(qz: any): Promise<void> {
    if (qz.websocket.isActive()) return;

    qz.security.setCertificatePromise((resolve: any, reject: any) =>
        api.post("/qz/certificate")
            .then((r: any) => resolve(r.data.certificate))
            .catch(reject)
    );

    // Debe coincidir con el algoritmo del backend (qz-sign.service.ts);
    // QZ Tray asume SHA1 si no se indica y rechaza la firma.
    qz.security.setSignatureAlgorithm("SHA512");
    qz.security.setSignaturePromise((toSign: string) => (resolve: any, reject: any) =>
        api.post("/qz/sign", { request: toSign })
            .then((r: any) => resolve(r.data.signature))
            .catch(reject)
    );

    await Promise.race([
        qz.websocket.connect({ retries: 0, delay: 0 }),
        new Promise((_, reject) =>
            setTimeout(() => reject(new Error("QZ Tray no responde. Verifica que esté instalado y corriendo.")), 7000)
        ),
    ]);
}

async function listPrinters(): Promise<string[]> {
    const qz = await getQZ();
    await connectQZ(qz);
    const result = await qz.printers.find();
    return Array.isArray(result) ? result : [result as string];
}

function buildZPL(products: LabelProduct[], config: LabelConfig): string {
    const DPI    = config.dpi ?? 203;
    const dots   = (mm: number) => Math.round(mm * DPI / 25.4);

    const labelW = dots(config.labelWidthMm);    // 289 @ 36.1mm 203dpi
    const labelH = dots(config.labelHeightMm);   // 153 @ 19.1mm 203dpi
    const cols   = config.columns;
    const totalW = labelW * cols;

    // Margin only for text fields; barcode spans full column for max width
    const margin  = Math.max(4, dots(config.marginMm));
    const innerW  = labelW - margin * 2;
    const gap     = 3;
    const vMargin = 5;

    // Font heights scaled to label height, capped so text never dominates the barcode
    const nameH  = Math.max(18, Math.min(Math.round(labelH * 0.14), 24));
    const nameW  = Math.max(14, Math.round(nameH * 0.85));
    const varH   = Math.max(15, Math.min(Math.round(labelH * 0.12), 20));
    const varW   = Math.max(12, Math.round(varH * 0.85));
    const priceH = Math.max(18, Math.min(Math.round(labelH * 0.16), 26));
    const priceW = Math.max(14, Math.round(priceH * 0.85));
    const skuH   = Math.max(13, Math.min(Math.round(labelH * 0.11), 17));
    const skuW   = Math.max(11, Math.round(skuH * 0.85));

    const nameSlot  = config.showName    ? nameH  + gap : 0;
    const skuSlot   = config.showSku     ? skuH   + gap : 0;
    const priceSlot = config.showPrice   ? priceH + gap : 0;
    const hasVariant = (p: LabelProduct) => config.showVariant && !!(p.variant && p.variant.trim());
    const varSlot   = varH + gap;

    // Barcode bars get whatever vertical space remains after text rows
    const bcHFor = (p: LabelProduct) => config.showBarcode
        ? Math.max(30, labelH - vMargin * 2 - nameSlot - (hasVariant(p) ? varSlot : 0) - skuSlot - priceSlot)
        : 0;

    // Code128B data modules: start(11) + N×char(11) + check(11) + stop(13) = N×11 + 35
    // BY1 (1 dot/module = 0.125 mm @ 203 dpi): a 10-char code = 145 dots → fits with quiet zones
    // BY2 (0.25 mm/module): a 10-char code = 290 dots ≥ labelW(289) → no room for quiet zones
    // Quiet zone mínima: 51 dots ≈ 6.4 mm (estándar Code128 exige ≥ 6.35 mm)
    const QZ        = Math.round(6.35 * DPI / 25.4);   // ~51 dots
    const bcDots    = (data: string) => data.length * 11 + 35;  // BY1 → 1 dot/module
    const vOffset   = 20;  // desplazamiento vertical global; necesario para alinear con el gap sensor

    const rows: LabelProduct[][] = [];
    for (let i = 0; i < products.length; i += cols) rows.push(products.slice(i, i + cols));

    let zpl = "";

    for (const row of rows) {
        // One ^XA…^XZ per label row; ^PW activates full printhead width for all columns
        zpl += `^XA^LH0,0^LT${vOffset}^PW${totalW}^LL${labelH}^CI28`;

        for (let c = 0; c < row.length; c++) {
            const p    = row[c];
            const colX = labelW * c;
            const bv   = stripAccents(p.barcode || p.sku)
                .replace(/[^A-Za-z0-9\-\. \$\/\+\%]/g, "").trim();
            let y = vMargin;

            // 1. Nombre — ^FB centra en innerW, trunca a 22 chars (ZPL maneja overflow internamente)
            if (config.showName) {
                const name = stripAccents(p.name).substring(0, 22).toUpperCase();
                zpl += `^FO${colX + margin},${y}^A0N,${nameH},${nameW}^FB${innerW},1,0,C^FD${name}^FS`;
                y += nameSlot;
            }

            // 1b. Variante — ej. "NEGRO / 35"
            if (hasVariant(p)) {
                const variant = stripAccents(p.variant!).substring(0, 24).toUpperCase();
                zpl += `^FO${colX + margin},${y}^A0N,${varH},${varW}^FB${innerW},1,0,C^FD${variant}^FS`;
                y += varSlot;
            }

            // 2. Código de barras — BY1, centrado garantizando QZ ≥ 51 dots cada lado
            if (config.showBarcode && bv) {
                const bcH = bcHFor(p);
                const bw  = bcDots(bv);
                const bcX = colX + Math.max(QZ, Math.floor((labelW - bw) / 2));
                zpl += `^FO${bcX},${y}^BY1,2,${bcH}^BCN,,N,N^FD${bv}^FS`;
                y += bcH + gap;
            }

            // 3. HRI (texto del código) — campo separado para control total del layout
            if (config.showSku) {
                const skuText = bv || p.sku;
                zpl += `^FO${colX + margin},${y}^A0N,${skuH},${skuW}^FB${innerW},1,0,C^FD${skuText}^FS`;
                y += skuSlot;
            }

            // 4. Precio
            if (config.showPrice) {
                const price = COP(p.sale_price).replace(/\s/g, "");
                zpl += `^FO${colX + margin},${y}^A0N,${priceH},${priceW}^FB${innerW},1,0,C^FD${price}^FS`;
            }
        }

        zpl += "^XZ";
    }
    return zpl;
}


/**
 * Genera TSPL para impresoras TSC, Jaltech y compatibles.
 * TSPL para impresoras Jaltech/TSC.
 *
 * Diferencia clave con ZPL: SIZE declara el tamaño de UNA etiqueta física,
 * no el ancho total del rollo. Si se declara SIZE = anchoEtiqueta × columnas,
 * la impresora interpreta que la etiqueta mide ese ancho y el contenido queda
 * comprimido o recortado.
 *
 * El rollo multi-columna posiciona las etiquetas físicamente: el sistema solo
 * necesita emitir una etiqueta por producto con PRINT 1,1 y la impresora avanza
 * al siguiente espacio del rollo. La configuración de columnas no aplica en TSPL.
 */
function buildTSPL(products: LabelProduct[], config: LabelConfig): string {
    const DPI  = config.dpi ?? 203;
    const dots = (mm: number) => Math.round(mm * DPI / 25.4);

    const labelW  = dots(config.labelWidthMm);
    const labelH  = dots(config.labelHeightMm);
    const cols    = config.columns;
    const colGap  = dots(config.columnGapMm ?? 0);
    const offsetX = config.offsetXDots ?? 0;

    const margin  = Math.max(4, dots(config.marginMm));
    const gap     = 3;
    const vMargin = 4;

    // Fuente "0": 8×12 dots por caracter, solo multiplicadores enteros
    const BASE_W = 8, BASE_H = 12;
    const mulFor = (alto: number) => Math.max(1, Math.round(alto / BASE_H));

    // Nombre siempre en mul=1 (texto pequeño) para que quepan 2 renglones con nombres largos
    const nameMul  = 1;
    const priceMul = mulFor(Math.max(18, Math.min(Math.round(labelH * 0.16), 26)));
    const skuMul   = mulFor(Math.max(13, Math.min(Math.round(labelH * 0.11), 17)));

    const variantMul = 1;
    const hOf = (mul: number) => BASE_H * mul;
    const skuSlot   = config.showSku   ? hOf(skuMul)   + gap : 0;
    const priceSlot = config.showPrice ? hOf(priceMul) + gap : 0;

    // Con mul=1: ~33 chars por línea en etiqueta de 36mm
    const charsPerLine = Math.max(8, Math.floor((labelW - 2 * margin) / (BASE_W * nameMul)));

    // Word-wrap: divide en palabras y corta al máximo de renglones
    const wrapWords = (text: string, maxChars: number, maxLines: number): string[] => {
        const words = text.split(" ");
        const lines: string[] = [];
        let current = "";
        for (const word of words) {
            const test = current ? `${current} ${word}` : word;
            if (test.length <= maxChars) {
                current = test;
            } else {
                if (current) lines.push(current);
                if (lines.length >= maxLines - 1) { current = ""; break; }
                current = word.substring(0, maxChars);
            }
        }
        if (current && lines.length < maxLines) lines.push(current);
        return lines;
    };

    // Code128 zona muda mínima: 6.35mm a cada lado
    const QZ     = Math.round(6.35 * DPI / 25.4);
    const bcDots = (data: string) => data.length * 11 + 35;

    // Centrado dentro de la columna indicada por colX
    const centerX = (colX: number, texto: string, mul: number) => {
        const ancho = texto.length * BASE_W * mul;
        return colX + Math.max(margin, Math.floor((labelW - ancho) / 2));
    };

    const esc = (t: string) => t.replace(/"/g, "'");

    // SIZE = ancho total del papel para que todas las columnas queden en un solo bloque.
    // Igual que ^PW en ZPL: la impresora imprime toda la fila de una vez.
    const paperWidthMm = config.pageWidthMm > 0
        ? config.pageWidthMm
        : config.labelWidthMm * cols;

    const header = [
        `SIZE ${paperWidthMm.toFixed(1)} mm,${config.labelHeightMm.toFixed(1)} mm`,
        `GAP ${(config.gapMm ?? 2).toFixed(1)} mm,0 mm`,
        "DIRECTION 0",
    ].join("\n") + "\n";

    // Agrupar productos en filas igual que ZPL
    const rows: LabelProduct[][] = [];
    for (let i = 0; i < products.length; i += cols) rows.push(products.slice(i, i + cols));

    let out = header;

    for (const row of rows) {
        out += "CLS\n";

        for (let c = 0; c < row.length; c++) {
            const p    = row[c];
            const colX = (labelW + colGap) * c + offsetX;
            const bv   = stripAccents(p.barcode || p.sku)
                .replace(/[^A-Za-z0-9\-\. \$\/\+\%]/g, "").trim();

            const nameLines = config.showName
                ? wrapWords(stripAccents(p.name).toUpperCase(), charsPerLine, 2)
                : [];
            const nameSlot = nameLines.length * (hOf(nameMul) + gap);
            const showVariant = config.showVariant && !!(p.variant && p.variant.trim());
            const variantText = showVariant
                ? stripAccents(p.variant!).toUpperCase().slice(0, charsPerLine)
                : "";
            const variantSlot = showVariant ? hOf(variantMul) + gap : 0;
            const bcH = config.showBarcode
                ? Math.max(25, Math.min(55, labelH - vMargin * 2 - nameSlot - variantSlot - skuSlot - priceSlot))
                : 0;

            // Centrado vertical: calcular altura total del contenido y arrancar desde el centro
            const totalContentH = nameSlot + variantSlot + (config.showBarcode && bv ? bcH + gap : 0) + skuSlot + priceSlot;
            let y = Math.max(vMargin, Math.floor((labelH - totalContentH) / 2));

            if (config.showName) {
                for (const line of nameLines) {
                    out += `TEXT ${centerX(colX, line, nameMul)},${y},"0",0,${nameMul},${nameMul},"${esc(line)}"\n`;
                    y += hOf(nameMul) + gap;
                }
            }

            if (showVariant) {
                out += `TEXT ${centerX(colX, variantText, variantMul)},${y},"0",0,${variantMul},${variantMul},"${esc(variantText)}"\n`;
                y += variantSlot;
            }

            if (config.showBarcode && bv) {
                const bw  = bcDots(bv);
                const bcX = colX + Math.max(QZ, Math.floor((labelW - bw) / 2));
                out += `BARCODE ${bcX},${y},"128",${bcH},0,0,1,2,"${esc(bv)}"\n`;
                y += bcH + gap;
            }

            if (config.showSku) {
                const skuText = bv || p.sku;
                out += `TEXT ${centerX(colX, skuText, skuMul)},${y},"0",0,${skuMul},${skuMul},"${esc(skuText)}"\n`;
                y += skuSlot;
            }

            if (config.showPrice) {
                const price = COP(p.sale_price).replace(/\s/g, "");
                out += `TEXT ${centerX(colX, price, priceMul)},${y},"0",0,${priceMul},${priceMul},"${esc(price)}"\n`;
            }
        }

        // Una fila completa = un PRINT; el rollo avanza al siguiente grupo de etiquetas
        out += "PRINT 1,1\n";
    }

    return out;
}

/** Elige el lenguaje segun la impresora configurada; sin ajuste guardado usa ZPL */
function buildLabelCode(products: LabelProduct[], config: LabelConfig): string {
    return config.printerLang === "tspl"
        ? buildTSPL(products, config)
        : buildZPL(products, config);
}

async function printZplViaQZ(printerName: string, zpl: string): Promise<void> {
    const qz = await getQZ();
    await connectQZ(qz);
    // En macOS/Linux, CUPS detecta el ZPL/TSPL como texto y lo imprime literal;
    // forceRaw lo envia directo, sin driver. QZ Tray no lo soporta en Windows,
    // donde se conserva la configuracion por defecto.
    const isWindows = /Windows/i.test(navigator.userAgent);
    const cfg = isWindows
        ? qz.configs.create(printerName)
        : qz.configs.create(printerName, { forceRaw: true });
    await qz.print(cfg, [{ type: "raw", format: "plain", data: zpl }]);
}

// ── Components ────────────────────────────────────────────────────────────────
function BarcodePreview({ value, height = 18 }: { value: string; height?: number }) {
    const ref = useRef<SVGSVGElement>(null);
    useEffect(() => {
        if (!ref.current || !value) return;
        try { JsBarcode(ref.current, value, { format: "CODE128", width: 1, height, displayValue: false, margin: 0 }); }
        catch { /* skip */ }
    }, [value, height]);
    return <svg ref={ref} style={{ maxWidth: "100%", height: "auto" }} />;
}

function LabelCard({ product, config, scale = 3 }: { product: LabelProduct; config: LabelConfig; scale?: number }) {
    const w = config.labelWidthMm * scale;
    const h = config.labelHeightMm * scale;
    const pad = config.marginMm * scale;
    const bv = product.barcode || product.sku;
    return (
        <div style={{ width: w, height: h, padding: pad, boxSizing: "border-box" }}
            className="bg-white border border-gray-300 flex flex-col items-center justify-start overflow-hidden shrink-0 gap-0.5">
            {config.showName && <p style={{ fontSize: Math.max(6, h * 0.08), margin: 0, fontWeight: "bold", textAlign: "center", lineHeight: 1.1, maxWidth: "100%", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis" }}>{product.name}</p>}
            {config.showVariant && product.variant && <p style={{ fontSize: Math.max(6, h * 0.07), margin: 0, fontWeight: "bold", textAlign: "center", lineHeight: 1.1, maxWidth: "100%", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", textTransform: "uppercase" }}>{product.variant}</p>}
            {config.showBarcode && <div style={{ maxWidth: "100%", lineHeight: 0, flex: 1 }}><BarcodePreview value={bv} height={Math.floor(h * 0.42)} /></div>}
            {config.showSku && <p style={{ fontSize: Math.max(5, h * 0.065), margin: 0, color: "#333", textAlign: "center", fontWeight: "bold" }}>{product.sku}</p>}
            {config.showPrice && <p style={{ fontSize: Math.max(7, h * 0.09), margin: 0, fontWeight: "bold", textAlign: "center" }}>{COP(product.sale_price)}</p>}
        </div>
    );
}

function ZoomControls({ zoom, onIn, onOut, onReset }: { zoom: number; onIn: () => void; onOut: () => void; onReset: () => void }) {
    const btn = "p-1.5 rounded-lg border border-app-border text-app-text-muted hover:text-app-text hover:border-violet-500/40 transition-colors disabled:opacity-40 disabled:cursor-not-allowed";
    return (
        <div className="flex items-center gap-1.5">
            <button onClick={onOut} disabled={zoom <= 0.5} className={btn} title="Alejar"><ZoomOut size={14} /></button>
            <button onClick={onReset} className="text-xs font-bold text-app-text-muted hover:text-app-text w-12 text-center tabular-nums" title="Restablecer zoom">
                {Math.round(zoom * 100)}%
            </button>
            <button onClick={onIn} disabled={zoom >= 4} className={btn} title="Acercar"><ZoomIn size={14} /></button>
            <button onClick={onReset} className={btn} title="Restablecer zoom"><RefreshCw size={13} /></button>
        </div>
    );
}

// ── Main page ─────────────────────────────────────────────────────────────────
export default function LabelsPage() {
    const location = useLocation();
    const [tab, setTab] = useState<"print" | "config">("print");

    const [config, setConfig] = useState<LabelConfig>(() => {
        try {
            const s = localStorage.getItem("labelConfig2");
            return s ? { ...DEFAULT_CONFIG, ...JSON.parse(s) } : DEFAULT_CONFIG;
        } catch { return DEFAULT_CONFIG; }
    });

    const [saved, setSaved] = useState(false);

    // Zoom de la vista previa (multiplica la escala base de la etiqueta)
    const [previewZoom, setPreviewZoom] = useState(1);
    const ZOOM_MIN = 0.5, ZOOM_MAX = 4, ZOOM_STEP = 0.25;
    const zoomIn    = () => setPreviewZoom(z => Math.min(ZOOM_MAX, +(z + ZOOM_STEP).toFixed(2)));
    const zoomOut   = () => setPreviewZoom(z => Math.max(ZOOM_MIN, +(z - ZOOM_STEP).toFixed(2)));
    const zoomReset = () => setPreviewZoom(1);

    const setCfg = useCallback(<K extends keyof LabelConfig>(key: K, value: LabelConfig[K]) =>
        setConfig(prev => ({ ...prev, [key]: value })), []);

    const saveConfig = () => {
        localStorage.setItem("labelConfig2", JSON.stringify(config));
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
        toast.success("Configuración guardada");
    };

    const restoreDefaults = () => {
        setConfig(DEFAULT_CONFIG);
        localStorage.setItem("labelConfig2", JSON.stringify(DEFAULT_CONFIG));
        toast.success("Valores restaurados");
    };

    const [customW, setCustomW] = useState(String(config.labelWidthMm));
    const [customH, setCustomH] = useState(String(config.labelHeightMm));
    const [customPage, setCustomPage] = useState(String(config.pageWidthMm));
    const [customMargin, setCustomMargin] = useState(String(config.marginMm));
    const [isCustomSize, setIsCustomSize] = useState(false);

    const applyPreset = (w: number, h: number) => {
        setConfig(prev => ({ ...prev, labelWidthMm: w, labelHeightMm: h }));
        setCustomW(String(w));
        setCustomH(String(h));
        setIsCustomSize(false);
    };

    const applyCustomSize = () => {
        const w = parseFloat(customW);
        const h = parseFloat(customH);
        if (!isNaN(w) && w > 0) setCfg("labelWidthMm", w);
        if (!isNaN(h) && h > 0) setCfg("labelHeightMm", h);
    };

    // ── QZ Tray state ──────────────────────────────────────────────────────────
    const [qzStatus, setQzStatus] = useState<"idle" | "connecting" | "connected" | "error">("idle");
    const [availablePrinters, setAvailablePrinters] = useState<string[]>([]);
    const [showPrinterDropdown, setShowPrinterDropdown] = useState(false);

    const detectPrinters = async (silent = false) => {
        setQzStatus("connecting");
        try {
            const printers = await listPrinters();
            setAvailablePrinters(printers);
            setQzStatus("connected");
            if (printers.length > 0 && !config.printerName) {
                setCfg("printerName", printers[0]);
            }
            if (!silent) toast.success(`${printers.length} impresora${printers.length !== 1 ? "s" : ""} detectada${printers.length !== 1 ? "s" : ""}`);
        } catch {
            setQzStatus("error");
            if (!silent) toast.error("No se pudo conectar a QZ Tray");
        }
    };

    // Auto-conectar al cargar si el modo es térmico — evita tener que pulsar
    // "Detectar" en cada recarga de página
    useEffect(() => {
        if (config.printMode === "zpl") detectPrinters(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // ── Print Queue ───────────────────────────────────────────────────────────
    interface QueueItem { id: string; label: string; sku: string; quantity: number; sale_price: number; }
    const [printQueue, setPrintQueue] = useState<QueueItem[]>([]);
    const [queueLoading, setQueueLoading] = useState(false);

    const fetchQueue = useCallback(async () => {
        try { const r = await api.get("/print-queue"); setPrintQueue(r.data); } catch { /* silencioso */ }
    }, []);

    useEffect(() => { fetchQueue(); }, [fetchQueue]);

    const dismissQueueItem = async (id: string) => {
        try { await api.delete(`/print-queue/${id}`); setPrintQueue(q => q.filter(i => i.id !== id)); } catch { toast.error("Error al eliminar"); }
    };

    const clearPrintQueue = async () => {
        try { await api.delete("/print-queue/all"); setPrintQueue([]); } catch { toast.error("Error al limpiar cola"); }
    };

    const printQueueItems = async () => {
        if (printQueue.length === 0) return;
        setQueueLoading(true);
        const items: LabelProduct[] = [...printQueue]
        .sort((a, b) => skuSortKey(a.sku).localeCompare(skuSortKey(b.sku)))
        .map(q => {
            // Buscar en productos cargados para obtener precio actualizado
            let sale_price = Number(q.sale_price) || 0;
            for (const p of allProducts) {
                if (p.has_variants && p.variants) {
                    const v = p.variants.find(v => v.sku === q.sku);
                    if (v) { sale_price = v.sale_price ?? p.sale_price; break; }
                } else if (p.sku === q.sku) {
                    sale_price = p.sale_price; break;
                }
            }
            return { id: q.id, name: q.label, sku: q.sku, sale_price, barcode: null, quantity: q.quantity };
        });
        setLabelProducts(prev => {
            const existingIds = new Set(prev.map(p => p.id));
            return [...prev, ...items.filter(i => !existingIds.has(i.id))];
        });
        await clearPrintQueue();
        setQueueLoading(false);
        toast.success(`${printQueue.length} elemento${printQueue.length !== 1 ? "s" : ""} cargado${printQueue.length !== 1 ? "s" : ""} desde la cola`);
    };

    // ── Products ───────────────────────────────────────────────────────────────
    const [allProducts, setAllProducts] = useState<Product[]>([]);
    const [search, setSearch] = useState("");
    const [showDropdown, setShowDropdown] = useState(false);
    const [labelProducts, setLabelProducts] = useState<LabelProduct[]>([]);

    useEffect(() => {
        api.get("/products").then(res => setAllProducts(res.data.map((p: any) => {
            const variants: ProductVariant[] = (p.product_variants ?? []).map((v: any) => ({
                id: v.id,
                sku: v.sku,
                barcode: v.barcode ?? null,
                sale_price: v.sale_price ? Number(v.sale_price) : null,
                stockCount: (v.stock ?? []).reduce((s: number, x: any) => s + Number(x.quantity), 0),
                variantLabel: (v.values ?? [])
                    .map((x: any) => x?.attribute_value?.value)
                    .filter(Boolean)
                    .join(" / "),
            }));
            const stock = p.has_variants
                ? variants.reduce((s, v) => s + v.stockCount, 0)
                : p.stock?.[0] ? Number(p.stock[0].quantity) : 0;
            return {
                id: p.id, name: p.name, sku: p.sku,
                sale_price: Number(p.sale_price), barcode: p.barcode ?? null,
                stockCount: stock, has_variants: !!p.has_variants,
                variants: p.has_variants ? variants : undefined,
            };
        })));
    }, []);

    useEffect(() => {
        const p = location.state?.product;
        if (!p) return;
        // Esperar a que allProducts esté cargado para expandir variantes
        const match = allProducts.find(ap => ap.id === p.id);
        if (match) {
            setLabelProducts(expandToLabels(match));
        } else {
            setLabelProducts([{ ...p, sale_price: Number(p.sale_price), quantity: Math.max(1, Number(p.quantity) || 1) }]);
        }
        setTab("print");
    }, [allProducts]);

    const filteredProducts = search
        ? allProducts.filter(p => p.name.toLowerCase().includes(search.toLowerCase()) || p.sku.toLowerCase().includes(search.toLowerCase())).slice(0, 8)
        : [];

    const expandToLabels = useCallback((p: Product): LabelProduct[] => {
        if (p.variants && p.variants.length > 0) {
            return p.variants
                .filter(v => v.stockCount > 0)
                .sort((a, b) => skuSortKey(a.sku).localeCompare(skuSortKey(b.sku)))
                .map(v => ({
                    id: v.id,
                    name: p.name,
                    sku: shortVariantCode(p.sku, v.sku),
                    sale_price: v.sale_price ?? p.sale_price,
                    barcode: null,
                    quantity: v.stockCount,
                    variant: v.variantLabel || "",
                }));
        }
        return [{ id: p.id, name: p.name, sku: p.sku, sale_price: p.sale_price, barcode: p.barcode, quantity: Math.max(1, p.stockCount) }];
    }, []);

    const addProduct = (p: Product) => {
        setSearch(""); setShowDropdown(false);
        const items = expandToLabels(p);
        const newItems = items.filter(item => !labelProducts.find(lp => lp.id === item.id));
        if (newItems.length) setLabelProducts(prev => [...prev, ...newItems]);
    };
    const updateQty = (id: string, raw: string) => {
        const qty = parseInt(raw, 10);
        setLabelProducts(prev => prev.map(p => p.id === id ? { ...p, quantity: isNaN(qty) || qty < 1 ? 1 : qty } : p));
    };
    const removeProduct = (id: string) =>
        setLabelProducts(prev => prev.filter(p => p.id !== id));
    const totalLabels = labelProducts.reduce((s, p) => s + p.quantity, 0);

    // ── Print ──────────────────────────────────────────────────────────────────
    const handlePrint = async () => {
        if (labelProducts.length === 0) { toast.error("Agrega al menos un producto"); return; }

        const all: LabelProduct[] = [];
        for (const p of labelProducts) for (let i = 0; i < p.quantity; i++) all.push(p);

        if (config.printMode === "zpl" && config.printerName) {
            try {
                const zpl = buildLabelCode(all, config);
                await printZplViaQZ(config.printerName, zpl);
                toast.success(`${totalLabels} etiqueta${totalLabels !== 1 ? "s" : ""} enviada${totalLabels !== 1 ? "s" : ""} a ${config.printerName}`);
            } catch (err: any) {
                toast.error("Error al imprimir: " + (err?.message ?? "QZ Tray no disponible"));
            }
            return;
        }

        // Fallback: browser print
        const html = buildLabelHtml(all, config);
        const win = window.open("", "_blank", "width=900,height=600");
        if (!win) { toast.error("Permite ventanas emergentes"); return; }
        win.document.write(html);
        win.document.close();
    };

    const btnCls = (active: boolean) =>
        `flex-1 py-2.5 px-3 rounded-xl border text-sm font-bold transition-all text-center cursor-pointer ${active ? "bg-violet-600 border-violet-500 text-white shadow-lg" : "border-app-border text-app-text-muted hover:text-app-text hover:border-violet-500/40"}`;

    const qzConnected = qzStatus === "connected";
    const qzError = qzStatus === "error";

    return (
            <div className="space-y-6">
                <div className="flex items-center gap-3">
                    <div className="p-2 bg-violet-500/20 text-violet-400 rounded-lg"><Tag size={28} /></div>
                    <div>
                        <h1 className="text-3xl font-bold text-app-text">Etiquetas</h1>
                        <p className="text-app-text-muted text-sm">Imprime etiquetas con código de barras</p>
                    </div>
                </div>

                <div className="flex gap-1 bg-app-card border border-app-border rounded-xl p-1 w-fit">
                    <button onClick={() => setTab("print")} className={`flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-bold transition-all ${tab === "print" ? "bg-violet-600 text-white" : "text-app-text-muted hover:text-app-text"}`}>
                        <Printer size={15} /> Imprimir
                    </button>
                    <button onClick={() => setTab("config")} className={`flex items-center gap-2 px-5 py-2 rounded-lg text-sm font-bold transition-all ${tab === "config" ? "bg-violet-600 text-white" : "text-app-text-muted hover:text-app-text"}`}>
                        <Settings size={15} /> Configuración
                    </button>
                </div>

                {/* ── TAB IMPRIMIR ── */}
                {tab === "print" && (
                    <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
                        <div className="xl:col-span-1 flex flex-col gap-4">

                            {/* ── Cola pendiente ── */}
                            {printQueue.length > 0 && (
                                <div className="bg-amber-500/10 border border-amber-500/30 rounded-2xl p-4 flex flex-col gap-3">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-2">
                                            <Clock size={14} className="text-amber-400" />
                                            <h2 className="text-xs font-black text-amber-400 uppercase tracking-widest">
                                                Cola pendiente · {printQueue.length} elemento{printQueue.length !== 1 ? "s" : ""}
                                            </h2>
                                        </div>
                                        <button onClick={clearPrintQueue} title="Limpiar todo"
                                            className="text-app-text-muted hover:text-rose-400 transition-colors p-1">
                                            <Trash2 size={14} />
                                        </button>
                                    </div>

                                    <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
                                        {printQueue.map(item => (
                                            <div key={item.id} className="flex items-center gap-2 bg-app-bg border border-app-border rounded-xl px-3 py-2">
                                                <div className="flex-1 min-w-0">
                                                    <p className="text-xs font-medium text-app-text truncate">{item.label}</p>
                                                    <p className="text-[10px] text-violet-400 font-mono">{item.sku} · {item.quantity} etiq.</p>
                                                </div>
                                                <button onClick={() => dismissQueueItem(item.id)}
                                                    className="text-app-text-muted hover:text-rose-400 transition-colors shrink-0">
                                                    <X size={14} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>

                                    <button onClick={printQueueItems} disabled={queueLoading}
                                        className="w-full flex items-center justify-center gap-2 py-2.5 bg-amber-500 hover:bg-amber-400 text-black rounded-xl font-black text-sm transition-colors disabled:opacity-50">
                                        <PrinterCheck size={15} />
                                        Cargar para imprimir
                                    </button>
                                </div>
                            )}

                            <div className="bg-app-card border border-app-border rounded-2xl p-5 flex flex-col gap-4">
                                <h2 className="text-xs font-bold text-app-text-muted uppercase tracking-widest">Agregar Productos</h2>
                                <div className="relative">
                                    <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-app-text-muted" />
                                    <input type="text" placeholder="Buscar por nombre o SKU..."
                                        value={search}
                                        onChange={e => { setSearch(e.target.value); setShowDropdown(true); }}
                                        onFocus={() => setShowDropdown(true)}
                                        onBlur={() => setTimeout(() => setShowDropdown(false), 150)}
                                        className="w-full bg-app-bg border border-app-border rounded-xl pl-9 pr-4 py-2.5 text-app-text text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/40" />
                                    {showDropdown && filteredProducts.length > 0 && (
                                        <div className="absolute top-full left-0 right-0 mt-1 bg-app-bg border border-app-border rounded-xl shadow-2xl z-20 overflow-hidden">
                                            {filteredProducts.map(p => (
                                                <button key={p.id} onMouseDown={() => addProduct(p)} className="w-full flex items-center gap-3 px-4 py-2.5 hover:bg-app-card text-left transition-colors">
                                                    <span className="text-violet-400 font-mono text-xs w-20 shrink-0 truncate">{p.sku}</span>
                                                    <span className="text-app-text text-sm flex-1 truncate">{p.name}</span>
                                                    {p.has_variants && <span className="text-[10px] text-amber-400 font-bold shrink-0">{p.variants?.length} var.</span>}
                                                    <Plus size={14} className="text-app-text-muted shrink-0" />
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                {labelProducts.length === 0 ? (
                                    <div className="text-center py-8 text-app-text-muted text-sm">
                                        <Tag size={32} className="mx-auto mb-2 opacity-20" />
                                        <p>Busca y agrega productos</p>
                                    </div>
                                ) : (
                                    <div className="flex flex-col gap-2">
                                        {labelProducts.map(p => (
                                            <div key={p.id} className="flex items-center gap-3 bg-app-bg border border-app-border rounded-xl px-3 py-2">
                                                <div className="flex-1 min-w-0">
                                                    <p className="text-sm font-medium text-app-text truncate">{p.name}</p>
                                                    <p className="text-[10px] text-violet-400 font-mono font-bold">{p.sku}</p>
                                                </div>
                                                <input
                                                    type="number" min={1}
                                                    defaultValue={p.quantity}
                                                    key={p.id + "-" + p.quantity}
                                                    onChange={e => updateQty(p.id, e.target.value)}
                                                    className="w-16 shrink-0 bg-app-card border border-app-border rounded-lg px-2 py-1.5 text-app-text text-sm font-bold text-center focus:outline-none focus:ring-2 focus:ring-violet-500/40"
                                                />
                                                <button onClick={() => removeProduct(p.id)} className="text-app-text-muted hover:text-rose-400 p-1"><Trash2 size={14} /></button>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {labelProducts.length > 0 && (
                                    <>
                                        <div className="flex items-center justify-between border-t border-app-border pt-3">
                                            <span className="text-xs text-app-text-muted">Total de etiquetas</span>
                                            <span className="text-lg font-black text-violet-400">{totalLabels}</span>
                                        </div>
                                        <button onClick={handlePrint} className="w-full py-3 rounded-xl bg-gradient-to-r from-violet-600 to-purple-600 text-white font-bold text-sm hover:opacity-90 flex items-center justify-center gap-2">
                                            <Printer size={16} /> Imprimir {totalLabels} etiqueta{totalLabels !== 1 ? "s" : ""}
                                        </button>
                                        {config.printMode === "zpl" && (
                                            <button
                                                onClick={() => {
                                                    const all: LabelProduct[] = [];
                                                    for (const p of labelProducts) for (let i = 0; i < p.quantity; i++) all.push(p);
                                                    const zpl = buildLabelCode(all, config);
                                                    navigator.clipboard.writeText(zpl);
                                                    toast.success(`${config.printerLang === "tspl" ? "TSPL" : "ZPL"} copiado al portapapeles`);
                                                }}
                                                className="w-full py-2 rounded-xl border border-app-border text-app-text-muted text-xs hover:text-app-text transition-colors">
                                                Copiar ZPL (debug)
                                            </button>
                                        )}
                                    </>
                                )}
                            </div>

                            <div className="bg-app-card border border-app-border rounded-2xl p-4 text-xs flex flex-col gap-1.5">
                                <p className="font-bold text-app-text-muted uppercase tracking-widest">Plantilla activa</p>
                                <p className="text-app-text font-bold">{config.labelWidthMm} × {config.labelHeightMm} mm · {config.columns} col.</p>
                                {config.printMode === "zpl" && config.printerName
                                    ? <p className="text-emerald-400 font-bold flex items-center gap-1"><Wifi size={11} /> ZPL → {config.printerName}</p>
                                    : <p className="text-amber-400 font-bold">Modo: navegador</p>
                                }
                                <button onClick={() => setTab("config")} className="mt-1 text-violet-400 hover:text-violet-300 flex items-center gap-1"><Settings size={11} /> Cambiar configuración</button>
                            </div>
                        </div>

                        <div className="xl:col-span-2 bg-app-card border border-app-border rounded-2xl p-5">
                            <div className="flex items-center justify-between mb-4">
                                <h2 className="text-xs font-bold text-app-text-muted uppercase tracking-widest">Vista previa</h2>
                                {labelProducts.length > 0 && <ZoomControls zoom={previewZoom} onIn={zoomIn} onOut={zoomOut} onReset={zoomReset} />}
                            </div>
                            {labelProducts.length === 0 ? (
                                <div className="flex items-center justify-center h-64 text-app-text-muted">
                                    <div className="text-center"><Tag size={48} className="mx-auto mb-3 opacity-10" /><p className="text-sm">Las etiquetas aparecerán aquí</p></div>
                                </div>
                            ) : (
                                <div className="overflow-auto max-h-[70vh]">
                                    <div className="inline-flex flex-col border border-gray-600 bg-gray-100">
                                        {(() => {
                                            const exp: LabelProduct[] = [];
                                            for (const p of labelProducts) for (let i = 0; i < Math.min(p.quantity, 6); i++) exp.push(p);
                                            const rows: LabelProduct[][] = [];
                                            for (let i = 0; i < exp.slice(0, 12).length; i += config.columns) rows.push(exp.slice(i, i + config.columns));
                                            const s = 2.5 * previewZoom;
                                            return rows.map((row, ri) => (
                                                <div key={ri} className="flex">
                                                    {Array.from({ length: config.columns }).map((_, ci) => (
                                                        row[ci]
                                                            ? <LabelCard key={ci} product={row[ci]} config={config} scale={s} />
                                                            : <div key={ci} style={{ width: config.labelWidthMm * s, height: config.labelHeightMm * s }} className="bg-gray-50 border border-dashed border-gray-300" />
                                                    ))}
                                                </div>
                                            ));
                                        })()}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* ── TAB CONFIGURACIÓN ── */}
                {tab === "config" && (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                        <div className="bg-app-card border border-app-border rounded-2xl p-6 flex flex-col gap-6">

                            {/* Modo de impresión */}
                            <div>
                                <p className="text-xs font-bold text-app-text-muted uppercase tracking-widest mb-3">Modo de impresión</p>
                                <div className="flex gap-2 mb-4">
                                    <button onClick={() => setCfg("printMode", "zpl")}
                                        className={`flex-1 py-3 px-3 rounded-xl border text-sm font-bold transition-all flex flex-col items-center gap-1 ${config.printMode === "zpl" ? "bg-emerald-600/20 border-emerald-500/50 text-emerald-300" : "border-app-border text-app-text-muted hover:border-emerald-500/30"}`}>
                                        <Wifi size={16} />
                                        Impresora térmica
                                        <span className="text-[10px] opacity-70 font-normal">Requiere QZ Tray</span>
                                    </button>
                                    <button onClick={() => setCfg("printMode", "browser")}
                                        className={`flex-1 py-3 px-3 rounded-xl border text-sm font-bold transition-all flex flex-col items-center gap-1 ${config.printMode === "browser" ? "bg-violet-600/20 border-violet-500/50 text-violet-300" : "border-app-border text-app-text-muted hover:border-violet-500/30"}`}>
                                        <Printer size={16} />
                                        Navegador
                                        <span className="text-[10px] opacity-70 font-normal">Sin instalación</span>
                                    </button>
                                </div>

                                {/* ZPL y TSPL no son intercambiables: la impresora entiende uno u otro */}
                                {config.printMode === "zpl" && (
                                    <div className="mb-4">
                                        <p className="text-xs font-bold text-app-text-muted uppercase tracking-widest mb-2">Lenguaje de impresión</p>
                                        <div className="flex gap-2">
                                            <button onClick={() => setCfg("printerLang", "zpl")}
                                                className={`flex-1 py-2.5 px-3 rounded-xl border text-sm font-bold transition-all flex flex-col items-center gap-0.5 ${(config.printerLang ?? "zpl") === "zpl" ? "bg-emerald-600/20 border-emerald-500/50 text-emerald-300" : "border-app-border text-app-text-muted hover:border-emerald-500/30"}`}>
                                                ZPL
                                                <span className="text-[10px] opacity-70 font-normal">Zebra</span>
                                            </button>
                                            <button onClick={() => setCfg("printerLang", "tspl")}
                                                className={`flex-1 py-2.5 px-3 rounded-xl border text-sm font-bold transition-all flex flex-col items-center gap-0.5 ${config.printerLang === "tspl" ? "bg-cyan-600/20 border-cyan-500/50 text-cyan-300" : "border-app-border text-app-text-muted hover:border-cyan-500/30"}`}>
                                                TSPL
                                                <span className="text-[10px] opacity-70 font-normal">TSC, Jaltech</span>
                                            </button>
                                        </div>
                                        <p className="text-[11px] text-app-text-muted mt-2 leading-snug">
                                            Si la etiqueta sale en blanco o con los comandos impresos como texto, el lenguaje no coincide con la impresora.
                                        </p>
                                        {config.printerLang === "tspl" && (
                                            <>
                                            <div className="mt-3 flex items-center gap-2">
                                                <label className="text-xs text-app-text-muted">Separación entre etiquetas</label>
                                                <input
                                                    type="number" min={0} max={10} step={0.5}
                                                    value={config.gapMm ?? 2}
                                                    onChange={e => setCfg("gapMm", Number(e.target.value))}
                                                    className="w-20 bg-app-bg border border-app-border rounded-lg px-2 py-1 text-app-text text-sm text-center focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                                                />
                                                <span className="text-xs text-app-text-muted">mm</span>
                                            </div>
                                            <div className="mt-2 flex items-center gap-2">
                                                <label className="text-xs text-app-text-muted">Ajuste horizontal (offset X)</label>
                                                <input
                                                    type="number" min={-50} max={50} step={1}
                                                    value={config.offsetXDots ?? 0}
                                                    onChange={e => setCfg("offsetXDots", Number(e.target.value))}
                                                    className="w-20 bg-app-bg border border-app-border rounded-lg px-2 py-1 text-app-text text-sm text-center focus:outline-none focus:ring-2 focus:ring-cyan-500/40"
                                                />
                                                <span className="text-xs text-app-text-muted">dots (− izq / + der)</span>
                                            </div>
                                            </>
                                        )}
                                    </div>
                                )}

                                {/* Panel QZ Tray */}
                                {config.printMode === "zpl" && (
                                    <div className="bg-app-bg border border-app-border rounded-xl p-4 flex flex-col gap-3">
                                        <div className="flex items-center justify-between">
                                            <div className="flex items-center gap-2">
                                                {qzConnected
                                                    ? <Wifi size={14} className="text-emerald-400" />
                                                    : qzError
                                                    ? <WifiOff size={14} className="text-rose-400" />
                                                    : <WifiOff size={14} className="text-app-text-muted" />}
                                                <span className="text-xs font-bold text-app-text">
                                                    {qzConnected ? "QZ Tray conectado" : qzError ? "QZ Tray no disponible" : "QZ Tray no conectado"}
                                                </span>
                                            </div>
                                            <button onClick={() => detectPrinters(false)} disabled={qzStatus === "connecting"}
                                                className="px-3 py-1.5 bg-emerald-600/20 border border-emerald-500/30 text-emerald-400 text-xs font-bold rounded-lg hover:bg-emerald-600/30 transition-colors disabled:opacity-50">
                                                {qzStatus === "connecting" ? "Conectando..." : "Detectar impresoras"}
                                            </button>
                                        </div>

                                        {qzError && (
                                            <div className="bg-rose-500/10 border border-rose-500/20 rounded-lg p-3 text-xs text-rose-300">
                                                <p className="font-bold mb-1">QZ Tray no está instalado o no está corriendo</p>
                                                <a href="https://qz.io/download" target="_blank" rel="noreferrer"
                                                    className="flex items-center gap-1 text-rose-400 hover:text-rose-300 underline">
                                                    <ExternalLink size={11} /> Descargar QZ Tray (gratuito)
                                                </a>
                                                <p className="mt-1 opacity-70">Instálalo y ejecútalo, luego haz clic en "Detectar impresoras"</p>
                                            </div>
                                        )}

                                        {/* Selector de impresora */}
                                        {availablePrinters.length > 0 && (
                                            <div className="relative">
                                                <p className="text-[10px] text-app-text-muted mb-1 font-bold uppercase tracking-wider">Impresora seleccionada</p>
                                                <button onClick={() => setShowPrinterDropdown(v => !v)}
                                                    className="w-full flex items-center justify-between bg-app-card border border-app-border rounded-xl px-4 py-2.5 text-app-text text-sm hover:border-violet-500/40 transition-colors">
                                                    <span className="truncate font-bold">{config.printerName || "Seleccionar impresora..."}</span>
                                                    <ChevronDown size={14} className="text-app-text-muted shrink-0 ml-2" />
                                                </button>
                                                {showPrinterDropdown && (
                                                    <div className="absolute top-full left-0 right-0 mt-1 bg-app-bg border border-app-border rounded-xl shadow-2xl z-20 overflow-hidden max-h-48 overflow-y-auto">
                                                        {availablePrinters.map(p => (
                                                            <button key={p} onClick={() => { setCfg("printerName", p); setShowPrinterDropdown(false); }}
                                                                className={`w-full px-4 py-2.5 text-left text-sm transition-colors hover:bg-app-card ${config.printerName === p ? "text-violet-400 font-bold" : "text-app-text"}`}>
                                                                {p}
                                                            </button>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        )}

                                        {!qzConnected && !qzError && (
                                            <p className="text-xs text-app-text-muted">Haz clic en "Detectar impresoras" para conectar con QZ Tray</p>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Tamaño de etiqueta */}
                            <div>
                                <p className="text-xs font-bold text-app-text-muted uppercase tracking-widest mb-3">Tamaño de etiqueta</p>
                                <div className="grid grid-cols-3 gap-2 mb-3">
                                    {PRESETS.map(p => (
                                        <button key={p.label}
                                            onClick={() => applyPreset(p.w, p.h)}
                                            className={`py-2.5 px-2 rounded-xl border text-left transition-all ${config.labelWidthMm === p.w && config.labelHeightMm === p.h && !isCustomSize ? "bg-violet-600 border-violet-500 text-white" : "border-app-border text-app-text-muted hover:border-violet-500/40 hover:text-app-text"}`}>
                                            <p className="text-xs font-bold">{p.label}</p>
                                            <p className="text-[10px] opacity-70">{p.sub}</p>
                                        </button>
                                    ))}
                                    <button onClick={() => setIsCustomSize(true)}
                                        className={`py-2.5 px-2 rounded-xl border text-left transition-all ${isCustomSize ? "bg-violet-600 border-violet-500 text-white" : "border-app-border text-app-text-muted hover:border-violet-500/40 hover:text-app-text"}`}>
                                        <p className="text-xs font-bold">Personalizado</p>
                                        <p className="text-[10px] opacity-70">Ingresar mm</p>
                                    </button>
                                </div>

                                {isCustomSize && (
                                    <div className="flex items-center gap-2 bg-app-bg border border-violet-500/30 rounded-xl p-3">
                                        <div className="flex-1">
                                            <p className="text-[10px] text-app-text-muted mb-1">Ancho (mm)</p>
                                            <input type="text" value={customW}
                                                onChange={e => setCustomW(e.target.value)}
                                                onBlur={applyCustomSize}
                                                className="w-full bg-app-card border border-app-border rounded-lg px-3 py-2 text-app-text text-sm text-center focus:outline-none focus:ring-2 focus:ring-violet-500/40" />
                                        </div>
                                        <span className="text-app-text-muted mt-4">×</span>
                                        <div className="flex-1">
                                            <p className="text-[10px] text-app-text-muted mb-1">Alto (mm)</p>
                                            <input type="text" value={customH}
                                                onChange={e => setCustomH(e.target.value)}
                                                onBlur={applyCustomSize}
                                                className="w-full bg-app-card border border-app-border rounded-lg px-3 py-2 text-app-text text-sm text-center focus:outline-none focus:ring-2 focus:ring-violet-500/40" />
                                        </div>
                                        <span className="text-[10px] text-app-text-muted mt-4">mm</span>
                                    </div>
                                )}
                            </div>

                            {/* Columnas */}
                            <div>
                                <p className="text-xs font-bold text-app-text-muted uppercase tracking-widest mb-3">Etiquetas por fila</p>
                                <div className="flex gap-2">
                                    {[1, 2, 3, 4].map(n => (
                                        <button key={n} onClick={() => setCfg("columns", n)} className={btnCls(config.columns === n)}>
                                            {n} col{n > 1 ? "s" : ""}.
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Ancho del rollo */}
                            <div>
                                <p className="text-xs font-bold text-app-text-muted uppercase tracking-widest mb-3">Ancho del papel (mm)</p>
                                <div className="flex gap-2 mb-2">
                                    {[56, 80, 107, 110.8].map(n => (
                                        <button key={n} onClick={() => { setCfg("pageWidthMm", n); setCustomPage(String(n)); }}
                                            className={btnCls(config.pageWidthMm === n)}>
                                            {n}
                                        </button>
                                    ))}
                                </div>
                                <div className="flex items-center gap-2">
                                    <input type="text" placeholder="Otro valor..."
                                        value={customPage}
                                        onChange={e => setCustomPage(e.target.value)}
                                        onBlur={() => { const v = parseFloat(customPage); if (!isNaN(v) && v > 0) setCfg("pageWidthMm", v); }}
                                        className="flex-1 bg-app-bg border border-app-border rounded-xl px-3 py-2 text-app-text text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/40" />
                                    <span className="text-xs text-app-text-muted">mm</span>
                                </div>
                                {config.labelWidthMm * config.columns > config.pageWidthMm && (
                                    <p className="mt-2 text-xs text-rose-400 font-bold">
                                        ⚠ Etiquetas ({config.labelWidthMm * config.columns} mm) superan el ancho del papel ({config.pageWidthMm} mm)
                                    </p>
                                )}
                            </div>

                            {/* Margen */}
                            <div>
                                <p className="text-xs font-bold text-app-text-muted uppercase tracking-widest mb-3">Margen interior (mm)</p>
                                <div className="flex gap-2 mb-2">
                                    {[0, 1, 1.3, 2].map(n => (
                                        <button key={n} onClick={() => { setCfg("marginMm", n); setCustomMargin(String(n)); }}
                                            className={btnCls(config.marginMm === n)}>
                                            {n}
                                        </button>
                                    ))}
                                </div>
                                <div className="flex items-center gap-2">
                                    <input type="text" placeholder="Otro valor..."
                                        value={customMargin}
                                        onChange={e => setCustomMargin(e.target.value)}
                                        onBlur={() => { const v = parseFloat(customMargin); if (!isNaN(v) && v >= 0) setCfg("marginMm", v); }}
                                        className="flex-1 bg-app-bg border border-app-border rounded-xl px-3 py-2 text-app-text text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/40" />
                                    <span className="text-xs text-app-text-muted">mm</span>
                                </div>
                            </div>

                            {/* DPI */}
                            {config.printMode === "zpl" && (
                                <div>
                                    <p className="text-xs font-bold text-app-text-muted uppercase tracking-widest mb-3">DPI de la impresora</p>
                                    <div className="flex gap-2">
                                        {([203, 300] as const).map(d => (
                                            <button key={d} onClick={() => setCfg("dpi", d)} className={btnCls(config.dpi === d)}>
                                                {d} DPI
                                            </button>
                                        ))}
                                    </div>
                                    <p className="text-[10px] text-app-text-muted mt-1">SAT TT448-2 usa 203 DPI</p>
                                </div>
                            )}

                            {/* Contenido */}
                            <div>
                                <p className="text-xs font-bold text-app-text-muted uppercase tracking-widest mb-3">Contenido de la etiqueta</p>
                                <div className="grid grid-cols-2 gap-2">
                                    {([
                                        { key: "showBarcode" as const, label: "Código de barras" },
                                        { key: "showName" as const,    label: "Nombre" },
                                        { key: "showSku" as const,     label: "SKU" },
                                        { key: "showPrice" as const,   label: "Precio" },
                                        { key: "showVariant" as const, label: "Variante" },
                                    ]).map(({ key, label }) => (
                                        <button key={key} onClick={() => setCfg(key, !config[key])}
                                            className={`flex items-center gap-2 px-3 py-2.5 rounded-xl border text-sm font-medium transition-all ${config[key] ? "bg-violet-600/20 border-violet-500/40 text-violet-300" : "border-app-border text-app-text-muted"}`}>
                                            <div className={`w-4 h-4 rounded flex items-center justify-center border ${config[key] ? "bg-violet-500 border-violet-400" : "border-app-border"}`}>
                                                {config[key] && <CheckCircle2 size={10} className="text-white" />}
                                            </div>
                                            {label}
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Guardar */}
                            <div className="flex gap-3 border-t border-app-border pt-4">
                                <button onClick={restoreDefaults}
                                    className="flex-1 py-2.5 rounded-xl border border-app-border text-app-text-muted text-sm hover:text-app-text transition-colors">
                                    Restaurar Bartender
                                </button>
                                <button onClick={saveConfig}
                                    className={`flex-1 py-2.5 rounded-xl text-white text-sm font-bold flex items-center justify-center gap-2 transition-all ${saved ? "bg-emerald-600" : "bg-violet-600 hover:bg-violet-500"}`}>
                                    {saved ? <><CheckCircle2 size={15} /> Guardado</> : <><Save size={15} /> Guardar configuración</>}
                                </button>
                            </div>
                        </div>

                        {/* Preview */}
                        <div className="bg-app-card border border-app-border rounded-2xl p-6 flex flex-col gap-4">
                            <div className="flex items-center justify-between">
                                <p className="text-xs font-bold text-app-text-muted uppercase tracking-widest">Previa de etiqueta</p>
                                <ZoomControls zoom={previewZoom} onIn={zoomIn} onOut={zoomOut} onReset={zoomReset} />
                            </div>
                            <div className="flex items-center justify-center flex-1 min-h-48 max-h-[70vh] bg-app-bg rounded-xl border border-app-border overflow-auto p-4">
                                <LabelCard product={{ id: "p", name: "Nombre del Producto", sku: "SKU-001", sale_price: 15000, barcode: "7702116001022", quantity: 1, variant: "Negro / 35" }} config={config} scale={3 * previewZoom} />
                            </div>
                            <div className="grid grid-cols-2 gap-2 text-xs">
                                {[
                                    ["Etiqueta", `${config.labelWidthMm} × ${config.labelHeightMm} mm`],
                                    ["Columnas", `${config.columns} por fila`],
                                    ["Papel", `${config.pageWidthMm} mm`],
                                    ["Margen", `${config.marginMm} mm`],
                                ].map(([l, v]) => (
                                    <div key={l} className="bg-app-bg rounded-lg px-3 py-2">
                                        <p className="text-app-text-muted">{l}</p>
                                        <p className="font-bold text-app-text">{v}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                )}
            </div>
    );
}
