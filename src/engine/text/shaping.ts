import type { Font } from 'fontkit';
import { needsShaping, type FontFeatures, type FontVariations } from '../../core/text/opentype';
import { mirrored, type Direction } from '../../core/text/bidi';
import { openTypeLanguage } from '../../core/text/language';
import type { Document } from '../../core/document/schema';
import { fontFor, prepareFontData, requestFontData } from './fontData';
import type { OutlineCommand } from '../../core/text/sfnt';

/**
 * Shaping text with fontkit: which glyphs a run is drawn with, where each
 * goes, and their outlines. Used where the canvas cannot do the work itself
 * (OpenType features, variable axes), for fonts embedded in exports, and for
 * turning text into outlines.
 */

export interface ShapeStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  letterSpacing: number;
  fontFeatures?: FontFeatures | null;
  fontVariations?: FontVariations | null;
  /** A BCP 47 tag; fonts can have other forms for some languages. */
  language?: string;
}

export interface ShapedGlyph {
  /** Glyph index in `font`. */
  id: number;
  /** Where the glyph's origin goes, from the run's start, in px (y down). */
  x: number;
  y: number;
  advance: number;
  /** The characters the glyph stands for (several for a ligature, none for some marks). */
  text: string;
}

export interface ShapedRun {
  /** The font (or variable instance) the glyphs are from. */
  font: Font;
  /** px per font unit. */
  scale: number;
  glyphs: ShapedGlyph[];
  width: number;
}

const instances = new WeakMap<Font, Map<string, Font>>();

/** The variable instance of a font for a style: its axes clamped to the font's ranges, the weight from the style when the font has that axis and the style does not set it. */
export function instanceFor(font: Font, style: Pick<ShapeStyle, 'fontWeight' | 'fontVariations'>): Font {
  const axes = font.variationAxes;
  const tags = Object.keys(axes);
  if (tags.length === 0) return font;
  const settings: Record<string, number> = {};
  for (const tag of tags) {
    const axis = axes[tag];
    if (!axis) continue;
    const wanted = style.fontVariations?.[tag] ?? (tag === 'wght' ? style.fontWeight : undefined);
    if (wanted !== undefined) settings[tag] = Math.min(axis.max, Math.max(axis.min, wanted));
  }
  const name = JSON.stringify(settings);
  if (name === '{}') return font;
  let cache = instances.get(font);
  if (!cache) {
    cache = new Map();
    instances.set(font, cache);
  }
  let instance = cache.get(name);
  if (!instance) {
    try {
      instance = font.getVariation(settings);
    } catch {
      instance = font;
    }
    cache.set(name, instance);
  }
  return instance;
}

/** fontkit's features argument: every tag of the map, on or off; fontkit adds the defaults itself. */
function featureArgument(features: FontFeatures | null | undefined): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  if (features) for (const [tag, value] of Object.entries(features)) out[tag.trim()] = value > 0;
  return out;
}

const runCache = new Map<string, ShapedRun>();
const fontIds = new WeakMap<Font, number>();
let nextFontId = 1;
const fontId = (font: Font): number => {
  let id = fontIds.get(font);
  if (id === undefined) {
    id = nextFontId++;
    fontIds.set(font, id);
  }
  return id;
};

/**
 * Shapes a run of text in a font. The glyphs come in the order they are seen,
 * left to right; without a direction, the text's script decides it.
 */
export function shapeWith(font: Font, text: string, style: ShapeStyle, direction?: Direction): ShapedRun {
  const instance = instanceFor(font, style);
  const cacheKey = `${fontId(instance)}|${style.fontSize}|${style.letterSpacing}|${JSON.stringify(style.fontFeatures ?? {})}|${style.language ?? ''}|${direction ?? ''}|${text}`;
  const cached = runCache.get(cacheKey);
  if (cached) return cached;
  const scale = style.fontSize / instance.unitsPerEm;
  const layout = instance.layout(direction === 'rtl' ? Array.from(text, mirrored).join('') : text, featureArgument(style.fontFeatures), undefined, openTypeLanguage(style.language), direction);
  const glyphs: ShapedGlyph[] = [];
  let x = 0;
  layout.glyphs.forEach((glyph, i) => {
    const position = layout.positions[i];
    const advance = (position?.xAdvance ?? glyph.advanceWidth) * scale;
    glyphs.push({ id: glyph.id, x: x + (position?.xOffset ?? 0) * scale, y: -(position?.yOffset ?? 0) * scale, advance, text: String.fromCodePoint(...glyph.codePoints) });
    x += advance + (advance > 0 || glyph.codePoints.length > 0 ? style.letterSpacing : 0);
  });
  const run: ShapedRun = { font: instance, scale, glyphs, width: x };
  if (runCache.size > 5000) runCache.clear();
  runCache.set(cacheKey, run);
  return run;
}

