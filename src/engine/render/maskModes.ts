/**
 * Mask types beyond Figma's default alpha mask: VECTOR (the mask's outline,
 * fully opaque, whatever its paint) and LUMINANCE (bright shows, dark
 * hides; Rec. 709 luma times alpha), and an Evora-only "invert" that shows
 * what the mask does not cover. The stencil is the mask drawn on its own.
 */
import type { LayerNode } from '../../core';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export type MaskType = 'ALPHA' | 'VECTOR' | 'LUMINANCE';

export function maskTypeOf(node: LayerNode): MaskType {
  const value = (node as LayerNode & { maskType?: MaskType }).maskType;
  return value === 'VECTOR' || value === 'LUMINANCE' ? value : 'ALPHA';
}

export function maskInverted(node: LayerNode): boolean {
  return (node as LayerNode & { maskInverted?: boolean }).maskInverted === true;
}

/** Turns an RGBA pixel buffer of the mask into a luminance stencil, in place: alpha becomes luma × alpha. */
export function luminanceToAlpha(data: Uint8ClampedArray): void {
  for (let i = 0; i < data.length; i += 4) {
    const luma = 0.2126 * (data[i] as number) + 0.7152 * (data[i + 1] as number) + 0.0722 * (data[i + 2] as number);
    data[i + 3] = Math.round((luma * (data[i + 3] as number)) / 255);
    data[i] = data[i + 1] = data[i + 2] = 0;
  }
}

/** Applies a luminance mask type to the stencil region. Canvases without pixel access are left as alpha masks. */
export function applyLuminance(stencil: Ctx, region: { x: number; y: number; w: number; h: number }): void {
  if (typeof stencil.getImageData !== 'function') return;
  try {
    const image = stencil.getImageData(region.x, region.y, region.w, region.h);
    luminanceToAlpha(image.data);
    stencil.putImageData(image, region.x, region.y);
  } catch {
    // A tainted canvas (cross-origin image): keep the alpha mask.
  }
}

/** The composite operation that keeps the content inside the mask, or outside it when inverted. */
export function maskComposite(node: LayerNode): GlobalCompositeOperation {
  return maskInverted(node) ? 'destination-out' : 'destination-in';
}
