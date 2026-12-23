import type { BoardSide, ConnectorRoute } from '../document/boardTypes';
import type { VectorNetwork, VectorSegment } from '../document/schema';
import { distance, type Point, type Rect } from '../math/geometry';
import { cubicAt } from '../vector/bezier';
import { segmentCubic } from '../vector/network';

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

/** A route of horizontal and vertical stretches: the cheapest of the few shapes a person would draw, whatever else is in the way. */
function plainElbow(start: RouteEnd, end: RouteEnd): Point[] {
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

/** How near a path may come to a layer it does not join, and how far from it a path that goes round it runs. */
const NEAR = 8;
const MARGIN = 16;
/** What a pixel through a layer costs: through one of the two joined layers, and through one in between. */
const THROUGH_JOINED = 1000;
const THROUGH_OTHER = 40;
/** Layers found in the way are gone round together, and what the new path meets is added, at most this often and this many. */
const MAX_ROUNDS = 10;
const MAX_IN_THE_WAY = 40;

/**
 * Paths worked out before, by all that they follow from. A path depends on
 * nothing else, so everyone who has the same layers has the same path; this
 * only saves working it out again for the connectors an edit did not touch.
 */
const known = new Map<string, readonly Point[]>();
const MAX_KNOWN = 4000;

function remembered(key: string, work: () => readonly Point[]): readonly Point[] {
  const found = known.get(key);
  if (found) return found;
  if (known.size >= MAX_KNOWN) known.clear();
  const made = work();
  known.set(key, made);
  return made;
}

const rectKey = (box: Rect | null): string => (box ? `${box.x},${box.y},${box.width},${box.height}` : '-');
const endKey = (end: RouteEnd): string => `${end.point.x},${end.point.y},${end.side},${rectKey(end.box)}`;

function grown(box: Rect, by: number): Rect {
  return { x: box.x - by, y: box.y - by, width: box.width + 2 * by, height: box.height + 2 * by };
}

const inside = (p: Point, box: Rect): boolean => p.x > box.x && p.x < box.x + box.width && p.y > box.y && p.y < box.y + box.height;

/** Where a path that leaves a layer by a side comes out of its box: the fastening point itself, unless the layer is turned or its outline lies inside its box. */
function exitOf(end: RouteEnd): RouteEnd {
  const { point, side, box } = end;
  if (!side || !box || !inside(point, box)) return end;
  const out: Record<BoardSide, Point> = {
    TOP: { x: point.x, y: box.y },
    BOTTOM: { x: point.x, y: box.y + box.height },
    LEFT: { x: box.x, y: point.y },
    RIGHT: { x: box.x + box.width, y: point.y },
  };
  return { ...end, point: out[side] };
}

/** The boxes among `boxes` that a path of level and upright stretches goes through or too near to. */
function inTheWay(points: readonly Point[], boxes: readonly Rect[]): Rect[] {
  return boxes.filter((box) => {
    const [x0, y0, x1, y1] = [box.x - NEAR + 0.5, box.y - NEAR + 0.5, box.x + box.width + NEAR - 0.5, box.y + box.height + NEAR - 0.5];
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1] as Point;
      const b = points[i] as Point;
      if (Math.max(a.x, b.x) > x0 && Math.min(a.x, b.x) < x1 && Math.max(a.y, b.y) > y0 && Math.min(a.y, b.y) < y1) return true;
    }
    return false;
  });
}

/** In an order that says nothing of the order the layers were found in. */
const byPlace = (a: Rect, b: Rect): number => a.x - b.x || a.y - b.y || a.width - b.width || a.height - b.height;

/** How far a path goes straight out of a layer: less where something is close before it. */
function stubOf(end: RouteEnd, boxes: readonly Rect[]): Point {
  if (!end.side) return end.point;
  const d = DIRECTIONS[end.side];
  let room = STUB * 2;
  for (const box of boxes) {
    if (box === end.box) continue;
    const across = d.x !== 0 ? end.point.y > box.y && end.point.y < box.y + box.height : end.point.x > box.x && end.point.x < box.x + box.width;
    if (!across) continue;
    const away = d.x > 0 ? box.x - end.point.x : d.x < 0 ? end.point.x - box.x - box.width : d.y > 0 ? box.y - end.point.y : end.point.y - box.y - box.height;
    if (away >= 0) room = Math.min(room, away);
  }
  return { x: end.point.x + (d.x * room) / 2, y: end.point.y + (d.y * room) / 2 };
}

