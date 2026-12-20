import { patchNodes } from '../document/mutate';
import { isLayer, type Document, type FrameNode, type GridChildAlign, type GridTrackSize, type LayerNode, type LayerPatch, type NodeId } from '../document/schema';
import { clean, resizeFromTopLeft, setLayerBox } from '../ops/transform';
import { getChildIds } from '../scene/tree';
import { layoutText, type TextMeasurer } from '../text/layout';
import { clampSize } from './flow';

/**
 * Grid Auto Layout (layoutMode GRID), as Figma's grid flow: the frame's
 * children sit in the cells of columns and rows. A track (a column or a row)
 * is fixed, flexible (a share of what is left, as CSS `fr`) or hugs what is in
 * it. Children are placed in order, left to right and top to bottom, in the
 * first free cells, unless they name a cell; they may cover several columns
 * and rows. Rows are added (hugging) when there are more children than cells.
 * A child that fills takes the whole of its cells; any other keeps its size and
 * sits in its cells by its own alignment. The gap between columns is the
 * frame's `itemSpacing`, between rows its `counterAxisSpacing`.
 *
 * Like the row and column layout this is worked out after every change and the
 * result is stored: `applyAutoLayout` runs `layoutGridFrame` for each grid frame.
 * A hugging grid treats flexible tracks as hugging, since there is no room to
 * share.
 */

export const DEFAULT_GRID_COLUMNS: readonly GridTrackSize[] = [
  { type: 'FLEX', value: 1 },
  { type: 'FLEX', value: 1 },
];
export const DEFAULT_GRID_ROWS: readonly GridTrackSize[] = [
  { type: 'HUG', value: 0 },
  { type: 'HUG', value: 0 },
];

const EPSILON = 0.0005;

/** Whether a node is a frame that lays out its children in a grid. */
export function isGridLayout(node: unknown): node is FrameNode {
  return isLayer(node as LayerNode | undefined) && (node as LayerNode).type === 'FRAME' && (node as FrameNode).layoutMode === 'GRID';
}

/** A grid frame's columns, its stored ones or the default. */
export function gridColumns(frame: FrameNode): readonly GridTrackSize[] {
  return frame.gridColumnSizes && frame.gridColumnSizes.length > 0 ? frame.gridColumnSizes : DEFAULT_GRID_COLUMNS;
}

/** A grid frame's rows as stored (or the default), before rows are added for children that do not fit. */
export function gridRows(frame: FrameNode): readonly GridTrackSize[] {
  return frame.gridRowSizes && frame.gridRowSizes.length > 0 ? frame.gridRowSizes : DEFAULT_GRID_ROWS;
}

/** What a child asks of the grid: a cell, or none (placed in order), and how many tracks it covers. */
export interface GridRequest {
  column?: number;
  row?: number;
  columnSpan: number;
  rowSpan: number;
}

/** The cells a child is given. */
export interface GridCell {
  column: number;
  row: number;
  columnSpan: number;
  rowSpan: number;
}

/**
 * Gives each child its cells. Children that name both a column and a row are
 * put there first (they may overlap, as in Figma while dragging); then the
 * others, in order, in the first free cells from where the last one went
 * (CSS's "sparse" auto-placement), respecting a column or a row that one of
 * them names. Spans are cut to the number of columns. Rows are added as needed.
 * Returns the cells and how many rows the grid has.
 */
