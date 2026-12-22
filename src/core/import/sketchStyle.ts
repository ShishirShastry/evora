import type { BlendMode, Constraints, ConstraintType, Effect, LayoutGrid, Paint, RGB, StrokeAlign, StrokeCap, StrokeJoin, TextAlign, TextCase, TextDecoration, TextRangeStyle, TextStyleValues, VerticalAlign } from '../document/schema';
import { fontFromPdfName } from './pdf';

/**
 * The parts of a Sketch file that describe how a layer looks: colours,
 * fills, borders, shadows, blurs, type and constraints, as Sketch's open file
 * format (github.com/sketch-hq/sketch-file-format, version 6) writes them,
 * turned into Evora's. The layer tree itself is read in `sketch.ts`.
 */

/** A JSON object of the file, read loosely: anything may be missing or of another type. */
export type SketchObject = Record<string, unknown>;

export const obj = (value: unknown): SketchObject => (value && typeof value === 'object' && !Array.isArray(value) ? (value as SketchObject) : {});
export const list = (value: unknown): SketchObject[] => (Array.isArray(value) ? value.map(obj) : []);
export const num = (value: unknown, fallback = 0): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);
export const str = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);

/** Something read that Evora cannot show as it was, by what it is: counted once per kind. */
export type Miss = (what: string) => void;

/** Sketch's points are written "{0.5, 1}". */
export function point(value: unknown, fallback = { x: 0, y: 0 }): { x: number; y: number } {
  const match = /\{\s*([-+0-9.eE]+)\s*,\s*([-+0-9.eE]+)\s*\}/.exec(str(value));
  if (!match) return fallback;
  const x = Number(match[1]);
  const y = Number(match[2]);
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : fallback;
}

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** A Sketch colour: its RGB and its alpha. */
export function colour(value: unknown): { color: RGB; alpha: number; swatchID: string | null } {
  const c = obj(value);
  return {
    color: { r: clamp01(num(c.red)), g: clamp01(num(c.green)), b: clamp01(num(c.blue)) },
    alpha: clamp01(num(c.alpha, 1)),
    swatchID: typeof c.swatchID === 'string' ? c.swatchID : null,
  };
}

const BLENDS: BlendMode[] = ['NORMAL', 'DARKEN', 'MULTIPLY', 'COLOR_BURN', 'LIGHTEN', 'SCREEN', 'COLOR_DODGE', 'OVERLAY', 'SOFT_LIGHT', 'HARD_LIGHT', 'DIFFERENCE', 'EXCLUSION', 'HUE', 'SATURATION', 'COLOR', 'LUMINOSITY'];

/** Sketch's blend modes 0..15 are Evora's; 16 and 17 (plus darker and lighter) have no match. */
export function blendOf(value: unknown, miss: Miss): BlendMode {
  const index = num(value, 0);
  const mode = BLENDS[index];
  if (mode) return mode;
  miss('“Plus darker” and “Plus lighter” blend modes (shown as Normal)');
  return 'NORMAL';
}

/** How a fill or border finds its picture: by the file's images, read beforehand. */
export type ImageLookup = (ref: unknown) => string | null;

/** A swatch a colour is bound to, as the variable made for it. */
export type SwatchLookup = (swatchID: string | null) => string | null;

/**
 * The fills (or borders) of a style as paints. A colour bound to a swatch is
 * bound to the swatch's variable, as `<key>.<index>` in `bound`.
 */
