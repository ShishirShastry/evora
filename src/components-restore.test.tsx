// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addLayer,
  canRestoreComponent,
  createComponent,
  createComponentSet,
  createDocument,
  createInstance,
  DELETED_MAIN_KEY,
  deleteNodes,
  deletedMainOf,
  getPages,
  importLibrary,
  mirrorId,
  patchNodes,
  publishLibrary,
  removeLibrary,
  repairDocument,
  restoreComponent,
  solidPaint,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
  type Publication,
} from './core';
import { ImageCache } from './engine/images/imageCache';
import { MemoryStorage } from './persistence/storage';
import { getCommand, runCommand } from './state/commands';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { EditorContext, type EditorContextValue } from './ui/editor/EditorContext';
import { pictureParts, pictureStale } from './ui/components/ComponentPicker';
import { ComponentSection, ComponentsPanel } from './ui/panels/ComponentSections';

afterEach(cleanup);

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
const node = (store: EditorStore, id: NodeId): LayerNode => now(store).nodes[id] as LayerNode;

function editor(store: EditorStore): EditorContextValue {
  return { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
}

/** A component "Card" (a box inside) with two instances, one with its box in red. */
function setup() {
  const store = createEditorStore(createDocument('Restore'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids = { card: '', box: '', a: '', b: '' };
  act(store, (doc) => {
    const frame = addLayer(doc, 'FRAME', pageId, { x: 40, y: 60, width: 100, height: 100, name: 'Card' });
    const box = addLayer(frame.doc, 'RECTANGLE', frame.id, { x: 10, y: 10, width: 20, height: 20, name: 'Box', fills: [solidPaint(BLUE)] });
    Object.assign(ids, { card: frame.id, box: box.id });
    let next = (createComponent(box.doc, [frame.id]) as { doc: Document }).doc;
    const a = createInstance(next, frame.id, { parentId: pageId, at: { x: 300, y: 0 } }) as { doc: Document; id: NodeId };
    const b = createInstance(a.doc, frame.id, { parentId: pageId, at: { x: 500, y: 0 } }) as { doc: Document; id: NodeId };
    next = b.doc;
    Object.assign(ids, { a: a.id, b: b.id });
    return next;
  });
  act(store, (doc) => patchNodes(doc, { [mirrorId(ids.a, ids.box)]: { fills: [solidPaint(RED)] } }));
  return { store, pageId, ...ids };
}

describe('Restore component', () => {
  it('brings a deleted main component back where it was, with its instances and their overrides', () => {
    const s = setup();
    act(s.store, (doc) => deleteNodes(doc, [s.card]));
    expect(node(s.store, s.a)).toMatchObject({ kind: 'FRAME', componentId: null });
    expect(deletedMainOf(now(s.store), s.a)).toMatchObject({ componentId: s.card, name: 'Card', overrides: { [s.box]: { fills: [solidPaint(RED)] } } });
    expect(canRestoreComponent(now(s.store), s.a)).toBe(true);
    expect(canRestoreComponent(now(s.store), s.pageId)).toBe(false);

    // The copy survives saving and opening.
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(s.store)))).doc;
    expect(canRestoreComponent(reopened, s.b)).toBe(true);

    s.store.getState().setSelection([s.b]);
    expect(getCommand('object.restoreComponent')?.enabled?.(s.store.getState())).toBe(true);
    runCommand(getCommand('object.restoreComponent')!, { store: s.store, app: {} as never });
    expect(node(s.store, s.card)).toMatchObject({ kind: 'COMPONENT', name: 'Card', x: 40, y: 60, parentId: s.pageId });
    expect(node(s.store, s.box)).toMatchObject({ parentId: s.card, fills: [solidPaint(BLUE)] });
    for (const id of [s.a, s.b]) {
      expect(node(s.store, id)).toMatchObject({ kind: 'INSTANCE', componentId: s.card });
      expect(node(s.store, mirrorId(id, s.box)).sourceId).toBe(s.box);
      expect(node(s.store, id).pluginData?.[DELETED_MAIN_KEY]).toBeUndefined();
    }
    expect((node(s.store, s.a) as FrameNode).overrides[s.box]).toMatchObject({ fills: [solidPaint(RED)] });
    expect(node(s.store, mirrorId(s.a, s.box)).fills).toEqual([solidPaint(RED)]);
    // They follow it again.
    act(s.store, (doc) => patchNodes(doc, { [s.box]: { name: 'Square', width: 30 } }));
    expect(node(s.store, mirrorId(s.b, s.box))).toMatchObject({ name: 'Square', width: 30 });
    expect(node(s.store, mirrorId(s.a, s.box))).toMatchObject({ name: 'Square', fills: [solidPaint(RED)] });
    expect(canRestoreComponent(now(s.store), s.a)).toBe(false);
    // One undo step.
    s.store.getState().undo();
    s.store.getState().undo();
    expect(now(s.store).nodes[s.card]).toBeUndefined();
    expect((node(s.store, s.a) as FrameNode).kind).toBe('FRAME');
  });

  it('puts the component beside the frame when its place is gone, and keeps a variant in its set', () => {
    const s = setup();
    let section = '';
    act(s.store, (doc) => {
      const frame = addLayer(doc, 'FRAME', s.pageId, { x: 1000, y: 0, width: 400, height: 400, name: 'Holder' });
      section = frame.id;
      return patchNodes(frame.doc, { [s.card]: { parentId: frame.id } });
    });
    act(s.store, (doc) => deleteNodes(doc, [section]));
    expect(restoreComponent(now(s.store), s.pageId)).toBeNull();
    const out = restoreComponent(now(s.store), s.a) as { doc: Document; id: NodeId };
    expect(out.doc.nodes[s.card]).toMatchObject({ parentId: s.pageId, x: 300 + 100 + 40, y: 0 });

    // A variant goes back into its set.
    const v = setup();
    let setId = '';
    act(v.store, (doc) => {
      const out = createComponentSet(doc, [v.card]) as { doc: Document; id: NodeId };
      setId = out.id;
      return out.doc;
    });
    act(v.store, (doc) => deleteNodes(doc, [v.card]));
    act(v.store, (doc) => (restoreComponent(doc, v.a) as { doc: Document }).doc);
    expect(node(v.store, v.card)).toMatchObject({ kind: 'COMPONENT', parentId: setId });
  });

  it('keeps nothing to restore for a library’s component that is removed with its library', () => {
    const lib = setup();
    act(lib.store, (doc) => publishLibrary(doc, '2026-12-20T12:00:00.000Z'));
    const user = createEditorStore(createDocument('User'));
    const pageId = (getPages(now(user))[0] as { id: NodeId }).id;
    act(user, (doc) => importLibrary(doc, { id: now(lib.store).id, name: 'Kit', publication: now(lib.store).publication as Publication }));
    let inst = '';
    act(user, (doc) => {
      const out = createInstance(doc, mirrorId(now(lib.store).id, lib.card), { parentId: pageId, at: { x: 0, y: 0 } }) as { doc: Document; id: NodeId };
      inst = out.id;
      return out.doc;
    });
    act(user, (doc) => removeLibrary(doc, now(lib.store).id));
    expect((node(user, inst) as FrameNode).kind).toBe('FRAME');
    expect(canRestoreComponent(now(user), inst)).toBe(false);
  });

  it('the panel offers it for a frame whose main was deleted', () => {
    const s = setup();
    act(s.store, (doc) => deleteNodes(doc, [s.card]));
    s.store.getState().setSelection([s.a]);
    render(
      <EditorContext.Provider value={editor(s.store)}>
        <ComponentSection layers={[node(s.store, s.a)]} />
      </EditorContext.Provider>,
    );
    expect(screen.getByRole('note', { name: 'Main component deleted' }).textContent).toContain('“Card” was deleted');
    fireEvent.click(screen.getByRole('button', { name: /Restore component/ }));
    expect((node(s.store, s.card) as FrameNode).kind).toBe('COMPONENT');
  });
});

describe('Select all instances and the Components list', () => {
  it('selects every instance of a component', () => {
    const s = setup();
    s.store.getState().setSelection([s.card]);
    runCommand(getCommand('object.selectInstances')!, { store: s.store, app: {} as never });
    expect([...s.store.getState().selection].sort()).toEqual([s.a, s.b].sort());
  });

  it('shows a picture of each component, drawn again only when that component changes', () => {
    const s = setup();
    render(
      <EditorContext.Provider value={editor(s.store)}>
        <ComponentsPanel />
      </EditorContext.Provider>,
    );
    const row = screen.getByRole('button', { name: 'Go to component Card' });
    expect(row.querySelector('[data-thumbnail]')).not.toBeNull();
    const parts = pictureParts(now(s.store), s.card);
    // A change elsewhere leaves it as drawn; a change inside the component does not.
    act(s.store, (doc) => patchNodes(doc, { [s.a]: { x: 900 } }));
    expect(pictureStale(parts, pictureParts(now(s.store), s.card))).toBe(false);
    act(s.store, (doc) => patchNodes(doc, { [s.box]: { fills: [solidPaint(RED)] } }));
    expect(pictureStale(parts, pictureParts(now(s.store), s.card))).toBe(true);
  });
});
