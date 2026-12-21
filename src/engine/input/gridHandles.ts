import {
  applyToPoint,
  formatGridTrack,
  getWorldMatrix,
  gridColumns,
  gridRows,
  gridTrackLines,
  isGridLayout,
  isLayer,
  lastTrackEdgeDraggable,
  type Document,
  type FrameNode,
  type GridAxis,
  type NodeId,
  type Point,
  type Rect,
} from '../../core';
import { worldToScreen, type Viewport } from '../viewport';

/**
 * Editing the tracks of grid Auto Layout on the canvas, as in Figma. With a
 * grid (or a layer it places) selected, each track's size is shown in a pill
 * above its column or beside its row. Hovering over the pills shows a "+"
 * between the tracks and at both ends (click: a new track there) and a "×" in
 * each pill (click: remove that track). The edges between tracks can be
 * dragged to resize them (see `dragGridTrack`); Shift snaps to 10 px. A
 * pill can be dragged along its axis to move its track, and what is in it,
 * elsewhere (see `moveGridTrack`).
 * Everything here is in canvas pixels. A rotated (or flipped) frame has its
 * handles turned with it: they are laid out in the frame's own directions at
 * screen scale (`GridFrameSpace`) and then turned onto the canvas; the pointer
 * is turned back the same way for hit testing. The frame must be unlocked and
 * big enough on screen to be edited.
 */

export type GridHit =
  /** The edge at the end of a track. */
  | { kind: 'edge'; axis: GridAxis; index: number }
  /** The "+" that adds a track at `index` (0 = before the first). */
  | { kind: 'add'; axis: GridAxis; index: number }
  /** The "×" that removes a track. */
  | { kind: 'remove'; axis: GridAxis; index: number }
  /** On a track's pill (not on its "×"): dragging it moves the track. */
  | { kind: 'pill'; axis: GridAxis; index: number }
  /** Over the pills of one axis, but on no button. */
  | { kind: 'band'; axis: GridAxis };

/** What the overlay shows of a grid's handles: which grid, what the pointer is over, and whether an edge is being dragged. */
export interface GridOverlayState {
  id: NodeId;
  hot: GridHit | null;
  active: boolean;
}

export interface GridPill {
  axis: GridAxis;
  index: number;
  text: string;
  centre: Point;
  width: number;
  /** The "×" in the pill, while the pills of its axis are hovered and there is more than one track. */
  remove: Point | null;
}

export interface GridEdge {
  axis: GridAxis;
  index: number;
  from: Point;
  to: Point;
  draggable: boolean;
}

/**
 * A grid frame's own directions on the canvas: `origin` is its top-left
 * corner, `ux` and `uy` unit vectors along its x and y, `sx` and `sy` the
 * canvas pixels per unit along them, `angle` the turn of its x axis (radians).
 */
export interface GridFrameSpace {
  origin: Point;
  ux: Point;
  uy: Point;
  sx: number;
  sy: number;
  angle: number;
}

export function gridFrameSpace(doc: Document, frameId: NodeId, viewport: Viewport): GridFrameSpace {
  const matrix = getWorldMatrix(doc, frameId);
  const origin = worldToScreen(viewport, applyToPoint(matrix, { x: 0, y: 0 }));
  const ex = worldToScreen(viewport, applyToPoint(matrix, { x: 1, y: 0 }));
  const ey = worldToScreen(viewport, applyToPoint(matrix, { x: 0, y: 1 }));
  const vx = { x: ex.x - origin.x, y: ex.y - origin.y };
  const vy = { x: ey.x - origin.x, y: ey.y - origin.y };
  const sx = Math.hypot(vx.x, vx.y) || 1;
  const sy = Math.hypot(vy.x, vy.y) || 1;
  return { origin, ux: { x: vx.x / sx, y: vx.y / sx }, uy: { x: vy.x / sy, y: vy.y / sy }, sx, sy, angle: Math.atan2(vx.y, vx.x) };
}

/** A point laid out in a frame's own directions (canvas pixels from its corner) on the canvas. */
export function fromFrameSpace(space: GridFrameSpace, p: Point): Point {
  return { x: space.origin.x + p.x * space.ux.x + p.y * space.uy.x, y: space.origin.y + p.x * space.ux.y + p.y * space.uy.y };
}

