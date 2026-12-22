import type { LayerNode, Paint, RegionFill, VectorNetwork, VectorNode, VectorSegment, WindingRule } from '../document/schema';
import type { Point } from '../math/geometry';
import { applyToPoint, invert, multiply } from '../math/matrix';
import { getLocalMatrix } from '../scene/tree';
import { hasVisiblePaint } from '../scene/shapes';
import { cubicAt, flattenCubic } from './bezier';
import { roundedNetworkOf } from './corners';
import { networkGeometry, pointInNetworkFill, stepCubic, type PathStep } from './network';
import { displayNetworkOf } from './pathEffects';

/**
 * The regions of a vector network: every area its segments enclose, down to
 * the smallest, each with the holes in it. A region can be given fills of its
 * own (`VectorNode.regionFills`), as the Paint bucket does; the others show
 * the layer's.
 *
 * A region is known by the segments that bound it. Those stay the same when
 * points move, when corners are rounded (rounding only adds segments) and
 * when the layer is flipped or resized, so its fills stay with it. When
 * segments come or go, each new region takes the fills of the old region it
 * lies in (`carryRegionFills`).
 */
export interface Region {
  /** What the region is known by: the indices of the segments that bound it, holes included, in ascending order. */
  segments: number[];
  /** Its outline, then the outline of each hole in it, as steps on `network`. */
  loops: PathStep[][];
  /** The network `loops` refers to: the one asked about, with the straight lines that close its open paths. */
  network: VectorNetwork;
  /** `loops` as polygons, to be filled by the even-odd rule. */
  polygons: Point[][];
  /** A point well inside it. */
  inside: Point;
  /** Whether the layer's own fills cover it, going by the fill rule. */
  filled: boolean;
}

function signedArea(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j] as Point;
    const b = points[i] as Point;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum;
}

/** Whether a point is inside polygons filled by the even-odd rule. */
export function insidePolygons(polygons: readonly (readonly Point[])[], p: Point): boolean {
  let inside = false;
  for (const polygon of polygons) {
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const a = polygon[j] as Point;
      const b = polygon[i] as Point;
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
  }
  return inside;
}

/** A point well inside polygons filled by the even-odd rule: the middle of the widest stretch met by a few level lines. */
function pointInside(polygons: readonly (readonly Point[])[]): Point {
  let top = Infinity;
  let bottom = -Infinity;
  for (const p of polygons[0] ?? []) {
    top = Math.min(top, p.y);
    bottom = Math.max(bottom, p.y);
  }
  let best: Point = polygons[0]?.[0] ?? { x: 0, y: 0 };
  let widest = -1;
  // Not at even fractions, where the points of regular drawings are.
  for (const f of [0.4931, 0.2713, 0.7307, 0.1319, 0.8693, 0.3907, 0.6101, 0.0411, 0.9587]) {
    const y = top + (bottom - top) * f;
    const xs: number[] = [];
    for (const polygon of polygons) {
      for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
        const a = polygon[j] as Point;
        const b = polygon[i] as Point;
        if (a.y > y !== b.y > y) xs.push(((b.x - a.x) * (y - a.y)) / (b.y - a.y) + a.x);
      }
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const width = (xs[i + 1] as number) - (xs[i] as number);
      if (width > widest) {
        widest = width;
        best = { x: ((xs[i] as number) + (xs[i + 1] as number)) / 2, y };
      }
    }
  }
  return best;
}

/** The network with a straight line added for each open path that is filled as if one closed it. */
function closedUp(network: VectorNetwork): VectorNetwork {
  const { chains, loops } = networkGeometry(network);
  const added: VectorSegment[] = [];
  const end = (step: PathStep, target: boolean): number => {
    const segment = network.segments[step.segment] as VectorSegment;
    return step.reversed === target ? segment.start : segment.end;
  };
  for (const chain of chains) {
    if (chain.closed || !loops.includes(chain.steps)) continue;
    const from = end(chain.steps[chain.steps.length - 1] as PathStep, true);
    const to = end(chain.steps[0] as PathStep, false);
    if (from !== to) added.push({ start: from, end: to, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } });
  }
  return added.length === 0 ? network : { vertices: network.vertices, segments: [...network.segments, ...added] };
}

const regionCache = new WeakMap<VectorNetwork, Map<string, Region[]>>();

/**
 * Every region of a network, in no particular order. Segments are expected
 * not to cross other than at points they share (`splitAtCrossings`): where
 * they do, the regions they make together are not told apart. `kept` is how
 * many of the network's segments count in what a region is known by (those
 * that rounding a corner added do not).
 */
