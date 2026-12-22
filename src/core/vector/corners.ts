/**
 * Rounded and smoothed corners for any outline: polygons, stars, vectors
 * (per point) and rectangles with corner smoothing (squircles).
 *
 * A corner of radius r between two straight edges is cut back along each
 * edge by d = r / tan(θ/2) (θ the inner angle, d at most half of each edge)
 * and joined by a cubic Bézier arc. Corner smoothing s (0..1, Figma's iOS
 * preset is 0.6) cuts further back, up to (1 + s)·d, and pulls the control
 * points in, so the curvature eases in from the straight edge instead of
 * jumping to 1/r: a squircle. Where an edge has no room for that, the corner
 * is smoothed only as far as it has. Evora lets smoothing differ per corner.
 */
import type { CornerRadii, LayerNode, VectorNetwork, VectorSegment, VectorVertex } from '../document/schema';

export interface Pt {
  x: number;
  y: number;
}

/** A path drawn by the corner rounding: moves, lines and cubic curves. */
export interface PathSink {
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  bezierCurveTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number): unknown;
  closePath(): unknown;
}

/** iOS-style corner smoothing as Figma presets it. */
export const IOS_SMOOTHING = 0.6;

/** Smoothing for the corner at `index`, from a single value or one per corner. */
export function smoothingAt(smoothing: number | readonly number[] | undefined | null, index: number): number {
  const value = Array.isArray(smoothing) ? (smoothing[index % smoothing.length] ?? 0) : typeof smoothing === 'number' ? smoothing : 0;
  return Math.min(1, Math.max(0, value));
}

/** Whether any corner of a layer is smoothed. */
export function hasSmoothing(smoothing: number | readonly number[] | undefined | null): boolean {
  return Array.isArray(smoothing) ? smoothing.some((s) => s > 0) : typeof smoothing === 'number' && smoothing > 0;
}

interface Corner {
  /** Where the corner's curve starts (on the incoming edge) and ends (on the outgoing one). */
  from: Pt;
  to: Pt;
  c1: Pt;
  c2: Pt;
}

/**
 * The curve that rounds the corner at `p` between the edges to `prev` and
 * to `next`, or null where the corner stays sharp. `maxIn` and `maxOut` are
 * the most of each edge that this corner may use.
 */
export function roundCorner(prev: Pt, p: Pt, next: Pt, radius: number, smoothing: number, maxIn: number, maxOut: number): Corner | null {
  if (!(radius > 0)) return null;
  const ax = prev.x - p.x;
  const ay = prev.y - p.y;
  const bx = next.x - p.x;
  const by = next.y - p.y;
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-9 || lb < 1e-9) return null;
  const ua = { x: ax / la, y: ay / la };
  const ub = { x: bx / lb, y: by / lb };
  const cos = Math.max(-1, Math.min(1, ua.x * ub.x + ua.y * ub.y));
  const theta = Math.acos(cos);
  // Straight on, or folded back on itself: nothing to round.
  if (theta < 1e-3 || Math.PI - theta < 1e-3) return null;
  const tanHalf = Math.tan(theta / 2);
  const limit = Math.min(maxIn, maxOut);
  let d = radius / tanHalf;
  if (d > limit) d = limit;
  const r = d * tanHalf;
  const sweep = Math.PI - theta;
  const h = (4 / 3) * Math.tan(sweep / 4) * r;
  // No smoother than the edge has room for, as in Figma: a corner as big as its sides allow is a plain arc, so that a
  // square rounded all the way is a circle.
  const s = Math.max(0, Math.min(1, smoothing, limit / d - 1));
  const ds = d * (1 + s);
  // Control points: on each edge, from the vertex. Circular at s = 0; drawn towards the vertex as s grows.
  const k = (d - h) * (1 - s);
  const from = { x: p.x + ua.x * ds, y: p.y + ua.y * ds };
  const to = { x: p.x + ub.x * ds, y: p.y + ub.y * ds };
  const c1 = { x: p.x + ua.x * k, y: p.y + ua.y * k };
  const c2 = { x: p.x + ub.x * k, y: p.y + ub.y * k };
  return { from, to, c1, c2 };
}

