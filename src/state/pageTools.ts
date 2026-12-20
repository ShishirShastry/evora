import { addPage, getChildIds, getPages, isPage, reparentNodes, type Document, type NodeId, type PageNode } from '../core';
import type { EditorStore } from './editorStore';

/**
 * Page dividers, Move to page, and the page list's people. A divider is
 * derived, as in Figma: an empty page whose name is only dashes, asterisks,
 * underscores or spaces. So there is no new field in the file, and older
 * versions of Evora (and `.fig` files) show it as a plain page.
 */

const DIVIDER_NAME = /^[\s\-*_\u2013\u2014]+$/;
export const DIVIDER_DEFAULT_NAME = '---';

export function isPageDivider(doc: Document, page: PageNode | undefined): boolean {
  return !!page && isPage(page) && page.name.trim().length > 0 && DIVIDER_NAME.test(page.name) && getChildIds(doc, page.id).length === 0;
}

/** The pages that hold designs, not dividers: for exports, prototypes and anywhere a page is picked to show. */
export function contentPages(doc: Document): PageNode[] {
  return getPages(doc).filter((page) => !isPageDivider(doc, page));
}

/** Adds a divider after a page (or at the end). Returns its ID. */
export function addPageDivider(store: EditorStore, afterId?: NodeId): NodeId | null {
  let created: NodeId | null = null;
  store.getState().apply(
    'Add divider',
    (doc) => {
      const out = addPage(doc, DIVIDER_DEFAULT_NAME, afterId);
      created = out.id;
      return out.doc;
    },
    { select: [] },
  );
  return created;
}

/**
 * Moves the selected top-level layers (nested ones go with their top-level
 * parent's choice: they are moved themselves) to another page, keeping their
 * place on the canvas. Comments attached to them follow, as they are kept by
 * layer ID. Returns how many layers moved.
 */
export function moveSelectionToPage(store: EditorStore, pageId: NodeId): number {
  const state = store.getState();
  if (!isPage(state.doc.nodes[pageId]) || pageId === state.pageId || state.selection.length === 0) return 0;
  const ids = [...state.selection];
  let moved = 0;
  state.apply(
    'Move to page',
    (doc) => {
      const next = reparentNodes(doc, ids, pageId);
      moved = ids.filter((id) => next.nodes[id]?.parentId === pageId).length;
      return next;
    },
    { select: [] },
  );
  return moved;
}

/** Who is on each page: page ID → the people there (from presence). */
export function peopleByPage<P extends { presence: { pageId: string | null } | null }>(peers: readonly P[]): Map<string, P[]> {
  const out = new Map<string, P[]>();
  for (const peer of peers) {
    const pageId = peer.presence?.pageId;
    if (!pageId) continue;
    const list = out.get(pageId) ?? [];
    list.push(peer);
    out.set(pageId, list);
  }
  return out;
}
