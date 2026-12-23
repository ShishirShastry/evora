import { createLayer, nextLayerName } from '../document/factory';
import { patchNodes, setNodes } from '../document/mutate';
import { isFrame, isLayer, type Document, type FrameNode, type LayerNode, type LayerPatch, type NodeId } from '../document/schema';
import { isInFlow } from '../layout/autoLayout';
import { transformedBounds, unionRects, type Rect } from '../math/geometry';
import { applyToPoint, invert, multiply } from '../math/matrix';
import { getAncestorIds, getChildIds, getLocalMatrix, getWorldBounds, getWorldMatrix, sortByPaintOrder, topLevelIds } from '../scene/tree';
import { reparentNodes } from './arrange';
import { setLayoutSizing } from './autoLayout';
import { insertionKeys } from './ordering';
import { clean, MIN_SIZE, moveNodesBy } from './transform';

/**
 * Three layout conveniences for the canvas: "Resize to fit", "Frame
 * selection" and "Tidy up". Each returns a new document, or the same one when
 * there is nothing to do.
 */

/** Space kept round the layers of a section, in page units. */
export const SECTION_PADDING = 40;

const isSectionFrame = (node: unknown): boolean => isFrame(node as LayerNode | undefined) && (node as FrameNode).kind === 'SECTION';

// ------------------------------------------------------------ resize to fit

/** The bounds of a frame's visible children, in the frame's own space. */
function contentBounds(doc: Document, frame: FrameNode): Rect | null {
  const rects: Rect[] = [];
  for (const id of getChildIds(doc, frame.id)) {
    const child = doc.nodes[id];
    if (isLayer(child) && child.visible) rects.push(transformedBounds(getLocalMatrix(child), child.width, child.height));
  }
  return unionRects(rects);
}

/** The selected frames that can be fitted: those that show something and whose size is their own (not an instance's). */
function fittable(doc: Document, ids: readonly NodeId[]): FrameNode[] {
  return ids
    .map((id) => doc.nodes[id])
    .filter((node): node is FrameNode => isFrame(node) && node.kind !== 'INSTANCE' && node.sourceId === null && contentBounds(doc, node) !== null);
}

export function canResizeToFit(doc: Document, ids: readonly NodeId[]): boolean {
  return fittable(doc, ids).length > 0;
}

function fitFrame(doc: Document, frame: FrameNode): Document {
  if (frame.layoutMode !== 'NONE') {
    return setLayoutSizing(setLayoutSizing(doc, [frame.id], 'horizontal', 'HUG'), [frame.id], 'vertical', 'HUG');
  }
  const content = contentBounds(doc, frame);
  if (!content) return doc;
  const pad = isSectionFrame(frame) ? SECTION_PADDING : 0;
  const left = content.x - pad;
  const top = content.y - pad;
  const width = Math.max(MIN_SIZE, clean(content.width + pad * 2));
  const height = Math.max(MIN_SIZE, clean(content.height + pad * 2));
  // A frame turns about its own centre, so the new centre goes where the old frame of reference says it is.
  const center = applyToPoint(getLocalMatrix(frame), { x: left + width / 2, y: top + height / 2 });
  const patches: Record<NodeId, LayerPatch> = {
    [frame.id]: {
      x: clean(center.x - width / 2),
      y: clean(center.y - height / 2),
      width,
      height,
      // A frame that filled the layout it is in would be stretched straight back.
      ...(frame.layoutSizingHorizontal === 'FILL' ? { layoutSizingHorizontal: 'FIXED' as const } : {}),
      ...(frame.layoutSizingVertical === 'FILL' ? { layoutSizingVertical: 'FIXED' as const } : {}),
      ...(frame.guides.length > 0 ? { guides: frame.guides.map((guide) => ({ ...guide, position: clean(guide.position - (guide.axis === 'X' ? left : top)) })) } : {}),
    },
  };
  for (const id of getChildIds(doc, frame.id)) {
    const child = doc.nodes[id];
    if (isLayer(child)) patches[id] = { x: clean(child.x - left), y: clean(child.y - top) };
  }
  return patchNodes(doc, patches);
}