export function paintsOf(items: unknown, kind: 'fill' | 'border', images: ImageLookup, swatches: SwatchLookup, miss: Miss, bind?: { key: string; out: Record<string, string> }): Paint[] {
  const out: Paint[] = [];
  for (const item of list(items)) {
    const visible = item.isEnabled !== false;
    const context = obj(item.contextSettings);
    const opacity = clamp01(num(context.opacity, 1));
    if (num(context.blendMode, 0) !== 0) miss(kind === 'fill' ? 'Blend modes on single fills (the fill is drawn normally)' : 'Blend modes on single borders (the border is drawn normally)');
    const type = num(item.fillType, 0);
    if (type === 0) {
      const c = colour(item.color);
      const variable = swatches(c.swatchID);
      if (bind && variable) bind.out[`${bind.key}.${out.length}`] = variable;
      out.push({ type: 'SOLID', color: c.color, opacity: opacity * c.alpha, visible });
    } else if (type === 1) {
      const paint = gradientOf(item.gradient, opacity, visible, miss);
      if (paint) out.push(paint);
    } else if (type === 4 && kind === 'fill') {
      const hash = images(item.image);
      if (!hash) continue;
      const mode = num(item.patternFillType, 1);
      out.push({
        type: 'IMAGE',
        imageHash: hash,
        // Tile, fill, stretch (the whole picture squeezed into the box) and fit.
        scaleMode: mode === 0 ? 'TILE' : mode === 2 ? 'CROP' : mode === 3 ? 'FIT' : 'FILL',
        crop: { x: 0, y: 0, width: 1, height: 1 },
        tileScale: Math.max(0.01, num(item.patternTileScale, 1)),
        exposure: 0,
        contrast: 0,
        saturation: 0,
        flipX: false,
        flipY: false,
        opacity,
        visible,
      });
    } else if (type === 5) {
      miss('Noise fills');
    } else {
      miss(kind === 'border' ? 'Picture borders' : `Fills of the kind ${type}`);
    }
  }
  return out;
}

/** A Sketch gradient. Its ends are points of the layer's box, as Evora's handles are; an angular one turns about the middle. */
export function gradientOf(value: unknown, opacity: number, visible: boolean, miss: Miss): Paint | null {
  const g = obj(value);
  const stops = list(g.stops)
    .map((stop) => {
      const c = colour(stop.color);
      return { position: clamp01(num(stop.position)), color: c.color, opacity: c.alpha };
    })
    .sort((a, b) => a.position - b.position);
  if (stops.length === 0) return null;
  if (stops.length === 1) stops.push({ ...(stops[0] as (typeof stops)[number]), position: 1 });
  const kind = num(g.gradientType, 0);
  const from = point(g.from, { x: 0.5, y: 0 });
  const to = point(g.to, { x: 0.5, y: 1 });
  if (kind === 1) {
    if (Math.abs(num(g.elipseLength, 1) - 1) > 0.01) miss('Oval radial gradients (shown round)');
    return { type: 'GRADIENT_RADIAL', stops, from, to, opacity, visible };
  }
  if (kind === 2) return { type: 'GRADIENT_ANGULAR', stops, from: { x: 0.5, y: 0.5 }, to: { x: 1, y: 0.5 }, opacity, visible };
  return { type: 'GRADIENT_LINEAR', stops, from, to, opacity, visible };
}

/** The stroke settings of a style: the first enabled border's position and thickness, and the border options. */
export function strokeSettingsOf(style: SketchObject, miss: Miss): { strokeWeight: number; strokeAlign: StrokeAlign; strokeCap: StrokeCap; strokeJoin: StrokeJoin; dashPattern: number[] } {
  const borders = list(style.borders);
  const first = borders.find((border) => border.isEnabled !== false) ?? borders[0];
  const used = borders.filter((border) => border.isEnabled !== false);
  if (used.some((border) => num(border.thickness, 1) !== num(first?.thickness, 1) || num(border.position, 0) !== num(first?.position, 0))) {
    miss('Several borders of different thicknesses or positions (all drawn as the first)');
  }
  const position = num(first?.position, 0);
  const options = obj(style.borderOptions);
  const cap = num(options.lineCapStyle, 0);
  const join = num(options.lineJoinStyle, 0);
  return {
    strokeWeight: Math.max(0, num(first?.thickness, 1)),
    strokeAlign: position === 1 ? 'INSIDE' : position === 2 ? 'OUTSIDE' : 'CENTER',
    strokeCap: cap === 1 ? 'ROUND' : cap === 2 ? 'SQUARE' : 'NONE',
    strokeJoin: join === 1 ? 'ROUND' : join === 2 ? 'BEVEL' : 'MITER',
    dashPattern: Array.isArray(options.dashPattern) ? options.dashPattern.filter((value): value is number => typeof value === 'number' && value >= 0) : [],
  };
}

