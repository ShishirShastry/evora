import type { Paint, RegionFill, VectorNetwork, VectorNode, VectorSegment, VectorVertex } from '../document/schema';
import type { Point } from '../math/geometry';
import { cubicAt, cubicBounds, cubicDerivative, isStraight } from './bezier';
import { splitAtCrossings } from './boolean';
import { openRuns } from './arrows';
import { nearestSegment, networkGeometry, pointInNetworkFill, pruneIsolated, segmentCubic, splitSegment, stepCubic, vertexDegree, type PathStep } from './network';
import { displayNetworkOf } from './pathEffects';
import { insidePolygons, networkRegions, paintsArea, regionAt, regionFillsOf, regionPainting, type Region } from './regions';
import { combineNetworks } from './shapes';

/**
 * Taking a vector apart: rubbing part of it out, and cutting it along a line.
 *
 * A layer that is painted inside is handled as an area: what is left is
 * closed again along the cut, and every region keeps its fills. A layer that
 * is only lines is handled as lines: they end where they were cut. Corners
 * that were rounded, and path effects, become part of the points.
 */

/** Past this many segments, only the crossings with the cut itself are worked out. */
const MANY_SEGMENTS = 600;

const middle = (network: VectorNetwork, index: number): Point => cubicAt(segmentCubic(network, index), 0.5);
const drawn = (node: VectorNode): VectorNetwork => plain(displayNetworkOf(node));
/** The network without the radii of its points, which are part of its shape by now. */
const plain = (network: VectorNetwork): VectorNetwork => (network.vertices.some((v) => v.cornerRadius !== undefined) ? { vertices: network.vertices.map((v) => ({ x: v.x, y: v.y })), segments: network.segments } : network);

/** Whether a layer is painted inside its lines, and they have an inside. */
const isArea = (node: VectorNode, network: VectorNetwork): boolean => paintsArea(node) && networkRegions(network, node.windingRule).length > 0;

/** What a part of a cut layer changes in it. */
export interface CutPart {
  network: VectorNetwork;
  regionFills?: RegionFill[];
  /** For a piece of a line: whether its first and its last end are ends the layer had before. Null where it is not a single line. */
  ends: { start: boolean; end: boolean } | null;
}

function overlaps(a: VectorNetwork, b: VectorNetwork): boolean {
  const p = networkGeometry(a).bounds;
  const q = networkGeometry(b).bounds;
  return p !== null && q !== null && p.x <= q.x + q.width && q.x <= p.x + p.width && p.y <= q.y + q.height && q.y <= p.y + p.height;
}

/** The layer's network and the cutting one put together, with a point at every place where they cross. `mine` tells for each segment whether it is the layer's. */
function crossed(network: VectorNetwork, cut: VectorNetwork): { network: VectorNetwork; mine: boolean[] } {
  const own = network.segments.length;
  const all = combineNetworks([network, cut]);
  const only = own > MANY_SEGMENTS ? cut.segments.map((_, i) => own + i) : undefined;
  const split = splitAtCrossings(all, only);
  return { network: split.network, mine: split.origins.map((origin) => origin < own) };
}

/** Whether two segments are the same straight line between the same two points. */
function sameLine(network: VectorNetwork, i: number, j: number): boolean {
  const a = network.segments[i] as VectorSegment;
  const b = network.segments[j] as VectorSegment;
  if (!((a.start === b.start && a.end === b.end) || (a.start === b.end && a.end === b.start))) return false;
  return isStraight(segmentCubic(network, i)) && isStraight(segmentCubic(network, j));
}

const keepSegments = (network: VectorNetwork, keep: (index: number) => boolean): VectorNetwork => pruneIsolated({ vertices: network.vertices, segments: network.segments.filter((_, i) => keep(i)) }).network;

/** An open path that is filled is bounded by the straight line between its ends too: that line is made one of its segments. */
function withClosingLines(network: VectorNetwork): VectorNetwork {
  return networkRegions(network, 'NONZERO')[0]?.network ?? network;
}

/** Turns each closed path so that what is wanted inside it is on the same side for all: then the non-zero rule fills exactly that. */
function directed(network: VectorNetwork, wanted: (p: Point) => boolean): VectorNetwork {
  const segments = [...network.segments];
  const { chains, loops } = networkGeometry(network);
  for (const chain of chains) {
    if (!chain.closed || !loops.includes(chain.steps)) continue;
    const c = stepCubic(network, chain.steps[0] as PathStep);
    const at = cubicAt(c, 0.5);
    let d = cubicDerivative(c, 0.5);
    if (d.x === 0 && d.y === 0) d = { x: c.p3.x - c.p0.x, y: c.p3.y - c.p0.y };
    const length = Math.hypot(d.x, d.y) || 1;
    const left = wanted({ x: at.x - (d.y / length) * 0.02, y: at.y + (d.x / length) * 0.02 });
    for (const step of chain.steps) {
      if (step.reversed === !left) continue;
      const s = segments[step.segment] as VectorSegment;
      segments[step.segment] = { start: s.end, end: s.start, tangentStart: s.tangentEnd, tangentEnd: s.tangentStart };
    }
  }
  return { vertices: network.vertices, segments };
}

