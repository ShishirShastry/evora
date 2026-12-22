import type { TextRun } from '../../core';
import { rgbToCss } from './paint';
import { applyTextStyle } from '../text/measure';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Where a run's decoration line goes and how thick it is, in the layer's own space. */
export function decorationGeometry(run: TextRun, baseline: number): { y: number; thickness: number } | null {
  const style = run.style;
  if (style.textDecoration === 'NONE') return null;
  const size = style.fontSize;
  const thickness = style.textDecorationThickness ?? Math.max(1, size / 16);
  const y = style.textDecoration === 'UNDERLINE' ? baseline + (style.textDecorationOffset ?? size * 0.12) : baseline - size * 0.3;
  return { y, thickness };
}

/** Traces or fills the decoration line of a run in its style: solid, double, dotted, dashed or wavy. */
function paintLine(c: Ctx, run: TextRun, y: number, thickness: number): void {
  const kind = run.style.textDecorationStyle;
  if (kind === 'SOLID') {
    c.fillRect(run.x, y, run.width, thickness);
    return;
  }
  if (kind === 'DOUBLE') {
    c.fillRect(run.x, y, run.width, thickness);
    c.fillRect(run.x, y + thickness * 2, run.width, thickness);
    return;
  }
  c.save();
  c.strokeStyle = c.fillStyle;
  c.lineWidth = thickness;
  c.beginPath();
  const mid = y + thickness / 2;
  if (kind === 'WAVY') {
    const amplitude = thickness * 1.5;
    const wavelength = Math.max(2, thickness * 6);
    c.moveTo(run.x, mid);
    for (let x = 0; x <= run.width; x += wavelength / 8) c.lineTo(run.x + x, mid + Math.sin((x / wavelength) * Math.PI * 2) * amplitude);
    c.setLineDash([]);
  } else {
    c.setLineDash(kind === 'DOTTED' ? [thickness, thickness * 1.5] : [thickness * 3, thickness * 2]);
    c.lineCap = kind === 'DOTTED' ? 'round' : 'butt';
    c.moveTo(run.x, mid);
    c.lineTo(run.x + run.width, mid);
  }
  c.stroke();
  c.restore();
}

/**
 * Draws the underline or strikethrough of one run, in its own colour when it
 * has one. An underline skips ink: where it would cross a descender it is
 * broken, by drawing it on a scratch canvas and cutting the glyphs (widened)
 * out of it, wherever the platform has scratch canvases.
 */
export function drawDecoration(target: Ctx, run: TextRun, baseline: number): void {
  const geometry = decorationGeometry(run, baseline);
  if (!geometry) return;
  const { y, thickness } = geometry;
  const colour = run.style.textDecorationColor;
  const previous = target.fillStyle;
  if (colour) target.fillStyle = rgbToCss(colour);
  const skip = run.style.textDecoration === 'UNDERLINE' && run.style.textDecorationSkipInk && typeof OffscreenCanvas !== 'undefined' && typeof target.getTransform === 'function';
  if (skip && skipInk(target, run, baseline, y, thickness)) {
    target.fillStyle = previous;
    return;
  }
  paintLine(target, run, y, thickness);
  target.fillStyle = previous;
}

function skipInk(target: Ctx, run: TextRun, baseline: number, y: number, thickness: number): boolean {
  const m = target.getTransform();
  const scale = Math.max(0.01, Math.hypot(m.a, m.b));
  const pad = thickness * 4;
  const x0 = run.x - 1;
  const y0 = y - pad;
  const w = Math.ceil((run.width + 2) * scale);
  const h = Math.ceil((thickness + pad * 2) * scale);
  if (w <= 0 || h <= 0 || w > 8192 || h > 2048) return false;
  const scratch = new OffscreenCanvas(w, h);
  const c = scratch.getContext('2d');
  if (!c) return false;
  c.scale(scale, scale);
  c.translate(-x0, -y0);
  c.fillStyle = target.fillStyle;
  paintLine(c, run, y, thickness);
  c.globalCompositeOperation = 'destination-out';
  applyTextStyle(c, run.style);
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  if ('direction' in c) c.direction = run.direction ?? 'ltr';
  c.lineWidth = thickness * 2.5;
  c.lineJoin = 'round';
  c.strokeText(run.text, run.x, baseline);
  c.fillText(run.text, run.x, baseline);
  target.drawImage(scratch, x0, y0, w / scale, h / scale);
  return true;
}
