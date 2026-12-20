import { gradientHandles } from '../../document/factory';
import type { BlendMode, Effect, GradientPaint, LayerPatch, Paint, RGB, TextAlign, TextStyleRange, VectorNetwork } from '../../document/schema';
import { hsvToRgb } from '../../color';
import { fontFromPdfName } from '../../import/pdf';
import type { PathCurve, Subpath } from '../../import/pathData';
import { clamp01, FormatImportError, ImageBin, imageFill, solid, vectorFromSubpaths, warnOnce, type ImportedBoard, type ImportedDesign, type ImportedNode } from '../common';
import type { PsdColor, PsdDocument, PsdEffects, PsdLayer, PsdPath, PsdPixels, PsdShadow, PsdTextStyle, PsdVectorContent } from './psdModel';

/**
 * Photoshop documents (.psd, .psb) as Evora layers: pixel layers become
 * rectangles with the layer's pixels as an image fill, groups become groups,
 * text layers editable text (font, size, colour, alignment, runs of other
 * styles), shape layers vectors (or rectangles and ellipses when Photoshop
 * kept how they were drawn) with their fill and stroke, layer masks and vector
 * masks become Evora masks, clipping masks too, and opacity, blend modes,
 * visibility and the layer styles that Evora has (drop and inner shadow,
 * stroke, colour overlay, glows as shadows) come with them. Artboards become
 * frames. What has no counterpart is listed in `warnings`.
 */

export interface PsdReadEnvironment {
  /** The layer's pixels, decoded (RGBA, any depth). Null when it has none. */
  pixels(layer: PsdLayer): PsdPixels | null;
  /** The layer mask's pixels (grey). Null when it has none. */
  maskPixels(layer: PsdLayer): PsdPixels | null;
  encodePng(width: number, height: number, rgba: Uint8Array): Promise<Uint8Array>;
  hash(bytes: Uint8Array): Promise<string>;
}

export const MAX_PSD_LAYERS = 10_000;
export const MAX_PSD_LAYER_PIXELS = 16384 * 16384;

const BLEND: Record<string, BlendMode> = {
  normal: 'NORMAL',
  'pass through': 'NORMAL',
  darken: 'DARKEN',
  multiply: 'MULTIPLY',
  'color burn': 'COLOR_BURN',
  lighten: 'LIGHTEN',
  screen: 'SCREEN',
  'color dodge': 'COLOR_DODGE',
  overlay: 'OVERLAY',
  'soft light': 'SOFT_LIGHT',
  'hard light': 'HARD_LIGHT',
  difference: 'DIFFERENCE',
  exclusion: 'EXCLUSION',
  hue: 'HUE',
  saturation: 'SATURATION',
  color: 'COLOR',
  luminosity: 'LUMINOSITY',
};
/** Blend modes Evora lacks, by the nearest it has. */
const NEAR_BLEND: Record<string, BlendMode> = {
  dissolve: 'NORMAL',
  'linear burn': 'COLOR_BURN',
  'darker color': 'DARKEN',
  'linear dodge': 'COLOR_DODGE',
  'lighter color': 'LIGHTEN',
  'vivid light': 'HARD_LIGHT',
  'linear light': 'HARD_LIGHT',
  'pin light': 'HARD_LIGHT',
  'hard mix': 'HARD_LIGHT',
  subtract: 'DIFFERENCE',
  divide: 'SCREEN',
};

export function psdColor(color: PsdColor | undefined): RGB {
  if (!color) return { r: 0, g: 0, b: 0 };
  if (color.fr !== undefined) return { r: clamp01(color.fr), g: clamp01(color.fg ?? 0), b: clamp01(color.fb ?? 0) };
  if (color.r !== undefined) return { r: clamp01(color.r / 255), g: clamp01((color.g ?? 0) / 255), b: clamp01((color.b ?? 0) / 255) };
  if (color.h !== undefined) return hsvToRgb({ h: ((color.h % 360) + 360) % 360, s: clamp01(color.s ?? 0), v: clamp01((color as { b?: number }).b ?? 0) });
  if (color.c !== undefined) {
    const k = (color.k ?? 0) / 255;
    return { r: clamp01((1 - color.c / 255) * (1 - k)), g: clamp01((1 - (color.m ?? 0) / 255) * (1 - k)), b: clamp01((1 - (color.y ?? 0) / 255) * (1 - k)) };
  }
  if (color.k !== undefined) {
    const v = clamp01(1 - color.k / 255);
    return { r: v, g: v, b: v };
  }
  return { r: 0, g: 0, b: 0 };
}

