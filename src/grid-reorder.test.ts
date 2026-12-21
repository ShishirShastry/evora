import { describe, expect, it } from 'vitest';
import {
  addLayer,
  applyToPoint,
  approximateMeasurer,
  createDocument,
  getLayer,
  getPages,
  getWorldMatrix,
  gridCellOf,
  gridColumns,
  gridRows,
  moveGridTrack,
  restoreLayout,
  type Document,
  type FrameNode,
  type GridTrackSize,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type Point,
} from './core';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { fromFrameSpace, gridFrameSpace, gridHandleAt, gridHandleLayout, toFrameSpace } from './engine/input/gridHandles';
import { drawGridTracks } from './engine/render/gridOverlay';
import { createEditorStore } from './state/editorStore';

/** Moving grid tracks by dragging their pills, and editing rotated grids on the canvas. */

const EMPTY = createDocument('Empty');
const lay = (doc: Document): Document => restoreLayout(EMPTY, doc, approximateMeasurer);
const VIEW = { x: 0, y: 0, zoom: 1 };
const flex = (value = 1): GridTrackSize => ({ type: 'FLEX', value });
const fixed = (value: number): GridTrackSize => ({ type: 'FIXED', value });

/** A 300 × 200 grid at (100, 100): columns 60px, 1fr, 1fr; two 100 px rows; no padding or gaps; four 20 × 20 boxes. */
function grid(props: LayerPatch = {}, count = 4): { doc: Document; frameId: NodeId; ids: NodeId[] } {
  const doc = createDocument('Grid');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const made = addLayer(doc, 'FRAME', pageId, {
    x: 100,
    y: 100,
    width: 300,
    height: 200,
    layoutMode: 'GRID',
    gridColumnSizes: [fixed(60), flex(), flex()],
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
const cell = (doc: Document, id: NodeId) => gridCellOf(doc, id);
const ptr = (p: Point, mods: Partial<PointerInput> = {}): PointerInput => ({ x: p.x, y: p.y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1, ...mods });

function editor(props: LayerPatch = {}, select?: 'child') {
  const built = grid(props);
  const store = createEditorStore(built.doc);
  store.getState().setCanvasSize({ width: 800, height: 600 });
  store.getState().setSelection([select ? (built.ids[0] as NodeId) : built.frameId]);
  const cursors: string[] = [];
  const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: (cursor) => cursors.push(cursor) });
  /** A point of the frame's own space on the canvas. */
  const at = (x: number, y: number): Point => applyToPoint(getWorldMatrix(store.getState().doc, built.frameId), { x, y });
  return { ...built, store, controller, cursors, at, doc: () => store.getState().doc };
}

describe('moving a track', () => {
  it('reorders the tracks, and what is in them moves with them', () => {
    const { doc, frameId, ids } = grid();
    // Auto-placed: 0 1 2 / 3 . .
    const moved = lay(moveGridTrack(doc, frameId, 'columns', 0, 2));
    expect(gridColumns(frameOf(moved, frameId))).toEqual([flex(), flex(), fixed(60)]);
    expect(ids.map((id) => cell(moved, id))).toEqual([
      { column: 2, row: 0, columnSpan: 1, rowSpan: 1 },
      { column: 0, row: 0, columnSpan: 1, rowSpan: 1 },
      { column: 1, row: 0, columnSpan: 1, rowSpan: 1 },
      { column: 2, row: 1, columnSpan: 1, rowSpan: 1 },
    ]);
    // The boxes are where their tracks went: column 3 starts at 120 + 120 = 240.
    expect(layerOf(moved, ids[0] as NodeId)).toMatchObject({ x: 240, y: 0 });
    expect(layerOf(moved, ids[1] as NodeId)).toMatchObject({ x: 0, y: 0 });
  });

  it('moves rows, keeps a spanning child over its tracks, and leaves nothing out of range', () => {
    const { doc, frameId, ids } = grid({ gridRowSizes: [fixed(50), fixed(60), fixed(70)] });
    const spanned = lay({ ...doc, nodes: { ...doc.nodes, [ids[0] as NodeId]: { ...layerOf(doc, ids[0] as NodeId), gridColumnAnchorIndex: 1, gridRowAnchorIndex: 0, gridColumnSpan: 2 } as LayerNode } });
    const moved = lay(moveGridTrack(spanned, frameId, 'rows', 0, 2));
    expect(gridRows(frameOf(moved, frameId))).toEqual([fixed(60), fixed(70), fixed(50)]);
    expect(cell(moved, ids[0] as NodeId)).toEqual({ column: 1, row: 2, columnSpan: 2, rowSpan: 1 });
    // Moving the spanned column out: the child starts at the first of its tracks in the new order.
    const out = lay(moveGridTrack(spanned, frameId, 'columns', 2, 0));
    expect(cell(out, ids[0] as NodeId)).toMatchObject({ column: 0, columnSpan: 2 });
    // Nothing for a move to where it is, or out of range.
    expect(moveGridTrack(doc, frameId, 'columns', 1, 1)).toBe(doc);
    expect(moveGridTrack(doc, frameId, 'columns', 0, 3)).toBe(doc);
  });

  it('a child in a row the grid added stays there', () => {
    const { doc, frameId, ids } = grid({ gridRowSizes: [fixed(100)] }, 5);
    // Three columns, one row: the 4th and 5th boxes are in an added row.
    expect(cell(doc, ids[4] as NodeId)).toMatchObject({ column: 1, row: 1 });
    const moved = lay(moveGridTrack(doc, frameId, 'columns', 1, 0));
    expect(cell(moved, ids[4] as NodeId)).toMatchObject({ column: 0, row: 1 });
    expect(cell(moved, ids[3] as NodeId)).toMatchObject({ column: 1, row: 1 });
  });
});

describe('dragging a pill on the canvas', () => {
  it('finds the pill under the pointer (not its "×")', () => {
    const s = editor();
    // The first column is 60 wide: its pill is centred at 130, 88.
    expect(gridHandleAt(s.doc(), [s.frameId], VIEW, { x: 130, y: 88 })?.hit).toEqual({ kind: 'pill', axis: 'columns', index: 0 });
    expect(gridHandleAt(s.doc(), [s.frameId], VIEW, { x: 60, y: 250 })?.hit).toEqual({ kind: 'pill', axis: 'rows', index: 1 });
  });

  it('drags a column pill to another column as one undo step; the boxes go with it', () => {
    const s = editor();
    s.controller.pointerMove(ptr({ x: 125, y: 88 }));
    expect(s.cursors.at(-1)).toBe('grab');
    s.controller.pointerDown(ptr({ x: 125, y: 88 }));
    expect(s.controller.grid).toEqual({ id: s.frameId, hot: { kind: 'pill', axis: 'columns', index: 0 }, active: true });
    s.controller.pointerMove(ptr({ x: 250, y: 88 }));
    expect(gridColumns(frameOf(s.doc(), s.frameId))).toEqual([flex(), fixed(60), flex()]);
    s.controller.pointerMove(ptr({ x: 380, y: 60 }));
    expect(s.controller.grid?.hot).toEqual({ kind: 'pill', axis: 'columns', index: 2 });
    s.controller.pointerUp(ptr({ x: 380, y: 60 }));
    expect(gridColumns(frameOf(s.doc(), s.frameId))).toEqual([flex(), flex(), fixed(60)]);
    expect(cell(s.doc(), s.ids[0] as NodeId)).toMatchObject({ column: 2, row: 0 });
    expect(s.store.getState().undoStack.map((entry) => entry.label)).toEqual(['Move column']);
    expect(s.controller.grid).toBeNull();
    s.store.getState().undo();
    expect(gridColumns(frameOf(s.doc(), s.frameId))).toEqual([fixed(60), flex(), flex()]);
    expect(layerOf(s.doc(), s.ids[0] as NodeId).gridColumnAnchorIndex).toBeUndefined();
  });

  it('a row pill too; a pill let go where it was changes nothing', () => {
    const s = editor({}, 'child');
    s.controller.pointerDown(ptr({ x: 60, y: 150 }));
    s.controller.pointerMove(ptr({ x: 60, y: 160 }));
    s.controller.pointerUp(ptr({ x: 60, y: 160 }));
    expect(s.store.getState().undoStack).toEqual([]);
    s.controller.pointerDown(ptr({ x: 60, y: 150 }));
    s.controller.pointerMove(ptr({ x: 60, y: 260 }));
    s.controller.pointerUp(ptr({ x: 60, y: 260 }));
    expect(s.store.getState().undoStack.map((entry) => entry.label)).toEqual(['Move row']);
    expect(cell(s.doc(), s.ids[0] as NodeId)).toMatchObject({ column: 0, row: 1 });
    expect(cell(s.doc(), s.ids[3] as NodeId)).toMatchObject({ column: 0, row: 0 });
  });

  it('Escape puts the tracks back', () => {
    const s = editor();
    s.controller.pointerDown(ptr({ x: 125, y: 88 }));
    s.controller.pointerMove(ptr({ x: 380, y: 88 }));
    s.controller.cancel();
    expect(gridColumns(frameOf(s.doc(), s.frameId))).toEqual([fixed(60), flex(), flex()]);
    expect(s.controller.grid).toBeNull();
  });
});

describe('rotated grids', () => {
  it('lays the handles out turned with the frame, and finds them under the pointer', () => {
    const s = editor({ rotation: 30 });
    const doc = s.doc();
    const layout = gridHandleLayout(doc, s.frameId, VIEW, { id: s.frameId, hot: { kind: 'band', axis: 'columns' }, active: false });
    expect(layout?.interactive).toBe(true);
    expect(Math.abs(layout?.angle ?? 0)).toBeCloseTo((30 * Math.PI) / 180, 6);
    const expected = [0, 60, 180, 300].map((x) => s.at(x, -12));
    layout?.pluses.filter((plus) => plus.axis === 'columns').forEach((plus, k) => {
      expect(plus.centre.x).toBeCloseTo((expected[k] as Point).x, 6);
      expect(plus.centre.y).toBeCloseTo((expected[k] as Point).y, 6);
    });
    // There and back.
    const space = gridFrameSpace(doc, s.frameId, VIEW);
    const p = fromFrameSpace(space, { x: 12, y: -34 });
    expect(toFrameSpace(space, p).x).toBeCloseTo(12, 9);
    expect(toFrameSpace(space, p).y).toBeCloseTo(-34, 9);

    expect(gridHandleAt(doc, [s.frameId], VIEW, s.at(60, -12))?.hit).toEqual({ kind: 'add', axis: 'columns', index: 1 });
    expect(gridHandleAt(doc, [s.frameId], VIEW, s.at(30, -12))?.hit).toEqual({ kind: 'pill', axis: 'columns', index: 0 });
    expect(gridHandleAt(doc, [s.frameId], VIEW, s.at(60, 150))?.hit).toEqual({ kind: 'edge', axis: 'columns', index: 0 });
    expect(gridHandleAt(doc, [s.frameId], VIEW, s.at(150, 100))?.hit).toEqual({ kind: 'edge', axis: 'rows', index: 0 });
    expect(gridHandleAt(doc, [s.frameId], VIEW, s.at(150, 50))).toBeNull();
    // What it was before: the unturned point of the pill is now off it.
    expect(gridHandleAt(doc, [s.frameId], VIEW, { x: 130, y: 88 })?.hit.kind).not.toBe('pill');
  });

  it('draws the pills turned', () => {
    const s = editor({ rotation: 30 });
    const calls: string[] = [];
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (target, key) => (key in target ? target[key as string] : (...args: unknown[]) => void calls.push(`${String(key)}${key === 'rotate' ? `:${(args[0] as number).toFixed(3)}` : ''}`)),
      set: (target, key, value) => {
        target[key as string] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    drawGridTracks(ctx, s.doc(), s.frameId, VIEW, { id: s.frameId, hot: { kind: 'pill', axis: 'columns', index: 0 }, active: true });
    expect(calls.filter((call) => call.startsWith('rotate:')).length).toBe(5);
    expect(calls.filter((call) => call === 'arc').length).toBe(0);
  });

  it('adds a column with the "+", resizes a column by its edge and moves a column by its pill', () => {
    const s = editor({ rotation: 30 });
    s.controller.pointerMove(ptr(s.at(180, -12)));
    s.controller.pointerDown(ptr(s.at(180, -12)));
    s.controller.pointerUp(ptr(s.at(180, -12)));
    expect(gridColumns(frameOf(s.doc(), s.frameId))).toEqual([fixed(60), flex(), flex(), flex()]);
    s.store.getState().undo();

    s.controller.pointerMove(ptr(s.at(180, 50)));
    expect(s.controller.grid?.hot).toEqual({ kind: 'edge', axis: 'columns', index: 1 });
    s.controller.pointerDown(ptr(s.at(180, 50)));
    s.controller.pointerMove(ptr(s.at(204, 50)));
    s.controller.pointerUp(ptr(s.at(204, 50)));
    expect(gridColumns(frameOf(s.doc(), s.frameId))).toEqual([fixed(60), flex(1.2), flex(0.8)]);
    s.store.getState().undo();

    s.controller.pointerDown(ptr(s.at(25, -12)));
    s.controller.pointerMove(ptr(s.at(270, -30)));
    s.controller.pointerUp(ptr(s.at(270, -30)));
    expect(gridColumns(frameOf(s.doc(), s.frameId))).toEqual([flex(), flex(), fixed(60)]);
    expect(s.store.getState().undoStack.at(-1)?.label).toBe('Move column');
  });

  it('drops a dragged child into the cell under the pointer', () => {
    const s = editor({ rotation: 30 }, 'child');
    const id = s.ids[0] as NodeId;
    s.controller.pointerDown(ptr(s.at(10, 10)));
    s.controller.pointerMove(ptr(s.at(100, 100)));
    s.controller.pointerMove(ptr(s.at(250, 160)));
    expect(s.controller.gridDrop).toEqual({ frameId: s.frameId, column: 2, row: 1, columnSpan: 1, rowSpan: 1 });
    s.controller.pointerUp(ptr(s.at(250, 160)));
    expect(layerOf(s.doc(), id)).toMatchObject({ gridColumnAnchorIndex: 2, gridRowAnchorIndex: 1, parentId: s.frameId, x: 180, y: 100, rotation: 0 });
  });

  it("resizes a child's span by dragging its corner across the tracks", () => {
    const s = editor({ rotation: 30 }, 'child');
    const id = s.ids[0] as NodeId;
    s.controller.pointerDown(ptr(s.at(20, 20)));
    s.controller.pointerMove(ptr(s.at(100, 100)));
    s.controller.pointerMove(ptr(s.at(175, 190)));
    expect(s.controller.gridDrop).toMatchObject({ column: 0, row: 0, columnSpan: 2, rowSpan: 2 });
    s.controller.pointerUp(ptr(s.at(175, 190)));
    expect(layerOf(s.doc(), id)).toMatchObject({ gridColumnSpan: 2, gridRowSpan: 2, width: 180, height: 200 });
    expect(s.store.getState().undoStack.at(-1)?.label).toBe('Change span');
  });
});