export function placeGridItems(columnCount: number, rowCount: number, requests: readonly GridRequest[]): { cells: GridCell[]; rows: number } {
  const columns = Math.max(1, columnCount);
  const taken: boolean[][] = [];
  const isFree = (row: number, column: number, rowSpan: number, columnSpan: number): boolean => {
    for (let r = row; r < row + rowSpan; r++) for (let c = column; c < column + columnSpan; c++) if (taken[r]?.[c]) return false;
    return true;
  };
  const take = (cell: GridCell): void => {
    for (let r = cell.row; r < cell.row + cell.rowSpan; r++) {
      const line = (taken[r] ??= []);
      for (let c = cell.column; c < cell.column + cell.columnSpan; c++) line[c] = true;
    }
  };
  const cells: (GridCell | undefined)[] = requests.map(() => undefined);
  const spanOf = (request: GridRequest): { columnSpan: number; rowSpan: number } => ({
    columnSpan: Math.max(1, Math.min(columns, Math.floor(request.columnSpan) || 1)),
    rowSpan: Math.max(1, Math.floor(request.rowSpan) || 1),
  });
  requests.forEach((request, index) => {
    if (request.column === undefined || request.row === undefined) return;
    const { columnSpan, rowSpan } = spanOf(request);
    const cell = { column: Math.max(0, Math.min(columns - columnSpan, request.column)), row: Math.max(0, request.row), columnSpan, rowSpan };
    take(cell);
    cells[index] = cell;
  });
  let cursorRow = 0;
  let cursorColumn = 0;
  requests.forEach((request, index) => {
    if (cells[index]) return;
    const { columnSpan, rowSpan } = spanOf(request);
    const fixedColumn = request.column !== undefined ? Math.max(0, Math.min(columns - columnSpan, request.column)) : undefined;
    const fixedRow = request.row;
    // Rows are searched from the cursor on, or only the row asked for.
    let row = fixedRow ?? cursorRow;
    let column = fixedRow !== undefined ? 0 : cursorColumn;
    for (let guard = 0; guard < 100000; guard++) {
      if (fixedColumn !== undefined) column = Math.max(column, fixedColumn);
      const fits = column + columnSpan <= columns && (fixedColumn === undefined || column === fixedColumn);
      if (fits && isFree(row, column, rowSpan, columnSpan)) break;
      column++;
      if (column + columnSpan > columns || (fixedColumn !== undefined && column > fixedColumn)) {
        if (fixedRow !== undefined) {
          // The row asked for is full: the child goes in its first column regardless, overlapping.
          column = fixedColumn ?? 0;
          break;
        }
        row++;
        column = 0;
      }
    }
    const cell = { column, row, columnSpan, rowSpan };
    take(cell);
    cells[index] = cell;
    if (fixedRow === undefined) {
      cursorRow = row;
      cursorColumn = column + columnSpan;
    }
  });
  const placed = cells as GridCell[];
  const rows = Math.max(rowCount, ...placed.map((cell) => cell.row + cell.rowSpan));
  return { cells: placed, rows };
}

/** One child as seen by a run of tracks: where it starts, how many tracks it covers and the size it needs. */
export interface TrackItem {
  start: number;
  span: number;
  size: number;
}

/**
 * The size of each track. Fixed tracks are their value. Hugging tracks are as
 * big as the largest child that covers only them; a child covering several
 * tracks that needs more than they give hands what is missing to the hugging
 * ones among them in equal parts. Flexible tracks share what is left of
 * `available` in proportion to their values; with `available` null (the frame
 * hugs) they hug. A track's own `min` and `max` hold it between them: a
 * flexible track held back by one gives what it cannot take to the other
 * flexible tracks (CSS `minmax(min, Nfr)`).
 */
