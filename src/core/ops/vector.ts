import { changedIds } from '../document/changes';
import { createLayer, nextLayerName } from '../document/factory';
import { patchNodes, setNodes } from '../document/mutate';
import {
  isLayer,
  type BooleanOperation,
  type DesignNode,
  type Document,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type RegionFill,
  type TextNode,
  type VectorNetwork,
  type VectorNode,
} from '../document/schema';
import { applyToPoint, invert, multiply } from '../math/matrix';
import { getChildIds, getDescendantIds, getWorldMatrix, sortByPaintOrder, topLevelIds } from '../scene/tree';
import { splitAtCrossings, type BooleanOperand } from '../vector/boolean';
import { fitVectorNode } from '../vector/fit';
import { mapNetwork, segmentsOfPaths } from '../vector/network';
import { pathEffectsOf } from '../vector/pathEffects';
import { carryRegionFills, paintsArea, regionFillsOf } from '../vector/regions';
import { combineNetworks, hasOutline, shapeNetwork } from '../vector/shapes';
import { strokeOutline } from '../vector/stroke';
import { textNetwork } from '../vector/textOutlines';
import { openRuns } from '../vector/arrows';
import { hasVisiblePaint } from '../scene/shapes';
import { groupNodes, normalizeGroups } from './groups';
import { insertionKeys } from './ordering';

/**
 * Restores the invariants of vector layers after an edit: every changed
 * vector's box is the bounding box of its curves, and a vector that has no
 * points left is removed. Returns the same document when nothing needs doing.
 */
export function fitVectors(previous: Document, doc: Document): Document {
  if (previous.nodes === doc.nodes) return doc;
  const changes: Record<NodeId, DesignNode | null> = {};
  for (const id of changedIds(previous.nodes, doc.nodes)) {
    const node = doc.nodes[id];
    if (!node || node.type !== 'VECTOR') continue;
    if (node.network.vertices.length === 0) {
      changes[id] = null;
      continue;
    }
    // Regions with fills of their own keep them when segments come or go.
    const before = previous.nodes[id];
    const regionFills = before?.type === 'VECTOR' && before.regionFills === node.regionFills ? carryRegionFills(before, node) : node.regionFills;
    const fitted = fitVectorNode(regionFills === node.regionFills ? node : { ...node, regionFills });
    if (fitted !== node) changes[id] = fitted;
  }
  return setNodes(doc, changes);
}

/** Replaces a vector layer's points and curves, and refits its box around them. */
export function setNetwork(doc: Document, id: NodeId, network: VectorNetwork): Document {
  const node = doc.nodes[id];
  if (!node || node.type !== 'VECTOR' || node.network === network) return doc;
  const next = { ...node, network };
  const regionFills = carryRegionFills(node, next);
  return setNodes(doc, { [id]: fitVectorNode(regionFills === node.regionFills ? next : { ...next, regionFills }) });
}

/** The optional settings of a stroke, those that a layer has: a vector made from another takes them over. */
export function strokeDetailsOf(node: LayerNode): LayerPatch {
  const ends = node.type === 'LINE' || node.type === 'VECTOR';
  return {
    ...(node.strokeMiterAngle !== undefined ? { strokeMiterAngle: node.strokeMiterAngle } : {}),
    ...(node.dashCap !== undefined ? { dashCap: node.dashCap } : {}),
    ...(ends && node.startCap !== undefined ? { startCap: node.startCap } : {}),
    ...(ends && node.endCap !== undefined ? { endCap: node.endCap } : {}),
  };
}

/** What a vector takes over from the layer it is made from. */
function appearanceOf(node: LayerNode): LayerPatch {
  return {
    visible: node.visible,
    locked: node.locked,
    opacity: node.opacity,
    fills: node.fills,
    strokes: node.strokes,
    strokeWeight: node.strokeWeight,
    // A line has no inside, so its stroke is centred whatever it says.
    strokeAlign: node.type === 'LINE' ? 'CENTER' : node.strokeAlign,
    strokeCap: node.strokeCap,
    strokeJoin: node.strokeJoin,
    dashPattern: node.dashPattern,
    ...strokeDetailsOf(node),
    effects: node.effects,
    blendMode: node.blendMode,
    constraints: node.constraints,
    ...(node.type === 'LINE' || node.type === 'VECTOR' ? { startArrow: node.startArrow, endArrow: node.endArrow } : {}),
  };
}

