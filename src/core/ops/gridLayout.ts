import { patchNodes } from '../document/mutate';
import { isLayer, type Document, type FrameNode, type GridChildAlign, type GridTrackSize, type LayerNode, type LayerPatch, type NodeId } from '../document/schema';
import { getChildIds, getWorldMatrix } from '../scene/tree';
import { applyToPoint, invert } from '../math/matrix';
import { approximateMeasurer } from '../text/layout';
import { gridChildren, gridColumns, gridGeometry, gridRows, isGridLayout, placeGridItems } from '../layout/grid';

/**
 * Editing grid Auto Layout: turning a frame into a grid, its tracks (count,
 * sizes, adding and removing one), and where a child sits (its cell, its spans
 * and its alignment in the cell). Each returns a new document; the layout that
 * follows is worked out by `applyAutoLayout`.
 */

export type GridAxis = 'columns' | 'rows';

const KEY = { columns: 'gridColumnSizes', rows: 'gridRowSizes' } as const;
const ANCHOR = { columns: 'gridColumnAnchorIndex', rows: 'gridRowAnchorIndex' } as const;
const SPAN = { columns: 'gridColumnSpan', rows: 'gridRowSpan' } as const;

function framesOf(doc: Document, ids: readonly NodeId[]): FrameNode[] {
  return ids.map((id) => doc.nodes[id]).filter((node): node is FrameNode => isLayer(node) && node.type === 'FRAME');
}

function tracksOf(frame: FrameNode, axis: GridAxis): GridTrackSize[] {
  return [...(axis === 'columns' ? gridColumns(frame) : gridRows(frame))];
}

/** A new track: a column takes a share, a row hugs, as Figma adds them. */
export function defaultTrack(axis: GridAxis): GridTrackSize {
  return axis === 'columns' ? { type: 'FLEX', value: 1 } : { type: 'HUG', value: 0 };
}

/**
 * Makes frames lay out their children in a grid. A frame that had no grid
 * before gets one that fits what it holds: a row becomes as many columns, a
 * column as many rows, anything else a near-square grid. Columns share the
 * width unless the frame hugs it; rows hug. Wrapping is switched off.
 */
export function setGridLayout(doc: Document, ids: readonly NodeId[]): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const frame of framesOf(doc, ids)) {
    const patch: LayerPatch = { layoutMode: 'GRID', layoutWrap: 'NO_WRAP' };
    if (!frame.gridColumnSizes) {
      const count = Math.max(1, getChildIds(doc, frame.id).filter((id) => { const child = doc.nodes[id]; return isLayer(child) && child.visible && child.layoutPositioning === 'AUTO'; }).length);
      const columns = frame.layoutMode === 'HORIZONTAL' ? count : frame.layoutMode === 'VERTICAL' ? 1 : Math.max(1, Math.ceil(Math.sqrt(count)));
      const rows = Math.max(1, Math.ceil(count / columns));
      const column: GridTrackSize = frame.layoutSizingHorizontal === 'HUG' ? { type: 'HUG', value: 0 } : { type: 'FLEX', value: 1 };
      patch.gridColumnSizes = Array.from({ length: columns }, () => ({ ...column }));
      patch.gridRowSizes = Array.from({ length: rows }, () => defaultTrack('rows'));
    }
    patches[frame.id] = patch;
  }
  return patchNodes(doc, patches);
}

/** Sets all the tracks of one kind. At least one is kept. */
export function setGridTracks(doc: Document, ids: readonly NodeId[], axis: GridAxis, tracks: readonly GridTrackSize[]): Document {
  if (tracks.length === 0) return doc;
  const patches: Record<NodeId, LayerPatch> = {};
  for (const frame of framesOf(doc, ids)) patches[frame.id] = { [KEY[axis]]: tracks.map((track) => ({ ...track })) };
  return patchNodes(doc, patches);
}

