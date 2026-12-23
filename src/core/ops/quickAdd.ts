import { patchNodes } from '../document/mutate';
import { isFrame, isLayer, type Document, type FrameNode, type NodeId } from '../document/schema';
import { isInFlow } from '../layout/autoLayout';
import { expandRect, rectContainsRect, unionRects, type Rect } from '../math/geometry';
import { childIdsNear } from '../scene/hitTest';
import { marqueeReach } from '../scene/spatial';
import { getChildIds, getWorldBounds, getWorldRotation } from '../scene/tree';
import { SECTION_PADDING } from './layoutShortcuts';
import { duplicateNodes } from './nodes';
import { canHoldSection } from './sections';
import { setLayerBox } from './transform';
import { addVariant } from './variants';

/** A side of a layer that a copy can be added on. */
export type AddSide = 'top' | 'right' | 'bottom' | 'left';

/** The gap when nothing beside the layer says otherwise: between screens on the canvas, and between the variants of a set. */
export const QUICK_ADD_GAP = 100;
const VARIANT_GAP = 20;
/** Layers further apart than this are not in a row together. */
const FURTHEST_GAP = 400;

const isUpright = (side: AddSide): boolean => side === 'top' || side === 'bottom';

/**
 * The sides of the one selected layer that a copy can be added on: a frame,
 * component or component set on the page or in a section, or a variant. None
 * for what is turned, locked, a section or a sticky note, or placed by a layout.
 */
export function quickAddSides(doc: Document, selection: readonly NodeId[]): AddSide[] {
  const node = selection.length === 1 ? doc.nodes[selection[0] as NodeId] : undefined;
  if (!isFrame(node) || node.locked || !node.visible || node.kind === 'SECTION' || node.board !== undefined || node.widget != null || node.poll !== undefined) return [];
  if (getWorldRotation(doc, node.id) !== 0 || isInFlow(doc, node)) return [];
  const parent = doc.nodes[node.parentId];
  const variant = isFrame(parent) && parent.kind === 'COMPONENT_SET' && node.kind === 'COMPONENT';
  if (!variant && !canHoldSection(doc, node.parentId)) return [];
  // A new variant of a set goes to its right or below; elsewhere it would move the others.
  return node.kind === 'COMPONENT_SET' ? ['right', 'bottom'] : ['top', 'right', 'bottom', 'left'];
}

/** The boxes of the visible layers beside one that something in `rect` could touch. */
function neighbours(doc: Document, node: FrameNode, rect: Rect): Rect[] {
  return childIdsNear(doc, node.parentId, rect, marqueeReach)
    .filter((id) => {
      const other = doc.nodes[id];
      return id !== node.id && isLayer(other) && other.visible;
    })
    .map((id) => getWorldBounds(doc, id));
}

/** The gap to the nearest neighbour in the same row (or column, for the top and bottom), or the usual one when there is none. */
function usualGap(doc: Document, node: FrameNode, side: AddSide): number {
  const own = getWorldBounds(doc, node.id);
  const upright = isUpright(side);
  const reach = upright ? { ...own, y: own.y - FURTHEST_GAP, height: own.height + FURTHEST_GAP * 2 } : { ...own, x: own.x - FURTHEST_GAP, width: own.width + FURTHEST_GAP * 2 };
  let gap = Infinity;
  for (const other of neighbours(doc, node, reach)) {
    const beside = upright ? other.x < own.x + own.width && other.x + other.width > own.x : other.y < own.y + own.height && other.y + other.height > own.y;
    if (!beside) continue;
    const between = upright ? Math.max(other.y - own.y - own.height, own.y - other.y - other.height) : Math.max(other.x - own.x - own.width, own.x - other.x - other.width);
    if (between > 0 && between <= FURTHEST_GAP) gap = Math.min(gap, between);
  }
  if (Number.isFinite(gap)) return gap;
  const parent = doc.nodes[node.parentId];
  return isFrame(parent) && parent.kind === 'COMPONENT_SET' ? VARIANT_GAP : QUICK_ADD_GAP;
}