/** The places along one axis a path may turn at, in order. Of places next to each other the one given first is kept. */
function lanes(wanted: readonly number[]): Float64Array {
  const kept: number[] = [];
  for (const at of wanted) if (!kept.some((other) => Math.abs(other - at) < 0.5)) kept.push(at);
  return Float64Array.from(kept).sort();
}

/** The directions a path is followed in: right, down, left, up. The opposite of `d` is `(d + 2) % 4`. */
const STEPS = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
] as const;
const STEP_OF: Readonly<Record<BoardSide, number>> = { RIGHT: 0, BOTTOM: 1, LEFT: 2, TOP: 3 };

/**
 * The cheapest path of level and upright stretches round the two joined
 * layers and `others`, along lanes beside each of them. A path through a
 * layer is not ruled out, only dear: a layer that is shut in is still reached.
 */
function elbowRound(start: RouteEnd, end: RouteEnd, others: readonly Rect[]): Point[] {
  const joined = [start.box, end.box].filter((box): box is Rect => box !== null);
  const all = [...joined, ...others];
  const a = stubOf(start, all);
  const b = stubOf(end, all);
  const middle = { x: (start.point.x + end.point.x) / 2, y: (start.point.y + end.point.y) / 2 };
  const wantedX = [a.x, b.x, middle.x];
  const wantedY = [a.y, b.y, middle.y];
  for (const [boxes, by] of [[joined, STUB], [others, MARGIN]] as const) {
    for (const box of boxes) {
      wantedX.push(box.x - by, box.x + box.width + by);
      wantedY.push(box.y - by, box.y + box.height + by);
    }
  }
  const xs = lanes(wantedX);
  const ys = lanes(wantedY);
  const [nx, ny] = [xs.length, ys.length];

  // What each stretch between neighbouring crossings costs: level ones to the right of a crossing, upright ones below it.
  const level = new Float64Array(nx * ny);
  const upright = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const [x, y] = [xs[i] as number, ys[j] as number];
      // Of paths that cost the same, the one nearest halfway.
      if (i + 1 < nx) level[j * nx + i] = ((xs[i + 1] as number) - x) * (1 + Math.abs(y - middle.y) * 1e-5);
      if (j + 1 < ny) upright[j * nx + i] = ((ys[j + 1] as number) - y) * (1 + Math.abs(x - middle.x) * 1e-5);
    }
  }
  const charge = (box: Rect, price: number): void => {
    const [x0, y0, x1, y1] = [box.x + 0.5, box.y + 0.5, box.x + box.width - 0.5, box.y + box.height - 0.5];
    for (let j = 0; j < ny; j++) {
      const y = ys[j] as number;
      for (let i = 0; i < nx; i++) {
        const x = xs[i] as number;
        const k = j * nx + i;
        if (y > y0 && y < y1 && i + 1 < nx) (level[k] as number) += Math.max(0, Math.min(x1, xs[i + 1] as number) - Math.max(x0, x)) * price;
        if (x > x0 && x < x1 && j + 1 < ny) (upright[k] as number) += Math.max(0, Math.min(y1, ys[j + 1] as number) - Math.max(y0, y)) * price;
      }
    }
  };
  for (const box of joined) charge(box, THROUGH_JOINED);
  for (const box of others) charge(grown(box, NEAR), THROUGH_OTHER);

  const crossing = (p: Point): number => {
    const nearest = (lines: Float64Array, at: number): number => {
      let best = 0;
      for (let i = 1; i < lines.length; i++) if (Math.abs((lines[i] as number) - at) < Math.abs((lines[best] as number) - at)) best = i;
      return best;
    };
    return nearest(ys, p.y) * nx + nearest(xs, p.x);
  };
  const from = crossing(a);
  const to = crossing(b);
  // The direction the path must have when it is at `to`: into the layer there. A turn on arrival costs as any other.
  const arriving = end.side ? (STEP_OF[end.side] + 2) % 4 : -1;

  const states = nx * ny * 4;
  const costs = new Float64Array(states).fill(Infinity);
  const cameFrom = new Int32Array(states).fill(-1);
  const heap = new Heap();
  const open = (state: number, price: number, before: number): void => {
    if (price >= (costs[state] as number) - 1e-9) return;
    costs[state] = price;
    cameFrom[state] = before;
    heap.push(price, state);
  };
  for (let d = 0; d < 4; d++) if (!start.side || STEP_OF[start.side] === d) open(from * 4 + d, 0, -1);
  let last = -1;
  let lastPrice = Infinity;
  for (let state = heap.pop(); state !== -1; state = heap.pop()) {
    const price = costs[state] as number;
    if (price >= lastPrice) break;
    const at = state >> 2;
    const d = state & 3;
    if (at === to && (arriving === -1 || d !== (arriving + 2) % 4)) {
      const whole = price + (arriving === -1 || d === arriving ? 0 : TURN_COST);
      if (whole < lastPrice) {
        lastPrice = whole;
        last = state;
      }
    }
    const i = at % nx;
    const j = (at - i) / nx;
    for (let next = 0; next < 4; next++) {
      if (next === (d + 2) % 4) continue;
      const [di, dj] = STEPS[next] as (typeof STEPS)[number];
      const [ni, nj] = [i + di, j + dj];
      if (ni < 0 || nj < 0 || ni >= nx || nj >= ny) continue;
      const stretch = dj === 0 ? (level[j * nx + Math.min(i, ni)] as number) : (upright[Math.min(j, nj) * nx + i] as number);
      open((nj * nx + ni) * 4 + next, price + stretch + (next === d ? 0 : TURN_COST), state);
    }
  }
  if (last === -1) return [];
  const middlePoints: Point[] = [];
  for (let state = last; state !== -1; state = cameFrom[state] as number) {
    const at = state >> 2;
    middlePoints.push({ x: xs[at % nx] as number, y: ys[Math.floor(at / nx)] as number });
  }
  const points = simplify([start.point, a, ...middlePoints.reverse(), b, end.point]);
  return isSquare(points) ? points : [];
}

