import { evenSpacing, type Document, type EvenSpacing, type NodeId, type Point, type Rect } from '../../core';
import { worldToScreen, type Viewport } from '../viewport';

/**
 * The handles of evenly spaced layers, as in Figma: a bar in each gap, which
 * changes the gap for all of them, and a dot on the middle of each layer,
 * which is dragged onto another one to trade places with it.
 */

export type EvenHit =
  /** The bar in a gap: `index` counts the gaps from the first column or row. */
  | { kind: 'gap'; axis: 'x' | 'y'; index: number; key: string }
  | { kind: 'dot'; id: NodeId };

export interface EvenOverlay {
  hot: EvenHit | null;
  active: boolean;
}

export interface EvenBar {
  key: string;
  axis: 'x' | 'y';
  index: number;
  /** Its middle, in canvas pixels. */
  screen: Point;
}

export const EVEN_BAR_PX = 14;
const HIT_ALONG_PX = 10;
const HIT_ACROSS_PX = 5;
export const EVEN_DOT_RADIUS_PX = 4;
const DOT_HIT_PX = 7;
/** Layers smaller than this on screen have no dots, and neither they nor their gaps handles. */
const SMALLEST_PX = 24;

const large = (spacing: EvenSpacing, viewport: Viewport): boolean => [...spacing.columns, ...spacing.lines].every(({ size }) => size * viewport.zoom >= SMALLEST_PX);

export function evenBars(spacing: EvenSpacing, viewport: Viewport): EvenBar[] {
  const out: EvenBar[] = [];
  if (!large(spacing, viewport)) return out;
  spacing.rows.forEach((row, r) =>
    row.forEach((_, c) => {
      const column = spacing.columns[c];
      const line = spacing.lines[r];
      if (!column || !line) return;
      if (spacing.gapX !== null && row[c + 1]) {
        out.push({ key: `x${c}:${r}`, axis: 'x', index: c, screen: worldToScreen(viewport, { x: column.start + column.size + spacing.gapX / 2, y: line.start + line.size / 2 }) });
      }
      if (spacing.gapY !== null && spacing.rows[r + 1]?.[c]) {
        out.push({ key: `y${r}:${c}`, axis: 'y', index: r, screen: worldToScreen(viewport, { x: column.start + column.size / 2, y: line.start + line.size + spacing.gapY / 2 }) });
      }
    }),
  );
  return out;
}

export function evenDots(spacing: EvenSpacing, viewport: Viewport): { id: NodeId; screen: Point }[] {
  if (!large(spacing, viewport)) return [];
  return spacing.rows.flat().map(({ id, box }) => ({ id, screen: worldToScreen(viewport, middleOf(box)) }));
}

export const middleOf = (box: Rect): Point => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

/** What to show for a pointer at a point of the canvas: null when the selection is not evenly spaced, or the pointer is not over it. */
export function evenAt(doc: Document, selection: readonly NodeId[], viewport: Viewport, point: Point): EvenOverlay | null {
  const spacing = evenSpacing(doc, selection);
  if (!spacing) return null;
  const boxes = spacing.rows.flat().map(({ box }) => box);
  const from = worldToScreen(viewport, { x: Math.min(...boxes.map((box) => box.x)), y: Math.min(...boxes.map((box) => box.y)) });
  const to = worldToScreen(viewport, { x: Math.max(...boxes.map((box) => box.x + box.width)), y: Math.max(...boxes.map((box) => box.y + box.height)) });
  if (point.x < from.x || point.y < from.y || point.x > to.x || point.y > to.y) return null;
  for (const { key, axis, index, screen } of evenBars(spacing, viewport)) {
    const across = Math.abs(axis === 'x' ? point.x - screen.x : point.y - screen.y);
    const along = Math.abs(axis === 'x' ? point.y - screen.y : point.x - screen.x);
    if (across <= HIT_ACROSS_PX && along <= HIT_ALONG_PX) return { hot: { kind: 'gap', axis, index, key }, active: false };
  }
  const dot = evenDots(spacing, viewport).find(({ screen }) => Math.hypot(point.x - screen.x, point.y - screen.y) <= DOT_HIT_PX);
  return { hot: dot ? { kind: 'dot', id: dot.id } : null, active: false };
}

/** The layer whose place a point of the page is nearest to. */
export function nearestPlace(spacing: EvenSpacing, world: Point): NodeId | null {
  let best: NodeId | null = null;
  let distance = Infinity;
  for (const { id, box } of spacing.rows.flat()) {
    const middle = middleOf(box);
    const d = Math.hypot(world.x - middle.x, world.y - middle.y);
    if (d < distance) [best, distance] = [id, d];
  }
  return best;
}
