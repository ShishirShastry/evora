import type { Keyframe, MotionProperty } from '../../document/motionTypes';
import type { BlendMode, Effect, GradientPaint, LayerPatch, LayerType, Paint, RGB, TextAlign } from '../../document/schema';
import { fontFromPdfName } from '../../import/pdf';
import type { PathCurve, Subpath } from '../../import/pathData';
import { applyToPoint, multiply, type Matrix } from '../../math/matrix';
import type { Point } from '../../math/geometry';
import { BOARD_KEY, clamp01, decodeDataUrl, easingFromBezier, finite, FormatImportError, ImageBin, imageFill, solid, subpathBounds, vectorFromSubpaths, warnOnce, type ImportedBoard, type ImportedDesign, type ImportedNode, type ImportedTrack } from '../common';

/**
 * Lottie (Bodymovin) animations, which is what After Effects exports for the
 * web and apps, as Evora frames with a motion timeline. A composition becomes
 * a frame; each layer a layer (shape layers' rectangles and ellipses as
 * themselves, other paths as vectors, fills, gradient fills and strokes),
 * text layers text, image layers pictures, solids rectangles, precomps
 * frames that clip, parented layers nested in their parent, track mattes
 * Evora masks. Keyframes of position, scale, rotation and opacity, of fill
 * colours and of rectangle sizes and corners become motion tracks with their
 * easing. What Evora's timeline cannot hold (path morphs, trim paths,
 * expressions, effects, 3D, time remapping) is listed.
 */

type Json = Record<string, unknown>;
const isObj = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const num = (v: unknown, fallback = 0): number => {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (Array.isArray(v) && typeof v[0] === 'number') return v[0];
  return fallback;
};
const vec = (v: unknown, fallback: number[]): number[] => (Array.isArray(v) ? v.map((x, i) => finite(x, fallback[i] ?? 0)) : typeof v === 'number' ? [v, v] : fallback);

export const MAX_LOTTIE_LAYERS = 20_000;

/** Whether parsed JSON looks like a Lottie animation. */
export function isLottieJson(value: unknown): value is Json {
  return isObj(value) && Array.isArray(value.layers) && typeof value.w === 'number' && typeof value.h === 'number' && ('fr' in value || 'op' in value || 'v' in value);
}

// --------------------------------------------------------------------- animated properties

interface Key {
  t: number;
  s: number[];
  /** Easing of the segment that leaves this key. */
  bezier: [number, number, number, number] | null;
  hold: boolean;
}

/** An animatable property's keys, or null when it is static. */
function keysOf(prop: unknown): Key[] | null {
  if (!isObj(prop)) return null;
  const k = prop.k;
  const animated = prop.a === 1 || (Array.isArray(k) && isObj(k[0]) && 't' in (k[0] as Json));
  if (!animated || !Array.isArray(k)) return null;
  const keys: Key[] = [];
  k.forEach((raw, index) => {
    if (!isObj(raw)) return;
    const previous = index > 0 && isObj(k[index - 1]) ? (k[index - 1] as Json) : null;
    // Old files give the end value on the key before ("e"); the last key may have only "t".
    const value = raw.s !== undefined ? raw.s : previous?.e;
    if (value === undefined) return;
    const o = isObj(raw.o) ? raw.o : null;
    const i = isObj(raw.i) ? raw.i : null;
    const bezier: [number, number, number, number] | null = o && i ? [num(o.x, 0.167), num(o.y, 0.167), num(i.x, 0.833), num(i.y, 0.833)] : null;
    keys.push({ t: finite(raw.t), s: vec(value, [0]), bezier, hold: raw.h === 1 });
  });
  return keys.length > 0 ? keys : null;
}

/** An animatable property's value at a moment (its first value when it is animated: the design is the first frame). */
function valueOf(prop: unknown, fallback: number[]): number[] {
  if (!isObj(prop)) return fallback;
  const keys = keysOf(prop);
  if (keys) return keys[0]?.s ?? fallback;
  return vec(prop.k, fallback);
}

/** Position, which may be given as separate x and y. */
function positionProp(ks: Json): { x: unknown; y: unknown; joint: unknown } {
  const p = ks.p;
  if (isObj(p) && p.s === true) return { x: p.x, y: p.y, joint: null };
  return { x: null, y: null, joint: p };
}

const BLEND_MODES: BlendMode[] = ['NORMAL', 'MULTIPLY', 'SCREEN', 'OVERLAY', 'DARKEN', 'LIGHTEN', 'COLOR_DODGE', 'COLOR_BURN', 'HARD_LIGHT', 'SOFT_LIGHT', 'DIFFERENCE', 'EXCLUSION', 'HUE', 'SATURATION', 'COLOR', 'LUMINOSITY'];

// --------------------------------------------------------------------- reading context

interface Ctx {
  root: Json;
  fr: number;
  ip: number;
  assets: Map<string, Json>;
  fonts: Map<string, Json>;
  bin: ImageBin;
  warnings: string[];
  tracks: ImportedTrack[];
  keySeq: number;
  count: number;
  /** Image bytes by path, for .lottie bundles and files beside the JSON. */
  files: (path: string) => Uint8Array | null;
  depth: number;
}

/** Frame number (in a composition whose layer started at `offset` frames) as milliseconds on the board's timeline. */
const toMs = (ctx: Ctx, frame: number, offset: number): number => Math.max(0, Math.round(((frame + offset - ctx.ip) / ctx.fr) * 1000));

function addTrack(ctx: Ctx, key: string, property: MotionProperty, keys: Key[], value: (s: number[]) => number | RGB, offset: number): void {
  const frames: Keyframe[] = [];
  keys.forEach((k, index) => {
    const next = keys[index + 1];
    const time = toMs(ctx, k.t, offset);
    const eased = k.bezier ? easingFromBezier(k.bezier) : { easing: 'LINEAR' as const };
    frames.push({ time, value: value(k.s), ...eased });
    // A hold key keeps its value until the next one: a key just before it, with the same value.
    if (k.hold && next) {
      const before = toMs(ctx, next.t, offset) - 1;
      if (before > time) frames.push({ time: before, value: value(k.s), easing: 'LINEAR' });
      (frames[frames.length - 1] as Keyframe).easing = 'LINEAR';
    }
  });
  const byTime = new Map<number, Keyframe>();
  for (const frame of frames) byTime.set(frame.time, frame);
  if (byTime.size > 0) ctx.tracks.push({ key, property, keyframes: [...byTime.values()].sort((a, b) => a.time - b.time) });
}

const nextKey = (ctx: Ctx): string => `L${++ctx.keySeq}`;

// --------------------------------------------------------------------- shapes

