import type { Document, NodeId, NodeMap } from '../document/schema';
import { topLevelIds } from '../scene/tree';
import { bands, tidyable, type TidyItem } from './layoutShortcuts';
import { clean, moveNodesBy } from './transform';

/**
 * Layers that stand evenly in a row, a column or a grid, as Tidy up leaves
 * them (Figma's smart selection): the gap can be changed for all of them at
 * once, and two of them can trade places.
 */
export interface EvenSpacing {
  /** The layers row by row, left to right. */
  rows: TidyItem[][];
  /** The gap between columns and between rows; null when there is only one. */
  gapX: number | null;
  gapY: number | null;
  /** Where each column and row starts, and how wide or high it is. */
  columns: { start: number; size: number }[];
  lines: { start: number; size: number }[];
}

/** Fewer than three have no even spacing to speak of; above so many the handles would be a thicket, and slow. */
const FEWEST = 3;
const MOST = 300;
/** Boxes this far off (page units) still count as in line. */
const SLACK = 0.51;

let last: { nodes: NodeMap; ids: readonly NodeId[]; found: EvenSpacing | null } | null = null;

/** The even spacing of the selected layers, or null when they are not evenly spaced. The last answer is kept, since it is asked for on every pointer move. */
export function evenSpacing(doc: Document, ids: readonly NodeId[]): EvenSpacing | null {
  if (ids.length < FEWEST || ids.length > MOST) return null;
  if (last && last.nodes === doc.nodes && last.ids === ids) return last.found;
  const found = find(doc, ids);
  last = { nodes: doc.nodes, ids, found };
  return found;
}

function find(doc: Document, ids: readonly NodeId[]): EvenSpacing | null {
  const items = tidyable(doc, ids).filter(({ id }) => !(doc.nodes[id] as { locked: boolean }).locked);
  if (items.length < FEWEST || items.length !== topLevelIds(doc, ids).length) return null;
  const rows = bands(items, (box) => box.y, (box) => box.height);
  const inColumn = rows.length === items.length;
  if (inColumn && bands(items, (box) => box.x, (box) => box.width).length !== 1) return null;
  for (const row of rows) row.sort((a, b) => a.box.x - b.box.x);
  const count = rows[0]?.length ?? 0;
  // Only the last row of a grid may be shorter.
  if (rows.some((row, i) => (i < rows.length - 1 ? row.length !== count : row.length > count))) return null;

  const track = (boxes: readonly TidyItem[], start: 'x' | 'y', size: 'width' | 'height'): { start: number; size: number } => {
    const from = Math.min(...boxes.map(({ box }) => box[start]));
    return { start: from, size: Math.max(...boxes.map(({ box }) => box[start] + box[size])) - from };
  };
  const columns = Array.from({ length: count }, (_, c) => track(rows.flatMap((row) => (row[c] ? [row[c]] : [])), 'x', 'width'));
  const lines = rows.map((row) => track(row, 'y', 'height'));
  // In a grid every layer starts where its column and row do.
  if (count > 1 && rows.length > 1 && rows.some((row, r) => row.some(({ box }, c) => Math.abs(box.x - (columns[c]?.start ?? 0)) > SLACK || Math.abs(box.y - (lines[r]?.start ?? 0)) > SLACK))) return null;
  const gapX = evenGap(columns);
  const gapY = evenGap(lines);
  return gapX === undefined || gapY === undefined ? null : { rows, gapX, gapY, columns, lines };
}

/** The gap between tracks: null when there is one track, undefined when the gaps differ or the tracks overlap. */
function evenGap(tracks: readonly { start: number; size: number }[]): number | null | undefined {
  const gaps = tracks.slice(1).map((track, i) => track.start - (tracks[i] as { start: number; size: number }).start - (tracks[i] as { start: number; size: number }).size);
  const first = gaps[0];
  if (first === undefined) return null;
  return gaps.some((gap) => gap < -SLACK || Math.abs(gap - first) > SLACK) ? undefined : clean(first);
}

/** Puts the layers in the places of an even arrangement, from its top-left corner on. A layer keeps how far it stands off the start of its row or column. */
function arrange(doc: Document, spacing: EvenSpacing, rows: readonly (readonly TidyItem[])[], gapX: number, gapY: number): Document {
  const { columns, lines } = spacing;
  const offset = new Map<NodeId, { x: number; y: number }>();
  spacing.rows.forEach((row, r) =>
    row.forEach(({ id, box }, c) => offset.set(id, { x: box.x - (columns[c]?.start ?? 0), y: box.y - (lines[r]?.start ?? 0) })),
  );
  const widths = columns.map((_, c) => Math.max(...rows.flatMap((row) => (row[c] ? [row[c].box.width + (offset.get(row[c].id)?.x ?? 0)] : []))));
  let next = doc;
  let y = lines[0]?.start ?? 0;
  for (const row of rows) {
    let x = columns[0]?.start ?? 0;
    row.forEach(({ id, box }, c) => {
      const off = offset.get(id) as { x: number; y: number };
      const dx = clean(x + off.x - box.x);
      const dy = clean(y + off.y - box.y);
      if (dx !== 0 || dy !== 0) next = moveNodesBy(next, [id], dx, dy);
      x += (widths[c] ?? 0) + gapX;
    });
    y += Math.max(...row.map(({ id, box }) => box.height + (offset.get(id)?.y ?? 0))) + gapY;
  }
  return next;
}

/** Changes the gap between the columns (`x`) or rows (`y`) of evenly spaced layers. The first column and row stay where they are. */
export function setEvenGap(doc: Document, ids: readonly NodeId[], axis: 'x' | 'y', gap: number): Document {
  const spacing = evenSpacing(doc, ids);
  if (!spacing || (axis === 'x' ? spacing.gapX : spacing.gapY) === null) return doc;
  const value = Math.max(0, gap);
  return arrange(doc, spacing, spacing.rows, axis === 'x' ? value : (spacing.gapX ?? 0), axis === 'y' ? value : (spacing.gapY ?? 0));
}

/** Makes two of evenly spaced layers trade places; the gaps stay as they are, also when the two differ in size. */
export function swapEvenly(doc: Document, ids: readonly NodeId[], a: NodeId, b: NodeId): Document {
  const spacing = evenSpacing(doc, ids);
  if (!spacing || a === b) return doc;
  const all = spacing.rows.flat();
  const first = all.find(({ id }) => id === a);
  const second = all.find(({ id }) => id === b);
  if (!first || !second) return doc;
  const rows = spacing.rows.map((row) => row.map((item) => (item === first ? second : item === second ? first : item)));
  return arrange(doc, spacing, rows, spacing.gapX ?? 0, spacing.gapY ?? 0);
}