/** How an area is painted, to be asked about points of it once its outline has been cut. */
interface Area {
  covers: (p: Point) => boolean;
  /** The fills a region has for itself at a point, or null. */
  own: (p: Point) => Paint[] | null;
}

function areaOf(node: VectorNode, network: VectorNetwork): Area {
  const fills = regionFillsOf(node);
  if (!fills) return { covers: (p) => pointInNetworkFill(network, p, node.windingRule), own: () => null };
  const painting = regionPainting(node);
  const mine: { region: Region; fills: Paint[] }[] = painting?.own ?? [];
  const plainOnes = painting?.plain ?? networkRegions(network, node.windingRule).filter((region) => region.filled);
  const ownAt = (p: Point): Paint[] | null => mine.find((each) => insidePolygons(each.region.polygons, p))?.fills ?? null;
  return { covers: (p) => ownAt(p) !== null || regionAt(plainOnes, p) !== null, own: ownAt };
}

/** A network that is an area, with the fills of its regions, so that exactly what is `wanted` is painted, and as it was. */
function settled(network: VectorNetwork, wanted: (p: Point) => boolean, own: (p: Point) => Paint[] | null, layerFills: Paint[]): CutPart {
  const out = directed(network, wanted);
  const regionFills: RegionFill[] = [];
  for (const region of networkRegions(out, 'NONZERO')) {
    const want = wanted(region.inside);
    const fills = want ? own(region.inside) : null;
    if (fills) regionFills.push({ segments: region.segments, fills });
    else if (want !== region.filled) regionFills.push({ segments: region.segments, fills: want ? layerFills.filter((paint) => paint.type === 'SOLID' || paint.type.startsWith('GRADIENT_')) : [] });
  }
  return { network: out, ...(regionFills.length > 0 ? { regionFills } : {}), ends: null };
}

/** The segments of a network that hang together, as lists of segment indices. */
function connected(network: VectorNetwork): number[][] {
  const part = network.vertices.map((_, i) => i);
  const find = (v: number): number => {
    while (part[v] !== v) v = part[v] = part[part[v] as number] as number;
    return v;
  };
  for (const s of network.segments) part[find(s.start)] = find(s.end);
  const groups = new Map<number, number[]>();
  network.segments.forEach((s, i) => {
    const root = find(s.start);
    const list = groups.get(root);
    if (list) list.push(i);
    else groups.set(root, [i]);
  });
  return [...groups.values()];
}

/**
 * Lines that were cut, as separate pieces. Each open one runs from its first
 * point to its last the way its path did, so that what is drawn at
 * the start of the layer's paths stays at their start.
 */
function pieces(before: VectorNetwork, network: VectorNetwork): CutPart[] {
  const at = (p: Point): string => `${Math.round(p.x * 1000)},${Math.round(p.y * 1000)}`;
  // Which of the ends there were is the start of its path, and which the end.
  const looseBefore = new Map<string, 'start' | 'end'>();
  for (const run of openRuns(before)) {
    if (run.startLoose) looseBefore.set(at(stepCubic(before, run.steps[0] as PathStep).p0), 'start');
    if (run.endLoose) looseBefore.set(at(stepCubic(before, run.steps[run.steps.length - 1] as PathStep).p3), 'end');
  }
  return connected(network).map((indices) => {
    const chosen = new Set(indices);
    const piece = keepSegments(network, (i) => chosen.has(i));
    const { chains } = networkGeometry(piece);
    const only = chains[0];
    if (chains.length !== 1 || !only || only.closed) return { network: piece, ends: null };
    // A run starts at whichever end has the lower number, which need not be the one nearer to where its path began.
    const first = looseBefore.get(at(stepCubic(piece, only.steps[0] as PathStep).p0));
    const last = looseBefore.get(at(stepCubic(piece, only.steps[only.steps.length - 1] as PathStep).p3));
    const steps = first !== 'end' && last !== 'start' ? only.steps : [...only.steps].reverse().map((step) => ({ segment: step.segment, reversed: !step.reversed }));
    const vertices: VectorVertex[] = [];
    const segments: VectorSegment[] = [];
    steps.forEach((step, i) => {
      const s = piece.segments[step.segment] as VectorSegment;
      const [from, to] = step.reversed ? [s.end, s.start] : [s.start, s.end];
      if (i === 0) vertices.push({ ...(piece.vertices[from] as VectorVertex) });
      vertices.push({ ...(piece.vertices[to] as VectorVertex) });
      segments.push({ start: i, end: i + 1, tangentStart: step.reversed ? s.tangentEnd : s.tangentStart, tangentEnd: step.reversed ? s.tangentStart : s.tangentEnd });
    });
    return {
      network: { vertices, segments },
      ends: { start: looseBefore.get(at(vertices[0] as Point)) === 'start', end: looseBefore.get(at(vertices[vertices.length - 1] as Point)) === 'end' },
    };
  });
}