/** A shape as a vector layer in its place, with its ID and its look. A vector is returned as it is; null for what has no outline. */
export function vectorOf(node: LayerNode): VectorNode | null {
  if (node.type === 'VECTOR') return node;
  const network = shapeNetwork(node);
  if (!network) return null;
  const vector = createLayer('VECTOR', node.parentId, node.order, {
    ...appearanceOf(node),
    isMask: node.isMask,
    name: node.name,
    x: node.x,
    y: node.y,
    width: node.width,
    height: node.height,
    rotation: node.rotation,
    network,
  }) as VectorNode;
  return fitVectorNode({ ...vector, id: node.id });
}

/** Can `flattenNodes` do anything with this selection? */
export function canFlatten(doc: Document, ids: readonly NodeId[]): boolean {
  const members = flattenMembers(doc, ids);
  return members.length > 1 || (members.length === 1 && doc.nodes[members[0] as NodeId]?.type !== 'VECTOR');
}

/** The shapes a flatten would merge, bottom first: the selected shapes and those inside selected groups. With `text`, text layers too. */
function flattenMembers(doc: Document, ids: readonly NodeId[], text = false): NodeId[] {
  const members: NodeId[] = [];
  const collect = (id: NodeId): void => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return;
    if (node.type === 'GROUP') for (const childId of getChildIds(doc, id)) collect(childId);
    else if (hasOutline(node) || (text && node.type === 'TEXT')) members.push(id);
  };
  for (const id of sortByPaintOrder(doc, topLevelIds(doc, ids))) collect(id);
  return members;
}

/**
 * Flattens shapes into one editable vector layer. A single shape is converted
 * where it is and keeps its identity. Several shapes become one vector that
 * holds all their outlines, takes the appearance of the bottom-most of them
 * and sits where the top-most selected layer was. Frames and text are left
 * alone. Returns null when there is nothing to flatten.
 */
export function flattenNodes(doc: Document, ids: readonly NodeId[]): { doc: Document; id: NodeId } | null {
  const members = flattenMembers(doc, ids);
  const first = doc.nodes[members[0] as NodeId];
  if (!isLayer(first)) return null;

  if (members.length === 1) {
    if (first.type === 'VECTOR') return null;
    const vector = vectorOf(first);
    if (!vector) return null;
    const changes: Record<NodeId, DesignNode | null> = { [first.id]: vector };
    // A boolean group becomes its result; the shapes it was made of go.
    for (const id of getDescendantIds(doc, first.id)) changes[id] = null;
    return { doc: setNodes(doc, changes), id: first.id };
  }

  const outlines = outlinesOf(doc, ids, members);
  if (!outlines) return null;
  return replaceWithVector(doc, members, outlines, combineNetworks(outlines.operands.map((operand) => operand.network)), {
    name: nextLayerName(doc, 'VECTOR'),
    ...(outlines.regionFills.length > 0 ? { regionFills: outlines.regionFills } : {}),
  });
}

interface Outlines {
  /** Where the layer that replaces the shapes goes: the parent of the top-most selected layer, directly above it. */
  parentId: NodeId;
  index: number;
  /** The shapes' outlines in that parent's coordinates, bottom-most first. */
  operands: BooleanOperand[];
  /** The fills that regions of the shapes have for themselves, by the segments of all the outlines put together. */
  regionFills: RegionFill[];
}

function outlinesOf(doc: Document, ids: readonly NodeId[], members: readonly NodeId[]): Outlines | null {
  const roots = sortByPaintOrder(doc, topLevelIds(doc, ids)).filter((id) => isLayer(doc.nodes[id]));
  const top = doc.nodes[roots[roots.length - 1] as NodeId];
  if (!isLayer(top)) return null;
  const parentId = top.parentId;
  const toParent = invert(getWorldMatrix(doc, parentId));
  const operands: BooleanOperand[] = [];
  const regionFills: RegionFill[] = [];
  let offset = 0;
  for (const id of members) {
    const node = doc.nodes[id] as LayerNode;
    const network = shapeNetwork(node);
    if (!network) continue;
    const matrix = multiply(toParent, getWorldMatrix(doc, id));
    operands.push({
      network: mapNetwork(network, (p) => applyToPoint(matrix, p)),
      windingRule: node.type === 'VECTOR' ? node.windingRule : 'NONZERO',
    });
    if (!pathEffectsOf(node)) for (const each of regionFillsOf(node) ?? []) regionFills.push({ segments: each.segments.map((s) => s + offset), fills: each.fills });
    offset += network.segments.length;
  }
  return { parentId, index: getChildIds(doc, parentId).indexOf(top.id) + 1, operands, regionFills };
}

