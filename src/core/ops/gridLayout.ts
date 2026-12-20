import { patchNodes } from '../document/mutate';
import { isLayer, type Document, type FrameNode, type GridChildAlign, type GridTrackSize, type LayerNode, type LayerPatch, type NodeId } from '../document/schema';
import { getChildIds } from '../scene/tree';
import { gridChildren, gridColumns, gridRows, isGridLayout, placeGridItems } from '../layout/grid';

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
  const value = text.trim().toLowerCase().replace(',', '.');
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
