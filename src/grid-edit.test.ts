import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createDocument,
  cssFor,
  dragGridSpan,
  dragGridTrack,
  getLayer,
  getPages,
  gridCellAt,
  gridCellOf,
  gridCellRect,
  gridColumns,
  gridTrackCss,
  gridTrackLines,
  parseGridTrack,
  placeInFlow,
  placeInGrid,
  repairDocument,
  resolveTracks,
  restoreLayout,
  setGridTrackLimits,
  trackIndexAt,
  type Document,
  type FrameNode,
  type GridTrackSize,
  type LayerNode,
  type LayerPatch,
  type NodeId,
} from './core';
import { gridFrameCss } from './core/dev/gridCode';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { gridHandleAt, gridHandleLayout } from './engine/input/gridHandles';
import { drawGridTracks } from './engine/render/gridOverlay';
import { createEditorStore } from './state/editorStore';

/** Editing grid Auto Layout: track limits, dragging tracks and children on the canvas, and the "+" and "×" buttons. */

const EMPTY = createDocument('Empty');
const lay = (doc: Document): Document => restoreLayout(EMPTY, doc, approximateMeasurer);
const VIEW = { x: 0, y: 0, zoom: 1 };
const flex = (value = 1, extra: Partial<GridTrackSize> = {}): GridTrackSize => ({ type: 'FLEX', value, ...extra });
const fixed = (value: number, extra: Partial<GridTrackSize> = {}): GridTrackSize => ({ type: 'FIXED', value, ...extra });
const hug = (extra: Partial<GridTrackSize> = {}): GridTrackSize => ({ type: 'HUG', value: 0, ...extra });

/** A 300 × 200 grid at (100, 100): three 1fr columns, two 100 px rows, no padding or gaps, and four 20 × 20 boxes. */
function grid(props: LayerPatch = {}, count = 4): { doc: Document; frameId: NodeId; ids: NodeId[] } {
  const doc = createDocument('Grid');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const made = addLayer(doc, 'FRAME', pageId, {
    x: 100,
    y: 100,
    width: 300,
    height: 200,
    layoutMode: 'GRID',
    gridColumnSizes: [flex(), flex(), flex()],
    gridRowSizes: [fixed(100), fixed(100)],
    itemSpacing: 0,
    counterAxisSpacing: 0,
    ...props,
  });
  let next = made.doc;
  const ids: NodeId[] = [];
  for (let i = 0; i < count; i++) {
    const c = addLayer(next, 'RECTANGLE', made.id, { width: 20, height: 20 });
    next = c.doc;
    ids.push(c.id);
  }
  return { doc: lay(next), frameId: made.id, ids };
}

const frameOf = (doc: Document, id: NodeId): FrameNode => getLayer(doc, id) as FrameNode;
const layerOf = (doc: Document, id: NodeId): LayerNode => getLayer(doc, id) as LayerNode;

