import type { ArrowType, LayerPatch, LayerType, LineNode, Paint, RegionFill, StrokeCap, VectorNetwork, VectorNode, WindingRule } from '../document/schema';
import { openRuns } from '../vector/arrows';
import { networkGeometry } from '../vector/network';
import { networkRegions, regionFillsOf, fillsOfRegion } from '../vector/regions';
import { endCapOf, miterAngleOfLimit, miterLimitOfAngle } from '../vector/strokeStyle';
import { evoraEntry } from './figEvoraData';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * What a `.fig` file says of a vector beyond its points and curves: which
 * areas are filled with what, how each end of a line looks, the radius of
 * single corners, and how sharp a corner may be.
 *
 * Figma keeps these in two places. The network's blob ends with its regions
 * (a number holding a style in all bits but the lowest, which is set for the
 * non-zero rule; then the loops, each a list of segments), and gives every
 * point a style. The styles are node changes in
 * `VectorData.styleOverrideTable`, by `styleID`: fills for regions, a stroke
 * cap (arrowheads are caps) and a corner radius for points. Style 0 is none.
 * This layout was checked against `fixtures/fig/circle-text.fig`, a file
 * Figma made. The dashes' own caps have no field and are Evora's plugin data.
 *
 * fig.ts calls the hooks: `figVectorsSchema`, `figVectorIn` and `figVectorOut`.
 */

/** Fields of Figma's schema this module writes. Names, types and numbers are Figma's (checked against `fixtures/fig/slots.fig`). */
const FIELDS: readonly (readonly [message: string, name: string, line: string])[] = [
  ['NodeChange', 'miterLimit', 'float miterLimit = 25'],
  ['NodeChange', 'styleID', 'uint styleID = 49'],
  ['VectorData', 'styleOverrideTable', 'NodeChange[] styleOverrideTable = 3'],
];

/** The written schema with this module's fields, each only when it is not there yet. */
export function figVectorsSchema(schema: string): string {
  let out = schema;
  for (const [message, name, line] of FIELDS) {
    out = out.replace(new RegExp(`(message ${message} \\{)([^}]*)\\}`), (whole, head: string, body: string) => (new RegExp(`\\b${name}\\s*=`).test(body) ? whole : `${head}${body.trimEnd()} ${line}; }`));
  }
  return out;
}

const list = (value: KiwiValue | undefined): KiwiValue[] => (Array.isArray(value) ? value : []);
const obj = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});

// ------------------------------------------------------------------ the blob

export interface BlobRegion {
  style: number;
  rule: WindingRule;
  /** The segments of each loop, in the order they are gone along. */
  loops: number[][];
}

/** The style of each point of a vector's blob, and its regions. What does not fit in the blob is left out. */
export function readBlobStyles(bytes: Uint8Array): { points: number[]; regions: BlobRegion[] } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 12) return { points: [], regions: [] };
  const [pointCount, segmentCount, regionCount] = [view.getUint32(0, true), view.getUint32(4, true), view.getUint32(8, true)];
  let at = 12 + pointCount * 12 + segmentCount * 28;
  if (at > bytes.byteLength) return { points: [], regions: [] };
  const points = Array.from({ length: pointCount }, (_, i) => view.getUint32(12 + i * 12, true));
  const regions: BlobRegion[] = [];
  const left = (count: number): boolean => at + count * 4 <= bytes.byteLength;
  for (let r = 0; r < regionCount && left(2); r++) {
    const flags = view.getUint32(at, true);
    const loopCount = view.getUint32(at + 4, true);
    at += 8;
    const loops: number[][] = [];
    for (let l = 0; l < loopCount; l++) {
      if (!left(1)) return { points, regions };
      const count = view.getUint32(at, true);
      at += 4;
      if (!left(count)) return { points, regions };
      loops.push(Array.from({ length: count }, (_, i) => view.getUint32(at + i * 4, true)).filter((segment) => segment < segmentCount));
      at += count * 4;
    }
    regions.push({ style: flags >>> 1, rule: flags & 1 ? 'NONZERO' : 'EVENODD', loops });
  }
  return { points, regions };
}

