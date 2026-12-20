// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  addLayer,
  canWrapInSlot,
  createComponent,
  createDocument,
  createInstance,
  documentSlotViolations,
  getChildIds,
  getPages,
  isSlotFrame,
  listSlots,
  makeSlot,
  mirrorId,
  newSlotViolations,
  repairDocument,
  setSlotSettings,
  slotLimitViolations,
  slotPropsOf,
  type ComponentProp,
  type Document,
  type FrameNode,
  type NodeId,
} from './core';
import { ImageCache } from './engine/images/imageCache';
import { MemoryStorage } from './persistence/storage';
import { PluginApi } from './plugins/api';
import { getCommand, runCommand } from './state/commands';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { EditorContext, type EditorContextValue } from './ui/editor/EditorContext';
import { PropExtras } from './ui/panels/ComponentExtras';
import { ComponentSection } from './ui/panels/ComponentSections';
import { SlotControl, slotOffers } from './ui/panels/SlotControls';

afterEach(cleanup);

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);

function editor(store: EditorStore): EditorContextValue {
  return { store, app: {} as never, controller: { current: null }, storage: new MemoryStorage(), images: new ImageCache(async () => null), placeFiles: async () => undefined, pickImage: async () => null };
}

/** A card with a slot "Content" (holding "Default"), components Star and Heart (Star preferred), and an instance of the card. */
function setup() {
  const store = createEditorStore(createDocument('Slot limits'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids = { card: '', content: '', def: '', star: '', heart: '', propId: '', instance: '' };
  act(store, (doc) => {
    const frame = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 200, name: 'Card' });
    const content = addLayer(frame.doc, 'FRAME', frame.id, { x: 0, y: 40, width: 200, height: 150, name: 'Content' });
    const def = addLayer(content.doc, 'RECTANGLE', content.id, { x: 0, y: 0, width: 50, height: 30, name: 'Default' });
    let next = (createComponent(def.doc, [frame.id]) as { doc: Document }).doc;
    const star = addLayer(next, 'FRAME', pageId, { x: 0, y: 400, width: 24, height: 24, name: 'Star' });
    next = (createComponent(star.doc, [star.id]) as { doc: Document }).doc;
    const heart = addLayer(next, 'FRAME', pageId, { x: 100, y: 400, width: 24, height: 24, name: 'Heart' });
    next = (createComponent(heart.doc, [heart.id]) as { doc: Document }).doc;
    Object.assign(ids, { card: frame.id, content: content.id, def: def.id, star: star.id, heart: heart.id });
    return next;
  });
  act(store, (doc) => {
    const out = makeSlot(doc, ids.content, { preferred: [ids.star] }) as { doc: Document; id: string };
    ids.propId = out.id;
    return out.doc;
  });
  act(store, (doc) => {
    const out = createInstance(doc, ids.card, { parentId: pageId, at: { x: 300, y: 0 } }) as { doc: Document; id: NodeId };
    ids.instance = out.id;
    return out.doc;
  });
  return { store, pageId, ...ids };
}

const prop = (store: EditorStore, card: NodeId): ComponentProp => slotPropsOf(now(store), card)[0] as ComponentProp;

function addInstance(store: EditorStore, componentId: NodeId, parentId: NodeId): NodeId {
  let id = '';
  act(store, (doc) => {
    const out = createInstance(doc, componentId, { parentId, at: { x: 0, y: 0 } }) as { doc: Document; id: NodeId };
    id = out.id;
    return out.doc;
  });
  return id;
}