interface Geometry {
  subpaths: Subpath[];
  /** A rectangle or ellipse untouched by rotation: made as itself. */
  primitive?: { type: 'RECTANGLE' | 'ELLIPSE'; box: { x: number; y: number; width: number; height: number }; radius: number; sizeKeys: Key[] | null; radiusKeys: Key[] | null; scale: [number, number] };
}

interface Style {
  kind: 'fill' | 'stroke';
  item: Json;
  opacity: number;
}

const KAPPA = 0.5522847498;

function rectSubpath(cx: number, cy: number, w: number, h: number, r: number): Subpath {
  const x0 = cx - w / 2;
  const y0 = cy - h / 2;
  const x1 = cx + w / 2;
  const y1 = cy + h / 2;
  const rr = Math.min(r, w / 2, h / 2);
  const line = (a: Point, b: Point): PathCurve => ({ p0: a, p1: a, p2: b, p3: b });
  if (rr <= 0) {
    const pts = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
    return { closed: true, start: pts[0] as Point, curves: pts.map((p, i) => line(p, pts[(i + 1) % 4] as Point)) };
  }
  const k = rr * (1 - KAPPA);
  const curves: PathCurve[] = [
    line({ x: x0 + rr, y: y0 }, { x: x1 - rr, y: y0 }),
    { p0: { x: x1 - rr, y: y0 }, p1: { x: x1 - k, y: y0 }, p2: { x: x1, y: y0 + k }, p3: { x: x1, y: y0 + rr } },
    line({ x: x1, y: y0 + rr }, { x: x1, y: y1 - rr }),
    { p0: { x: x1, y: y1 - rr }, p1: { x: x1, y: y1 - k }, p2: { x: x1 - k, y: y1 }, p3: { x: x1 - rr, y: y1 } },
    line({ x: x1 - rr, y: y1 }, { x: x0 + rr, y: y1 }),
    { p0: { x: x0 + rr, y: y1 }, p1: { x: x0 + k, y: y1 }, p2: { x: x0, y: y1 - k }, p3: { x: x0, y: y1 - rr } },
    line({ x: x0, y: y1 - rr }, { x: x0, y: y0 + rr }),
    { p0: { x: x0, y: y0 + rr }, p1: { x: x0, y: y0 + k }, p2: { x: x0 + k, y: y0 }, p3: { x: x0 + rr, y: y0 } },
  ];
  return { closed: true, start: curves[0]?.p0 as Point, curves };
}

function ellipseSubpath(cx: number, cy: number, w: number, h: number): Subpath {
  const rx = w / 2;
  const ry = h / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  const top = { x: cx, y: cy - ry };
  const right = { x: cx + rx, y: cy };
  const bottom = { x: cx, y: cy + ry };
  const left = { x: cx - rx, y: cy };
  return {
    closed: true,
    start: top,
    curves: [
      { p0: top, p1: { x: cx + kx, y: top.y }, p2: { x: right.x, y: cy - ky }, p3: right },
      { p0: right, p1: { x: right.x, y: cy + ky }, p2: { x: cx + kx, y: bottom.y }, p3: bottom },
      { p0: bottom, p1: { x: cx - kx, y: bottom.y }, p2: { x: left.x, y: cy + ky }, p3: left },
      { p0: left, p1: { x: left.x, y: cy - ky }, p2: { x: cx - kx, y: top.y }, p3: top },
    ],
  };
}

function starSubpath(item: Json): Subpath {
  const [cx = 0, cy = 0] = valueOf(item.p, [0, 0]);
  const points = Math.max(3, Math.round(num(valueOf(item.pt, [5]))));
  const outer = num(valueOf(item.or, [50]));
  const inner = num(valueOf(item.ir, [25]));
  const rotation = (num(valueOf(item.r, [0])) * Math.PI) / 180;
  const star = num(item.sy, 1) === 1;
  const count = star ? points * 2 : points;
  const pts: Point[] = [];
  for (let i = 0; i < count; i++) {
    const radius = star && i % 2 === 1 ? inner : outer;
    const angle = rotation - Math.PI / 2 + (i * 2 * Math.PI) / count;
    pts.push({ x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) });
  }
  return { closed: true, start: pts[0] as Point, curves: pts.map((p, i) => ({ p0: p, p1: p, p2: pts[(i + 1) % pts.length] as Point, p3: pts[(i + 1) % pts.length] as Point })) };
}

function pathSubpath(value: unknown): Subpath | null {
  const shape = Array.isArray(value) ? value[0] : value;
  if (!isObj(shape)) return null;
  const v = arr(shape.v).map((p) => vec(p, [0, 0]));
  const i = arr(shape.i).map((p) => vec(p, [0, 0]));
  const o = arr(shape.o).map((p) => vec(p, [0, 0]));
  if (v.length === 0) return null;
  const pt = (a: number[]): Point => ({ x: a[0] ?? 0, y: a[1] ?? 0 });
  const curves: PathCurve[] = [];
  const closed = shape.c === true;
  const count = closed ? v.length : v.length - 1;
  for (let k = 0; k < count; k++) {
    const a = v[k] as number[];
    const b = v[(k + 1) % v.length] as number[];
    const ao = o[k] ?? [0, 0];
    const bi = i[(k + 1) % v.length] ?? [0, 0];
    curves.push({ p0: pt(a), p1: { x: (a[0] ?? 0) + (ao[0] ?? 0), y: (a[1] ?? 0) + (ao[1] ?? 0) }, p2: { x: (b[0] ?? 0) + (bi[0] ?? 0), y: (b[1] ?? 0) + (bi[1] ?? 0) }, p3: pt(b) });
  }
  return { closed, start: pt(v[0] as number[]), curves };
}

function transformSubpath(path: Subpath, m: Matrix): Subpath {
  const map = (p: Point): Point => applyToPoint(m, p);
  return { closed: path.closed, start: map(path.start), curves: path.curves.map((c) => ({ p0: map(c.p0), p1: map(c.p1), p2: map(c.p2), p3: map(c.p3) })) };
}

