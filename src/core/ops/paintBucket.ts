import { isConnector } from '../board/connectors';
import { patchNodes, setNodes } from '../document/mutate';
import { isLayer, type Document, type LayerNode, type NodeId, type Paint, type VectorNode } from '../document/schema';
import type { Point } from '../math/geometry';
import { applyToPoint, invert } from '../math/matrix';
import { inFrame } from '../scene/hitTest';
import { getChildIds, getWorldMatrix, topLevelIds } from '../scene/tree';
import { splitAtCrossings } from '../vector/boolean';
import { roundedNetworkOf } from '../vector/corners';
import { networkGeometry, pointInNetworkFill } from '../vector/network';
import { carryRegionFills, fillsOfRegion, regionAt, regionsOf, withRegionFills, type Region } from '../vector/regions';
import { hasOutline, shapeNetwork } from '../vector/shapes';

/**
 * The Paint bucket: fills the area under the pointer. In a vector that is
 * the smallest area its lines enclose, crossings included, whether it was
 * filled before or not; any other shape is filled as a whole.
 */
export interface BucketTarget {
  id: NodeId;
  /** The area's outline and holes in the layer's own space, to be filled by the even-odd rule. */
  polygons: Point[][];
  /** In a vector: the region. */
  region: Region | null;
}

/** Past this many segments a vector is taken as it is, without looking for crossings. */
const MANY_SEGMENTS = 2000;

const splitCache = new WeakMap<VectorNode, VectorNode>();

/** A vector with points where its lines cross, so that each area between them is a region, painted as before. */
export function withCrossingsSplit(node: VectorNode): VectorNode {
  // A layer of an instance keeps the points of its component.
  if (node.sourceId !== null || node.network.segments.length > MANY_SEGMENTS) return node;
  const cached = splitCache.get(node);
  if (cached) return cached;
  const split = splitAtCrossings(node.network).network;
  let out = node;
  if (split !== node.network) {
    out = { ...node, network: split };
    const carried = carryRegionFills(node, out);
    if (carried !== out.regionFills) out = { ...out, regionFills: carried } as VectorNode;
    // Lines that branch enclose areas that are all filled: those that were not are left empty by themselves.
    const before = roundedNetworkOf(node);
    for (const region of regionsOf(out)) {
      if (!region.filled || fillsOfRegion(out, region) || pointInNetworkFill(before, region.inside, node.windingRule)) continue;
      out = { ...out, regionFills: withRegionFills(out, region, []) } as VectorNode;
    }
  }
  splitCache.set(node, out);
  return out;
}

/** The area a press at a page point fills, going by the selected layers first. Null over nothing that can be filled. */
export function bucketTarget(doc: Document, pageId: NodeId, selection: readonly NodeId[], world: Point): BucketTarget | null {
  const search = (ids: readonly NodeId[]): BucketTarget | null => {
    for (let i = ids.length - 1; i >= 0; i--) {
      const id = ids[i] as NodeId;
      const node = doc.nodes[id];
      if (!isLayer(node) || !node.visible || node.locked) continue;
      const local = applyToPoint(invert(getWorldMatrix(doc, id)), world);
      if (node.type === 'GROUP' || node.type === 'FRAME') {
        if (node.type === 'FRAME' && node.clipsContent && !inFrame(node, local)) continue;
        const found = search(getChildIds(doc, id));
        if (found) return found;
      } else if (hasOutline(node) && node.type !== 'LINE' && local.x >= -1 && local.y >= -1 && local.x <= node.width + 1 && local.y <= node.height + 1) {
        const found = inShape(node, local);
        if (found) return found;
      }
    }
    return null;
  };
  return (selection.length > 0 ? search(topLevelIds(doc, selection)) : null) ?? search(getChildIds(doc, pageId));
}

function inShape(node: LayerNode, local: Point): BucketTarget | null {
  if (node.type === 'VECTOR') {
    if (isConnector(node)) return null;
    const region = regionAt(regionsOf(withCrossingsSplit(node)), local);
    return region ? { id: node.id, polygons: region.polygons, region } : null;
  }
  const network = shapeNetwork(node);
  if (!network || !pointInNetworkFill(network, local, 'NONZERO')) return null;
  return { id: node.id, polygons: networkGeometry(network).loopPolygons, region: null };
}

const samePaint = (a: Paint | undefined, b: Paint | null): boolean => a !== undefined && b !== null && JSON.stringify(a) === JSON.stringify(b);

/** Fills an area with a paint, or with null takes its fill away. Returns the same document when it is that way already. */
export function fillTarget(doc: Document, target: BucketTarget, paint: Paint | null): Document {
  const node = doc.nodes[target.id];
  if (!isLayer(node)) return doc;
  const fills = paint ? [paint] : [];
  const same = (now: readonly Paint[]): boolean => (paint ? now.length === 1 && samePaint(now[0], paint) : now.length === 0);
  if (node.type !== 'VECTOR' || !target.region) return same(node.fills) ? doc : patchNodes(doc, { [node.id]: { fills } });

  const { region } = target;
  const ready = withCrossingsSplit(node);
  const own = fillsOfRegion(ready, region);
  if (same(own ?? (region.filled ? node.fills : []))) return doc;
  // A vector with one area only is filled as any shape is.
  if (region.filled && regionsOf(ready).length === 1) return patchNodes(doc, { [node.id]: { fills, regionFills: undefined } });
  const back = same(region.filled ? node.fills : []);
  return setNodes(doc, { [node.id]: { ...ready, regionFills: withRegionFills(ready, region, back ? null : fills) } as VectorNode });
}
