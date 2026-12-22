import type { LayerNode, StrokeCap } from '../document/schema';
import { networkGeometry } from './network';

/**
 * How a stroke's corners and ends are drawn, worked out from the layer's
 * settings in one place so that the canvas, the exporters and "Outline
 * stroke" agree.
 */

/** The miter limit of a layer that does not say how sharp a corner may be: what the canvas starts with. */
export const DEFAULT_MITER_LIMIT = 10;
/** That limit as an angle, in degrees: a corner sharper than this is cut off. */
export const DEFAULT_MITER_ANGLE = (2 * Math.asin(1 / DEFAULT_MITER_LIMIT) * 180) / Math.PI;

/** The canvas's (and SVG's, and PDF's) miter limit for corners that are pointed down to `angle` degrees. */
export function miterLimitOfAngle(angle: number): number {
  return 1 / Math.sin((Math.min(180, Math.max(1, angle)) * Math.PI) / 360);
}

/** The angle, in degrees, below which corners are cut off under a miter limit. */
export function miterAngleOfLimit(limit: number): number {
  return (2 * Math.asin(1 / Math.max(1, limit)) * 180) / Math.PI;
}

export function miterLimitOf(node: LayerNode): number {
  return node.strokeMiterAngle === undefined ? DEFAULT_MITER_LIMIT : miterLimitOfAngle(node.strokeMiterAngle);
}

/** How every end of a layer's stroke is drawn, the ends of its dashes included, unless one of its two ends says otherwise. */
export function strokeCapOf(node: LayerNode): StrokeCap {
  return node.dashPattern.length > 0 && node.dashCap !== undefined ? node.dashCap : node.strokeCap;
}

/** How the stroke of a line or a vector ends where its path starts, or where it ends. */
export function endCapOf(node: LayerNode, at: 'start' | 'end'): StrokeCap {
  const own = node.type === 'LINE' || node.type === 'VECTOR' ? (at === 'start' ? node.startCap : node.endCap) : undefined;
  return own ?? strokeCapOf(node);
}

/**
 * Whether an end of a layer's stroke is drawn unlike the rest of it. A line
 * drawn on a canvas, in SVG or in a PDF has the same ends everywhere, so such
 * a stroke is painted as a filled shape instead.
 */
export function hasOwnEnds(node: LayerNode): boolean {
  if (node.type !== 'LINE' && node.type !== 'VECTOR') return false;
  const cap = strokeCapOf(node);
  if (endCapOf(node, 'start') === cap && endCapOf(node, 'end') === cap) return false;
  return node.type === 'LINE' || !networkGeometry(node.network).closed;
}
