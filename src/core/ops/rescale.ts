/**
 * The Scale tool (K): resizes layers proportionally together with everything
 * that has a size in them, as if the layers were a picture: stroke weights,
 * corner radii, dashes, effects, type sizes, Auto Layout gaps and padding,
 * curves, and the children of frames (whose constraints are ignored).
 */
import { isLayer, type Document, type Effect, type LayerNode, type LayerPatch, type NodeId } from '../document/schema';
import { patchNodes } from '../document/mutate';
import { scaleNetwork } from '../vector/network';
import { getChildIds, getWorldBounds } from '../scene/tree';
import { moveNodesBy } from './transform';
import type { Rect } from '../math/geometry';

const round = (n: number): number => Math.round(n * 1000) / 1000;

function scaleEffect(effect: Effect, f: number): Effect {
  const out: Record<string, unknown> = { ...effect };
  for (const key of ['offsetX', 'offsetY', 'blur', 'spread', 'radius', 'startRadius', 'noiseSize', 'depth'] as const) {
    const value = out[key];
    if (typeof value === 'number') out[key] = round(value * f);
  }
  return out as unknown as Effect;
}

/** The scaled properties of one layer, its box scaled about its own top-left. */
function scaledPatch(layer: LayerNode, f: number, position: boolean): LayerPatch {
  const any = layer as unknown as Record<string, unknown>;
  const patch: Record<string, unknown> = {
    width: round(layer.width * f),
    height: round(layer.height * f),
    strokeWeight: round(layer.strokeWeight * f),
    dashPattern: layer.dashPattern.map((d) => round(d * f)),
    effects: layer.effects.map((e) => scaleEffect(e, f)),
  };
  if (position) {
    patch.x = round(layer.x * f);
    patch.y = round(layer.y * f);
  }
  if (layer.strokeSides) {
    const sides = layer.strokeSides as unknown as Record<string, number>;
    patch.strokeSides = Object.fromEntries(Object.entries(sides).map(([k, v]) => [k, round(v * f)]));
  }
  for (const key of ['cornerRadius', 'fontSize', 'letterSpacing', 'paragraphSpacing', 'itemSpacing', 'counterAxisSpacing', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom']) {
    if (typeof any[key] === 'number') patch[key] = round((any[key] as number) * f);
  }
  for (const key of ['lineHeight', 'minWidth', 'maxWidth', 'minHeight', 'maxHeight']) {
    if (typeof any[key] === 'number') patch[key] = round((any[key] as number) * f);
  }
  if (Array.isArray(any.cornerRadii)) patch.cornerRadii = (any.cornerRadii as number[]).map((r) => round(r * f));
  if (Array.isArray(any.styleRanges)) {
    patch.styleRanges = (any.styleRanges as Record<string, unknown>[]).map((range) => {
      const next = { ...range };
      if (typeof next.fontSize === 'number') next.fontSize = round(next.fontSize * f);
      if (typeof next.letterSpacing === 'number') next.letterSpacing = round(next.letterSpacing * f);
      return next;
    });
  }
  if (layer.type === 'VECTOR' || (layer.type === 'BOOLEAN_OPERATION' && any.network)) {
    patch.network = scaleNetwork(any.network as never, f, f);
  }
  if (Array.isArray(any.guides)) patch.guides = (any.guides as { position: number }[]).map((g) => ({ ...g, position: round(g.position * f) }));
  return patch as LayerPatch;
}

/**
 * Scales layers by `factor` in place (each about its own top-left corner),
 * with everything inside them. Children keep their places relative to their
 * parent, scaled, whatever their constraints say.
 */
export function rescaleNodes(doc: Document, ids: readonly NodeId[], factor: number): Document {
  if (!(factor > 0) || factor === 1) return doc;
  const patches: Record<NodeId, LayerPatch> = {};
  const visit = (id: NodeId, root: boolean): void => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return;
    patches[id] = scaledPatch(node, factor, !root);
    for (const child of getChildIds(doc, id)) visit(child, false);
  };
  for (const id of ids) visit(id, true);
  return patchNodes(doc, patches);
}

/**
 * Scales layers proportionally from the box `from` to the box `to` (page
 * space, same proportions): each keeps its place relative to the others.
 */
export function rescaleNodesInBounds(doc: Document, ids: readonly NodeId[], from: Rect, to: Rect): Document {
  const factor = from.width > 0 ? to.width / from.width : from.height > 0 ? to.height / from.height : 1;
  if (!(factor > 0)) return doc;
  let next = rescaleNodes(doc, ids, factor);
  for (const id of ids) {
    const before = getWorldBounds(doc, id);
    const after = getWorldBounds(next, id);
    const wantX = to.x + (before.x - from.x) * factor;
    const wantY = to.y + (before.y - from.y) * factor;
    next = moveNodesBy(next, [id], wantX - after.x, wantY - after.y, false);
  }
  return next;
}