export function networkRegions(network: VectorNetwork, rule: WindingRule, kept = network.segments.length): Region[] {
  const cacheKey = `${rule}${kept}`;
  let cached = regionCache.get(network);
  if (!cached) regionCache.set(network, (cached = new Map()));
  const known = cached.get(cacheKey);
  if (known) return known;

  const whole = closedUp(network);
  const { segments } = whole;
  const key = (step: PathStep): number => step.segment * 2 + (step.reversed ? 1 : 0);
  const target = (step: PathStep): number => {
    const segment = segments[step.segment] as VectorSegment;
    return step.reversed ? segment.start : segment.end;
  };

  // Segments that lead nowhere bound nothing.
  const leaving: Set<number>[] = whole.vertices.map(() => new Set());
  segments.forEach((segment, i) => {
    leaving[segment.start]?.add(i * 2);
    leaving[segment.end]?.add(i * 2 + 1);
  });
  const loose: number[] = [];
  leaving.forEach((steps, v) => {
    if (steps.size === 1) loose.push(v);
  });
  while (loose.length > 0) {
    const v = loose.pop() as number;
    const steps = leaving[v] as Set<number>;
    if (steps.size !== 1) continue;
    const step = steps.values().next().value as number;
    steps.delete(step);
    const other = target({ segment: step >> 1, reversed: (step & 1) === 1 });
    const there = leaving[other] as Set<number>;
    there.delete(step ^ 1);
    if (there.size === 1) loose.push(other);
  }

  const angle = (step: PathStep): number => {
    const c = stepCubic(whole, step);
    let p = cubicAt(c, 0.02);
    if (p.x === c.p0.x && p.y === c.p0.y) p = c.p3;
    return Math.atan2(p.y - c.p0.y, p.x - c.p0.x);
  };
  const around: PathStep[][] = leaving.map((steps) =>
    [...steps]
      .map((k) => ({ segment: k >> 1, reversed: (k & 1) === 1 }))
      .map((step) => ({ step, at: angle(step) }))
      .sort((a, b) => a.at - b.at)
      .map((each) => each.step),
  );
  const position = new Map<number, number>();
  for (const steps of around) steps.forEach((step, i) => position.set(key(step), i));

  // Always taking the next segment round each point traces every area once, and each connected part once round its outside, the other way.
  interface Walk {
    steps: PathStep[];
    polygon: Point[];
    area: number;
  }
  const outlines: Walk[] = [];
  const outsides: Walk[] = [];
  const seen = new Set<number>();
  for (const steps of around) {
    for (const first of steps) {
      if (seen.has(key(first))) continue;
      const walk: PathStep[] = [];
      const polygon: Point[] = [];
      let step: PathStep | undefined = first;
      while (step && !seen.has(key(step))) {
        seen.add(key(step));
        walk.push(step);
        const c = stepCubic(whole, step);
        if (polygon.length === 0) polygon.push(c.p0);
        flattenCubic(c, 0.1, polygon);
        const next: PathStep[] = around[target(step)] as PathStep[];
        const back = position.get(key({ segment: step.segment, reversed: !step.reversed })) as number;
        step = next[(back - 1 + next.length) % next.length];
      }
      const area = signedArea(polygon);
      if (area > 1e-6) outlines.push({ steps: walk, polygon, area });
      else if (area < -1e-6) outsides.push({ steps: walk, polygon, area });
    }
  }

  // A part that lies inside an area of another part is a hole in the smallest such area.
  const holes = new Map<Walk, Walk[]>();
  for (const outside of outsides) {
    const first = outside.steps[0] as PathStep;
    const probe = cubicAt(stepCubic(whole, first), 0.37);
    const own = new Set(outside.steps.map((step) => step.segment));
    let smallest: Walk | null = null;
    for (const outline of outlines) {
      if (smallest && outline.area >= smallest.area) continue;
      if (outline.area < -outside.area || outline.steps.some((step) => own.has(step.segment))) continue;
      if (insidePolygons([outline.polygon], probe)) smallest = outline;
    }
    if (smallest) holes.set(smallest, [...(holes.get(smallest) ?? []), outside]);
  }

  const regions = outlines.map((outline): Region => {
    const walks = [outline, ...(holes.get(outline) ?? [])];
    const polygons = walks.map((walk) => walk.polygon);
    const inside = pointInside(polygons);
    const bounding = new Set<number>();
    for (const walk of walks) for (const step of walk.steps) if (step.segment < kept) bounding.add(step.segment);
    return {
      segments: [...bounding].sort((a, b) => a - b),
      loops: walks.map((walk) => walk.steps),
      network: whole,
      polygons,
      inside,
      filled: pointInNetworkFill(network, inside, rule),
    };
  });
  cached.set(cacheKey, regions);
  return regions;
}

/** The regions of a vector as it is drawn, with its corners rounded, known by the segments that are stored. Path effects are left out. */
export function regionsOf(node: VectorNode): Region[] {
  return networkRegions(roundedNetworkOf(node), node.windingRule, node.network.segments.length);
}

