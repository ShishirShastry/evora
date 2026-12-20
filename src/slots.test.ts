import { describe, expect, it } from 'vitest';
import {
  addLayer,
  canMakeSlot,
  clearSlot,
  codeConnectFor,
  containerAt,
  createComponent,
  createComponentSet,
  createDocument,
  createInstance,
  deleteNodes,
  detachInstances,
  getChildIds,
  getPages,
  inspectLayer,
  isSlotFrame,
  listSlots,
  makeSlot,
  mirrorId,
  moveIntoSlot,
  patchNodes,
  reorderNodes,
  repairDocument,
  resetInstances,
  resetSlot,
  setInstanceVariant,
  slotOf,
  slotPropsOf,
  solidPaint,
  swapInstances,
  unmakeSlot,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
} from './core';
import { htmlFor } from './core/dev/screen';
import { createEditorStore, type EditorStore } from './state/editorStore';

/**
 * Slots: a frame of a main component whose content each instance owns.
 * Everything runs through the editor store, which syncs instances after every
 * change exactly as the application does.
 */

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);
const node = (store: EditorStore, id: NodeId): LayerNode => now(store).nodes[id] as LayerNode;

interface Card {
  store: EditorStore;
  pageId: NodeId;
  componentId: NodeId;
  titleId: NodeId;
  contentId: NodeId;
  defaultId: NodeId;
  propId: string;
}

/** A 200 × 200 card: a title rectangle, and a frame "Content" (vertical Auto Layout, gap 10) holding a rectangle "Default", made a slot. */
function card(name = 'Card', y = 0, store = createEditorStore(createDocument('Slots'))): Card {
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids = { componentId: '', titleId: '', contentId: '', defaultId: '', propId: '' };
  act(store, (doc) => {
    const frame = addLayer(doc, 'FRAME', pageId, { x: 0, y, width: 200, height: 200, name });
    const title = addLayer(frame.doc, 'RECTANGLE', frame.id, { x: 0, y: 0, width: 200, height: 20, name: 'Title', fills: [solidPaint(RED)] });
    const content = addLayer(title.doc, 'FRAME', frame.id, { x: 0, y: 40, width: 200, height: 150, name: 'Content' });
    const def = addLayer(content.doc, 'RECTANGLE', content.id, { x: 0, y: 0, width: 50, height: 30, name: 'Default' });
    let next = (createComponent(def.doc, [frame.id]) as { doc: Document }).doc;
    next = patchNodes(next, { [content.id]: { layoutMode: 'VERTICAL', itemSpacing: 10, paddingTop: 0, paddingLeft: 0 } });
    Object.assign(ids, { componentId: frame.id, titleId: title.id, contentId: content.id, defaultId: def.id });
    return next;
  });
  act(store, (doc) => {
    const out = makeSlot(doc, ids.contentId, { description: 'What the card shows' }) as { doc: Document; id: string };
    ids.propId = out.id;
    return out.doc;
  });
  return { store, pageId, ...ids };
}

function place(store: EditorStore, componentId: NodeId, at = { x: 400, y: 0 }): NodeId {
  let id = '';
  act(store, (doc) => {
    const out = createInstance(doc, componentId, { parentId: store.getState().pageId, at }) as { doc: Document; id: NodeId };
    id = out.id;
    return out.doc;
  });
  return id;
}

/** Adds a rectangle to a frame and returns its ID. */
function addRect(store: EditorStore, parentId: NodeId, name: string, height = 20): NodeId {
  let id = '';
  act(store, (doc) => {
    const out = addLayer(doc, 'RECTANGLE', parentId, { x: 0, y: 0, width: 40, height, name });
    id = out.id;
    return out.doc;
  });
  return id;
}

