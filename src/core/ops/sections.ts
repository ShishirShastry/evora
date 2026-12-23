import { isFrame, isLayer, isPage, type DesignNode, type Document, type NodeId } from '../document/schema';
import type { Rect } from '../math/geometry';
import { getChildIds, getWorldBounds, isAncestor } from '../scene/tree';
import { enclosingFrameOrPage } from '../scene/hitTest';
import { reparentNodes } from './arrange';

/** Room for rounding when asking whether one box is in another. */
const EPSILON = 0.01;

export function isSection(node: DesignNode | undefined): boolean {
  return isFrame(node) && node.kind === 'SECTION';
}

/** Where a section may go: on a page, or in another section. */
export function canHoldSection(doc: Document, id: NodeId | null | undefined): boolean {
  const node = id ? doc.nodes[id] : undefined;
  return isPage(node) || isSection(node);
}

/** The nearest container, from `id` outwards, that a section may go into. */
export function sectionHolder(doc: Document, id: NodeId): NodeId {
  let current = id;
  while (!canHoldSection(doc, current)) {
    const node = doc.nodes[current];
    if (!isLayer(node)) break;
    current = node.parentId;
  }
  return current;
}

function holds(outer: Rect, inner: Rect): boolean {
  return (
    inner.x >= outer.x - EPSILON &&
    inner.y >= outer.y - EPSILON &&
    inner.x + inner.width <= outer.x + outer.width + EPSILON &&
    inner.y + inner.height <= outer.y + outer.height + EPSILON
  );
}

/**
 * Where a dragged layer goes when the pointer is over `container`. A section
 * goes on the page or into a section, never into a frame. Any other layer
 * goes into a section once it is wholly inside it; a layer that was in the
 * section before stays while the pointer is over the section.
 */
export function dropContainer(doc: Document, id: NodeId, container: NodeId): NodeId {
  const node = doc.nodes[id];
  if (!isLayer(node)) return container;
  if (isSection(node)) return sectionHolder(doc, container);
  const home = enclosingFrameOrPage(doc, node.parentId);
  let into = container;
  while (isSection(doc.nodes[into]) && into !== home && !isAncestor(doc, into, home) && !holds(getWorldBounds(doc, into), getWorldBounds(doc, id))) {
    into = sectionHolder(doc, (doc.nodes[into] as { parentId: NodeId }).parentId);
  }
  return into;
}

/** Puts the unlocked layers beside a section that lie wholly inside it into it, where they are and in their order. */
export function takeIntoSection(doc: Document, sectionId: NodeId): Document {
  const section = doc.nodes[sectionId];
  if (!isLayer(section) || !isSection(section)) return doc;
  const box = getWorldBounds(doc, sectionId);
  const inside = getChildIds(doc, section.parentId).filter((id) => {
    const node = doc.nodes[id];
    return id !== sectionId && isLayer(node) && node.visible && !node.locked && holds(box, getWorldBounds(doc, id));
  });
  return inside.length > 0 ? reparentNodes(doc, inside, sectionId) : doc;
}
