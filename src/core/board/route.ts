import type { BoardSide, ConnectorRoute } from '../document/boardTypes';
import type { VectorNetwork, VectorSegment } from '../document/schema';
import { distance, type Point, type Rect } from '../math/geometry';

/** One end of a connector as its route sees it: a point and, when it is fastened to a layer, the side it leaves by and the layer's box. */
export interface RouteEnd {
  point: Point;
  side: BoardSide | null;
  box: Rect | null;
}

const DIRECTIONS: Readonly<Record<BoardSide, Point>> = {
  TOP: { x: 0, y: -1 },
  RIGHT: { x: 1, y: 0 },
  BOTTOM: { x: 0, y: 1 },
  LEFT: { x: -1, y: 0 },
};

/** How far an elbow connector goes straight out of a layer before it turns. */
const STUB = 24;
/** What a turn costs, in pixels of length: a slightly longer route with fewer turns wins. */
const TURN_COST = 40;
const CROSSING_COST = 100000;

export function sideDirection(side: BoardSide): Point {
  return DIRECTIONS[side];
}

/** The side of `box` that faces `toward`: along the axis on which they are further apart, for the size of the box. */
export function facingSide(box: Rect, toward: Rect): BoardSide {
  // The room between the two along each axis; negative where they overlap.
  const gapX = Math.max(toward.x - (box.x + box.width), box.x - (toward.x + toward.width));
  const gapY = Math.max(toward.y - (box.y + box.height), box.y - (toward.y + toward.height));
  const dx = toward.x + toward.width / 2 - (box.x + box.width / 2);
  const dy = toward.y + toward.height / 2 - (box.y + box.height / 2);
  if (gapX >= gapY) return dx >= 0 ? 'RIGHT' : 'LEFT';
  return dy >= 0 ? 'BOTTOM' : 'TOP';
}

/** Whether a horizontal or vertical stretch passes through the inside of a box. */
function crosses(a: Point, b: Point, box: Rect): boolean {
  const inset = 0.5;
  return (
    Math.max(a.x, b.x) > box.x + inset &&
    Math.min(a.x, b.x) < box.x + box.width - inset &&
    Math.max(a.y, b.y) > box.y + inset &&
    Math.min(a.y, b.y) < box.y + box.height - inset
  );
}

/** Drops points that repeat the one before or lie on a straight stretch. A path that turns back on itself keeps the turn. */
function simplify(points: readonly Point[]): Point[] {
  const out: Point[] = [];
  for (const point of points) {
    const last = out[out.length - 1];
    if (last && distance(last, point) < 0.01) continue;
    const before = out[out.length - 2];
    if (last && before) {
      const ax = last.x - before.x;
      const ay = last.y - before.y;
      const bx = point.x - last.x;
      const by = point.y - last.y;
      if (Math.abs(ax * by - ay * bx) < 0.01 && ax * bx + ay * by > 0) out.pop();
    }
    out.push(point);
  }
  return out;
}

function cost(points: readonly Point[], boxes: readonly Rect[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    total += distance(a, b) + TURN_COST;
    for (const box of boxes) if (crosses(a, b, box)) total += CROSSING_COST;
    const c = points[i + 1];
    // Going back the way it came.
    if (c && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < -0.01) total += CROSSING_COST;
  }
  return total;
}

/** A route of horizontal and vertical stretches: the cheapest of the few shapes a person would draw. */
function elbow(start: RouteEnd, end: RouteEnd): Point[] {
  const out = (end: RouteEnd): Point => {
    const d = end.side ? DIRECTIONS[end.side] : { x: 0, y: 0 };
    return { x: end.point.x + d.x * STUB, y: end.point.y + d.y * STUB };
  };
  const a = out(start);
  const b = out(end);
  const boxes = [start.box, end.box].filter((box): box is Rect => box !== null);
  // Of routes that cost the same the first is taken: one that turns halfway.
  const xs = [(start.point.x + end.point.x) / 2, a.x, b.x];
  const ys = [(start.point.y + end.point.y) / 2, a.y, b.y];
  // Ways round the layers, and between them.
  for (const box of boxes) {
    xs.push(box.x - STUB, box.x + box.width + STUB);
    ys.push(box.y - STUB, box.y + box.height + STUB);
  }
  if (boxes.length === 2) {
    const [p, q] = boxes as [Rect, Rect];
    xs.push((Math.min(p.x + p.width, q.x + q.width) + Math.max(p.x, q.x)) / 2);
    ys.push((Math.min(p.y + p.height, q.y + q.height) + Math.max(p.y, q.y)) / 2);
  }
  let best: Point[] = [];
  let bestCost = Infinity;
  const consider = (middle: readonly Point[]): void => {
    for (const path of [
      [start.point, a, ...middle, b, end.point],
      // Without the straight stretch out of a layer where the route leaves it the right way anyway.
      [start.point, ...middle, end.point],
    ]) {
      const points = simplify(path);
      if (!leavesBy(points, start.side) || !leavesBy([...points].reverse(), end.side) || !isSquare(points)) continue;
      const price = cost(points, boxes);
      if (price < bestCost - 0.01) {
        bestCost = price;
        best = points;
      }
    }
  };
  for (const x of xs) consider([{ x, y: a.y }, { x, y: b.y }]);
  for (const y of ys) consider([{ x: a.x, y }, { x: b.x, y }]);
  for (const x of xs)
    for (const y of ys) {
      consider([{ x, y: a.y }, { x, y }, { x: b.x, y }]);
      consider([{ x: a.x, y }, { x, y }, { x, y: b.y }]);
    }
  return best.length >= 2 ? best : [start.point, end.point];
}

function isSquare(points: readonly Point[]): boolean {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    if (Math.abs(a.x - b.x) > 0.01 && Math.abs(a.y - b.y) > 0.01) return false;
  }
  return true;
}

function leavesBy(points: readonly Point[], side: BoardSide | null): boolean {
  const [a, b] = points;
  if (!side || !a || !b) return true;
  const d = DIRECTIONS[side];
  return (b.x - a.x) * d.x + (b.y - a.y) * d.y > 0.01;
}

const NONE = { x: 0, y: 0 };

/** The path of a connector, as the points and curves of a vector, from its start to its end. */
export function routeNetwork(route: ConnectorRoute, start: RouteEnd, end: RouteEnd): VectorNetwork {
  if (route === 'CURVED') {
    const reach = Math.max(30, distance(start.point, end.point) / 2);
    // A loose end is met along the axis the connector mostly runs.
    const dx = end.point.x - start.point.x;
    const dy = end.point.y - start.point.y;
    const along: Point = Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
    const from = start.side ? DIRECTIONS[start.side] : along;
    const to = end.side ? DIRECTIONS[end.side] : { x: -along.x, y: -along.y };
    return {
      vertices: [{ ...start.point }, { ...end.point }],
      segments: [{ start: 0, end: 1, tangentStart: { x: from.x * reach, y: from.y * reach }, tangentEnd: { x: to.x * reach, y: to.y * reach } }],
    };
  }
  const points = route === 'STRAIGHT' ? [start.point, end.point] : elbow(start, end);
  const segments: VectorSegment[] = [];
  for (let i = 1; i < points.length; i++) segments.push({ start: i - 1, end: i, tangentStart: { ...NONE }, tangentEnd: { ...NONE } });
  return { vertices: points.map((point) => ({ x: point.x, y: point.y })), segments };
}