/** A point of the canvas in a frame's own directions (canvas pixels from its corner). */
export function toFrameSpace(space: GridFrameSpace, q: Point): Point {
  const dx = q.x - space.origin.x;
  const dy = q.y - space.origin.y;
  return { x: dx * space.ux.x + dy * space.ux.y, y: dx * space.uy.x + dy * space.uy.y };
}

export interface GridHandleLayout {
  id: NodeId;
  /** Whether the tracks can be edited (the frame is unlocked and big enough). */
  interactive: boolean;
  /** The turn of the frame on the canvas, in radians: pills are drawn turned by it. */
  angle: number;
  /** Both edges of every track, drawn dashed. */
  lines: { from: Point; to: Point }[];
  edges: GridEdge[];
  pills: GridPill[];
  pluses: { axis: GridAxis; index: number; centre: Point }[];
  /** Where the pills of each axis are, as a band beside the frame, in the frame's own directions (`toFrameSpace`). */
  bands: Record<GridAxis, Rect>;
}

export const PILL_HEIGHT = 14;
/** The radius of a "+" button, in canvas pixels. */
export const PLUS_RADIUS = 7;
const REMOVE_WIDTH = 14;
const COLUMN_PILL_OFFSET = 12;
const ROW_PILL_GAP = 6;
const MIN_SIZE_PX = 24;
const EDGE_HIT_PX = 4;

/** The width of a pill holding `text` (fixed per character, so the canvas and hit testing agree). */
export function pillWidth(text: string, withRemove: boolean): number {
  return text.length * 6 + 10 + (withRemove ? REMOVE_WIDTH : 0);
}

/** The grid whose tracks are shown for a selection: a selected grid, or the grid a selected layer is placed by. */
export function gridFrameForSelection(doc: Document, selection: readonly NodeId[]): NodeId | null {
  if (selection.length !== 1) return null;
  const node = doc.nodes[selection[0] as NodeId];
  if (!isLayer(node)) return null;
  if (isGridLayout(node)) return node.id;
  const parent = doc.nodes[node.parentId];
  return isGridLayout(parent) && node.layoutPositioning === 'AUTO' ? parent.id : null;
}

const round = (n: number): number => Math.round(n);

/**
 * Where everything of a grid's handles is on the canvas. `state` says what is
 * hovered (the pills of an axis show their "+" and "×" while hovered) and
 * whether an edge is dragged (the tracks on both sides of it show their size
 * in pixels as well).
 */
export function gridHandleLayout(doc: Document, frameId: NodeId, viewport: Viewport, state: GridOverlayState | null = null): GridHandleLayout | null {
  const flat = flatLayout(doc, frameId, viewport, state);
  if (!flat) return null;
  const space = gridFrameSpace(doc, frameId, viewport);
  const on = (p: Point): Point => fromFrameSpace(space, p);
  return {
    ...flat,
    angle: space.angle,
    lines: flat.lines.map((line) => ({ from: on(line.from), to: on(line.to) })),
    edges: flat.edges.map((edge) => ({ ...edge, from: on(edge.from), to: on(edge.to) })),
    pills: flat.pills.map((pill) => ({ ...pill, centre: on(pill.centre), remove: pill.remove ? on(pill.remove) : null })),
    pluses: flat.pluses.map((plus) => ({ ...plus, centre: on(plus.centre) })),
  };
}

