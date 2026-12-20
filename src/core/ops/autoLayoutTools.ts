import { patchNodes } from '../document/mutate';
import { isFrame, isLayer, type Document, type FrameNode, type LayerNode, type LayerPatch, type NodeId, type TextTruncation } from '../document/schema';
import { transformedBounds, type Rect } from '../math/geometry';
import { isAutoLayout } from '../layout/autoLayout';
import { getAncestorIds, getChildIds, getLocalMatrix } from '../scene/tree';
import { convertFrame, readArrangement } from './autoLayout';

/**
 * Further Auto Layout operations, beside those in `autoLayout.ts`: the frame
 * settings added without a schema version (strokes in the layout, canvas
 * stacking), text truncation, removing Auto Layout from a whole tree, and
 * suggesting Auto Layout for frames whose children already sit in a clean row
 * or column.
 */

function framesIn(doc: Document, ids: readonly NodeId[]): FrameNode[] {
  return ids.map((id) => doc.nodes[id]).filter((node): node is FrameNode => isAutoLayout(node));
}

/** Whether the frames' own strokes take room in their layout, as padding does ("Include strokes in layout"). */
export function setStrokesIncludedInLayout(doc: Document, ids: readonly NodeId[], included: boolean): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const frame of framesIn(doc, ids)) patches[frame.id] = { strokesIncludedInLayout: included };
  return patchNodes(doc, patches);
}

/** Canvas stacking: whether the first item of each frame's flow is drawn on top (true) or the last (false, the default). */
export function setCanvasStacking(doc: Document, ids: readonly NodeId[], firstOnTop: boolean): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const frame of framesIn(doc, ids)) patches[frame.id] = { itemReverseZIndex: firstOnTop };
  return patchNodes(doc, patches);
}

/** Sets how texts that do not fit are cut short. */
export function setTextTruncation(doc: Document, ids: readonly NodeId[], truncation: TextTruncation): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) if (doc.nodes[id]?.type === 'TEXT') patches[id] = { textTruncation: truncation };
  return patchNodes(doc, patches);
}

/** Sets the most lines texts show, or null for no limit. Max lines and a maximum height exclude each other: the height limit is dropped. */
export function setMaxLines(doc: Document, ids: readonly NodeId[], maxLines: number | null): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) {
    const node = doc.nodes[id];
    if (node?.type !== 'TEXT') continue;
    const lines = maxLines === null || !Number.isFinite(maxLines) ? null : Math.max(1, Math.round(maxLines));
    patches[id] = lines === null ? { maxLines: null } : { maxLines: lines, maxHeight: null };
  }
  return patchNodes(doc, patches);
}

/**
 * "Remove all Auto Layout": switches it off for the frames and every frame
 * inside them. Every layer stays exactly where the layouts last put it, at
 * that size; what hugged or filled becomes fixed (see `settleSizing`).
 */
export function removeAllAutoLayout(doc: Document, ids: readonly NodeId[]): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  const visit = (id: NodeId): void => {
    if (isAutoLayout(doc.nodes[id])) patches[id] = { layoutMode: 'NONE' };
    for (const child of getChildIds(doc, id)) visit(child);
  };
  for (const id of ids) visit(id);
  return patchNodes(doc, patches);
}

/** Within this many pixels a suggested layout counts as reproducing where things are. */
const TOLERANCE = 1;

/**
 * Whether boxes already sit exactly as a row or a column would put them: in
 * order along the direction without overlapping, with the same gap between
 * each two (within a pixel), and lined up across it by their starts, middles
 * or ends. Only then does switching Auto Layout on move nothing.
 */
export function isCleanArrangement(rects: readonly Rect[]): boolean {
  if (rects.length === 0) return false;
  if (rects.length === 1) return true;
  const found = readArrangement(rects);
  const along = found.mode === 'HORIZONTAL';
  const start = (rect: Rect): number => (along ? rect.x : rect.y);
  const size = (rect: Rect): number => (along ? rect.width : rect.height);
  const gaps: number[] = [];
  for (let i = 1; i < found.order.length; i++) {
    const before = rects[found.order[i - 1] as number] as Rect;
    const after = rects[found.order[i] as number] as Rect;
    gaps.push(start(after) - (start(before) + size(before)));
  }
  if (gaps.some((gap) => gap < -TOLERANCE)) return false;
  if (gaps.some((gap) => Math.abs(gap - found.spacing) > TOLERANCE)) return false;
  const crossStart = (rect: Rect): number => (along ? rect.y : rect.x);
  const crossSize = (rect: Rect): number => (along ? rect.height : rect.width);
  const lined = (value: (rect: Rect) => number): boolean => rects.every((rect) => Math.abs(value(rect) - value(rects[0] as Rect)) <= TOLERANCE);
  return lined(crossStart) || lined((rect) => crossStart(rect) + crossSize(rect) / 2) || lined((rect) => crossStart(rect) + crossSize(rect));
}

/**
 * "Suggest Auto Layout". Looks at the frames given and every plain frame
 * inside them, innermost first, and switches Auto Layout on for each whose
 * visible children already sit in a clean row or column (see
 * `isCleanArrangement`), reading gap, padding and alignment off them. It is
 * deterministic and local, and moves nothing by more than a pixel: a frame
 * whose children overlap, are rotated, or are spread unevenly is left as it is.
 * Returns the document and the frames that were given a layout.
 */
export function suggestAutoLayout(doc: Document, ids: readonly NodeId[]): { doc: Document; converted: NodeId[] } {
  const candidates = new Set<NodeId>();
  const visit = (id: NodeId): void => {
    const node = doc.nodes[id];
    if (isFrame(node) && node.layoutMode === 'NONE' && node.kind !== 'INSTANCE' && node.sourceId === null) candidates.add(id);
    if (isFrame(node) && node.kind === 'INSTANCE') return;
    for (const child of getChildIds(doc, id)) visit(child);
  };
  for (const id of ids) visit(id);
  const ordered = [...candidates].sort((a, b) => getAncestorIds(doc, b).length - getAncestorIds(doc, a).length || (a < b ? -1 : 1));
  let next = doc;
  const converted: NodeId[] = [];
  for (const id of ordered) {
    const frame = next.nodes[id];
    if (!isFrame(frame)) continue;
    const children = getChildIds(next, id)
      .map((childId) => next.nodes[childId])
      .filter((child): child is LayerNode => isLayer(child) && child.visible);
    if (children.length < 2 || children.some((child) => child.rotation !== 0 || child.isMask)) continue;
    const rects = children.map((child) => transformedBounds(getLocalMatrix(child), child.width, child.height));
    if (!isCleanArrangement(rects)) continue;
    // A frame that sits in another frame's layout keeps its size; one on its own keeps it too where it cannot hug exactly.
    next = convertFrame(next, frame);
    converted.push(id);
  }
  return { doc: next, converted };
}
