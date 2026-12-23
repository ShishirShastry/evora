// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { cleanup, renderHook } from '@testing-library/react';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { flatKit } from '../bench/documents';
import { addLayer, createDocument, documentHasSlots, getPages, idsOf, patchNode, toFile, type Document, type NodeId } from './core';
import { createAutosaver, type Autosaver } from './persistence/autosave';
import { openFile } from './persistence/files';
import { IndexedDbStorage } from './persistence/indexedDbStorage';
import { LocalVersionStore } from './persistence/versions';
import { MemoryStorage, type DocumentStorage } from './persistence/storage';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { holdsDocument, makeRoomToRead, setLeaveLargeFile } from './state/room';
import { HOME_HASH, tabs, tabsStore } from './state/tabs';
import { editorsSettled, forgetClosedEditors, leaveLargeFile, KEPT_STEP_LAYERS, keepEditor, keptEditor, useKeepOnSuspend } from './ui/tabs/editorCache';

/**
 * A file that is closed, or a large one that is not in view, must not stay in memory: a window has about 4 GB, and a
 * document of 300,000 layers takes more than one of them.
 */

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;
const collected = async (ref: WeakRef<object>): Promise<boolean> => {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 5));
    gc();
    if (ref.deref() === undefined) return true;
  }
  return false;
};

const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const pageOf = (doc: Document): NodeId => (getPages(doc)[0] as { id: NodeId }).id;

beforeEach(() => {
  tabsStore.setState({ tabs: [], active: null, homeHash: HOME_HASH });
  forgetClosedEditors();
  localStorage.clear();
});
afterEach(cleanup);

describe('what is left of a file that was closed', () => {
  it('is nothing in the storage, after opening it nor after saving it', async () => {
    const storage = new IndexedDbStorage(indexedDB, 'closed-files');
    const { doc } = flatKit(5_200);
    await new IndexedDbStorage(indexedDB, 'closed-files').save(toFile(doc, meta));
    // In functions of their own, so that no variable here holds the document.
    const raw = await (async () => new WeakRef(((await storage.load(doc.id)) as { document: Document }).document.nodes))();
    expect(await collected(raw)).toBe(true);
    const opened = await (async () => new WeakRef(((await openFile(storage, doc.id)) as { doc: Document }).doc.nodes))();
    expect(await collected(opened)).toBe(true);
    const saved = await (async () => {
      const file = (await openFile(storage, doc.id)) as { doc: Document };
      const next = patchNode(file.doc, idsOf(file.doc.nodes)[9] as NodeId, { name: 'Changed' });
      await storage.save(toFile(next, meta));
      return new WeakRef(next.nodes);
    })();
    expect(await collected(saved)).toBe(true);
  }, 60_000);

  it('is nothing where it was asked whether it has slots', async () => {
    const nodes = (() => {
      const { doc } = flatKit(50);
      documentHasSlots(doc);
      return new WeakRef(doc.nodes);
    })();
    expect(await collected(nodes)).toBe(true);
  });
});

it('writes only what changed after a large file was opened, not all of it', async () => {
  const storage = new IndexedDbStorage(indexedDB, 'closed-files-parts');
  const { doc } = flatKit(5_200);
  await storage.save(toFile(doc, meta));
  const file = (await openFile(storage, doc.id)) as { doc: Document };
  const id = idsOf(file.doc.nodes)[9] as NodeId;
  const next = patchNode(file.doc, id, { name: 'Changed' });
  const put = IDBObjectStore.prototype.put;
  let writes = 0;
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
    writes++;
    return put.apply(this, args);
  };
  try {
    await storage.save(toFile(next, meta));
  } finally {
    IDBObjectStore.prototype.put = put;
  }
  // The part, the file's own record and its summary.
  expect(writes).toBe(3);
  expect((await new IndexedDbStorage(indexedDB, 'closed-files-parts').load(doc.id))?.document).toEqual(next);
}, 60_000);