const unit = (value: { value: number } | undefined, fallback = 0): number => (value && Number.isFinite(value.value) ? value.value : fallback);

/** Pixels as 8-bit RGBA. */
export function rgba8(pixels: PsdPixels): Uint8Array {
  const { data } = pixels;
  if (data instanceof Uint8Array || data instanceof Uint8ClampedArray) return data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  const out = new Uint8Array(data.length);
  if (data instanceof Uint16Array) for (let i = 0; i < data.length; i++) out[i] = (data[i] as number) >> 8;
  else for (let i = 0; i < data.length; i++) out[i] = Math.round(clamp01(data[i] as number) * 255);
  return out;
}

/** A Photoshop path (knots in document pixels) as subpaths. */
export function psdPathToSubpaths(paths: readonly PsdPath[]): Subpath[] {
  const out: Subpath[] = [];
  for (const path of paths) {
    const knots = path.knots.filter((k) => Array.isArray(k.points) && k.points.length >= 6);
    if (knots.length === 0) continue;
    const curves: PathCurve[] = [];
    // Photoshop keeps path points as fixed-point fractions of the canvas: rounded to a thousandth of a pixel.
    const point = (k: (typeof knots)[number], i: number) => ({ x: Math.round((k.points[i * 2] as number) * 1000) / 1000, y: Math.round((k.points[i * 2 + 1] as number) * 1000) / 1000 });
    const count = path.open ? knots.length - 1 : knots.length;
    for (let i = 0; i < count; i++) {
      const a = knots[i] as (typeof knots)[number];
      const b = knots[(i + 1) % knots.length] as (typeof knots)[number];
      curves.push({ p0: point(a, 1), p1: point(a, 2), p2: point(b, 0), p3: point(b, 1) });
    }
    out.push({ curves, closed: !path.open, start: point(knots[0] as (typeof knots)[number], 1) });
  }
  return out;
}

function vectorContentPaint(content: PsdVectorContent | undefined, warnings: string[], opacity = 1): Paint | null {
  if (!content) return null;
  if (content.type === 'color') return solid(psdColor((content as { color: PsdColor }).color), opacity);
  if (content.type === 'solid' && Array.isArray((content as { colorStops?: unknown }).colorStops)) {
    const gradient = content as Extract<PsdVectorContent, { type: 'solid' }>;
    const stops = gradient.colorStops.map((stop) => {
      const location = clamp01(stop.location / 4096);
      const near = [...gradient.opacityStops].sort((a, b) => Math.abs(a.location / 4096 - location) - Math.abs(b.location / 4096 - location))[0];
      return { position: location, color: psdColor(stop.color), opacity: near ? clamp01(near.opacity) : 1 };
    });
    if (gradient.reverse) stops.forEach((stop) => (stop.position = 1 - stop.position));
    stops.sort((a, b) => a.position - b.position);
    if (stops.length < 2) return stops[0] ? solid(stops[0].color, stops[0].opacity * opacity) : null;
    const style = gradient.style ?? 'linear';
    const type: GradientPaint['type'] = style === 'radial' ? 'GRADIENT_RADIAL' : style === 'angle' ? 'GRADIENT_ANGULAR' : style === 'diamond' ? 'GRADIENT_DIAMOND' : 'GRADIENT_LINEAR';
    if (style === 'reflected' || style === 'shape burst') warnOnce(warnings, `A “${style}” gradient was brought in as a linear one.`);
    const handles = type === 'GRADIENT_LINEAR' ? gradientHandles(-(gradient.angle ?? 90)) : { from: { x: 0.5, y: 0.5 }, to: { x: 1, y: 0.5 } };
    return { type, stops, ...handles, opacity: clamp01(opacity), visible: true };
  }
  warnOnce(warnings, 'A pattern fill was left out.');
  return null;
}