const keyOf = (segments: readonly number[]): string => segments.join(',');

/** The region a point of the layer's space is in, or null. */
export function regionAt(regions: readonly Region[], p: Point): Region | null {
  return regions.find((region) => insidePolygons(region.polygons, p)) ?? null;
}

/** The fills that some regions of a layer have for themselves, or null for a layer without any. */
export function regionFillsOf(node: LayerNode): readonly RegionFill[] | null {
  return node.type === 'VECTOR' && node.regionFills && node.regionFills.length > 0 ? node.regionFills : null;
}

/** What a region is filled with when that is not the layer's own fills, or null when it is. */
export function fillsOfRegion(node: VectorNode, region: Region): Paint[] | null {
  const key = keyOf(region.segments);
  return node.regionFills?.find((each) => keyOf(each.segments) === key)?.fills ?? null;
}

/** How a layer with fills on its regions is painted: the regions that show the layer's fills, then each of the others. */
export interface RegionPainting {
  plain: Region[];
  own: { region: Region; fills: Paint[] }[];
}

const paintingCache = new WeakMap<LayerNode, RegionPainting | null>();

/** Null for a layer that is painted with its own fills only. */
export function regionPainting(node: LayerNode): RegionPainting | null {
  const fills = regionFillsOf(node);
  if (!fills || node.type !== 'VECTOR') return null;
  const cached = paintingCache.get(node);
  if (cached !== undefined) return cached;
  const byKey = new Map(fills.map((each) => [keyOf(each.segments), each.fills]));
  const shown = displayNetworkOf(node);
  const base = regionsOf(node);
  const out: RegionPainting = { plain: [], own: [] };
  // Under a path effect the outline has other segments: its regions are matched by where they are.
  const changed = shown !== roundedNetworkOf(node);
  for (const region of changed ? networkRegions(shown, node.windingRule) : base) {
    const from = changed ? regionAt(base, region.inside) : region;
    const own = from ? byKey.get(keyOf(from.segments)) : undefined;
    if (own) out.own.push({ region, fills: own });
    else if (region.filled) out.plain.push(region);
  }
  const result = out.own.length > 0 ? out : null;
  paintingCache.set(node, result);
  return result;
}

/** The regions of a layer that something is painted on, for its shadow, a mask made of it and so on. Null for a layer painted with its own fills only. */
export function paintedRegions(node: LayerNode): Region[] | null {
  const painting = regionPainting(node);
  if (!painting) return null;
  const own = painting.own.filter((each) => hasVisiblePaint(each.fills)).map((each) => each.region);
  return hasVisiblePaint(node.fills) || own.length === 0 ? [...painting.plain, ...own] : own;
}

/** Whether a layer's area is painted at all, by its own fills or by those of a region. */
export function paintsArea(node: LayerNode): boolean {
  return hasVisiblePaint(node.fills) || (regionPainting(node)?.own.some((each) => hasVisiblePaint(each.fills)) ?? false);
}

const sameTopology = (a: VectorNetwork, b: VectorNetwork): boolean =>
  a.segments === b.segments || (a.segments.length === b.segments.length && a.segments.every((s, i) => s.start === b.segments[i]?.start && s.end === b.segments[i]?.end));

/**
 * The fills of the regions of `node` after its points and segments changed
 * from those of `before`: each region takes the fills of the one it lies in.
 * Returns the same list while the segments are the same ones.
 */
export function carryRegionFills(before: VectorNode, node: VectorNode): RegionFill[] | undefined {
  const fills = node.regionFills;
  if (!fills || fills.length === 0 || !before.regionFills || before.network === node.network || sameTopology(before.network, node.network)) return fills;
  const back = multiply(invert(getLocalMatrix(before)), getLocalMatrix(node));
  const old = regionsOf(before);
  const next: RegionFill[] = [];
  for (const region of regionsOf(node)) {
    const from = regionAt(old, applyToPoint(back, region.inside));
    const own = from ? fillsOfRegion(before, from) : null;
    if (own) next.push({ segments: region.segments, fills: own });
  }
  return next.length > 0 ? next : undefined;
}

/** Gives one region fills of its own, or with `fills` null, the layer's again. Fills for regions that are gone are dropped. */
export function withRegionFills(node: VectorNode, region: Region, fills: Paint[] | null): RegionFill[] | undefined {
  const key = keyOf(region.segments);
  const there = new Set(regionsOf(node).map((each) => keyOf(each.segments)));
  const next = (node.regionFills ?? []).filter((each) => keyOf(each.segments) !== key && there.has(keyOf(each.segments)));
  if (fills) next.push({ segments: region.segments, fills });
  return next.length > 0 ? next : undefined;
}
