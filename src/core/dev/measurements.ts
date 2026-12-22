import { patchNodes } from '../document/mutate';
import { isLayer, isPage, type Document, type Measurement, type MeasurementEnd, type MeasurementSide, type NodeId } from '../document/schema';
import type { Point, Rect } from '../math/geometry';
import { createId } from '../ids';
import { getPageIdOf, getWorldBounds } from '../scene/tree';

/**
 * Measurements kept in the file, as Figma's Dev Mode has them (Shift+M):
 * the distance between an edge of one layer and the parallel edge of
 * another (or of the same layer: its width or height), kept on the page,
 * always worked out from where the layers are now, and shown on the canvas
 * and in Inspect. The line can be moved off the middle (`offset`) and can
 * show a text of its own in place of the number (`freeText`).
 */

/** Whether an edge is upright (left or right): such edges are measured across, along x. */
export const isUprightSide = (side: MeasurementSide): boolean => side === 'LEFT' || side === 'RIGHT';

/** Where an edge of a box is: an x for left and right, a y for top and bottom. */
export function edgePosition(box: Rect, side: MeasurementSide): number {
  if (side === 'LEFT') return box.x;
  if (side === 'RIGHT') return box.x + box.width;
  if (side === 'TOP') return box.y;
  return box.y + box.height;
}

