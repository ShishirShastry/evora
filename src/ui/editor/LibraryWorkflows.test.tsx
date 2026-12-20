// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createLibraryUpdates } from '../../collab/libraries';
import {
  addLayer,
  createCollection,
  createComponent,
  createDocument,
  createInstance,
  createStyle,
  createVariable,
  getPages,
  importLibrary,
  listLibraries,
  mirrorId,
  patchNode,
  publishLibrary,
  solidPaint,
  updateStyle,
  type Document,
  type FrameNode,
  type NodeId,
  type Publication,
  type SolidPaint,
} from '../../core';
import { ImageCache } from '../../engine/images/imageCache';
import { saveDocument } from '../../persistence/files';
import { listPublishedLibraries } from '../../persistence/libraries';
import { MemoryStorage } from '../../persistence/storage';
import { createEditorStore, type EditorStore } from '../../state/editorStore';
import { EditorContext, type EditorContextValue } from './EditorContext';
import { ExtendedCollectionsDialog, LibraryReviewDialog, LibraryToolHost, SwapLibraryDialog, TokenTransferDialog } from './LibraryWorkflows';

const AT = '2026-12-20T12:00:00.000Z';
const LATER = '2026-12-20T13:00:00.000Z';
const RED = { r: 1, g: 0, b: 0 };
const GREEN = { r: 0, g: 1, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };

afterEach(cleanup);

function kitDocument(id: string, name: string, color = RED, styleName = 'Brand'): { doc: Document; style: string; button: NodeId; collection: string } {
  let doc: Document = { ...createDocument(name), id };
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const added = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 100, height: 40, name: 'Button', fills: [solidPaint(color)] });
  doc = (createComponent(added.doc, [added.id]) as { doc: Document }).doc;
  const styled = createStyle(doc, added.id, 'fills', styleName) as { doc: Document; id: string };
  const collection = createCollection(styled.doc, 'Theme');
  const variable = createVariable(collection.doc, collection.id, 'COLOR', 'ink', color) as { doc: Document };
  return { doc: publishLibrary(variable.doc, AT), style: styled.id, button: added.id, collection: collection.id };
}

function editorValue(store: EditorStore, storage: MemoryStorage): EditorContextValue {
  return {
    store,
    app: { saveNow: () => undefined } as never,
    controller: { current: null },
    storage,
    images: new ImageCache(async () => null),
    placeFiles: async () => undefined,
    pickImage: async () => null,
  };
}

const source = (doc: Document) => ({ id: doc.id, name: doc.name, publication: doc.publication as Publication });

async function setup() {
  const storage = new MemoryStorage();
  const kit = kitDocument('kit-a', 'Kit A');
  await saveDocument(storage, kit.doc, AT);
  const store = createEditorStore(importLibrary(createDocument('Design'), source(kit.doc)));
  const pageId = (getPages(store.getState().doc)[0] as { id: NodeId }).id;
  let instance = '';
  store.getState().apply('Place', (doc) => {
    const out = createInstance(doc, mirrorId(kit.doc.id, kit.button), { parentId: pageId, at: { x: 0, y: 0 } }) as { doc: Document; id: string };
    instance = out.id;
    return out.doc;
  });
  const updates = createLibraryUpdates({ editor: store, storage, signedIn: () => false });
  return { storage, kit, store, updates, instance };
}

