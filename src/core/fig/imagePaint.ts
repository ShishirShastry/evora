import type { ImagePaint } from '../document/schema';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * Image fills in `.fig` files: Figma's `paintFilter` adjustments and the
 * `transform` of a "Crop" (STRETCH) image, in both directions.
 */

const ADJUSTMENTS = ['exposure', 'contrast', 'saturation', 'temperature', 'tint', 'highlights', 'shadows'] as const;
/** Figma adjustments that have no counterpart here. */
const UNSUPPORTED = ['detail', 'vignette', 'vibrance'] as const;

const number = (value: KiwiValue | undefined): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(-1, value)) : 0);

/** An image paint's adjustments from a Figma paint filter, and whether it used one this cannot draw. */
export function figImageFilters(filter: KiwiObject): { values: Pick<ImagePaint, 'exposure' | 'contrast' | 'saturation'> & Partial<ImagePaint>; unsupported: boolean } {
  const values: Pick<ImagePaint, 'exposure' | 'contrast' | 'saturation'> & Partial<ImagePaint> = { exposure: 0, contrast: 0, saturation: 0 };
  for (const key of ADJUSTMENTS) {
    const value = number(filter[key]);
    if (value !== 0 || key === 'exposure' || key === 'contrast' || key === 'saturation') values[key] = value;
  }
  return { values, unsupported: UNSUPPORTED.some((key) => number(filter[key]) !== 0) };
}

/** A Figma paint filter from an image paint, or null when the image is not adjusted. */
export function figPaintFilter(paint: ImagePaint): KiwiObject | null {
  const out: KiwiObject = {};
  let any = false;
  for (const key of ADJUSTMENTS) {
    const value = paint[key] ?? 0;
    if (value !== 0) {
      out[key] = value;
      any = true;
    }
  }
  return any ? out : null;
}

/**
 * The crop of a "Crop" image from its transform, which maps the layer's unit
 * square into the image's: scale and offset only. Null for a transform that
 * turns or skews, which a crop rectangle cannot say.
 */
export function figImageCrop(transform: KiwiValue | undefined): ImagePaint['crop'] | null {
  if (!transform || typeof transform !== 'object' || Array.isArray(transform) || transform instanceof Uint8Array) return { x: 0, y: 0, width: 1, height: 1 };
  const m = transform as KiwiObject;
  const get = (key: string, fallback: number): number => (typeof m[key] === 'number' && Number.isFinite(m[key]) ? (m[key] as number) : fallback);
  if (Math.abs(get('m01', 0)) > 1e-6 || Math.abs(get('m10', 0)) > 1e-6) return null;
  const width = get('m00', 1);
  const height = get('m11', 1);
  const x = get('m02', 0);
  const y = get('m12', 0);
  if (width <= 0 || height <= 0) return null;
  const cx = Math.min(0.999, Math.max(0, x));
  const cy = Math.min(0.999, Math.max(0, y));
  return { x: cx, y: cy, width: Math.min(1 - cx, width), height: Math.min(1 - cy, height) };
}
