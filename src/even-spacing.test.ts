import { describe, expect, it } from 'vitest';
import { addLayer, createDocument, evenSpacing, getPages, getWorldBounds, setEvenGap, swapEvenly, tidyUp, type Document, type LayerPatch, type LayerType, type NodeId } from './core';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { createEditorStore } from './state/editorStore';

type Box = [number, number, number, number];

function layers(boxes: readonly Box[]): { doc: Document; ids: NodeId[] } {
  let doc = createDocument('Even');
  const pageId = getPages(doc)[0]?.id as NodeId;
  const add = (type: LayerType, props: LayerPatch): NodeId => {
    const out = addLayer(doc, type, pageId, props);
    doc = out.doc;
    return out.id;
  };
  const ids = boxes.map(([x, y, width, height]) => add('RECTANGLE', { x, y, width, height }));
  return { doc, ids };
}

const boxes = (doc: Document, ids: readonly NodeId[]): [number, number][] => ids.map((id) => [getWorldBounds(doc, id).x, getWorldBounds(doc, id).y]);

describe('evenSpacing', () => {
  it('finds rows, columns and grids, and nothing in what is uneven', () => {
    const row = layers([[0, 0, 50, 50], [70, 5, 30, 40], [120, 0, 50, 50]]);
    expect(evenSpacing(row.doc, row.ids)).toMatchObject({ gapX: 20, gapY: null });
    const column = layers([[0, 0, 50, 50], [5, 60, 30, 40], [0, 110, 50, 50]]);
    expect(evenSpacing(column.doc, column.ids)).toMatchObject({ gapX: null, gapY: 10 });
    const grid = layers([[0, 0, 50, 50], [60, 0, 50, 50], [0, 80, 50, 50], [60, 80, 50, 50], [0, 160, 50, 50]]);
    expect(evenSpacing(grid.doc, grid.ids)).toMatchObject({ gapX: 10, gapY: 30 });
    for (const uneven of [
      layers([[0, 0, 50, 50], [70, 0, 30, 40], [130, 0, 50, 50]]),
      layers([[0, 0, 50, 50], [100, 100, 50, 50], [200, 200, 50, 50]]),
      layers([[0, 0, 50, 50], [70, 0, 50, 50]]),
    ]) expect(evenSpacing(uneven.doc, uneven.ids)).toBeNull();
  });

  it('holds after Tidy up', () => {
    const { doc, ids } = layers([[0, 0, 50, 50], [66, 3, 50, 50], [150, 1, 50, 50], [2, 70, 50, 50], [71, 66, 50, 50], [140, 71, 50, 50]]);
    expect(evenSpacing(doc, ids)).toBeNull();
    const tidy = tidyUp(doc, ids);
    const found = evenSpacing(tidy, ids);
    expect(found?.rows.map((row) => row.length)).toEqual([3, 3]);
  });

  it('sets the gap for all, and swaps layers of other sizes keeping it', () => {
    const { doc, ids } = layers([[0, 0, 50, 50], [70, 5, 30, 40], [120, 0, 50, 50]]);
    expect(boxes(setEvenGap(doc, ids, 'x', 5), ids)).toEqual([[0, 0], [55, 5], [90, 0]]);
    expect(boxes(setEvenGap(doc, ids, 'x', -5), ids)).toEqual([[0, 0], [50, 5], [80, 0]]);
    expect(boxes(swapEvenly(doc, ids, ids[0] as NodeId, ids[1] as NodeId), ids)).toEqual([[50, 0], [0, 5], [120, 0]]);
    const grid = layers([[0, 0, 50, 50], [60, 0, 50, 50], [0, 80, 50, 50], [60, 80, 50, 50]]);
    expect(boxes(setEvenGap(grid.doc, grid.ids, 'y', 0), grid.ids)).toEqual([[0, 0], [60, 0], [0, 50], [60, 50]]);
    expect(boxes(swapEvenly(grid.doc, grid.ids, grid.ids[0] as NodeId, grid.ids[3] as NodeId), grid.ids)).toEqual([[60, 80], [60, 0], [0, 80], [0, 0]]);
  });
});

describe('the handles', () => {
  const at = (x: number, y: number): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1 });
  const start = () => {
    const { doc, ids } = layers([[100, 100, 100, 100], [220, 100, 100, 100], [340, 100, 100, 100]]);
    const store = createEditorStore(doc);
    store.getState().setCanvasSize({ width: 1000, height: 800 });
    store.getState().setSelection(ids);
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    return { store, controller, ids, now: () => boxes(store.getState().doc, ids) };
  };

  it('drag the second gap: it stays under the pointer and both change, in one undo step', () => {
    const { store, controller, now } = start();
    controller.pointerMove(at(330, 150));
    expect(controller.even?.hot).toMatchObject({ kind: 'gap', axis: 'x', index: 1 });
    controller.pointerDown(at(330, 150));
    controller.pointerMove(at(345, 150));
    controller.pointerMove(at(360, 150));
    controller.pointerUp(at(360, 150));
    expect(now()).toEqual([[100, 100], [240, 100], [380, 100]]);
    store.getState().undo();
    expect(now()).toEqual([[100, 100], [220, 100], [340, 100]]);
  });

  it('drag a dot onto another layer to swap them; let go near its own place nothing changes', () => {
    const { store, controller, now, ids } = start();
    controller.pointerDown(at(150, 150));
    controller.pointerMove(at(300, 160));
    controller.pointerMove(at(380, 170));
    expect(now()[0]).toEqual([330, 120]);
    controller.pointerUp(at(380, 170));
    expect(now()).toEqual([[340, 100], [220, 100], [100, 100]]);
    expect(store.getState().selection).toEqual(ids);
    const steps = store.getState().undoStack.length;
    controller.pointerDown(at(270, 150));
    controller.pointerMove(at(290, 150));
    controller.pointerUp(at(290, 150));
    expect(now()[1]).toEqual([220, 100]);
    expect(store.getState().undoStack).toHaveLength(steps);
    controller.pointerDown(at(270, 150));
    controller.pointerUp(at(270, 150));
    expect(store.getState().selection).toEqual([ids[1]]);
  });
});
