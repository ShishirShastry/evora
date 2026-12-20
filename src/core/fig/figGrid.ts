import { GRID_CHILD_ALIGNS, type Document, type FrameNode, type GridChildAlign, type GridTrackSize, type LayerNode } from '../document/schema';
import { DEFAULT_GRID_COLUMNS, DEFAULT_GRID_ROWS, gridChildren, gridColumns, gridRows, placeGridItems, type GridCell } from '../layout/grid';
import { evoraData, evoraEntry } from './figEvoraData';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * Grid Auto Layout in `.fig` files, by the fields of Figma's own schema:
 * `stackMode: GRID`; the frame's columns and rows are tracks, each with an
 * ID (`gridColumns` / `gridRows`: ID → position, in the order of their
 * positions) and a size (`gridColumnsSizing` / `gridRowsSizing`: ID → a
 * minimum and a maximum, each FIXED, FLEX or HUG with a value); the gaps are
 * `gridColumnGap` and `gridRowGap`; a child names the column and row it
 * starts in by their IDs (`gridColumnAnchor`, `gridRowAnchor`), how many it
 * covers (`gridColumnSpan`, `gridRowSpan`) and its place in its cells
 * (`gridChildHorizontalAlign`, `gridChildVerticalAlign`: AUTO, MIN, CENTER,
 * MAX). Figma's file has no count of its own: the counts are the tracks.
 *
 * Evora gives a size as one value; it is written as both minimum and
 * maximum, and read from the maximum (or the minimum when there is no
 * maximum). A child placed in order (no cell of its own) is written in the
 * cell the grid gives it, since every child in Figma's grid has one, and
 * marked so Evora places it in order again. Rows the grid adds for children
 * that do not fit are written as hugging rows, and the count Evora stored is
 * kept with them.
 */

type Fields = Record<string, unknown>;
type GuidOf = (key: string) => KiwiObject;

const placements = new WeakMap<FrameNode, { cells: Map<string, GridCell>; rows: number }>();

/** Where a grid puts each child it places, and how many rows it has. */
function placementOf(doc: Document, frame: FrameNode): { cells: Map<string, GridCell>; rows: number } {
  const known = placements.get(frame);
  if (known) return known;
  const flow = gridChildren(doc, frame);
  const placed = placeGridItems(
    gridColumns(frame).length,
    gridRows(frame).length,
    flow.map((node) => ({ column: node.gridColumnAnchorIndex, row: node.gridRowAnchorIndex, columnSpan: node.gridColumnSpan ?? 1, rowSpan: node.gridRowSpan ?? 1 })),
  );
  const cells = new Map<string, GridCell>();
  flow.forEach((node, index) => {
    const cell = placed.cells[index];
    if (cell) cells.set(node.id, cell);
  });
  const out = { cells, rows: placed.rows };
  placements.set(frame, out);
  return out;
}

const trackKey = (frame: FrameNode, axis: 'column' | 'row', index: number): string => `${frame.id}\u0000grid-${axis}-${index}`;

const sizing = (track: GridTrackSize): KiwiObject => {
  const one = { type: track.type, value: track.type === 'HUG' ? 0 : track.value };
  return { minSizing: one, maxSizing: { ...one } };
};

/** The fields of a grid frame, and Evora's own data for it. */
export function figGridFrameOut(doc: Document, frame: FrameNode, guidOf: GuidOf, position: (index: number) => string): { fields: Fields; plugin: KiwiObject[] } {
  const columns = gridColumns(frame);
  const stored = gridRows(frame);
  const { rows: rowCount } = placementOf(doc, frame);
  const rows = [...stored];
  while (rows.length < rowCount) rows.push({ type: 'HUG', value: 0 });
  const map = (axis: 'column' | 'row', tracks: readonly GridTrackSize[]): { order: KiwiObject; sizes: KiwiObject } => ({
    order: { entries: tracks.map((_, index) => ({ id: guidOf(trackKey(frame, axis, index)), position: position(index) })) },
    sizes: { entries: tracks.map((track, index) => ({ id: guidOf(trackKey(frame, axis, index)), trackSize: sizing(track) })) },
  });
  const c = map('column', columns);
  const r = map('row', rows);
  const plugin: KiwiObject[] = [];
  if (rows.length !== stored.length) plugin.push(evoraEntry('gridRowCount', stored.length));
  return {
    fields: { stackMode: 'GRID', gridColumns: c.order, gridColumnsSizing: c.sizes, gridRows: r.order, gridRowsSizing: r.sizes, gridColumnGap: frame.itemSpacing, gridRowGap: frame.counterAxisSpacing },
    plugin,
  };
}

