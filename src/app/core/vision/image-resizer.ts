import { Injectable } from '@angular/core';
import { VisionError } from './vision-errors';

/** Lado mayor de la foto que se envía: suficiente para leer un recibo y barato de subir. */
export const MAX_SIDE_PX = 1600;
export const JPEG_QUALITY = 0.85;

/** Dimensiones que caben en `max` conservando la proporción. Nunca agranda. */
export function fitWithin(width: number, height: number, max = MAX_SIDE_PX) {
  const longest = Math.max(width, height);
  if (longest <= max) return { width, height };
  const scale = max / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

/** Lado mayor de la miniatura del comprobante (HU26). */
export const THUMB_SIDE_PX = 320;
/** Tope del servidor para la miniatura (`ATTACHMENT_THUMBNAIL_MAX_BYTES`). */
export const THUMB_MAX_BYTES = 200 * 1024;
/** Calidades JPEG que se prueban, de mejor a peor, hasta que la miniatura cabe en el tope. */
export const THUMB_QUALITIES: readonly number[] = [0.8, 0.65, 0.5, 0.35, 0.2];

/**
 * Prueba cada calidad, de mejor a peor, y devuelve la primera imagen que cabe en `maxBytes`.
 * Pura respecto al canvas: `render` es lo que dibuja. `null` si ninguna cabe.
 */
export async function firstThatFits(
  render: (quality: number) => Promise<Blob>,
  qualities: readonly number[] = THUMB_QUALITIES,
  maxBytes = THUMB_MAX_BYTES,
): Promise<Blob | null> {
  for (const quality of qualities) {
    const blob = await render(quality);
    if (blob.size <= maxBytes) return blob;
  }
  return null;
}

/**
 * Reduce la foto antes de enviarla (menos datos, menos costo, menos exposición).
 * Es una clase para poder sustituirla en las pruebas: `canvas` no existe en jsdom.
 */
@Injectable({ providedIn: 'root' })
export class ImageResizer {
  /** Foto reducida a 1600 px (lado mayor) en JPEG. */
  async resize(file: Blob): Promise<Blob> {
    return this.render(file, MAX_SIDE_PX, JPEG_QUALITY);
  }

  /**
   * Miniatura JPEG de 320 px para el comprobante (HU26). Baja la calidad hasta que cabe en
   * 200 KB; si ni así cabe (no debería ocurrir a 320 px), falla con `unreadable`.
   */
  async thumbnail(file: Blob): Promise<Blob> {
    const blob = await firstThatFits((q) => this.render(file, THUMB_SIDE_PX, q));
    if (!blob) throw new VisionError('unreadable');
    return blob;
  }

  private async render(file: Blob, maxSide: number, quality: number): Promise<Blob> {
    try {
      const bitmap = await createImageBitmap(file);
      const { width, height } = fitWithin(bitmap.width, bitmap.height, maxSide);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('sin contexto 2d');
      ctx.drawImage(bitmap, 0, 0, width, height);
      bitmap.close();
      return await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('sin blob'))),
          'image/jpeg',
          quality,
        ),
      );
    } catch {
      throw new VisionError('unreadable');
    }
  }
}
