import { GRID_CHILD_ALIGNS, GRID_TRACK_TYPES, TEXT_TRUNCATIONS, type GridChildAlign, type GridTrackSize, type LayerNode, type TextTruncation } from './schema';

/** A grid's list of tracks, or undefined when it is missing or damaged (at most 100 tracks are kept). */
function gridTracks(raw: unknown): GridTrackSize[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const tracks: GridTrackSize[] = [];
  for (const item of raw.slice(0, 100)) {
    if (typeof item !== 'object' || item === null) continue;
    const { type, value } = item as { type?: unknown; value?: unknown };
    if (!(GRID_TRACK_TYPES as readonly unknown[]).includes(type)) continue;
    const v = typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(100000, value)) : type === 'FIXED' ? 100 : 1;
    const track: GridTrackSize = { type: type as GridTrackSize['type'], value: v };
    // Optional limits (pixels); a damaged one is dropped, and a maximum below the minimum is raised to it.
    const limit = (n: unknown): number | undefined => (typeof n === 'number' && Number.isFinite(n) && n >= 0 ? Math.min(100000, n) : undefined);
    const min = limit((item as { min?: unknown }).min);
    const max = limit((item as { max?: unknown }).max);
    if (min !== undefined && min > 0) track.min = min;
    if (max !== undefined) track.max = Math.max(max, track.min ?? 0);
    tracks.push(track);
  }
  return tracks.length > 0 ? tracks : undefined;
}

/** Copies the grid placement fields of a layer that are present and sound. */
function gridChild(layer: LayerNode, raw: Record<string, unknown>): void {
  const index = (value: unknown, min: number): number | undefined => (typeof value === 'number' && Number.isFinite(value) && value >= min ? Math.min(1000, Math.floor(value)) : undefined);
  const column = index(raw.gridColumnAnchorIndex, 0);
  const row = index(raw.gridRowAnchorIndex, 0);
  const columnSpan = index(raw.gridColumnSpan, 2);
  const rowSpan = index(raw.gridRowSpan, 2);
  if (column !== undefined) layer.gridColumnAnchorIndex = column;
  if (row !== undefined) layer.gridRowAnchorIndex = row;
  if (columnSpan !== undefined) layer.gridColumnSpan = columnSpan;
  if (rowSpan !== undefined) layer.gridRowSpan = rowSpan;
  for (const key of ['gridChildHorizontalAlign', 'gridChildVerticalAlign'] as const) {
    const value = raw[key];
    if (typeof value === 'string' && value !== 'AUTO' && (GRID_CHILD_ALIGNS as readonly string[]).includes(value)) layer[key] = value as GridChildAlign;
  }
}

/**
 * The optional Auto Layout and text-fitting fields added without a schema
 * version bump (see DOCUMENT_SCHEMA.md §5.7). Each is left out of a layer
 * while it has its default, so that files that do not use them are byte for
 * byte what they were; a value that is damaged is dropped, which is the default.
 */
export function normalizeLayoutExtras(layer: LayerNode, raw: Record<string, unknown>): void {
  // Any layer: the aspect-ratio lock beside W and H.
  if (raw.constrainProportions === true) layer.constrainProportions = true;
  else delete layer.constrainProportions;
  gridChild(layer, raw);
  if (layer.type === 'FRAME') {
    const columns = gridTracks(raw.gridColumnSizes);
    const rows = gridTracks(raw.gridRowSizes);
    if (columns) layer.gridColumnSizes = columns;
    if (rows) layer.gridRowSizes = rows;
    if (raw.strokesIncludedInLayout === true) layer.strokesIncludedInLayout = true;
    if (raw.itemReverseZIndex === true) layer.itemReverseZIndex = true;
  } else if (layer.type === 'TEXT') {
    const truncation = raw.textTruncation;
    if (typeof truncation === 'string' && truncation !== 'DISABLED' && (TEXT_TRUNCATIONS as readonly string[]).includes(truncation)) layer.textTruncation = truncation as TextTruncation;
    const lines = raw.maxLines;
    if (typeof lines === 'number' && Number.isFinite(lines) && lines >= 1) layer.maxLines = Math.min(10000, Math.round(lines));
  }
}
