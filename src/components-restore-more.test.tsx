// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  addLayer,
  canRestoreComponent,
  COMPONENT_COPY_MIME,
  componentCopyNeeded,
  createComponent,
  createDocument,
  createInstance,
  DELETED_MAIN_KEY,
  DELETED_MAIN_LIMIT,
  deflateRawSync,
  deleteNodes,
  forgetComponentCopies,
  getPages,
  listDeletedComponents,
  mirrorId,
  referencedAssetHashes,
  repairDocument,
  restoreDeletedComponent,
  sha256Hex,
  sha256HexSync,
  solidPaint,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
  type PageNode,
} from './core';
import { ImageCache } from './engine/images/imageCache';
import { exportFileText, importFileText } from './persistence/files';
import { MemoryStorage } from './persistence/storage';
import { restoreListedComponent, restoreSelectionComponent } from './state/componentActions';
import { connectComponentCopies, flushComponentCopies, loadComponentCopy, type ComponentCopyPlace } from './state/componentCopies';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { EditorContext, type EditorContextValue } from './ui/editor/EditorContext';
import { ComponentsPanel } from './ui/panels/ComponentSections';

const zlib = (await import('node:zlib' as string)) as { inflateRawSync(bytes: Uint8Array): Uint8Array };

afterEach(cleanup);
beforeEach(() => forgetComponentCopies());

const BLUE = { r: 0, g: 0, b: 1 };
const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
const node = (store: EditorStore, id: NodeId): LayerNode => now(store).nodes[id] as LayerNode;

/** A memory asset store as the app's, for copies. */
function place(storage = new MemoryStorage()): ComponentCopyPlace & { storage: MemoryStorage } {
  return { storage, save: (hash, asset) => storage.saveAsset(hash, asset), load: (hash) => storage.loadAsset(hash) };
}