/** The fields of a child of a grid frame, and Evora's own data for it. */
export function figGridChildOut(doc: Document, node: LayerNode, parent: FrameNode, guidOf: GuidOf): { fields: Fields; plugin: KiwiObject[] } {
  const fields: Fields = {};
  const plugin: KiwiObject[] = [];
  const cell = placementOf(doc, parent).cells.get(node.id);
  const column = node.gridColumnAnchorIndex ?? cell?.column;
  const row = node.gridRowAnchorIndex ?? cell?.row;
  if (column !== undefined) fields.gridColumnAnchor = guidOf(trackKey(parent, 'column', column));
  if (row !== undefined) fields.gridRowAnchor = guidOf(trackKey(parent, 'row', row));
  const auto: string[] = [];
  if (node.gridColumnAnchorIndex === undefined && column !== undefined) auto.push('column');
  if (node.gridRowAnchorIndex === undefined && row !== undefined) auto.push('row');
  if (auto.length > 0) plugin.push(evoraEntry('gridAutoPlaced', auto));
  fields.gridColumnSpan = Math.max(1, Math.round(node.gridColumnSpan ?? 1));
  fields.gridRowSpan = Math.max(1, Math.round(node.gridRowSpan ?? 1));
  if (node.gridChildHorizontalAlign && node.gridChildHorizontalAlign !== 'AUTO') fields.gridChildHorizontalAlign = node.gridChildHorizontalAlign;
  if (node.gridChildVerticalAlign && node.gridChildVerticalAlign !== 'AUTO') fields.gridChildVerticalAlign = node.gridChildVerticalAlign;
  // Filling its cells (not confirmed against a file from Figma): across as "grow", down as "stretch", as in a row.
  if (node.layoutSizingHorizontal === 'FILL') fields.stackChildPrimaryGrow = 1;
  if (node.layoutSizingVertical === 'FILL') fields.stackChildAlignSelf = 'STRETCH';
  return { fields, plugin };
}

// ------------------------------------------------------------------ reading

const obj = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});
const list = (value: KiwiValue | undefined): KiwiValue[] => (Array.isArray(value) ? value : []);
const num = (value: KiwiValue | undefined, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
const key = (guid: KiwiValue | undefined): string => `${num(obj(guid).sessionID)}:${num(obj(guid).localID)}`;

/** The track IDs of one axis of a grid, in order. */
function trackIds(order: KiwiValue | undefined): string[] {
  return list(obj(order).entries)
    .map(obj)
    .filter((entry) => entry.id)
    .sort((a, b) => (String(a.position ?? '') < String(b.position ?? '') ? -1 : String(a.position ?? '') > String(b.position ?? '') ? 1 : 0))
    .map((entry) => key(entry.id));
}

function trackSizes(ids: readonly string[], sizes: KiwiValue | undefined, fallback: GridTrackSize): GridTrackSize[] {
  const byId = new Map<string, KiwiObject>();
  for (const entry of list(obj(sizes).entries).map(obj)) byId.set(key(entry.id), obj(entry.trackSize));
  return ids.map((id) => {
    const size = byId.get(id);
    if (!size) return { ...fallback };
    const part = obj(size.maxSizing ?? size.minSizing);
    const type = String(part.type ?? 'FLEX');
    if (type === 'FIXED') return { type: 'FIXED', value: Math.max(0, num(part.value)) };
    if (type === 'HUG') return { type: 'HUG', value: 0 };
    return { type: 'FLEX', value: Math.max(0.01, num(part.value, 1) || 1) };
  });
}

/** A grid frame's settings, or null when the file does not say what its tracks are. */
export function figGridFrameIn(change: KiwiObject): Partial<FrameNode> | null {
  if (!change.gridColumns && !change.gridRows) return null;
  const columns = trackSizes(trackIds(change.gridColumns), change.gridColumnsSizing, DEFAULT_GRID_COLUMNS[0] as GridTrackSize);
  let rows = trackSizes(trackIds(change.gridRows), change.gridRowsSizing, DEFAULT_GRID_ROWS[0] as GridTrackSize);
  const stored = evoraData(change).gridRowCount;
  if (typeof stored === 'number' && stored >= 1 && stored < rows.length) rows = rows.slice(0, Math.round(stored));
  return {
    layoutMode: 'GRID',
    gridColumnSizes: columns.length > 0 ? columns : [...DEFAULT_GRID_COLUMNS],
    gridRowSizes: rows.length > 0 ? rows : [...DEFAULT_GRID_ROWS],
    itemSpacing: num(change.gridColumnGap),
    counterAxisSpacing: num(change.gridRowGap),
  };
}

/** What a child of a grid frame says about its cell. */
export function figGridChildIn(change: KiwiObject, parent: KiwiObject): Partial<LayerNode> {
  const out: Partial<LayerNode> = {};
  const auto = evoraData(change).gridAutoPlaced;
  const placedInOrder = Array.isArray(auto) ? auto : [];
  const columns = trackIds(parent.gridColumns);
  const rows = trackIds(parent.gridRows);
  const column = change.gridColumnAnchor ? columns.indexOf(key(change.gridColumnAnchor)) : -1;
  const row = change.gridRowAnchor ? rows.indexOf(key(change.gridRowAnchor)) : -1;
  if (column >= 0 && !placedInOrder.includes('column')) out.gridColumnAnchorIndex = column;
  if (row >= 0 && !placedInOrder.includes('row')) out.gridRowAnchorIndex = row;
  if (num(change.gridColumnSpan, 1) > 1) out.gridColumnSpan = Math.round(num(change.gridColumnSpan));
  if (num(change.gridRowSpan, 1) > 1) out.gridRowSpan = Math.round(num(change.gridRowSpan));
  const align = (value: KiwiValue | undefined): GridChildAlign | undefined => {
    const text = String(value ?? 'AUTO');
    return text !== 'AUTO' && (GRID_CHILD_ALIGNS as readonly string[]).includes(text) ? (text as GridChildAlign) : undefined;
  };
  const h = align(change.gridChildHorizontalAlign);
  const v = align(change.gridChildVerticalAlign);
  if (h) out.gridChildHorizontalAlign = h;
  if (v) out.gridChildVerticalAlign = v;
  if (num(change.stackChildPrimaryGrow) > 0) out.layoutSizingHorizontal = 'FILL';
  if (String(change.stackChildAlignSelf ?? '') === 'STRETCH') out.layoutSizingVertical = 'FILL';
  return out;
}