describe('library workflow dialogs', () => {
  it('lists each change of an update, takes one, then all', async () => {
    const { storage, kit, store, updates, instance } = await setup();
    let v2 = updateStyle(kit.doc, kit.style, { paints: [solidPaint(GREEN)] });
    v2 = patchNode(v2, kit.button, { cornerRadius: 6 });
    v2 = publishLibrary(v2, LATER);
    await saveDocument(storage, v2, LATER);
    updates.learn('device', await listPublishedLibraries(storage, store.getState().doc.id));
    render(
      <EditorContext.Provider value={editorValue(store, storage)}>
        <LibraryReviewDialog updates={updates} libraryId="kit-a" onClose={() => undefined} />
      </EditorContext.Provider>,
    );
    const list = await screen.findByRole('list', { name: 'Changes' });
    expect(list.textContent).toContain('Button');
    expect(list.textContent).toContain('Brand');
    // Review: side by side, then overlaid.
    fireEvent.click(screen.getByRole('button', { name: 'Review Button' }));
    expect(screen.getByRole('region', { name: 'Review Button' }).textContent).toContain('Before');
    fireEvent.click(screen.getByRole('radio', { name: 'Overlay' }));
    expect(screen.getByRole('slider', { name: 'Before or after' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Update Brand' }));
    const fill = () => ((store.getState().doc.nodes[instance] as FrameNode).fills[0] as SolidPaint).color;
    expect(fill()).toEqual(GREEN);
    expect(listLibraries(store.getState().doc)[0]!.version).toBe(1);
    await waitFor(() => expect(screen.getByRole('list', { name: 'Changes' }).textContent).not.toContain('Brand'));
    fireEvent.click(screen.getByRole('button', { name: 'Update all' }));
    expect(listLibraries(store.getState().doc)[0]!.version).toBe(2);
    expect((store.getState().doc.nodes[instance] as FrameNode).cornerRadius).toBe(6);
    await waitFor(() => expect(document.body.textContent).toContain('everything this version'));
  });

  it('updates one instance from the right-click command', async () => {
    const { storage, kit, store, updates, instance } = await setup();
    await saveDocument(storage, publishLibrary(patchNode(kit.doc, kit.button, { cornerRadius: 9 }), LATER), LATER);
    updates.learn('device', await listPublishedLibraries(storage, store.getState().doc.id));
    render(
      <EditorContext.Provider value={editorValue(store, storage)}>
        <LibraryToolHost tool={{ kind: 'updateInstance', instanceId: instance }} updates={updates} onClose={() => undefined} />
      </EditorContext.Provider>,
    );
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('version 2'));
    expect((store.getState().doc.nodes[instance] as FrameNode).cornerRadius).toBe(9);
    expect(listLibraries(store.getState().doc)[0]!.version).toBe(1);
  });

  it('swaps a library for another, with the matches to review', async () => {
    const { storage, store, updates, instance } = await setup();
    const other = kitDocument('kit-b', 'Kit B', BLUE, 'brand');
    await saveDocument(storage, other.doc, AT);
    render(
      <EditorContext.Provider value={editorValue(store, storage)}>
        <SwapLibraryDialog updates={updates} from={listLibraries(store.getState().doc)[0]!} candidates={[{ id: 'kit-b', name: 'Kit B', source: 'device' }]} onClose={() => undefined} />
      </EditorContext.Provider>,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Library to swap to' }), { target: { value: 'kit-b' } });
    const matched = await screen.findByRole('region', { name: 'Matched' });
    expect(matched.textContent).toContain('Brand → brand');
    fireEvent.click(screen.getByRole('button', { name: 'Swap library' }));
    expect((store.getState().doc.nodes[instance] as { componentId: string }).componentId).toBe(mirrorId('kit-b', other.button));
    act(() => store.getState().undo());
    expect((store.getState().doc.nodes[instance] as { componentId: string }).componentId).not.toBe(mirrorId('kit-b', other.button));
  });

  it('copies styles and collections through the clipboard and pastes them in another file', async () => {
    const kit = kitDocument('kit-a', 'Kit A');
    const from = createEditorStore(kit.doc);
    let clipboard = '';
    const view = render(
      <EditorContext.Provider value={editorValue(from, new MemoryStorage())}>
        <TokenTransferDialog onClose={() => undefined} writeClipboard={async (text) => void (clipboard = text)} readClipboard={async () => clipboard} />
      </EditorContext.Provider>,
    );
    fireEvent.click(within(screen.getByRole('region', { name: 'Styles' })).getByRole('checkbox'));
    fireEvent.click(within(screen.getByRole('region', { name: 'Variable collections' })).getByRole('checkbox'));
    fireEvent.click(screen.getByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(clipboard).toContain('evora/tokens'));
    view.unmount();
    const to = createEditorStore(createDocument('Other'));
    render(
      <EditorContext.Provider value={editorValue(to, new MemoryStorage())}>
        <TokenTransferDialog onClose={() => undefined} writeClipboard={async () => undefined} readClipboard={async () => clipboard} />
      </EditorContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Paste' }));
    await waitFor(() => expect(Object.values(to.getState().doc.styles).map((s) => s.name)).toEqual(['Brand']));
    expect(Object.values(to.getState().doc.variables).map((v) => v.name)).toEqual(['ink']);
    expect(screen.getByRole('status').textContent).toContain('Pasted 1 styles');
  });

  it('makes an extended collection and overrides a value', () => {
    const kit = kitDocument('kit-a', 'Kit A');
    const store = createEditorStore(importLibrary(createDocument('Design'), source(kit.doc)));
    render(
      <EditorContext.Provider value={editorValue(store, new MemoryStorage())}>
        <ExtendedCollectionsDialog onClose={() => undefined} />
      </EditorContext.Provider>,
    );
    fireEvent.change(screen.getByRole('combobox', { name: 'Collection to extend' }), { target: { value: mirrorId('kit-a', kit.collection) } });
    fireEvent.click(screen.getByRole('button', { name: 'Extend' }));
    const extension = Object.values(store.getState().doc.variableCollections).find((c) => c.extends)!;
    expect(extension.name).toBe('Theme (extended)');
    fireEvent.change(screen.getByLabelText('ink in Mode 1'), { target: { value: '#00ff00' } });
    const variableId = mirrorId('kit-a', Object.keys(kit.doc.variables)[0]!);
    expect(store.getState().doc.variableCollections[extension.id]!.overrides?.[variableId]).toEqual({ [extension.modes[0]!.id]: GREEN });
    fireEvent.click(screen.getByRole('button', { name: 'Reset ink in Mode 1' }));
    expect(store.getState().doc.variableCollections[extension.id]!.overrides).toBeUndefined();
  });
});