/** The nearest free place for a box of a layer's size on one side of it, going further that way past whatever is there. */
function freePlace(doc: Document, node: FrameNode, side: AddSide, gap: number): Rect {
  const own = getWorldBounds(doc, node.id);
  const place = { ...own };
  if (side === 'right') place.x = own.x + own.width + gap;
  else if (side === 'left') place.x = own.x - own.width - gap;
  else if (side === 'bottom') place.y = own.y + own.height + gap;
  else place.y = own.y - own.height - gap;
  // Each step goes past at least one neighbour, so there are no more steps than neighbours.
  for (let steps = getChildIds(doc, node.parentId).length; steps > 0; steps--) {
    const hit = neighbours(doc, node, place).filter(
      (other) => other.x < place.x + place.width - 0.01 && other.x + other.width > place.x + 0.01 && other.y < place.y + place.height - 0.01 && other.y + other.height > place.y + 0.01,
    );
    if (hit.length === 0) break;
    if (side === 'right') place.x = Math.max(...hit.map((other) => other.x + other.width)) + gap;
    else if (side === 'left') place.x = Math.min(...hit.map((other) => other.x)) - gap - own.width;
    else if (side === 'bottom') place.y = Math.max(...hit.map((other) => other.y + other.height)) + gap;
    else place.y = Math.min(...hit.map((other) => other.y)) - gap - own.height;
  }
  return place;
}

/**
 * Adds a copy of a frame or component beside it, at the gap its neighbours
 * have and past whatever is in the way. For a component set, or a variant of
 * one, it is a new variant. The section or set it is in grows to hold it.
 */
export function quickAdd(doc: Document, id: NodeId, side: AddSide): { doc: Document; id: NodeId } | null {
  if (!quickAddSides(doc, [id]).includes(side)) return null;
  const node = doc.nodes[id] as FrameNode;
  if (node.kind === 'COMPONENT_SET') {
    const added = addVariant(doc, id);
    if (!added || side === 'bottom') return added;
    // To the right of the variant on the far right.
    const others = getChildIds(doc, id).filter((child) => isLayer(doc.nodes[child]));
    const boxes = others.map((child) => getWorldBounds(doc, child));
    const right = Math.max(...boxes.map((box) => box.x + box.width));
    const top = Math.min(...boxes.map((box) => box.y));
    const own = getWorldBounds(doc, id);
    const placed = patchNodes(added.doc, { [added.id]: { x: right - own.x + VARIANT_GAP, y: top - own.y }, [id]: { height: node.height } });
    return { doc: growToHold(placed, added.id, VARIANT_GAP), id: added.id };
  }
  const parent = doc.nodes[node.parentId];
  const variant = isFrame(parent) && parent.kind === 'COMPONENT_SET';
  const place = freePlace(doc, node, side, usualGap(doc, node, side));
  const own = getWorldBounds(doc, id);
  let next: Document;
  let copy: NodeId;
  if (variant) {
    const added = addVariant(doc, parent.id, id);
    if (!added) return null;
    // `addVariant` made the set taller for a place this one does not take.
    next = patchNodes(added.doc, { [parent.id]: { height: parent.height } });
    copy = added.id;
  } else {
    const out = duplicateNodes(doc, [id]);
    next = out.doc;
    copy = out.ids[0] as NodeId;
  }
  next = patchNodes(next, { [copy]: { x: node.x + place.x - own.x, y: node.y + place.y - own.y } });
  return { doc: growToHold(next, copy, variant ? VARIANT_GAP : SECTION_PADDING), id: copy };
}

/** Makes the sections or the set round a layer large enough to hold it, with what is in them staying where it is on the page. */
function growToHold(doc: Document, id: NodeId, padding: number): Document {
  const node = doc.nodes[id];
  const parent = isLayer(node) ? doc.nodes[node.parentId] : undefined;
  if (!isFrame(parent) || (parent.kind !== 'SECTION' && parent.kind !== 'COMPONENT_SET') || getWorldRotation(doc, parent.id) !== 0) return doc;
  const box = getWorldBounds(doc, parent.id);
  const inner = getWorldBounds(doc, id);
  if (rectContainsRect(box, inner)) return doc;
  const grown = unionRects([box, expandRect(inner, padding)]) as Rect;
  // Only the sides that were passed move.
  const x = inner.x < box.x ? grown.x : box.x;
  const y = inner.y < box.y ? grown.y : box.y;
  const right = inner.x + inner.width > box.x + box.width ? grown.x + grown.width : box.x + box.width;
  const bottom = inner.y + inner.height > box.y + box.height ? grown.y + grown.height : box.y + box.height;
  const next = setLayerBox(doc, parent.id, { x: parent.x + x - box.x, y: parent.y + y - box.y, width: right - x, height: bottom - y }, { ignoreConstraints: true });
  return growToHold(next, parent.id, SECTION_PADDING);
}