/**
 * Draws a closed polygon with each corner rounded by its own radius and
 * smoothing. Each corner may use up to half of each edge it touches.
 */
export function traceRoundedPolygon(sink: PathSink, points: readonly Pt[], radii: readonly number[], smoothing: number | readonly number[] | null | undefined): void {
  const n = points.length;
  if (n < 3) return;
  const corners: (Corner | null)[] = points.map((p, i) => {
    const prev = points[(i - 1 + n) % n] as Pt;
    const next = points[(i + 1) % n] as Pt;
    const half = (a: Pt, b: Pt): number => Math.hypot(a.x - b.x, a.y - b.y) / 2;
    return roundCorner(prev, p, next, radii[i] ?? 0, smoothingAt(smoothing, i), half(prev, p), half(p, next));
  });
  const startOf = (i: number): Pt => corners[i]?.to ?? (points[i] as Pt);
  const first = startOf(0);
  sink.moveTo(first.x, first.y);
  for (let step = 1; step <= n; step++) {
    const i = step % n;
    const corner = corners[i];
    if (corner) {
      sink.lineTo(corner.from.x, corner.from.y);
      sink.bezierCurveTo(corner.c1.x, corner.c1.y, corner.c2.x, corner.c2.y, corner.to.x, corner.to.y);
    } else if (step < n) {
      const p = points[i] as Pt;
      sink.lineTo(p.x, p.y);
    }
  }
  sink.closePath();
}

