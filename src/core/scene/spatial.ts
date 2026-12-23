/**
 * A spatial index of the layers in a long list of siblings.
 *
 * Hit testing, marquees and the renderer ask of every child of a container
 * "is it near here?". For a container with many children, `childrenNear`
 * answers that from a tree of boxes instead of looking at each one. It only
 * ever leaves out children that cannot matter: what it returns is still
 * tested exactly by the caller, so results are the same with it and without.
 *
 * An index belongs to one container and is kept relative to the container's
 * corner, so moving the container leaves it valid. An edit does not throw it
 * away either: `carryIndexes` hands it on to the next document with the
 * children the edit touched marked as moved, and those are always returned.
 * Once too many are marked it is let go.
 *
 * Building one costs more than walking the list, so it is built the second
 * time the same document, or one carried on from it, is asked. An edit that
 * is asked about once (adding a layer, a step in dragging thousands) is
 * answered by the walk.
 */
import { isLayer, type Document, type LayerNode, type NodeId, type NodeMap } from '../document/schema';
import { expandRect, transformedBounds, unionRects, type Rect } from '../math/geometry';
import type { Matrix } from '../math/matrix';
import { hasArc } from './shapes';
import { getChildIds, getWorldBounds, getWorldMatrix } from './tree';

/**
 * Page-space box of everything a question could find in a layer and what is
 * in it, or null when that depends on layers elsewhere (text on a path), in
 * which case the layer is always returned. One index is kept per function.
 */
export type ReachOf = (doc: Document, id: NodeId) => Rect | null;

/**
 * Lists shorter than `minChildren` are quicker to walk. `eager` builds an
 * index the first time it is asked for. Both are changed only by tests.
 */
export const spatialIndex = { minChildren: 64, eager: false };

/** Boxes in one node of the tree. */
const FANOUT = 16;
/** Room for rounding: boxes are kept relative to the container, and compared in the page's coordinates. */
const SLACK = 0.01;

interface SiblingIndex {
  /** The children list it was built from; positions refer to it. */
  ids: readonly NodeId[];
  /** Positions in `ids`, in the order of the tree's lowest boxes. */
  items: Int32Array;
  /** minX, minY, maxX, maxY of each box: first the layers', then each level above. The last box holds everything. */
  boxes: Float64Array;
  /** Where each level starts in `boxes`, counted in boxes, lowest first; then the total. */
  levels: number[];
  /** Children always returned: those whose reach is not known, and masks, which matter to siblings far from them. */
  always: readonly NodeId[];
  /** Children changed since it was built. */
  moved: ReadonlySet<NodeId>;
  positions: Map<NodeId, number>;
}

/** Per document and question, the index of each container; null once it has been asked for but not built. */
const cache = new WeakMap<NodeMap, Map<ReachOf, Map<NodeId, SiblingIndex | null>>>();

function build(doc: Document, parentId: NodeId, ids: readonly NodeId[], reachOf: ReachOf): SiblingIndex {
  const origin = getWorldMatrix(doc, parentId);
  const found: { position: number; box: Rect }[] = [];
  const always: NodeId[] = [];
  ids.forEach((id, position) => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return;
    const box = node.isMask ? null : reachOf(doc, id);
    if (box && Number.isFinite(box.x + box.y + box.width + box.height)) found.push({ position, box });
    else always.push(id);
  });
  // Neighbours share a box: cut into columns by x, and each column into boxes by y.
  found.sort((a, b) => a.box.x + a.box.width / 2 - b.box.x - b.box.width / 2);
  const column = FANOUT * Math.max(1, Math.ceil(Math.sqrt(found.length / FANOUT)));
  const packed: typeof found = [];
  for (let i = 0; i < found.length; i += column) {
    packed.push(...found.slice(i, i + column).sort((a, b) => a.box.y + a.box.height / 2 - b.box.y - b.box.height / 2));
  }

  const levels = [0];
  let total = packed.length;
  for (let count = packed.length; count > 1; ) {
    levels.push(total);
    count = Math.ceil(count / FANOUT);
    total += count;
  }
  levels.push(total);
  const boxes = new Float64Array(total * 4);
  packed.forEach(({ box }, i) => {
    boxes[i * 4] = box.x - origin[4] - SLACK;
    boxes[i * 4 + 1] = box.y - origin[5] - SLACK;
    boxes[i * 4 + 2] = box.x + box.width - origin[4] + SLACK;
    boxes[i * 4 + 3] = box.y + box.height - origin[5] + SLACK;
  });
  for (let level = 1; level < levels.length - 1; level++) {
    const below = levels[level - 1] as number;
    const start = levels[level] as number;
    const end = levels[level + 1] as number;
    for (let i = start; i < end; i++) {
      let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
      const first = below + (i - start) * FANOUT;
      for (let k = first; k < Math.min(first + FANOUT, start); k++) {
        minX = Math.min(minX, boxes[k * 4] as number);
        minY = Math.min(minY, boxes[k * 4 + 1] as number);
        maxX = Math.max(maxX, boxes[k * 4 + 2] as number);
        maxY = Math.max(maxY, boxes[k * 4 + 3] as number);
      }
      boxes.set([minX, minY, maxX, maxY], i * 4);
    }
  }
  return { ids, items: Int32Array.from(packed, (p) => p.position), boxes, levels, always, moved: new Set(), positions: new Map(ids.map((id, i) => [id, i])) };
}

