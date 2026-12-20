/**
 * Validation of the optional Draw fields (brushes, text on a path, repeats),
 * added without a schema version bump: absent stays absent, unknown or
 * broken values are dropped, numbers are clamped. Called once from validate.ts.
 */
import type { LayerNode, RepeatSettings, TextPathSettings } from './schema';
import { cleanBrush } from '../vector/brushes';

type Raw = Record<string, unknown>;

const num = (value: unknown, min: number, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : undefined;

export function cleanTextPath(value: unknown): TextPathSettings | null {
  if (value === null || typeof value !== 'object') return null;
  const raw = value as Raw;
  if (typeof raw.pathId !== 'string' || raw.pathId === '') return null;
  const out: TextPathSettings = { pathId: raw.pathId };
  const offset = num(raw.offset, 0, 1);
  const shift = num(raw.baselineShift, -1e4, 1e4);
  if (offset !== undefined && offset !== 0) out.offset = offset;
  if (shift !== undefined && shift !== 0) out.baselineShift = shift;
  if (raw.side === 'BELOW') out.side = 'BELOW';
  if (raw.align === 'CENTER' || raw.align === 'END') out.align = raw.align;
  return out;
}

export function cleanRepeat(value: unknown): RepeatSettings | null {
  if (value === null || typeof value !== 'object') return null;
  const raw = value as Raw;
  if (raw.kind !== 'LINEAR' && raw.kind !== 'RADIAL') return null;
  const count = num(raw.count, 1, 500);
  if (count === undefined || count < 2) return null;
  const out: RepeatSettings = { kind: raw.kind, count: Math.round(count) };
  for (const key of ['dx', 'dy', 'cx', 'cy'] as const) {
    const v = num(raw[key], -1e6, 1e6);
    if (v !== undefined) out[key] = v;
  }
  const angle = num(raw.angle, -3600, 3600);
  if (angle !== undefined) out.angle = angle;
  if (raw.rotateCopies === false) out.rotateCopies = false;
  return out;
}

export function applyDrawExtras(layer: LayerNode, raw: Raw): void {
  const out = layer as unknown as Raw;
  if (layer.type === 'VECTOR') {
    const brush = cleanBrush(raw.strokeBrush);
    if (brush) out.strokeBrush = brush;
  }
  if (layer.type === 'TEXT') {
    const path = cleanTextPath(raw.textPath);
    if (path && path.pathId !== layer.id) out.textPath = path;
  }
  const repeat = cleanRepeat(raw.repeat);
  if (repeat) out.repeat = repeat;
}