describe('track limits', () => {
  it('holds hugging tracks between their minimum and maximum', () => {
    expect(resolveTracks([hug({ min: 50 })], 100, 0, [])).toEqual([50]);
    expect(resolveTracks([hug({ max: 30 })], 100, 0, [{ start: 0, span: 1, size: 80 }])).toEqual([30]);
    // A spanning child: the first track stops at its maximum and the second takes the rest.
    expect(resolveTracks([hug({ max: 30 }), hug()], 300, 0, [{ start: 0, span: 2, size: 100 }])).toEqual([30, 70]);
  });

  it('gives what a limit holds back to the other flexible tracks', () => {
    expect(resolveTracks([flex(1, { max: 50 }), flex()], 300, 0, [])).toEqual([50, 250]);
    expect(resolveTracks([flex(1, { min: 200 }), flex(), flex()], 300, 0, [])).toEqual([200, 50, 50]);
    // A fixed track is kept within its limits too; a hugging frame's flexible tracks hug within them.
    expect(resolveTracks([fixed(10, { min: 40 })], 300, 0, [])).toEqual([40]);
    expect(resolveTracks([flex(1, { min: 60 })], null, 0, [{ start: 0, span: 1, size: 20 }])).toEqual([60]);
  });

  it('lays a grid out with them', () => {
    const { doc, frameId, ids } = grid({ gridColumnSizes: [flex(1, { max: 60 }), flex(), flex()] });
    expect(gridTrackLines(doc, frameOf(doc, frameId)).columns).toEqual([
      [0, 60],
      [60, 180],
      [180, 300],
    ]);
    expect(layerOf(doc, ids[1] as NodeId).x).toBe(60);
  });

  it('sets and clears them, a maximum never below the minimum', () => {
    const { doc, frameId } = grid();
    let next = setGridTrackLimits(doc, [frameId], 'columns', 1, { min: 80, max: 40 });
    expect(gridColumns(frameOf(next, frameId))[1]).toEqual(flex(1, { min: 80, max: 80 }));
    next = setGridTrackLimits(next, [frameId], 'columns', 1, { min: null });
    expect(gridColumns(frameOf(next, frameId))[1]).toEqual(flex(1, { max: 80 }));
    next = setGridTrackLimits(next, [frameId], 'columns', 1, { max: null });
    expect(gridColumns(frameOf(next, frameId))[1]).toEqual(flex());
  });

  it('reads and writes them as CSS minmax()', () => {
    expect(parseGridTrack('minmax(80px, 1fr)')).toEqual(flex(1, { min: 80 }));
    expect(parseGridTrack('minmax(auto, 240px)')).toEqual(flex(1, { max: 240 }));
    expect(parseGridTrack('minmax(40px, auto)')).toEqual(hug({ min: 40 }));
    expect(parseGridTrack('fit-content(200px)')).toEqual(hug({ max: 200 }));
    expect(parseGridTrack('minmax(1fr, 2fr)')).toBeNull();
    expect(gridTrackCss(flex(1, { min: 80 }))).toBe('minmax(80px, 1fr)');
    expect(gridTrackCss(hug({ max: 200 }))).toBe('fit-content(200px)');
    expect(gridTrackCss(hug({ min: 40 }))).toBe('minmax(40px, auto)');
    expect(gridTrackCss(flex(2, { max: 300 }))).toBe('minmax(0, 300px)');
    expect(gridTrackCss(fixed(10, { min: 40 }))).toBe('40px');
    expect(gridTrackCss(flex(2))).toBe('2fr');
    const { doc, frameId } = grid({ gridColumnSizes: [flex(1, { min: 80 }), hug({ max: 200 }), fixed(50)] });
    expect(gridFrameCss(frameOf(doc, frameId))).toContainEqual(['grid-template-columns', 'minmax(80px, 1fr) fit-content(200px) 50px']);
    expect(cssFor(doc, frameId)).toContain('grid-template-columns: minmax(80px, 1fr) fit-content(200px) 50px;');
  });

  it('keeps sound limits in a saved file and drops damaged ones (no schema change)', () => {
    const { doc, frameId } = grid({ gridColumnSizes: [flex(1, { min: 80, max: 200 }), hug({ max: 30 })] });
    const back = repairDocument(JSON.parse(JSON.stringify(doc))).doc;
    expect(frameOf(back, frameId).gridColumnSizes).toEqual([flex(1, { min: 80, max: 200 }), hug({ max: 30 })]);
    const raw = JSON.parse(JSON.stringify(doc));
    raw.nodes[frameId].gridColumnSizes = [
      { type: 'FLEX', value: 1, min: -5, max: 'x' },
      { type: 'HUG', value: 0, min: 50, max: 20 },
    ];
    expect(frameOf(repairDocument(raw).doc, frameId).gridColumnSizes).toEqual([flex(), hug({ min: 50, max: 50 })]);
    // A track without limits is written without them.
    const plain = grid();
    expect(JSON.stringify(plain.doc.nodes[plain.frameId])).not.toContain('"min"');
  });
});