describe('making slots', () => {
  it('makes a frame inside a main component a slot: a SLOT property with a name and description, bound to the frame', () => {
    const c = card();
    const props = slotPropsOf(now(c.store), c.componentId);
    expect(props).toEqual([{ id: c.propId, name: 'Content', type: 'SLOT', description: 'What the card shows' }]);
    expect(node(c.store, c.contentId).propRefs.slot).toBe(c.propId);
    expect(isSlotFrame(node(c.store, c.contentId))).toBe(true);
  });

  it('only makes ordinary frames inside a component into slots', () => {
    const c = card();
    expect(canMakeSlot(now(c.store), c.componentId)).toBe(false);
    expect(canMakeSlot(now(c.store), c.titleId)).toBe(false);
    expect(canMakeSlot(now(c.store), c.contentId)).toBe(false); // already one
    const instanceId = place(c.store, c.componentId);
    expect(canMakeSlot(now(c.store), mirrorId(instanceId, c.contentId))).toBe(false);
    expect(makeSlot(now(c.store), c.componentId)).toBeNull();
  });

  it('keeps preferred instances and survives saving and loading', () => {
    const c = card();
    expect(makeSlot(now(c.store), c.contentId)).toBeNull();
    const other = card('Other', 300);
    const withPreferred = makeSlot(
      patchNodes(now(other.store), { [other.contentId]: { propRefs: {} } }),
      other.contentId,
      { name: 'Body', preferred: ['Icons/*', 'Icons/*', ' '] },
    ) as { doc: Document; id: string };
    const repaired = repairDocument(JSON.parse(JSON.stringify(withPreferred.doc))).doc;
    const prop = slotPropsOf(repaired, other.componentId).find((entry) => entry.id === withPreferred.id);
    expect(prop).toMatchObject({ name: 'Body', type: 'SLOT', preferred: ['Icons/*'] });
    expect((repaired.nodes[other.contentId] as LayerNode).propRefs.slot).toBe(withPreferred.id);
  });

  it('removing the slot takes the property away and resets every instance', () => {
    const c = card();
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    addRect(c.store, slot, 'Mine');
    expect(listSlots(now(c.store), instanceId)[0]?.modified).toBe(true);
    act(c.store, (doc) => unmakeSlot(doc, c.contentId));
    expect(slotPropsOf(now(c.store), c.componentId)).toEqual([]);
    expect(getChildIds(now(c.store), slot)).toEqual([mirrorId(instanceId, c.defaultId)]);
  });
});