/** Changes the size of one track. */
export function setGridTrackSize(doc: Document, ids: readonly NodeId[], axis: GridAxis, index: number, size: GridTrackSize): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const frame of framesOf(doc, ids)) {
    const tracks = tracksOf(frame, axis);
    if (index < 0 || index >= tracks.length) continue;
    tracks[index] = { ...size };
    patches[frame.id] = { [KEY[axis]]: tracks };
  }
  return patchNodes(doc, patches);
}

/**
 * Adds a track at `index` (at the end when left out). Children placed in or
 * after it by their cell move along with the tracks they were in.
 */
export function addGridTrack(doc: Document, ids: readonly NodeId[], axis: GridAxis, index?: number, size?: GridTrackSize): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const frame of framesOf(doc, ids)) {
    if (!isGridLayout(frame)) continue;
    const tracks = tracksOf(frame, axis);
    const at = index === undefined ? tracks.length : Math.max(0, Math.min(tracks.length, index));
    tracks.splice(at, 0, size ? { ...size } : defaultTrack(axis));
    patches[frame.id] = { [KEY[axis]]: tracks };
    for (const child of gridChildren(doc, frame)) {
      const anchor = child[ANCHOR[axis]];
      if (anchor !== undefined && anchor >= at) patches[child.id] = { [ANCHOR[axis]]: anchor + 1 };
    }
  }
  return patchNodes(doc, patches);
}

/**
 * Removes the track at `index`; at least one is kept. Nothing is deleted:
 * children placed in it are placed in order again, those after it move back
 * one, and those spanning it span one less.
 */
export function removeGridTrack(doc: Document, ids: readonly NodeId[], axis: GridAxis, index: number): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const frame of framesOf(doc, ids)) {
    if (!isGridLayout(frame)) continue;
    const tracks = tracksOf(frame, axis);
    if (tracks.length <= 1 || index < 0 || index >= tracks.length) continue;
    tracks.splice(index, 1);
    patches[frame.id] = { [KEY[axis]]: tracks };
    for (const child of gridChildren(doc, frame)) {
      const anchor = child[ANCHOR[axis]];
      const span = child[SPAN[axis]] ?? 1;
      if (anchor === undefined) continue;
      const patch: LayerPatch = {};
      if (anchor > index) patch[ANCHOR[axis]] = anchor - 1;
      else if (anchor + span - 1 >= index && span > 1) patch[SPAN[axis]] = span - 1 > 1 ? span - 1 : undefined;
      else if (anchor === index) {
        patch.gridColumnAnchorIndex = undefined;
        patch.gridRowAnchorIndex = undefined;
      }
      if (Object.keys(patch).length > 0) patches[child.id] = patch;
    }
  }
  return patchNodes(doc, patches);
}

/** Sets how many tracks of one kind there are, adding new ones or removing from the end. */
export function setGridTrackCount(doc: Document, ids: readonly NodeId[], axis: GridAxis, count: number): Document {
  let next = doc;
  const wanted = Math.max(1, Math.min(100, Math.round(count)));
  for (const frame of framesOf(doc, ids)) {
    if (!isGridLayout(frame)) continue;
    let length = tracksOf(frame, axis).length;
    while (length < wanted) next = addGridTrack(next, [frame.id], axis), length++;
    while (length > wanted) next = removeGridTrack(next, [frame.id], axis, length - 1), length--;
  }
  return next;
}

/** What can be set about where a child sits in its grid. `null` for a cell puts it back in order. */
export interface GridChildChange {
  column?: number | null;
  row?: number | null;
  columnSpan?: number;
  rowSpan?: number;
  horizontalAlign?: GridChildAlign;
  verticalAlign?: GridChildAlign;
}

/**
 * Changes where children of grids sit. Giving a cell, or a span, to a child
 * placed in order fixes it at the cell it has now, so that nothing else moves.
 */