/**
 * Rubs out of a vector what `swath` covers (closed outlines, in the layer's
 * space). Returns the parts that are left, one for an area and one for each
 * piece of a line, none when nothing is left, and null when the swath does
 * not touch it.
 */
export function eraseFrom(node: VectorNode, swath: VectorNetwork): CutPart[] | null {
  let network = drawn(node);
  if (swath.segments.length === 0 || !overlaps(network, swath)) return null;
  const erased = (p: Point): boolean => pointInNetworkFill(swath, p, 'NONZERO');
  const solid = isArea(node, network);
  const area = solid ? areaOf(node, network) : null;
  const inArea = (p: Point): boolean => area?.covers(p) ?? false;
  let split = crossed(network, swath);
  if (solid && split.network.segments.some((_, i) => !split.mine[i] && inArea(middle(split.network, i)))) {
    const closed = withClosingLines(network);
    if (closed !== network) split = crossed((network = closed), swath);
  }
  const { mine } = split;
  const middles = split.network.segments.map((_, i) => middle(split.network, i));
  const lines = split.network.segments.map((_, i) => i).filter((i) => mine[i]);
  const keep = split.network.segments.map((_, i) =>
    mine[i] ? !erased(middles[i] as Point) : inArea(middles[i] as Point) && !lines.some((j) => !erased(middles[j] as Point) && sameLine(split.network, i, j)),
  );
  // Nothing of it was covered, and the swath did not come to lie inside it.
  if (keep.every((kept, i) => kept === mine[i])) return null;
  const left = keepSegments(split.network, (i) => keep[i] as boolean);
  if (left.segments.length === 0) return [];
  if (!area) return pieces(network, left);
  return [settled(left, (p) => area.covers(p) && !erased(p), area.own, node.fills)];
}

/** The same network with every segment that meets one of these points given an end of its own there. */
function takenApart(network: VectorNetwork, points: ReadonlySet<number>): VectorNetwork {
  const vertices = [...network.vertices];
  const used = new Set<number>();
  const own = (v: number): number => {
    if (!points.has(v)) return v;
    if (!used.has(v)) {
      used.add(v);
      return v;
    }
    return vertices.push({ ...(network.vertices[v] as VectorVertex) }) - 1;
  };
  const segments = network.segments.map((s) => ({ ...s, start: own(s.start), end: own(s.end) }));
  return { vertices, segments };
}

/** Opens a vector at the point of its lines nearest to `at` and within `reach` of it: an open line falls in two there. Null when nothing is that near. */
export function cutAt(node: VectorNode, at: Point, reach: number): CutPart[] | null {
  const network = drawn(node);
  const found = nearestSegment(network, at);
  if (!found || found.distance > reach) return null;
  const s = network.segments[found.segment] as VectorSegment;
  // At a point that is there already, that one is taken; a loose end cannot be cut off from anything.
  const near = [s.start, s.end].find((v) => Math.hypot((network.vertices[v] as Point).x - found.point.x, (network.vertices[v] as Point).y - found.point.y) < 0.01);
  if (near !== undefined && vertexDegree(network, near) < 2) return null;
  const split = near !== undefined ? { network, vertex: near } : splitSegment(network, found.segment, found.t);
  const apart = takenApart(split.network, new Set([split.vertex]));
  if (!isArea(node, network)) return pieces(network, apart);
  // An area that is opened stays one, filled as before.
  const area = areaOf(node, network);
  return [settled(apart, area.covers, area.own, node.fills)];
}

/**
 * Cuts a vector along a straight line between two points of its space. An
 * area comes apart into the pieces the line leaves (it has to go all the way
 * through for there to be more than one); lines are cut where it crosses
 * them. Returns the parts, or null when the line cuts nothing.
 */