/** A transform (group "tr" or layer "ks") as a matrix: translate(p) · rotate(r) · scale(s) · translate(−a). */
function transformMatrix(tr: Json | null, options: { position?: boolean; rotation?: boolean; scale?: boolean } = {}): Matrix {
  if (!tr) return [1, 0, 0, 1, 0, 0];
  const [ax = 0, ay = 0] = valueOf(tr.a, [0, 0]);
  const pos = positionProp(tr);
  const [px = 0, py = 0] = pos.joint !== null ? valueOf(pos.joint, [0, 0]) : [num(valueOf(pos.x, [0])), num(valueOf(pos.y, [0]))];
  const [sx = 100, sy = 100] = valueOf(tr.s, [100, 100]);
  const r = (num(valueOf(tr.r ?? tr.rz, [0])) * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const p = options.position === false ? [0, 0] : [px, py];
  const s = options.scale === false ? [1, 1] : [sx / 100, sy / 100];
  const rot: Matrix = options.rotation === false ? [1, 0, 0, 1, 0, 0] : [cos, sin, -sin, cos, 0, 0];
  return multiply(multiply([1, 0, 0, 1, p[0] as number, p[1] as number], rot), multiply([s[0] as number, 0, 0, s[1] as number, 0, 0], [1, 0, 0, 1, -ax, -ay]));
}

const isTranslateScale = (m: Matrix): boolean => Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;

function gradientPaint(item: Json, bounds: { x: number; y: number; width: number; height: number }, m: Matrix, opacity: number): Paint | null {
  const g = isObj(item.g) ? item.g : {};
  const count = Math.max(0, Math.round(num(g.p, 0)));
  const data = valueOf(g.k, []);
  if (count < 1 || data.length < count * 4) return null;
  const stops = [];
  for (let i = 0; i < count; i++) {
    const position = clamp01(data[i * 4] ?? 0);
    let alpha = 1;
    const alphas = data.slice(count * 4);
    if (alphas.length >= 2) {
      // Opacity stops follow the colour stops as (position, alpha) pairs; the nearest is used.
      let best = Infinity;
      for (let j = 0; j + 1 < alphas.length; j += 2) {
        const d = Math.abs((alphas[j] as number) - position);
        if (d < best) {
          best = d;
          alpha = clamp01(alphas[j + 1] as number);
        }
      }
    }
    stops.push({ position, color: { r: clamp01(data[i * 4 + 1] ?? 0), g: clamp01(data[i * 4 + 2] ?? 0), b: clamp01(data[i * 4 + 3] ?? 0) }, opacity: alpha });
  }
  if (stops.length === 1) stops.push({ ...(stops[0] as (typeof stops)[number]), position: 1 });
  const start = applyToPoint(m, { x: valueOf(item.s, [0, 0])[0] ?? 0, y: valueOf(item.s, [0, 0])[1] ?? 0 });
  const end = applyToPoint(m, { x: valueOf(item.e, [0, 0])[0] ?? 0, y: valueOf(item.e, [0, 0])[1] ?? 0 });
  const unitPoint = (p: Point): Point => ({ x: bounds.width > 0 ? (p.x - bounds.x) / bounds.width : 0.5, y: bounds.height > 0 ? (p.y - bounds.y) / bounds.height : 0.5 });
  const type: GradientPaint['type'] = num(item.t, 1) === 2 ? 'GRADIENT_RADIAL' : 'GRADIENT_LINEAR';
  return { type, stops: stops.sort((a, b) => a.position - b.position), from: unitPoint(start), to: unitPoint(end), opacity: clamp01(opacity), visible: true };
}

const LINE_CAPS = ['NONE', 'NONE', 'ROUND', 'SQUARE'] as const;
const LINE_JOINS = ['MITER', 'MITER', 'ROUND', 'BEVEL'] as const;

/** One Evora layer for some paths and the styles that paint them. */
function styledNode(ctx: Ctx, geometry: Geometry[], styles: Style[], opacity: number, name: string, offset: number): ImportedNode | null {
  const subpaths = geometry.flatMap((g) => g.subpaths);
  const bounds = subpathBounds(subpaths);
  if (!bounds) return null;
  const fills: Paint[] = [];
  const strokes: Paint[] = [];
  const props: LayerPatch = {};
  let fillKeys: Key[] | null = null;
  let evenOdd = false;
  // The first style listed paints on top: Evora's paints are bottom first.
  for (const style of [...styles].reverse()) {
    const item = style.item;
    const itemOpacity = (num(valueOf(item.o, [100])) / 100) * style.opacity;
    if (keysOf(item.o)) warnOnce(ctx.warnings, 'Animated fill and stroke opacity was brought in at its first value.');
    if (item.ty === 'fl' || item.ty === 'st') {
      const [r = 0, g = 0, b = 0, a = 1] = valueOf(item.c, [0, 0, 0, 1]);
      const paint = solid({ r, g, b }, itemOpacity * clamp01(a));
      if (item.ty === 'fl') {
        fills.push(paint);
        if (num(item.r, 1) === 2) evenOdd = true;
        const keys = keysOf(item.c);
        if (keys) fillKeys = keys;
      } else {
        strokes.push(paint);
        props.strokeWeight = num(valueOf(item.w, [1]));
        props.strokeCap = LINE_CAPS[num(item.lc, 1)] ?? 'NONE';
        props.strokeJoin = LINE_JOINS[num(item.lj, 1)] ?? 'MITER';
        const dashes = arr(item.d).filter(isObj).filter((d) => d.n === 'd' || d.n === 'g').map((d) => num(valueOf(d.v, [0])));
        if (dashes.length > 0) props.dashPattern = dashes;
        if (keysOf(item.c)) warnOnce(ctx.warnings, 'Animated stroke colours were brought in at their first value.');
      }
    } else if (item.ty === 'gf' || item.ty === 'gs') {
      const paint = gradientPaint(item, bounds, [1, 0, 0, 1, 0, 0], itemOpacity);
      if (paint) (item.ty === 'gf' ? fills : strokes).push(paint);
      if (item.ty === 'gs') props.strokeWeight = num(valueOf(item.w, [1]));
      if (keysOf((item.g as Json | undefined)?.k)) warnOnce(ctx.warnings, 'Animated gradients were brought in at their first value.');
    }
  }
  if (fills.length === 0 && strokes.length === 0) return null;
  props.fills = fills;
  props.strokes = strokes;
  props.opacity = clamp01(opacity);
  props.name = name;
  const single = geometry.length === 1 ? geometry[0] : undefined;
  const prim = single?.primitive;
  let node: ImportedNode;
  if (prim) {
    node = { type: prim.type as LayerType, props: { ...props, ...prim.box, ...(prim.type === 'RECTANGLE' ? { cornerRadius: prim.radius } : {}) }, children: [] };
  } else {
    const made = vectorFromSubpaths(subpaths, evenOdd ? 'EVENODD' : 'NONZERO');
    if (!made) return null;
    node = { type: 'VECTOR', props: { ...props, ...made.props }, children: [] };
  }
  // Animated fill colours, rectangle sizes and corners become tracks of this layer.
  if (fillKeys && fills.length === 1) {
    node.key ??= nextKey(ctx);
    addTrack(ctx, node.key, 'fill', fillKeys, (s) => ({ r: clamp01(s[0] ?? 0), g: clamp01(s[1] ?? 0), b: clamp01(s[2] ?? 0) }), offset);
  } else if (fillKeys) warnOnce(ctx.warnings, 'Animated colours of shapes with several fills were brought in at their first value.');
  if (prim?.sizeKeys) {
    node.key ??= nextKey(ctx);
    addTrack(ctx, node.key, 'width', prim.sizeKeys, (s) => (s[0] ?? 0) * prim.scale[0], offset);
    addTrack(ctx, node.key, 'height', prim.sizeKeys, (s) => (s[1] ?? 0) * prim.scale[1], offset);
    warnOnce(ctx.warnings, 'Animated rectangle and ellipse sizes grow from the corner in Evora, not from the centre.');
  }
  if (prim?.radiusKeys && prim.type === 'RECTANGLE') {
    node.key ??= nextKey(ctx);
    addTrack(ctx, node.key, 'cornerRadius', prim.radiusKeys, (s) => (s[0] ?? 0) * prim.scale[0], offset);
  }
  return node;
}

/**
 * The layers of a shape group's items, top first. A fill or stroke paints
 * every path listed before it in its group (and in groups before it), as
 * Lottie does: paths that share their styles become one layer.
 */
function shapeItems(ctx: Ctx, items: unknown[], m: Matrix, opacity: number, offset: number, name: string): { nodes: ImportedNode[]; geometry: Geometry[] } {
  const list = items.filter(isObj).filter((item) => item.hd !== true);
  const trItem = list.find((item) => item.ty === 'tr');
  const local = trItem ? multiply(m, transformMatrix(trItem)) : m;
  const groupOpacity = trItem ? opacity * (num(valueOf(trItem.o, [100])) / 100) : opacity;
  if (trItem && (keysOf(trItem.p) || keysOf(trItem.s) || keysOf(trItem.r) || keysOf(trItem.o))) warnOnce(ctx.warnings, 'Animated transforms of groups inside shape layers were brought in at their first value.');
  const entries: { geometry: Geometry[]; index: number }[] = [];
  const styles: { style: Style; index: number }[] = [];
  const nested: ImportedNode[][] = [];
  list.forEach((item, index) => {
    switch (item.ty) {
      case 'gr': {
        // The group's own styles are applied inside it; styles after it in this list paint its paths too.
        const inner = shapeItems(ctx, arr(item.it), local, groupOpacity, offset, typeof item.nm === 'string' ? item.nm : name);
        nested[index] = inner.nodes;
        entries.push({ geometry: inner.geometry, index });
        break;
      }
      case 'rc': {
        const [cx = 0, cy = 0] = valueOf(item.p, [0, 0]);
        const [w = 0, h = 0] = valueOf(item.s, [0, 0]);
        const r = num(valueOf(item.r, [0]));
        if (keysOf(item.p)) warnOnce(ctx.warnings, 'Animated positions of rectangles and ellipses inside a layer were brought in at their first value.');
        const sub = transformSubpath(rectSubpath(cx, cy, w, h, r), local);
        const g: Geometry = { subpaths: [sub] };
        if (isTranslateScale(local)) {
          const a = applyToPoint(local, { x: cx - w / 2, y: cy - h / 2 });
          const b = applyToPoint(local, { x: cx + w / 2, y: cy + h / 2 });
          g.primitive = { type: 'RECTANGLE', box: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }, radius: r * Math.abs(local[0]), sizeKeys: keysOf(item.s), radiusKeys: keysOf(item.r), scale: [Math.abs(local[0]), Math.abs(local[3])] };
        }
        entries.push({ geometry: [g], index });
        break;
      }
      case 'el': {
        const [cx = 0, cy = 0] = valueOf(item.p, [0, 0]);
        const [w = 0, h = 0] = valueOf(item.s, [0, 0]);
        const sub = transformSubpath(ellipseSubpath(cx, cy, w, h), local);
        const g: Geometry = { subpaths: [sub] };
        if (isTranslateScale(local)) {
          const a = applyToPoint(local, { x: cx - w / 2, y: cy - h / 2 });
          const b = applyToPoint(local, { x: cx + w / 2, y: cy + h / 2 });
          g.primitive = { type: 'ELLIPSE', box: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) }, radius: 0, sizeKeys: keysOf(item.s), radiusKeys: null, scale: [Math.abs(local[0]), Math.abs(local[3])] };
        }
        entries.push({ geometry: [g], index });
        break;
      }
      case 'sr':
        entries.push({ geometry: [{ subpaths: [transformSubpath(starSubpath(item), local)] }], index });
        break;
      case 'sh': {
        if (keysOf(item.ks)) warnOnce(ctx.warnings, 'Path morphing (animated paths) was brought in at its first frame.');
        const value = isObj(item.ks) ? (keysOf(item.ks)?.[0] ? (Array.isArray((item.ks.k as Json[])[0]?.s) ? ((item.ks.k as Json[])[0]?.s as unknown[])[0] : null) : item.ks.k) : null;
        const sub = pathSubpath(value);
        if (sub) entries.push({ geometry: [{ subpaths: [transformSubpath(sub, local)] }], index });
        break;
      }
      case 'fl':
      case 'st':
      case 'gf':
      case 'gs':
        styles.push({ style: { kind: item.ty === 'fl' || item.ty === 'gf' ? 'fill' : 'stroke', item, opacity: groupOpacity }, index });
        break;
      case 'tr':
        break;
      case 'tm':
        warnOnce(ctx.warnings, 'Trim paths were left out (paths are drawn whole).');
        break;
      case 'rd':
        warnOnce(ctx.warnings, 'Round corners (shape modifier) were left out.');
        break;
      case 'mm':
        warnOnce(ctx.warnings, 'Merge paths were left out (paths are drawn separately).');
        break;
      case 'rp':
        warnOnce(ctx.warnings, 'Repeaters were left out (one copy is drawn).');
        break;
      default:
        if (typeof item.ty === 'string') warnOnce(ctx.warnings, `Shape items of type “${item.ty}” were left out.`);
    }
  });
  // Layers top first (Lottie draws the first item on top): nested groups where they are listed, and
  // one layer for each run of styles that paint the same paths, where the run's first style is listed.
  const placed: { index: number; nodes: ImportedNode[] }[] = [];
  list.forEach((item, index) => {
    if (item.ty === 'gr' && nested[index]) placed.push({ index, nodes: nested[index] as ImportedNode[] });
  });
  let run: { index: number; geometry: Geometry[]; styles: Style[] } | null = null;
  const flush = (): void => {
    if (!run) return;
    const node = styledNode(ctx, run.geometry, run.styles, groupOpacity, name, offset);
    if (node) placed.push({ index: run.index, nodes: [node] });
    run = null;
  };
  for (const { style, index } of styles) {
    const geometry = entries.filter((e) => e.index < index).flatMap((e) => e.geometry);
    if (geometry.length === 0) continue;
    if (run && (run as { geometry: Geometry[] }).geometry.length === geometry.length) (run as { styles: Style[] }).styles.push(style);
    else {
      flush();
      run = { index, geometry, styles: [style] };
    }
  }
  flush();
  const nodes = placed.sort((a, b) => a.index - b.index).flatMap((entry) => entry.nodes);
  return { nodes, geometry: entries.flatMap((e) => e.geometry) };
}

