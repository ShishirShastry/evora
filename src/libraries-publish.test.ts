import { describe, expect, it } from 'vitest';
import {
  addLayer,
  createComponent,
  createDocument,
  diffPublication,
  getPages,
  importLibrary,
  isHiddenFromPublishing,
  libraryUpdateItems,
  listLibraries,
  mirrorId,
  patchNode,
  pendingPublishChanges,
  publishLibrary,
  solidPaint,
  type Document,
  type FrameNode,
  type NodeId,
} from './core';
import { createEditorStore, type EditorStore } from './state/editorStore';

const AT = '2026-12-01T12:00:00.000Z';
const LATER = '2026-12-02T12:00:00.000Z';
const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);

function library() {
  const store = createEditorStore(createDocument('Kit'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids: Record<string, NodeId> = {};
  act(store, (doc) => {
    let next = doc;
    for (const [i, name] of ['Button', 'Card', '_Private', '.Hidden'].entries()) {
      const frame = addLayer(next, 'FRAME', pageId, { x: i * 200, y: 0, width: 100, height: 40, name });
      next = (createComponent(frame.doc, [frame.id]) as { doc: Document }).doc;
      ids[name] = frame.id;
    }
    return next;
  });
  return { store, ids };
}

describe('publishing with notes, a change list and hidden components', () => {
  it('leaves out hidden components, writes notes and what changed, and can leave out a changed component this time', () => {
    const k = library();
    expect(isHiddenFromPublishing(now(k.store), k.ids._Private as NodeId)).toBe(true);
    expect(pendingPublishChanges(now(k.store)).map((c) => `${c.change}:${c.name}`)).toEqual(['added:Button', 'added:Card']);
    act(k.store, (doc) => publishLibrary(doc, AT, { notes: 'First release' }));
    const first = now(k.store).publication as NonNullable<Document['publication']>;
    expect(first.roots.sort()).toEqual([k.ids.Button, k.ids.Card].sort());
    expect(first).toMatchObject({ notes: 'First release', changes: { added: ['Button', 'Card'], modified: [], removed: [] } });

    act(k.store, (doc) => patchNode(patchNode(doc, k.ids.Button as NodeId, { fills: [solidPaint({ r: 1, g: 0, b: 0 })] }), k.ids.Card as NodeId, { hiddenFromPublishing: true }));
    expect(pendingPublishChanges(now(k.store)).map((c) => `${c.change}:${c.name}`)).toEqual(['modified:Button', 'removed:Card']);
    // Publish without the Button change: its published copy stays as it was.
    act(k.store, (doc) => publishLibrary(doc, LATER, { exclude: [k.ids.Button as NodeId] }));
    const second = now(k.store).publication as NonNullable<Document['publication']>;
    expect(second.version).toBe(2);
    expect(second.changes).toEqual({ added: [], modified: [], removed: ['Card'] });
    expect((second.nodes[k.ids.Button as NodeId] as FrameNode).fills).toEqual(first.nodes[k.ids.Button as NodeId]?.fills);
    expect(diffPublication(first, second)).toEqual({ added: [], modified: [], removed: ['Card'] });
  });

  it('updates one component of a library at a time, keeping the version until everything is taken', () => {
    const k = library();
    act(k.store, (doc) => publishLibrary(doc, AT));
    const libraryId = now(k.store).id;
    const v1 = { id: libraryId, name: 'Kit', publication: now(k.store).publication as NonNullable<Document['publication']> };
    const user = createEditorStore(createDocument('Design'));
    act(user, (doc) => importLibrary(doc, v1));
    act(k.store, (doc) => patchNode(patchNode(doc, k.ids.Button as NodeId, { width: 150 }), k.ids.Card as NodeId, { width: 170 }));
    act(k.store, (doc) => publishLibrary(doc, LATER));
    const v2 = { id: libraryId, name: 'Kit', publication: now(k.store).publication as NonNullable<Document['publication']> };
    expect(libraryUpdateItems(now(user), v2).map((c) => `${c.change}:${c.name}`)).toEqual(['modified:Button', 'modified:Card']);
    act(user, (doc) => importLibrary(doc, v2, [k.ids.Button as NodeId]));
    expect((now(user).nodes[mirrorId(libraryId, k.ids.Button as NodeId)] as FrameNode).width).toBe(150);
    expect((now(user).nodes[mirrorId(libraryId, k.ids.Card as NodeId)] as FrameNode).width).toBe(100);
    expect(listLibraries(now(user))[0]?.version).toBe(1);
    expect(libraryUpdateItems(now(user), v2).map((c) => c.name)).toEqual(['Card']);
    act(user, (doc) => importLibrary(doc, v2));
    expect(listLibraries(now(user))[0]?.version).toBe(2);
    expect(libraryUpdateItems(now(user), v2)).toEqual([]);
  });
});