/** A binary heap of states by their price; of equal prices the lower state comes first, so that the outcome is always the same. */
class Heap {
  private readonly prices: number[] = [];
  private readonly states: number[] = [];

  private before(i: number, j: number): boolean {
    const [p, q] = [this.prices[i] as number, this.prices[j] as number];
    return p < q || (p === q && (this.states[i] as number) < (this.states[j] as number));
  }

  private swap(i: number, j: number): void {
    [this.prices[i], this.prices[j]] = [this.prices[j] as number, this.prices[i] as number];
    [this.states[i], this.states[j]] = [this.states[j] as number, this.states[i] as number];
  }

  push(price: number, state: number): void {
    this.prices.push(price);
    this.states.push(state);
    for (let i = this.prices.length - 1; i > 0; ) {
      const parent = (i - 1) >> 1;
      if (!this.before(i, parent)) break;
      this.swap(i, parent);
      i = parent;
    }
  }

  /** The cheapest state, or -1 when there is none left. */
  pop(): number {
    const size = this.prices.length - 1;
    if (size < 0) return -1;
    this.swap(0, size);
    const state = this.states.pop() as number;
    this.prices.pop();
    for (let i = 0; ; ) {
      let least = i;
      for (const child of [2 * i + 1, 2 * i + 2]) if (child < size && this.before(child, least)) least = child;
      if (least === i) break;
      this.swap(i, least);
      i = least;
    }
    return state;
  }
}

/** A route of horizontal and vertical stretches that goes round the layers it joins and, where it can, round `others`. */
function elbow(from: RouteEnd, to: RouteEnd, others: readonly Rect[]): readonly Point[] {
  const start = exitOf(from);
  const end = exitOf(to);
  const ends = `${endKey(start)}|${endKey(end)}`;
  let path = remembered(ends, () => plainElbow(start, end));
  // A layer that lies over an end cannot be gone round: a card behind everything, say.
  const boxes = others.filter((box) => !inside(start.point, box) && !inside(end.point, box));
  const around: Rect[] = [];
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const met = inTheWay(path, boxes).filter((box) => !around.includes(box));
    if (met.length === 0 || around.length + met.length > MAX_IN_THE_WAY) break;
    around.push(...met);
    around.sort(byPlace);
    const next = remembered(`${ends}|${around.map(rectKey).join(';')}`, () => elbowRound(start, end, around));
    if (next.length < 2) break;
    path = next;
  }
  return start === from && end === to ? path : simplify([from.point, ...path, to.point]);
}