export function cutAlong(node: VectorNode, from: Point, to: Point): CutPart[] | null {
  const line: VectorNetwork = { vertices: [{ x: from.x, y: from.y }, { x: to.x, y: to.y }], segments: [{ start: 0, end: 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } }] };
  let network = drawn(node);
  if (Math.hypot(to.x - from.x, to.y - from.y) === 0 || !overlaps(network, line)) return null;
  const solid = isArea(node, network);
  if (solid) network = withClosingLines(network);
  const { network: split, mine } = crossed(network, line);
  if (split.segments.length === network.segments.length + 1 && mine.filter(Boolean).length === network.segments.length && !touches(split, mine)) return null;

  if (!solid) {
    const own = keepSegments(split, (i) => mine[i] as boolean);
    // The points of the lines that are on the cut.
    const along = { x: to.x - from.x, y: to.y - from.y };
    const length = Math.hypot(along.x, along.y);
    const on = new Set<number>();
    own.vertices.forEach((v, i) => {
      const t = ((v.x - from.x) * along.x + (v.y - from.y) * along.y) / (length * length);
      const off = Math.abs((v.x - from.x) * along.y - (v.y - from.y) * along.x) / length;
      if (off < 0.011 && t > -1e-6 && t < 1 + 1e-6 && vertexDegree(own, i) > 1) on.add(i);
    });
    if (on.size === 0) return null;
    return pieces(network, takenApart(own, on));
  }

  const area = areaOf(node, network);
  const lines = split.segments.map((_, i) => i).filter((i) => mine[i]);
  const keep = split.segments.map((_, i) => mine[i] === true || (area.covers(middle(split, i)) && !lines.some((j) => sameLine(split, i, j))));
  const kept = keepSegments(split, (i) => keep[i] as boolean);
  const cutSegments = new Set<number>();
  split.segments
    .map((_, i) => i)
    .filter((i) => keep[i])
    .forEach((i, index) => {
      if (!mine[i]) cutSegments.add(index);
    });
  if (cutSegments.size === 0) return null;

  // Regions that share an edge other than the cut stay together, and so does what is painted with its holes.
  const regions = networkRegions(kept, 'NONZERO');
  const group = regions.map((_, i) => i);
  const find = (i: number): number => {
    while (group[i] !== i) i = group[i] = group[group[i] as number] as number;
    return i;
  };
  const bySegment = new Map<number, number>();
  regions.forEach((region, i) => {
    if (!area.covers(region.inside)) return;
    for (const s of region.segments) {
      if (cutSegments.has(s)) continue;
      const other = bySegment.get(s);
      if (other === undefined) bySegment.set(s, i);
      else group[find(i)] = find(other);
    }
  });
  const groups = new Map<number, Set<number>>();
  regions.forEach((region, i) => {
    if (!area.covers(region.inside)) return;
    const root = find(i);
    const list = groups.get(root) ?? new Set<number>();
    for (const s of region.segments) list.add(s);
    groups.set(root, list);
  });
  if (groups.size < 2) return null;
  const parts = [...groups.values()];
  // Lines that bound nothing painted go with the piece they touch, or with the first.
  const placed = new Set(parts.flatMap((part) => [...part]));
  const rest = kept.segments.map((_, i) => i).filter((i) => !placed.has(i) && !cutSegments.has(i));
  for (let moved = true; moved && rest.length > 0; ) {
    moved = false;
    for (const part of parts) {
      const points = new Set([...part].flatMap((i) => [(kept.segments[i] as VectorSegment).start, (kept.segments[i] as VectorSegment).end]));
      for (let k = rest.length - 1; k >= 0; k--) {
        const s = kept.segments[rest[k] as number] as VectorSegment;
        if (!points.has(s.start) && !points.has(s.end)) continue;
        part.add(rest[k] as number);
        rest.splice(k, 1);
        moved = true;
      }
    }
  }
  for (const i of rest) (parts[0] as Set<number>).add(i);
  return parts
    .map((part) => {
      const piece = keepSegments(kept, (i) => part.has(i));
      const mineHere = regions.filter((region) => area.covers(region.inside) && region.segments.every((s) => part.has(s)));
      return settled(piece, (p) => mineHere.some((region) => insidePolygons(region.polygons, p)), area.own, node.fills);
    })
    .sort((a, b) => size(b.network) - size(a.network));
}

/** Whether the cutting line meets a point of the layer's lines without cutting a segment. */
function touches(network: VectorNetwork, mine: readonly boolean[]): boolean {
  const points = new Set<number>();
  network.segments.forEach((s, i) => {
    if (mine[i]) {
      points.add(s.start);
      points.add(s.end);
    }
  });
  return network.segments.some((s, i) => !mine[i] && (points.has(s.start) || points.has(s.end)));
}

function size(network: VectorNetwork): number {
  let sum = 0;
  network.segments.forEach((_, i) => {
    const b = cubicBounds(segmentCubic(network, i));
    sum += Math.hypot(b.width, b.height);
  });
  return sum;
}