/** The handles laid out in the frame's own directions at canvas scale, its corner at 0, 0 (`GridFrameSpace`). */
function flatLayout(doc: Document, frameId: NodeId, viewport: Viewport, state: GridOverlayState | null): GridHandleLayout | null {
  const frame = doc.nodes[frameId];
  if (!isGridLayout(frame)) return null;
  const space = gridFrameSpace(doc, frameId, viewport);
  const at = (x: number, y: number): Point => ({ x: x * space.sx, y: y * space.sy });
  const lines = gridTrackLines(doc, frame);
  const columnSizes = lines.columns.map(([a, b]) => b - a);
  const rowSizes = lines.rows.map(([a, b]) => b - a);
  const top = frame.paddingTop;
  const bottom = Math.max(top, lines.rows[lines.rows.length - 1]?.[1] ?? top);
  const left = frame.paddingLeft;
  const right = Math.max(left, lines.columns[lines.columns.length - 1]?.[1] ?? left);
  const interactive = !frame.locked && Math.min(frame.width, frame.height) * viewport.zoom >= MIN_SIZE_PX && frame.sourceId === null;
  const own = state && state.id === frameId ? state : null;
  // While a pill is dragged its axis shows no buttons.
  const hotAxis = own?.hot && own.hot.kind !== 'edge' && !(own.hot.kind === 'pill' && own.active) ? own.hot.axis : null;

  const out: GridHandleLayout = { id: frameId, interactive, angle: space.angle, lines: [], edges: [], pills: [], pluses: [], bands: { columns: { x: 0, y: 0, width: 0, height: 0 }, rows: { x: 0, y: 0, width: 0, height: 0 } } };
  for (const [a, b] of lines.columns) for (const x of [a, b]) out.lines.push({ from: at(x, top), to: at(x, bottom) });
  for (const [a, b] of lines.rows) for (const y of [a, b]) out.lines.push({ from: at(left, y), to: at(right, y) });

  const sides: { axis: GridAxis; list: [number, number][]; sizes: number[]; tracks: ReturnType<typeof gridColumns> }[] = [
    { axis: 'columns', list: lines.columns, sizes: columnSizes, tracks: gridColumns(frame) },
    { axis: 'rows', list: lines.rows, sizes: rowSizes, tracks: gridRows(frame) },
  ];
  for (const { axis, list, sizes, tracks } of sides) {
    const n = list.length;
    const draggedEdge = own?.active && own.hot?.kind === 'edge' && own.hot.axis === axis ? own.hot.index : null;
    // Edges: between two tracks in the middle of the gap, and the far edge of the last.
    list.forEach(([, end], k) => {
      const next = list[k + 1];
      const pos = next ? (end + next[0]) / 2 : end;
      const draggable = interactive && (k < n - 1 || lastTrackEdgeDraggable(frame, axis));
      out.edges.push(axis === 'columns' ? { axis, index: k, from: at(pos, top), to: at(pos, bottom), draggable } : { axis, index: k, from: at(left, pos), to: at(right, pos), draggable });
    });
    // Pills.
    const hovered = interactive && hotAxis === axis;
    list.forEach(([a, b], k) => {
      const track = tracks[k] ?? { type: 'HUG' as const, value: 0 };
      let text = formatGridTrack(track);
      if (draggedEdge !== null && (k === draggedEdge || k === draggedEdge + 1) && track.type !== 'FIXED') text += ` · ${round(sizes[k] as number)}`;
      const withRemove = hovered && n > 1;
      const width = pillWidth(text, withRemove);
      const base = axis === 'columns' ? at((a + b) / 2, 0) : at(0, (a + b) / 2);
      const centre = axis === 'columns' ? { x: base.x, y: base.y - COLUMN_PILL_OFFSET } : { x: base.x - ROW_PILL_GAP - width / 2, y: base.y };
      out.pills.push({ axis, index: k, text, centre, width, remove: withRemove ? { x: centre.x + width / 2 - REMOVE_WIDTH / 2 - 1, y: centre.y } : null });
    });
    // "+" at every boundary while the pills are hovered.
    if (hovered) {
      for (let k = 0; k <= n; k++) {
        const pos = k === 0 ? (list[0]?.[0] ?? 0) : k === n ? (list[n - 1]?.[1] ?? 0) : ((list[k - 1] as [number, number])[1] + (list[k] as [number, number])[0]) / 2;
        if (axis === 'columns') {
          const p = at(pos, 0);
          out.pluses.push({ axis, index: k, centre: { x: p.x, y: p.y - COLUMN_PILL_OFFSET } });
        } else {
          const p = at(0, pos);
          out.pluses.push({ axis, index: k, centre: { x: p.x - ROW_PILL_GAP - PLUS_RADIUS, y: p.y } });
        }
      }
    }
  }
  // The bands the pills lie in.
  const corner = at(0, 0);
  const far = at(frame.width, frame.height);
  const widest = Math.max(30, ...out.pills.filter((pill) => pill.axis === 'rows').map((pill) => pill.width));
  out.bands.columns = { x: corner.x - 12, y: corner.y - COLUMN_PILL_OFFSET - PILL_HEIGHT / 2 - 6, width: far.x - corner.x + 24, height: PILL_HEIGHT + 10 };
  out.bands.rows = { x: corner.x - ROW_PILL_GAP - widest - 6, y: corner.y - 10, width: widest + ROW_PILL_GAP + 5, height: far.y - corner.y + 20 };
  return out;
}

