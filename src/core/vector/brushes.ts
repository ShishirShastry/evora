/**
 * Brushes (Figma Draw style), kept as a property of a vector's stroke
 * (`VectorNode.strokeBrush`) so the path stays editable and the brush can be
 * changed or taken off at any time. Two kinds:
 *
 * - **Stretch** brushes: a shape made of strands is stretched along each run
 *   of the path, its thickness following the stroke weight and the width
 *   profile (pen pressure).
 * - **Scatter** brushes: a stamp is repeated along the path with a size,
 *   spacing, angle and jitter; the width profile scales the stamps.
 *
 * Both are painted as filled polygons (non-zero rule) in the layer's own
 * space, by the canvas, SVG and PDF, so export flattens a brush to paths.
 * The built-in brushes are this project's own designs.
 */
import type { LayerNode, StrokeBrush, VectorNetwork, WidthPoint } from '../document/schema';
import type { Point } from '../math/geometry';
import { flattenRuns, widthAt } from './widthProfile';

export type BrushKind = 'STRETCH' | 'SCATTER';

export type { StrokeBrush };

/** One strand of a stretch brush: its centre across the stroke (-0.5..0.5) and half thickness, both as functions of u (0..1 along the path). */
interface Strand {
  center: (u: number) => number;
  half: (u: number) => number;
}

export interface BrushDefinition {
  id: string;
  name: string;
  kind: BrushKind;
  /** Stretch: the strands. */
  strands?: Strand[];
  /** Scatter: the stamp outline in a unit box centred on 0 (x along the path). */
  stamp?: Point[];
  /** Scatter defaults. */
  defaults?: Partial<StrokeBrush>;
}

const smooth = (a: number, b: number, u: number): number => {
  const t = Math.min(1, Math.max(0, (u - a) / (b - a || 1)));
  return t * t * (3 - 2 * t);
};
const taper = (start: number, end: number) => (u: number): number => Math.min(smooth(0, start, u), 1 - smooth(1 - end, 1, u));

function circle(n = 16): Point[] {
  return Array.from({ length: n }, (_, i) => ({ x: 0.5 * Math.cos((i / n) * Math.PI * 2), y: 0.5 * Math.sin((i / n) * Math.PI * 2) }));
}
function starShape(points: number, inner: number): Point[] {
  const out: Point[] = [];
  for (let i = 0; i < points * 2; i++) {
    const r = i % 2 === 0 ? 0.5 : 0.5 * inner;
    const a = -Math.PI / 2 + (i * Math.PI) / points;
    out.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
  }
  return out;
}
function leaf(n = 12): Point[] {
  const top: Point[] = [];
  const bottom: Point[] = [];
  for (let i = 0; i <= n; i++) {
    const x = -0.5 + i / n;
    const y = 0.32 * Math.sin(Math.PI * (i / n)) ** 0.8;
    top.push({ x, y: -y });
    if (i > 0 && i < n) bottom.unshift({ x, y });
  }
  return [...top, ...bottom];
}

/** The built-in brushes, in the order the picker shows them. */
export const BUILT_IN_BRUSHES: readonly BrushDefinition[] = [
  { id: 'ink', name: 'Ink', kind: 'STRETCH', strands: [{ center: () => 0, half: (u) => 0.5 * taper(0.08, 0.3)(u) * (0.85 + 0.15 * Math.sin(u * 19)) }] },
  { id: 'marker', name: 'Marker', kind: 'STRETCH', strands: [{ center: () => 0, half: (u) => 0.5 * (0.7 + 0.3 * smooth(0, 0.03, u)) * (1 - 0.3 * smooth(0.97, 1, u)) }] },
  { id: 'comet', name: 'Comet', kind: 'STRETCH', strands: [{ center: () => 0, half: (u) => 0.5 * (1 - u) ** 0.6 * smooth(0, 0.04, u) }] },
  { id: 'ribbon', name: 'Ribbon', kind: 'STRETCH', strands: [{ center: () => 0, half: (u) => 0.5 * Math.abs(Math.cos(u * Math.PI * 3)) * 0.9 + 0.05 }] },
  {
    id: 'dry',
    name: 'Dry bristle',
    kind: 'STRETCH',
    strands: [-0.36, -0.18, 0, 0.17, 0.35].map((c, i) => ({
      center: (u: number) => c + 0.03 * Math.sin(u * (7 + i * 3) + i),
      half: (u: number) => 0.07 * taper(0.05 + i * 0.04, 0.1 + ((i * 7) % 5) * 0.05)(u),
    })),
  },
  {
    id: 'twin',
    name: 'Twin line',
    kind: 'STRETCH',
    strands: [
      { center: () => -0.32, half: (u) => 0.12 * taper(0.1, 0.1)(u) },
      { center: () => 0.32, half: (u) => 0.12 * taper(0.1, 0.1)(u) },
    ],
  },
  { id: 'dots', name: 'Dots', kind: 'SCATTER', stamp: circle(), defaults: { size: 1, spacing: 1.6 } },
  { id: 'stars', name: 'Stars', kind: 'SCATTER', stamp: starShape(5, 0.45), defaults: { size: 2, spacing: 1.3, jitter: 0.3 } },
  { id: 'sparkle', name: 'Sparkle', kind: 'SCATTER', stamp: starShape(4, 0.25), defaults: { size: 2.5, spacing: 1.2, jitter: 0.5 } },
  { id: 'leaves', name: 'Leaves', kind: 'SCATTER', stamp: leaf(), defaults: { size: 3, spacing: 0.9, angle: 35, jitter: 0.2 } },
  {
    id: 'confetti',
    name: 'Confetti',
    kind: 'SCATTER',
    stamp: [
      { x: -0.5, y: -0.25 },
      { x: 0.5, y: -0.25 },
      { x: 0.5, y: 0.25 },
      { x: -0.5, y: 0.25 },
    ],
    defaults: { size: 2, spacing: 1.4, jitter: 0.8 },
  },
];

