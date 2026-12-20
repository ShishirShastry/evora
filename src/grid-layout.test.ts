import { describe, expect, it } from 'vitest';
import {
  addGridTrack,
  addLayer,
  approximateMeasurer,
  composeFor,
  cssFor,
  inspectLayer,
  readFig,
  sha256Hex,
  swiftFor,
  writeFig,
  type FigEnvironment,
  createDocument,
  formatGridTrack,
  getLayer,
  getPages,
  gridCellOf,
  gridGeometry,
  parseGridTrack,
  placeGridItems,
  removeGridTrack,
  repairDocument,
  resolveTracks,
  restoreLayout,
  setGridChild,
  setGridLayout,
  setGridTrackCount,
  setGridTrackSize,
  setLayoutDirection,
  type Document,
  type FrameNode,
  type LayerNode,
  type LayerPatch,
  type NodeId,
} from './core';
import { htmlFor, swiftScreenFor } from './core/dev/screen';

/** Grid Auto Layout (1.1): tracks, placement, spans, alignment, sizing, editing and the file format. */

const EMPTY = createDocument('Empty');
const lay = (doc: Document): Document => restoreLayout(EMPTY, doc, approximateMeasurer);
const box = (doc: Document, id: NodeId) => {
  const node = getLayer(doc, id) as LayerNode;
  return { x: node.x, y: node.y, width: node.width, height: node.height };
};

function grid(props: LayerPatch = {}, children: LayerPatch[] = []): { doc: Document; frameId: NodeId; ids: NodeId[] } {
  const doc = createDocument('Grid');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const made = addLayer(doc, 'FRAME', pageId, {
    x: 0,
    y: 0,
    width: 300,
    height: 200,
    layoutMode: 'GRID',
    gridColumnSizes: [
      { type: 'FLEX', value: 1 },
      { type: 'FLEX', value: 2 },
    ],
    gridRowSizes: [
      { type: 'FIXED', value: 50 },
      { type: 'HUG', value: 0 },
    ],
    ...props,
  });
  let next = made.doc;
  const ids: NodeId[] = [];
  for (const child of children) {
    const c = addLayer(next, 'RECTANGLE', made.id, { width: 20, height: 20, ...child });
    next = c.doc;
    ids.push(c.id);
  }
  return { doc: lay(next), frameId: made.id, ids };
}

describe('grid arithmetic', () => {
  it('sizes fixed, hugging and flexible tracks', () => {
    const sizes = resolveTracks(
      [
        { type: 'FIXED', value: 100 },
        { type: 'HUG', value: 0 },
        { type: 'FLEX', value: 1 },
        { type: 'FLEX', value: 3 },
      ],
      400,
      10,
      [
        { start: 1, span: 1, size: 40 },
        { start: 1, span: 1, size: 60 },
      ],
    );
    expect(sizes).toEqual([100, 60, 52.5, 157.5]);
  });

  it('makes flexible tracks hug when there is no room to share', () => {
    expect(resolveTracks([{ type: 'FLEX', value: 1 }, { type: 'FLEX', value: 1 }], null, 0, [{ start: 0, span: 1, size: 30 }])).toEqual([30, 0]);
  });

  it('hands what a spanning child misses to the hugging tracks it covers', () => {
    const sizes = resolveTracks([{ type: 'FIXED', value: 20 }, { type: 'HUG', value: 0 }, { type: 'HUG', value: 0 }], null, 10, [{ start: 0, span: 3, size: 100 }]);
    expect(sizes).toEqual([20, 30, 30]);
  });

  it('places children in order, around those that name a cell, adding rows', () => {
    const { cells, rows } = placeGridItems(3, 1, [
      { columnSpan: 1, rowSpan: 1 },
      { column: 1, row: 0, columnSpan: 1, rowSpan: 1 },
      { columnSpan: 2, rowSpan: 1 },
      { columnSpan: 1, rowSpan: 2 },
      { columnSpan: 9, rowSpan: 1 },
    ]);
    expect(cells).toEqual([
      { column: 0, row: 0, columnSpan: 1, rowSpan: 1 },
      { column: 1, row: 0, columnSpan: 1, rowSpan: 1 },
      { column: 0, row: 1, columnSpan: 2, rowSpan: 1 },
      { column: 2, row: 1, columnSpan: 1, rowSpan: 2 },
      { column: 0, row: 3, columnSpan: 3, rowSpan: 1 },
    ]);
    expect(rows).toBe(4);
  });

  it('respects a column or a row named alone', () => {
    const { cells } = placeGridItems(2, 2, [
      { column: 1, columnSpan: 1, rowSpan: 1 },
      { column: 1, columnSpan: 1, rowSpan: 1 },
      { row: 0, columnSpan: 1, rowSpan: 1 },
    ]);
    expect(cells.map((cell) => [cell.column, cell.row])).toEqual([
      [1, 0],
      [1, 1],
      [0, 0],
    ]);
  });

  it('reads and writes track sizes', () => {
    expect(parseGridTrack('120')).toEqual({ type: 'FIXED', value: 120 });
    expect(parseGridTrack('80px')).toEqual({ type: 'FIXED', value: 80 });
    expect(parseGridTrack('2fr')).toEqual({ type: 'FLEX', value: 2 });
    expect(parseGridTrack('fill')).toEqual({ type: 'FLEX', value: 1 });
    expect(parseGridTrack('Auto')).toEqual({ type: 'HUG', value: 0 });
    expect(parseGridTrack('wide')).toBeNull();
    expect(formatGridTrack({ type: 'FLEX', value: 1.5 })).toBe('1.5fr');
    expect(formatGridTrack({ type: 'FIXED', value: 10 })).toBe('10px');
    expect(formatGridTrack({ type: 'HUG', value: 0 })).toBe('auto');
  });
});

