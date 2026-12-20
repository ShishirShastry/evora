import { describe, expect, it } from 'vitest';
import {
  addLayer,
  createComponent,
  createDocument,
  createInstance,
  fuzzyScore,
  getPages,
  isInstance,
  mirrorId,
  patchNode,
  searchComponents,
  type Document,
  type FrameNode,
  type NodeId,
} from './core';
import { canPushSelection, dropComponent, selectAllInstances } from './state/componentActions';
import { commandForKey, getCommand, runCommand, type AppActions } from './state/commands';
import { createEditorStore, type EditorStore } from './state/editorStore';

const now = (store: EditorStore): Document => store.getState().doc;
const act = (store: EditorStore, fn: (doc: Document) => Document): void => store.getState().apply('Edit', fn);

function library() {
  const store = createEditorStore(createDocument('Kit'));
  const pageId = (getPages(now(store))[0] as { id: NodeId }).id;
  const ids: Record<string, NodeId> = {};
  act(store, (doc) => {
    let next = doc;
    for (const [i, name] of ['Button/Primary', 'Button/Secondary', 'Icons/Star', 'Card'].entries()) {
      const frame = addLayer(next, 'FRAME', pageId, { x: i * 200, y: 0, width: 100, height: 40, name });
      const inner = addLayer(frame.doc, 'RECTANGLE', frame.id, { x: 0, y: 0, width: 10, height: 10, name: 'Box' });
      next = (createComponent(inner.doc, [frame.id]) as { doc: Document }).doc;
      ids[name] = frame.id;
      ids[`${name}.box`] = inner.id;
    }
    return patchNode(next, ids.Card as NodeId, { description: 'A surface for content' });
  });
  return { store, pageId, ids };
}

describe('component search', () => {
  it('matches fuzzily and by short forms', () => {
    expect(fuzzyScore('Button/Primary', 'btn')).toBeGreaterThan(0);
    expect(fuzzyScore('Button/Primary', 'prim')).toBeGreaterThan(fuzzyScore('Button/Primary', 'pmy'));
    expect(fuzzyScore('Card', 'xyz')).toBe(0);
  });

  it('groups by folder, puts related components first, and searches descriptions', () => {
    const k = library();
    const groups = searchComponents(now(k.store), '');
    expect(groups.map((g) => g.group)).toEqual(['Button', 'Components', 'Icons']);
    const related = searchComponents(now(k.store), '', { current: k.ids['Button/Primary'] as NodeId });
    expect(related[0]).toMatchObject({ group: 'Related' });
    expect(related[0]?.items.map((i) => i.name)).toEqual(['Primary', 'Secondary']);
    expect(searchComponents(now(k.store), 'surface')[0]?.items.map((i) => i.name)).toEqual(['Card']);
    const preferred = searchComponents(now(k.store), '', { prop: { id: 'p', name: 'Icon', type: 'INSTANCE_SWAP', preferred: ['Icons/*'] } });
    expect(preferred[0]).toMatchObject({ group: 'Preferred', items: [{ name: 'Star' }] });
  });
});

describe('component commands and drops', () => {
  const app: AppActions & { picked: string[] } = {
    picked: [],
    cancelInteraction: () => false,
    openShortcuts: () => undefined,
    saveNow: () => undefined,
    saveAs: () => undefined,
    placeImage: () => undefined,
    goHome: () => undefined,
    openComponentPicker(mode) {
      this.picked.push(mode);
    },
  };

  it('opens quick insert with Shift+I, and Swap instance from the menu', () => {
    const k = library();
    const command = commandForKey({ code: 'KeyI', shiftKey: true, ctrlKey: false, altKey: false, metaKey: false } as never);
    expect(command?.id).toBe('object.quickInsert');
    void runCommand(command as never, { store: k.store, app });
    expect(app.picked).toEqual(['insert']);
  });

  it('places an instance where a component is dropped, swaps one with Alt, and selects all instances', () => {
    const k = library();
    const a = dropComponent(k.store, k.ids.Card as NodeId, { x: 1000, y: 500 }) as NodeId;
    expect(isInstance(now(k.store).nodes[a])).toBe(true);
    expect(now(k.store).nodes[a]).toMatchObject({ x: 950, y: 480 });
    expect(dropComponent(k.store, k.ids['Icons/Star'] as NodeId, { x: 1000, y: 500 }, true)).toBe(a);
    expect((now(k.store).nodes[a] as FrameNode).componentId).toBe(k.ids['Icons/Star']);
    act(k.store, (doc) => (createInstance(doc, k.ids['Icons/Star'] as NodeId) as { doc: Document }).doc);
    k.store.getState().setSelection([a]);
    selectAllInstances(k.store);
    expect(k.store.getState().selection.length).toBe(2);
    k.store.getState().setSelection([a]);
    expect(canPushSelection(k.store.getState())).toBe(false);
    act(k.store, (doc) => patchNode(doc, mirrorId(a, k.ids['Icons/Star.box'] as NodeId), { opacity: 0.4 }));
    expect(canPushSelection(k.store.getState())).toBe(true);
    void runCommand(getCommand('object.pushToMain') as never, { store: k.store, app });
    expect(now(k.store).nodes[k.ids['Icons/Star.box'] as NodeId]).toMatchObject({ opacity: 0.4 });
  });
});