/**
 * "Resize to fit": each selected frame shrinks or grows to the bounds of its
 * visible children, which stay where they are on the page whatever their
 * constraints. A frame with Auto Layout is set to hug instead, and a section
 * keeps its usual space round what it holds.
 */
export function resizeToFit(doc: Document, ids: readonly NodeId[]): Document {
  // Innermost first, so that a frame is fitted to frames that have their final size.
  const ordered = fittable(doc, ids)
    .map((frame) => ({ id: frame.id, depth: getAncestorIds(doc, frame.id).length }))
    .sort((a, b) => b.depth - a.depth);
  return ordered.reduce((next, { id }) => fitFrame(next, next.nodes[id] as FrameNode), doc);
}

// --------------------------------------------------------- frame selection

/** The layers that "Frame selection" would wrap, bottom first; empty when it cannot. */
function framable(doc: Document, ids: readonly NodeId[]): NodeId[] {
  const members = sortByPaintOrder(doc, topLevelIds(doc, ids)).filter((id) => isLayer(doc.nodes[id]));
  // A section sits only on a page or in another section, never in a frame.
  return members.some((id) => isSectionFrame(doc.nodes[id])) ? [] : members;
}

export function canFrameSelection(doc: Document, ids: readonly NodeId[]): boolean {
  return framable(doc, ids).length > 0;
}

/**
 * "Frame selection": puts layers into a new plain frame of exactly their
 * bounds. The frame takes the place of the top-most of them in that layer's
 * parent, has no fill, clips nothing, and the layers keep their places on the
 * page and their stacking order. In an Auto Layout frame the new frame takes a
 * place in the flow, so that layout may then move it.
 */
export function frameNodes(doc: Document, ids: readonly NodeId[]): { doc: Document; id: NodeId } | null {
  const members = framable(doc, ids);
  const top = doc.nodes[members[members.length - 1] as NodeId];
  if (!isLayer(top)) return null;
  const parentId = top.parentId;
  const toParent = invert(getWorldMatrix(doc, parentId));
  const bounds = unionRects(
    members.map((id) => {
      const node = doc.nodes[id] as LayerNode;
      return transformedBounds(multiply(toParent, getWorldMatrix(doc, id)), node.width, node.height);
    }),
  );
  if (!bounds) return null;

  const exclude = new Set(members);
  const siblings = getChildIds(doc, parentId);
  const index = siblings.slice(0, siblings.indexOf(top.id)).filter((id) => !exclude.has(id)).length;
  const { keys, rekeyed } = insertionKeys(doc, parentId, index, 1, exclude);
  const frame = createLayer('FRAME', parentId, keys[0] as string, {
    name: nextLayerName(doc, 'FRAME'),
    x: clean(bounds.x),
    y: clean(bounds.y),
    width: Math.max(MIN_SIZE, clean(bounds.width)),
    height: Math.max(MIN_SIZE, clean(bounds.height)),
    fills: [],
    clipsContent: false,
  });
  const next = setNodes(patchNodes(doc, rekeyed), { [frame.id]: frame });
  return { doc: reparentNodes(next, members, frame.id), id: frame.id };
}

// ----------------------------------------------------------------- tidy up

/** The gap used when layers overlap so much that there is none to read off them. */
const DEFAULT_GAP = 10;

export interface TidyItem {
  id: NodeId;
  box: Rect;
}

type Item = TidyItem;

/** The selected layers that can be put in a row, a column or a grid, with their boxes on the page. */
export function tidyable(doc: Document, ids: readonly NodeId[]): Item[] {
  return topLevelIds(doc, ids)
    // Layers an Auto Layout frame places are tidy already, and would be put straight back.
    .filter((id) => isLayer(doc.nodes[id]) && !isInFlow(doc, doc.nodes[id] as LayerNode))
    .map((id) => ({ id, box: getWorldBounds(doc, id) }));
}