export function resolveTracks(tracks: readonly GridTrackSize[], available: number | null, gap: number, items: readonly TrackItem[]): number[] {
  const hugs = (track: GridTrackSize): boolean => track.type === 'HUG' || (track.type === 'FLEX' && available === null);
  const limit = (index: number, size: number): number => {
    const track = tracks[index] as GridTrackSize;
    return clampSize(size, track.min ?? 0, track.max ?? Infinity);
  };
  const sizes = tracks.map((track, index) => (track.type === 'FIXED' ? limit(index, Math.max(0, track.value)) : 0));
  for (const item of items) {
    if (item.span !== 1) continue;
    const track = tracks[item.start];
    if (track && hugs(track)) sizes[item.start] = Math.max(sizes[item.start] as number, item.size);
  }
  tracks.forEach((track, index) => {
    if (hugs(track)) sizes[index] = limit(index, sizes[index] as number);
  });
  for (const item of items) {
    if (item.span === 1) continue;
    const covered = tracks.slice(item.start, item.start + item.span).map((_, k) => item.start + k);
    // What is missing goes to the hugging tracks in equal parts; one that reaches its maximum hands the rest on.
    let growable = covered.filter((index) => hugs(tracks[index] as GridTrackSize) && sizes[index] as number < (tracks[index]?.max ?? Infinity));
    for (let round = 0; round <= covered.length && growable.length > 0; round++) {
      const room = covered.reduce((sum, index) => sum + (sizes[index] as number), 0) + gap * (covered.length - 1);
      if (item.size - room < EPSILON) break;
      const share = (item.size - room) / growable.length;
      for (const index of growable) sizes[index] = limit(index, (sizes[index] as number) + share);
      growable = growable.filter((index) => (sizes[index] as number) < (tracks[index]?.max ?? Infinity) - EPSILON);
    }
  }
  if (available !== null) {
    const flexible = tracks.map((track, index) => (track.type === 'FLEX' ? index : -1)).filter((index) => index >= 0);
    if (flexible.length > 0) {
      const used = sizes.reduce((sum, size, index) => sum + (tracks[index]?.type === 'FLEX' ? 0 : size), 0);
      let free = Math.max(0, available - used - gap * Math.max(0, tracks.length - 1));
      // Shares are handed out; tracks that their limits hold back are frozen at the limit and the rest shared again.
      let open = flexible;
      for (let round = 0; round <= flexible.length && open.length > 0; round++) {
        const shares = open.reduce((sum, index) => sum + Math.max(0, (tracks[index] as GridTrackSize).value), 0);
        const frozen: number[] = [];
        for (const index of open) {
          const share = shares > 0 ? (free * Math.max(0, (tracks[index] as GridTrackSize).value)) / shares : 0;
          const held = limit(index, share);
          sizes[index] = share;
          if (Math.abs(held - share) >= EPSILON) frozen.push(index);
        }
        if (frozen.length === 0) break;
        for (const index of frozen) {
          sizes[index] = limit(index, sizes[index] as number);
          free = Math.max(0, free - (sizes[index] as number));
        }
        open = open.filter((index) => !frozen.includes(index));
      }
    }
  }
  return sizes;
}

/** Where each track starts, from 0, with `gap` between them. */
export function trackOffsets(sizes: readonly number[], gap: number): number[] {
  const offsets: number[] = [];
  let cursor = 0;
  for (const size of sizes) {
    offsets.push(cursor);
    cursor += size + gap;
  }
  return offsets;
}

/** The room a run of tracks takes. */
export function tracksExtent(sizes: readonly number[], gap: number): number {
  return sizes.reduce((sum, size) => sum + size, 0) + (sizes.length > 1 ? gap * (sizes.length - 1) : 0);
}

/** The children a grid places, in order (reversed with the frame's order), without hidden and absolute ones. */
export function gridChildren(doc: Document, frame: FrameNode): LayerNode[] {
  const children: LayerNode[] = [];
  for (const id of getChildIds(doc, frame.id)) {
    const child = doc.nodes[id];
    if (isLayer(child) && child.visible && child.layoutPositioning === 'AUTO' && child.type !== 'SLICE') children.push(child);
  }
  return frame.itemsReversed ? children.reverse() : children;
}

/** What a grid frame works out: track sizes, each child's cells and the frame's own size. */
export interface GridLayoutGeometry {
  columns: number[];
  rows: number[];
  cells: Map<NodeId, GridCell>;
  width: number;
  height: number;
}

function offsetIn(align: GridChildAlign | undefined, room: number, size: number): number {
  if (align === 'CENTER') return (room - size) / 2;
  if (align === 'MAX') return room - size;
  return 0;
}

