import { CODE_PROPS_MAX, codePropValue } from '../code/reactLayer';
import type { EasingValue, LayerNode, LayerPatch, RGB, VariableType, VariableValue } from '../document/schema';

/**
 * Binding keys as paths into a layer, so that a variable can be bound to any
 * part of it Figma allows and a few it does not: "fills.0" (a solid fill's
 * colour), "fills.0.opacity", "fills.0.stops.1" (a gradient stop's colour),
 * "effects.0.color" / "offsetX" / "offsetY" / "radius" / "spread",
 * "layoutGrids.0.count" / "sectionSize" / "offset" / "gutter" / "size",
 * "cornerRadii.0".."3", "strokeSides.top" ..., the min/max sizes,
 * "counterAxisSpacing", "fontWeight", "italic", "paragraphSpacing" "codeProps.label" (what a React component is given) and the
 * plain properties bound before.
 *
 * A colour may carry an alpha (`a`, 0..1): bound to a paint, a stop or a
 * shadow it sets that one's opacity too.
 */

export interface RGBA extends RGB {
  a?: number;
}
export type Resolved = RGBA | number | string | boolean | EasingValue;

/** Whether a variable's value is an easing. */
export const isEasing = (value: VariableValue | null | undefined): value is EasingValue => typeof value === 'object' && value !== null && 'easing' in value;

type Props = Record<string, unknown>;
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const SIDES = ['top', 'right', 'bottom', 'left'] as const;
const GRID_FIELDS = ['sectionSize', 'count', 'offset', 'gutter', 'size'] as const;
const EFFECT_FLOATS = ['offsetX', 'offsetY', 'radius', 'spread'] as const;
const LIMITS = ['minWidth', 'maxWidth', 'minHeight', 'maxHeight'] as const;

/** The types of variable that can be bound to a property, by its binding key; the first is the usual one. */
export function typesFor(key: string): VariableType[] {
  const parts = key.split('.');
  const [prop, , field, sub] = parts;
  if (prop === 'fills' || prop === 'strokes') {
    if (parts.length === 2) return ['COLOR'];
    if (field === 'opacity' && parts.length === 3) return ['FLOAT'];
    if (field === 'stops' && sub !== undefined && parts.length === 4) return ['COLOR'];
    return [];
  }
  if (prop === 'effects') return field === 'color' ? ['COLOR'] : ['FLOAT'];
  if (prop === 'visible') return ['BOOLEAN', 'STRING'];
  if (prop === 'italic') return ['BOOLEAN', 'STRING'];
  if (prop === 'characters') return ['STRING', 'FLOAT'];
  if (prop === 'fontFamily') return ['STRING'];
  // Which of them depends on the component (`variablesFor`).
  if (prop === 'codeProps') return parts.length === 2 ? ['STRING', 'FLOAT', 'BOOLEAN', 'COLOR'] : [];
  return ['FLOAT'];
}

/** The raw value a binding key points at in a layer (for telling whether a hand edit changed it). */
export function readPath(node: LayerNode, key: string): unknown {
  let value: unknown = node;
  for (const part of key.split('.')) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Props)[part];
  }
  if (key === 'opacity') return Math.round(node.opacity * 10000) / 100;
  return value;
}

function colorOf(value: Resolved): RGBA | null {
  return typeof value === 'object' && value !== null && 'r' in value && Number.isFinite(value.r) ? value : null;
}
const rgbOnly = (c: RGBA): RGB => ({ r: c.r, g: c.g, b: c.b });
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
const num = (value: Resolved): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** A colour, with its alpha as opacity when it has one, onto something that has a colour and an opacity. */
function paintWith<T extends { color: RGB; opacity: number }>(target: T, color: RGBA): T {
  return { ...target, color: rgbOnly(color), ...(color.a !== undefined ? { opacity: clamp(color.a, 0, 1) } : {}) };
}

/** A number as text: without the noise of floating point. */
export function formatNumber(value: number): string {
  return String(Math.round(value * 10000) / 10000);
}