describe('dragging track edges', () => {
  const drag = (doc: Document, frameId: NodeId, index: number, delta: number, step = 1, axis: 'columns' | 'rows' = 'columns'): Document => {
    const lines = gridTrackLines(doc, frameOf(doc, frameId));
    const sizes = (axis === 'columns' ? lines.columns : lines.rows).map(([a, b]) => b - a);
    return lay(dragGridTrack(doc, { frameId, axis, index, sizes }, delta, step));
  };

  it('moves the share between two flexible tracks, keeping their total', () => {
    const { doc, frameId } = grid();
    const next = drag(doc, frameId, 0, 30);
    expect(gridColumns(frameOf(next, frameId))).toEqual([flex(1.3), flex(0.7), flex()]);
    expect(gridTrackLines(next, frameOf(next, frameId)).columns[0]).toEqual([0, 130]);
  });

  it('snaps to steps of 10 with Shift', () => {
    const { doc, frameId } = grid();
    expect(gridColumns(frameOf(drag(doc, frameId, 0, 34, 10), frameId))[0]).toEqual(flex(1.3));
    const fixedGrid = grid({ gridColumnSizes: [fixed(100), flex(), flex()] });
    expect(gridColumns(frameOf(drag(fixedGrid.doc, fixedGrid.frameId, 0, 17, 10), fixedGrid.frameId))[0]).toEqual(fixed(120));
    expect(gridColumns(frameOf(drag(fixedGrid.doc, fixedGrid.frameId, 0, 17.4), fixedGrid.frameId))[0]).toEqual(fixed(117));
  });

  it('makes a fixed or hugging track fixed at its new size', () => {
    const { doc, frameId } = grid({ gridColumnSizes: [hug(), flex()] });
    expect(gridColumns(frameOf(drag(doc, frameId, 0, 50), frameId))[0]).toEqual(fixed(70));
    const rows = drag(doc, frameId, 1, -30, 1, 'rows');
    expect(frameOf(rows, frameId).gridRowSizes?.[1]).toEqual(fixed(70));
  });

  it('after a flexible track and before a fixed one, fixes the next at what is left of it', () => {
    const { doc, frameId } = grid({ gridColumnSizes: [flex(), fixed(80)] });
    const next = drag(doc, frameId, 0, 20);
    expect(gridColumns(frameOf(next, frameId))).toEqual([flex(), fixed(60)]);
    expect(gridTrackLines(next, frameOf(next, frameId)).columns[0]).toEqual([0, 240]);
  });

  it('in a grid that hugs, makes a flexible track fixed and the grid grows', () => {
    const { doc, frameId } = grid({ layoutSizingHorizontal: 'HUG', gridColumnSizes: [flex(), flex()] });
    const next = drag(doc, frameId, 1, 40);
    expect(gridColumns(frameOf(next, frameId))[1]).toEqual(fixed(60));
    expect(frameOf(next, frameId).width).toBe(80);
  });

  it('keeps a track within its limits', () => {
    const { doc, frameId } = grid({ gridColumnSizes: [hug({ max: 50 }), flex()] });
    expect(gridColumns(frameOf(drag(doc, frameId, 0, 100), frameId))[0]).toEqual(fixed(50, { max: 50 }));
  });
});

