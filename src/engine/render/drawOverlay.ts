import type { Point } from '../../core';
import { worldToScreen, type Viewport } from '../viewport';

/** What the drawing tools show while they are used, in page space. */
export interface DrawOverlay {
  regions: Point[][] | null;
  subtract: boolean;
  lasso: Point[] | null;
  origin?: Point | null;
  /** The Paint bucket: the area a press fills (even-odd), and the colour it is shown in. */
  area?: { polygons: Point[][]; color: string } | null;
  /** The Eraser: where it is, how wide, and what it has passed over. */
  eraser?: { path: Point[]; at: Point; width: number } | null;
  /** The Knife: the line it cuts along. */
  cut?: { from: Point; to: Point } | null;
}

function drawShapeTools(ctx: CanvasRenderingContext2D, viewport: Viewport, draw: DrawOverlay): void {
  if (draw.area) {
    ctx.beginPath();
    for (const polygon of draw.area.polygons) {
      polygon.forEach((p, i) => {
        const s = worldToScreen(viewport, p);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      ctx.closePath();
    }
    ctx.fillStyle = draw.area.color;
    ctx.fill('evenodd');
    ctx.strokeStyle = '#0d99ff';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  if (draw.eraser) {
    const { path, at, width } = draw.eraser;
    const size = width * viewport.zoom;
    if (path.length > 0) {
      ctx.beginPath();
      path.forEach((p, i) => {
        const s = worldToScreen(viewport, p);
        if (i === 0) ctx.moveTo(s.x, s.y);
        else ctx.lineTo(s.x, s.y);
      });
      const first = worldToScreen(viewport, path[0] as Point);
      // A press alone is a dot.
      if (path.length === 1) ctx.lineTo(first.x + 0.01, first.y);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = size;
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.75)';
      ctx.stroke();
    }
    const s = worldToScreen(viewport, at);
    ctx.beginPath();
    ctx.arc(s.x, s.y, Math.max(1, size / 2), 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = '#1e1e1e';
    ctx.stroke();
  }
  if (draw.cut) {
    const a = worldToScreen(viewport, draw.cut.from);
    const b = worldToScreen(viewport, draw.cut.to);
    ctx.beginPath();
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.stroke();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#f24822';
    ctx.stroke();
  }
}

/** The shape builder's highlighted regions (blue to merge, red to remove), the lasso, and the tools that change shapes, in screen pixels. */
export function drawDrawOverlay(ctx: CanvasRenderingContext2D, viewport: Viewport, draw: DrawOverlay): void {
  ctx.save();
  drawShapeTools(ctx, viewport, draw);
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