const NONE = { x: 0, y: 0 };

/** The longest a corner of a curved path is rounded over: at this, the curve still clears the corner of a layer the path goes round. */
const ROUND = MARGIN * 3;

/** Level and upright stretches with wide, round corners, as the points and curves of a vector. */
function rounded(points: readonly Point[]): VectorNetwork {
  const vertices: Point[] = [{ ...(points[0] as Point) }];
  const segments: VectorSegment[] = [];
  const to = (p: Point, tangentStart: Point, tangentEnd: Point): void => {
    if (distance(vertices[vertices.length - 1] as Point, p) < 0.01) return;
    vertices.push({ x: p.x, y: p.y });
    segments.push({ start: vertices.length - 2, end: vertices.length - 1, tangentStart, tangentEnd });
  };
  for (let i = 1; i < points.length - 1; i++) {
    const [before, corner, after] = [points[i - 1], points[i], points[i + 1]] as [Point, Point, Point];
    const [back, on] = [distance(before, corner), distance(corner, after)];
    // Half a stretch at most, since the corner at its other end takes the other half; all of the first and last.
    const reach = Math.min(ROUND, i === 1 ? back : back / 2, i === points.length - 2 ? on : on / 2);
    const u = { x: (before.x - corner.x) / back, y: (before.y - corner.y) / back };
    const v = { x: (after.x - corner.x) / on, y: (after.y - corner.y) / on };
    to({ x: corner.x + u.x * reach, y: corner.y + u.y * reach }, { ...NONE }, { ...NONE });
    const pull = (reach * 2) / 3;
    to({ x: corner.x + v.x * reach, y: corner.y + v.y * reach }, { x: -u.x * pull, y: -u.y * pull }, { x: -v.x * pull, y: -v.y * pull });
  }
  to(points[points.length - 1] as Point, { ...NONE }, { ...NONE });
  return { vertices, segments };
}

/** Points along a single curve, near enough to tell what it goes through. */
const sampled = (network: VectorNetwork): Point[] => Array.from({ length: 25 }, (_, i) => cubicAt(segmentCubic(network, 0), i / 24));

/**
 * The path of a connector, as the points and curves of a vector, from its
 * start to its end. An elbow and a curve go round `others`, the boxes of the
 * layers that may be in between; a straight one is straight. The path
 * follows from what is given here and nothing else, not even the order of
 * `others`.
 */
export function routeNetwork(route: ConnectorRoute, start: RouteEnd, end: RouteEnd, others: readonly Rect[] = []): VectorNetwork {
  if (route === 'CURVED') {
    const reach = Math.max(30, distance(start.point, end.point) / 2);
    // A loose end is met along the axis the connector mostly runs.
    const dx = end.point.x - start.point.x;
    const dy = end.point.y - start.point.y;
    const along: Point = Math.abs(dx) >= Math.abs(dy) ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
    const from = start.side ? DIRECTIONS[start.side] : along;
    const to = end.side ? DIRECTIONS[end.side] : { x: -along.x, y: -along.y };
    const curve: VectorNetwork = {
      vertices: [{ ...start.point }, { ...end.point }],
      segments: [{ start: 0, end: 1, tangentStart: { x: from.x * reach, y: from.y * reach }, tangentEnd: { x: to.x * reach, y: to.y * reach } }],
    };
    const boxes = others.filter((box) => !inside(start.point, box) && !inside(end.point, box));
    if (boxes.length === 0 || inTheWay(sampled(curve), boxes).length === 0) return curve;
    return rounded(elbow(start, end, boxes));
  }
  const points = route === 'STRAIGHT' ? [start.point, end.point] : elbow(start, end, others);
  const segments: VectorSegment[] = [];
  for (let i = 1; i < points.length; i++) segments.push({ start: i - 1, end: i, tangentStart: { ...NONE }, tangentEnd: { ...NONE } });
  return { vertices: points.map((point) => ({ x: point.x, y: point.y })), segments };
}
