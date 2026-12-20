// How an agent describes layers, paints and effects to the MCP server, and
// how those descriptions become Evora's own data. Two levels work together:
//
// - Friendly names for what is used most ("fill": "#7C5CFF", "layout",
//   "shadow", "cornerRadius": [12, 12, 0, 0], "textRanges", "path"...).
// - Every other property of a layer, paint or effect by its schema name
//   (DOCUMENT_SCHEMA.md): any key the layer type has is accepted, so nothing
//   Evora can do is out of reach. Colours may be hex anywhere a colour goes.
//
// Ids can be given as "$name" for a layer made earlier in the same call with
// "ref": "name".

import {
  blurEffect,
  createLayer,
  dropShadow,
  glassEffect,
  gradientPaint,
  imagePaint,
  LAYER_TYPES,
  networkFromSubpaths,
  noiseEffect,
  parsePathData,
  patternPaint,
  progressiveBlur,
  shaderPaint,
  solidPaint,
  textureEffect,
  type Effect,
  type EffectType,
  type GradientType,
  type LayerNode,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type Paint,
  type RGB,
} from '../src/core';

/** A mistake in what the agent asked for; it is shown to the agent so it can try again. */
export class ToolError extends Error {}

export type Spec = Record<string, unknown>;

/** What a call knows while it builds: names given to layers, and images brought in. */
export interface BuildContext {
  refs: Map<string, NodeId>;
  /** Images already stored in the document, by the "src" the agent gave. */
  images: Map<string, string>;
}

export function newContext(): BuildContext {
  return { refs: new Map(), images: new Map() };
}

/** An id, or "$name" for a layer named with "ref" earlier in the same call. */
export function resolveId(ctx: BuildContext | undefined, value: unknown, what = 'id'): string {
  if (typeof value !== 'string' || !value) throw new ToolError(`${what} must be a string id (or "$name" for a layer given "ref": "name" earlier in this call).`);
  if (value.startsWith('$')) {
    const id = ctx?.refs.get(value.slice(1));
    if (!id) throw new ToolError(`No layer was given "ref": "${value.slice(1)}" earlier in this call.`);
    return id;
  }
  return value;
}

// ------------------------------------------------------------------- colours

const NAMED: Record<string, string> = {
  white: '#FFFFFF',
  black: '#000000',
  transparent: '#00000000',
  red: '#FF3B30',
  green: '#34C759',
  blue: '#007AFF',
  yellow: '#FFCC00',
  orange: '#FF9500',
  purple: '#AF52DE',
  pink: '#FF2D55',
  gray: '#8E8E93',
  grey: '#8E8E93',
};

export function parseColor(value: unknown): { color: RGB; opacity: number } {
  if (typeof value === 'object' && value !== null && typeof (value as RGB).r === 'number') {
    const c = value as RGB & { a?: number };
    return { color: { r: c.r, g: c.g, b: c.b }, opacity: typeof c.a === 'number' ? c.a : 1 };
  }
  let text = typeof value === 'string' ? value.trim() : '';
  if (NAMED[text.toLowerCase()]) text = NAMED[text.toLowerCase()]!;
  const rgba = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+%?)\s*)?\)$/i.exec(text);
  if (rgba) {
    const alpha = rgba[4] === undefined ? 1 : rgba[4].endsWith('%') ? parseFloat(rgba[4]) / 100 : parseFloat(rgba[4]);
    return { color: { r: +rgba[1]! / 255, g: +rgba[2]! / 255, b: +rgba[3]! / 255 }, opacity: Math.max(0, Math.min(1, alpha)) };
  }
  const match = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(text);
  if (!match) throw new ToolError(`${JSON.stringify(value)} is not a colour. Use hex such as "#7C5CFF" or "#7C5CFF80", "rgba(124, 92, 255, 0.5)", or a name such as "white".`);
  let hex = match[1] as string;
  if (hex.length <= 4) hex = [...hex].map((c) => c + c).join('');
  const byte = (i: number) => parseInt(hex.slice(i, i + 2), 16) / 255;
  return { color: { r: byte(0), g: byte(2), b: byte(4) }, opacity: hex.length === 8 ? byte(6) : 1 };
}