// --------------------------------------------------------------------- layers

function fontOf(ctx: Ctx, fName: string): { family: string; weight: number; italic: boolean } {
  const font = ctx.fonts.get(fName);
  const family = typeof font?.fFamily === 'string' ? font.fFamily : null;
  const style = typeof font?.fStyle === 'string' ? font.fStyle : '';
  const parsed = fontFromPdfName(`${(family ?? fName).replace(/\s+/g, '')}-${style || 'Regular'}`);
  return { family: family ?? parsed.family, weight: parsed.weight, italic: parsed.italic };
}

const JUSTIFY: TextAlign[] = ['LEFT', 'RIGHT', 'CENTER', 'JUSTIFIED', 'JUSTIFIED', 'JUSTIFIED', 'JUSTIFIED'];

function textContent(ctx: Ctx, layer: Json): ImportedNode | null {
  const t = isObj(layer.t) ? layer.t : null;
  const d = t && isObj(t.d) ? t.d : null;
  const first = d ? arr(d.k).filter(isObj)[0] : undefined;
  const s = first && isObj(first.s) ? first.s : null;
  if (!s) return null;
  if (arr(d?.k).length > 1) warnOnce(ctx.warnings, 'Text that changes over time was brought in with its first text.');
  if (t && arr(t.a).length > 0) warnOnce(ctx.warnings, 'Text animators were left out.');
  const size = num(s.s, 16);
  const font = fontOf(ctx, typeof s.f === 'string' ? s.f : 'Inter');
  const [r = 0, g = 0, b = 0] = vec(s.fc, [0, 0, 0]);
  const characters = String(s.t ?? '').replace(/\r\n?|\u0003/g, '\n');
  const lineHeight = num(s.lh, size * 1.2);
  const box = Array.isArray(s.sz) ? vec(s.sz, [0, 0]) : null;
  const at = Array.isArray(s.ps) ? vec(s.ps, [0, 0]) : null;
  const lines = characters.split('\n').length;
  const align = JUSTIFY[num(s.j, 0)] ?? 'LEFT';
  const estimatedWidth = Math.max(...characters.split('\n').map((line) => line.length)) * size * 0.55;
  const width = box ? (box[0] ?? 0) : estimatedWidth;
  // Point text sits on its baseline at the layer's origin; centred and right aligned text around it.
  const x = box && at ? (at[0] ?? 0) : align === 'CENTER' ? -width / 2 : align === 'RIGHT' ? -width : 0;
  const y = box && at ? (at[1] ?? 0) : -size * 0.8;
  return {
    type: 'TEXT',
    props: {
      x,
      y,
      width: Math.max(1, width),
      height: box ? (box[1] ?? lineHeight) : lineHeight * lines,
      characters,
      fontFamily: font.family,
      fontWeight: font.weight,
      italic: font.italic,
      fontSize: size,
      lineHeight,
      letterSpacing: (num(s.tr, 0) / 1000) * size,
      textAlign: align,
      textAutoResize: box ? 'HEIGHT' : 'WIDTH_AND_HEIGHT',
      fills: [solid({ r: clamp01(r), g: clamp01(g), b: clamp01(b) })],
    } as LayerPatch,
    children: [],
  };
}