describe('slots in instances', () => {
  it('shows the main component’s default content until the instance changes it, and follows the main while it has not', () => {
    const c = card();
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    expect(getChildIds(now(c.store), slot)).toEqual([mirrorId(instanceId, c.defaultId)]);
    expect(listSlots(now(c.store), instanceId)).toMatchObject([{ modified: false, childIds: [mirrorId(instanceId, c.defaultId)] }]);
    // A layer added to the main's slot reaches the instance.
    const extra = addRect(c.store, c.contentId, 'Extra');
    expect(getChildIds(now(c.store), slot)).toEqual([mirrorId(instanceId, c.defaultId), mirrorId(instanceId, extra)]);
  });

  it('lets an instance add layers to a slot: they are its own, and the default content becomes its own too', () => {
    const c = card();
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    const mine = addRect(c.store, slot, 'Mine');
    const kept = mirrorId(instanceId, c.defaultId);
    expect(getChildIds(now(c.store), slot)).toEqual([kept, mine]);
    expect(node(c.store, mine).sourceId).toBeNull();
    expect(node(c.store, kept).sourceId).toBeNull();
    expect((node(c.store, instanceId) as FrameNode).propValues[c.propId]).toBe(true);
    expect(slotOf(now(c.store), mine)).toMatchObject({ propId: c.propId, frame: { id: slot } });
    // Main changes to the slot's default no longer reach it; the rest of the component still does.
    addRect(c.store, c.contentId, 'Extra');
    expect(getChildIds(now(c.store), slot)).toEqual([kept, mine]);
    act(c.store, (doc) => patchNodes(doc, { [c.titleId]: { fills: [solidPaint(BLUE)] } }));
    expect(node(c.store, mirrorId(instanceId, c.titleId)).fills).toEqual([solidPaint(BLUE)]);
    expect(getChildIds(now(c.store), slot)).toEqual([kept, mine]);
  });

  it('lets an instance remove, reorder and edit layers in a slot', () => {
    const c = card();
    addRect(c.store, c.contentId, 'Second');
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    const [first, second] = getChildIds(now(c.store), slot) as [NodeId, NodeId];
    act(c.store, (doc) => deleteNodes(doc, [first]));
    expect(getChildIds(now(c.store), slot)).toEqual([second]);
    expect(listSlots(now(c.store), instanceId)[0]?.modified).toBe(true);
    const third = addRect(c.store, slot, 'Third');
    act(c.store, (doc) => reorderNodes(doc, [third], 'back'));
    expect(getChildIds(now(c.store), slot)).toEqual([third, second]);
    act(c.store, (doc) => patchNodes(doc, { [second]: { fills: [solidPaint(BLUE)], name: 'Renamed' } }));
    expect(node(c.store, second)).toMatchObject({ name: 'Renamed', fills: [solidPaint(BLUE)] });
    // Not an override: nothing is recorded on the instance for it.
    expect(Object.keys((node(c.store, instanceId) as FrameNode).overrides)).toEqual([]);
  });

  it('a reorder alone modifies the slot', () => {
    const c = card();
    addRect(c.store, c.contentId, 'Second');
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    const [first, second] = getChildIds(now(c.store), slot) as [NodeId, NodeId];
    act(c.store, (doc) => reorderNodes(doc, [first], 'front'));
    expect(getChildIds(now(c.store), slot)).toEqual([second, first]);
    expect(listSlots(now(c.store), instanceId)[0]?.modified).toBe(true);
  });

  it('lays out what is in a slot with the slot’s Auto Layout', () => {
    const c = card();
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    const a = addRect(c.store, slot, 'A', 25);
    const b = addRect(c.store, slot, 'B', 15);
    expect(node(c.store, mirrorId(instanceId, c.defaultId))).toMatchObject({ y: 0 });
    expect(node(c.store, a)).toMatchObject({ y: 40 });
    expect(node(c.store, b)).toMatchObject({ y: 75 });
  });

  it('reset slot brings back the default; so does resetting the instance', () => {
    const c = card();
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    const mine = addRect(c.store, slot, 'Mine');
    act(c.store, (doc) => resetSlot(doc, instanceId, c.propId));
    expect(now(c.store).nodes[mine]).toBeUndefined();
    expect(getChildIds(now(c.store), slot)).toEqual([mirrorId(instanceId, c.defaultId)]);
    expect(node(c.store, mirrorId(instanceId, c.defaultId)).sourceId).toBe(c.defaultId);
    expect(listSlots(now(c.store), instanceId)[0]?.modified).toBe(false);
    const again = addRect(c.store, slot, 'Again');
    act(c.store, (doc) => resetInstances(doc, [instanceId]));
    expect(now(c.store).nodes[again]).toBeUndefined();
    expect(getChildIds(now(c.store), slot)).toEqual([mirrorId(instanceId, c.defaultId)]);
  });

  it('delete contents empties the slot, and undo brings it back', () => {
    const c = card();
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    act(c.store, (doc) => clearSlot(doc, instanceId, c.propId));
    expect(getChildIds(now(c.store), slot)).toEqual([]);
    expect(listSlots(now(c.store), instanceId)[0]).toMatchObject({ modified: true, childIds: [] });
    addRect(c.store, c.contentId, 'Extra');
    expect(getChildIds(now(c.store), slot)).toEqual([]);
    c.store.getState().undo();
    c.store.getState().undo();
    expect(getChildIds(now(c.store), slot)).toEqual([mirrorId(instanceId, c.defaultId)]);
  });

  it('detaching keeps what is in the slot', () => {
    const c = card();
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    const mine = addRect(c.store, slot, 'Mine');
    act(c.store, (doc) => detachInstances(doc, [instanceId]));
    expect(node(c.store, instanceId)).toMatchObject({ kind: 'FRAME' });
    expect(getChildIds(now(c.store), slot)).toEqual([mirrorId(instanceId, c.defaultId), mine]);
  });

  it('puts what is dropped on a slot into it, and not into the rest of an instance', () => {
    const c = card();
    const instanceId = place(c.store, c.componentId, { x: 400, y: 0 });
    const slot = mirrorId(instanceId, c.contentId);
    expect(containerAt(now(c.store), c.pageId, { x: 450, y: 150 })).toBe(slot);
    expect(containerAt(now(c.store), c.pageId, { x: 450, y: 10 })).toBe(c.pageId);
    let loose = '';
    act(c.store, (doc) => {
      const out = addLayer(doc, 'ELLIPSE', c.pageId, { x: 800, y: 0, width: 10, height: 10, name: 'Loose' });
      loose = out.id;
      return out.doc;
    });
    act(c.store, (doc) => moveIntoSlot(doc, [loose], instanceId, c.propId));
    expect(node(c.store, loose).parentId).toBe(slot);
    expect(listSlots(now(c.store), instanceId)[0]?.modified).toBe(true);
  });

  it('adds instances of other components to a slot, which stay instances', () => {
    const c = card();
    const icon = card('Icon', 600, c.store);
    const instanceId = place(c.store, c.componentId);
    const slot = mirrorId(instanceId, c.contentId);
    let inner = '';
    act(c.store, (doc) => {
      const out = createInstance(doc, icon.componentId, { parentId: slot, at: { x: 0, y: 0 } }) as { doc: Document; id: NodeId };
      inner = out.id;
      return out.doc;
    });
    expect(node(c.store, inner)).toMatchObject({ kind: 'INSTANCE', componentId: icon.componentId, sourceId: null });
    expect(getChildIds(now(c.store), inner).length).toBe(2);
    // The inner instance follows its own component.
    act(c.store, (doc) => patchNodes(doc, { [icon.titleId]: { fills: [solidPaint(BLUE)] } }));
    expect(node(c.store, mirrorId(inner, icon.titleId)).fills).toEqual([solidPaint(BLUE)]);
  });
});