export function setGridChild(doc: Document, ids: readonly NodeId[], change: GridChildChange): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) {
    const child = doc.nodes[id];
    if (!isLayer(child) || !isGridLayout(doc.nodes[child.parentId])) continue;
    const patch: LayerPatch = {};
    const cell = gridCellOf(doc, id);
    const pin = (change.column !== undefined || change.row !== undefined) && cell;
    if (pin && child.gridColumnAnchorIndex === undefined && change.column === undefined) patch.gridColumnAnchorIndex = cell.column;
    if (pin && child.gridRowAnchorIndex === undefined && change.row === undefined) patch.gridRowAnchorIndex = cell.row;
    if (change.column !== undefined) patch.gridColumnAnchorIndex = change.column === null ? undefined : Math.max(0, Math.floor(change.column));
    if (change.row !== undefined) patch.gridRowAnchorIndex = change.row === null ? undefined : Math.max(0, Math.floor(change.row));
    if (change.column === null || change.row === null) {
      patch.gridColumnAnchorIndex = undefined;
      patch.gridRowAnchorIndex = undefined;
    }
    if (change.columnSpan !== undefined) patch.gridColumnSpan = change.columnSpan > 1 ? Math.floor(change.columnSpan) : undefined;
    if (change.rowSpan !== undefined) patch.gridRowSpan = change.rowSpan > 1 ? Math.floor(change.rowSpan) : undefined;
    if (change.horizontalAlign !== undefined) patch.gridChildHorizontalAlign = change.horizontalAlign === 'AUTO' ? undefined : change.horizontalAlign;
    if (change.verticalAlign !== undefined) patch.gridChildVerticalAlign = change.verticalAlign === 'AUTO' ? undefined : change.verticalAlign;
    patches[id] = patch;
  }
  return patchNodes(doc, patches);
}

/** The cell a child of a grid is in now (named or given in order), or null. */
export function gridCellOf(doc: Document, id: NodeId): { column: number; row: number; columnSpan: number; rowSpan: number } | null {
  const child = doc.nodes[id];
  if (!isLayer(child)) return null;
  const frame = doc.nodes[child.parentId];
  if (!isGridLayout(frame)) return null;
  const flow = gridChildren(doc, frame);
  const index = flow.findIndex((node) => node.id === id);
  if (index === -1) return null;
  const { cells } = placeGridItems(
    gridColumns(frame).length,
    gridRows(frame).length,
    flow.map((node: LayerNode) => ({ column: node.gridColumnAnchorIndex, row: node.gridRowAnchorIndex, columnSpan: node.gridColumnSpan ?? 1, rowSpan: node.gridRowSpan ?? 1 })),
  );
  return cells[index] ?? null;
}

/**
 * Reads a track size as typed: a number (or "120px") is fixed, "1fr" / "fr" /
 * "fill" a share, "auto" / "hug" hugs. Null when it cannot be read.
 */
export function parseGridTrack(text: string): GridTrackSize | null {
  const value = text.trim().toLowerCase();
  // minmax(lower, upper) as CSS writes it: the lower limit in pixels (or auto), the size itself (or the upper limit).
  const range = /^minmax\(\s*([^,]+?)\s*,\s*([^,]+?)\s*\)$/.exec(value);
  if (range) {
    const low = parseGridTrack(range[1] as string);
    const high = parseGridTrack(range[2] as string);
    if (!low || !high || low.type === 'FLEX') return null;
    const min = low.type === 'FIXED' && low.value > 0 ? low.value : undefined;
    // An upper limit in pixels is a flexible track held below it (see `gridTrackCss`).
    const track: GridTrackSize = high.type === 'FIXED' ? { type: 'FLEX', value: 1, max: high.value } : { type: high.type, value: high.value };
    if (min !== undefined) track.min = min;
    if (track.max !== undefined && track.min !== undefined && track.max < track.min) track.max = track.min;
    return track;
  }
  const content = /^fit-content\(\s*(\d*\.?\d+)\s*(px)?\s*\)$/.exec(value);
  if (content) return { type: 'HUG', value: 0, max: Math.min(100000, Number(content[1])) };
  return parseSimpleTrack(value.replace(',', '.'));
}