async function imageContent(ctx: Ctx, asset: Json | undefined): Promise<ImportedNode | null> {
  if (!asset) return null;
  const w = num(asset.w, 100);
  const h = num(asset.h, 100);
  const path = typeof asset.p === 'string' ? asset.p : '';
  const dir = typeof asset.u === 'string' ? asset.u : '';
  let bytes: Uint8Array | null = null;
  let mimeType: string | undefined;
  if (path.startsWith('data:')) {
    const decoded = decodeDataUrl(path);
    bytes = decoded?.bytes ?? null;
    mimeType = decoded?.mimeType;
  } else if (path) bytes = ctx.files(`${dir}${path}`) ?? ctx.files(path) ?? ctx.files(`images/${path}`) ?? ctx.files(`i/${path}`);
  if (!bytes) {
    warnOnce(ctx.warnings, `Images that are not inside the file (${path || 'no name'}) were brought in as grey boxes.`);
    return { type: 'RECTANGLE', props: { x: 0, y: 0, width: w, height: h, fills: [solid({ r: 0.8, g: 0.8, b: 0.8 })] }, children: [] };
  }
  const { hash } = await ctx.bin.add(bytes, path || 'image', mimeType);
  return { type: 'RECTANGLE', props: { x: 0, y: 0, width: w, height: h, fills: [imageFill(hash, 'FILL')] }, children: [] };
}

/** A layer's own content, in its own space (where its anchor point is). */
async function layerContent(ctx: Ctx, layer: Json, offset: number): Promise<{ nodes: ImportedNode[]; clipBox: { width: number; height: number } | null; precomp: Json | null }> {
  const name = typeof layer.nm === 'string' ? layer.nm : 'Layer';
  switch (layer.ty) {
    case 4: {
      const { nodes } = shapeItems(ctx, arr(layer.shapes), [1, 0, 0, 1, 0, 0], 1, offset, name);
      return { nodes, clipBox: null, precomp: null };
    }
    case 1: {
      const color = typeof layer.sc === 'string' ? layer.sc : '#000000';
      const parsed = /^#?([0-9a-f]{6})/i.exec(color);
      const n = parsed ? parseInt(parsed[1] as string, 16) : 0;
      const rgb: RGB = { r: ((n >> 16) & 255) / 255, g: ((n >> 8) & 255) / 255, b: (n & 255) / 255 };
      return { nodes: [{ type: 'RECTANGLE', props: { name, x: 0, y: 0, width: num(layer.sw, 100), height: num(layer.sh, 100), fills: [solid(rgb)] }, children: [] }], clipBox: null, precomp: null };
    }
    case 2: {
      const node = await imageContent(ctx, ctx.assets.get(String(layer.refId)));
      if (node) node.props.name = name;
      return { nodes: node ? [node] : [], clipBox: null, precomp: null };
    }
    case 5: {
      const node = textContent(ctx, layer);
      if (node) node.props.name = name;
      return { nodes: node ? [node] : [], clipBox: null, precomp: null };
    }
    case 0: {
      const asset = ctx.assets.get(String(layer.refId)) ?? null;
      return { nodes: [], clipBox: { width: num(layer.w, num(ctx.root.w, 100)), height: num(layer.h, num(ctx.root.h, 100)) }, precomp: asset };
    }
    case 3:
      return { nodes: [], clipBox: null, precomp: null };
    default:
      warnOnce(ctx.warnings, `Layers of type ${String(layer.ty)} (audio, camera, data and the like) were left out.`);
      return { nodes: [], clipBox: null, precomp: null };
  }
}