function shadowOf(shadow: PsdShadow, type: 'DROP_SHADOW' | 'INNER_SHADOW', glow = false): Effect {
  const angle = ((shadow.angle ?? 120) * Math.PI) / 180;
  const distance = glow ? 0 : unit(shadow.distance);
  const size = unit(shadow.size, 5);
  return {
    type,
    color: psdColor(shadow.color),
    opacity: clamp01(shadow.opacity ?? 0.75),
    offsetX: Math.round(-Math.cos(angle) * distance * 100) / 100,
    offsetY: Math.round(Math.sin(angle) * distance * 100) / 100,
    blur: size,
    spread: (size * unit(shadow.choke)) / 100,
    visible: true,
  };
}

const enabled = (effect: { enabled?: boolean; present?: boolean } | undefined): boolean => !!effect && effect.enabled !== false && effect.present !== false;

/** The layer styles Evora has, as effects and strokes; what it lacks is listed. A colour overlay is given back for the caller. */
function layerStyles(effects: PsdEffects | undefined, warnings: string[]): { effects: Effect[]; strokes: Paint[]; strokeWeight?: number; strokeAlign?: 'INSIDE' | 'CENTER' | 'OUTSIDE'; overlay: { color: RGB; opacity: number } | null } {
  const out = { effects: [] as Effect[], strokes: [] as Paint[], strokeWeight: undefined as number | undefined, strokeAlign: undefined as 'INSIDE' | 'CENTER' | 'OUTSIDE' | undefined, overlay: null as { color: RGB; opacity: number } | null };
  if (!effects || effects.disabled) return out;
  for (const shadow of effects.dropShadow ?? []) if (enabled(shadow)) out.effects.push(shadowOf(shadow, 'DROP_SHADOW'));
  for (const shadow of effects.innerShadow ?? []) if (enabled(shadow)) out.effects.push(shadowOf(shadow, 'INNER_SHADOW'));
  if (enabled(effects.outerGlow)) {
    out.effects.push(shadowOf(effects.outerGlow as PsdShadow, 'DROP_SHADOW', true));
    warnOnce(warnings, 'Outer glows were brought in as shadows without an offset.');
  }
  if (enabled(effects.innerGlow)) {
    out.effects.push(shadowOf(effects.innerGlow as PsdShadow, 'INNER_SHADOW', true));
    warnOnce(warnings, 'Inner glows were brought in as inner shadows without an offset.');
  }
  const stroke = (effects.stroke ?? []).find(enabled);
  if (stroke) {
    if (stroke.fillType && stroke.fillType !== 'color') warnOnce(warnings, 'Gradient and pattern strokes (layer style) were brought in as solid strokes.');
    out.strokes.push(solid(psdColor(stroke.color), stroke.opacity ?? 1));
    out.strokeWeight = unit(stroke.size, 1);
    out.strokeAlign = stroke.position === 'inside' ? 'INSIDE' : stroke.position === 'center' ? 'CENTER' : 'OUTSIDE';
  }
  const overlay = (effects.solidFill ?? []).find(enabled);
  if (overlay) out.overlay = { color: psdColor(overlay.color), opacity: clamp01(overlay.opacity ?? 1) };
  if (enabled(effects.bevel as { enabled?: boolean })) warnOnce(warnings, 'Bevel and emboss styles were left out.');
  if (enabled(effects.satin as { enabled?: boolean })) warnOnce(warnings, 'Satin styles were left out.');
  if ((effects.gradientOverlay ?? []).some((item) => enabled(item as { enabled?: boolean }))) warnOnce(warnings, 'Gradient overlays (layer style) were left out.');
  if (enabled(effects.patternOverlay as { enabled?: boolean })) warnOnce(warnings, 'Pattern overlays were left out.');
  return out;
}

const JUSTIFY: Record<string, TextAlign> = { left: 'LEFT', right: 'RIGHT', center: 'CENTER', 'justify-left': 'JUSTIFIED', 'justify-right': 'JUSTIFIED', 'justify-center': 'JUSTIFIED', 'justify-all': 'JUSTIFIED' };