export function hexOf(color: RGB): string {
  return '#' + [color.r, color.g, color.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

const isRGB = (value: unknown): value is RGB =>
  typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length === 3 && ['r', 'g', 'b'].every((k) => typeof (value as Record<string, unknown>)[k] === 'number');

export const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Brings a value the agent gave into the shape of `base` (the default value
 * of the same property): colours given as text become colours, objects are
 * merged key by key, words for options are upper-cased. Anything else is
 * taken as it is; the document is checked as a whole afterwards.
 */
export function shapeLike(base: unknown, value: unknown, where: string): unknown {
  if (isRGB(base) && (typeof value === 'string' || isPlainObject(value))) return parseColor(value).color;
  if (Array.isArray(base) && Array.isArray(value) && base.length > 0 && isRGB(base[0])) return value.map((v) => parseColor(v).color);
  if (isPlainObject(base) && isPlainObject(value)) {
    const out: Record<string, unknown> = { ...base };
    for (const [key, v] of Object.entries(value)) out[key] = key in base ? shapeLike(base[key], v, `${where}.${key}`) : v;
    return out;
  }
  if (typeof base === 'string' && /^[A-Z][A-Z_]*$/.test(base) && typeof value === 'string' && /^[a-z][a-z_]*$/i.test(value)) return value.toUpperCase();
  return value;
}

// -------------------------------------------------------------------- paints

const GRADIENTS = ['GRADIENT_LINEAR', 'GRADIENT_RADIAL', 'GRADIENT_ANGULAR', 'GRADIENT_DIAMOND'] as const;
export const PAINT_TYPES = ['SOLID', ...GRADIENTS, 'IMAGE', 'PATTERN', 'SHADER'] as const;

/** Takes the keys of `spec` that `base` has, shaped like it, except those listed. */
function merge<T extends object>(base: T, spec: Spec, skip: readonly string[], where: string): T {
  const out = { ...base } as Record<string, unknown>;
  for (const [key, value] of Object.entries(spec)) {
    if (skip.includes(key)) continue;
    if (!(key in base)) throw new ToolError(`${where} has no "${key}". It has: ${Object.keys(base).filter((k) => k !== 'type').join(', ')}.`);
    out[key] = shapeLike(out[key], value, `${where}.${key}`);
  }
  return out as T;
}

/** One paint, from a colour or from an object with a "type". */
export function paintFrom(value: unknown, ctx: BuildContext | undefined, where = 'paint'): Paint {
  if (typeof value === 'string' || isRGB(value)) {
    const { color, opacity } = parseColor(value);
    return solidPaint(color, opacity);
  }
  if (!isPlainObject(value)) throw new ToolError(`${where} must be a colour or an object with a "type" (${PAINT_TYPES.join(', ')}).`);
  const spec = value;
  const type = typeof spec.type === 'string' ? spec.type.toUpperCase() : 'SOLID';
  if (type === 'SOLID') {
    const { color, opacity } = parseColor(spec.color ?? '#000000');
    return merge(solidPaint(color, typeof spec.opacity === 'number' ? spec.opacity : opacity), spec, ['type', 'color', 'opacity'], where);
  }
  if ((GRADIENTS as readonly string[]).includes(type)) {
    const stops = Array.isArray(spec.stops) ? spec.stops : spec.colors;
    if (!Array.isArray(stops) || stops.length < 2) throw new ToolError(`${where}: a gradient needs "stops" (at least two), e.g. [{"color": "#7C5CFF", "position": 0}, {"color": "#00C2FF", "position": 1}], or "colors": ["#7C5CFF", "#00C2FF"].`);
    const parsed = stops.map((stop, i) => {
      const s: Record<string, unknown> = isPlainObject(stop) ? stop : { color: stop };
      const { color, opacity } = parseColor(s.color);
      return { position: typeof s.position === 'number' ? s.position : i / (stops.length - 1), color, opacity: typeof s.opacity === 'number' ? s.opacity : opacity };
    });
    parsed.sort((a, b) => a.position - b.position);
    const angle = typeof spec.angle === 'number' ? spec.angle : undefined;
    const base = gradientPaint(type as GradientType, parsed[0]!.color, parsed[parsed.length - 1]!.color, angle);
    return merge({ ...base, stops: parsed }, spec, ['type', 'stops', 'colors', 'angle'], where);
  }
  if (type === 'IMAGE') {
    const src = spec.src;
    const hash = typeof spec.imageHash === 'string' ? spec.imageHash : ctx?.images.get(String(src));
    if (!hash) throw new ToolError(`${where}: an image needs "src" (a web address, a file in the workspace, or "data:image/png;base64,...") or the "imageHash" of an image already in the file.`);
    return merge(imagePaint(hash), spec, ['type', 'src', 'imageHash'], where);
  }
  if (type === 'PATTERN') {
    const source = resolveId(ctx, spec.source ?? spec.sourceNodeId, `${where}.source`);
    return merge(patternPaint(source), spec, ['type', 'source', 'sourceNodeId'], where);
  }
  if (type === 'SHADER') {
    const preset = typeof spec.preset === 'string' ? spec.preset.toUpperCase() : typeof spec.code === 'string' ? 'CUSTOM' : 'MESH_GRADIENT';
    return merge(shaderPaint(preset as ReturnType<typeof shaderPaint>['preset']), spec, ['type', 'preset'], where);
  }
  throw new ToolError(`${where}: "${String(spec.type)}" is not a paint type. Use one of ${PAINT_TYPES.join(', ')}.`);
}

/** A list of paints: "none", one colour or paint, or a list of them (bottom first). */
export function paintsFrom(value: unknown, ctx: BuildContext | undefined, where: string): Paint[] {
  if (value === 'none' || value === null || value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).map((v, i) => paintFrom(v, ctx, `${where}[${i}]`));
}

// ------------------------------------------------------------------- effects

export const EFFECT_NAMES: readonly EffectType[] = ['DROP_SHADOW', 'INNER_SHADOW', 'LAYER_BLUR', 'BACKGROUND_BLUR', 'NOISE', 'TEXTURE', 'GLASS'];

function effectBase(type: EffectType, progressive: boolean): Effect {
  switch (type) {
    case 'DROP_SHADOW':
      return dropShadow();
    case 'INNER_SHADOW':
      return { ...dropShadow(), type: 'INNER_SHADOW' };
    case 'LAYER_BLUR':
    case 'BACKGROUND_BLUR':
      return progressive ? progressiveBlur(type) : blurEffect(type);
    case 'NOISE':
      return noiseEffect();
    case 'TEXTURE':
      return textureEffect();
    case 'GLASS':
      return glassEffect();
  }
}

export function effectFrom(value: unknown, where = 'effect'): Effect {
  if (!isPlainObject(value)) throw new ToolError(`${where} must be an object with a "type": ${EFFECT_NAMES.join(', ')}.`);
  const spec: Spec = { ...value };
  const type = (typeof spec.type === 'string' ? spec.type.toUpperCase() : '') as EffectType;
  if (!EFFECT_NAMES.includes(type)) throw new ToolError(`${where}: "type" must be one of ${EFFECT_NAMES.join(', ')}.`);
  // Friendly names a person would use.
  if (spec.x !== undefined) (spec.offsetX = spec.x), delete spec.x;
  if (spec.y !== undefined) (spec.offsetY = spec.y), delete spec.y;
  if (spec.progressive === true) spec.blurType = 'PROGRESSIVE';
  delete spec.progressive;
  const base = effectBase(type, spec.blurType === 'PROGRESSIVE') as unknown as Record<string, unknown>;
  // A colour with alpha ("#00000040") sets the opacity too, unless one is given.
  for (const key of ['color', 'secondaryColor']) {
    if (spec[key] !== undefined && key in base) {
      const { color, opacity } = parseColor(spec[key]);
      spec[key] = color;
      const opacityKey = key === 'color' ? 'opacity' : 'secondaryOpacity';
      if (spec[opacityKey] === undefined && opacity < 1 && opacityKey in base) spec[opacityKey] = opacity;
    }
  }
  return merge(base, spec, ['type'], where) as unknown as Effect;
}

export function effectsFrom(value: unknown, where: string): Effect[] {
  if (value === 'none' || value === null || value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).map((v, i) => effectFrom(v, `${where}[${i}]`));
}

// -------------------------------------------------------------------- layers

/** The default layer of each type: which properties it has and what shape their values take. */
const DEFAULTS = new Map<LayerType, LayerNode>(LAYER_TYPES.map((type) => [type, createLayer(type, 'parent', 'a')]));

export function layerDefaults(type: LayerType): LayerNode {
  return DEFAULTS.get(type) as LayerNode;
}

/** Keys of a layer that are kept by Evora itself and never set directly. */
export const INTERNAL_KEYS: ReadonlySet<string> = new Set(['id', 'type', 'parentId', 'order', 'sourceId', 'overrides', 'widget']);

/** Friendly keys, beside the schema's own. */
export const FRIENDLY_KEYS = [
  'ref',
  'children',
  'fill',
  'stroke',
  'shadow',
  'text',
  'textRanges',
  'layout',
  'padding',
  'gap',
  'widthSizing',
  'heightSizing',
  'path',
  'image',
  'cornerRadius',
  'position',
  'component',
] as const;

const SIDE_KEYS = ['Top', 'Right', 'Bottom', 'Left'] as const;

function num(spec: Spec, key: string): number | undefined {
  const value = spec[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new ToolError(`"${key}" must be a number.`);
  return value;
}

export function oneOf<T extends string>(spec: Spec, key: string, allowed: readonly T[]): T | undefined {
  const value = spec[key];
  if (value === undefined) return undefined;
  const upper = typeof value === 'string' ? value.toUpperCase() : value;
  if (typeof upper !== 'string' || !allowed.includes(upper as T)) throw new ToolError(`"${key}" must be one of ${allowed.join(', ')}.`);
  return upper as T;
}

function paddingPatch(padding: unknown, patch: Record<string, unknown>): void {
  if (typeof padding === 'number') {
    for (const side of SIDE_KEYS) patch[`padding${side}`] = padding;
  } else if (Array.isArray(padding)) {
    // CSS order: [all] | [vertical, horizontal] | [top, horizontal, bottom] | [top, right, bottom, left]
    const p = padding.map(Number);
    const [t, r, b, l] = p.length === 1 ? [p[0], p[0], p[0], p[0]] : p.length === 2 ? [p[0], p[1], p[0], p[1]] : p.length === 3 ? [p[0], p[1], p[2], p[1]] : p;
    Object.assign(patch, { paddingTop: t, paddingRight: r, paddingBottom: b, paddingLeft: l });
  } else if (isPlainObject(padding)) {
    for (const side of ['top', 'right', 'bottom', 'left']) {
      const value = num(padding, side);
      if (value !== undefined) patch[`padding${side[0]!.toUpperCase()}${side.slice(1)}`] = value;
    }
    for (const [axis, sides] of [['horizontal', ['Left', 'Right']], ['vertical', ['Top', 'Bottom']]] as const) {
      const value = num(padding, axis);
      if (value !== undefined) for (const side of sides) patch[`padding${side}`] = value;
    }
  } else throw new ToolError('"padding" must be a number, a list like [16, 24] (CSS order), or {top, right, bottom, left}.');
}

function layoutPatch(layout: Spec, patch: Record<string, unknown>): void {
  const direction = oneOf(layout, 'direction', ['HORIZONTAL', 'VERTICAL', 'NONE', 'ROW', 'COLUMN'] as const);
  if (direction) patch.layoutMode = direction === 'ROW' ? 'HORIZONTAL' : direction === 'COLUMN' ? 'VERTICAL' : direction;
  if (layout.gap === 'auto') patch.primaryAxisAlignItems = 'SPACE_BETWEEN';
  else {
    const gap = num(layout, 'gap');
    if (gap !== undefined) patch.itemSpacing = gap;
  }
  const lineGap = num(layout, 'lineGap') ?? num(layout, 'rowGap');
  if (lineGap !== undefined) patch.counterAxisSpacing = lineGap;
  if (layout.padding !== undefined) paddingPatch(layout.padding, patch);
  const align = oneOf(layout, 'align', ['MIN', 'CENTER', 'MAX', 'SPACE_BETWEEN', 'START', 'END'] as const);
  if (align) patch.primaryAxisAlignItems = align === 'START' ? 'MIN' : align === 'END' ? 'MAX' : align;
  const cross = oneOf(layout, 'crossAlign', ['MIN', 'CENTER', 'MAX', 'BASELINE', 'START', 'END'] as const);
  if (cross) patch.counterAxisAlignItems = cross === 'START' ? 'MIN' : cross === 'END' ? 'MAX' : cross;
  const content = oneOf(layout, 'alignContent', ['AUTO', 'SPACE_BETWEEN'] as const);
  if (content) patch.counterAxisAlignContent = content;
  if (typeof layout.wrap === 'boolean') patch.layoutWrap = layout.wrap ? 'WRAP' : 'NO_WRAP';
  if (typeof layout.reversed === 'boolean') patch.itemsReversed = layout.reversed;
  const known = ['direction', 'gap', 'lineGap', 'rowGap', 'padding', 'align', 'crossAlign', 'alignContent', 'wrap', 'reversed'];
  const unknown = Object.keys(layout).filter((k) => !known.includes(k));
  if (unknown.length) throw new ToolError(`"layout" has no ${unknown.map((k) => `"${k}"`).join(', ')}. It takes: ${known.join(', ')}.`);
}

/** The ranges of a text layer with styles of their own, from "textRanges". */
export function rangesFrom(value: unknown, characters: string): Record<string, unknown>[] {
  if (!Array.isArray(value)) throw new ToolError('"textRanges" must be a list such as [{"match": "free", "fontWeight": 700, "color": "#7C5CFF"}] or [{"start": 0, "end": 5, ...}].');
  const ranges: Record<string, unknown>[] = [];
  for (const raw of value) {
    if (!isPlainObject(raw)) throw new ToolError('Each text range must be an object.');
    const { start: s, end: e, match, all, ...style } = raw;
    const spans: [number, number][] = [];
    if (typeof match === 'string') {
      let from = 0;
      for (;;) {
        const at = characters.indexOf(match, from);
        if (at < 0) break;
        spans.push([at, at + match.length]);
        if (all !== true) break;
        from = at + match.length;
      }
      if (!spans.length) throw new ToolError(`The text has no "${match}" for a text range to style.`);
    } else if (typeof s === 'number' && typeof e === 'number') spans.push([s, e]);
    else throw new ToolError('A text range needs "match" (words in the text) or "start" and "end".');
    const shaped: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(style)) {
      if (key === 'color') shaped.color = parseColor(v).color;
      else if (key === 'textDecoration') shaped.textDecoration = typeof v === 'string' ? v.toUpperCase() : v;
      else if (['fontFamily', 'fontSize', 'fontWeight', 'italic', 'letterSpacing'].includes(key)) shaped[key] = v;
      else throw new ToolError(`A text range can set fontFamily, fontSize, fontWeight, italic, letterSpacing, textDecoration and color, not "${key}".`);
    }
    for (const [start, end] of spans) ranges.push({ start, end, ...shaped });
  }
  ranges.sort((a, b) => (a.start as number) - (b.start as number));
  return ranges;
}

/**
 * Turns the agent's description of a layer into a patch for a layer of
 * `type`. `current` is the layer as it is now, when an existing one is changed.
 */
export function patchFrom(spec: Spec, type: LayerType, ctx: BuildContext | undefined, current?: LayerNode): LayerPatch {
  const base = (current ?? layerDefaults(type)) as unknown as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const unknown: string[] = [];
  const textOf = () => String(spec.text ?? spec.characters ?? (current as { characters?: string } | undefined)?.characters ?? '');

  for (const [key, value] of Object.entries(spec)) {
    if (value === undefined) continue;
    if ((FRIENDLY_KEYS as readonly string[]).includes(key) || key === 'type' || key === 'id') continue;
    if (INTERNAL_KEYS.has(key)) throw new ToolError(`"${key}" is kept by Evora itself and can't be set.`);
    if (!(key in base)) {
      unknown.push(key);
      continue;
    }
    if (key === 'fills' || key === 'strokes') patch[key] = paintsFrom(value, ctx, key);
    else if (key === 'effects') patch[key] = effectsFrom(value, key);
    else if (key === 'characters' && typeof value !== 'string') throw new ToolError('"characters" must be a string.');
    else if (key === 'styleRanges') patch[key] = rangesFrom(value, textOf());
    else patch[key] = shapeLike(base[key], value, key);
  }
  if (unknown.length) {
    const has = Object.keys(base).filter((k) => !INTERNAL_KEYS.has(k));
    throw new ToolError(`A ${type} layer has no ${unknown.map((k) => `"${k}"`).join(', ')}. Friendly keys: ${FRIENDLY_KEYS.join(', ')}. Its own properties: ${has.join(', ')}.`);
  }

  if (spec.fill !== undefined) patch.fills = paintsFrom(spec.fill, ctx, 'fill');
  if (spec.stroke !== undefined) {
    if (isPlainObject(spec.stroke) && !('type' in spec.stroke)) {
      const s = spec.stroke;
      if (s.color !== undefined) patch.strokes = paintsFrom(s.color, ctx, 'stroke.color');
      if (typeof s.weight === 'number') patch.strokeWeight = s.weight;
      if (s.align !== undefined) patch.strokeAlign = oneOf(s, 'align', ['INSIDE', 'CENTER', 'OUTSIDE'] as const);
      if (Array.isArray(s.dash)) patch.dashPattern = s.dash;
      if (s.cap !== undefined) patch.strokeCap = oneOf(s, 'cap', ['NONE', 'ROUND', 'SQUARE'] as const);
      if (s.join !== undefined) patch.strokeJoin = oneOf(s, 'join', ['MITER', 'BEVEL', 'ROUND'] as const);
      if (isPlainObject(s.sides)) patch.strokeSides = shapeLike({ top: 0, right: 0, bottom: 0, left: 0 }, s.sides, 'stroke.sides');
    } else patch.strokes = paintsFrom(spec.stroke, ctx, 'stroke');
  }
  if (spec.image !== undefined) {
    const image = isPlainObject(spec.image) ? spec.image : { src: spec.image };
    patch.fills = [paintFrom({ type: 'IMAGE', ...image }, ctx, 'image')];
  }
  if (spec.shadow !== undefined) {
    const shadows = spec.shadow === 'none' ? [] : (Array.isArray(spec.shadow) ? spec.shadow : [spec.shadow]).map((s, i) => effectFrom({ type: 'DROP_SHADOW', y: 4, blur: 12, color: '#00000026', ...(s as Spec) }, `shadow[${i}]`));
    const others = ((patch.effects as Effect[] | undefined) ?? current?.effects ?? []).filter((e) => e.type !== 'DROP_SHADOW');
    patch.effects = [...shadows, ...others];
  }
  if (spec.cornerRadius !== undefined) {
    if (!('cornerRadius' in base)) throw new ToolError(`A ${type} layer has no corner radius (frames and rectangles do).`);
    if (Array.isArray(spec.cornerRadius)) {
      const r = (spec.cornerRadius as number[]).map(Number);
      const [topLeft, topRight, bottomRight, bottomLeft] = r.length === 1 ? [r[0], r[0], r[0], r[0]] : r.length === 2 ? [r[0], r[1], r[0], r[1]] : r.length === 3 ? [r[0], r[1], r[2], r[1]] : r;
      patch.cornerRadii = [topLeft, topRight, bottomRight, bottomLeft];
    } else if (isPlainObject(spec.cornerRadius)) {
      const c = spec.cornerRadius;
      patch.cornerRadii = [c.topLeft ?? 0, c.topRight ?? 0, c.bottomRight ?? 0, c.bottomLeft ?? 0];
    } else {
      patch.cornerRadius = num(spec, 'cornerRadius');
      patch.cornerRadii = null;
    }
  }
  if (spec.position !== undefined) patch.layoutPositioning = oneOf(spec, 'position', ['AUTO', 'ABSOLUTE'] as const);

  if (type === 'TEXT') {
    if (spec.text !== undefined) {
      if (typeof spec.text !== 'string') throw new ToolError('"text" must be a string.');
      patch.characters = spec.text;
    }
    if (spec.textRanges !== undefined) patch.styleRanges = rangesFrom(spec.textRanges, textOf());
    // A text with a set width wraps inside it; otherwise it grows to fit its words.
    if (spec.textAutoResize === undefined && (spec.width !== undefined || spec.widthSizing === 'FILL')) patch.textAutoResize = spec.height !== undefined ? 'NONE' : 'HEIGHT';
  } else if (spec.text !== undefined || spec.textRanges !== undefined) {
    throw new ToolError('"text" and "textRanges" apply only to TEXT layers.');
  }

  if (spec.path !== undefined) {
    if (type !== 'VECTOR') throw new ToolError('"path" (SVG path data) applies only to VECTOR layers.');
    if (typeof spec.path !== 'string') throw new ToolError('"path" must be SVG path data such as "M0 0 L10 10 Z".');
    const network = networkFromSubpaths(parsePathData(spec.path));
    if (!network.vertices.length) throw new ToolError('"path" has no points.');
    patch.network = network;
  }

  const frameOnly = (key: string) => {
    if (type !== 'FRAME') throw new ToolError(`"${key}" applies only to frames.`);
  };
  if (spec.layout !== undefined) {
    frameOnly('layout');
    if (!isPlainObject(spec.layout)) throw new ToolError('"layout" must be an object such as {"direction": "VERTICAL", "gap": 16, "padding": 24}.');
    layoutPatch(spec.layout, patch);
  }
  if (spec.padding !== undefined) {
    frameOnly('padding');
    paddingPatch(spec.padding, patch);
  }
  if (spec.gap !== undefined) {
    frameOnly('gap');
    if (spec.gap === 'auto') patch.primaryAxisAlignItems = 'SPACE_BETWEEN';
    else patch.itemSpacing = num(spec, 'gap');
  }
  const widthSizing = oneOf(spec, 'widthSizing', ['FIXED', 'HUG', 'FILL'] as const);
  if (widthSizing) patch.layoutSizingHorizontal = widthSizing;
  const heightSizing = oneOf(spec, 'heightSizing', ['FIXED', 'HUG', 'FILL'] as const);
  if (heightSizing) patch.layoutSizingVertical = heightSizing;
  return patch as LayerPatch;
}

/** The images a description uses ("image" and IMAGE paints with "src"), to bring in before the layers are made. */
export function imageSources(value: unknown, found = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) imageSources(v, found);
  else if (isPlainObject(value)) {
    if (typeof value.image === 'string') found.add(value.image);
    if (isPlainObject(value.image) && typeof value.image.src === 'string') found.add(value.image.src);
    if (typeof value.type === 'string' && value.type.toUpperCase() === 'IMAGE' && typeof value.src === 'string') found.add(value.src);
    for (const v of Object.values(value)) if (typeof v === 'object' && v !== null) imageSources(v, found);
  }
  return found;
}
