import type { Point } from '../../core';
import { worldToScreen, type Viewport } from '../viewport';

/** The shape builder's highlighted regions (blue to merge, red to remove) and the lasso, in screen pixels. */
export function drawDrawOverlay(ctx: CanvasRenderingContext2D, viewport: Viewport, draw: { regions: Point[][] | null; subtract: boolean; lasso: Point[] | null; origin?: Point | null }): void {
  ctx.save();
  ctx.setLineDash([]);
  if (draw.regions && draw.regions.length > 0) {
    ctx.beginPath();
    for (const polygon of draw.regions) {
      polygon.forEach((p, i) => {
        const s = worldToScreen(viewport, p);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.closePath();
    }
    ctx.fillStyle = draw.subtract ? 'rgba(242, 72, 34, 0.35)' : 'rgba(13, 153, 255, 0.3)';
    ctx.fill('nonzero');
    ctx.strokeStyle = draw.subtract ? '#f24822' : '#0d99ff';
    ctx.lineWidth = 1.5;
    ctx.setLineDash(draw.subtract ? [4, 3] : []);
    ctx.stroke();
  }
  if (draw.lasso && draw.lasso.length > 1) {
    ctx.beginPath();
    draw.lasso.forEach((p, i) => {
      const s = worldToScreen(viewport, p);
      if (i === 0) ctx.moveTo(s.x, s.y);
      else ctx.lineTo(s.x, s.y);
    });
    ctx.closePath();
    ctx.fillStyle = 'rgba(13, 153, 255, 0.08)';
    ctx.fill();
    ctx.strokeStyle = '#0d99ff';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    ctx.stroke();
  }
  if (draw.origin) {
    // The rotation origin: a crosshair in a ring.
    const s = worldToScreen(viewport, draw.origin);
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.arc(s.x, s.y, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#0d99ff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(s.x - 9, s.y);
    ctx.lineTo(s.x + 9, s.y);
    ctx.moveTo(s.x, s.y - 9);
    ctx.lineTo(s.x, s.y + 9);
    ctx.stroke();
  }
  ctx.restore();
}