/** A blob without regions (`writeVectorBlob`), with the styles of its points and its regions put in. */
export function writeBlobStyles(blob: Uint8Array, points: ReadonlyMap<number, number>, regions: readonly BlobRegion[]): Uint8Array {
  const words: number[] = [];
  for (const region of regions) {
    words.push(((region.style << 1) | (region.rule === 'NONZERO' ? 1 : 0)) >>> 0, region.loops.length);
    for (const loop of region.loops) words.push(loop.length, ...loop);
  }
  const out = new Uint8Array(blob.length + words.length * 4);
  out.set(blob);
  const view = new DataView(out.buffer);
  view.setUint32(8, regions.length, true);
  for (const [point, style] of points) view.setUint32(12 + point * 12, style, true);
  words.forEach((word, i) => view.setUint32(blob.length + i * 4, word, true));
  return out;
}

// ------------------------------------------------------------------ ends

export const ARROW_OF: Readonly<Record<string, ArrowType>> = { ARROW_LINES: 'LINE', ARROW_EQUILATERAL: 'TRIANGLE', TRIANGLE_FILLED: 'TRIANGLE_REVERSED', CIRCLE_FILLED: 'CIRCLE', DIAMOND_FILLED: 'DIAMOND' };
const NAME_OF_ARROW = Object.fromEntries(Object.entries(ARROW_OF).map(([name, arrow]) => [arrow, name])) as Readonly<Record<ArrowType, string | undefined>>;

const plainCap = (name: string): StrokeCap => (name === 'ROUND' || name === 'SQUARE' ? name : 'NONE');

/** The points at the start and at the end of a network's first open path. */
function endPoints(network: VectorNetwork): { start: number; end: number } | null {
  const run = openRuns(network).find((each) => each.startLoose || each.endLoose);
  const first = run?.steps[0];
  const last = run?.steps[run.steps.length - 1];
  if (!run || !first || !last) return null;
  const a = network.segments[first.segment];
  const b = network.segments[last.segment];
  return a && b ? { start: first.reversed ? a.end : a.start, end: last.reversed ? b.start : b.end } : null;
}

/** The loose points of a network, by whether a path starts or ends there. */
function loosePoints(network: VectorNetwork): { point: number; at: 'start' | 'end' }[] {
  const out: { point: number; at: 'start' | 'end' }[] = [];
  for (const run of openRuns(network)) {
    const first = run.steps[0];
    const last = run.steps[run.steps.length - 1];
    const a = first && network.segments[first.segment];
    const b = last && network.segments[last.segment];
    if (!a || !b) continue;
    if (run.startLoose) out.push({ point: first.reversed ? a.end : a.start, at: 'start' });
    if (run.endLoose) out.push({ point: last.reversed ? b.start : b.end, at: 'end' });
  }
  return out;
}

// ------------------------------------------------------------------ reading

export interface FigVectorIn {
  type: LayerType;
  /** The network as it was read from the blob, or null when the layer has none. */
  network: VectorNetwork | null;
  blob: Uint8Array | undefined;
  /** Evora's own data on the layer. */
  evora: Readonly<Record<string, unknown>>;
  paints: (values: KiwiValue | undefined) => Promise<Paint[]>;
}