/** The four corners of a `w × h` box, clockwise from the top-left. */
export function boxPoints(w: number, h: number): Pt[] {
  return [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
}

/** A rounded polygon as a vector network (closed, clockwise as given). */
export function roundedPolygonNetwork(points: readonly Pt[], radii: readonly number[], smoothing: number | readonly number[] | null | undefined): VectorNetwork {
  const vertices: VectorVertex[] = [];
  const segments: VectorSegment[] = [];
  let current = -1;
  let start = -1;
  const ZERO = { x: 0, y: 0 };
  const add = (p: Pt): number => {
    const last = vertices[vertices.length - 1];
    if (last && Math.abs(last.x - p.x) < 1e-9 && Math.abs(last.y - p.y) < 1e-9 && vertices.length - 1 === current) return current;
    vertices.push({ x: p.x, y: p.y });
    return vertices.length - 1;
  };
  traceRoundedPolygon(
    {
      moveTo: (x, y) => {
        current = add({ x, y });
        start = current;
      },
      lineTo: (x, y) => {
        const next = add({ x, y });
        if (next !== current) segments.push({ start: current, end: next, tangentStart: ZERO, tangentEnd: ZERO });
        current = next;
      },
      bezierCurveTo: (c1x, c1y, c2x, c2y, x, y) => {
        const from = vertices[current] as VectorVertex;
        const first = vertices[start] as VectorVertex;
        const closing = Math.abs(first.x - x) < 1e-9 && Math.abs(first.y - y) < 1e-9;
        const next = closing ? start : add({ x, y });
        segments.push({ start: current, end: next, tangentStart: { x: c1x - from.x, y: c1y - from.y }, tangentEnd: { x: c2x - x, y: c2y - y } });
        current = next;
      },
      closePath: () => {
        if (current !== start) {
          const a = vertices[current] as VectorVertex;
          const b = vertices[start] as VectorVertex;
          if (Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9) {
            // The last point sits on the first: fold it into it.
            for (const seg of segments) if (seg.end === current) seg.end = start;
            vertices.pop();
          } else segments.push({ start: current, end: start, tangentStart: ZERO, tangentEnd: ZERO });
        }
        current = start;
      },
    },
    points,
    radii,
    smoothing,
  );
  return { vertices, segments };
}

/** The radius of each point of a vector layer: its own, or the layer's. */
function vertexRadius(vertex: VectorVertex, fallback: number): number {
  const own = (vertex as VectorVertex & { cornerRadius?: number }).cornerRadius;
  return typeof own === 'number' ? own : fallback;
}

const straight = (segment: VectorSegment): boolean =>
  segment.tangentStart.x === 0 && segment.tangentStart.y === 0 && segment.tangentEnd.x === 0 && segment.tangentEnd.y === 0;

/**
 * Rounds the corners of a vector network: every point where exactly two
 * straight segments meet, with the layer's radius or the point's own (Evora
 * also rounds corners of open paths). Curved joins are left as they are.
 */
export function roundNetworkCorners(network: VectorNetwork, radius: number, smoothing: number | readonly number[] | null | undefined): VectorNetwork {
  const n = network.vertices.length;
  const incident: number[][] = Array.from({ length: n }, () => []);
  network.segments.forEach((segment, i) => {
    incident[segment.start]?.push(i);
    if (segment.end !== segment.start) incident[segment.end]?.push(i);
  });
  const vertices: VectorVertex[] = network.vertices.map((v) => ({ x: v.x, y: v.y }));
  const segments: VectorSegment[] = network.segments.map((s) => ({ ...s }));
  let changed = false;
  for (let v = 0; v < n; v++) {
    const r = vertexRadius(network.vertices[v] as VectorVertex, radius);
    const segs = incident[v] as number[];
    if (!(r > 0) || segs.length !== 2) continue;
    const [i, j] = segs as [number, number];
    const a = network.segments[i] as VectorSegment;
    const b = network.segments[j] as VectorSegment;
    if (!straight(a) || !straight(b)) continue;
    const other = (s: VectorSegment): number => (s.start === v ? s.end : s.start);
    const p = network.vertices[v] as Pt;
    const prev = network.vertices[other(a)] as Pt;
    const next = network.vertices[other(b)] as Pt;
    const half = (q: Pt): number => Math.hypot(q.x - p.x, q.y - p.y) / 2;
    const corner = roundCorner(prev, p, next, r, smoothingAt(smoothing, v), half(prev), half(next));
    if (!corner) continue;
    changed = true;
    // The point moves to where the curve starts; a new point is where it ends.
    vertices[v] = { x: corner.from.x, y: corner.from.y };
    const added = vertices.push({ x: corner.to.x, y: corner.to.y }) - 1;
    const segB = segments[j] as VectorSegment;
    if (segB.start === v) segB.start = added;
    else segB.end = added;
    segments.push({
      start: v,
      end: added,
      tangentStart: { x: corner.c1.x - corner.from.x, y: corner.c1.y - corner.from.y },
      tangentEnd: { x: corner.c2.x - corner.to.x, y: corner.c2.y - corner.to.y },
    });
  }
  return changed ? { vertices, segments } : network;
}

/** The corner radius a polygon, star or vector layer has (0 for none). */
export function shapeCornerRadius(node: LayerNode): number {
  const value = (node as LayerNode & { cornerRadius?: number }).cornerRadius;
  return typeof value === 'number' && value > 0 ? value : 0;
}

/** The corner smoothing a layer has: one value, or one per corner. */
export function cornerSmoothingOf(node: LayerNode): number | readonly number[] | null {
  const value = (node as LayerNode & { cornerSmoothing?: number | number[] }).cornerSmoothing;
  return value === undefined ? null : value;
}

/** Whether a vector's points carry radii of their own, or the layer has one. */
export function networkHasRadius(node: LayerNode & { network: VectorNetwork }): boolean {
  return shapeCornerRadius(node) > 0 || node.network.vertices.some((v) => ((v as { cornerRadius?: number }).cornerRadius ?? 0) > 0);
}

const roundedCache = new WeakMap<object, VectorNetwork>();

/** The network a vector or boolean layer is drawn with: its own, with its corners rounded where it has radii. */
export function roundedNetworkOf(node: LayerNode & { network: VectorNetwork }): VectorNetwork {
  if (!networkHasRadius(node)) return node.network;
  let out = roundedCache.get(node);
  if (!out) {
    out = roundNetworkCorners(node.network, shapeCornerRadius(node), cornerSmoothingOf(node));
    roundedCache.set(node, out);
  }
  return out;
}

export type { CornerRadii };