export function brushDefinition(id: string): BrushDefinition | null {
  return BUILT_IN_BRUSHES.find((b) => b.id === id) ?? null;
}

const num = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;

/** A brush kept within bounds, or null when it is not one (unknown ids are dropped). */
export function cleanBrush(value: unknown): StrokeBrush | null {
  if (value === null || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.id !== 'string' || !brushDefinition(raw.id)) return null;
  const out: StrokeBrush = { id: raw.id };
  const size = num(raw.size, 0.05, 50);
  const spacing = num(raw.spacing, 0.1, 20);
  const angle = num(raw.angle, -360, 360);
  const jitter = num(raw.jitter, 0, 1);
  const seed = num(raw.seed, 0, 2 ** 31);
  if (size !== undefined) out.size = size;
  if (spacing !== undefined) out.spacing = spacing;
  if (angle !== undefined) out.angle = angle;
  if (jitter !== undefined) out.jitter = jitter;
  if (seed !== undefined) out.seed = Math.round(seed);
  if (raw.rotate === false) out.rotate = false;
  return out;
}

/** The brush on a layer's stroke, if it has a known one. */
export function strokeBrushOf(node: LayerNode): StrokeBrush | null {
  if (node.type !== 'VECTOR') return null;
  const brush = (node as LayerNode & { strokeBrush?: StrokeBrush | null }).strokeBrush;
  return brush && brushDefinition(brush.id) ? brush : null;
}

/** A small deterministic random number generator (mulberry32). */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Walker {
  total: number;
  closed: boolean;
  /** Position and unit tangent at a distance along the run. */
  at(s: number): { p: Point; t: Point };
}

function walker(points: Point[], closed: boolean): Walker | null {
  const pts = closed && points.length > 2 ? [...points, points[0] as Point] : points;
  if (pts.length < 2) return null;
  const lengths = [0];
  for (let i = 1; i < pts.length; i++) lengths.push((lengths[i - 1] as number) + Math.hypot((pts[i] as Point).x - (pts[i - 1] as Point).x, (pts[i] as Point).y - (pts[i - 1] as Point).y));
  const total = lengths[lengths.length - 1] as number;
  if (!(total > 0)) return null;
  let cursor = 1;
  return {
    total,
    closed,
    at(s: number) {
      const d = Math.min(total, Math.max(0, s));
      if (d < (lengths[cursor - 1] as number)) cursor = 1;
      while (cursor < pts.length - 1 && (lengths[cursor] as number) < d) cursor++;
      const a = pts[cursor - 1] as Point;
      const b = pts[cursor] as Point;
      const span = (lengths[cursor] as number) - (lengths[cursor - 1] as number);
      const k = span > 0 ? (d - (lengths[cursor - 1] as number)) / span : 0;
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      return { p: { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k }, t: { x: (b.x - a.x) / len, y: (b.y - a.y) / len } };
    },
  };
}