describe('slot settings', () => {
  it('sets minimum, maximum and preferred-only, keeps them in order and through saving', () => {
    const s = setup();
    act(s.store, (doc) => setSlotSettings(doc, s.card, s.propId, { minChildren: 1, maxChildren: 2, allowPreferredValuesOnly: true }));
    expect(prop(s.store, s.card)).toMatchObject({ minChildren: 1, maxChildren: 2, allowPreferredValuesOnly: true });
    // A maximum under the minimum brings the minimum down to it.
    act(s.store, (doc) => setSlotSettings(doc, s.card, s.propId, { maxChildren: 0 }));
    expect(prop(s.store, s.card)).toMatchObject({ minChildren: 0, maxChildren: 0 });
    act(s.store, (doc) => setSlotSettings(doc, s.card, s.propId, { maxChildren: 3, minChildren: 2.4 }));
    const reopened = repairDocument(JSON.parse(JSON.stringify(now(s.store)))).doc;
    expect(slotPropsOf(reopened, s.card)[0]).toMatchObject({ minChildren: 2, maxChildren: 3, allowPreferredValuesOnly: true });
    // Taken away with null; not for other kinds of property.
    act(s.store, (doc) => setSlotSettings(doc, s.card, s.propId, { minChildren: null, maxChildren: null, allowPreferredValuesOnly: false }));
    expect(prop(s.store, s.card)).not.toHaveProperty('minChildren');
    expect(prop(s.store, s.card)).not.toHaveProperty('allowPreferredValuesOnly');
    // Damaged values in a file are dropped or brought into range.
    const damaged = JSON.parse(JSON.stringify(now(s.store))) as { nodes: Record<string, { componentProps: Record<string, unknown>[] }> };
    Object.assign(damaged.nodes[s.card]!.componentProps[0]!, { minChildren: 9, maxChildren: 4, allowPreferredValuesOnly: 'yes' });
    expect(slotPropsOf(repairDocument(damaged).doc, s.card)[0]).toMatchObject({ minChildren: 4, maxChildren: 4 });
    expect(slotPropsOf(repairDocument(damaged).doc, s.card)[0]).not.toHaveProperty('allowPreferredValuesOnly');
  });

  it('reports what an instance’s slot breaks, as Figma’s limitViolations, and which edit broke it', () => {
    const s = setup();
    act(s.store, (doc) => setSlotSettings(doc, s.card, s.propId, { minChildren: 2, maxChildren: 3, allowPreferredValuesOnly: true }));
    const slot = mirrorId(s.instance, s.content);
    // One rectangle: too few, and not a preferred instance.
    expect(slotLimitViolations(now(s.store), s.instance, s.propId)).toEqual(['BELOW_MIN', 'HAS_NON_PREFERRED']);
    const before = now(s.store);
    addInstance(s.store, s.star, slot);
    addInstance(s.store, s.star, slot);
    addInstance(s.store, s.heart, slot);
    expect(getChildIds(now(s.store), slot)).toHaveLength(4);
    expect(slotLimitViolations(now(s.store), s.instance, s.propId)).toEqual(['ABOVE_MAX', 'HAS_NON_PREFERRED']);
    expect(documentSlotViolations(now(s.store)).map((entry) => entry.violation)).toEqual(['ABOVE_MAX', 'HAS_NON_PREFERRED']);
    expect(newSlotViolations(before, now(s.store)).map((entry) => entry.violation)).toEqual(['ABOVE_MAX']);
    // A guide, not a block: the layers are there.
    act(s.store, (doc) => setSlotSettings(doc, s.card, s.propId, { maxChildren: null, allowPreferredValuesOnly: false }));
    expect(slotLimitViolations(now(s.store), s.instance, s.propId)).toEqual([]);
    expect(newSlotViolations(now(s.store), now(s.store))).toEqual([]);
  });

  it('offers only preferred components when the slot allows only those, and the preferred first otherwise', () => {
    const s = setup();
    // Never the card itself, which the instance shows.
    expect(slotOffers(now(s.store), s.instance, prop(s.store, s.card)).map((entry) => [entry.name, entry.preferred])).toEqual([
      ['Star', true],
      ['Heart', false],
    ]);
    act(s.store, (doc) => setSlotSettings(doc, s.card, s.propId, { allowPreferredValuesOnly: true }));
    expect(slotOffers(now(s.store), s.instance, prop(s.store, s.card)).map((entry) => entry.name)).toEqual(['Star']);
  });

  it('the panel shows the limits with a check or a warning, and edits the settings', () => {
    const s = setup();
    act(s.store, (doc) => setSlotSettings(doc, s.card, s.propId, { maxChildren: 1 }));
    const draw = () => <SlotControl store={s.store} doc={now(s.store)} instance={now(s.store).nodes[s.instance] as FrameNode} prop={prop(s.store, s.card)} label="Card" />;
    const view = render(draw());
    expect(screen.getByRole('group', { name: 'Slot Content' }).textContent).toContain('1 layer (at most 1)');
    expect(screen.getByRole('status', { name: 'Limits of slot Content' }).textContent).toBe('✓');
    fireEvent.change(screen.getByRole('combobox', { name: 'Card: add to slot Content' }), { target: { value: s.heart } });
    view.rerender(draw());
    expect(screen.getByRole('status', { name: 'Limits of slot Content' }).textContent).toBe('⚠');
    expect(screen.getByRole('status', { name: 'Limits of slot Content' }).getAttribute('title')).toBe('Too many layers');
    cleanup();

    const owner = () => now(s.store).nodes[s.card] as FrameNode;
    render(<PropExtras store={s.store} owner={owner()} prop={prop(s.store, s.card)} />);
    const min = screen.getByRole('textbox', { name: 'Min layers in Content' });
    fireEvent.change(min, { target: { value: '1' } });
    fireEvent.blur(min);
    expect(prop(s.store, s.card)).toMatchObject({ minChildren: 1, maxChildren: 1 });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Only allow preferred instances in Content' }));
    expect(prop(s.store, s.card).allowPreferredValuesOnly).toBe(true);
  });

  it('the plugin API reads and sets slot settings and reports violations', async () => {
    const s = setup();
    const api = new PluginApi({ store: s.store, manifest: { id: 'com.example.slots', name: 'Slots', permissions: ['read', 'write'] } });
    await api.call('setSlotSettings', [s.card, 'Content', { minChildren: 2, allowPreferredValuesOnly: true }]);
    const slots = (await api.call('getSlots', [s.instance])) as { settings: unknown; limitViolations: string[] }[];
    expect(slots[0]).toMatchObject({ settings: { minChildren: 2, maxChildren: null, allowPreferredValuesOnly: true }, limitViolations: ['BELOW_MIN', 'HAS_NON_PREFERRED'] });
    await expect(api.call('setSlotSettings', [s.card, 'Nope', {}])).rejects.toThrow('No slot property');
  });
});