/** What the file says of a line's or a vector's ends, corners and regions, as properties of the layer. */
export async function figVectorIn(change: KiwiObject, { type, network, blob, evora, paints }: FigVectorIn): Promise<LayerPatch> {
  const out: LayerPatch = {};
  const limit = change.miterLimit;
  if (typeof limit === 'number' && limit >= 1) out.strokeMiterAngle = Math.round(miterAngleOfLimit(limit) * 1000) / 1000;
  if (evora.dashCap === 'NONE' || evora.dashCap === 'ROUND' || evora.dashCap === 'SQUARE') out.dashCap = evora.dashCap;

  const styles = new Map<number, KiwiObject>();
  for (const entry of list(obj(change.vectorData).styleOverrideTable).map(obj)) if (typeof entry.styleID === 'number') styles.set(entry.styleID, entry);
  const read = blob ? readBlobStyles(blob) : { points: [], regions: [] };

  if (type !== 'LINE' && type !== 'VECTOR') return out;

  // The ends: a cap of the whole layer, unless the point at an end has its own.
  const whole = typeof change.strokeCap === 'string' ? change.strokeCap : 'NONE';
  const ends = network && endPoints(network);
  const nameAt = (point: number | undefined): string => {
    const own = point === undefined ? undefined : styles.get(read.points[point] ?? 0)?.strokeCap;
    return typeof own === 'string' ? own : whole;
  };
  const names = [nameAt(ends?.start), nameAt(ends?.end)] as const;
  const [start, end] = names;
  if (ARROW_OF[start]) out.startArrow = ARROW_OF[start];
  if (ARROW_OF[end]) out.endArrow = ARROW_OF[end];
  if (!ARROW_OF[start] && plainCap(start) !== plainCap(whole)) out.startCap = plainCap(start);
  if (!ARROW_OF[end] && plainCap(end) !== plainCap(whole)) out.endCap = plainCap(end);
  // An outline that stands in for the points has its corners rounded, and its areas made, already.
  if (type === 'LINE' || !network || read.points.length !== network.vertices.length) return out;

  // Corners: the layer's radius, and that of single points.
  if (typeof change.cornerRadius === 'number' && change.cornerRadius > 0) out.cornerRadius = change.cornerRadius;
  const radii = network.vertices.map((_, i) => styles.get(read.points[i] ?? 0)?.cornerRadius);
  if (radii.some((radius) => typeof radius === 'number' && radius !== (out.cornerRadius ?? 0))) {
    out.network = { ...network, vertices: network.vertices.map((vertex, i) => (typeof radii[i] === 'number' ? { ...vertex, cornerRadius: radii[i] as number } : vertex)) };
  }

  // Regions: those with a style of their own, and closed areas that are no region, which Figma leaves empty.
  if (read.regions.length === 0 && !evora.regionsWithGaps) return out;
  if (read.regions.length > 0 && read.regions.every((region) => region.rule === 'EVENODD')) out.windingRule = 'EVENODD';
  const fills = new Map<number, Paint[]>();
  for (const { style } of read.regions) {
    const own = styles.get(style)?.fillPaints;
    if (own !== undefined && !fills.has(style)) fills.set(style, (await paints(own)).filter((paint) => paint.type === 'SOLID' || paint.type.startsWith('GRADIENT_')));
  }
  // (Null for one with the layer's own fills.)
  const gaps = new Map<string, Paint[] | null>();
  for (const gap of Array.isArray(evora.regionsWithGaps) ? (evora.regionsWithGaps as ({ segments?: unknown; style?: unknown } | null)[]) : []) {
    if (!Array.isArray(gap?.segments)) continue;
    if (gap.style === 0) gaps.set(gap.segments.join(','), null);
    const own = typeof gap.style === 'number' ? styles.get(gap.style)?.fillPaints : undefined;
    if (own !== undefined) gaps.set(gap.segments.join(','), (await paints(own)).filter((paint) => paint.type === 'SOLID' || paint.type.startsWith('GRADIENT_')));
  }
  const holding = new Map<number, number[]>();
  const sets = read.regions.map((region) => new Set(region.loops.flat()));
  sets.forEach((set, i) => {
    for (const segment of set) {
      const known = holding.get(segment);
      if (known) known.push(i);
      else holding.set(segment, [i]);
    }
  });
  if (fills.size === 0 && gaps.size === 0 && holding.size === network.segments.length) return out;
  const regionFills: RegionFill[] = [];
  for (const region of networkRegions(network, out.windingRule ?? 'NONZERO')) {
    const kept = gaps.get(region.segments.join(','));
    if (kept !== undefined) {
      if (kept) regionFills.push({ segments: region.segments, fills: kept });
      continue;
    }
    // The file's region with the same outline; failing that the one it is a part of, or that is a part of it.
    const candidates = [...new Set(region.segments.flatMap((segment) => holding.get(segment) ?? []))];
    const within = (i: number): boolean => region.segments.every((segment) => (sets[i] as Set<number>).has(segment));
    const around = (i: number): boolean => (read.regions[i]?.loops[0] ?? []).every((segment) => region.segments.includes(segment));
    const same = candidates.find((i) => (sets[i] as Set<number>).size === region.segments.length && within(i)) ?? candidates.find(within) ?? candidates.find(around);
    if (same === undefined) {
      if (region.segments.some((segment) => !holding.has(segment))) regionFills.push({ segments: region.segments, fills: [] });
      continue;
    }
    const own = fills.get((read.regions[same] as BlobRegion).style);
    if (own) regionFills.push({ segments: region.segments, fills: own });
  }
  if (regionFills.length > 0) out.regionFills = regionFills;
  return out;
}

// ------------------------------------------------------------------ writing

export interface FigVectorOut {
  /** Fields of the layer's node change. */
  fields: KiwiObject;
  /** The blob and its styles, when the layer has any: a vector always has, a line only when its ends differ. */
  data: { blob: Uint8Array; table: KiwiObject[] } | null;
  plugin: KiwiObject[];
}