function limitsOf(node: LayerNode, axis: 'x' | 'y'): { min: number; max: number } {
  const min = axis === 'x' ? node.minWidth : node.minHeight;
  const max = axis === 'x' ? node.maxWidth : node.maxHeight;
  return { min: min ?? 0, max: max ?? Infinity };
}

interface Solved extends GridLayoutGeometry {
  boxes: Map<NodeId, { x: number; y: number; width: number; height: number }>;
}

function solveGrid(doc: Document, frame: FrameNode, measurer: TextMeasurer): Solved {
  const flow = gridChildren(doc, frame);
  const columnTracks = gridColumns(frame);
  const placed = placeGridItems(
    columnTracks.length,
    gridRows(frame).length,
    flow.map((child) => ({ column: child.gridColumnAnchorIndex, row: child.gridRowAnchorIndex, columnSpan: child.gridColumnSpan ?? 1, rowSpan: child.gridRowSpan ?? 1 })),
  );
  const rowTracks = [...gridRows(frame)];
  while (rowTracks.length < placed.rows) rowTracks.push({ type: 'HUG', value: 0 });
  const columnGap = frame.itemSpacing;
  const rowGap = frame.counterAxisSpacing;
  const turned = (child: LayerNode): boolean => child.rotation !== 0;
  const fillsX = (child: LayerNode): boolean => child.layoutSizingHorizontal === 'FILL' && !turned(child);
  const fillsY = (child: LayerNode): boolean => child.layoutSizingVertical === 'FILL' && !turned(child) && child.type !== 'LINE';

  // Widths: the columns, then the frame, then each child.
  const frameX = limitsOf(frame, 'x');
  const hugX = frame.layoutSizingHorizontal === 'HUG';
  const innerWidth = hugX ? null : Math.max(0, clampSize(frame.width, frameX.min, frameX.max) - frame.paddingLeft - frame.paddingRight);
  const columns = resolveTracks(
    columnTracks,
    innerWidth,
    columnGap,
    flow.map((child, index) => {
      const cell = placed.cells[index] as GridCell;
      return { start: cell.column, span: cell.columnSpan, size: fillsX(child) ? limitsOf(child, 'x').min : clampSize(child.width, limitsOf(child, 'x').min, limitsOf(child, 'x').max) };
    }),
  );
  const width = hugX ? clampSize(tracksExtent(columns, columnGap) + frame.paddingLeft + frame.paddingRight, frameX.min, frameX.max) : clampSize(frame.width, frameX.min, frameX.max);
  const columnStarts = trackOffsets(columns, columnGap);
  const areaWidth = (cell: GridCell): number => tracksExtent(columns.slice(cell.column, cell.column + cell.columnSpan), columnGap);
  const widths = flow.map((child, index) => {
    const { min, max } = limitsOf(child, 'x');
    return fillsX(child) ? Math.max(1, clampSize(areaWidth(placed.cells[index] as GridCell), min, max)) : clampSize(child.width, min, max);
  });

  // Heights: a text that wraps is measured at its new width first.
  const naturalHeights = flow.map((child, index) => {
    const w = widths[index] as number;
    const { min, max } = limitsOf(child, 'y');
    if (child.type === 'TEXT' && child.textAutoResize === 'HEIGHT' && !turned(child) && Math.abs(w - child.width) >= EPSILON) {
      return clampSize(Math.max(1, layoutText({ ...child, width: clean(w) }, measurer).height), min, max);
    }
    return clampSize(child.height, min, max);
  });
  const frameY = limitsOf(frame, 'y');
  const hugY = frame.layoutSizingVertical === 'HUG';
  const innerHeight = hugY ? null : Math.max(0, clampSize(frame.height, frameY.min, frameY.max) - frame.paddingTop - frame.paddingBottom);
  const rows = resolveTracks(
    rowTracks,
    innerHeight,
    rowGap,
    flow.map((child, index) => {
      const cell = placed.cells[index] as GridCell;
      return { start: cell.row, span: cell.rowSpan, size: fillsY(child) ? limitsOf(child, 'y').min : (naturalHeights[index] as number) };
    }),
  );
  const height = hugY ? clampSize(tracksExtent(rows, rowGap) + frame.paddingTop + frame.paddingBottom, frameY.min, frameY.max) : clampSize(frame.height, frameY.min, frameY.max);
  const rowStarts = trackOffsets(rows, rowGap);
  const areaHeight = (cell: GridCell): number => tracksExtent(rows.slice(cell.row, cell.row + cell.rowSpan), rowGap);

  const boxes = new Map<NodeId, { x: number; y: number; width: number; height: number }>();
  const cells = new Map<NodeId, GridCell>();
  flow.forEach((child, index) => {
    const cell = placed.cells[index] as GridCell;
    cells.set(child.id, cell);
    const { min, max } = limitsOf(child, 'y');
    const w = widths[index] as number;
    const h = fillsY(child) ? Math.max(1, clampSize(areaHeight(cell), min, max)) : (naturalHeights[index] as number);
    // A rotated child is placed by the box round it, and turns about its middle.
    const r = (child.rotation * Math.PI) / 180;
    const roomW = turned(child) ? w * Math.abs(Math.cos(r)) + h * Math.abs(Math.sin(r)) : w;
    const roomH = turned(child) ? w * Math.abs(Math.sin(r)) + h * Math.abs(Math.cos(r)) : h;
    const left = frame.paddingLeft + (columnStarts[cell.column] as number) + offsetIn(child.gridChildHorizontalAlign, areaWidth(cell), roomW);
    const top = frame.paddingTop + (rowStarts[cell.row] as number) + offsetIn(child.gridChildVerticalAlign, areaHeight(cell), roomH);
    boxes.set(child.id, { x: left + (roomW - w) / 2, y: top + (roomH - h) / 2, width: w, height: h });
  });
  return { columns, rows, cells, width, height, boxes };
}

