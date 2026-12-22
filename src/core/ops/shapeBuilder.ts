/**
 * Shape builder (Figma Draw style): the selected shapes that overlap are cut
 * into regions, the pieces of the plane covered by exactly the same set of
 * them. Clicking (or dragging across) regions merges them into one shape;
 * Alt-clicking takes them away from every shape. Each action is one undo step.
 *
 * Merging: the picked regions become one new vector, styled like the top-most
 * shape over them, and are cut out of the shapes they came from. Subtracting:
 * the picked regions are cut out of every shape. A shape left with nothing is
 * removed; a shape that was not touched is left exactly as it was.
 */
import { createLayer } from '../document/factory';
import { patchNodes, setNodes } from '../document/mutate';
import { isLayer, type DesignNode, type Document, type LayerNode, type LayerPatch, type NodeId, type VectorNetwork, type VectorNode } from '../document/schema';
import { applyToPoint, invert, multiply } from '../math/matrix';
import type { Point } from '../math/geometry';
import { getChildIds, getDescendantIds, getWorldMatrix, sortByPaintOrder, topLevelIds } from '../scene/tree';
import { booleanNetworks, type BooleanOperand } from '../vector/boolean';
import { fitVectorNode } from '../vector/fit';
import { mapNetwork, networkBounds, pointInNetworkFill } from '../vector/network';
import { shapeNetwork } from '../vector/shapes';
import { insertionKeys } from './ordering';
import { strokeDetailsOf } from './vector';

/** The most shapes the builder works on at once (regions grow as 2^n). */
export const SHAPE_BUILDER_LIMIT = 8;

export interface BuilderRegion {
  /** Which of the shapes (by their index in `ShapeBuilderSession.ids`) cover it. */
  mask: number;
  /** Its outline in the shapes' parent's space. */
  network: VectorNetwork;
}

export interface ShapeBuilderSession {
  parentId: NodeId;
  /** The shapes, bottom-most first. */
  ids: NodeId[];
  operands: BooleanOperand[];
  regions: BuilderRegion[];
}

const isShape = (node: DesignNode | undefined): node is LayerNode =>
  isLayer(node) && ['RECTANGLE', 'ELLIPSE', 'POLYGON', 'STAR', 'VECTOR', 'BOOLEAN_OPERATION'].includes(node.type);

/** The selected shapes the builder can work on: at least two, in one parent. Null otherwise. */
export function shapeBuilderSession(doc: Document, selection: readonly NodeId[]): ShapeBuilderSession | null {
  const ids = sortByPaintOrder(doc, topLevelIds(doc, selection)).filter((id) => isShape(doc.nodes[id]));
  if (ids.length < 2 || ids.length > SHAPE_BUILDER_LIMIT) return null;
  const parentId = (doc.nodes[ids[0] as NodeId] as LayerNode).parentId;
  if (ids.some((id) => (doc.nodes[id] as LayerNode).parentId !== parentId)) return null;
  const toParent = invert(getWorldMatrix(doc, parentId));
  const operands: BooleanOperand[] = [];
  for (const id of ids) {
    const node = doc.nodes[id] as LayerNode;
    const network = shapeNetwork(node);
    if (!network || network.segments.length === 0) return null;
    const m = multiply(toParent, getWorldMatrix(doc, id));
    operands.push({ network: mapNetwork(network, (p) => applyToPoint(m, p)), windingRule: node.type === 'VECTOR' ? node.windingRule : 'NONZERO' });
  }
  return { parentId, ids, operands, regions: buildRegions(operands) };
}

const boxesMeet = (a: VectorNetwork, b: VectorNetwork): boolean => {
  const ra = networkBounds(a);
  const rb = networkBounds(b);
  return !!ra && !!rb && ra.x <= rb.x + rb.width && rb.x <= ra.x + ra.width && ra.y <= rb.y + rb.height && rb.y <= ra.y + ra.height;
};