function parseSimpleTrack(value: string): GridTrackSize | null {
  if (value === 'auto' || value === 'hug') return { type: 'HUG', value: 0 };
  if (value === 'fr' || value === 'fill') return { type: 'FLEX', value: 1 };
  const flex = /^(\d*\.?\d+)\s*fr$/.exec(value);
  if (flex) return { type: 'FLEX', value: Math.min(1000, Number(flex[1])) };
  const fixed = /^(\d*\.?\d+)\s*(px)?$/.exec(value);
  if (fixed) return { type: 'FIXED', value: Math.min(100000, Number(fixed[1])) };
  return null;
}

/** A track size as text, the way `parseGridTrack` reads it and CSS writes it. */
export function formatGridTrack(track: GridTrackSize): string {
  const round = (n: number): number => Math.round(n * 100) / 100;
  if (track.type === 'HUG') return 'auto';
  if (track.type === 'FLEX') return `${round(track.value)}fr`;
  return `${round(track.value)}px`;
}

/** A track's limits as text for the panel ("" when there is none). */
export function formatTrackLimit(value: number | undefined): string {
  return value === undefined ? '' : String(Math.round(value * 100) / 100);
}

/**
 * A track as CSS writes it in `grid-template-columns` / `-rows`. Without
 * limits it is what `formatGridTrack` writes. With them it is `minmax()`: a
 * flexible track `minmax(80px, 1fr)` (with an upper limit `minmax(80px, 240px)`,
 * which in CSS grows with the free room up to the limit), a hugging track
 * `minmax(80px, auto)`, `fit-content(240px)` with an upper limit only. A
 * fixed track is its size held within its limits.
 */
export function gridTrackCss(track: GridTrackSize): string {
  const round = (n: number): number => Math.round(n * 100) / 100;
  const { min, max } = track;
  if (track.type === 'FIXED') return `${round(Math.max(min ?? 0, Math.min(max ?? Infinity, track.value)))}px`;
  if (min === undefined && max === undefined) return formatGridTrack(track);
  const low = min !== undefined ? `${round(min)}px` : track.type === 'FLEX' ? '0' : 'auto';
  if (max !== undefined) {
    if (track.type === 'HUG' && min === undefined) return `fit-content(${round(max)}px)`;
    return `minmax(${low}, ${round(max)}px)`;
  }
  return `minmax(${low}, ${track.type === 'FLEX' ? `${round(track.value)}fr` : 'auto'})`;
}

/** Sets or clears (null) the smallest and largest size of one track. A maximum below the minimum is raised to it. */
export function setGridTrackLimits(doc: Document, ids: readonly NodeId[], axis: GridAxis, index: number, limits: { min?: number | null; max?: number | null }): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const frame of framesOf(doc, ids)) {
    const tracks = tracksOf(frame, axis);
    const track = tracks[index];
    if (!track) continue;
    const next: GridTrackSize = { ...track };
    const sound = (n: number): number => Math.max(0, Math.min(100000, n));
    if (limits.min !== undefined) {
      if (limits.min === null || !Number.isFinite(limits.min) || limits.min <= 0) delete next.min;
      else next.min = sound(limits.min);
    }
    if (limits.max !== undefined) {
      if (limits.max === null || !Number.isFinite(limits.max)) delete next.max;
      else next.max = sound(limits.max);
    }
    if (next.max !== undefined && next.min !== undefined && next.max < next.min) next.max = next.min;
    tracks[index] = next;
    patches[frame.id] = { [KEY[axis]]: tracks };
  }
  return patchNodes(doc, patches);
}

// ------------------------------------------------------------ on the canvas

/** A grid frame's tracks as they lie in its own space: where each column and row starts and ends. */
export interface GridTrackLines {
  columns: [number, number][];
  rows: [number, number][];
}