describe('slots across variants and swaps', () => {
  /** Two cards combined into a set, each with its "Content" slot (one property on the set). */
  function cardSet(): { store: EditorStore; a: Card; b: Card; setId: NodeId } {
    const store = createEditorStore(createDocument('Slots'));
    const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
    const ids = { a: { componentId: '', contentId: '', defaultId: '', titleId: '' }, b: { componentId: '', contentId: '', defaultId: '', titleId: '' } };
    let setId = '';
    act(store, (doc) => {
      let next = doc;
      for (const [key, y] of [['a', 0], ['b', 300]] as const) {
        const frame = addLayer(next, 'FRAME', pageId, { x: 0, y, width: 200, height: 200, name: key === 'a' ? 'Small' : 'Large' });
        const title = addLayer(frame.doc, 'RECTANGLE', frame.id, { x: 0, y: 0, width: 200, height: 20, name: 'Title' });
        const content = addLayer(title.doc, 'FRAME', frame.id, { x: 0, y: 40, width: 200, height: 150, name: 'Content' });
        const def = addLayer(content.doc, 'RECTANGLE', content.id, { x: 0, y: 0, width: 50, height: 30, name: 'Default' });
        next = (createComponent(def.doc, [frame.id]) as { doc: Document }).doc;
        Object.assign(ids[key], { componentId: frame.id, contentId: content.id, defaultId: def.id, titleId: title.id });
      }
      const set = createComponentSet(next, [ids.a.componentId, ids.b.componentId]) as { doc: Document; id: NodeId };
      setId = set.id;
      return set.doc;
    });
    let propId = '';
    act(store, (doc) => {
      const first = makeSlot(doc, ids.a.contentId) as { doc: Document; id: string };
      const second = makeSlot(first.doc, ids.b.contentId) as { doc: Document; id: string };
      propId = first.id;
      expect(second.id).toBe(first.id);
      return second.doc;
    });
    return { store, setId, a: { store, pageId, ...ids.a, propId }, b: { store, pageId, ...ids.b, propId } };
  }

  it('keeps an instance’s slot content when it switches to another variant', () => {
    const { store, a, b } = cardSet();
    const instanceId = place(store, a.componentId);
    const mine = addRect(store, mirrorId(instanceId, a.contentId), 'Mine');
    act(store, (doc) => setInstanceVariant(doc, [instanceId], 'Property 1', 'Large'));
    expect((node(store, instanceId) as FrameNode).componentId).toBe(b.componentId);
    const slot = mirrorId(instanceId, b.contentId);
    expect(getChildIds(now(store), slot)).toEqual([mirrorId(instanceId, a.defaultId), mine]);
    expect(now(store).nodes[mirrorId(instanceId, a.contentId)]).toBeUndefined();
    // And back.
    act(store, (doc) => setInstanceVariant(doc, [instanceId], 'Property 1', 'Small'));
    expect(getChildIds(now(store), mirrorId(instanceId, a.contentId))).toEqual([mirrorId(instanceId, a.defaultId), mine]);
  });

  it('an unmodified slot shows the new variant’s default', () => {
    const { store, a, b } = cardSet();
    const instanceId = place(store, a.componentId);
    act(store, (doc) => setInstanceVariant(doc, [instanceId], 'Property 1', 'Large'));
    expect(getChildIds(now(store), mirrorId(instanceId, b.contentId))).toEqual([mirrorId(instanceId, b.defaultId)]);
  });

  it('keeps slot content on a swap to a component with a slot of the same name, and drops it otherwise', () => {
    const c = card();
    const other = card('Other', 300, c.store);
    const plain = card('Plain', 600, c.store);
    act(c.store, (doc) => unmakeSlot(doc, plain.contentId));
    const instanceId = place(c.store, c.componentId);
    const mine = addRect(c.store, mirrorId(instanceId, c.contentId), 'Mine');
    act(c.store, (doc) => swapInstances(doc, [instanceId], other.componentId));
    expect(getChildIds(now(c.store), mirrorId(instanceId, other.contentId))).toEqual([mirrorId(instanceId, c.defaultId), mine]);
    expect(listSlots(now(c.store), instanceId)[0]?.modified).toBe(true);
    act(c.store, (doc) => swapInstances(doc, [instanceId], plain.componentId));
    expect(now(c.store).nodes[mine]).toBeUndefined();
    expect(getChildIds(now(c.store), mirrorId(instanceId, plain.contentId))).toEqual([mirrorId(instanceId, plain.defaultId)]);
  });
});

describe('slots in Dev Mode', () => {
  it('code and Inspect include what is in the slot', () => {
    const c = card();
    const instanceId = place(c.store, c.componentId);
    addRect(c.store, mirrorId(instanceId, c.contentId), 'Mine');
    const html = htmlFor(now(c.store), instanceId).html;
    expect(html).toContain('class="mine"');
    expect(html).toContain('class="default"');
    const rows = inspectLayer(now(c.store), instanceId).flatMap((section) => section.rows);
    expect(rows).toContainEqual({ label: 'Content', value: 'Default, Mine (modified)' });
    act(c.store, (doc) => patchNodes(doc, { [c.componentId]: { codeConnect: { component: 'Card', source: '', snippet: '<Card>\n{Content}\n</Card>' } } }));
    expect(codeConnectFor(now(c.store), instanceId)?.code).toBe('<Card>\n{/* Default */}\n{/* Mine */}\n</Card>');
  });
});