function textStyleOf(style: PsdTextStyle | undefined, scale: number): { family?: string; weight?: number; italic?: boolean; size?: number; color?: RGB; underline?: boolean; strike?: boolean; tracking?: number; leading?: number } {
  if (!style) return {};
  const font = style.font?.name ? fontFromPdfName(style.font.name, { bold: style.fauxBold, italic: style.fauxItalic }) : null;
  const size = style.fontSize ? Math.round(style.fontSize * scale * 100) / 100 : undefined;
  return {
    family: font?.family,
    weight: font?.weight,
    italic: font?.italic,
    size,
    color: style.fillColor ? psdColor(style.fillColor) : undefined,
    underline: style.underline,
    strike: style.strikethrough,
    tracking: style.tracking !== undefined && size ? (style.tracking / 1000) * size : undefined,
    leading: style.autoLeading === false && style.leading ? style.leading * scale : undefined,
  };
}

interface ReadState {
  env: PsdReadEnvironment;
  bin: ImageBin;
  warnings: string[];
  count: number;
  docWidth: number;
  docHeight: number;
}

/** A layer's pixels as an image rectangle, with a colour overlay laid into the pixels. */
async function pixelLayer(layer: PsdLayer, state: ReadState, overlay: { color: RGB; opacity: number } | null): Promise<ImportedNode | null> {
  const left = layer.left ?? 0;
  const top = layer.top ?? 0;
  const width = (layer.right ?? 0) - left;
  const height = (layer.bottom ?? 0) - top;
  if (width <= 0 || height <= 0) return null;
  if (width * height > MAX_PSD_LAYER_PIXELS) {
    warnOnce(state.warnings, `A layer larger than ${MAX_PSD_LAYER_PIXELS} pixels was left out.`);
    return null;
  }
  const pixels = state.env.pixels(layer);
  if (!pixels || pixels.width <= 0 || pixels.height <= 0) return null;
  let rgba = rgba8(pixels);
  if (overlay) {
    rgba = new Uint8Array(rgba);
    const o = overlay.opacity;
    for (let i = 0; i < rgba.length; i += 4) {
      rgba[i] = Math.round((rgba[i] as number) * (1 - o) + overlay.color.r * 255 * o);
      rgba[i + 1] = Math.round((rgba[i + 1] as number) * (1 - o) + overlay.color.g * 255 * o);
      rgba[i + 2] = Math.round((rgba[i + 2] as number) * (1 - o) + overlay.color.b * 255 * o);
    }
  }
  const png = await state.env.encodePng(pixels.width, pixels.height, rgba);
  const { hash } = await state.bin.add(png, `${layer.name ?? 'Layer'}.png`, 'image/png');
  return { type: 'RECTANGLE', props: { x: left, y: top, width: pixels.width, height: pixels.height, fills: [imageFill(hash, 'FILL')] }, children: [] };
}

/** A raster layer mask as a luminance mask layer covering the layer (outside the mask's box: its default colour). */
async function rasterMask(layer: PsdLayer, state: ReadState): Promise<ImportedNode | null> {
  const mask = layer.mask;
  if (!mask || mask.disabled) return null;
  const pixels = state.env.maskPixels(layer);
  const mLeft = mask.left ?? 0;
  const mTop = mask.top ?? 0;
  const left = Math.min(layer.left ?? 0, mLeft);
  const top = Math.min(layer.top ?? 0, mTop);
  const right = Math.max(layer.right ?? 0, mask.right ?? 0);
  const bottom = Math.max(layer.bottom ?? 0, mask.bottom ?? 0);
  const width = right - left;
  const height = bottom - top;
  if (width <= 0 || height <= 0 || width * height > MAX_PSD_LAYER_PIXELS) return null;
  const fill = mask.defaultColor ?? 0;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = fill;
    rgba[i * 4 + 3] = 255;
  }
  if (pixels) {
    const src = rgba8(pixels);
    const channels = src.length >= pixels.width * pixels.height * 4 ? 4 : 1;
    for (let y = 0; y < pixels.height; y++) {
      for (let x = 0; x < pixels.width; x++) {
        const tx = x + mLeft - left;
        const ty = y + mTop - top;
        if (tx < 0 || ty < 0 || tx >= width || ty >= height) continue;
        const v = src[(y * pixels.width + x) * channels] as number;
        const at = (ty * width + tx) * 4;
        rgba[at] = rgba[at + 1] = rgba[at + 2] = v;
      }
    }
  }
  const png = await state.env.encodePng(width, height, rgba);
  const { hash } = await state.bin.add(png, `${layer.name ?? 'Layer'} mask.png`, 'image/png');
  return { type: 'RECTANGLE', props: { name: `${layer.name ?? 'Layer'} mask`, x: left, y: top, width, height, fills: [imageFill(hash, 'FILL')], isMask: true, maskType: 'LUMINANCE' }, children: [] };
}