/** A component "Card" (with `boxes` boxes, each named with `detail` words) and one instance of it. */
function setup(boxes = 1, detail = 0) {
  const store = createEditorStore(createDocument('Restore'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids = { card: '', box: '', a: '' };
  act(store, (doc) => {
    const frame = addLayer(doc, 'FRAME', pageId, { x: 40, y: 60, width: 100, height: 100, name: 'Card' });
    let next = frame.doc;
    for (let i = 0; i < boxes; i++) {
      // A long description in every box makes the copy large (and very compressible, as JSON is).
      const box = addLayer(next, 'RECTANGLE', frame.id, { x: 10, y: 10, width: 20, height: 20, name: `Box ${i}${' detail'.repeat(detail)}`, fills: [solidPaint(BLUE)] });
      next = box.doc;
      if (i === 0) ids.box = box.id;
    }
    ids.card = frame.id;
    next = (createComponent(next, [frame.id]) as { doc: Document }).doc;
    const a = createInstance(next, frame.id, { parentId: pageId, at: { x: 300, y: 0 } }) as { doc: Document; id: NodeId };
    ids.a = a.id;
    return a.doc;
  });
  return { store, pageId, ...ids };
}

describe('the synchronous deflate and SHA-256 behind copies kept as assets', () => {
  it('deflates so that any inflater reads it back, and hashes as the platform does', async () => {
    const source = JSON.stringify({ a: 'abc'.repeat(5000), b: [...Array(2000).keys()] }) + 'x'.repeat(70000) + '\u00e9\u4e2d';
    const text = new TextEncoder().encode(source);
    const packed = deflateRawSync(text);
    expect(packed.length).toBeLessThan(text.length / 5);
    expect(new TextDecoder().decode(zlib.inflateRawSync(packed))).toBe(source);
    expect(zlib.inflateRawSync(deflateRawSync(new Uint8Array(0))).length).toBe(0);
    for (const sample of [new Uint8Array(0), new Uint8Array([97, 98, 99]), packed, new Uint8Array(64), new Uint8Array(55)]) expect(sha256HexSync(sample)).toBe(await sha256Hex(sample));
  });
});

describe('Restore component: copies larger than 2 MB', () => {
  it('keeps the copy as a compressed asset, stores it, saves it with the file, and restores from it', async () => {
    const s = setup(60, 6000);
    act(s.store, (doc) => deleteNodes(doc, [s.card]));
    const doc = now(s.store);
    const data = node(s.store, s.a).pluginData?.[DELETED_MAIN_KEY];
    expect(data?.nodes).toBeUndefined();
    const hash = data?.asset as string;
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(doc.assets[hash]).toMatchObject({ mimeType: COMPONENT_COPY_MIME });
    expect(referencedAssetHashes(doc)).toContain(hash);
    expect(canRestoreComponent(doc, s.a)).toBe(true);

    // The bytes are stored once the app is connected, under the hash of what is stored.
    const target = place();
    expect(await flushComponentCopies(target)).toContain(hash);
    const stored = await target.storage.loadAsset(hash);
    expect(stored?.mimeType).toBe(COMPONENT_COPY_MIME);
    expect(await sha256Hex(new Uint8Array(stored!.bytes))).toBe(hash);
    const text = new TextDecoder().decode(zlib.inflateRawSync(new Uint8Array(stored!.bytes)));
    expect(text.length).toBeGreaterThan(DELETED_MAIN_LIMIT);

    // Saved to disk and opened elsewhere (a new session): the asset travels in the file.
    const saved = await exportFileText(target.storage, doc, { createdAt: '', updatedAt: '' });
    forgetComponentCopies();
    const elsewhere = new MemoryStorage();
    const opened = await importFileText(elsewhere, saved);
    const file = await elsewhere.load(opened.id);
    const store = createEditorStore(file!.document);
    expect(componentCopyNeeded(now(store), s.a)).toBe(hash);
    const stop = connectComponentCopies(store, place(elsewhere));
    store.getState().setSelection([s.a]);
    expect(restoreSelectionComponent(store)).toBeNull();
    await waitFor(() => expect(node(store, s.card)).toMatchObject({ kind: 'COMPONENT', name: 'Card' }));
    expect(node(store, s.a)).toMatchObject({ kind: 'INSTANCE', componentId: s.card });
    expect(node(store, mirrorId(s.a, s.box)).sourceId).toBe(s.box);
    stop();
  }, 120_000);

  it('reads back only a copy whose bytes match its hash', async () => {
    const target = place();
    await target.storage.saveAsset('a'.repeat(64), { mimeType: COMPONENT_COPY_MIME, bytes: deflateRawSync(new TextEncoder().encode('[]')).buffer as ArrayBuffer });
    expect(await loadComponentCopy('a'.repeat(64), target)).toBe(false);
  });
});

describe('Restore component from the deleted components list', () => {
  it('lists a component deleted with every instance of it, and brings it back where it was', () => {
    const s = setup();
    act(s.store, (doc) => deleteNodes(doc, [s.a]));
    act(s.store, (doc) => deleteNodes(doc, [s.card]));
    const listed = listDeletedComponents(now(s.store));
    expect(listed).toMatchObject([{ id: s.card, name: 'Card', pageId: s.pageId }]);
    // Kept with the file.
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(s.store)))).doc;
    expect(listDeletedComponents(reopened)).toHaveLength(1);

    const out = restoreDeletedComponent(now(s.store), s.card)!;
    expect(out.id).toBe(s.card);
    expect(out.doc.nodes[s.card]).toMatchObject({ kind: 'COMPONENT', x: 40, y: 60, parentId: s.pageId });
    expect(out.doc.nodes[s.box]).toMatchObject({ parentId: s.card });
    expect((out.doc.nodes[s.pageId] as PageNode).deletedComponents).toBeUndefined();
    expect(listDeletedComponents(out.doc)).toEqual([]);
  });

  it('makes former instances instances again, and undoing the delete takes the entry off the list', async () => {
    const s = setup();
    act(s.store, (doc) => deleteNodes(doc, [s.card]));
    expect(listDeletedComponents(now(s.store))).toHaveLength(1);
    expect(await restoreListedComponent(s.store, s.card)).toBe(s.card);
    expect(node(s.store, s.a)).toMatchObject({ kind: 'INSTANCE', componentId: s.card });
    expect(s.store.getState().selection).toEqual([s.card]);
    s.store.getState().undo();
    expect(listDeletedComponents(now(s.store))).toHaveLength(1);
    s.store.getState().undo();
    expect(now(s.store).nodes[s.card]).toBeDefined();
    expect(listDeletedComponents(now(s.store))).toEqual([]);
  });

  it('keeps a large copy as an asset and reads it back before restoring', async () => {
    const s = setup(20, 2000);
    act(s.store, (doc) => deleteNodes(doc, [s.a]));
    act(s.store, (doc) => deleteNodes(doc, [s.card]));
    const [entry] = listDeletedComponents(now(s.store));
    expect(entry?.nodes).toBeUndefined();
    expect(entry?.asset).toMatch(/^[0-9a-f]{64}$/);
    const target = place();
    await flushComponentCopies(target);
    forgetComponentCopies();
    expect(restoreDeletedComponent(now(s.store), s.card)).toBeNull();
    const stop = connectComponentCopies(s.store, target);
    expect(await restoreListedComponent(s.store, s.card)).toBe(s.card);
    expect(node(s.store, s.card)).toMatchObject({ kind: 'COMPONENT' });
    stop();
  }, 60_000);

  it('offers Restore in the Components panel, even when no component is left', async () => {
    const s = setup();
    act(s.store, (doc) => deleteNodes(doc, [s.a, s.card]));
    const value: EditorContextValue = { store: s.store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
    render(
      <EditorContext.Provider value={value}>
        <ComponentsPanel />
      </EditorContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Deleted components \(1\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore component Card' }));
    await waitFor(() => expect((now(s.store).nodes[s.card] as FrameNode | undefined)?.kind).toBe('COMPONENT'));
    expect(canRestoreComponent(now(s.store), s.card)).toBe(false);
  });
});
