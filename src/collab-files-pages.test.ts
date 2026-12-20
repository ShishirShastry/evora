import { describe, expect, it } from 'vitest';
import { addLayer, addPage, createDocument, getPages, type NodeId } from './core';
import { createEditorStore } from './state/editorStore';
import { copyLinkToPage, copyLinkToSelection, fileLinkHash, followFileLinks, focusLink, parseFileLink } from './state/fileLinks';
import { addPageDivider, contentPages, isPageDivider, moveSelectionToPage, peopleByPage } from './state/pageTools';
import { parseRoute } from './ui/App';

function twoPages() {
  const doc = createDocument('Links');
  const first = getPages(doc)[0]?.id as NodeId;
  const second = addPage(doc, 'Second');
  const card = addLayer(second.doc, 'FRAME', second.id, { x: 1000, y: 800, width: 200, height: 100, name: 'Card' });
  const dot = addLayer(card.doc, 'ELLIPSE', first, { x: 10, y: 10, width: 20, height: 20 });
  const store = createEditorStore(dot.doc);
  store.getState().setCanvasSize({ width: 800, height: 600 });
  return { store, first, second: second.id, card: card.id, dot: dot.id };
}

describe('links to layers and pages', () => {
  it('reads and writes the link forms, with IDs of any characters', () => {
    expect(parseFileLink('#/doc/abc/node/a%3A1,b')).toEqual({ kind: 'doc', id: 'abc', nodeIds: ['a:1', 'b'], pageId: null });
    expect(parseFileLink('#/file/abc/page/p1')).toEqual({ kind: 'file', id: 'abc', nodeIds: [], pageId: 'p1' });
    expect(parseFileLink('#/doc/abc')).toBeNull();
    expect(parseFileLink('#/doc/abc/node/%E0%A4%A')).toBeNull();
    expect(fileLinkHash('doc', 'abc', { nodeIds: ['a:1', 'b'] })).toBe('#/doc/abc/node/a%3A1,b');
    expect(fileLinkHash('doc', 'abc', { pageId: 'p' })).toBe('#/doc/abc/page/p');
  });

  it('opens the file the link names', () => {
    expect(parseRoute('#/doc/abc/node/x')).toEqual({ screen: 'doc', id: 'abc' });
    expect(parseRoute('#/file/abc/page/x')).toEqual({ screen: 'file', id: 'abc' });
  });

  it('goes to the page, selects the layers and zooms to them; layers that are gone are left out', () => {
    const { store, second, card } = twoPages();
    expect(focusLink(store, { kind: 'doc', id: 'd', nodeIds: ['gone', card], pageId: null })).toBe(true);
    const state = store.getState();
    expect(state.pageId).toBe(second);
    expect(state.selection).toEqual([card]);
    // The card is in the middle of the view.
    const cx = state.viewport.x + 400 / state.viewport.zoom;
    expect(Math.abs(cx - 1100)).toBeLessThan(1);
    expect(focusLink(store, { kind: 'doc', id: 'd', nodeIds: ['gone'], pageId: null })).toBe(false);
  });

  it('copies a link to the selection or the page from the address of the open file', () => {
    const { store, card, second } = twoPages();
    store.getState().setPage(second);
    store.getState().setSelection([card]);
    expect(copyLinkToSelection(store, 'https://e.example/', '#/doc/d1')).toBe(`https://e.example/#/doc/d1/node/${card}`);
    expect(copyLinkToPage(second, 'https://e.example/', '#/file/f1/node/zzz')).toBe(`https://e.example/#/file/f1/page/${second}`);
    expect(copyLinkToSelection(store, 'https://e.example/', '#/')).toBeNull();
  });

  it('follows a link once the canvas has a size, and again when the address changes', () => {
    const { store, card, first, dot } = twoPages();
    store.getState().setCanvasSize({ width: 0, height: 0 });
    const listeners = new Set<() => void>();
    const target = {
      location: { hash: `#/doc/d/node/${card}` } as Location,
      addEventListener: (_: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_: string, listener: () => void) => listeners.delete(listener),
    } as unknown as Window;
    const stop = followFileLinks(store, target);
    expect(store.getState().selection).toEqual([]);
    store.getState().setCanvasSize({ width: 800, height: 600 });
    expect(store.getState().selection).toEqual([card]);
    (target.location as { hash: string }).hash = `#/doc/d/node/${dot}`;
    for (const listener of listeners) listener();
    expect(store.getState()).toMatchObject({ pageId: first, selection: [dot] });
    stop();
    expect(listeners.size).toBe(0);
  });
});

describe('pages: dividers, Move to page, who is where', () => {
  it('a divider is an empty page named only with dashes, and is left out of content pages', () => {
    const { store, first } = twoPages();
    const id = addPageDivider(store, first) as NodeId;
    const doc = store.getState().doc;
    expect(isPageDivider(doc, doc.nodes[id] as never)).toBe(true);
    expect(getPages(doc).map((page) => page.id).indexOf(id)).toBe(1);
    expect(contentPages(doc).some((page) => page.id === id)).toBe(false);
    // A page with layers on it, or a real name, is not a divider.
    expect(isPageDivider(doc, doc.nodes[first] as never)).toBe(false);
  });

  it('moves the selected layers to another page, keeping their place, in one undo step', () => {
    const { store, first, second, dot } = twoPages();
    store.getState().setPage(first);
    store.getState().setSelection([dot]);
    expect(moveSelectionToPage(store, second)).toBe(1);
    expect(store.getState().doc.nodes[dot]).toMatchObject({ parentId: second, x: 10, y: 10 });
    store.getState().undo();
    expect(store.getState().doc.nodes[dot]?.parentId).toBe(first);
    expect(moveSelectionToPage(store, first)).toBe(0);
  });

  it('groups people by the page they are on', () => {
    const peers = [
      { id: 'a', presence: { pageId: 'p1' } },
      { id: 'b', presence: { pageId: 'p1' } },
      { id: 'c', presence: null },
    ];
    expect(peopleByPage(peers).get('p1')?.map((peer) => peer.id)).toEqual(['a', 'b']);
  });
});