export function canTidyUp(doc: Document, ids: readonly NodeId[]): boolean {
  return tidyable(doc, ids).length >= 2;
}

/** Sorts boxes into bands along an axis: those that overlap by at least half of the smaller one share a band. */
export function bands(items: readonly Item[], start: (box: Rect) => number, size: (box: Rect) => number): Item[][] {
  const middle = (item: Item): number => start(item.box) + size(item.box) / 2;
  const out: Item[][] = [];
  for (const item of [...items].sort((a, b) => middle(a) - middle(b))) {
    const band = out[out.length - 1];
    const first = band?.[0]?.box;
    if (band && first) {
      const overlap = Math.min(start(first) + size(first), start(item.box) + size(item.box)) - Math.max(start(first), start(item.box));
      if (overlap >= Math.min(size(first), size(item.box)) / 2) {
        band.push(item);
        continue;
      }
    }
    out.push([item]);
  }
  return out;
}

const averageGap = (gaps: readonly number[]): number => (gaps.length === 0 ? DEFAULT_GAP : Math.round(gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length));

/** The average gap between neighbouring tracks (rows or columns), each as wide as the boxes in it. */
function trackGap(tracks: readonly (readonly Item[])[], start: (box: Rect) => number, size: (box: Rect) => number): number {
  const gaps: number[] = [];
  for (let i = 1; i < tracks.length; i++) {
    const before = Math.max(...(tracks[i - 1] as Item[]).map(({ box }) => start(box) + size(box)));
    gaps.push(Math.min(...(tracks[i] as Item[]).map(({ box }) => start(box))) - before);
  }
  return averageGap(gaps);
}

/**
 * "Tidy up": arranges layers in the row, column or grid they are already
 * roughly in, with even gaps (the average of those there now, in whole
 * pixels) and lined up by their top and left edges. The top-left corner of
 * the selection stays where it is, and tidying twice changes nothing more.
 */
export function tidyUp(doc: Document, ids: readonly NodeId[]): Document {
  const items = tidyable(doc, ids);
  if (items.length < 2) return doc;
  const left = (box: Rect): number => box.x;
  const top = (box: Rect): number => box.y;
  const width = (box: Rect): number => box.width;
  const height = (box: Rect): number => box.height;

  let rows = bands(items, top, height);
  if (rows.length === items.length && bands(items, left, width).length === items.length) {
    // A diagonal is as much a row as a column: the longer way decides.
    const all = unionRects(items.map(({ box }) => box)) as Rect;
    if (all.width > all.height) rows = [[...items]];
  }
  for (const row of rows) row.sort((a, b) => a.box.x - b.box.x || a.box.y - b.box.y);

  const columns: Item[][] = [];
  for (const row of rows) row.forEach((item, index) => (columns[index] ??= []).push(item));

  let gapX = trackGap(columns, left, width);
  if (gapX < 0) {
    // The columns do not line up yet: go by the gaps within each row.
    gapX = averageGap(rows.flatMap((row) => row.slice(1).map(({ box }, i) => box.x - ((row[i] as Item).box.x + (row[i] as Item).box.width))));
    if (gapX < 0) gapX = DEFAULT_GAP;
  }
  let gapY = trackGap(rows, top, height);
  if (gapY < 0) gapY = DEFAULT_GAP;

  const origin = unionRects(items.map(({ box }) => box)) as Rect;
  const columnWidths = columns.map((column) => Math.max(...column.map(({ box }) => box.width)));
  let next = doc;
  let y = origin.y;
  for (const row of rows) {
    let x = origin.x;
    row.forEach(({ id, box }, index) => {
      next = moveNodesBy(next, [id], clean(x - box.x), clean(y - box.y));
      x += (columnWidths[index] as number) + gapX;
    });
    y += Math.max(...row.map(({ box }) => box.height)) + gapY;
  }
  return next;
}
