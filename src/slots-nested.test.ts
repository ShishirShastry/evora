import { describe, expect, it } from 'vitest';
import {
  addLayer,
  clearSlot,
  createComponent,
  createDocument,
  createInstance,
  deleteNodes,
  detachInstances,
  getChildIds,
  getPages,
  instanceOf,
  listSlots,
  makeSlot,
  mirrorId,
  patchNodes,
  repairDocument,
  resetInstances,
  resetSlot,
  slotModifiedHere,
  slotOf,
  solidPaint,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
} from './core';
import { createEditorStore, type EditorStore } from './state/editorStore';

/**
 * Slots of nested instances: a Card (with a slot "Content" holding a
 * rectangle "Default") used inside a Panel component; instances of the Panel
 * expose the Card's slot.
 */

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };
const GREEN = { r: 0, g: 1, b: 0 };

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
const node = (store: EditorStore, id: NodeId): LayerNode => now(store).nodes[id] as LayerNode;
const names = (store: EditorStore, parentId: NodeId): string[] => getChildIds(now(store), parentId).map((id) => node(store, id).name);

function addRect(store: EditorStore, parentId: NodeId, name: string, color = RED): NodeId {
  let id = '';
  act(store, (doc) => {
    const out = addLayer(doc, 'RECTANGLE', parentId, { x: 0, y: 0, width: 40, height: 20, name, fills: [solidPaint(color)] });
    id = out.id;
    return out.doc;
  });
  return id;
}

function instanceIn(store: EditorStore, componentId: NodeId, parentId: NodeId, at = { x: 0, y: 0 }): NodeId {
  let id = '';
  act(store, (doc) => {
    const out = createInstance(doc, componentId, { parentId, at }) as { doc: Document; id: NodeId };
    id = out.id;
    return out.doc;
  });
  return id;
}

interface Setup {
  store: EditorStore;
  pageId: NodeId;
  card: NodeId;
  content: NodeId;
  def: NodeId;
  propId: string;
  panel: NodeId;
  /** The Card instance inside the Panel main. */
  inner: NodeId;
}

function setup(): Setup {
  const store = createEditorStore(createDocument('Nested slots'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids = { card: '', content: '', def: '', propId: '', panel: '', inner: '' };
  act(store, (doc) => {
    const frame = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 200, name: 'Card' });
    const content = addLayer(frame.doc, 'FRAME', frame.id, { x: 0, y: 40, width: 200, height: 150, name: 'Content' });
    const def = addLayer(content.doc, 'RECTANGLE', content.id, { x: 0, y: 0, width: 50, height: 30, name: 'Default' });
    Object.assign(ids, { card: frame.id, content: content.id, def: def.id });
    return (createComponent(def.doc, [frame.id]) as { doc: Document }).doc;
  });
  act(store, (doc) => {
    const out = makeSlot(doc, ids.content) as { doc: Document; id: string };
    ids.propId = out.id;
    return out.doc;
  });
  act(store, (doc) => {
    const frame = addLayer(doc, 'FRAME', pageId, { x: 400, y: 0, width: 300, height: 300, name: 'Panel' });
    ids.panel = frame.id;
    return frame.doc;
  });
  ids.inner = instanceIn(store, ids.card, ids.panel, { x: 450, y: 50 });
  act(store, (doc) => (createComponent(doc, [ids.panel]) as { doc: Document }).doc);
  return { store, pageId, ...ids };
}