describe('grid layout of a frame', () => {
  it('places children in the cells, with padding and gaps', () => {
    const { doc, ids } = grid({ paddingLeft: 10, paddingRight: 10, paddingTop: 5, itemSpacing: 10, counterAxisSpacing: 4 }, [{}, {}, { height: 30 }]);
    // Inner width 280 - 10 gap = 270, shared 1:2.
    expect(box(doc, ids[0] as NodeId)).toEqual({ x: 10, y: 5, width: 20, height: 20 });
    expect(box(doc, ids[1] as NodeId)).toEqual({ x: 110, y: 5, width: 20, height: 20 });
    expect(box(doc, ids[2] as NodeId)).toEqual({ x: 10, y: 59, width: 20, height: 30 });
  });

  it('fills cells, spans and aligns within a cell', () => {
    const { doc, ids } = grid({}, [
      { layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'FILL' },
      { gridChildHorizontalAlign: 'CENTER', gridChildVerticalAlign: 'MAX' },
      { gridColumnSpan: 2, layoutSizingHorizontal: 'FILL' },
    ]);
    expect(box(doc, ids[0] as NodeId)).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    expect(box(doc, ids[1] as NodeId)).toEqual({ x: 190, y: 30, width: 20, height: 20 });
    expect(box(doc, ids[2] as NodeId)).toEqual({ x: 0, y: 50, width: 300, height: 20 });
  });

  it('hugs: the frame is as big as its tracks, flexible ones hugging', () => {
    const { doc, frameId } = grid({ layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', paddingLeft: 8, paddingRight: 8, itemSpacing: 6 }, [{ width: 40 }, { width: 70, height: 90 }]);
    const frame = getLayer(doc, frameId) as FrameNode;
    expect(frame.width).toBe(8 + 40 + 6 + 70 + 8);
    expect(frame.height).toBe(50 + 0);
    expect(frame.x).toBe(0);
  });

  it('adds hugging rows for children that do not fit and follows a resize', () => {
    const { doc, frameId, ids } = grid({}, [{}, {}, {}, {}, { height: 33 }]);
    expect(box(doc, ids[4] as NodeId).y).toBe(70);
    const wider = lay(setGridTrackSize(doc, [frameId], 'columns', 0, { type: 'FIXED', value: 60 }));
    expect(box(wider, ids[1] as NodeId).x).toBe(60);
    const geometry = gridGeometry(wider, getLayer(wider, frameId) as FrameNode, approximateMeasurer);
    expect(geometry.columns).toEqual([60, 240]);
    expect(geometry.rows).toEqual([50, 20, 33]);
  });

  it('wraps a text that fills its cell at the cell width', () => {
    const doc = createDocument('Grid');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const made = addLayer(doc, 'FRAME', pageId, { width: 100, height: 300, layoutMode: 'GRID', gridColumnSizes: [{ type: 'FLEX', value: 1 }], gridRowSizes: [{ type: 'HUG', value: 0 }] });
    const text = addLayer(made.doc, 'TEXT', made.id, { characters: 'one two three four five six seven eight nine ten', textAutoResize: 'HEIGHT', width: 400, layoutSizingHorizontal: 'FILL' });
    const laid = lay(text.doc);
    const node = getLayer(laid, text.id) as LayerNode;
    expect(node.width).toBe(100);
    expect(node.height).toBeGreaterThan(20);
  });

  it('lays out a row inside a cell and a grid inside a row', () => {
    const doc = createDocument('Grid');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const outer = addLayer(doc, 'FRAME', pageId, { width: 400, height: 100, layoutMode: 'HORIZONTAL', layoutSizingVertical: 'HUG' });
    const inner = addLayer(outer.doc, 'FRAME', outer.id, { width: 10, height: 10, layoutMode: 'GRID', layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG', gridColumnSizes: [{ type: 'FLEX', value: 1 }, { type: 'FLEX', value: 1 }], gridRowSizes: [{ type: 'HUG', value: 0 }] });
    const row = addLayer(inner.doc, 'FRAME', inner.id, { width: 10, height: 10, layoutMode: 'HORIZONTAL', layoutSizingHorizontal: 'FILL', layoutSizingVertical: 'HUG' });
    const chip = addLayer(row.doc, 'RECTANGLE', row.id, { width: 30, height: 44 });
    const fill = addLayer(chip.doc, 'RECTANGLE', row.id, { width: 10, height: 10, layoutSizingHorizontal: 'FILL' });
    const laid = lay(fill.doc);
    expect(box(laid, inner.id)).toMatchObject({ width: 400, height: 44 });
    expect(box(laid, row.id)).toMatchObject({ x: 0, width: 200, height: 44 });
    expect(box(laid, fill.id)).toMatchObject({ x: 30, width: 170 });
    expect(box(laid, outer.id).height).toBe(44);
  });

  it('leaves hidden and absolute children out, and reverses order', () => {
    const { doc, ids } = grid({ itemsReversed: true }, [{}, { visible: false }, { layoutPositioning: 'ABSOLUTE', x: 77, y: 77 }, {}]);
    expect(box(doc, ids[3] as NodeId)).toMatchObject({ x: 0, y: 0 });
    expect(box(doc, ids[0] as NodeId)).toMatchObject({ x: 100, y: 0 });
    expect(box(doc, ids[2] as NodeId)).toMatchObject({ x: 77, y: 77 });
  });
});

describe('editing grids', () => {
  it('turns a row into a grid of as many columns, and back', () => {
    const doc = createDocument('Grid');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const made = addLayer(doc, 'FRAME', pageId, { width: 300, height: 100, layoutMode: 'HORIZONTAL' });
    let next = made.doc;
    for (let i = 0; i < 3; i++) next = addLayer(next, 'RECTANGLE', made.id, { width: 20, height: 20 }).doc;
    const gridded = lay(setLayoutDirection(next, [made.id], 'GRID'));
    const frame = getLayer(gridded, made.id) as FrameNode;
    expect(frame.layoutMode).toBe('GRID');
    expect(frame.gridColumnSizes).toHaveLength(3);
    expect(frame.gridRowSizes).toEqual([{ type: 'HUG', value: 0 }]);
    const plain = addLayer(next, 'FRAME', made.id, { width: 50, height: 50 });
    let five = plain.doc;
    for (let i = 0; i < 5; i++) five = addLayer(five, 'RECTANGLE', plain.id, { width: 5, height: 5 }).doc;
    const square = getLayer(setGridLayout(five, [plain.id]), plain.id) as FrameNode;
    expect([square.gridColumnSizes?.length, square.gridRowSizes?.length]).toEqual([3, 2]);
    const back = setLayoutDirection(gridded, [made.id], 'VERTICAL');
    expect((getLayer(back, made.id) as FrameNode).layoutMode).toBe('VERTICAL');
  });

  it('adds and removes tracks, moving named cells with them', () => {
    const { doc, frameId, ids } = grid({}, [{ gridColumnAnchorIndex: 1, gridRowAnchorIndex: 1 }, { gridColumnAnchorIndex: 0, gridRowAnchorIndex: 0, gridColumnSpan: 2 }]);
    let next = addGridTrack(doc, [frameId], 'columns', 0, { type: 'FIXED', value: 30 });
    expect((getLayer(next, ids[0] as NodeId) as LayerNode).gridColumnAnchorIndex).toBe(2);
    expect((getLayer(next, frameId) as FrameNode).gridColumnSizes?.[0]).toEqual({ type: 'FIXED', value: 30 });
    next = removeGridTrack(next, [frameId], 'columns', 2);
    expect((getLayer(next, ids[0] as NodeId) as LayerNode).gridColumnAnchorIndex).toBeUndefined();
    next = removeGridTrack(next, [frameId], 'columns', 1);
    expect((getLayer(next, ids[1] as NodeId) as LayerNode).gridColumnSpan).toBeUndefined();
    next = setGridTrackCount(next, [frameId], 'rows', 4);
    expect((getLayer(next, frameId) as FrameNode).gridRowSizes).toHaveLength(4);
    next = setGridTrackCount(next, [frameId], 'rows', 0);
    expect((getLayer(next, frameId) as FrameNode).gridRowSizes).toHaveLength(1);
    expect(lay(next)).toBeTruthy();
  });

  it('moves, spans and aligns a child, pinning one placed in order', () => {
    const { doc, ids } = grid({}, [{}, {}, {}]);
    expect(gridCellOf(doc, ids[2] as NodeId)).toEqual({ column: 0, row: 1, columnSpan: 1, rowSpan: 1 });
    let next = setGridChild(doc, [ids[2] as NodeId], { column: 1 });
    expect(getLayer(next, ids[2] as NodeId)).toMatchObject({ gridColumnAnchorIndex: 1, gridRowAnchorIndex: 1 });
    next = lay(next);
    expect(box(next, ids[2] as NodeId)).toMatchObject({ x: 100, y: 50 });
    next = lay(setGridChild(next, [ids[0] as NodeId], { rowSpan: 2, verticalAlign: 'CENTER', horizontalAlign: 'MAX' }));
    expect(box(next, ids[0] as NodeId)).toMatchObject({ x: 80, y: 25 });
    next = setGridChild(next, [ids[2] as NodeId], { column: null });
    expect((getLayer(next, ids[2] as NodeId) as LayerNode).gridRowAnchorIndex).toBeUndefined();
  });
});

describe('grids in the file format', () => {
  it('keeps grid fields through a round trip and repairs bad ones', () => {
    const { doc, frameId, ids } = grid({}, [{ gridColumnAnchorIndex: 1, gridRowAnchorIndex: 0, gridRowSpan: 2, gridChildHorizontalAlign: 'CENTER' }]);
    const back = repairDocument(JSON.parse(JSON.stringify(doc))).doc;
    expect(getLayer(back, frameId)).toMatchObject({ layoutMode: 'GRID', gridColumnSizes: [{ type: 'FLEX', value: 1 }, { type: 'FLEX', value: 2 }] });
    expect(getLayer(back, ids[0] as NodeId)).toMatchObject({ gridColumnAnchorIndex: 1, gridRowAnchorIndex: 0, gridRowSpan: 2, gridChildHorizontalAlign: 'CENTER' });
    const raw = JSON.parse(JSON.stringify(doc));
    raw.nodes[frameId].gridColumnSizes = [{ type: 'WIDE' }, 'x', { type: 'FIXED', value: -5 }];
    raw.nodes[frameId].gridRowSizes = 'nope';
    raw.nodes[ids[0] as NodeId].gridColumnSpan = 0;
    raw.nodes[ids[0] as NodeId].gridRowAnchorIndex = -3;
    raw.nodes[ids[0] as NodeId].gridChildVerticalAlign = 'SIDEWAYS';
    const repaired = repairDocument(raw).doc;
    const frame = getLayer(repaired, frameId) as FrameNode;
    expect(frame.gridColumnSizes).toEqual([{ type: 'FIXED', value: 0 }]);
    expect(frame.gridRowSizes).toBeUndefined();
    const child = getLayer(repaired, ids[0] as NodeId) as LayerNode;
    expect(child.gridColumnSpan).toBeUndefined();
    expect(child.gridRowAnchorIndex).toBeUndefined();
    expect(child.gridChildVerticalAlign).toBeUndefined();
  });

  it('leaves files without grids as they were', () => {
    const doc = createDocument('Plain');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const made = addLayer(doc, 'FRAME', pageId, { layoutMode: 'HORIZONTAL' });
    expect(JSON.stringify(repairDocument(JSON.parse(JSON.stringify(made.doc))).doc)).not.toContain('grid');
  });
});

const zlib = (await import('node:zlib' as string)) as {
  deflateRawSync(bytes: Uint8Array): Uint8Array;
  inflateRawSync(bytes: Uint8Array): Uint8Array;
};
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};

describe('grid code and .fig', () => {
  it('writes CSS grid for the frame and its children', () => {
    const { doc, frameId, ids } = grid({ itemSpacing: 8, counterAxisSpacing: 12, paddingLeft: 4 }, [{ layoutSizingHorizontal: 'FILL' }, { gridColumnAnchorIndex: 1, gridRowAnchorIndex: 1, gridColumnSpan: 1, gridRowSpan: 2, gridChildVerticalAlign: 'CENTER' }, { gridColumnSpan: 2 }]);
    const css = cssFor(doc, frameId);
    expect(css).toContain('display: grid;');
    expect(css).toContain('grid-template-columns: 1fr 2fr;');
    expect(css).toContain('grid-template-rows: 50px auto;');
    expect(css).toContain('gap: 12px 8px;');
    expect(css).not.toContain('flex-direction');
    expect(cssFor(doc, ids[0] as NodeId)).toContain('justify-self: stretch;');
    expect(cssFor(doc, ids[0] as NodeId)).not.toContain('flex:');
    const second = cssFor(doc, ids[1] as NodeId);
    expect(second).toContain('grid-column: 2;');
    expect(second).toContain('grid-row: 2 / span 2;');
    expect(second).toContain('align-self: center;');
    expect(cssFor(doc, ids[2] as NodeId)).toContain('grid-column: span 2;');
    const page = htmlFor(doc, frameId);
    expect(page.css).toContain('display: grid;');
    expect(swiftFor(doc, frameId)).toContain('Grid(alignment: .topLeading, horizontalSpacing: 8, verticalSpacing: 12)');
    expect(composeFor(doc, frameId)).toContain('LazyVerticalGrid(');
    expect(composeFor(doc, frameId)).toContain('GridCells.Fixed(2)');
    // The whole-frame SwiftUI places the cells by offset.
    expect(swiftScreenFor(doc, frameId)).toContain('.offset(');
  });

  it('says what a grid is in the inspector', () => {
    const { doc, frameId } = grid({}, [{}]);
    const sections = inspectLayer(doc, frameId);
    expect(JSON.stringify(sections)).toContain('Grid, 2 × 2');
  });

  it('writes a grid to .fig as a grid (Figma’s grid fields) and reads it back the same', async () => {
    const { doc, ids } = grid({}, [{}, { layoutSizingHorizontal: 'FILL' }]);
    const { bytes, notWritten } = await writeFig(doc, {}, env);
    expect(notWritten).toEqual([]);
    const read = await readFig(bytes, 'Grid', env);
    const frame = Object.values(read.doc.nodes).find((node) => (node as LayerNode).name === (Object.values(doc.nodes).find((n) => (n as FrameNode).layoutMode === 'GRID') as LayerNode).name) as FrameNode;
    expect(frame).toMatchObject({ layoutMode: 'GRID', gridColumnSizes: [{ type: 'FLEX', value: 1 }, { type: 'FLEX', value: 2 }], gridRowSizes: [{ type: 'FIXED', value: 50 }, { type: 'HUG', value: 0 }] });
    const child = Object.values(read.doc.nodes).find((node) => (node as LayerNode).name === (getLayer(doc, ids[1] as NodeId) as LayerNode).name) as LayerNode;
    // Placed in order as before (no cell of its own), filling its cell.
    expect(child.gridColumnAnchorIndex).toBeUndefined();
    expect(child).toMatchObject({ layoutSizingHorizontal: 'FILL', x: 100, width: 200 });
  });
});
