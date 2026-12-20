import type { TextRun } from '../../core';
import { runOutline, shapeRun, styleNeedsShaping, traceOutline, type ShapeStyle } from '../text/shaping';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Draws a run glyph by glyph from its font's outlines when it has OpenType
 * features or variable axes the canvas cannot set (and the font's bytes are
 * here). Returns false when the caller should draw it with fillText or
 * strokeText as usual (which then shows the font's defaults until its bytes
 * arrive and the canvas is drawn again).
 */
export function drawShapedRun(ctx: Ctx, run: TextRun, baseline: number, mode: 'fill' | 'stroke'): boolean {
  const style = run.style as TextRun['style'] & ShapeStyle;
  if (!styleNeedsShaping(style)) return false;
  const shaped = shapeRun(run.text, style);
  if (!shaped) return false;
  // A right-to-left run was measured from its left edge, as the canvas places it.
  ctx.beginPath();
  traceOutline(ctx, runOutline(shaped, run.x, baseline));
  if (mode === 'fill') ctx.fill('nonzero');
  else ctx.stroke();
  return true;
}