/** Every non-empty region: for each set of shapes, what all of them cover and none of the others does. */
export function buildRegions(operands: readonly BooleanOperand[]): BuilderRegion[] {
  const n = operands.length;
  const out: BuilderRegion[] = [];
  for (let mask = 1; mask < 1 << n; mask++) {
    const inside: BooleanOperand[] = [];
    const outside: BooleanOperand[] = [];
    operands.forEach((operand, i) => (mask & (1 << i) ? inside : outside).push(operand));
    // Shapes in the set that do not even share a box have nothing in common.
    if (inside.some((a, i) => inside.some((b, j) => j > i && !boxesMeet(a.network, b.network)))) continue;
    let region = inside.length === 1 ? booleanNetworks([inside[0] as BooleanOperand], 'UNION') : booleanNetworks(inside, 'INTERSECT');
    if (region.segments.length === 0) continue;
    const near = outside.filter((o) => boxesMeet(o.network, region));
    if (near.length > 0) region = booleanNetworks([{ network: region, windingRule: 'NONZERO' }, ...near], 'SUBTRACT');
    if (region.segments.length > 0) out.push({ mask, network: region });
  }
  return out;
}

/** The region under a point of the parent's space, as an index into `session.regions`, or -1. */
export function regionAt(session: ShapeBuilderSession, p: Point): number {
  return session.regions.findIndex((region) => pointInNetworkFill(region.network, p, 'NONZERO'));
}

/**
 * Merges (or, with `subtract`, removes) the picked regions. Returns the
 * document and the layers to select afterwards, or null when nothing was picked.
 */
export function applyShapeBuilder(doc: Document, session: ShapeBuilderSession, picked: readonly number[], subtract: boolean): { doc: Document; ids: NodeId[] } | null {
  const regions = [...new Set(picked)].map((i) => session.regions[i]).filter((r): r is BuilderRegion => !!r);
  if (regions.length === 0) return null;
  const cut = booleanNetworks(
    regions.map((r) => ({ network: r.network, windingRule: 'NONZERO' as const })),
    'UNION',
  );
  if (cut.segments.length === 0) return null;
  const changes: Record<NodeId, DesignNode | null> = {};
  const touched = regions.reduce((all, r) => all | r.mask, 0);
  const kept: NodeId[] = [];
  session.ids.forEach((id, i) => {
    const node = doc.nodes[id] as LayerNode;
    if (!(touched & (1 << i))) {
      kept.push(id);
      return;
    }
    const left = booleanNetworks([session.operands[i] as BooleanOperand, { network: cut, windingRule: 'NONZERO' }], 'SUBTRACT');
    if (left.segments.length === 0) {
      changes[id] = null;
      for (const inside of getDescendantIds(doc, id)) changes[inside] = null;
      return;
    }
    // The rest of the shape, as a vector in the same place in the layer list.
    const vector = createLayer('VECTOR', node.parentId, node.order, { ...appearance(node), name: node.name, x: 0, y: 0, rotation: 0, network: left, windingRule: 'NONZERO' }) as VectorNode;
    changes[id] = fitVectorNode({ ...vector, id });
    for (const inside of getDescendantIds(doc, id)) changes[inside] = null;
    kept.push(id);
  });
  if (subtract) return { doc: setNodes(doc, changes), ids: kept.filter((id) => changes[id] !== null) };
  // The merged shape looks like the top-most shape over the picked regions, and goes directly above it.
  let topIndex = 0;
  for (const r of regions) for (let i = 0; i < session.ids.length; i++) if (r.mask & (1 << i)) topIndex = Math.max(topIndex, i);
  const top = doc.nodes[session.ids[topIndex] as NodeId] as LayerNode;
  const { keys, rekeyed } = insertionKeys(doc, session.parentId, getChildIds(doc, session.parentId).indexOf(top.id) + 1, 1);
  const merged = createLayer('VECTOR', session.parentId, keys[0] as string, { ...appearance(top), name: top.name, x: 0, y: 0, rotation: 0, network: cut, windingRule: 'NONZERO' }) as VectorNode;
  changes[merged.id] = fitVectorNode(merged);
  return { doc: setNodes(patchNodes(doc, rekeyed), changes), ids: [merged.id] };
}

function appearance(node: LayerNode): LayerPatch {
  return {
    visible: node.visible,
    locked: node.locked,
    opacity: node.opacity,
    fills: node.fills,
    strokes: node.strokes,
    strokeWeight: node.strokeWeight,
    strokeAlign: node.strokeAlign,
    strokeCap: node.strokeCap,
    strokeJoin: node.strokeJoin,
    dashPattern: node.dashPattern,
    ...strokeDetailsOf(node),
    effects: node.effects,
    blendMode: node.blendMode,
    constraints: node.constraints,
  };
}