/** Where the tracks of a grid frame lie now, in its own space (after its padding). */
export function gridTrackLines(doc: Document, frame: FrameNode): GridTrackLines {
  const geometry = gridGeometry(doc, frame, approximateMeasurer);
  const lines = (sizes: readonly number[], gap: number, start: number): [number, number][] => {
    const out: [number, number][] = [];
    let cursor = start;
    for (const size of sizes) {
      out.push([cursor, cursor + size]);
      cursor += size + gap;
    }
    return out;
  };
  return { columns: lines(geometry.columns, frame.itemSpacing, frame.paddingLeft), rows: lines(geometry.rows, frame.counterAxisSpacing, frame.paddingTop) };
}

/** The track a coordinate falls in: in a gap, the nearer of the two; before the first, the first; after the last, the last. */
export function trackIndexAt(lines: readonly [number, number][], at: number): number {
  for (let k = 0; k < lines.length; k++) {
    const [, end] = lines[k] as [number, number];
    const next = lines[k + 1];
    if (!next || at < (end + next[0]) / 2) return k;
  }
  return Math.max(0, lines.length - 1);
}

/** A point of the page in a frame's own space. */
function toLocal(doc: Document, frameId: NodeId, world: { x: number; y: number }): { x: number; y: number } {
  return applyToPoint(invert(getWorldMatrix(doc, frameId)), world);
}

/** The cell of a grid frame that a point of the page is over (the nearest one when it is outside). */
export function gridCellAt(doc: Document, frameId: NodeId, world: { x: number; y: number }): { column: number; row: number } | null {
  const frame = doc.nodes[frameId];
  if (!isGridLayout(frame)) return null;
  const lines = gridTrackLines(doc, frame);
  const local = toLocal(doc, frameId, world);
  return { column: trackIndexAt(lines.columns, local.x), row: trackIndexAt(lines.rows, local.y) };
}

/**
 * The area a cell (with its spans) covers in a grid frame's own space, the
 * spans cut to the tracks there are.
 */
export function gridCellRect(doc: Document, frame: FrameNode, cell: { column: number; row: number; columnSpan?: number; rowSpan?: number }): { x: number; y: number; width: number; height: number } | null {
  const lines = gridTrackLines(doc, frame);
  const pick = (list: [number, number][], start: number, span: number): [number, number] | null => {
    const first = list[Math.max(0, Math.min(list.length - 1, start))];
    const last = list[Math.max(0, Math.min(list.length - 1, start + Math.max(1, span) - 1))];
    return first && last ? [first[0], last[1]] : null;
  };
  const x = pick(lines.columns, cell.column, cell.columnSpan ?? 1);
  const y = pick(lines.rows, cell.row, cell.rowSpan ?? 1);
  if (!x || !y) return null;
  return { x: x[0], y: y[0], width: Math.max(0, x[1] - x[0]), height: Math.max(0, y[1] - y[0]) };
}

/**
 * Puts children of a grid into the cell a point of the page is over: what
 * dragging a child onto a cell does, as in Figma. The first is pinned to that
 * cell (moved back so that its span fits); the others keep where they were
 * from it. The rest of the grid flows round them.
 */
export function placeInGrid(doc: Document, ids: readonly NodeId[], world: { x: number; y: number }): Document {
  const first = doc.nodes[ids[0] as NodeId];
  if (!isLayer(first)) return doc;
  const frame = doc.nodes[first.parentId];
  if (!isGridLayout(frame)) return doc;
  const moving = ids.filter((id) => {
    const node = doc.nodes[id];
    return isLayer(node) && node.parentId === frame.id && node.visible && node.layoutPositioning === 'AUTO';
  });
  if (moving.length === 0) return doc;
  const target = gridCellAt(doc, frame.id, world);
  const from = gridCellOf(doc, moving[0] as NodeId);
  if (!target || !from) return doc;
  const columns = gridColumns(frame).length;
  const dc = target.column - from.column;
  const dr = target.row - from.row;
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of moving) {
    const cell = gridCellOf(doc, id);
    if (!cell) continue;
    const column = Math.max(0, Math.min(columns - Math.min(columns, cell.columnSpan), cell.column + dc));
    const row = Math.max(0, cell.row + dr);
    patches[id] = { gridColumnAnchorIndex: column, gridRowAnchorIndex: row };
  }
  return patchNodes(doc, patches);
}