describe('Wrap in new slot', () => {
  it('wraps layers of a main component in a new slot in their place', () => {
    const s = setup();
    let a = '';
    let b = '';
    act(s.store, (doc) => {
      const one = addLayer(doc, 'TEXT', s.card, { x: 10, y: 0, width: 40, height: 16, characters: 'Hi', name: 'Title' });
      const two = addLayer(one.doc, 'RECTANGLE', s.card, { x: 60, y: 0, width: 20, height: 16, name: 'Badge' });
      a = one.id;
      b = two.id;
      return two.doc;
    });
    expect(canWrapInSlot(now(s.store), [a, b])).toBe(true);
    // Not the component itself, not in an instance, not outside a component, not layers of two parents.
    expect(canWrapInSlot(now(s.store), [s.card])).toBe(false);
    expect(canWrapInSlot(now(s.store), [mirrorId(s.instance, s.def)])).toBe(false);
    expect(canWrapInSlot(now(s.store), [s.star])).toBe(false);
    expect(canWrapInSlot(now(s.store), [a, s.def])).toBe(false);
    expect(canWrapInSlot(now(s.store), [s.def])).toBe(false); // already in a slot

    s.store.getState().setSelection([a, b]);
    expect(getCommand('object.wrapInSlot')?.enabled?.(s.store.getState())).toBe(true);
    runCommand(getCommand('object.wrapInSlot')!, { store: s.store, app: {} as never });
    const frameId = s.store.getState().selection[0] as NodeId;
    const frame = now(s.store).nodes[frameId] as FrameNode;
    expect(isSlotFrame(frame)).toBe(true);
    expect(frame).toMatchObject({ name: 'Slot', parentId: s.card, layoutMode: 'HORIZONTAL', x: 10, y: 0 });
    expect(getChildIds(now(s.store), frameId)).toEqual([a, b]);
    expect(slotPropsOf(now(s.store), s.card).map((p) => p.name)).toEqual(['Content', 'Slot']);
    // The instance has the new slot, with the wrapped layers as its default.
    const slots = listSlots(now(s.store), s.instance);
    expect(slots.map((slot) => [slot.prop.name, slot.childIds])).toEqual([
      ['Content', [mirrorId(s.instance, s.def)]],
      ['Slot', [mirrorId(s.instance, a), mirrorId(s.instance, b)]],
    ]);
    s.store.getState().undo();
    expect(now(s.store).nodes[frameId]).toBeUndefined();
    expect(slotPropsOf(now(s.store), s.card).map((p) => p.name)).toEqual(['Content']);
  });

  it('is offered in the panel for a layer of a component, and in the plugin API', async () => {
    const s = setup();
    let text = '';
    act(s.store, (doc) => {
      const one = addLayer(doc, 'TEXT', s.card, { x: 10, y: 0, width: 40, height: 16, characters: 'Hi', name: 'Title' });
      text = one.id;
      return one.doc;
    });
    s.store.getState().setSelection([text]);
    render(
      <EditorContext.Provider value={editor(s.store)}>
        <ComponentSection layers={[now(s.store).nodes[text] as never]} />
      </EditorContext.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Wrap in new slot/ }));
    expect(isSlotFrame(now(s.store).nodes[now(s.store).nodes[text]!.parentId as NodeId] as FrameNode)).toBe(true);

    const api = new PluginApi({ store: s.store, manifest: { id: 'com.example.slots', name: 'Slots', permissions: ['read', 'write'] } });
    let rect = '';
    act(s.store, (doc) => {
      const one = addLayer(doc, 'RECTANGLE', s.card, { x: 10, y: 100, width: 40, height: 16, name: 'Box' });
      rect = one.id;
      return one.doc;
    });
    const made = (await api.call('wrapInNewSlot', [[rect], { name: 'Footer' }])) as { slotId: string; propertyId: string };
    expect(now(s.store).nodes[rect]?.parentId).toBe(made.slotId);
    expect(slotPropsOf(now(s.store), s.card).find((p) => p.id === made.propertyId)?.name).toBe('Footer');
    await expect(api.call('wrapInNewSlot', [[s.star]])).rejects.toThrow('main component');
  });
});

