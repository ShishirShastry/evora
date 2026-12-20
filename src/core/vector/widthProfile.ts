import type { LayerNode, VectorNetwork, WidthPoint } from '../document/schema';
import type { Point } from '../math/geometry';
import { flattenCubic } from './bezier';
import { networkGeometry, stepCubic } from './network';

/**
 * Strokes of varying width. A width profile is a list of points along the
 * path, each a position from 0 (where it starts) to 1 (where it ends) and a
 * width as a multiple of the stroke weight. Between points the width eases
 * smoothly. Each run of a network (a branching network has several, which
 * Figma's variable width refuses) follows the profile along its own length.
 */

/** The preset profiles offered in the stroke section; null is a uniform stroke. */
export const WIDTH_PROFILES: Record<string, WidthPoint[] | null> = {
  Uniform: null,
  'Taper end': [
    { position: 0, width: 1 },
    { position: 1, width: 0 },
  ],
  'Taper start': [
    { position: 0, width: 0 },
    { position: 1, width: 1 },
  ],
  'Taper both': [
    { position: 0, width: 0 },
    { position: 0.5, width: 1 },
    { position: 1, width: 0 },
  ],
  Bulge: [
    { position: 0, width: 0.4 },
    { position: 0.5, width: 1.6 },
    { position: 1, width: 0.4 },
  ],
  Brush: [
    { position: 0, width: 0.15 },
    { position: 0.12, width: 1 },
    { position: 0.8, width: 0.9 },
    { position: 1, width: 0.1 },
  ],
  Leaf: [
    { position: 0, width: 0 },
    { position: 0.35, width: 1.4 },
    { position: 1, width: 0 },
  ],
};

/** A profile kept within bounds: positions 0..1 in order, widths 0..20, at most 256 points. Null when it is not a profile. */
export function cleanProfile(value: unknown): WidthPoint[] | null {
  if (!Array.isArray(value)) return null;
  const points: WidthPoint[] = [];
  for (const raw of value.slice(0, 256)) {
    if (typeof raw !== 'object' || raw === null) continue;
    const { position, width } = raw as Record<string, unknown>;
    if (typeof position !== 'number' || typeof width !== 'number' || !Number.isFinite(position) || !Number.isFinite(width)) continue;
    points.push({ position: Math.min(1, Math.max(0, position)), width: Math.min(20, Math.max(0, width)) });
  }
  points.sort((a, b) => a.position - b.position);
  return points.length >= 2 ? points : null;
}

/** The width multiple at a position 0..1, eased between the profile's points. */
export function widthAt(profile: readonly WidthPoint[], t: number): number {
  const first = profile[0];
  const last = profile[profile.length - 1];
  if (!first || !last) return 1;
  if (t <= first.position) return first.width;
  if (t >= last.position) return last.width;
  for (let i = 1; i < profile.length; i++) {
    const b = profile[i] as WidthPoint;
    if (t > b.position) continue;
    const a = profile[i - 1] as WidthPoint;
    const span = b.position - a.position;
    const u = span <= 0 ? 1 : (t - a.position) / span;
    const eased = u * u * (3 - 2 * u);
    return a.width + (b.width - a.width) * eased;
  }
  return last.width;
}

/**
 * A profile from pen pressure: positions are how far along the drawn points
 * each was, widths are the pressure relative to a light touch (0.5 is the
 * stroke weight). Null when the pressure hardly changed, as with a mouse.
 */
export function profileFromPressure(points: readonly Point[], pressures: readonly number[], maxPoints = 32): WidthPoint[] | null {
  if (points.length < 2 || pressures.length !== points.length) return null;
  const min = Math.min(...pressures);
  const max = Math.max(...pressures);
  if (max - min < 0.05) return null;
  const lengths = [0];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as Point;
    const b = points[i] as Point;
    lengths.push((lengths[i - 1] as number) + Math.hypot(b.x - a.x, b.y - a.y));
  }
  const total = lengths[lengths.length - 1] as number;
  if (total <= 0) return null;
  const step = Math.max(1, Math.ceil(points.length / maxPoints));
  const out: WidthPoint[] = [];
  for (let i = 0; i < points.length; i += step) out.push({ position: (lengths[i] as number) / total, width: Math.min(4, Math.max(0.05, (pressures[i] as number) * 2)) });
  const end = points.length - 1;
  if ((out[out.length - 1] as WidthPoint).position < 1) out.push({ position: 1, width: Math.min(4, Math.max(0.05, (pressures[end] as number) * 2)) });
  return out;
}

const FLATNESS = 0.05;

/** One run flattened, with how far along it each point is. */
export function flattenRuns(network: VectorNetwork): { points: Point[]; closed: boolean }[] {
  return networkGeometry(network).chains.map((chain) => {
    const points: Point[] = [];
    chain.steps.forEach((step, i) => {
      const c = stepCubic(network, step);
      if (i === 0) points.push(c.p0);
      flattenCubic(c, FLATNESS, points);
    });
    return { points: points.filter((p, i) => i === 0 || Math.hypot(p.x - (points[i - 1] as Point).x, p.y - (points[i - 1] as Point).y) > 1e-9), closed: chain.closed };
  });
}