function vectorNode(subpaths: Subpath[], fillRule: 'even-odd' | 'non-zero' | undefined): { props: LayerPatch; network: VectorNetwork } | null {
  return vectorFromSubpaths(subpaths, fillRule === 'even-odd' ? 'EVENODD' : 'NONZERO');
}

/** A shape layer: a rectangle or an ellipse when Photoshop kept that, otherwise a vector. */
function shapeLayer(layer: PsdLayer, state: ReadState): ImportedNode | null {
  const paths = layer.vectorMask?.paths ?? [];
  const fill = layer.vectorStroke?.fillEnabled === false ? null : vectorContentPaint(layer.vectorFill, state.warnings);
  const props: LayerPatch = { fills: fill ? [fill] : [] };
  const stroke = layer.vectorStroke;
  if (stroke && stroke.strokeEnabled) {
    const paint = vectorContentPaint(stroke.content, state.warnings, stroke.opacity ?? 1);
    if (paint) {
      props.strokes = [paint];
      props.strokeWeight = unit(stroke.lineWidth, 1);
      props.strokeAlign = stroke.lineAlignment === 'inside' ? 'INSIDE' : stroke.lineAlignment === 'outside' ? 'OUTSIDE' : 'CENTER';
      props.strokeCap = stroke.lineCapType === 'round' ? 'ROUND' : stroke.lineCapType === 'square' ? 'SQUARE' : 'NONE';
      props.strokeJoin = stroke.lineJoinType === 'round' ? 'ROUND' : stroke.lineJoinType === 'bevel' ? 'BEVEL' : 'MITER';
      if (stroke.lineDashSet && stroke.lineDashSet.length > 0) props.dashPattern = stroke.lineDashSet.map((d) => unit(d) * props.strokeWeight!);
    }
  }
  // A single rectangle or ellipse, as drawn with Photoshop's shape tools.
  const origins = layer.vectorOrigination?.keyDescriptorList ?? [];
  const origin = origins.length === 1 && paths.length === 1 ? origins[0] : undefined;
  const box = origin?.keyOriginShapeBoundingBox;
  if (origin && box && (origin.keyOriginType === 1 || origin.keyOriginType === 2 || origin.keyOriginType === 5)) {
    const x = unit(box.left);
    const y = unit(box.top);
    const geometry = { x, y, width: unit(box.right) - x, height: unit(box.bottom) - y };
    if (geometry.width > 0 && geometry.height > 0) {
      if (origin.keyOriginType === 5) return { type: 'ELLIPSE', props: { ...props, ...geometry }, children: [] };
      const radii = origin.keyOriginRRectRadii;
      const r = radii ? [unit(radii.topLeft), unit(radii.topRight), unit(radii.bottomRight), unit(radii.bottomLeft)] : [0, 0, 0, 0];
      const same = r.every((v) => v === r[0]);
      return { type: 'RECTANGLE', props: { ...props, ...geometry, cornerRadius: r[0] ?? 0, cornerRadii: same ? null : (r as [number, number, number, number]) }, children: [] };
    }
  }
  if (paths.some((p) => p.operation && p.operation !== 'combine')) warnOnce(state.warnings, 'Shape layers that combine paths by subtracting, intersecting or excluding were brought in with every path filled.');
  const subpaths = psdPathToSubpaths(paths);
  // A path that is the whole canvas (a fill layer) is drawn over the document.
  if (subpaths.length === 0) {
    if (!fill) return null;
    return { type: 'RECTANGLE', props: { ...props, x: 0, y: 0, width: state.docWidth, height: state.docHeight }, children: [] };
  }
  const made = vectorNode(subpaths, paths[0]?.fillRule);
  return made ? { type: 'VECTOR', props: { ...props, ...made.props }, children: [] } : null;
}

