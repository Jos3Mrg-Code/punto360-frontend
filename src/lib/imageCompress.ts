/**
 * Reduce una foto en el navegador antes de subirla: lado mayor de 1200 px y
 * formato WebP (~100-200 KB). Asi una foto de celular de 4 MB sube rapido y
 * no llena el almacenamiento. Safari antiguo no codifica WebP: en ese caso
 * el navegador devuelve PNG y se reintenta en JPEG.
 */
const MAX_SIDE = 1200;
const QUALITY = 0.82;

export interface CompressedImage {
  /** base64 sin el prefijo data: */
  base64: string;
  contentType: "image/webp" | "image/jpeg";
  /** data URL para la vista previa */
  previewUrl: string;
}

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("No se pudo leer la imagen")); };
    img.src = url;
  });
}

export async function compressImage(file: File): Promise<CompressedImage> {
  if (!file.type.startsWith("image/")) throw new Error("El archivo no es una imagen");
  const img = await loadImage(file);

  const scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(img.naturalWidth * scale);
  canvas.height = Math.round(img.naturalHeight * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("El navegador no permite procesar imagenes");
  // Fondo blanco: una PNG transparente convertida a JPEG quedaria con fondo negro
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  let dataUrl = canvas.toDataURL("image/webp", QUALITY);
  let contentType: CompressedImage["contentType"] = "image/webp";
  if (!dataUrl.startsWith("data:image/webp")) {
    dataUrl = canvas.toDataURL("image/jpeg", QUALITY);
    contentType = "image/jpeg";
  }
  return { base64: dataUrl.slice(dataUrl.indexOf(",") + 1), contentType, previewUrl: dataUrl };
}