/** Track sizes as the layout gives them now, read in `dragGridTrack`. */
export interface GridTrackDrag {
  frameId: NodeId;
  axis: GridAxis;
  /** The edge at the end of this track (between it and the next, or the grid's far edge for the last). */
  index: number;
  /** The tracks' sizes in pixels when the drag began. */
  sizes: readonly number[];
}

/** Whether the far edge of the last track can be dragged: when the frame hugs that way, or no track shares the room. */
export function lastTrackEdgeDraggable(frame: FrameNode, axis: GridAxis): boolean {
  const hugs = axis === 'columns' ? frame.layoutSizingHorizontal === 'HUG' : frame.layoutSizingVertical === 'HUG';
  return hugs || !tracksOf(frame, axis).some((track) => track.type === 'FLEX');
}

/**
 * Drags the edge at the end of a track by `delta` pixels, as Figma does on the
 * canvas. Between two flexible tracks the edge moves the share from one to the
 * other (their `fr` add up to what they did, so the grid still stretches);
 * after a flexible track and before one that is not, the next track becomes
 * fixed at what is left of it; otherwise the track itself becomes fixed at its
 * new size. Sizes are whole pixels, or steps of `step` (Shift: 10).
 */
export function dragGridTrack(doc: Document, drag: GridTrackDrag, delta: number, step = 1): Document {
  const frame = doc.nodes[drag.frameId];
  if (!isGridLayout(frame)) return doc;
  const tracks = tracksOf(frame, drag.axis);
  const i = drag.index;
  const track = tracks[i];
  const size = drag.sizes[i];
  if (!track || size === undefined) return doc;
  const snap = (n: number): number => Math.max(0, Math.round(n / Math.max(1, step)) * Math.max(1, step));
  const nextTrack = tracks[i + 1];
  const nextSize = drag.sizes[i + 1];
  const hugs = drag.axis === 'columns' ? frame.layoutSizingHorizontal === 'HUG' : frame.layoutSizingVertical === 'HUG';
  const shares = !hugs;
  const held = (t: GridTrackSize, n: number): number => Math.max(t.min ?? 0, Math.min(t.max ?? Infinity, n));
  if (nextTrack && nextSize !== undefined && shares && track.type === 'FLEX' && nextTrack.type === 'FLEX') {
    const both = size + nextSize;
    const total = track.value + nextTrack.value;
    if (both <= 0 || total <= 0) return doc;
    const a = Math.max(0, Math.min(both, snap(size + delta)));
    const round = (n: number): number => Math.round(n * 100) / 100;
    const first = round((total * a) / both);
    tracks[i] = { ...track, value: first };
    tracks[i + 1] = { ...nextTrack, value: round(Math.max(0, total - first)) };
  } else if (nextTrack && nextSize !== undefined && shares && track.type === 'FLEX') {
    tracks[i + 1] = { ...nextTrack, type: 'FIXED', value: held(nextTrack, snap(nextSize - delta)) };
  } else {
    tracks[i] = { ...track, type: 'FIXED', value: held(track, snap(size + delta)) };
  }
  return patchNodes(doc, { [frame.id]: { [KEY[drag.axis]]: tracks } });
}

/**
 * Drags an edge of a grid child across the tracks (`hx`, `hy`: which edges,
 * -1 the start, 1 the end, 0 neither): the edge goes to the nearest track
 * line, so the child's span grows or shrinks and it is pinned to its cell. It
 * fills its span in the directions dragged, so that it covers what it spans.
 */