/** Puts one vector holding `network` in the place of the given shapes. It looks like the bottom-most of them did. */
function replaceWithVector(
  doc: Document,
  members: readonly NodeId[],
  outlines: Outlines,
  network: VectorNetwork,
  props: LayerPatch,
): { doc: Document; id: NodeId } {
  const { keys, rekeyed } = insertionKeys(doc, outlines.parentId, outlines.index, 1);
  const vector = createLayer('VECTOR', outlines.parentId, keys[0] as string, {
    ...appearanceOf(doc.nodes[members[0] as NodeId] as LayerNode),
    x: 0,
    y: 0,
    rotation: 0,
    ...props,
    network,
  }) as VectorNode;
  const changes: Record<NodeId, DesignNode | null> = { [vector.id]: fitVectorNode(vector) };
  for (const id of members) {
    changes[id] = null;
    for (const inside of getDescendantIds(doc, id)) changes[inside] = null;
  }
  // Groups that gave up everything they held go too.
  return { doc: normalizeGroups(setNodes(patchNodes(doc, rekeyed), changes)), id: vector.id };
}

/** The selected layers whose stroke can be turned into a shape: those with an outline and a stroke that shows. */
function strokedLayers(doc: Document, ids: readonly NodeId[]): LayerNode[] {
  const out: LayerNode[] = [];
  for (const id of sortByPaintOrder(doc, topLevelIds(doc, ids))) {
    const node = doc.nodes[id];
    if (isLayer(node) && hasOutline(node) && node.strokeWeight > 0 && hasVisiblePaint(node.strokes)) out.push(node);
  }
  return out;
}

/** Can `outlineStrokes` do anything with this selection? */
export function canOutlineStroke(doc: Document, ids: readonly NodeId[]): boolean {
  return strokedLayers(doc, ids).length > 0;
}

/**
 * Turns strokes into shapes. Each selected layer's stroke becomes a vector
 * layer whose fill is what the stroke was painted with, and which looks the
 * same. A layer that also has a fill keeps it, loses its stroke, and gets
 * the new layer directly above it; a layer that was only a stroke is
 * replaced. Returns the layers that hold the outlines, or null when no
 * selected layer has a stroke to outline.
 */
export function outlineStrokes(doc: Document, ids: readonly NodeId[]): { doc: Document; ids: NodeId[] } | null {
  let next = doc;
  const made: NodeId[] = [];
  for (const node of strokedLayers(doc, ids)) {
    const network = strokeOutline(node);
    if (!network) continue;
    const filled = node.type !== 'LINE' && paintsArea(node);
    const shape: LayerPatch = {
      visible: node.visible,
      locked: node.locked,
      opacity: node.opacity,
      blendMode: node.blendMode,
      constraints: node.constraints,
      x: node.x,
      y: node.y,
      width: node.width,
      height: node.height,
      rotation: node.rotation,
      fills: node.strokes,
      strokes: [],
      network,
      windingRule: 'NONZERO',
    };
    if (filled) {
      // The fill stays where it is; the stroke becomes a layer of its own on top of it.
      const index = getChildIds(next, node.parentId).indexOf(node.id) + 1;
      const { keys, rekeyed } = insertionKeys(next, node.parentId, index, 1);
      const vector = createLayer('VECTOR', node.parentId, keys[0] as string, { ...shape, name: `${node.name} stroke` }) as VectorNode;
      next = setNodes(patchNodes(patchNodes(next, rekeyed), { [node.id]: { strokes: [] } }), { [vector.id]: fitVectorNode(vector) });
      made.push(vector.id);
    } else {
      const vector = createLayer('VECTOR', node.parentId, node.order, { ...shape, name: node.name, effects: node.effects, isMask: node.isMask }) as VectorNode;
      const changes: Record<NodeId, DesignNode | null> = { [node.id]: fitVectorNode({ ...vector, id: node.id }) };
      for (const inside of getDescendantIds(next, node.id)) changes[inside] = null;
      next = setNodes(next, changes);
      made.push(node.id);
    }
  }
  return made.length > 0 ? { doc: next, ids: made } : null;
}

export const BOOLEAN_NAMES: Record<BooleanOperation, string> = {
  UNION: 'Union',
  SUBTRACT: 'Subtract',
  INTERSECT: 'Intersect',
  EXCLUDE: 'Exclude',
};

/** The selected layers a boolean operation can combine, bottom first: shapes, vectors, boolean groups, and groups that hold any. */
function booleanRoots(doc: Document, ids: readonly NodeId[], text = true): NodeId[] {
  return sortByPaintOrder(doc, topLevelIds(doc, ids)).filter((id) => flattenMembers(doc, [id], text).length > 0);
}