/** Moves (and scales) an imported layer tree by `(p − anchor) · scale + offset`. Only translation and scale. */
function mapTree(nodes: ImportedNode[], anchor: Point, scale: [number, number], offset: Point): void {
  for (const node of nodes) {
    if (node.type === 'GROUP') {
      mapTree(node.children, anchor, scale, offset);
      continue;
    }
    const p = node.props;
    const x = ((p.x ?? 0) - anchor.x) * scale[0] + offset.x;
    const y = ((p.y ?? 0) - anchor.y) * scale[1] + offset.y;
    const w = (p.width ?? 0) * Math.abs(scale[0]);
    const h = (p.height ?? 0) * Math.abs(scale[1]);
    p.x = scale[0] < 0 ? x - w : x;
    p.y = scale[1] < 0 ? y - h : y;
    p.width = w;
    p.height = h;
    const withNetwork = p as LayerPatch & { network?: { vertices: { x: number; y: number }[]; segments: { start: number; end: number; tangentStart: Point; tangentEnd: Point }[] } };
    if (withNetwork.network && (scale[0] !== 1 || scale[1] !== 1)) {
      const sx = scale[0];
      const sy = scale[1];
      const ox = sx < 0 ? w : 0;
      const oy = sy < 0 ? h : 0;
      withNetwork.network = {
        vertices: withNetwork.network.vertices.map((v) => ({ ...v, x: v.x * sx + ox, y: v.y * sy + oy })),
        segments: withNetwork.network.segments.map((s) => ({ ...s, tangentStart: { x: s.tangentStart.x * sx, y: s.tangentStart.y * sy }, tangentEnd: { x: s.tangentEnd.x * sx, y: s.tangentEnd.y * sy } })),
      };
    }
    if (node.type === 'TEXT') {
      if (p.fontSize) p.fontSize = p.fontSize * Math.abs(scale[1]);
      if (typeof p.lineHeight === 'number') p.lineHeight = p.lineHeight * Math.abs(scale[1]);
    }
  }
}

/** `mapTree`, and the same change to the position and size tracks of the layers moved (groups are looked into). */
function moveNodes(ctx: Ctx, nodes: ImportedNode[], anchor: Point, scale: [number, number], offset: Point): void {
  mapTree(nodes, anchor, scale, offset);
  const keys = new Set<string>();
  const collect = (list: ImportedNode[]): void => {
    for (const node of list) {
      if (node.key) keys.add(node.key);
      if (node.type === 'GROUP') collect(node.children);
    }
  };
  collect(nodes);
  for (const track of ctx.tracks) {
    if (!keys.has(track.key)) continue;
    const change = (v: number): number => {
      switch (track.property) {
        case 'x':
          return (v - anchor.x) * scale[0] + offset.x;
        case 'y':
          return (v - anchor.y) * scale[1] + offset.y;
        case 'width':
        case 'cornerRadius':
          return v * Math.abs(scale[0]);
        case 'height':
          return v * Math.abs(scale[1]);
        default:
          return v;
      }
    };
    track.keyframes = track.keyframes.map((frame) => (typeof frame.value === 'number' ? { ...frame, value: change(frame.value) } : frame));
  }
}

function boundsOf(nodes: ImportedNode[]): { x: number; y: number; width: number; height: number } | null {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const visit = (list: ImportedNode[]): void => {
    for (const node of list) {
      if (node.type === 'GROUP') {
        visit(node.children);
        continue;
      }
      const x = node.props.x ?? 0;
      const y = node.props.y ?? 0;
      minX = Math.min(minX, x);
      minY = Math.min(minY, y);
      maxX = Math.max(maxX, x + (node.props.width ?? 0));
      maxY = Math.max(maxY, y + (node.props.height ?? 0));
    }
  };
  visit(nodes);
  return Number.isFinite(minX) ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY } : null;
}

/** Tracks for a layer's transform (in the space of what it is in: `origin` is where its anchor lands for position 0). */
function transformTracks(ctx: Ctx, key: string, ks: Json, toBox: Point, offset: number, baseScale: [number, number], container: boolean): void {
  const pos = positionProp(ks);
  if (pos.joint !== null) {
    const keys = keysOf(pos.joint);
    if (keys) {
      addTrack(ctx, key, 'x', keys, (s) => (s[0] ?? 0) * baseScale[0] + toBox.x, offset);
      addTrack(ctx, key, 'y', keys, (s) => (s[1] ?? 0) * baseScale[1] + toBox.y, offset);
      const raw = isObj(pos.joint) ? arr(pos.joint.k).filter(isObj) : [];
      if (raw.some((k) => arr(k.to).some((v) => num(v) !== 0) || arr(k.ti).some((v) => num(v) !== 0))) warnOnce(ctx.warnings, 'Curved motion paths were brought in as straight moves between keyframes.');
    }
  } else {
    const kx = keysOf(pos.x);
    const ky = keysOf(pos.y);
    if (kx) addTrack(ctx, key, 'x', kx, (s) => (s[0] ?? 0) * baseScale[0] + toBox.x, offset);
    if (ky) addTrack(ctx, key, 'y', ky, (s) => (s[0] ?? 0) * baseScale[1] + toBox.y, offset);
  }
  const rk = keysOf(ks.r ?? ks.rz);
  if (rk) addTrack(ctx, key, 'rotation', rk, (s) => s[0] ?? 0, offset);
  const sk = keysOf(ks.s);
  if (sk) {
    if (sk.some((k) => Math.abs((k.s[0] ?? 100) - (k.s[1] ?? 100)) > 0.01)) warnOnce(ctx.warnings, 'Scale animated differently across and down was brought in as one scale (across).');
    if (container) warnOnce(ctx.warnings, 'Animated scale of layers with several shapes or of precomps scales their box in Evora, not what is in it.');
    addTrack(ctx, key, 'scale', sk, (s) => (s[0] ?? 100) / 100, offset);
  }
  const ok = keysOf(ks.o);
  if (ok) addTrack(ctx, key, 'opacity', ok, (s) => clamp01((s[0] ?? 100) / 100), offset);
  for (const k of ['a', 'sk', 'sa']) if (keysOf(ks[k])) warnOnce(ctx.warnings, 'Animated anchor points and skew were brought in at their first value.');
}