function textLayer(layer: PsdLayer, state: ReadState, overlay: { color: RGB; opacity: number } | null): ImportedNode | null {
  const text = layer.text;
  if (!text) return null;
  const transform = text.transform ?? [1, 0, 0, 1, 0, 0];
  const scale = Math.hypot(transform[0] ?? 1, transform[1] ?? 0) || 1;
  const base = textStyleOf(text.style ?? text.styleRuns?.[0]?.style, scale);
  const characters = text.text.replace(/\r\n?/g, '\n').replace(/\u0003/g, '\n');
  const rotation = (Math.atan2(transform[1] ?? 0, transform[0] ?? 1) * 180) / Math.PI;
  if (text.orientation === 'vertical') warnOnce(state.warnings, 'Vertical text was brought in as horizontal text.');
  if (text.warp && text.warp.style && text.warp.style !== 'none') warnOnce(state.warnings, 'Warped text was brought in without its warp.');
  const fontSize = base.size ?? 16;
  const ranges: TextStyleRange[] = [];
  let at = 0;
  for (const run of text.styleRuns ?? []) {
    const style = textStyleOf(run.style, scale);
    const range: TextStyleRange = { start: at, end: Math.min(characters.length, at + run.length) };
    if (style.family && style.family !== base.family) range.fontFamily = style.family;
    if (style.weight && style.weight !== base.weight) range.fontWeight = style.weight;
    if (style.italic !== undefined && style.italic !== base.italic) range.italic = style.italic;
    if (style.size && style.size !== base.size) range.fontSize = style.size;
    if (style.color && base.color && (style.color.r !== base.color.r || style.color.g !== base.color.g || style.color.b !== base.color.b)) range.color = style.color;
    if (style.underline !== base.underline || style.strike !== base.strike) range.textDecoration = style.underline ? 'UNDERLINE' : style.strike ? 'STRIKETHROUGH' : 'NONE';
    at += run.length;
    if (range.end > range.start && Object.keys(range).length > 2) ranges.push(range);
  }
  const color = overlay ? overlay.color : base.color ?? { r: 0, g: 0, b: 0 };
  const left = layer.left ?? transform[4] ?? 0;
  const top = layer.top ?? transform[5] ?? 0;
  const box = text.shapeType === 'box' && text.boxBounds && text.boxBounds.length >= 4 ? { width: ((text.boxBounds[2] as number) - (text.boxBounds[0] as number)) * scale, height: ((text.boxBounds[3] as number) - (text.boxBounds[1] as number)) * scale } : null;
  const width = box ? box.width : Math.max(1, (layer.right ?? left) - left);
  const height = box ? box.height : Math.max(1, (layer.bottom ?? top) - top);
  const props: LayerPatch = {
    x: box ? (transform[4] ?? left) + (text.boxBounds?.[0] ?? 0) * scale : left,
    y: box ? (transform[5] ?? top) + (text.boxBounds?.[1] ?? 0) * scale : top,
    width,
    height,
    rotation: Math.abs(rotation) > 0.01 ? rotation : 0,
    characters,
    fontFamily: base.family ?? 'Inter',
    fontWeight: base.weight ?? 400,
    italic: base.italic ?? false,
    fontSize,
    lineHeight: base.leading ?? null,
    letterSpacing: base.tracking ?? 0,
    textAlign: JUSTIFY[text.paragraphStyle?.justification ?? 'left'] ?? 'LEFT',
    textDecoration: base.underline ? 'UNDERLINE' : base.strike ? 'STRIKETHROUGH' : 'NONE',
    textCase: text.style?.fontCaps === 2 ? 'UPPER' : 'ORIGINAL',
    textAutoResize: box ? 'HEIGHT' : 'WIDTH_AND_HEIGHT',
    fills: [solid(color, overlay ? overlay.opacity : 1)],
    styleRanges: ranges,
  } as LayerPatch;
  return { type: 'TEXT', props, children: [] };
}

