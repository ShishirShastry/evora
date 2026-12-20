// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { addLayer, createComponent, createDocument, createInstance, getChildIds, getPages, listSlots, mirrorId, patchNodes, type Document, type FrameNode, type NodeId } from './core';
import { PluginApi } from './plugins/api';
import { API_METHODS } from './plugins/runtime';
import { createEditorStore, type EditorStore } from './state/editorStore';
import { MakeSlotButton, SlotControl, SlotLayerSection } from './ui/panels/SlotControls';

afterEach(cleanup);

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);

/** A card component with a frame "Content" holding "Default", an icon component, and an instance of the card. */
function setup() {
  const store = createEditorStore(createDocument('Slots UI'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids = { card: '', content: '', def: '', icon: '', instance: '' };
  act(store, (doc) => {
    const frame = addLayer(doc, 'FRAME', pageId, { x: 0, y: 0, width: 200, height: 200, name: 'Card' });
    const content = addLayer(frame.doc, 'FRAME', frame.id, { x: 0, y: 40, width: 200, height: 150, name: 'Content' });
    const def = addLayer(content.doc, 'RECTANGLE', content.id, { x: 0, y: 0, width: 50, height: 30, name: 'Default' });
    let next = (createComponent(def.doc, [frame.id]) as { doc: Document }).doc;
    const icon = addLayer(next, 'FRAME', pageId, { x: 0, y: 400, width: 24, height: 24, name: 'Star' });
    next = (createComponent(icon.doc, [icon.id]) as { doc: Document }).doc;
    Object.assign(ids, { card: frame.id, content: content.id, def: def.id, icon: icon.id });
    return next;
  });
  return { store, pageId, ...ids };
}

describe('slots in the Properties panel', () => {
  it('converts a frame of a main component to a slot, and back', () => {
    const s = setup();
    const view = render(<MakeSlotButton store={s.store} doc={now(s.store)} frameId={s.content} />);
    fireEvent.click(screen.getByRole('button', { name: 'Convert to slot' }));
    expect(listSlots(now(s.store), s.card).map((slot) => slot.prop.name)).toEqual(['Content']);
    view.rerender(<MakeSlotButton store={s.store} doc={now(s.store)} frameId={s.content} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remove slot' }));
    expect(listSlots(now(s.store), s.card)).toEqual([]);
  });

  it('shows an instance’s slot: adds a preferred instance, marks it modified, resets and empties it', () => {
    const s = setup();
    let instance = '';
    act(s.store, (doc) => {
      const frame = doc.nodes[s.content] as FrameNode;
      const owner = doc.nodes[s.card] as FrameNode;
      const next = patchNodes(doc, {
        [s.card]: { componentProps: [...owner.componentProps, { id: 'slot1', name: 'Content', type: 'SLOT', preferred: [s.icon] }] },
        [s.content]: { propRefs: { ...frame.propRefs, slot: 'slot1' } },
      });
      const out = createInstance(next, s.card, { parentId: s.pageId, at: { x: 300, y: 0 } }) as { doc: Document; id: NodeId };
      instance = out.id;
      return out.doc;
    });
    const draw = () => {
      const doc = now(s.store);
      const inst = doc.nodes[instance] as FrameNode;
      const prop = listSlots(doc, instance)[0]!.prop;
      return <SlotControl store={s.store} doc={doc} instance={inst} prop={prop} label="Card" />;
    };
    const view = render(draw());
    expect(screen.getByRole('group', { name: 'Slot Content' }).textContent).toContain('1 layer');
    fireEvent.change(screen.getByRole('combobox', { name: 'Card: add to slot Content' }), { target: { value: s.icon } });
    const slot = mirrorId(instance, s.content);
    expect(getChildIds(now(s.store), slot).length).toBe(2);
    view.rerender(draw());
    expect(screen.getByRole('group', { name: 'Slot Content' }).textContent).toContain('Modified');
    fireEvent.click(screen.getByRole('button', { name: 'Reset slot Content' }));
    expect(getChildIds(now(s.store), slot)).toEqual([mirrorId(instance, s.def)]);
    view.rerender(draw());
    fireEvent.click(screen.getByRole('button', { name: 'Delete contents of slot Content' }));
    expect(getChildIds(now(s.store), slot)).toEqual([]);
    cleanup();
    render(<SlotLayerSection store={s.store} doc={now(s.store)} layerId={slot} />);
    expect(screen.getByRole('note', { name: 'In a slot' }).textContent).toContain('belong to this instance');
  });
});

describe('slots in the plugin API', () => {
  it('makes, lists, resets and clears slots', async () => {
    const s = setup();
    for (const method of ['getSlots', 'createSlot', 'resetSlot', 'clearSlot']) expect(API_METHODS).toContain(method);
    const api = new PluginApi({ store: s.store, manifest: { id: 'x.y', name: 'Slots', permissions: ['read', 'write'] } });
    const propId = (await api.call('createSlot', [s.content, { name: 'Body', description: 'Anything', preferred: ['Star'] }])) as string;
    await expect(api.call('createSlot', [s.card, {}])).rejects.toThrow('can be made a slot');
    const instance = (await api.call('createInstance', [s.card, { x: 300, y: 0 }])) as { id: NodeId };
    const slots = (await api.call('getSlots', [instance.id])) as { propertyId: string; name: string; modified: boolean; slotId: NodeId; children: NodeId[] }[];
    expect(slots).toEqual([{ propertyId: propId, name: 'Body', description: 'Anything', preferred: ['Star'], slotId: mirrorId(instance.id, s.content), modified: false, children: [mirrorId(instance.id, s.def)], settings: { minChildren: null, maxChildren: null, allowPreferredValuesOnly: false }, limitViolations: [] }]);
    await api.call('createRectangle', [{ parentId: slots[0]!.slotId, name: 'Mine' }]);
    expect(((await api.call('getSlots', [instance.id])) as { modified: boolean }[])[0]?.modified).toBe(true);
    await api.call('resetSlot', [instance.id, 'Body']);
    expect(((await api.call('getSlots', [instance.id])) as { modified: boolean; children: NodeId[] }[])[0]).toMatchObject({ modified: false, children: [mirrorId(instance.id, s.def)] });
    await api.call('clearSlot', [instance.id, propId]);
    expect(((await api.call('getSlots', [instance.id])) as { children: NodeId[] }[])[0]?.children).toEqual([]);
    await expect(api.call('resetSlot', [instance.id, 'Nope'])).rejects.toThrow('No slot');
  });
});