/** A layer's in and out points as an opacity track, when it is not on for the whole composition. */
function visibilityTrack(ctx: Ctx, key: string, layer: Json, comp: { ip: number; op: number }, offset: number, opacity: number): void {
  const ip = num(layer.ip, comp.ip);
  const op = num(layer.op, comp.op);
  if (ip <= comp.ip && op >= comp.op) return;
  const frames: Keyframe[] = [];
  const at = (frame: number): number => toMs(ctx, frame, offset);
  if (ip > comp.ip) frames.push({ time: 0, value: 0, easing: 'LINEAR' }, { time: Math.max(0, at(ip) - 1), value: 0, easing: 'LINEAR' }, { time: at(ip), value: opacity, easing: 'LINEAR' });
  else frames.push({ time: 0, value: opacity, easing: 'LINEAR' });
  if (op < comp.op) frames.push({ time: Math.max(0, at(op) - 1), value: opacity, easing: 'LINEAR' }, { time: at(op), value: 0, easing: 'LINEAR' });
  const byTime = new Map<number, Keyframe>();
  for (const frame of frames) byTime.set(frame.time, frame);
  ctx.tracks.push({ key, property: 'opacity', keyframes: [...byTime.values()].sort((a, b) => a.time - b.time) });
}

/**
 * The layers of a composition, bottom first, placed in a space where the
 * composition's top-left corner is `origin` and lengths are times `scale`.
 */
async function readComposition(ctx: Ctx, layers: unknown[], comp: { ip: number; op: number; w: number; h: number }, offset: number): Promise<ImportedNode[]> {
  ctx.depth++;
  if (ctx.depth > 30) {
    warnOnce(ctx.warnings, 'Precomps nested more than 30 deep were left out.');
    ctx.depth--;
    return [];
  }
  const list = layers.filter(isObj);
  const byIndex = new Map<number, Json>();
  for (const layer of list) if (typeof layer.ind === 'number') byIndex.set(layer.ind, layer);
  const childrenOf = new Map<number | null, Json[]>();
  for (const layer of list) {
    const parent = typeof layer.parent === 'number' && byIndex.has(layer.parent) ? layer.parent : null;
    const siblings = childrenOf.get(parent) ?? [];
    siblings.push(layer);
    childrenOf.set(parent, siblings);
  }

  /** One layer and the layers parented to it, as one node in its parent's space (parent anchor at `parentAnchor`, mapped to `parentOrigin`). */
  const build = async (layer: Json, parentMap: { anchor: Point; scale: [number, number]; origin: Point }): Promise<ImportedNode | null> => {
    ctx.count++;
    if (ctx.count > MAX_LOTTIE_LAYERS) {
      warnOnce(ctx.warnings, `Only the first ${MAX_LOTTIE_LAYERS} layers were brought in.`);
      return null;
    }
    const name = typeof layer.nm === 'string' ? layer.nm : 'Layer';
    const ks = isObj(layer.ks) ? layer.ks : {};
    if (layer.ddd === 1) warnOnce(ctx.warnings, '3D layers were brought in flat.');
    if (isObj(ks.p) && (ks.p as Json).x !== undefined && typeof (ks.p as Json).x === 'string') warnOnce(ctx.warnings, 'Expressions were left out.');
    if (arr(layer.ef).length > 0) warnOnce(ctx.warnings, 'Layer effects were left out.');
    if (arr(layer.masksProperties).length > 0) warnOnce(ctx.warnings, 'Layer masks (masks drawn on a layer) were left out.');
    if (layer.tm !== undefined) warnOnce(ctx.warnings, 'Time remapping was left out.');
    const layerOffset = offset + num(layer.st, 0);
    const content = await layerContent(ctx, layer, layerOffset);
    const kids = childrenOf.get(typeof layer.ind === 'number' ? layer.ind : -1e9) ?? [];
    const [ax = 0, ay = 0] = valueOf(ks.a, [0, 0]);
    const anchor = { x: ax, y: ay };
    const pos = positionProp(ks);
    const [px = 0, py = 0] = pos.joint !== null ? valueOf(pos.joint, [0, 0]) : [num(valueOf(pos.x, [0])), num(valueOf(pos.y, [0]))];
    const [sx = 100, sy = 100] = valueOf(ks.s, [100, 100]);
    const scaleAnimated = keysOf(ks.s) !== null;
    // A static scale is drawn into the layer; an animated one stays a track.
    const own: [number, number] = scaleAnimated ? [1, 1] : [sx / 100, sy / 100];
    const cumulative: [number, number] = [own[0] * parentMap.scale[0], own[1] * parentMap.scale[1]];
    const rotation = num(valueOf(ks.r ?? ks.rz, [0]));
    const opacity = clamp01(num(valueOf(ks.o, [100])) / 100);
    const rotates = rotation !== 0 || keysOf(ks.r ?? ks.rz) !== null;
    // Where the anchor lands in the parent's space.
    const at = { x: (px - parentMap.anchor.x) * parentMap.scale[0] + parentMap.origin.x, y: (py - parentMap.anchor.y) * parentMap.scale[1] + parentMap.origin.y };
    const blend = BLEND_MODES[num(layer.bm, 0)] ?? 'NORMAL';
    const common: LayerPatch = { name, visible: layer.hd !== true, blendMode: blend };

    const precompLayers = content.precomp ? arr(content.precomp.layers) : [];
    const contentNodes = content.nodes;
    const single = contentNodes.length === 1 && kids.length === 0 && !content.precomp && contentNodes[0]?.type !== 'GROUP' ? contentNodes[0] : undefined;
    const singleBox = single ? { x: single.props.x ?? 0, y: single.props.y ?? 0, width: single.props.width ?? 0, height: single.props.height ?? 0 } : null;
    const centred = singleBox ? Math.abs(singleBox.x + singleBox.width / 2 - anchor.x) < 0.5 && Math.abs(singleBox.y + singleBox.height / 2 - anchor.y) < 0.5 : false;
    const key = nextKey(ctx);

    if (single && singleBox && (centred || (!rotates && !scaleAnimated))) {
      // The layer is its one shape: placed where the anchor puts it.
      moveNodes(ctx, [single], anchor, cumulative, at);
      Object.assign(single.props, common, { rotation, opacity: clamp01((single.props.opacity ?? 1) * opacity) });
      const leafKey = single.key ?? key;
      single.key = leafKey;
      const toBox = { x: (single.props.x ?? 0) - at.x, y: (single.props.y ?? 0) - at.y };
      transformTracks(ctx, leafKey, ks, { x: toBox.x - parentMap.anchor.x * parentMap.scale[0] + parentMap.origin.x, y: toBox.y - parentMap.anchor.y * parentMap.scale[1] + parentMap.origin.y }, layerOffset, parentMap.scale, false);
      visibilityTrack(ctx, leafKey, layer, comp, offset, single.props.opacity ?? 1);
      return single;
    }

    // Otherwise a frame centred on the anchor, so turning and scaling it turn and scale about the anchor.
    moveNodes(ctx, contentNodes, anchor, cumulative, { x: 0, y: 0 });
    let clip = false;
    let children = contentNodes;
    if (content.precomp && content.clipBox) {
      const inner = await readComposition(ctx, precompLayers, { ip: comp.ip - num(layer.st, 0), op: comp.op - num(layer.st, 0), w: content.clipBox.width, h: content.clipBox.height }, layerOffset);
      // The precomp's own space (top-left at 0, 0) into the layer's.
      moveNodes(ctx, inner, { x: 0, y: 0 }, cumulative, { x: -anchor.x * cumulative[0], y: -anchor.y * cumulative[1] });
      children = [...inner];
      clip = true;
    } else if (content.precomp === null && layer.ty === 0) warnOnce(ctx.warnings, 'A precomp whose composition is missing was left out.');
    const childNodes: ImportedNode[] = [];
    for (const kid of [...kids].reverse()) {
      const made = await build(kid, { anchor, scale: cumulative, origin: { x: 0, y: 0 } });
      if (made) childNodes.push(made);
    }
    children = [...children, ...childNodes];
    const box = clip && content.clipBox ? { x: -anchor.x * cumulative[0], y: -anchor.y * cumulative[1], width: content.clipBox.width * cumulative[0], height: content.clipBox.height * cumulative[1] } : boundsOf(children) ?? { x: 0, y: 0, width: 1, height: 1 };
    const rx = Math.max(Math.abs(box.x), Math.abs(box.x + box.width), 0.5);
    const ry = Math.max(Math.abs(box.y), Math.abs(box.y + box.height), 0.5);
    // Content was placed with the anchor at 0, 0: it moves to the frame's centre.
    moveNodes(ctx, children, { x: 0, y: 0 }, [1, 1], { x: rx, y: ry });
    let frameChildren = children;
    if (clip) {
      // A clipping frame inside the centred frame holds the precomp at its size.
      const clipFrame: ImportedNode = { type: 'FRAME', props: { name: `${name} (composition)`, x: box.x + rx, y: box.y + ry, width: box.width, height: box.height, fills: [], clipsContent: true }, children: [] };
      moveNodes(ctx, children.slice(0, children.length - childNodes.length), { x: box.x + rx, y: box.y + ry }, [1, 1], { x: 0, y: 0 });
      clipFrame.children = children.slice(0, children.length - childNodes.length);
      frameChildren = [clipFrame, ...childNodes];
    }
    const frame: ImportedNode = {
      type: 'FRAME',
      key,
      props: { ...common, x: at.x - rx, y: at.y - ry, width: rx * 2, height: ry * 2, rotation, opacity: childNodes.length > 0 ? 1 : opacity, fills: [], clipsContent: false },
      children: frameChildren,
    };
    if (childNodes.length > 0 && opacity < 1) {
      for (const node of contentNodes) node.props.opacity = (node.props.opacity ?? 1) * opacity;
      warnOnce(ctx.warnings, 'The opacity of parent layers was applied to their own shapes only, as in After Effects.');
    }
    transformTracks(ctx, key, ks, { x: -rx - parentMap.anchor.x * parentMap.scale[0] + parentMap.origin.x, y: -ry - parentMap.anchor.y * parentMap.scale[1] + parentMap.origin.y }, layerOffset, parentMap.scale, true);
    visibilityTrack(ctx, key, layer, comp, offset, frame.props.opacity ?? 1);
    if (layer.ty === 3 && children.length === 0) return null;
    return frame;
  };

  // Layers are listed top first; Evora's are bottom first. Mattes ("td") clip the layer listed after them.
  const roots = childrenOf.get(null) ?? [];
  const out: ImportedNode[] = [];
  const top: ImportedNode[] = [];
  let matte: { node: ImportedNode; type: number } | null = null;
  for (let i = 0; i < roots.length; i++) {
    const layer = roots[i] as Json;
    const node = await build(layer, { anchor: { x: 0, y: 0 }, scale: [1, 1], origin: { x: 0, y: 0 } });
    if (layer.td === 1 || layer.td === true) {
      matte = node ? { node, type: 0 } : null;
      continue;
    }
    if (!node) continue;
    const tt = num(layer.tt, 0) || (isObj(layer.tp) ? 1 : 0);
    if (tt > 0 && matte) {
      const maskNode = matte.node;
      Object.assign(maskNode.props, { isMask: true, maskType: tt === 3 || tt === 4 ? 'LUMINANCE' : 'ALPHA', maskInverted: tt === 2 || tt === 4, visible: true });
      top.push({ type: 'GROUP', props: { name: `${node.props.name ?? 'Layer'} (matte)` }, children: [maskNode, node] });
    } else top.push(node);
    matte = null;
  }
  out.push(...top.reverse());
  ctx.depth--;
  return out;
}