describe('cells under the pointer', () => {
  it('finds the track and the cell a point is in, the nearer one in a gap or outside', () => {
    const lines: [number, number][] = [
      [0, 100],
      [110, 200],
    ];
    expect(trackIndexAt(lines, -20)).toBe(0);
    expect(trackIndexAt(lines, 104)).toBe(0);
    expect(trackIndexAt(lines, 106)).toBe(1);
    expect(trackIndexAt(lines, 500)).toBe(1);
    const { doc, frameId } = grid();
    expect(gridCellAt(doc, frameId, { x: 260, y: 250 })).toEqual({ column: 1, row: 1 });
    expect(gridCellRect(doc, frameOf(doc, frameId), { column: 1, row: 0, columnSpan: 2 })).toEqual({ x: 100, y: 0, width: 200, height: 100 });
  });

  it('drops a child into the cell under the pointer; the rest flow round it', () => {
    const { doc, frameId, ids } = grid();
    const next = lay(placeInFlow(doc, [ids[0] as NodeId], { x: 360, y: 260 }));
    expect(layerOf(next, ids[0] as NodeId)).toMatchObject({ gridColumnAnchorIndex: 2, gridRowAnchorIndex: 1, x: 200, y: 100 });
    // The second child moves up into the first cell.
    expect(gridCellOf(next, ids[1] as NodeId)).toMatchObject({ column: 0, row: 0 });
    void frameId;
  });

  it('moves a spanning child back so that its span fits, and several children together', () => {
    const { doc, ids } = grid();
    const spanned = lay({ ...doc, nodes: { ...doc.nodes, [ids[0] as NodeId]: { ...layerOf(doc, ids[0] as NodeId), gridColumnSpan: 2 } } } as Document);
    expect(layerOf(placeInGrid(spanned, [ids[0] as NodeId], { x: 390, y: 150 }), ids[0] as NodeId)).toMatchObject({ gridColumnAnchorIndex: 1, gridRowAnchorIndex: 0 });
    const both = placeInGrid(doc, [ids[0] as NodeId, ids[1] as NodeId], { x: 150, y: 250 });
    expect(layerOf(both, ids[0] as NodeId)).toMatchObject({ gridColumnAnchorIndex: 0, gridRowAnchorIndex: 1 });
    expect(layerOf(both, ids[1] as NodeId)).toMatchObject({ gridColumnAnchorIndex: 1, gridRowAnchorIndex: 1 });
  });

  it('spans a child to the track line nearest an edge dragged across the tracks, and makes it fill', () => {
    const { doc, ids } = grid();
    const id = ids[1] as NodeId; // In column 1, row 0.
    let next = lay(dragGridSpan(doc, id, 1, 0, { x: 390, y: 110 }));
    expect(layerOf(next, id)).toMatchObject({ gridColumnAnchorIndex: 1, gridRowAnchorIndex: 0, gridColumnSpan: 2, layoutSizingHorizontal: 'FILL', width: 200 });
    next = lay(dragGridSpan(doc, id, -1, 1, { x: 90, y: 290 }));
    expect(layerOf(next, id)).toMatchObject({ gridColumnAnchorIndex: 0, gridColumnSpan: 2, gridRowSpan: 2, layoutSizingVertical: 'FILL', height: 200 });
    // Dragged back short of its own cell, it keeps one track.
    expect(layerOf(lay(dragGridSpan(doc, id, 1, 0, { x: 120, y: 110 })), id).gridColumnSpan).toBeUndefined();
  });
});

describe('the track handles on the canvas', () => {
  it('lays out pills, "+" buttons and edges', () => {
    const { doc, frameId } = grid();
    const plain = gridHandleLayout(doc, frameId, VIEW);
    expect(plain?.interactive).toBe(true);
    expect(plain?.pills.map((pill) => pill.text)).toEqual(['1fr', '1fr', '1fr', '100px', '100px']);
    expect(plain?.pluses).toEqual([]);
    expect(plain?.edges.filter((edge) => edge.axis === 'columns').map((edge) => edge.draggable)).toEqual([true, true, false]);
    const hovered = gridHandleLayout(doc, frameId, VIEW, { id: frameId, hot: { kind: 'band', axis: 'columns' }, active: false });
    expect(hovered?.pluses.map((plus) => plus.centre)).toEqual([100, 200, 300, 400].map((x) => ({ x, y: 88 })));
    const dragging = gridHandleLayout(doc, frameId, VIEW, { id: frameId, hot: { kind: 'edge', axis: 'columns', index: 0 }, active: true });
    expect(dragging?.pills.slice(0, 3).map((pill) => pill.text)).toEqual(['1fr · 100', '1fr · 100', '1fr']);
    // A rotated grid is edited too (its handles turn with it: src/grid-reorder.test.ts); a locked one is not.
    expect(gridHandleLayout(lay({ ...doc, nodes: { ...doc.nodes, [frameId]: { ...frameOf(doc, frameId), rotation: 30 } } } as Document), frameId, VIEW)?.interactive).toBe(true);
    expect(gridHandleLayout({ ...doc, nodes: { ...doc.nodes, [frameId]: { ...frameOf(doc, frameId), locked: true } } } as Document, frameId, VIEW)?.interactive).toBe(false);
  });

  it('finds the button, the pills or the edge under the pointer', () => {
    const { doc, frameId, ids } = grid();
    expect(gridHandleAt(doc, [frameId], VIEW, { x: 200, y: 88 })?.hit).toEqual({ kind: 'add', axis: 'columns', index: 1 });
    expect(gridHandleAt(doc, [frameId], VIEW, { x: 163, y: 88 })?.hit).toEqual({ kind: 'remove', axis: 'columns', index: 0 });
    expect(gridHandleAt(doc, [frameId], VIEW, { x: 140, y: 88 })?.hit).toEqual({ kind: 'pill', axis: 'columns', index: 0 });
    expect(gridHandleAt(doc, [frameId], VIEW, { x: 215, y: 88 })?.hit).toEqual({ kind: 'band', axis: 'columns' });
    expect(gridHandleAt(doc, [frameId], VIEW, { x: 87, y: 200 })?.hit).toEqual({ kind: 'add', axis: 'rows', index: 1 });
    expect(gridHandleAt(doc, [frameId], VIEW, { x: 202, y: 150 })?.hit).toEqual({ kind: 'edge', axis: 'columns', index: 0 });
    expect(gridHandleAt(doc, [frameId], VIEW, { x: 150, y: 199 })?.hit).toEqual({ kind: 'edge', axis: 'rows', index: 0 });
    expect(gridHandleAt(doc, [frameId], VIEW, { x: 399, y: 150 })).toBeNull();
    expect(gridHandleAt(doc, [frameId], VIEW, { x: 150, y: 150 })).toBeNull();
    // With a child selected the pills and their buttons work, the edges do not.
    expect(gridHandleAt(doc, [ids[0] as NodeId], VIEW, { x: 200, y: 88 })?.hit.kind).toBe('add');
    expect(gridHandleAt(doc, [ids[0] as NodeId], VIEW, { x: 202, y: 150 })).toBeNull();
  });

  it('draws the cell a layer is dropped in and the buttons while hovered', () => {
    const { doc, frameId } = grid();
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key) => (key in target ? target[key as string] : (...args: unknown[]) => void calls.push(`${String(key)}${key === 'fillText' ? `:${String(args[0])}` : ''}`)),
      set: (target, key, value) => {
        target[key as string] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    drawGridTracks(ctx, doc, frameId, VIEW, { id: frameId, hot: { kind: 'band', axis: 'columns' }, active: false }, { frameId, column: 1, row: 1, columnSpan: 1, rowSpan: 1 });
    expect(calls.filter((call) => call === 'arc').length).toBe(4);
    expect(calls.filter((call) => call === 'fillText:×').length).toBe(3);
    expect(calls).toContain('closePath');
  });
});

