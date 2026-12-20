import type { Document } from '../../core';
import { spacingLabel, spacingTarget, spacingToScreen, SPACING_BAR_PX, type SpacingOverlay } from '../input/spacingHandles';
import type { Viewport } from '../viewport';

/** Figma draws padding and gaps in pink. */
export const SPACING_COLOR = '#f24e8b';
const SPACING_FILL = 'rgba(242, 78, 139, 0.16)';
const LABEL_FONT = '11px Inter, "Segoe UI", system-ui, sans-serif';

/**
 * The padding and gap handles of a selected Auto Layout frame while the
 * pointer is over it: a pink bar in each area, the area under the pointer
 * shaded, and its value in a pink tag.
 */
export function drawSpacingHandles(ctx: CanvasRenderingContext2D, doc: Document, selection: readonly string[], viewport: Viewport, overlay: SpacingOverlay | null | undefined): void {
  if (!overlay) return;
  const target = spacingTarget(doc, selection, viewport);
  if (!target || target.id !== overlay.id) return;
  const toScreen = (x: number, y: number) => spacingToScreen(doc, target.id, viewport, { x, y });
  ctx.save();
  const hot = target.zones.find((zone) => zone.key === overlay.hot);
  if (hot && hot.rect.width > 0 && hot.rect.height > 0) {
    const a = toScreen(hot.rect.x, hot.rect.y);
    const b = toScreen(hot.rect.x + hot.rect.width, hot.rect.y + hot.rect.height);
    ctx.fillStyle = SPACING_FILL;
    ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  }
  for (const zone of target.zones) {
    const c = toScreen(zone.handle.x, zone.handle.y);
    const half = SPACING_BAR_PX / 2;
    ctx.beginPath();
    if (zone.horizontal) {
      ctx.moveTo(c.x - half, c.y);
      ctx.lineTo(c.x + half, c.y);
    } else {
      ctx.moveTo(c.x, c.y - half);
      ctx.lineTo(c.x, c.y + half);
    }
    ctx.lineCap = 'round';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = zone.key === overlay.hot ? 5 : 4;
    ctx.stroke();
    ctx.strokeStyle = SPACING_COLOR;
    ctx.lineWidth = zone.key === overlay.hot ? 3 : 2;
    ctx.stroke();
  }
  if (hot) {
    const c = toScreen(hot.handle.x, hot.handle.y);
    const text = spacingLabel(hot);
    ctx.font = LABEL_FONT;
    const width = ctx.measureText(text).width + 8;
    const x = hot.horizontal ? c.x + SPACING_BAR_PX / 2 + 4 : c.x - width / 2;
    const y = hot.horizontal ? c.y - 8 : c.y + SPACING_BAR_PX / 2 + 4;
    ctx.fillStyle = SPACING_COLOR;
    ctx.beginPath();
    ctx.rect(x, y, width, 16);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 4, y + 8);
  }
  ctx.restore();
}