/**
 * Shapes a run in the face its style names, when that face's bytes are here.
 * Null otherwise, and the face is asked for, so a later call can shape.
 */
export function shapeRun(text: string, style: ShapeStyle, direction?: Direction): ShapedRun | null {
  const font = fontFor(style.fontFamily, style.fontWeight, style.italic, text);
  if (!font) {
    void requestFontData(style.fontFamily, style.fontWeight, style.italic);
    return null;
  }
  return shapeWith(font, text, style, direction);
}

/** Whether a style is drawn shaped by Evora rather than by the canvas. */
export function styleNeedsShaping(style: Pick<ShapeStyle, 'fontFeatures' | 'fontVariations'>): boolean {
  return needsShaping(style.fontFeatures, style.fontVariations);
}

/** Loads the font files for every text of a document that Evora shapes itself, so that it measures right the first time. */
export async function prepareShaping(doc: Pick<Document, 'nodes'>): Promise<void> {
  const styles: { fontFamily: string; fontWeight: number; italic: boolean }[] = [];
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (node?.type !== 'TEXT') continue;
    if (styleNeedsShaping(node as Partial<ShapeStyle>)) styles.push(node);
    for (const range of node.styleRanges) {
      const style = { ...node, ...range } as typeof node;
      if (styleNeedsShaping(style as Partial<ShapeStyle>)) styles.push(style);
    }
  }
  await prepareFontData(styles);
}

/** The outline of a glyph in font units (y up). */
export function glyphCommands(font: Font, id: number): OutlineCommand[] {
  try {
    return font.getGlyph(id).path.commands as OutlineCommand[];
  } catch {
    return [];
  }
}

/** The outlines of a shaped run placed at (x, baseline), in px with y down. */
export function runOutline(run: ShapedRun, x: number, baseline: number): OutlineCommand[] {
  const out: OutlineCommand[] = [];
  const s = run.scale;
  for (const glyph of run.glyphs) {
    const ox = x + glyph.x;
    const oy = baseline + glyph.y;
    for (const { command, args } of glyphCommands(run.font, glyph.id)) {
      const mapped: number[] = [];
      for (let i = 0; i + 1 < args.length; i += 2) mapped.push(ox + (args[i] as number) * s, oy - (args[i + 1] as number) * s);
      out.push({ command, args: mapped });
    }
  }
  return out;
}

const n = (v: number): string => String(Math.round(v * 100) / 100);

/** SVG path data for commands already in px. */
export function outlineToSvgPath(commands: readonly OutlineCommand[]): string {
  let d = '';
  for (const { command, args } of commands) {
    const a = args.map(n).join(' ');
    d += command === 'moveTo' ? `M${a}` : command === 'lineTo' ? `L${a}` : command === 'quadraticCurveTo' ? `Q${a}` : command === 'bezierCurveTo' ? `C${a}` : 'Z';
  }
  return d;
}

/** Traces commands in px on a canvas path (or a Path2D). */
export function traceOutline(target: { moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; quadraticCurveTo(a: number, b: number, c: number, d: number): void; bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number): void; closePath(): void }, commands: readonly OutlineCommand[]): void {
  for (const { command, args } of commands) {
    const a = args as [number, number, number, number, number, number];
    if (command === 'moveTo') target.moveTo(a[0], a[1]);
    else if (command === 'lineTo') target.lineTo(a[0], a[1]);
    else if (command === 'quadraticCurveTo') target.quadraticCurveTo(a[0], a[1], a[2], a[3]);
    else if (command === 'bezierCurveTo') target.bezierCurveTo(a[0], a[1], a[2], a[3], a[4], a[5]);
    else target.closePath();
  }
}

/** The OpenType features a font has (for the panel), or null when its bytes are not here. */
export function featuresOfFont(family: string, weight: number, italic: boolean): string[] | null {
  const font = fontFor(family, weight, italic, '');
  if (!font) {
    void requestFontData(family, weight, italic);
    return null;
  }
  try {
    return [...new Set(font.availableFeatures)].sort();
  } catch {
    return [];
  }
}

/** The variable axes of a font (for the panel); empty for a static font, null when its bytes are not here. */
export function axesOfFont(family: string, weight: number, italic: boolean): { tag: string; name: string; min: number; max: number; default: number }[] | null {
  const font = fontFor(family, weight, italic, '');
  if (!font) {
    void requestFontData(family, weight, italic);
    return null;
  }
  return Object.entries(font.variationAxes)
    .filter((entry): entry is [string, { name: string; min: number; default: number; max: number }] => entry[1] !== undefined)
    .map(([tag, axis]) => ({ tag, name: axis.name, min: axis.min, max: axis.max, default: axis.default }));
}
