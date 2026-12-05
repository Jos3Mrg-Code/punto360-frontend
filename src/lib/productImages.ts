import { api } from "../api/axios";
import type { CompressedImage } from "./imageCompress";

export interface ProductImage {
  id: string;
  url: string;
  attribute_value_id: string | null;
  is_cover: boolean;
  position?: number;
}

/** Foto elegida antes de que exista el producto (creacion de producto) */
export interface PendingImage extends CompressedImage { key: string; }

/** Sube las fotos pendientes una vez creado el producto. Devuelve cuantas fallaron. */
export async function uploadPendingImages(productId: string, images: PendingImage[]) {
  let failed = 0;
  for (const img of images) {
    try {
      await api.post(`/products/${productId}/images`, { data: img.base64, content_type: img.contentType });
    } catch { failed++; }
  }
  return failed;
}