describe('large files in the background', () => {
  const key = 'file:big';

  /** What the editor screen does with a file: open it, keep it for its tab, save it, and put it in the background. */
  async function open(storage: DocumentStorage, id: string): Promise<{ store: EditorStore; leave(): Promise<void> }> {
    tabs.open({ kind: 'file', id: 'big' });
    const file = (await openFile(storage, id)) as NonNullable<Awaited<ReturnType<typeof openFile>>>;
    const store = createEditorStore(file.doc);
    keepEditor(key, { store, meta: file.meta, seq: 0 });
    const saver = { current: createAutosaver(store, storage, file.meta) as Autosaver | null };
    const { unmount } = renderHook(() => useKeepOnSuspend(key, store, saver));
    return {
      store,
      async leave() {
        unmount();
        tabs.showHome('#/');
        await editorsSettled();
        await saver.current?.dispose();
      },
    };
  }
  const stored = async (): Promise<{ storage: MemoryStorage; doc: Document }> => {
    const storage = new MemoryStorage();
    let doc = createDocument('Big');
    for (let i = 0; i < 20; i++) doc = addLayer(doc, 'RECTANGLE', pageOf(doc), { x: i }).doc;
    await storage.save(toFile(doc, meta));
    return { storage, doc };
  };

  it('are let go once saved, and come back with their changes, undo steps, selection and view', async () => {
    localStorage.setItem('evora.keptLayers', '10');
    const { storage, doc } = await stored();
    const first = await open(storage, doc.id);
    const id = idsOf(doc.nodes)[5] as NodeId;
    first.store.getState().apply('Move', (d) => patchNode(d, id, { x: 500 }), { select: [id] });
    first.store.getState().apply('Rename', (d) => patchNode(d, id, { name: 'Mine' }));
    first.store.getState().undo();
    first.store.getState().setViewport({ x: 7, y: 8, zoom: 2 });
    await first.leave();
    expect(keptEditor(key)).toBeUndefined();

    const { store } = await open(storage, doc.id);
    expect(store).not.toBe(first.store);
    expect(store.getState().doc.nodes[id]).toMatchObject({ x: 500 });
    expect(store.getState().selection).toEqual([id]);
    expect(store.getState().viewport).toEqual({ x: 7, y: 8, zoom: 2 });
    store.getState().redo();
    expect(store.getState().doc.nodes[id]).toMatchObject({ x: 500, name: 'Mine' });
    store.getState().undo();
    store.getState().undo();
    expect(store.getState().doc).toEqual(doc);
  });

  it('come back without undo steps when the file was changed elsewhere meanwhile', async () => {
    localStorage.setItem('evora.keptLayers', '10');
    const { storage, doc } = await stored();
    const first = await open(storage, doc.id);
    first.store.getState().apply('Move', (d) => patchNode(d, idsOf(doc.nodes)[5] as NodeId, { x: 500 }));
    await first.leave();
    await storage.save(toFile({ ...doc, name: 'Theirs' }, { ...meta, updatedAt: '2027-01-01T00:00:00.000Z' }));
    const { store } = await open(storage, doc.id);
    expect(store.getState().doc.name).toBe('Theirs');
    expect(store.getState().undoStack).toEqual([]);
  });

  it('stay when they could not be saved', async () => {
    localStorage.setItem('evora.keptLayers', '10');
    const { storage, doc } = await stored();
    const first = await open(storage, doc.id);
    first.store.getState().apply('Move', (d) => patchNode(d, idsOf(doc.nodes)[5] as NodeId, { x: 500 }));
    storage.save = async () => {
      throw new Error('The disk is full');
    };
    await first.leave();
    expect(keptEditor(key)?.store).toBe(first.store);
  });

  it('stay when they are small, and keep only the newest steps when those are large', async () => {
    const { storage, doc } = await stored();
    const small = await open(storage, doc.id);
    await small.leave();
    expect(keptEditor(key)?.store).toBe(small.store);

    localStorage.setItem('evora.keptLayers', '10');
    const again = await open(storage, doc.id);
    const step = (count: number, label: string) => ({
      label,
      patch: { nodes: Object.fromEntries(Array.from({ length: count }, (_, i) => [`${label}${i}`, { before: {}, after: {} }])) },
      before: { selection: [], pageId: pageOf(doc) },
      after: { selection: [], pageId: pageOf(doc) },
    });
    again.store.setState({ undoStack: [step(1, 'old'), step(KEPT_STEP_LAYERS, 'huge'), step(3, 'new')] });
    await again.leave();
    const { store } = await open(storage, doc.id);
    expect(store.getState().undoStack.map((each) => each.label)).toEqual(['new']);
  });

  it('are not held by anything once let go', async () => {
    localStorage.setItem('evora.keptLayers', '10');
    const { storage, doc } = await stored();
    const gone = await (async () => {
      const first = await open(storage, doc.id);
      first.store.getState().apply('Move', (d) => patchNode(d, idsOf(doc.nodes)[5] as NodeId, { x: 500 }));
      await first.leave();
      return new WeakRef(first.store.getState().doc.nodes);
    })();
    cleanup();
    expect(await collected(gone)).toBe(true);
  });
});

describe('before a very large file is read', () => {
  it('the large file in view is left, let go, and what still holds a document is waited for', async () => {
    localStorage.setItem('evora.keptLayers', '10');
    const storage = new MemoryStorage();
    let doc = createDocument('Big');
    for (let i = 0; i < 20; i++) doc = addLayer(doc, 'RECTANGLE', pageOf(doc), { x: i }).doc;
    tabs.open({ kind: 'file', id: 'big' });
    const store = createEditorStore(doc);
    keepEditor('file:big', { store, meta, seq: 0 });
    const saver = { current: createAutosaver(store, storage, meta) as Autosaver | null };
    const { unmount } = renderHook(() => useKeepOnSuspend('file:big', store, saver));
    store.getState().apply('Move', (d) => patchNode(d, idsOf(doc.nodes)[5] as NodeId, { x: 500 }));
    setLeaveLargeFile(() =>
      leaveLargeFile(() => {
        unmount();
        tabs.showHome('#/');
      }),
    );
    let packed = false;
    void holdsDocument(new Promise<void>((resolve) => setTimeout(resolve, 80)).then(() => (packed = true)));
    await makeRoomToRead();
    setLeaveLargeFile(null);
    expect(packed).toBe(true);
    expect(tabsStore.getState().active).toBeNull();
    expect(keptEditor('file:big')).toBeUndefined();
    expect((await storage.load(doc.id))?.document.nodes[idsOf(doc.nodes)[5] as NodeId]).toMatchObject({ x: 500 });
  });

  it('an automatic version of a file closed unchanged is given up, not finished', async () => {
    const versions = new LocalVersionStore(indexedDB, 'closed-files-versions');
    const { doc } = flatKit(5_200);
    let asked = 0;
    expect(await versions.checkpoint(doc.id, doc, undefined, () => ++asked > 2)).toBeNull();
    expect(asked).toBe(3);
    expect(await versions.list(doc.id)).toEqual([]);
    expect(await versions.checkpoint(doc.id, doc, undefined, () => false)).not.toBeNull();
  }, 60_000);
});