describe('slots of nested instances', () => {
  it('an instance of the outer component exposes the nested instance’s slot, which can be filled there', () => {
    const s = setup();
    const outer = instanceIn(s.store, s.panel, s.pageId, { x: 0, y: 500 });
    const nested = mirrorId(outer, s.inner);
    const frame = mirrorId(nested, s.content);
    expect(listSlots(now(s.store), nested)).toMatchObject([{ prop: { id: s.propId }, modified: false, childIds: [mirrorId(nested, s.def)] }]);
    expect(slotOf(now(s.store), mirrorId(nested, s.def))).toMatchObject({ instance: { id: nested }, propId: s.propId });

    const mine = addRect(s.store, frame, 'Mine');
    expect(names(s.store, frame)).toEqual(['Default', 'Mine']);
    expect(node(s.store, mine).sourceId).toBeNull();
    expect(slotModifiedHere(now(s.store), nested, s.propId)).toBe(true);
    // Recorded as a change to the nested instance, on the outer one.
    expect((node(s.store, outer) as FrameNode).overrides[s.inner]?.propValues).toMatchObject({ [s.propId]: true });

    // The main's default no longer reaches it; the rest of the Panel still does.
    addRect(s.store, s.content, 'Extra');
    expect(names(s.store, frame)).toEqual(['Default', 'Mine']);
    act(s.store, (doc) => patchNodes(doc, { [s.panel]: { fills: [solidPaint(BLUE)] } }));
    expect(node(s.store, outer).fills).toEqual([solidPaint(BLUE)]);
    expect(names(s.store, frame)).toEqual(['Default', 'Mine']);

    // Saved and opened again, it is the same.
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(s.store)))).doc;
    expect(getChildIds(reopened, frame).map((id) => (reopened.nodes[id] as LayerNode).name)).toEqual(['Default', 'Mine']);

    // Reset slot brings back the main's default, with the layer added to it since.
    act(s.store, (doc) => resetSlot(doc, nested, s.propId));
    expect(names(s.store, frame)).toEqual(['Default', 'Extra']);
    expect(now(s.store).nodes[mine]).toBeUndefined();
    expect(slotModifiedHere(now(s.store), nested, s.propId)).toBe(false);
  });

  it('delete contents and resetting the outer instance work on the nested slot', () => {
    const s = setup();
    const outer = instanceIn(s.store, s.panel, s.pageId, { x: 0, y: 500 });
    const nested = mirrorId(outer, s.inner);
    const frame = mirrorId(nested, s.content);
    act(s.store, (doc) => clearSlot(doc, nested, s.propId));
    expect(getChildIds(now(s.store), frame)).toEqual([]);
    addRect(s.store, s.content, 'Extra');
    expect(getChildIds(now(s.store), frame)).toEqual([]);
    act(s.store, (doc) => resetInstances(doc, [outer]));
    expect(names(s.store, frame)).toEqual(['Default', 'Extra']);
  });

  it('passes on what a nested instance holds in a slot in the main component, until an instance changes it', () => {
    const s = setup();
    const mainSlot = mirrorId(s.inner, s.content);
    const hello = addRect(s.store, mainSlot, 'Hello');
    expect(names(s.store, mainSlot)).toEqual(['Default', 'Hello']);

    const outer = instanceIn(s.store, s.panel, s.pageId, { x: 0, y: 500 });
    const nested = mirrorId(outer, s.inner);
    const frame = mirrorId(nested, s.content);
    expect(names(s.store, frame)).toEqual(['Default', 'Hello']);
    const copy = mirrorId(outer, hello);
    expect(node(s.store, copy).sourceId).toBe(hello);
    expect(instanceOf(now(s.store), copy)?.id).toBe(outer);
    expect(slotModifiedHere(now(s.store), nested, s.propId)).toBe(false);

    // The main changes it: the copy follows. The instance changes the copy: an override of the outer instance.
    act(s.store, (doc) => patchNodes(doc, { [hello]: { fills: [solidPaint(BLUE)] } }));
    expect(node(s.store, copy).fills).toEqual([solidPaint(BLUE)]);
    act(s.store, (doc) => patchNodes(doc, { [copy]: { fills: [solidPaint(GREEN)] } }));
    expect((node(s.store, outer) as FrameNode).overrides[hello]).toMatchObject({ fills: [solidPaint(GREEN)] });
    act(s.store, (doc) => patchNodes(doc, { [hello]: { name: 'Hello there' } }));
    expect(node(s.store, copy)).toMatchObject({ name: 'Hello there', fills: [solidPaint(GREEN)] });

    // The instance adds to the slot: the content becomes its own, and the main's no longer reaches it.
    const mine = addRect(s.store, frame, 'Mine');
    expect(names(s.store, frame)).toEqual(['Default', 'Hello there', 'Mine']);
    expect(getChildIds(now(s.store), frame).every((id) => node(s.store, id).sourceId === null)).toBe(true);
    expect(slotModifiedHere(now(s.store), nested, s.propId)).toBe(true);
    act(s.store, (doc) => patchNodes(doc, { [hello]: { name: 'Changed in main' } }));
    expect(names(s.store, frame)).toEqual(['Default', 'Hello there', 'Mine']);
    // A second instance still follows the main.
    const other = instanceIn(s.store, s.panel, s.pageId, { x: 0, y: 900 });
    expect(names(s.store, mirrorId(mirrorId(other, s.inner), s.content))).toEqual(['Default', 'Changed in main']);

    // Reset slot: the main's content again.
    act(s.store, (doc) => resetSlot(doc, nested, s.propId));
    expect(names(s.store, frame)).toEqual(['Default', 'Changed in main']);
    expect(now(s.store).nodes[mine]).toBeUndefined();
    expect(slotModifiedHere(now(s.store), nested, s.propId)).toBe(false);
    // Undo the reset: the instance's own content is back.
    s.store.getState().undo();
    expect(names(s.store, frame)).toEqual(['Default', 'Hello there', 'Mine']);
  });

  it('removes the copies when the main removes the content, and detaching keeps them as plain layers', () => {
    const s = setup();
    const mainSlot = mirrorId(s.inner, s.content);
    const hello = addRect(s.store, mainSlot, 'Hello');
    const outer = instanceIn(s.store, s.panel, s.pageId, { x: 0, y: 500 });
    const frame = mirrorId(mirrorId(outer, s.inner), s.content);
    act(s.store, (doc) => deleteNodes(doc, [hello]));
    expect(names(s.store, frame)).toEqual(['Default']);
    const again = addRect(s.store, mainSlot, 'Again');
    expect(names(s.store, frame)).toEqual(['Default', 'Again']);
    act(s.store, (doc) => detachInstances(doc, [outer]));
    expect(node(s.store, outer)).toMatchObject({ kind: 'FRAME' });
    const copy = mirrorId(outer, again);
    expect(node(s.store, copy)).toMatchObject({ name: 'Again', sourceId: null });
    // The nested instance is now an instance of its own, holding that content in its slot.
    const nested = mirrorId(outer, s.inner);
    expect(node(s.store, nested)).toMatchObject({ kind: 'INSTANCE', sourceId: null });
    act(s.store, (doc) => patchNodes(doc, { [again]: { name: 'Later' } }));
    expect(names(s.store, frame)).toEqual(['Default', 'Again']);
  });
});