describe('nested instances’ slots in the panel', () => {
  it('an instance of an outer component offers the slot of the instance inside it', () => {
    const s = setup();
    let panel = '';
    let inner = '';
    act(s.store, (doc) => {
      const frame = addLayer(doc, 'FRAME', s.pageId, { x: 0, y: 600, width: 300, height: 300, name: 'Panel' });
      panel = frame.id;
      const out = createInstance(frame.doc, s.card, { parentId: frame.id, at: { x: 0, y: 600 } }) as { doc: Document; id: NodeId };
      inner = out.id;
      return (createComponent(out.doc, [frame.id]) as { doc: Document }).doc;
    });
    let outer = '';
    act(s.store, (doc) => {
      const out = createInstance(doc, panel, { parentId: s.pageId, at: { x: 600, y: 600 } }) as { doc: Document; id: NodeId };
      outer = out.id;
      return out.doc;
    });
    s.store.getState().setSelection([outer]);
    render(
      <EditorContext.Provider value={editor(s.store)}>
        <ComponentSection layers={[now(s.store).nodes[outer] as never]} />
      </EditorContext.Provider>,
    );
    expect(screen.getByRole('group', { name: 'Slot Content' }).textContent).toContain('1 layer');
    fireEvent.change(screen.getByRole('combobox', { name: 'Card: add to slot Content' }), { target: { value: s.star } });
    const nested = mirrorId(outer, inner);
    expect(getChildIds(now(s.store), mirrorId(nested, s.content))).toHaveLength(2);
    expect(listSlots(now(s.store), nested)[0]?.modified).toBe(true);
  });
});
