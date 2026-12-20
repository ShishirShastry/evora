import { addLayer, getWorldBounds, isFrame, isLayer, isPage, reparentNodes, solidPaint, topLevelIds, unionRects, type Document, type DesignNode, type NodeId } from '../core';
import type { EditorStore } from './editorStore';

/**
 * Sections, as in Figma: a frame with `kind: 'SECTION'` that organises the
 * canvas. It sits on a page or in another section, never clips, and carries
 * the dev status of what is in it. Rendering, fills, children, hit-testing and
 * sync are a frame's, so nothing else needs to know about it.
 * "Delete section only" is Ungroup (Ctrl+Shift+G), which releases a frame's children in place.
 */

/** Space round the layers a new section wraps, in page units. */
export const SECTION_PADDING = 40;

export function isSection(node: DesignNode | undefined): boolean {
  return isFrame(node) && node.kind === 'SECTION';
}

/** Where a section may go: on a page, or in another section. */
export function canHoldSection(doc: Document, id: NodeId | null | undefined): boolean {
  const node = id ? doc.nodes[id] : undefined;
  return isPage(node) || isSection(node);
}

/** Whether the selection can be wrapped in a section: top-level layers that share a page or section. */
export function canWrapInSection(doc: Document, selection: readonly NodeId[]): boolean {
  const ids = topLevelIds(doc, selection).filter((id) => isLayer(doc.nodes[id]));
  if (ids.length === 0) return false;
  const parent = doc.nodes[ids[0] as NodeId]?.parentId;
  return ids.every((id) => doc.nodes[id]?.parentId === parent) && canHoldSection(doc, parent);
}

function nextSectionName(doc: Document): string {
  let most = 0;
  for (const node of Object.values(doc.nodes)) {
    const match = isSection(node) ? /^Section (\d+)$/.exec(node.name) : null;
    if (match) most = Math.max(most, Number(match[1]));
  }
  return `Section ${most + 1}`;
}

/** Wraps layers in a new section round them; returns the new document and the section's ID. */
export function wrapInSection(doc: Document, selection: readonly NodeId[]): { doc: Document; id: NodeId } | null {
  if (!canWrapInSection(doc, selection)) return null;
  const ids = topLevelIds(doc, selection).filter((id) => isLayer(doc.nodes[id]));
  const parentId = doc.nodes[ids[0] as NodeId]?.parentId as NodeId;
  const bounds = unionRects(ids.map((id) => getWorldBounds(doc, id)));
  if (!bounds) return null;
  // A section's place is in its parent's space: a page's is the page's, a section's is offset by where the section is.
  const origin = isPage(doc.nodes[parentId]) ? { x: 0, y: 0 } : getWorldBounds(doc, parentId);
  const made = addLayer(doc, 'FRAME', parentId, {
    kind: 'SECTION',
    name: nextSectionName(doc),
    x: bounds.x - SECTION_PADDING - origin.x,
    y: bounds.y - SECTION_PADDING - origin.y,
    width: bounds.width + SECTION_PADDING * 2,
    height: bounds.height + SECTION_PADDING * 2,
    clipsContent: false,
    cornerRadius: 0,
    fills: [solidPaint({ r: 0.96, g: 0.96, b: 0.96 })],
  });
  return { doc: reparentNodes(made.doc, ids, made.id), id: made.id };
}

/** The "Wrap in section" command: one undo step, the new section selected. */
export function wrapSelectionInSection(store: EditorStore): NodeId | null {
  const { selection, apply } = store.getState();
  let created: NodeId | null = null;
  apply('Wrap in section', (doc) => {
    const out = wrapInSection(doc, selection);
    if (!out) return doc;
    created = out.id;
    return out.doc;
  });
  if (created) store.getState().setSelection([created]);
  return created;
}