export interface LottieReadOptions {
  /** Bytes of files beside the animation (a .lottie bundle's images). */
  files?: (path: string) => Uint8Array | null;
  hash: (bytes: Uint8Array) => Promise<string>;
  name?: string;
}

/** Reads a Lottie animation (parsed JSON) into one board with a motion timeline. */
export async function readLottieDesign(json: unknown, options: LottieReadOptions): Promise<ImportedDesign> {
  if (!isLottieJson(json)) throw new FormatImportError('This is not a Lottie animation (no layers, width or height).');
  const fr = num(json.fr, 30) || 30;
  const ip = num(json.ip, 0);
  const op = num(json.op, ip + fr);
  const ctx: Ctx = { root: json, fr, ip, assets: new Map(), fonts: new Map(), bin: new ImageBin(options.hash), warnings: [], tracks: [], keySeq: 0, count: 0, files: options.files ?? (() => null), depth: 0 };
  for (const asset of arr(json.assets)) if (isObj(asset) && asset.id !== undefined) ctx.assets.set(String(asset.id), asset);
  const fonts = isObj(json.fonts) ? arr(json.fonts.list) : [];
  for (const font of fonts) if (isObj(font) && typeof font.fName === 'string') ctx.fonts.set(font.fName, font);
  if (arr(json.chars).length > 0) warnOnce(ctx.warnings, 'Text drawn from glyph outlines in the file uses installed fonts instead.');
  const w = num(json.w, 100);
  const h = num(json.h, 100);
  const layers = await readComposition(ctx, arr(json.layers), { ip, op, w, h }, 0);
  const name = (typeof json.nm === 'string' && json.nm) || options.name || 'Lottie';
  const duration = Math.max(1, Math.round(((op - ip) / fr) * 1000));
  const board: ImportedBoard = { name, width: w, height: h, fills: [], clipsContent: true, layers, motion: { duration, loop: true, tracks: ctx.tracks } };
  if (arr(json.markers).length > 0) warnOnce(ctx.warnings, 'Markers were left out.');
  void BOARD_KEY;
  return { format: 'Lottie', pages: [{ name, boards: [board] }], images: ctx.bin.images, warnings: ctx.warnings };
}

/** Effects Lottie layers carry that Evora has (drop shadows), from an Evora effect list. Used by the writer. */
export type { Effect };