function search(index: SiblingIndex, minX: number, minY: number, maxX: number, maxY: number, out: Set<number>): void {
  const { boxes, levels, items } = index;
  if (items.length === 0) return;
  const visit = (level: number, i: number): void => {
    if ((boxes[i * 4] as number) > maxX || (boxes[i * 4 + 1] as number) > maxY || (boxes[i * 4 + 2] as number) < minX || (boxes[i * 4 + 3] as number) < minY) return;
    if (level === 0) {
      out.add(items[i] as number);
      return;
    }
    const start = levels[level] as number;
    const first = (levels[level - 1] as number) + (i - start) * FANOUT;
    for (let k = first; k < Math.min(first + FANOUT, start); k++) visit(level - 1, k);
  };
  visit(levels.length - 2, (levels[levels.length - 1] as number) - 1);
}

/**
 * The positions, in `getChildIds(doc, parentId)` and in its order, of the
 * children that may reach into `rect` (page space), and of every mask among
 * them. Null means "look at all of them": the list is short, there is no index
 * yet, or the container is turned (boxes measured in the page do not follow it).
 */
export function childrenNear(doc: Document, parentId: NodeId, rect: Rect, reachOf: ReachOf): readonly number[] | null {
  const ids = getChildIds(doc, parentId);
  if (ids.length < spatialIndex.minChildren) return null;
  const origin = getWorldMatrix(doc, parentId);
  if (origin[0] !== 1 || origin[1] !== 0 || origin[2] !== 0 || origin[3] !== 1) return null;
  let kinds = cache.get(doc.nodes);
  if (!kinds) cache.set(doc.nodes, (kinds = new Map()));
  let indexes = kinds.get(reachOf);
  if (!indexes) kinds.set(reachOf, (indexes = new Map()));
  let index = indexes.get(parentId);
  if (index === undefined && !spatialIndex.eager) {
    indexes.set(parentId, null);
    return null;
  }
  if (!index || index.ids !== ids) indexes.set(parentId, (index = build(doc, parentId, ids, reachOf)));

  const x = rect.x - origin[4];
  const y = rect.y - origin[5];
  const near = new Set<number>();
  search(index, x, y, x + rect.width, y + rect.height, near);
  for (const id of index.always) near.add(index.positions.get(id) as number);
  for (const id of index.moved) near.add(index.positions.get(id) as number);
  return [...near].sort((a, b) => a - b);
}

/**
 * Hands the indexes of `prev` on to `next`, a document with the same tree in
 * which only the layers `changed` differ. Called by the mutation primitives.
 */
