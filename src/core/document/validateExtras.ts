/**
 * Optional layer fields added without a schema version bump (canvas and
 * vector work, December 2026): validated here so `validate.ts` only calls in.
 * Absent fields stay absent, so older files read and save unchanged.
 */
import { STROKE_CAPS, type LayerNode, type Paint, type RegionFill, type VectorNetwork } from './schema';


type Raw = Record<string, unknown>;

const num = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;

/** Corner radius on polygons, stars and vectors; corner smoothing (one value or per corner); mask type and inversion; guide extras. */
export function applyLayerExtras(layer: LayerNode, raw: Raw): void {
  const out = layer as unknown as Raw;
  if (layer.type === 'POLYGON' || layer.type === 'STAR' || layer.type === 'VECTOR') {
    const radius = num(raw.cornerRadius, 0, 1e6);
    if (radius !== undefined && radius > 0) out.cornerRadius = radius;
  }
  if (Array.isArray(raw.cornerSmoothing)) {
    const list = raw.cornerSmoothing.slice(0, 1000).map((v) => num(v, 0, 1) ?? 0);
    if (list.some((v) => v > 0)) out.cornerSmoothing = list;
  } else {
    const smoothing = num(raw.cornerSmoothing, 0, 1);
    if (smoothing !== undefined && smoothing > 0) out.cornerSmoothing = smoothing;
  }
  if (layer.type === 'VECTOR' && raw.pathEffects !== null && typeof raw.pathEffects === 'object') {
    const source = raw.pathEffects as Raw;
    const effects: { offset?: number; simplify?: number } = {};
    const offset = num(source.offset, -10000, 10000);
    const simplify = num(source.simplify, 0, 1000);
    if (offset) effects.offset = offset;
    if (simplify) effects.simplify = simplify;
    if (effects.offset !== undefined || effects.simplify !== undefined) out.pathEffects = effects;
  }
  // How the stroke is drawn: where its corners are cut off, and its ends.
  const miter = num(raw.strokeMiterAngle, 1, 180);
  if (miter !== undefined) out.strokeMiterAngle = miter;
  for (const key of layer.type === 'LINE' || layer.type === 'VECTOR' ? ['dashCap', 'startCap', 'endCap'] : ['dashCap']) {
    if ((STROKE_CAPS as readonly unknown[]).includes(raw[key])) out[key] = raw[key];
  }
  if (raw.maskType === 'VECTOR' || raw.maskType === 'LUMINANCE') out.maskType = raw.maskType;
  if (raw.maskInverted === true) out.maskInverted = true;
}

/** The fills of single regions of a vector. They go by the numbers of segments, so they are dropped where a segment had to be. */
export function cleanRegionFills(value: unknown, rawNetwork: unknown, network: VectorNetwork, paints: (value: unknown) => Paint[]): RegionFill[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const count = network.segments.length;
  const before = (rawNetwork as { segments?: unknown } | null | undefined)?.segments;
  if (!Array.isArray(before) || before.length !== count) return undefined;
  const out: RegionFill[] = [];
  const seen = new Set<string>();
  for (const item of value.slice(0, 10000)) {
    const raw = item as Raw | null;
    if (!Array.isArray(raw?.segments)) continue;
    const segments = [...new Set(raw.segments as unknown[])].filter((s): s is number => Number.isInteger(s) && (s as number) >= 0 && (s as number) < count).sort((a, b) => a - b);
    const key = segments.join(',');
    if (segments.length === 0 || segments.length !== raw.segments.length || seen.has(key)) continue;
    seen.add(key);
    out.push({ segments, fills: paints(raw.fills).filter((paint) => paint.type === 'SOLID' || paint.type.startsWith('GRADIENT_')) });
  }
  return out.length > 0 ? out : undefined;
}

/** A point of a vector network: its own corner radius, when it has one. */
export function vertexExtras(vertex: { x: number; y: number }, raw: unknown): { x: number; y: number; cornerRadius?: number } {
  if (raw === null || typeof raw !== 'object') return vertex;
  const radius = num((raw as Raw).cornerRadius, 0, 1e6);
  return radius !== undefined ? { ...vertex, cornerRadius: radius } : vertex;
}
