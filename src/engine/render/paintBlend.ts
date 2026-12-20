import type { BlendMode, Paint } from '../../core/document/schema';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Each blend mode as the canvas's compositing operation. */
export const COMPOSITE_OF: Record<BlendMode, GlobalCompositeOperation> = {
  NORMAL: 'source-over',
  DARKEN: 'darken',
  MULTIPLY: 'multiply',
  COLOR_BURN: 'color-burn',
  LIGHTEN: 'lighten',
  SCREEN: 'screen',
  COLOR_DODGE: 'color-dodge',
  OVERLAY: 'overlay',
  SOFT_LIGHT: 'soft-light',
  HARD_LIGHT: 'hard-light',
  DIFFERENCE: 'difference',
  EXCLUSION: 'exclusion',
  HUE: 'hue',
  SATURATION: 'saturation',
  COLOR: 'color',
  LUMINOSITY: 'luminosity',
};

/** Whether a paint has a blend mode of its own (other than NORMAL). */
export function hasPaintBlend(paint: Paint): boolean {
  return paint.blendMode !== undefined && paint.blendMode !== 'NORMAL';
}

/**
 * Draws one paint mixed by its own blend mode with what is already on the
 * target beneath it: the paints under it in the same layer and the layers
 * below (Figma's paint blend mode). A paint without one is drawn as it is, so
 * whatever compositing the caller has set (a mask's "source-in", say) stays.
 */
export function withPaintBlend<T>(ctx: Ctx, paint: Paint, draw: () => T): T {
  if (!hasPaintBlend(paint)) return draw();
  const previous = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = COMPOSITE_OF[paint.blendMode as BlendMode];
  try {
    return draw();
  } finally {
    ctx.globalCompositeOperation = previous;
  }
}