export function dragGridSpan(doc: Document, id: NodeId, hx: number, hy: number, world: { x: number; y: number }): Document {
  const child = doc.nodes[id];
  if (!isLayer(child)) return doc;
  const frame = doc.nodes[child.parentId];
  if (!isGridLayout(frame)) return doc;
  const cell = gridCellOf(doc, id);
  if (!cell) return doc;
  const lines = gridTrackLines(doc, frame);
  const local = toLocal(doc, frame.id, world);
  const nearest = (list: [number, number][], at: number, from: number, to: number, side: 0 | 1): number => {
    let best = from;
    for (let k = from; k <= to; k++) if (Math.abs((list[k] as [number, number])[side] - at) < Math.abs((list[best] as [number, number])[side] - at)) best = k;
    return best;
  };
  let { column, row, columnSpan, rowSpan } = cell;
  const lastColumn = column + columnSpan - 1;
  const lastRow = row + rowSpan - 1;
  if (hx > 0) columnSpan = nearest(lines.columns, local.x, column, lines.columns.length - 1, 1) - column + 1;
  if (hx < 0) {
    column = nearest(lines.columns, local.x, 0, lastColumn, 0);
    columnSpan = lastColumn - column + 1;
  }
  if (hy > 0) rowSpan = nearest(lines.rows, local.y, row, lines.rows.length - 1, 1) - row + 1;
  if (hy < 0) {
    row = nearest(lines.rows, local.y, 0, lastRow, 0);
    rowSpan = lastRow - row + 1;
  }
  let next = setGridChild(doc, [id], { column, row, columnSpan, rowSpan });
  const sizing: LayerPatch = {};
  if (hx !== 0 && child.rotation === 0) sizing.layoutSizingHorizontal = 'FILL';
  if (hy !== 0 && child.rotation === 0 && child.type !== 'LINE') sizing.layoutSizingVertical = 'FILL';
  if (Object.keys(sizing).length > 0) next = patchNodes(next, { [id]: sizing });
  return next;
}

/**
 * Moves the track at `from` to `to` (both counted before the move), as
 * dragging a track's pill on the canvas does. What is in the grid moves with
 * its tracks: every child is pinned to the cell it has now, then its start in
 * that axis follows its track. A child spanning tracks starts at the first
 * of them in the new order.
 */
export function moveGridTrack(doc: Document, frameId: NodeId, axis: GridAxis, from: number, to: number): Document {
  const frame = doc.nodes[frameId];
  if (!isGridLayout(frame)) return doc;
  const tracks = tracksOf(frame, axis);
  const n = tracks.length;
  if (from < 0 || from >= n || to < 0 || to >= n || from === to) return doc;
  const order = tracks.map((_, k) => k);
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved as number);
  const nextIndex = new Map(order.map((old, index) => [old, index]));
  const [track] = tracks.splice(from, 1);
  tracks.splice(to, 0, track as GridTrackSize);
  const patches: Record<NodeId, LayerPatch> = { [frame.id]: { [KEY[axis]]: tracks } };
  const flow = gridChildren(doc, frame);
  const { cells } = placeGridItems(
    gridColumns(frame).length,
    gridRows(frame).length,
    flow.map((node: LayerNode) => ({ column: node.gridColumnAnchorIndex, row: node.gridRowAnchorIndex, columnSpan: node.gridColumnSpan ?? 1, rowSpan: node.gridRowSpan ?? 1 })),
  );
  flow.forEach((child, k) => {
    const cell = cells[k];
    if (!cell) return;
    const start = axis === 'columns' ? cell.column : cell.row;
    const span = axis === 'columns' ? cell.columnSpan : cell.rowSpan;
    let first = Infinity;
    for (let t = start; t < start + span; t++) first = Math.min(first, nextIndex.get(t) ?? t);
    // A child in a row the grid added beyond its own (auto-placed overflow) stays where it is.
    const moved = start >= n ? start : Math.max(0, Math.min(Math.max(0, n - span), first));
    patches[child.id] = axis === 'columns' ? { gridColumnAnchorIndex: moved, gridRowAnchorIndex: cell.row } : { gridColumnAnchorIndex: cell.column, gridRowAnchorIndex: moved };
  });
  return patchNodes(doc, patches);
}