/** One layer (with what it holds) as layers; masks and clipping make a group around it. */
async function readLayer(layer: PsdLayer, state: ReadState): Promise<ImportedNode | null> {
  state.count++;
  if (state.count > MAX_PSD_LAYERS) {
    warnOnce(state.warnings, `Only the first ${MAX_PSD_LAYERS} layers were brought in.`);
    return null;
  }
  const name = layer.name ?? 'Layer';
  const raw = (layer.blendMode ?? 'normal').toLowerCase();
  let blendMode = BLEND[raw];
  if (!blendMode) {
    blendMode = NEAR_BLEND[raw] ?? 'NORMAL';
    warnOnce(state.warnings, `The “${raw}” blend mode was brought in as ${blendMode.toLowerCase().replace(/_/g, ' ')}.`);
  }
  const styles = layerStyles(layer.effects, state.warnings);
  const common: LayerPatch = { name, visible: !layer.hidden, opacity: clamp01(layer.opacity ?? 1), blendMode };

  let node: ImportedNode | null = null;
  if (layer.children) {
    const children = await readLayers(layer.children, state);
    if (layer.artboard) warnOnce(state.warnings, 'Artboards inside groups were brought in as groups.');
    node = children.length > 0 ? { type: 'GROUP', props: { ...common, effects: styles.effects }, children } : null;
  } else if (layer.adjustment) {
    warnOnce(state.warnings, `Adjustment layers (${layer.adjustment.type}) were left out.`);
    return null;
  } else if (layer.text) {
    node = textLayer(layer, state, styles.overlay);
  } else if (layer.vectorFill || (layer.vectorStroke && layer.vectorMask)) {
    node = shapeLayer(layer, state);
    if (node && styles.overlay) node.props.fills = [solid(styles.overlay.color, styles.overlay.opacity)];
  } else {
    if (layer.placedLayer) warnOnce(state.warnings, 'Smart objects were brought in as their pixels.');
    node = await pixelLayer(layer, state, styles.overlay);
  }
  if (!node) return null;
  if (node.type !== 'GROUP') {
    Object.assign(node.props, common, { effects: styles.effects });
    if (layer.fillOpacity !== undefined && layer.fillOpacity < 1) node.props.fills = (node.props.fills ?? []).map((paint) => ({ ...paint, opacity: paint.opacity * clamp01(layer.fillOpacity as number) }));
    if (styles.strokes.length > 0) {
      if (node.props.fills?.some((paint) => paint.type === 'IMAGE')) warnOnce(state.warnings, 'Strokes (layer style) on pixel layers follow the layer’s box, not its pixels.');
      node.props.strokes = styles.strokes;
      node.props.strokeWeight = styles.strokeWeight;
      node.props.strokeAlign = styles.strokeAlign;
    }
  }
  // Masks: a group holding the mask (not painted) under the layer.
  const masks: ImportedNode[] = [];
  const raster = await rasterMask(layer, state);
  if (raster) masks.push(raster);
  const isShape = !!layer.vectorFill;
  if (!isShape && layer.vectorMask && !layer.vectorMask.disable && layer.vectorMask.paths.length > 0) {
    const made = vectorNode(psdPathToSubpaths(layer.vectorMask.paths), layer.vectorMask.paths[0]?.fillRule);
    if (made) {
      if (layer.vectorMask.invert) warnOnce(state.warnings, 'Inverted vector masks were brought in as inverted Evora masks.');
      masks.push({ type: 'VECTOR', props: { ...made.props, name: `${name} vector mask`, fills: [solid({ r: 0, g: 0, b: 0 })], isMask: true, maskType: 'VECTOR', maskInverted: !!layer.vectorMask.invert }, children: [] });
    }
  }
  if (masks.length === 0) return node;
  if (masks.length > 1) warnOnce(state.warnings, 'A layer with both a layer mask and a vector mask keeps only its layer mask.');
  return { type: 'GROUP', props: { name, visible: !layer.hidden }, children: [masks[0] as ImportedNode, node] };
}

/** A copy of a layer tree made into a mask (the layer it clips to), by its alpha. */
function asMask(node: ImportedNode): ImportedNode {
  return { ...node, key: undefined, props: { ...node.props, name: `${node.props.name ?? 'Layer'} (clipping)`, isMask: true, maskType: 'ALPHA', effects: [], visible: true, opacity: 1 } };
}