describe('grid editing in the editor', () => {
  const ptr = (x: number, y: number, mods: Partial<PointerInput> = {}): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1, ...mods });
  function editor(props: LayerPatch = {}, select?: 'child') {
    const built = grid(props);
    const store = createEditorStore(built.doc);
    store.getState().setCanvasSize({ width: 800, height: 600 });
    store.getState().setSelection([select ? (built.ids[0] as NodeId) : built.frameId]);
    const cursors: string[] = [];
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: (cursor) => cursors.push(cursor) });
    return { ...built, store, controller, cursors, doc: () => store.getState().doc };
  }

  it('drags a column edge as one undo step, with the edge shown as it goes', () => {
    const s = editor();
    s.controller.pointerMove(ptr(200, 150));
    expect(s.cursors.at(-1)).toBe('col-resize');
    expect(s.controller.grid).toEqual({ id: s.frameId, hot: { kind: 'edge', axis: 'columns', index: 0 }, active: false });
    s.controller.pointerDown(ptr(200, 150));
    s.controller.pointerMove(ptr(215, 150));
    expect(s.controller.grid?.active).toBe(true);
    s.controller.pointerMove(ptr(230, 150));
    s.controller.pointerUp(ptr(230, 150));
    expect(gridColumns(frameOf(s.doc(), s.frameId))).toEqual([flex(1.3), flex(0.7), flex()]);
    expect(s.store.getState().undoStack.at(-1)?.label).toBe('Resize column');
    expect(s.controller.grid?.active ?? false).toBe(false);
    s.store.getState().undo();
    expect(gridColumns(frameOf(s.doc(), s.frameId))).toEqual([flex(), flex(), flex()]);
  });

  it('drags a row edge with Shift in steps of 10', () => {
    const s = editor();
    s.controller.pointerMove(ptr(150, 200));
    s.controller.pointerDown(ptr(150, 200));
    s.controller.pointerMove(ptr(150, 223, { shiftKey: true }));
    s.controller.pointerUp(ptr(150, 223, { shiftKey: true }));
    expect(frameOf(s.doc(), s.frameId).gridRowSizes).toEqual([fixed(120), fixed(100)]);
    expect(s.store.getState().undoStack.at(-1)?.label).toBe('Resize row');
  });

  it('adds and removes tracks with the buttons over the pills', () => {
    const s = editor();
    s.controller.pointerMove(ptr(200, 88));
    expect(s.controller.grid?.hot).toEqual({ kind: 'add', axis: 'columns', index: 1 });
    expect(s.cursors.at(-1)).toBe('pointer');
    s.controller.pointerDown(ptr(200, 88));
    s.controller.pointerUp(ptr(200, 88));
    expect(gridColumns(frameOf(s.doc(), s.frameId)).length).toBe(4);
    expect(s.store.getState().undoStack.at(-1)?.label).toBe('Add column');
    expect(s.store.getState().selection).toEqual([s.frameId]);
    // The new column is 75 wide now: the first pill's "×" is at 75 / 2 + 18 - 8.
    const remove = gridHandleLayout(s.doc(), s.frameId, VIEW, { id: s.frameId, hot: { kind: 'band', axis: 'columns' }, active: false })?.pills[0]?.remove as { x: number; y: number };
    s.controller.pointerMove(ptr(remove.x, remove.y));
    s.controller.pointerDown(ptr(remove.x, remove.y));
    s.controller.pointerUp(ptr(remove.x, remove.y));
    expect(gridColumns(frameOf(s.doc(), s.frameId)).length).toBe(3);
    expect(s.store.getState().undoStack.at(-1)?.label).toBe('Remove column');
    // Rows too.
    s.controller.pointerMove(ptr(87, 300));
    s.controller.pointerDown(ptr(87, 300));
    s.controller.pointerUp(ptr(87, 300));
    expect(frameOf(s.doc(), s.frameId).gridRowSizes?.length).toBe(3);
  });

  it('drops a dragged child into the cell under the pointer and shows that cell meanwhile', () => {
    const s = editor({}, 'child');
    const id = s.ids[0] as NodeId;
    s.controller.pointerDown(ptr(110, 110));
    s.controller.pointerMove(ptr(200, 200));
    s.controller.pointerMove(ptr(260, 260));
    expect(s.controller.gridDrop).toEqual({ frameId: s.frameId, column: 1, row: 1, columnSpan: 1, rowSpan: 1 });
    expect(s.controller.insertion).toBeNull();
    s.controller.pointerUp(ptr(260, 260));
    expect(layerOf(s.doc(), id)).toMatchObject({ gridColumnAnchorIndex: 1, gridRowAnchorIndex: 1, x: 100, y: 100, parentId: s.frameId });
    expect(s.controller.gridDrop).toBeNull();
    expect(s.store.getState().undoStack.at(-1)?.label).toBe('Move');
  });

  it("resizes a child's span by dragging its corner across the tracks (Ctrl: an ordinary resize)", () => {
    const s = editor({}, 'child');
    const id = s.ids[0] as NodeId;
    s.controller.pointerDown(ptr(120, 120));
    s.controller.pointerMove(ptr(200, 200));
    expect(s.controller.gridDrop).toMatchObject({ columnSpan: 1, rowSpan: 1 });
    s.controller.pointerMove(ptr(290, 290));
    expect(s.controller.gridDrop).toMatchObject({ column: 0, row: 0, columnSpan: 2, rowSpan: 2 });
    s.controller.pointerUp(ptr(290, 290));
    expect(layerOf(s.doc(), id)).toMatchObject({ gridColumnSpan: 2, gridRowSpan: 2, width: 200, height: 200 });
    expect(s.store.getState().undoStack.at(-1)?.label).toBe('Change span');

    const t = editor({}, 'child');
    t.controller.pointerDown(ptr(120, 120, { ctrlKey: true }));
    t.controller.pointerMove(ptr(150, 140, { ctrlKey: true }));
    t.controller.pointerUp(ptr(150, 140, { ctrlKey: true }));
    expect(layerOf(t.doc(), t.ids[0] as NodeId)).toMatchObject({ width: 50, height: 40 });
    expect(layerOf(t.doc(), t.ids[0] as NodeId).gridColumnSpan).toBeUndefined();
  });
});