/** A measurement as drawn: the line between the two edges, its length, its label, and the dashed lines that carry each edge to it. */
export interface MeasurementGeometry {
  measurement: Measurement;
  /** X when the distance is along x (between upright edges), Y when along y. */
  axis: 'X' | 'Y';
  from: Point;
  to: Point;
  /** The distance, in page pixels. */
  value: number;
  /** What is written on it: its own text, or the distance. */
  label: string;
  /** Where the line is in the middle: where the label goes. */
  middle: Point;
  /** Lines from an edge to the measurement line, where the line is beyond the edge's ends. */
  extensions: { from: Point; to: Point }[];
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** The distance as it is written: whole pixels without decimals, otherwise up to two. */
export function measurementValueText(value: number): string {
  return String(round(value));
}

/** The middle of where two spans overlap, or between their middles when they do not. */
function across(a0: number, a1: number, b0: number, b1: number): number {
  const lo = Math.max(a0, b0);
  const hi = Math.min(a1, b1);
  return lo <= hi ? (lo + hi) / 2 : ((a0 + a1) / 2 + (b0 + b1) / 2) / 2;
}

/**
 * What a measurement's `offset` counts from, across its edges, and the place
 * and half length there of the edge it starts on: from these a file that
 * keeps the line's place by that edge (Figma's) is written and read. Null
 * when a layer is gone.
 */
export function measurementPlace(doc: Document, { start, end }: Pick<Measurement, 'start' | 'end'>): { middle: number; edgeMiddle: number; edgeHalf: number } | null {
  if (!isLayer(doc.nodes[start.nodeId]) || !isLayer(doc.nodes[end.nodeId])) return null;
  const a = getWorldBounds(doc, start.nodeId);
  const b = getWorldBounds(doc, end.nodeId);
  if (isUprightSide(start.side)) return { middle: across(a.y, a.y + a.height, b.y, b.y + b.height), edgeMiddle: a.y + a.height / 2, edgeHalf: a.height / 2 };
  return { middle: across(a.x, a.x + a.width, b.x, b.x + b.width), edgeMiddle: a.x + a.width / 2, edgeHalf: a.width / 2 };
}

/** The line, distance and label of a measurement, from where its layers are now. Null when a layer is gone or the edges are not parallel. */
export function measurementGeometry(doc: Document, measurement: Measurement): MeasurementGeometry | null {
  const { start, end } = measurement;
  if (!isLayer(doc.nodes[start.nodeId]) || !isLayer(doc.nodes[end.nodeId])) return null;
  if (isUprightSide(start.side) !== isUprightSide(end.side)) return null;
  const a = getWorldBounds(doc, start.nodeId);
  const b = getWorldBounds(doc, end.nodeId);
  const p = edgePosition(a, start.side);
  const q = edgePosition(b, end.side);
  const value = Math.abs(q - p);
  const extensions: { from: Point; to: Point }[] = [];
  let from: Point;
  let to: Point;
  let axis: 'X' | 'Y';
  if (isUprightSide(start.side)) {
    axis = 'X';
    const y = across(a.y, a.y + a.height, b.y, b.y + b.height) + measurement.offset;
    from = { x: p, y };
    to = { x: q, y };
    for (const [box, x] of [
      [a, p],
      [b, q],
    ] as const) {
      if (y < box.y) extensions.push({ from: { x, y: box.y }, to: { x, y } });
      else if (y > box.y + box.height) extensions.push({ from: { x, y: box.y + box.height }, to: { x, y } });
    }
  } else {
    axis = 'Y';
    const x = across(a.x, a.x + a.width, b.x, b.x + b.width) + measurement.offset;
    from = { x, y: p };
    to = { x, y: q };
    for (const [box, y] of [
      [a, p],
      [b, q],
    ] as const) {
      if (x < box.x) extensions.push({ from: { x: box.x, y }, to: { x, y } });
      else if (x > box.x + box.width) extensions.push({ from: { x: box.x + box.width, y }, to: { x, y } });
    }
  }
  const label = measurement.freeText?.trim() ? measurement.freeText : measurementValueText(value);
  return { measurement, axis, from, to, value: round(value), label, middle: { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, extensions };
}

/** The measurements kept on a page, as drawn; those whose layers are gone are left out. */
export function measurementsOn(doc: Document, pageId: NodeId): MeasurementGeometry[] {
  const page = doc.nodes[pageId];
  if (!isPage(page)) return [];
  const out: MeasurementGeometry[] = [];
  for (const measurement of page.measurements ?? []) {
    const geometry = measurementGeometry(doc, measurement);
    if (geometry) out.push(geometry);
  }
  return out;
}

/** The measurements on a layer's page that start or end on it: what Inspect lists for it. */
export function measurementsOf(doc: Document, layerId: NodeId): MeasurementGeometry[] {
  const pageId = getPageIdOf(doc, layerId);
  if (!pageId) return [];
  return measurementsOn(doc, pageId).filter(({ measurement }) => measurement.start.nodeId === layerId || measurement.end.nodeId === layerId);
}

/** The edge of a layer nearest to a point on the page; with `axis`, only its upright (X) or level (Y) edges. */
export function nearestSide(doc: Document, layerId: NodeId, point: Point, axis?: 'X' | 'Y'): MeasurementSide {
  const box = getWorldBounds(doc, layerId);
  const sides: MeasurementSide[] = axis === 'X' ? ['LEFT', 'RIGHT'] : axis === 'Y' ? ['TOP', 'BOTTOM'] : ['LEFT', 'RIGHT', 'TOP', 'BOTTOM'];
  let best: MeasurementSide = sides[0] as MeasurementSide;
  let distance = Infinity;
  for (const side of sides) {
    const d = Math.abs((isUprightSide(side) ? point.x : point.y) - edgePosition(box, side));
    if (d < distance) {
      distance = d;
      best = side;
    }
  }
  return best;
}

/** The measurement whose line or label is under a point on the page, within `tolerance` page pixels; the one drawn last first. */
export function measurementAt(doc: Document, pageId: NodeId, point: Point, tolerance: number, labelSize: { width: number; height: number } = { width: 0, height: 0 }): string | null {
  const all = measurementsOn(doc, pageId);
  for (let index = all.length - 1; index >= 0; index--) {
    const geometry = all[index] as MeasurementGeometry;
    const { from, to, middle } = geometry;
    if (Math.abs(point.x - middle.x) <= labelSize.width / 2 + tolerance && Math.abs(point.y - middle.y) <= labelSize.height / 2 + tolerance) return geometry.measurement.id;
    const along = geometry.axis === 'X' ? point.x : point.y;
    const lo = Math.min(geometry.axis === 'X' ? from.x : from.y, geometry.axis === 'X' ? to.x : to.y);
    const hi = Math.max(geometry.axis === 'X' ? from.x : from.y, geometry.axis === 'X' ? to.x : to.y);
    const off = geometry.axis === 'X' ? Math.abs(point.y - from.y) : Math.abs(point.x - from.x);
    if (along >= lo - tolerance && along <= hi + tolerance && off <= tolerance) return geometry.measurement.id;
  }
  return null;
}

function setMeasurements(doc: Document, pageId: NodeId, list: Measurement[]): Document {
  return patchNodes(doc, { [pageId]: { measurements: list.length > 0 ? list : undefined } });
}

/** The page a measurement is kept on, found by its ID. */
export function measurementPage(doc: Document, id: string): NodeId | null {
  for (const nodeId in doc.nodes) {
    const node = doc.nodes[nodeId];
    if (isPage(node) && node.measurements?.some((measurement) => measurement.id === id)) return nodeId;
  }
  return null;
}

/** A kept measurement by its ID, on whichever page it is. */
export function measurementById(doc: Document, id: string): Measurement | null {
  const pageId = measurementPage(doc, id);
  const page = pageId ? doc.nodes[pageId] : undefined;
  return isPage(page) ? (page.measurements?.find((measurement) => measurement.id === id) ?? null) : null;
}

/**
 * Keeps a measurement between two edges on the page both layers are on.
 * The edges must be parallel (left or right with left or right, top or bottom
 * with top or bottom), and not the same edge. Returns null otherwise.
 */
export function addMeasurement(doc: Document, start: MeasurementEnd, end: MeasurementEnd, extras: { offset?: number; freeText?: string } = {}): { doc: Document; id: string } | null {
  if (!isLayer(doc.nodes[start.nodeId]) || !isLayer(doc.nodes[end.nodeId])) return null;
  if (isUprightSide(start.side) !== isUprightSide(end.side)) return null;
  if (start.nodeId === end.nodeId && start.side === end.side) return null;
  const pageId = getPageIdOf(doc, start.nodeId);
  if (!pageId || pageId !== getPageIdOf(doc, end.nodeId)) return null;
  const page = doc.nodes[pageId];
  if (!isPage(page)) return null;
  const measurement: Measurement = { id: createId(), start: { ...start }, end: { ...end }, offset: Number.isFinite(extras.offset) ? (extras.offset as number) : 0 };
  if (extras.freeText?.trim()) measurement.freeText = extras.freeText;
  return { doc: setMeasurements(doc, pageId, [...(page.measurements ?? []), measurement]), id: measurement.id };
}

/** Moves a measurement's line (`offset`) or gives it its own text (null or empty: the distance again). */
export function updateMeasurement(doc: Document, id: string, change: { offset?: number; freeText?: string | null }): Document {
  const pageId = measurementPage(doc, id);
  const page = pageId ? doc.nodes[pageId] : undefined;
  if (!pageId || !isPage(page)) return doc;
  const list = (page.measurements ?? []).map((measurement) => {
    if (measurement.id !== id) return measurement;
    const next: Measurement = { ...measurement };
    if (change.offset !== undefined && Number.isFinite(change.offset)) next.offset = Math.round(change.offset * 100) / 100;
    if (change.freeText !== undefined) {
      if (change.freeText === null || !change.freeText.trim()) delete next.freeText;
      else next.freeText = change.freeText.slice(0, 500);
    }
    return next;
  });
  return setMeasurements(doc, pageId, list);
}

export function removeMeasurement(doc: Document, id: string): Document {
  const pageId = measurementPage(doc, id);
  const page = pageId ? doc.nodes[pageId] : undefined;
  if (!pageId || !isPage(page)) return doc;
  return setMeasurements(
    doc,
    pageId,
    (page.measurements ?? []).filter((measurement) => measurement.id !== id),
  );
}

const SIDE_WORDS: Record<MeasurementSide, string> = { LEFT: 'left', RIGHT: 'right', TOP: 'top', BOTTOM: 'bottom' };

/** A measurement in words: "Card left → Button left: 24". */
export function describeMeasurement(doc: Document, geometry: MeasurementGeometry): string {
  const { start, end } = geometry.measurement;
  const name = (id: NodeId): string => doc.nodes[id]?.name ?? '';
  const text = geometry.measurement.freeText?.trim() ? `${geometry.measurement.freeText} (${measurementValueText(geometry.value)})` : measurementValueText(geometry.value);
  return `${name(start.nodeId)} ${SIDE_WORDS[start.side]} → ${name(end.nodeId)} ${SIDE_WORDS[end.side]}: ${text}`;
}
