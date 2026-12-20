import { variableStrokePolygons, widthProfileOf, type LayerNode } from '../../core';
import type { PathContext } from './paint';
import { brushPolygons, strokeBrushOf } from '../../core/vector/brushes';

/**
 * Strokes of varying width are painted as filled outlines: for each run of
 * the path, its outline is traced and `fill` is called with the rule to fill
 * it by. Used by the canvas and by the SVG and PDF exporters, so all three
 * draw the same shape. Returns false (and does nothing) for an even stroke.
 */
export function traceVariableStroke(ctx: PathContext, node: LayerNode, fill: (rule: 'nonzero' | 'evenodd') => void): boolean {
  const profile = widthProfileOf(node);
  const brush = strokeBrushOf(node);
  if (brush && node.type === 'VECTOR') {
    // A brush (stretch or scatter) is painted as the filled polygons it lays along the path.
    const polygons = brushPolygons(node.network, node.strokeWeight, brush, profile);
    if (polygons.length === 0) return true;
    ctx.beginPath();
    for (const polygon of polygons) {
      polygon.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
    }
    fill('nonzero');
    return true;
  }
  if (!profile || node.type !== 'VECTOR') return false;
  for (const run of variableStrokePolygons(node.network, node.strokeWeight, profile, node.strokeCap)) {
    ctx.beginPath();
    for (const polygon of run.polygons) {
      polygon.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
      ctx.closePath();
    }
    fill(run.closed ? 'evenodd' : 'nonzero');
  }
  return true;
}