/** Whether a layer is only a stroke: a line, or an open path that shows no fill. */
function onlyStroke(node: DesignNode | undefined): boolean {
  if (!isLayer(node) || !node.strokes.some((paint) => paint.visible)) return false;
  if (node.type === 'LINE') return true;
  return node.type === 'VECTOR' && !node.fills.some((paint) => paint.visible) && openRuns(node.network).length > 0;
}

/** Can `booleanNodes` do anything with this selection? It needs at least two layers that have an outline. */
export function canBoolean(doc: Document, ids: readonly NodeId[]): boolean {
  return booleanRoots(doc, ids).length >= 2;
}

/**
 * Combines layers in a boolean group: their union, the bottom-most with the
 * others taken out of it, what they all share, or what an odd number of them
 * cover. The layers become the group's children, where they can still be
 * moved and edited, and the group shows the result with the appearance of
 * the bottom-most shape. Returns null when there are fewer than two layers
 * to combine or when nothing would be left (shapes that do not overlap have
 * no intersection), in which case the document is not changed.
 */
export function booleanNodes(doc: Document, ids: readonly NodeId[], operation: BooleanOperation): { doc: Document; id: NodeId } | null {
  // Text takes part when its letters are to be had; without its font it is left out.
  const texts = flattenMembers(doc, ids, true).filter((id) => doc.nodes[id]?.type === 'TEXT');
  const includeText = texts.length > 0 && texts.every((id) => textNetwork(doc.nodes[id] as TextNode) !== null);
  const roots = booleanRoots(doc, ids, includeText);
  if (roots.length < 2) return null;
  const members = flattenMembers(doc, roots, includeText);
  const includeStrokes = members.some((id) => onlyStroke(doc.nodes[id]));
  const leaf = doc.nodes[members[0] as NodeId];
  const grouped = groupNodes(doc, roots);
  const group = grouped ? grouped.doc.nodes[grouped.id] : undefined;
  if (!grouped || !isLayer(group) || !isLayer(leaf)) return null;
  const look = appearanceOf(leaf);
  delete look.startArrow;
  delete look.endArrow;
  if (includeStrokes) {
    // The strokes are part of the shape now, which is filled in the colour the bottom-most layer shows.
    if (leaf.type === 'LINE' || !leaf.fills.some((paint) => paint.visible)) look.fills = leaf.strokes;
    look.strokes = [];
  }
  const node = createLayer('BOOLEAN_OPERATION', group.parentId, group.order, {
    ...look,
    name: BOOLEAN_NAMES[operation],
    x: group.x,
    y: group.y,
    width: group.width,
    height: group.height,
    operation,
    ...(includeStrokes ? { includeStrokes } : {}),
    ...(includeText ? { includeText } : {}),
  });
  // The group that was just made becomes the boolean group; bringing it up to date works out its result.
  const next = normalizeGroups(setNodes(grouped.doc, { [grouped.id]: { ...node, id: grouped.id } }));
  const result = next.nodes[grouped.id];
  if (!result || result.type !== 'BOOLEAN_OPERATION' || result.network.segments.length === 0) return null;
  return { doc: next, id: grouped.id };
}

/** The selected vector layers that "Split at intersections" can work on: those that are not locked. */
function splittableVectors(doc: Document, ids: readonly NodeId[]): VectorNode[] {
  const out: VectorNode[] = [];
  for (const id of ids) {
    const node = doc.nodes[id];
    if (node && node.type === 'VECTOR' && !node.locked) out.push(node);
  }
  return out;
}

/** Can `splitIntersections` be tried on this selection? (Whether anything crosses is only known by trying.) */
export function canSplitIntersections(doc: Document, ids: readonly NodeId[]): boolean {
  return splittableVectors(doc, ids).length > 0;
}

/**
 * Puts a shared point wherever the segments of each selected vector layer
 * cross each other, cutting both segments there (see `splitAtCrossings`).
 * With `points`, which must belong to a single selected layer, only the
 * crossings of the paths those points are on are split. `crossings` gives,
 * per layer that changed, the points now at its crossings. Returns null when
 * nothing crosses, and leaves the document as it was.
 */
export function splitIntersections(
  doc: Document,
  ids: readonly NodeId[],
  points?: readonly number[],
): { doc: Document; crossings: Record<NodeId, number[]> } | null {
  let next = doc;
  const crossings: Record<NodeId, number[]> = {};
  for (const node of splittableVectors(doc, ids)) {
    const only = points && points.length > 0 ? segmentsOfPaths(node.network, points) : undefined;
    const split = splitAtCrossings(node.network, only);
    if (split.crossings.length === 0) continue;
    next = setNetwork(next, node.id, split.network);
    crossings[node.id] = split.crossings;
  }
  return next === doc ? null : { doc: next, crossings };
}
