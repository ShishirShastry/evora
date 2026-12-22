import { hasOwnEnds, strokePolygons, variableStrokePolygons, widthProfileOf, type LayerNode, type Point } from '../../core';
import type { PathContext } from './paint';
import { brushPolygons, strokeBrushOf } from '../../core/vector/brushes';

function tracePolygons(ctx: PathContext, polygons: readonly (readonly Point[])[]): void {
  for (const polygon of polygons) {
    polygon.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
  }
}

/** Whether `traceVariableStroke` paints this layer's stroke. */
export function strokeIsFilled(node: LayerNode): boolean {
  return (node.type === 'VECTOR' && (strokeBrushOf(node) !== null || widthProfileOf(node) !== null)) || hasOwnEnds(node);
}

/**
 * Strokes of varying width, and those whose two ends differ, are painted as filled outlines: for each run of
 * the path, its outline is traced and `fill` is called with the rule to fill
 * it by. Used by the canvas and by the SVG and PDF exporters, so all three
 * draw the same shape. Returns false (and does nothing) for a stroke that
 * can be drawn as a line. Arrowheads are part of what is filled.
 */
export function traceVariableStroke(ctx: PathContext, node: LayerNode, fill: (rule: 'nonzero' | 'evenodd') => void): boolean {
  const profile = widthProfileOf(node);
  const brush = strokeBrushOf(node);
  if (brush && node.type === 'VECTOR') {
    // A brush (stretch or scatter) is painted as the filled polygons it lays along the path.
    const polygons = brushPolygons(node.network, node.strokeWeight, brush, profile);
    if (polygons.length === 0) return true;
    ctx.beginPath();
    tracePolygons(ctx, polygons);
    fill('nonzero');
    return true;
  }
  if (!profile && hasOwnEnds(node)) {
    // One end unlike the other, or unlike the dashes: no line can be drawn that way.
    const polygons = strokePolygons(node)?.polygons ?? [];
    if (polygons.length === 0) return true;
    ctx.beginPath();
    tracePolygons(ctx, polygons);
    fill('nonzero');
    return true;
  }
  if (!profile || node.type !== 'VECTOR') return false;
  for (const run of variableStrokePolygons(node.network, node.strokeWeight, profile, node.strokeCap)) {
    ctx.beginPath();
    tracePolygons(ctx, run.polygons);
    fill(run.closed ? 'evenodd' : 'nonzero');
  }
  return true;
}