/** The change to a layer that gives a property, by its binding key, a value. Null when the value does not fit it. */
export function writePath(node: LayerNode, key: string, value: Resolved): LayerPatch | null {
  const parts = key.split('.');
  const [prop, indexText, field, sub] = parts;
  const n = node as unknown as Props;
  if (prop === 'fills' || prop === 'strokes') {
    const paints = n[prop] as Props[] | undefined;
    const index = Number(indexText);
    const paint = paints?.[index];
    if (!paints || !paint) return null;
    let next: Props | null = null;
    if (parts.length === 2) {
      const color = colorOf(value);
      if (paint.type !== 'SOLID' || !color) return null;
      next = paintWith(paint as { color: RGB; opacity: number }, color);
    } else if (field === 'opacity') {
      const v = num(value);
      if (v === null) return null;
      next = { ...paint, opacity: clamp(v / 100, 0, 1) };
    } else if (field === 'stops') {
      const color = colorOf(value);
      const stops = paint.stops as { color: RGB; opacity: number; position: number }[] | undefined;
      const stop = stops?.[Number(sub)];
      if (!color || !stops || !stop) return null;
      next = { ...paint, stops: stops.map((entry, i) => (i === Number(sub) ? paintWith(entry, color) : entry)) };
    }
    if (!next) return null;
    return { [prop]: paints.map((entry, i) => (i === index ? next : entry)) } as LayerPatch;
  }
  if (prop === 'effects') {
    const effects = node.effects as unknown as Props[];
    const index = Number(indexText);
    const effect = effects[index];
    if (!effect || field === undefined) return null;
    let next: Props | null = null;
    if (field === 'color') {
      const color = colorOf(value);
      if (!color || !('color' in effect)) return null;
      next = paintWith(effect as unknown as { color: RGB; opacity: number }, color);
    } else if ((EFFECT_FLOATS as readonly string[]).includes(field)) {
      const v = num(value);
      if (v === null) return null;
      const shadow = effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW';
      // Figma calls a shadow's blur its radius.
      const target = field === 'radius' ? (shadow ? 'blur' : 'radius') : field;
      if (!(target in effect)) return null;
      next = { ...effect, [target]: target === 'offsetX' || target === 'offsetY' || target === 'spread' ? v : Math.max(0, v) };
    }
    if (!next) return null;
    return { effects: effects.map((entry, i) => (i === index ? next : entry)) } as unknown as LayerPatch;
  }
  if (prop === 'layoutGrids') {
    if (node.type !== 'FRAME') return null;
    const grids = node.layoutGrids;
    const index = Number(indexText);
    const grid = grids[index];
    const v = num(value);
    if (!grid || v === null || !(GRID_FIELDS as readonly string[]).includes(field ?? '')) return null;
    const fixed = field === 'count' ? Math.max(1, Math.round(v)) : field === 'offset' ? v : Math.max(field === 'size' ? 1 : 0, v);
    return { layoutGrids: grids.map((entry, i) => (i === index ? { ...entry, [field as string]: fixed } : entry)) } as LayerPatch;
  }
  if (prop === 'cornerRadii') {
    if (node.type !== 'FRAME' && node.type !== 'RECTANGLE') return null;
    const v = num(value);
    const index = Number(indexText);
    if (v === null || !(index >= 0 && index < 4)) return null;
    // Binding one corner gives the layer a radius per corner, from the one it had for all.
    const radii = [...(node.cornerRadii ?? [node.cornerRadius, node.cornerRadius, node.cornerRadius, node.cornerRadius])] as [number, number, number, number];
    radii[index] = Math.max(0, v);
    return { cornerRadii: radii } as LayerPatch;
  }
  if (prop === 'strokeSides') {
    if (node.type !== 'FRAME' && node.type !== 'RECTANGLE') return null;
    const v = num(value);
    if (v === null || !(SIDES as readonly string[]).includes(indexText ?? '')) return null;
    const w = node.strokeWeight;
    const sides = { ...(node.strokeSides ?? { top: w, right: w, bottom: w, left: w }), [indexText as string]: Math.max(0, v) };
    return { strokeSides: sides } as LayerPatch;
  }
  if (prop === 'codeProps') {
    if (node.type !== 'RECTANGLE' || !node.code?.react || parts.length !== 2 || !indexText) return null;
    const color = colorOf(value);
    const hex = (v: number): string => Math.round(clamp(v, 0, 1) * 255).toString(16).padStart(2, '0');
    const plain = codePropValue(color ? `#${hex(color.r)}${hex(color.g)}${hex(color.b)}${color.a !== undefined && color.a < 1 ? hex(color.a) : ''}` : value);
    if (plain === undefined || (!node.codeProps?.[indexText] && Object.keys(node.codeProps ?? {}).length >= CODE_PROPS_MAX)) return null;
    return { codeProps: { ...node.codeProps, [indexText]: plain } };
  }
  if (parts.length > 1) return null;
  const k = key;
  if (k === 'opacity') {
    const v = num(value);
    return v === null ? null : { opacity: clamp(v / 100, 0, 1) };
  }
  if (k === 'visible') {
    if (typeof value === 'boolean') return { visible: value };
    if (value === 'true' || value === 'false') return { visible: value === 'true' };
    return null;
  }
  if (k === 'italic') {
    if (node.type !== 'TEXT') return null;
    if (typeof value === 'boolean') return { italic: value } as LayerPatch;
    if (typeof value === 'string') return { italic: /italic|oblique/i.test(value) } as LayerPatch;
    return null;
  }
  if (k === 'characters') {
    if (typeof value === 'string') return { characters: value } as LayerPatch;
    if (typeof value === 'number' && Number.isFinite(value)) return { characters: formatNumber(value) } as LayerPatch;
    return null;
  }
  if (k === 'fontFamily') return typeof value === 'string' && value.trim() !== '' ? ({ fontFamily: value } as LayerPatch) : null;
  const v = num(value);
  if (v === null) return null;
  if (k === 'fontWeight') return { fontWeight: clamp(Math.round(v / 100) * 100, 100, 900) } as LayerPatch;
  if ((LIMITS as readonly string[]).includes(k)) return { [k]: Math.max(0, v) } as LayerPatch;
  if (k === 'counterAxisSpacing') return { [k]: v } as LayerPatch;
  // Sizes and weights are not negative; a font is at least a pixel.
  const least = k === 'fontSize' || k === 'lineHeight' || k === 'width' || k === 'height' ? 1 : k === 'letterSpacing' ? -200 : 0;
  return { [k]: Math.max(least, v) } as LayerPatch;
}

/** Whether applying a patch would change a layer. */
export function changes(node: LayerNode, patch: LayerPatch): boolean {
  const n = node as unknown as Props;
  return Object.entries(patch).some(([key, value]) => !same(n[key], value));
}