function halfCircle(center: Point, normal: Point, radius: number, forward: Point, steps = 10): Point[] {
  const out: Point[] = [];
  for (let k = 1; k < steps; k++) {
    const a = (Math.PI * k) / steps;
    out.push({ x: center.x + radius * (Math.cos(a) * normal.x + Math.sin(a) * forward.x), y: center.y + radius * (Math.cos(a) * normal.y + Math.sin(a) * forward.y) });
  }
  return out;
}

/**
 * The outline of a stroke of varying width: a closed polygon per open run
 * (with round or flat ends), and two rings per closed run (fill those with
 * the even-odd rule). In the layer's own space. Empty for no stroke.
 */
export function variableStrokePolygons(network: VectorNetwork, weight: number, profile: readonly WidthPoint[], cap: 'NONE' | 'ROUND' | 'SQUARE' = 'ROUND'): { polygons: Point[][]; closed: boolean }[] {
  if (weight <= 0) return [];
  const out: { polygons: Point[][]; closed: boolean }[] = [];
  for (const run of flattenRuns(network)) {
    const pts = run.points;
    if (run.closed && pts.length > 2) {
      const first = pts[0] as Point;
      const last = pts[pts.length - 1] as Point;
      if (Math.hypot(first.x - last.x, first.y - last.y) < 1e-9) pts.pop();
    }
    const n = pts.length;
    if (n < 2) continue;
    const lengths = [0];
    for (let i = 1; i < n; i++) lengths.push((lengths[i - 1] as number) + Math.hypot((pts[i] as Point).x - (pts[i - 1] as Point).x, (pts[i] as Point).y - (pts[i - 1] as Point).y));
    const total = (lengths[n - 1] as number) + (run.closed ? Math.hypot((pts[0] as Point).x - (pts[n - 1] as Point).x, (pts[0] as Point).y - (pts[n - 1] as Point).y) : 0);
    if (total <= 0) continue;
    const normalAt = (i: number): Point => {
      const prev = run.closed ? pts[(i - 1 + n) % n] : pts[Math.max(0, i - 1)];
      const next = run.closed ? pts[(i + 1) % n] : pts[Math.min(n - 1, i + 1)];
      const dx = (next as Point).x - (prev as Point).x;
      const dy = (next as Point).y - (prev as Point).y;
      const len = Math.hypot(dx, dy) || 1;
      return { x: -dy / len, y: dx / len };
    };
    const left: Point[] = [];
    const right: Point[] = [];
    for (let i = 0; i < n; i++) {
      const p = pts[i] as Point;
      const h = (weight * widthAt(profile, (lengths[i] as number) / total)) / 2;
      const nrm = normalAt(i);
      left.push({ x: p.x + nrm.x * h, y: p.y + nrm.y * h });
      right.push({ x: p.x - nrm.x * h, y: p.y - nrm.y * h });
    }
    if (run.closed) {
      out.push({ polygons: [left, right], closed: true });
      continue;
    }
    const startNormal = normalAt(0);
    const endNormal = normalAt(n - 1);
    const endForward = { x: endNormal.y, y: -endNormal.x };
    const startBack = { x: -startNormal.y, y: startNormal.x };
    const endH = (weight * widthAt(profile, 1)) / 2;
    const startH = (weight * widthAt(profile, 0)) / 2;
    const polygon: Point[] = [...left];
    if (cap === 'ROUND' && endH > 0) polygon.push(...halfCircle(pts[n - 1] as Point, endNormal, endH, endForward));
    if (cap === 'SQUARE' && endH > 0) polygon.push({ x: (left[n - 1] as Point).x + endForward.x * endH, y: (left[n - 1] as Point).y + endForward.y * endH }, { x: (right[n - 1] as Point).x + endForward.x * endH, y: (right[n - 1] as Point).y + endForward.y * endH });
    polygon.push(...[...right].reverse());
    const negStart = { x: -startNormal.x, y: -startNormal.y };
    if (cap === 'ROUND' && startH > 0) polygon.push(...halfCircle(pts[0] as Point, negStart, startH, startBack));
    if (cap === 'SQUARE' && startH > 0) polygon.push({ x: (right[0] as Point).x + startBack.x * startH, y: (right[0] as Point).y + startBack.y * startH }, { x: (left[0] as Point).x + startBack.x * startH, y: (left[0] as Point).y + startBack.y * startH });
    out.push({ polygons: [polygon], closed: false });
  }
  return out;
}

/** The variable-width profile a layer's stroke follows, or null for a stroke of even width. */
export function widthProfileOf(node: LayerNode): WidthPoint[] | null {
  return node.type === 'VECTOR' && node.strokeWidthProfile && node.strokeWidthProfile.length >= 2 ? node.strokeWidthProfile : null;
}