/** The tracks and cells of a grid frame as they are laid out now (for the canvas and the panel). */
export function gridGeometry(doc: Document, frame: FrameNode, measurer: TextMeasurer): GridLayoutGeometry {
  const { columns, rows, cells, width, height } = solveGrid(doc, frame, measurer);
  return { columns, rows, cells, width, height };
}

/**
 * Lays out one grid frame: its own size where it hugs, and each child's place
 * and size. Children that are frames themselves follow through `setLayerBox`
 * (constraints, or their own layout on the next pass). Returns the same
 * document when everything is already in order.
 */
export function layoutGridFrame(doc: Document, frameId: NodeId, measurer: TextMeasurer): Document {
  const frame = doc.nodes[frameId];
  if (!isGridLayout(frame)) return doc;
  const solved = solveGrid(doc, frame, measurer);
  const differs = (a: number, b: number): boolean => Math.abs(a - b) >= EPSILON;
  let next = doc;
  if (differs(frame.width, solved.width) || differs(frame.height, solved.height)) {
    const kept = resizeFromTopLeft(frame, clean(solved.width), clean(solved.height));
    next = setLayerBox(next, frameId, { x: kept.x, y: kept.y, width: kept.width, height: kept.height });
  }
  const moves: Record<NodeId, LayerPatch> = {};
  for (const [id, box] of solved.boxes) {
    const child = next.nodes[id];
    if (!isLayer(child)) continue;
    const sized = differs(child.width, box.width) || differs(child.height, box.height);
    const moved = differs(child.x, box.x) || differs(child.y, box.y);
    if (sized) next = setLayerBox(next, id, { x: clean(box.x), y: clean(box.y), width: clean(box.width), height: clean(box.height) });
    else if (moved) moves[id] = { x: clean(box.x), y: clean(box.y) };
  }
  if (Object.keys(moves).length > 0) next = patchNodes(next, moves);
  return next;
}