/** Polygons a stretch brush paints along one run. */
function stretchRun(run: Walker, strands: readonly Strand[], weight: number, profile: readonly WidthPoint[] | null): Point[][] {
  const steps = Math.max(8, Math.min(600, Math.ceil(run.total / 1.5)));
  const samples: { p: Point; n: Point; u: number; w: number }[] = [];
  for (let i = 0; i <= steps; i++) {
    const u = i / steps;
    const { p, t } = run.at(u * run.total);
    // Average the tangent a little either side so corners turn smoothly.
    const before = run.at(Math.max(0, u * run.total - 0.75)).t;
    const after = run.at(Math.min(run.total, u * run.total + 0.75)).t;
    const tx = before.x + after.x + t.x;
    const ty = before.y + after.y + t.y;
    const len = Math.hypot(tx, ty) || 1;
    samples.push({ p, n: { x: -ty / len, y: tx / len }, u, w: weight * (profile ? widthAt(profile, u) : 1) });
  }
  const out: Point[][] = [];
  for (const strand of strands) {
    const upper: Point[] = [];
    const lower: Point[] = [];
    for (const s of samples) {
      const c = strand.center(s.u) * s.w;
      const h = Math.max(0, strand.half(s.u)) * s.w;
      upper.push({ x: s.p.x + s.n.x * (c + h), y: s.p.y + s.n.y * (c + h) });
      lower.push({ x: s.p.x + s.n.x * (c - h), y: s.p.y + s.n.y * (c - h) });
    }
    out.push([...upper, ...lower.reverse()]);
  }
  return out;
}

/** The most stamps one layer's scatter brush may place. */
export const MAX_STAMPS = 4000;

function scatterRun(run: Walker, def: BrushDefinition, brush: StrokeBrush, weight: number, profile: readonly WidthPoint[] | null, random: () => number, budget: { left: number }): Point[][] {
  const settings = { ...def.defaults, ...brush };
  const size = Math.max(0.05, settings.size ?? 1) * weight;
  const gap = Math.max(0.1, settings.spacing ?? 1.5) * size;
  const jitter = settings.jitter ?? 0;
  const angle = ((settings.angle ?? 0) * Math.PI) / 180;
  const turn = settings.rotate !== false;
  const stamp = def.stamp ?? [];
  const out: Point[][] = [];
  const count = Math.max(1, Math.floor(run.total / gap) + (run.closed ? 0 : 1));
  const step = run.closed ? run.total / count : count > 1 ? run.total / (count - 1) : 0;
  for (let i = 0; i < count && budget.left > 0; i++, budget.left--) {
    const s = count === 1 && !run.closed ? run.total / 2 : i * step;
    const { p, t } = run.at(s);
    const u = s / run.total;
    const scale = size * (profile ? widthAt(profile, u) : 1) * (1 + jitter * (random() - 0.5));
    const across = jitter * size * (random() - 0.5);
    const a = (turn ? Math.atan2(t.y, t.x) : 0) + angle + jitter * Math.PI * (random() - 0.5);
    if (scale <= 1e-6) continue;
    const cos = Math.cos(a) * scale;
    const sin = Math.sin(a) * scale;
    const cx = p.x - t.y * across;
    const cy = p.y + t.x * across;
    out.push(stamp.map((q) => ({ x: cx + q.x * cos - q.y * sin, y: cy + q.x * sin + q.y * cos })));
  }
  return out;
}

/**
 * The polygons a brush paints along a network, in the network's space, to be
 * filled with the non-zero rule. Empty for no brush or no stroke.
 */
export function brushPolygons(network: VectorNetwork, weight: number, brush: StrokeBrush, profile: readonly WidthPoint[] | null = null): Point[][] {
  const def = brushDefinition(brush.id);
  if (!def || !(weight > 0)) return [];
  const random = seededRandom(brush.seed ?? 1);
  const budget = { left: MAX_STAMPS };
  const out: Point[][] = [];
  for (const raw of flattenRuns(network)) {
    const run = walker(raw.points, raw.closed);
    if (!run) continue;
    if (def.kind === 'STRETCH') out.push(...stretchRun(run, def.strands ?? [], weight, profile));
    else out.push(...scatterRun(run, def, brush, weight, profile, random, budget));
  }
  return out.filter((polygon) => polygon.length >= 3);
}

/** How far a brush can reach from the path, as a multiple of the stroke weight (for render bounds). */
export function brushReach(brush: StrokeBrush, profile: readonly WidthPoint[] | null): number {
  const def = brushDefinition(brush.id);
  if (!def) return 0;
  const most = profile ? Math.max(1, ...profile.map((p) => p.width)) : 1;
  if (def.kind === 'STRETCH') return most;
  const settings = { ...def.defaults, ...brush };
  return most * (settings.size ?? 1) * (1 + (settings.jitter ?? 0));
}
