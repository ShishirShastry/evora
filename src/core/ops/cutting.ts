import { isConnector } from '../board/connectors';
import { patchNodes, setNodes } from '../document/mutate';
import { createId } from '../ids';
import { isLayer, type DesignNode, type Document, type LayerNode, type NodeId, type VectorNetwork, type VectorNode } from '../document/schema';
import type { Point } from '../math/geometry';
import { applyToPoint, invert } from '../math/matrix';
import { getAncestorIds, getChildIds, getDescendantIds, getWorldMatrix, topLevelIds } from '../scene/tree';
import { cutAlong, cutAt, eraseFrom, type CutPart } from '../vector/cutting';
import { fitVectorNode } from '../vector/fit';
import { networkFromStroke } from '../vector/fitCurve';
import { mapNetwork } from '../vector/network';
import { combineNetworks, hasOutline } from '../vector/shapes';
import { strokeOutline } from '../vector/stroke';
import { createLayer } from '../document/factory';
import { normalizeGroups } from './groups';
import { insertionKeys } from './ordering';
import { vectorOf } from './vector';

/**
 * The Eraser and the Knife on the canvas: both work on the shapes they pass
 * over. Those that are selected come first; when none of them is touched, or
 * none is selected, every shape that is.
 */

/** A shape these tools may change: one with an outline of its own, shown, not locked, and not a part of an instance. */
function changeable(doc: Document, node: LayerNode): boolean {
  if (!hasOutline(node) || node.sourceId !== null) return false;
  // A connector's path is worked out from what it joins.
  if (isConnector(node)) return false;
  return [node.id, ...getAncestorIds(doc, node.id)].every((id) => {
    const each = doc.nodes[id];
    return !isLayer(each) || (each.visible && !each.locked);
  });
}

/** The shapes in a list of layers, and in whatever is in them. A boolean group is one shape. */
function shapesIn(doc: Document, ids: readonly NodeId[]): NodeId[] {
  const out: NodeId[] = [];
  const walk = (id: NodeId): void => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return;
    if (node.type === 'FRAME' || node.type === 'GROUP') getChildIds(doc, id).forEach(walk);
    else if (changeable(doc, node)) out.push(id);
  };
  topLevelIds(doc, ids).forEach(walk);
  return out;
}

export interface CutResult {
  doc: Document;
  /** The layers that were changed or made, for those of the page that can stay selected. */
  ids: NodeId[];
}

/** What a tool does to one shape: its parts, or null where it leaves it alone. `toLocal` takes a point of the page into the shape's space. */
type Work = (node: VectorNode, toLocal: (p: Point) => Point) => CutPart[] | null;

function work(doc: Document, pageId: NodeId, selection: readonly NodeId[], separate: boolean, change: Work): CutResult | null {
  const tryOn = (ids: readonly NodeId[]): CutResult | null => {
    let next = doc;
    const touched: NodeId[] = [];
    for (const id of ids) {
      const node = doc.nodes[id] as LayerNode;
      const vector = vectorOf(node);
      if (!vector) continue;
      const matrix = invert(getWorldMatrix({ ...doc, nodes: { ...doc.nodes, [id]: vector } }, id));
      const parts = change(vector, (p) => applyToPoint(matrix, p));
      if (!parts) continue;
      const made = replaceWith(next, vector, parts, separate);
      next = made.doc;
      touched.push(...made.ids);
    }
    return next === doc ? null : { doc: normalizeGroups(next), ids: touched };
  };
  const chosen = shapesIn(doc, selection);
  return (chosen.length > 0 ? tryOn(chosen) : null) ?? tryOn(shapesIn(doc, getChildIds(doc, pageId)));
}

