import { describe, expect, it } from 'vitest';
import { addLayer, createComponentSet, createDocument, getPages, getWorldBounds, quickAdd, quickAddSides, type Document, type FrameNode, type LayerPatch, type LayerType, type NodeId } from './core';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { quickAddButtons } from './engine/input/quickAddButtons';
import { createEditorStore } from './state/editorStore';

function build() {
  let doc: Document = createDocument('Quick add');
  const pageId = getPages(doc)[0]?.id as NodeId;
  const add = (type: LayerType, parentId: NodeId, props: LayerPatch): NodeId => {
    const out = addLayer(doc, type, parentId, props);
    doc = out.doc;
    return out.id;
  };
  return { pageId, add, doc: () => doc };
}

const box = (doc: Document, id: NodeId) => {
  const { x, y, width, height } = getWorldBounds(doc, id);
  return [x, y, width, height];
};

describe('quickAdd', () => {
  it('puts a copy at the gap its neighbours have, past what is in the way', () => {
    const { pageId, add, doc } = build();
    const a = add('FRAME', pageId, { x: 0, y: 0, width: 100, height: 200 });
    add('RECTANGLE', a, { x: 10, y: 10, width: 10, height: 10 });
    const right = quickAdd(doc(), a, 'right');
    expect(box(right!.doc, right!.id)).toEqual([200, 0, 100, 200]);
    expect(Object.values(right!.doc.nodes).filter((node) => node.type === 'RECTANGLE')).toHaveLength(2);
    add('FRAME', pageId, { x: 140, y: 0, width: 100, height: 200 });
    add('FRAME', pageId, { x: 270, y: 50, width: 100, height: 100 });
    const past = quickAdd(doc(), a, 'right');
    expect(box(past!.doc, past!.id)).toEqual([410, 0, 100, 200]);
    const left = quickAdd(doc(), a, 'left');
    expect(box(left!.doc, left!.id)).toEqual([-140, 0, 100, 200]);
    const below = quickAdd(doc(), a, 'bottom');
    expect(box(below!.doc, below!.id)).toEqual([0, 300, 100, 200]);
  });

  it('makes the section round it large enough, moving nothing on the page', () => {
    const { pageId, add, doc } = build();
    const section = add('FRAME', pageId, { kind: 'SECTION', x: 100, y: 100, width: 200, height: 200, clipsContent: false });
    const a = add('FRAME', section, { x: 20, y: 20, width: 100, height: 100 });
    const out = quickAdd(doc(), a, 'left')!;
    expect(box(out.doc, out.id)).toEqual([-80, 120, 100, 100]);
    expect(box(out.doc, a)).toEqual([120, 120, 100, 100]);
    expect(box(out.doc, section)).toEqual([-120, 100, 420, 200]);
  });

  it('adds a variant for a component set and for one of its variants', () => {
    const { pageId, add, doc } = build();
    const a = add('FRAME', pageId, { kind: 'COMPONENT', name: 'A', x: 100, y: 100, width: 50, height: 50 });
    const b = add('FRAME', pageId, { kind: 'COMPONENT', name: 'B', x: 170, y: 100, width: 50, height: 50 });
    const set = createComponentSet(doc(), [a, b])!;
    expect(quickAddSides(set.doc, [set.id])).toEqual(['right', 'bottom']);
    const right = quickAdd(set.doc, set.id, 'right')!;
    expect(box(right.doc, right.id)).toEqual([240, 100, 50, 50]);
    expect(box(right.doc, set.id)).toEqual([80, 80, 230, 90]);
    expect((right.doc.nodes[right.id] as FrameNode).variantProps).toEqual({ 'Property 1': 'Variant 3' });
    const under = quickAdd(set.doc, a, 'bottom')!;
    expect(box(under.doc, under.id)).toEqual([100, 170, 50, 50]);
    expect(box(under.doc, set.id)).toEqual([80, 80, 160, 160]);
    expect((under.doc.nodes[under.id] as FrameNode).kind).toBe('COMPONENT');
  });

  it('is not for sections, turned or locked layers, shapes, or what a layout places', () => {
    const { pageId, add, doc } = build();
    const cases = [
      add('FRAME', pageId, { kind: 'SECTION' }),
      add('FRAME', pageId, { rotation: 20 }),
      add('FRAME', pageId, { locked: true }),
      add('RECTANGLE', pageId, {}),
      add('FRAME', add('FRAME', pageId, {}), {}),
    ];
    for (const id of cases) expect(quickAddSides(doc(), [id])).toEqual([]);
  });
});

describe('the "+" buttons', () => {
  const at = (x: number, y: number): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1 });

  it('show near a selected frame, and a click adds a copy as one undo step', () => {
    const { pageId, add, doc } = build();
    const a = add('FRAME', pageId, { x: 300, y: 300, width: 100, height: 100 });
    const store = createEditorStore(doc());
    store.getState().setCanvasSize({ width: 1000, height: 800 });
    store.getState().setSelection([a]);
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    controller.pointerMove(at(100, 100));
    expect(controller.quickAdd).toBeNull();
    controller.pointerMove(at(350, 350));
    expect(controller.quickAdd).toEqual({ id: a, hot: null });
    controller.pointerMove(at(424, 350));
    expect(controller.quickAdd?.hot).toBe('right');
    controller.pointerDown(at(424, 350));
    controller.pointerUp(at(424, 350));
    const [copy] = store.getState().selection as [NodeId];
    expect(copy).not.toBe(a);
    expect(box(store.getState().doc, copy)).toEqual([500, 300, 100, 100]);
    store.getState().undo();
    expect(store.getState().doc.nodes[copy]).toBeUndefined();
  });

  it('are not shown on a small layer, nor over another one', () => {
    const { pageId, add, doc } = build();
    const a = add('FRAME', pageId, { x: 300, y: 300, width: 100, height: 100 });
    add('FRAME', pageId, { x: 410, y: 300, width: 100, height: 100 });
    expect(quickAddButtons(doc(), [a], { x: 0, y: 0, zoom: 1 }).map((button) => button.side)).toEqual(['top', 'bottom', 'left']);
    expect(quickAddButtons(doc(), [a], { x: 0, y: 0, zoom: 0.5 })).toEqual([]);
  });
});