const inRect = (p: Point, r: Rect): boolean => p.x >= r.x && p.x <= r.x + r.width && p.y >= r.y && p.y <= r.y + r.height;

/**
 * What of a selected grid's handles is under the pointer: a "×" or "+" (when
 * the pills of their axis are hovered, which they are whenever the pointer is
 * on them), the band of pills, or an edge between tracks that can be dragged.
 */
export function gridHandleAt(doc: Document, selection: readonly NodeId[], viewport: Viewport, screen: Point): { id: NodeId; hit: GridHit } | null {
  const id = gridFrameForSelection(doc, selection);
  if (!id) return null;
  const plain = flatLayout(doc, id, viewport, null);
  if (!plain || !plain.interactive) return null;
  // Everything is tested in the frame's own directions, so a rotated grid works like a straight one.
  const at = toFrameSpace(gridFrameSpace(doc, id, viewport), screen);
  for (const axis of ['columns', 'rows'] as const) {
    if (!inRect(at, plain.bands[axis])) continue;
    // Laid out as it is drawn while this band is hovered, with its buttons.
    const layout = flatLayout(doc, id, viewport, { id, hot: { kind: 'band', axis }, active: false }) as GridHandleLayout;
    for (const pill of layout.pills) {
      if (pill.axis === axis && pill.remove && Math.abs(at.x - pill.remove.x) <= REMOVE_WIDTH / 2 && Math.abs(at.y - pill.remove.y) <= PILL_HEIGHT / 2) {
        return { id, hit: { kind: 'remove', axis, index: pill.index } };
      }
    }
    for (const plus of layout.pluses) {
      if (plus.axis === axis && Math.hypot(at.x - plus.centre.x, at.y - plus.centre.y) <= PLUS_RADIUS + 1) return { id, hit: { kind: 'add', axis, index: plus.index } };
    }
    for (const pill of layout.pills) {
      if (pill.axis === axis && Math.abs(at.x - pill.centre.x) <= pill.width / 2 && Math.abs(at.y - pill.centre.y) <= PILL_HEIGHT / 2) return { id, hit: { kind: 'pill', axis, index: pill.index } };
    }
    return { id, hit: { kind: 'band', axis } };
  }
  // The edges are dragged with the grid itself selected; a selected child is dragged about instead.
  if (selection[0] !== id) return null;
  const frame = doc.nodes[id] as FrameNode;
  let best: { hit: GridHit; distance: number } | null = null;
  for (const edge of plain.edges) {
    if (!edge.draggable) continue;
    const gap = (edge.axis === 'columns' ? frame.itemSpacing : frame.counterAxisSpacing) * viewport.zoom;
    const reach = Math.max(EDGE_HIT_PX, gap / 2);
    const vertical = edge.axis === 'columns';
    const distance = vertical ? Math.abs(at.x - edge.from.x) : Math.abs(at.y - edge.from.y);
    const along = vertical ? at.y >= Math.min(edge.from.y, edge.to.y) && at.y <= Math.max(edge.from.y, edge.to.y) : at.x >= Math.min(edge.from.x, edge.to.x) && at.x <= Math.max(edge.from.x, edge.to.x);
    if (along && distance <= reach && (!best || distance < best.distance)) best = { hit: { kind: 'edge', axis: edge.axis, index: edge.index }, distance };
  }
  return best ? { id, hit: best.hit } : null;
}
