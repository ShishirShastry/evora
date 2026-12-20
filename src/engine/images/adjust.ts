import type { ImagePaint } from '../../core';
import type { DecodedImage } from './imageCache';

/**
 * The image adjustments a canvas filter cannot do (temperature, tint,
 * highlights, shadows), done on the pixels once per image and setting and
 * kept, so drawing an adjusted image costs what drawing any image does.
 * Exposure, contrast and saturation stay a canvas filter (`imageFilter`).
 */

export interface PixelAdjustments {
  temperature: number;
  tint: number;
  highlights: number;
  shadows: number;
}

/** The pixel adjustments of an image paint, or null when it has none. */
export function pixelAdjustments(paint: Pick<ImagePaint, 'temperature' | 'tint' | 'highlights' | 'shadows'>): PixelAdjustments | null {
  const out = { temperature: paint.temperature ?? 0, tint: paint.tint ?? 0, highlights: paint.highlights ?? 0, shadows: paint.shadows ?? 0 };
  return out.temperature || out.tint || out.highlights || out.shadows ? out : null;
}

const smooth = (edge0: number, edge1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * Adjusts RGBA pixels in place. Temperature warms (more red, less blue) or
 * cools; tint moves towards magenta (positive) or green; highlights and
 * shadows lift or lower the light and dark parts, weighted by luminance so
 * mid-tones are left nearly as they are. Alpha is untouched.
 */
export function adjustPixels(rgba: Uint8ClampedArray | Uint8Array, adjust: PixelAdjustments): void {
  const rGain = 1 + 0.25 * adjust.temperature + 0.08 * adjust.tint;
  const gGain = 1 - 0.2 * adjust.tint;
  const bGain = 1 - 0.25 * adjust.temperature + 0.08 * adjust.tint;
  const clamp = (v: number): number => (v < 0 ? 0 : v > 255 ? 255 : Math.round(v));
  for (let i = 0; i < rgba.length; i += 4) {
    let r = (rgba[i] as number) * rGain;
    let g = (rgba[i + 1] as number) * gGain;
    let b = (rgba[i + 2] as number) * bGain;
    if (adjust.highlights || adjust.shadows) {
      const luma = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      const lift = 255 * 0.35 * (adjust.highlights * smooth(0.45, 1, luma) + adjust.shadows * (1 - smooth(0, 0.55, luma)));
      r += lift;
      g += lift;
      b += lift;
    }
    rgba[i] = clamp(r);
    rgba[i + 1] = clamp(g);
    rgba[i + 2] = clamp(b);
  }
}

type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

function newCanvas(width: number, height: number): AnyCanvas | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return null;
}

const cache = new WeakMap<object, Map<string, DecodedImage>>();

/**
 * The decoded image with the paint's pixel adjustments applied, made once and
 * kept for as long as the decoded image is. Returns the image as it is when
 * there is nothing to adjust or nothing to draw on.
 */
export function adjustedImage(decoded: DecodedImage, paint: ImagePaint): DecodedImage {
  const adjust = pixelAdjustments(paint);
  if (!adjust) return decoded;
  const key = `${adjust.temperature} ${adjust.tint} ${adjust.highlights} ${adjust.shadows}`;
  let byKey = cache.get(decoded.image as object);
  if (!byKey) {
    byKey = new Map();
    cache.set(decoded.image as object, byKey);
  }
  const hit = byKey.get(key);
  if (hit) return hit;
  const canvas = newCanvas(decoded.width, decoded.height);
  const ctx = canvas?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
  if (!canvas || !ctx) return decoded;
  try {
    ctx.drawImage(decoded.image, 0, 0, decoded.width, decoded.height);
    const data = ctx.getImageData(0, 0, decoded.width, decoded.height);
    adjustPixels(data.data, adjust);
    ctx.putImageData(data, 0, 0);
  } catch {
    // A picture from elsewhere that the canvas may not read: drawn as it is.
    return decoded;
  }
  // A few settings per image at most: dragging a value through many would otherwise keep them all.
  if (byKey.size > 8) byKey.clear();
  const out: DecodedImage = { image: canvas as CanvasImageSource, width: decoded.width, height: decoded.height };
  byKey.set(key, out);
  return out;
}

/**
 * Where a turned picture goes: the box the turned image's bounds must fit or
 * fill, and the size the picture is drawn at before it is turned about the
 * centre of that box.
 */
export function rotatedImageSize(imageWidth: number, imageHeight: number, degrees: number): { width: number; height: number } {
  const r = (degrees * Math.PI) / 180;
  const cos = Math.abs(Math.cos(r));
  const sin = Math.abs(Math.sin(r));
  return { width: imageWidth * cos + imageHeight * sin, height: imageWidth * sin + imageHeight * cos };
}