/** Shadows, inner shadows and the blur of a style, in that order. */
export function effectsOf(style: SketchObject, miss: Miss): Effect[] {
  const out: Effect[] = [];
  const shadow = (item: SketchObject, type: 'DROP_SHADOW' | 'INNER_SHADOW'): void => {
    const c = colour(item.color);
    out.push({
      type,
      color: c.color,
      opacity: c.alpha * clamp01(num(obj(item.contextSettings).opacity, 1)),
      offsetX: num(item.offsetX),
      offsetY: num(item.offsetY),
      blur: Math.max(0, num(item.blurRadius)),
      spread: num(item.spread),
      visible: item.isEnabled !== false,
    });
  };
  for (const item of list(style.shadows)) shadow(item, 'DROP_SHADOW');
  for (const item of list(style.innerShadows)) shadow(item, 'INNER_SHADOW');
  const blur = obj(style.blur);
  if (style.blur && blur.isEnabled === true) {
    const type = num(blur.type, 0);
    if (type === 1 || type === 2) miss('Motion and zoom blurs (shown as a layer blur)');
    out.push({ type: type === 3 ? 'BACKGROUND_BLUR' : 'LAYER_BLUR', radius: Math.max(0, num(blur.radius, 10)), blurType: 'NORMAL', startRadius: 0, startOffset: { x: 0.5, y: 0 }, endOffset: { x: 0.5, y: 1 }, visible: true });
  }
  return out;
}

/**
 * Sketch's resizing constraint: six bits, each clear when that edge or size
 * is pinned (right 1, width 2, left 4, bottom 8, height 16, top 32).
 */
export function constraintsOf(value: unknown): Constraints {
  const bits = num(value, 63);
  const axis = (near: number, size: number, far: number): ConstraintType => {
    const pinNear = (bits & near) === 0;
    const pinFar = (bits & far) === 0;
    const fixed = (bits & size) === 0;
    if (pinNear && pinFar) return 'STRETCH';
    if (pinNear) return 'MIN';
    if (pinFar) return 'MAX';
    return fixed ? 'CENTER' : 'SCALE';
  };
  return { horizontal: axis(4, 2, 1), vertical: axis(32, 16, 8) };
}

/** A font as Sketch names it (its PostScript name, "Inter-SemiBold") as a family, weight and slant. */
export function fontOf(name: string): { fontFamily: string; fontWeight: number; italic: boolean } {
  const font = fontFromPdfName(name.replace(/^\./, ''));
  return { fontFamily: font.family, fontWeight: font.weight, italic: font.italic };
}

/** Everything a run of an attributed string (or a text style's encoded attributes) says. */
export interface RunStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  letterSpacing: number;
  lineHeight: number | null;
  textDecoration: TextDecoration;
  textCase: TextCase;
  textAlign: TextAlign;
  paragraphSpacing: number;
  color: RGB | null;
  alpha: number;
}

export function runStyleOf(attributes: unknown): RunStyle {
  const a = obj(attributes);
  const font = obj(obj(a.MSAttributedStringFontAttribute).attributes);
  const paragraph = obj(a.paragraphStyle);
  const named = fontOf(str(font.name, 'Inter-Regular'));
  const transform = num(a.MSAttributedStringTextTransformAttribute, 0);
  const alignment = num(paragraph.alignment, 0);
  const lineHeight = num(paragraph.maximumLineHeight, 0) || num(paragraph.minimumLineHeight, 0);
  const c = a.MSAttributedStringColorAttribute ? colour(a.MSAttributedStringColorAttribute) : null;
  return {
    ...named,
    fontSize: Math.max(1, num(font.size, 12)),
    letterSpacing: num(a.kerning, 0),
    lineHeight: lineHeight > 0 ? lineHeight : null,
    textDecoration: num(a.underlineStyle, 0) !== 0 ? 'UNDERLINE' : num(a.strikethroughStyle, 0) !== 0 ? 'STRIKETHROUGH' : 'NONE',
    textCase: transform === 1 ? 'UPPER' : transform === 2 ? 'LOWER' : 'ORIGINAL',
    // 0 left, 1 right, 2 centred, 3 justified, 4 natural (left here).
    textAlign: alignment === 1 ? 'RIGHT' : alignment === 2 ? 'CENTER' : alignment === 3 ? 'JUSTIFIED' : 'LEFT',
    paragraphSpacing: Math.max(0, num(paragraph.paragraphSpacing, 0)),
    color: c ? c.color : null,
    alpha: c ? c.alpha : 1,
  };
}