/** The settings of a line's or a vector's stroke and regions as Figma keeps them. `writeBlob` writes the points and curves. */
export function figVectorOut(node: LineNode | VectorNode, paints: (list: readonly Paint[]) => KiwiObject[], writeBlob: (network: VectorNetwork) => Uint8Array): FigVectorOut {
  const { fields, plugin } = figStrokeOut(node);
  const zero = { x: 0, y: 0 };
  const network: VectorNetwork = node.type === 'VECTOR' ? node.network : { vertices: [{ x: 0, y: 0 }, { x: node.width, y: 0 }], segments: [{ start: 0, end: 1, tangentStart: zero, tangentEnd: zero }] };

  const table: KiwiObject[] = [];
  const ids = new Map<string, number>();
  const styleFor = (style: KiwiObject): number => {
    const key = JSON.stringify(style);
    const known = ids.get(key);
    if (known !== undefined) return known;
    const id = table.length + 1;
    ids.set(key, id);
    table.push({ styleID: id, ...style });
    return id;
  };

  // A cap for the whole layer where both ends agree, else one on the point at each end.
  const nameOf = (at: 'start' | 'end'): string => NAME_OF_ARROW[at === 'start' ? node.startArrow : node.endArrow] ?? endCapOf({ ...node, dashPattern: [] }, at);
  const names = { start: nameOf('start'), end: nameOf('end') };
  const pointStyles = new Map<number, KiwiObject>();
  if (names.start === names.end) fields.strokeCap = names.start;
  else for (const { point, at } of loosePoints(network)) pointStyles.set(point, { strokeCap: names[at] });
  if (node.type === 'VECTOR') {
    if (node.cornerRadius) fields.cornerRadius = node.cornerRadius;
    network.vertices.forEach((vertex, i) => {
      if (vertex.cornerRadius !== undefined) pointStyles.set(i, { ...pointStyles.get(i), cornerRadius: vertex.cornerRadius });
    });
  }
  const points = new Map([...pointStyles].map(([point, style]) => [point, styleFor(style)] as const));

  // Once one region is written, Figma fills only the regions that are: so all of them are.
  const regions: BlobRegion[] = [];
  const gaps: { segments: number[]; style: number }[] = [];
  if (node.type === 'VECTOR' && regionFillsOf(node)) {
    for (const region of networkRegions(node.network, node.windingRule)) {
      const own = fillsOfRegion(node, region);
      const drawn = region.loops.every((loop) => loop.every((step) => step.segment < node.network.segments.length));
      // An outline with a gap is no loop for Figma: Evora keeps what such an area is filled with for itself.
      if (!drawn && (own || region.filled)) gaps.push({ segments: region.segments, style: own ? styleFor({ fillPaints: paints(own) }) : 0 });
      if (!drawn || (!own && !region.filled)) continue;
      // The outline runs one way round and its holes the other, so that they are holes under either rule.
      const loops = region.loops.map((loop, i) => {
        const steps = loop.map((step) => step.segment);
        return area(region.polygons[i] ?? []) > 0 === (i === 0) ? steps : steps.reverse();
      });
      regions.push({ style: own ? styleFor({ fillPaints: paints(own) }) : 0, rule: node.windingRule, loops });
    }
  }
  // The even-odd rule is told by regions alone: one with every outline in it paints the same as the rule does here.
  if (node.type === 'VECTOR' && regions.length === 0 && gaps.length === 0 && node.windingRule === 'EVENODD') {
    const loops = networkGeometry(network).loops.map((loop) => loop.map((step) => step.segment));
    if (loops.length > 0) regions.push({ style: 0, rule: 'EVENODD', loops });
  }
  if (gaps.length > 0) plugin.push(evoraEntry('regionsWithGaps', gaps));
  const needed = node.type === 'VECTOR' || points.size > 0;
  return { fields, plugin, data: needed ? { blob: writeBlobStyles(writeBlob(network), points, regions), table } : null };
}

/** What any layer's stroke has beyond the main mapping. */
export function figStrokeOut(node: { strokeMiterAngle?: number; dashCap?: StrokeCap }): { fields: KiwiObject; plugin: KiwiObject[] } {
  return {
    fields: node.strokeMiterAngle === undefined ? {} : { miterLimit: miterLimitOfAngle(node.strokeMiterAngle) },
    plugin: node.dashCap === undefined ? [] : [evoraEntry('dashCap', node.dashCap)],
  };
}

function area(points: readonly { x: number; y: number }[]): number {
  let sum = 0;
  points.forEach((b, i) => {
    const a = points[(i || points.length) - 1] as { x: number; y: number };
    sum += a.x * b.y - b.x * a.y;
  });
  return sum;
}
