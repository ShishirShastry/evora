/**
 * Live path effects on vector layers: Offset path and Simplify, kept as
 * settings (`pathEffects`) rather than applied to the points, so they can be
 * changed or taken off at any time and every step is undoable. Figma's
 * Offset and Simplify rewrite the path once; here the edited points stay as
 * drawn and the effect is recomputed when they change. "Apply" bakes the
 * result into the points, as Figma does, for whoever wants that.
 */
import type { LayerNode, VectorNetwork, VectorNode } from '../document/schema';
import { booleanNetworks } from './boolean';
import { networkFromStroke } from './fitCurve';
import { networkGeometry } from './network';
import { strokeOutline } from './stroke';
import { combineNetworks } from './shapes';
import { roundedNetworkOf } from './corners';

export interface PathEffects {
  /** Grows (positive) or shrinks (negative) the shape by this many units, with round corners. */
  offset?: number;
  /** How far, in units, the simplified path may stray from the original: 0 is off. */
  simplify?: number;
}

export function pathEffectsOf(node: LayerNode): PathEffects | null {
  const effects = (node as LayerNode & { pathEffects?: PathEffects }).pathEffects;
  if (!effects) return null;
  const offset = typeof effects.offset === 'number' && effects.offset !== 0 ? effects.offset : 0;
  const simplify = typeof effects.simplify === 'number' && effects.simplify > 0 ? effects.simplify : 0;
  return offset || simplify ? { offset, simplify } : null;
}

/** Smooths a network into fewer curves that stay within `tolerance` of it (Figma: Simplify vector). */
export function simplifyNetwork(network: VectorNetwork, tolerance: number): VectorNetwork {
  if (!(tolerance > 0)) return network;
  const geometry = networkGeometry(network);
  const parts = geometry.chains.map((chain, i) => {
    const points = geometry.polylines[i] ?? [];
    if (points.length < 2) return { vertices: [], segments: [] };
    // A closed chain is closed again; an open one keeps its ends.
    return networkFromStroke(points, tolerance, chain.closed ? Math.max(0.01, tolerance / 4) : 0);
  });
  const out = combineNetworks(parts);
  return out.segments.length > 0 ? out : network;
}

/**
 * Offsets a network by `distance` (Figma: Offset path): a closed shape grows
 * or shrinks, with round joins; an open path becomes the outline of a band
 * `distance` wide on each side.
 */
export function offsetNetwork(network: VectorNetwork, distance: number, windingRule: VectorNode['windingRule'] = 'NONZERO'): VectorNetwork {
  if (distance === 0 || network.segments.length === 0) return network;
  const closed = networkGeometry(network).closed;
  const probe = {
    type: 'VECTOR',
    network,
    windingRule,
    width: 1,
    height: 1,
    strokeWeight: closed ? Math.abs(distance) : Math.abs(distance) * 2,
    strokeAlign: closed ? (distance > 0 ? 'OUTSIDE' : 'INSIDE') : 'CENTER',
    strokeCap: 'ROUND',
    strokeJoin: 'ROUND',
    dashPattern: [],
    startArrow: 'NONE',
    endArrow: 'NONE',
    strokes: [],
  } as unknown as LayerNode;
  const band = strokeOutline(probe);
  if (!band) return network;
  if (!closed) return band;
  const result = booleanNetworks(
    [
      { network, windingRule },
      { network: band, windingRule: 'NONZERO' },
    ],
    distance > 0 ? 'UNION' : 'SUBTRACT',
  );
  return result;
}

const effectCache = new WeakMap<object, VectorNetwork>();

/**
 * The network a vector or boolean layer shows: its points, with rounded
 * corners, then offset and simplified by its live path effects.
 */
export function displayNetworkOf(node: LayerNode & { network: VectorNetwork }): VectorNetwork {
  const rounded = roundedNetworkOf(node);
  const effects = pathEffectsOf(node);
  if (!effects) return rounded;
  const cached = effectCache.get(node);
  if (cached) return cached;
  let out = rounded;
  if (effects.offset) out = offsetNetwork(out, effects.offset, node.type === 'VECTOR' ? (node as VectorNode).windingRule : 'NONZERO');
  if (effects.simplify) out = simplifyNetwork(out, effects.simplify);
  effectCache.set(node, out);
  return out;
}

/** How far a layer's live path effects reach beyond its box (for render bounds). */
export function pathEffectsReach(node: LayerNode): number {
  const effects = pathEffectsOf(node);
  return effects && effects.offset && effects.offset > 0 ? effects.offset * 1.1 + 2 : 0;
}