/** Layers bottom to top as Evora reads them (first is bottom), with clipping masks made into groups. */
async function readLayers(layers: readonly PsdLayer[], state: ReadState): Promise<ImportedNode[]> {
  const out: ImportedNode[] = [];
  let base: { node: ImportedNode; index: number } | null = null;
  for (const layer of layers) {
    const node = await readLayer(layer, state);
    if (!node) continue;
    if (layer.clipping && base) {
      // Clipped to the layer below: [mask copy of the base, base, clipped...] in a group.
      const current: ImportedNode = out[base.index] as ImportedNode;
      if (current.props.name !== '__clip') {
        out[base.index] = { type: 'GROUP', props: { name: '__clip' }, children: [asMask(base.node), base.node] };
      }
      (out[base.index] as ImportedNode).children.push(node);
      continue;
    }
    if (layer.clipping) warnOnce(state.warnings, 'A clipping mask with nothing to clip to was brought in as an ordinary layer.');
    out.push(node);
    base = { node, index: out.length - 1 };
  }
  for (const node of out) if (node.props.name === '__clip') node.props.name = `${(node.children[1] as ImportedNode).props.name ?? 'Layer'} (clipped)`;
  return out;
}

/** Moves layer trees by an offset (for artboards, whose layers are in document space). */
function shift(nodes: ImportedNode[], dx: number, dy: number): void {
  for (const node of nodes) {
    if (node.type === 'GROUP') shift(node.children, dx, dy);
    else {
      node.props.x = (node.props.x ?? 0) + dx;
      node.props.y = (node.props.y ?? 0) + dy;
    }
  }
}

/** Reads a Photoshop document's layers into a design. */
export async function readPsdDesign(psd: PsdDocument, env: PsdReadEnvironment, name = 'Photoshop'): Promise<ImportedDesign> {
  if (!(psd.width > 0 && psd.height > 0)) throw new FormatImportError('This Photoshop file has no canvas size.');
  const state: ReadState = { env, bin: new ImageBin(env.hash), warnings: [], count: 0, docWidth: psd.width, docHeight: psd.height };
  if ((psd.bitsPerChannel ?? 8) > 8) warnOnce(state.warnings, `The file has ${psd.bitsPerChannel} bits per channel; its pixels were brought in with 8.`);
  const top = psd.children ?? [];
  const boards: ImportedBoard[] = [];
  const artboards = top.filter((layer) => layer.artboard && layer.children);
  if (artboards.length > 0) {
    // Each artboard a frame where it is; layers outside artboards on a frame of the canvas.
    const loose = top.filter((layer) => !(layer.artboard && layer.children));
    for (const artboard of artboards) {
      const rect = artboard.artboard?.rect as { top: number; left: number; bottom: number; right: number };
      const layers = await readLayers(artboard.children as PsdLayer[], state);
      shift(layers, -rect.left, -rect.top);
      const background = artboard.artboard?.backgroundType === 3 && artboard.artboard.color ? [solid(psdColor(artboard.artboard.color))] : artboard.artboard?.backgroundType === 2 ? [solid({ r: 0, g: 0, b: 0 })] : artboard.artboard?.backgroundType === 4 ? [] : [solid({ r: 1, g: 1, b: 1 })];
      boards.push({ name: artboard.name ?? 'Artboard', width: rect.right - rect.left, height: rect.bottom - rect.top, x: rect.left, y: rect.top, fills: background, clipsContent: true, layers });
    }
    if (loose.length > 0) {
      const layers = await readLayers(loose, state);
      if (layers.length > 0) {
        warnOnce(state.warnings, 'Layers outside every artboard were put on a frame of their own.');
        boards.push({ name: `${name} (outside artboards)`, width: psd.width, height: psd.height, x: 0, y: -psd.height - 200, fills: [], clipsContent: false, layers });
      }
    }
  } else {
    boards.push({ name, width: psd.width, height: psd.height, fills: [], clipsContent: true, layers: await readLayers(top, state) });
  }
  return { format: 'Photoshop', pages: [{ name, boards }], images: state.bin.images, warnings: state.warnings };
}