/** A run's style as a text style's values. */
export function textStyleValues(run: RunStyle): TextStyleValues {
  return { fontFamily: run.fontFamily, fontSize: run.fontSize, fontWeight: run.fontWeight, italic: run.italic, lineHeight: run.lineHeight, letterSpacing: run.letterSpacing, textDecoration: run.textDecoration, textCase: run.textCase, paragraphSpacing: run.paragraphSpacing };
}

const sameColour = (a: RGB | null, b: RGB | null): boolean => (a === null || b === null ? a === b : Math.abs(a.r - b.r) < 1e-4 && Math.abs(a.g - b.g) < 1e-4 && Math.abs(a.b - b.b) < 1e-4);

/** What a run has that differs from the layer's own style, as a range style. */
export function rangeDiff(base: RunStyle, run: RunStyle, withColour: boolean): TextRangeStyle {
  const out: TextRangeStyle = {};
  if (run.fontFamily !== base.fontFamily) out.fontFamily = run.fontFamily;
  if (run.fontSize !== base.fontSize) out.fontSize = run.fontSize;
  if (run.fontWeight !== base.fontWeight) out.fontWeight = run.fontWeight;
  if (run.italic !== base.italic) out.italic = run.italic;
  if (run.letterSpacing !== base.letterSpacing) out.letterSpacing = run.letterSpacing;
  if (run.textDecoration !== base.textDecoration) out.textDecoration = run.textDecoration;
  if (run.lineHeight !== base.lineHeight && run.lineHeight !== null) out.lineHeight = run.lineHeight;
  if (withColour && run.color && !sameColour(run.color, base.color)) out.color = run.color;
  return out;
}

/** Sketch's text vertical alignment: 0 top, 1 middle, 2 bottom. */
export function verticalAlignOf(value: unknown): VerticalAlign {
  const v = num(value, 0);
  return v === 1 ? 'MIDDLE' : v === 2 ? 'BOTTOM' : 'TOP';
}

/** An artboard's layout (columns and rows) and grid as Evora's layout grids. */
export function gridsOf(layer: SketchObject): LayoutGrid[] {
  const out: LayoutGrid[] = [];
  const red: RGB = { r: 1, g: 0, b: 0 };
  const grid = obj(layer.grid);
  if (grid.isEnabled === true && num(grid.gridSize, 0) > 0) out.push({ pattern: 'GRID', size: num(grid.gridSize, 8), count: 1, gutter: 0, offset: 0, alignment: 'STRETCH', sectionSize: num(grid.gridSize, 8), color: red, opacity: 0.1, visible: true });
  const layout = obj(layer.layout);
  if (layout.isEnabled === true) {
    if (layout.drawVertical !== false && num(layout.numberOfColumns, 0) > 0) {
      out.push({ pattern: 'COLUMNS', size: 8, count: num(layout.numberOfColumns, 1), gutter: num(layout.gutterWidth, 0), offset: num(layout.horizontalOffset, 0), alignment: 'MIN', sectionSize: num(layout.columnWidth, 1), color: red, opacity: 0.1, visible: true });
    }
    if (layout.drawHorizontal === true && num(layout.gutterHeight, 0) > 0) {
      const row = num(layout.gutterHeight, 8) * Math.max(1, num(layout.rowHeightMultiplication, 1));
      const height = num(obj(layer.frame).height, 0);
      out.push({ pattern: 'ROWS', size: 8, count: Math.max(1, Math.floor(height / (row + num(layout.gutterHeight, 0)))), gutter: num(layout.gutterHeight, 0), offset: 0, alignment: 'MIN', sectionSize: row, color: { r: 0, g: 0.4, b: 1 }, opacity: 0.1, visible: true });
    }
  }
  return out;
}
