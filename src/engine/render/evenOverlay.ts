import { evenSpacing, type Document, type NodeId } from '../../core';
import { EVEN_BAR_PX, EVEN_DOT_RADIUS_PX, evenBars, evenDots, type EvenOverlay } from '../input/evenHandles';
import type { Viewport } from '../viewport';
import { SPACING_COLOR } from './spacingOverlay';

/** The bars and dots of evenly spaced layers, in the pink of all spacing; the gap's size beside the bar under the pointer. */
export function drawEvenHandles(ctx: CanvasRenderingContext2D, doc: Document, selection: readonly NodeId[], viewport: Viewport, overlay: EvenOverlay): void {
  const spacing = evenSpacing(doc, selection);
  if (!spacing) return;
  const { hot } = overlay;
  ctx.save();
  ctx.lineCap = 'round';
  // While a gap is dragged, its bar alone.
  for (const bar of evenBars(spacing, viewport)) {
    const lit = hot?.kind === 'gap' && hot.key === bar.key;
    if (overlay.active && !lit) continue;
    const { x, y } = bar.screen;
    const half = EVEN_BAR_PX / 2;
    ctx.beginPath();
    ctx.moveTo(bar.axis === 'x' ? x : x - half, bar.axis === 'x' ? y - half : y);
    ctx.lineTo(bar.axis === 'x' ? x : x + half, bar.axis === 'x' ? y + half : y);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = lit ? 5 : 4;
    ctx.stroke();
    ctx.strokeStyle = SPACING_COLOR;
    ctx.lineWidth = lit ? 3 : 2;
    ctx.stroke();
    if (!lit) continue;
    const text = String(Math.round((bar.axis === 'x' ? (spacing.gapX ?? 0) : (spacing.gapY ?? 0)) * 100) / 100);
    ctx.font = '11px Inter, "Segoe UI", system-ui, sans-serif';
    const width = ctx.measureText(text).width + 8;
    const left = bar.axis === 'x' ? x - width / 2 : x + half + 4;
    const top = bar.axis === 'x' ? y + half + 4 : y - 8;
    ctx.fillStyle = SPACING_COLOR;
    ctx.beginPath();
    ctx.rect(left, top, width, 16);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, left + 4, top + 8);
  }
  if (!overlay.active) {
    for (const { id, screen } of evenDots(spacing, viewport)) {
      const lit = hot?.kind === 'dot' && hot.id === id;
      ctx.beginPath();
      ctx.arc(screen.x, screen.y, EVEN_DOT_RADIUS_PX + (lit ? 1 : 0), 0, Math.PI * 2);
      ctx.fillStyle = lit ? SPACING_COLOR : '#ffffff';
      ctx.fill();
      ctx.strokeStyle = SPACING_COLOR;
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  ctx.restore();
}