export function carryIndexes(prev: NodeMap, next: NodeMap, changed: readonly NodeId[]): void {
  const kinds = cache.get(prev);
  if (!kinds || cache.has(next)) return;
  // What each container has to mark: the child that changed, or that holds what did.
  const marks = new Map<NodeId, Set<NodeId>>();
  for (const id of changed) {
    let child = id;
    for (let parentId = next[child]?.parentId; parentId != null; parentId = next[child]?.parentId) {
      let set = marks.get(parentId);
      if (!set) marks.set(parentId, (set = new Set()));
      // Marked already, and so is all it is in.
      if (set.has(child)) break;
      set.add(child);
      child = parentId;
    }
  }
  const carried = new Map<ReachOf, Map<NodeId, SiblingIndex | null>>();
  for (const [reachOf, indexes] of kinds) {
    const kept = new Map<NodeId, SiblingIndex | null>();
    for (const [parentId, index] of indexes) {
      const marked = marks.get(parentId);
      if (!marked) {
        kept.set(parentId, index);
        continue;
      }
      // While many layers move at once an index would be let go at the next step, so none is built.
      const moved = index ? new Set([...index.moved, ...marked]) : marked;
      if (moved.size > Math.max(32, (index?.ids.length ?? 0) / 16)) continue;
      kept.set(parentId, index && { ...index, moved });
    }
    carried.set(reachOf, kept);
  }
  cache.set(next, carried);
}

/** The box of a layer's own points in its own space. A vector's curves stay within the hull of their points and handles. */
function ownBox(node: LayerNode): Rect {
  const box = { x: 0, y: 0, width: node.width, height: node.height };
  if (node.type !== 'VECTOR' && node.type !== 'BOOLEAN_OPERATION') return box;
  let [minX, minY, maxX, maxY] = [0, 0, node.width, node.height];
  const add = (x: number, y: number): void => {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  };
  const { vertices, segments } = node.network;
  for (const v of vertices) add(v.x, v.y);
  for (const s of segments) {
    const a = vertices[s.start];
    const b = vertices[s.end];
    if (a) add(a.x + s.tangentStart.x, a.y + s.tangentStart.y);
    if (b) add(b.x + s.tangentEnd.x, b.y + s.tangentEnd.y);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

/** The page-space box a layer itself can be clicked in: its points, and half its stroke round them. */
function ownReach(doc: Document, id: NodeId, node: LayerNode): Rect {
  const own = ownBox(node);
  // Half the stroke, measured along the layer's own sides: on the page the corner of a turned layer reaches further.
  let edge = Math.max(0, node.strokeWeight / 2) * Math.SQRT2;
  // An arc is made of curves that bulge a hair (under 0.03%) outside the true ellipse.
  if (node.type === 'ELLIPSE' && hasArc(node)) edge += Math.max(node.width, node.height) * 0.0003;
  const m = getWorldMatrix(doc, id);
  // The box's own corner, which for a vector may lie outside the layer's.
  const at: Matrix = [m[0], m[1], m[2], m[3], m[0] * own.x + m[2] * own.y + m[4], m[1] * own.x + m[3] * own.y + m[5]];
  return expandRect(transformedBounds(at, own.width, own.height), edge);
}

/**
 * Where a layer, or anything in it, can be clicked, or found by a marquee
 * that looks inside only what it touches. What a frame clips cannot be. An
 * instance's slots take a dropped layer wherever they are, so what is in an
 * instance counts.
 */
export const clickReach: ReachOf = (doc, id) => {
  const node = doc.nodes[id];
  if (!isLayer(node) || (node.type === 'TEXT' && node.textPath)) return null;
  const own = ownReach(doc, id, node);
  if (node.type === 'FRAME' && node.clipsContent && node.kind !== 'INSTANCE') return own;
  const parts = [own];
  for (const childId of getChildIds(doc, id)) {
    if (!isLayer(doc.nodes[childId])) continue;
    const inner = clickReach(doc, childId);
    if (!inner) return null;
    parts.push(inner);
  }
  return unionRects(parts);
};

/** Where a plain marquee finds a layer on the page or one directly in it, clipped or not; in a section, as on the page. */
export const marqueeReach: ReachOf = (doc, id) => {
  const node = doc.nodes[id];
  const section = node?.type === 'FRAME' && node.kind === 'SECTION';
  return unionRects([getWorldBounds(doc, id), ...getChildIds(doc, id).map((part) => (section ? marqueeReach(doc, part) : null) ?? getWorldBounds(doc, part))]);
};