/** Puts what is left of a shape in its place: in the one layer, or `separate` in a layer for each part. */
function replaceWith(doc: Document, vector: VectorNode, parts: readonly CutPart[], separate: boolean): { doc: Document; ids: NodeId[] } {
  const changes: Record<NodeId, DesignNode | null> = {};
  // The shapes that a boolean group was made of go with it.
  for (const id of getDescendantIds(doc, vector.id)) changes[id] = null;
  if (parts.length === 0) return { doc: setNodes(doc, { ...changes, [vector.id]: null }), ids: [] };

  const ended = vector.startArrow !== 'NONE' || vector.endArrow !== 'NONE' || vector.startCap !== undefined || vector.endCap !== undefined;
  // Pieces of a line that has something at its ends each need ends of their own: only those that were there before keep it.
  const apart = separate || (ended && parts.some((part) => part.ends !== null));
  const wanted: CutPart[] = apart || parts.length === 1 ? [...parts] : [{ network: combineNetworks(parts.map((part) => part.network)), ends: null }];
  const { cornerRadius: _radius, pathEffects: _effects, regionFills: _fills, ...look } = vector;
  const made = wanted.map((part, i): VectorNode => {
    const node: VectorNode = { ...look, windingRule: 'NONZERO', network: part.network, ...(part.regionFills ? { regionFills: part.regionFills } : {}) };
    if (ended && part.ends) {
      if (!part.ends.start) Object.assign(node, { startArrow: 'NONE', startCap: undefined });
      if (!part.ends.end) Object.assign(node, { endArrow: 'NONE', endCap: undefined });
    }
    if (i > 0) node.id = createId();
    return fitVectorNode(node);
  });
  const index = getChildIds(doc, vector.parentId).indexOf(vector.id);
  const { keys, rekeyed } = made.length > 1 ? insertionKeys(doc, vector.parentId, index + 1, made.length - 1) : { keys: [], rekeyed: {} };
  made.forEach((node, i) => {
    changes[node.id] = i === 0 ? node : { ...node, order: keys[i - 1] as string };
  });
  return { doc: setNodes(patchNodes(doc, rekeyed), changes), ids: made.map((node) => node.id) };
}

/** What an eraser of some width covers along a path: closed outlines, in the path's own space. */
export function eraserSwath(path: readonly Point[], width: number): VectorNetwork | null {
  const points = path.filter((p, i) => i === 0 || Math.hypot(p.x - (path[i - 1] as Point).x, p.y - (path[i - 1] as Point).y) > width / 50);
  const first = points[0];
  if (!first || !(width > 0)) return null;
  const end = points[points.length - 1] as Point;
  // A press without a drag rubs out one dot: a line far shorter than it is wide.
  const network = points.length < 2 || (points.length === 2 && Math.hypot(end.x - first.x, end.y - first.y) < width / 1000) ? networkFromStroke([first, { x: first.x + width / 1000, y: first.y }], width / 5000) : networkFromStroke(points, width / 40);
  if (network.segments.length === 0) return null;
  return strokeOutline(createLayer('VECTOR', '', '', { network, strokeWeight: width, strokeAlign: 'CENTER', strokeCap: 'ROUND', strokeJoin: 'ROUND' }));
}

/** Rubs out what an eraser of `width` covers along a path of page points. Null when it touches no shape. */
export function eraseAlong(doc: Document, pageId: NodeId, selection: readonly NodeId[], path: readonly Point[], width: number): CutResult | null {
  const swath = eraserSwath(path, width);
  if (!swath) return null;
  return work(doc, pageId, selection, false, (node, toLocal) => eraseFrom(node, mapNetwork(swath, toLocal)));
}

/** Cuts shapes in pieces along a straight line between two page points, each piece a layer. Null when it cuts none. */
export function cutLayers(doc: Document, pageId: NodeId, selection: readonly NodeId[], from: Point, to: Point): CutResult | null {
  return work(doc, pageId, selection, true, (node, toLocal) => cutAlong(node, toLocal(from), toLocal(to)));
}

/** Cuts the outline nearest to a page point open, within `reach` of it. Null when none is that near. */
export function cutLayersAt(doc: Document, pageId: NodeId, selection: readonly NodeId[], at: Point, reach: number): CutResult | null {
  let done = false;
  return work(doc, pageId, selection, true, (node, toLocal) => {
    if (done) return null;
    const parts = cutAt(node, toLocal(at), reach);
    if (parts) done = true;
    return parts;
  });
}
