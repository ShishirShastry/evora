import type { Font } from 'fontkit';
import { layoutText, type Document, type NodeId, type TextMeasurer, type TextNode } from '../../core';
import type { Direction } from '../../core/text/bidi';
import { rangeCharacterStyle } from '../../core/text/ranges';
import { needsShaping } from '../../core/text/opentype';
import { fontFor, prepareFontData } from '../text/fontData';
import { buildTrueType, type SubsetGlyph } from '../../core/text/sfnt';
import { glyphCommands, instanceFor, shapeWith, type ShapeStyle, type ShapedRun } from '../text/shaping';

/**
 * Real fonts in SVG and PDF: shaping runs with the fonts' own bytes, subset
 * TrueType files for embedding, and loading the faces a document needs
 * before it is exported.
 */

/** Shapes a run for export with a face that is already here; null when it is not (the caller falls back). Never fetches. */
export function exportShaper(text: string, style: ShapeStyle, direction?: Direction): ShapedRun | null {
  const font = fontFor(style.fontFamily, style.fontWeight, style.italic, text);
  if (!font) return null;
  // A face that lacks some of the characters would draw them as .notdef boxes: leave those to the fallback.
  for (const char of text) {
    const code = char.codePointAt(0) as number;
    if (code > 32 && code !== 0xa0 && !font.hasGlyphForCodePoint(code)) return null;
  }
  return shapeWith(font, text, style, direction);
}

/** The styles text layers among `ids` are set in (the layer's and each range's). */
export function textStylesOf(doc: Document, ids: Iterable<NodeId>): ShapeStyle[] {
  const out: ShapeStyle[] = [];
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!node || node.type !== 'TEXT') continue;
    out.push(rangeCharacterStyle(node, {}));
    for (const range of node.styleRanges) out.push(rangeCharacterStyle(node, range));
  }
  return out;
}

/** Loads the faces the text layers among `ids` need. Resolves within `timeoutMs` whatever happens. */
export async function prepareExportFonts(doc: Document, ids: Iterable<NodeId>, timeoutMs = 4000): Promise<void> {
  const styles = textStylesOf(doc, ids);
  if (styles.length === 0) return;
  await Promise.race([prepareFontData(styles), new Promise((resolve) => setTimeout(resolve, timeoutMs))]);
}

/** Whether every part of a text layer can be written in an embedded font. */
export function textEmbeddable(node: TextNode): boolean {
  return textParts(node).every(([style, text]) => exportShaper(text, style) !== null || text.trim() === '');
}

const textParts = (node: TextNode): [ShapeStyle, string][] =>
  [[rangeCharacterStyle(node, {}), node.characters] as [ShapeStyle, string], ...node.styleRanges.map((range): [ShapeStyle, string] => [rangeCharacterStyle(node, range), node.characters.slice(range.start, range.end)])].map(([style, text]) => [style, text.replace(/\n/g, '')]);

/**
 * Whether a text layer can be written to a PDF as text: every run of it as it
 * is laid out, with its bullets, numbers and ellipsis, either in its own font
 * or (`writable`) in the fonts every reader has. A run that is neither would
 * lose characters.
 */
export function writtenAsText(node: TextNode, measurer: TextMeasurer, writable: (text: string) => boolean): boolean {
  return layoutText(node, measurer).lines.every((line) => (line.marker ? [line.marker, ...line.runs] : line.runs).every((run) => run.text.trim() === '' || exportShaper(run.text, run.style, run.direction) !== null || writable(run.text)));
}

/** Whether a style is shaped by Evora (and so outlined or written glyph by glyph). */
export const shapedStyle = (style: ShapeStyle): boolean => needsShaping(style.fontFeatures, style.fontVariations);

/** A subset of a font: the glyphs used, renumbered from 1 (0 is .notdef), as a TrueType file. */
export interface FontSubset {
  bytes: Uint8Array;
  /** Old glyph id → new glyph id. */
  ids: Map<number, number>;
  /** Advance widths of the new glyphs, in font units. */
  advances: number[];
  unitsPerEm: number;
  ascent: number;
  descent: number;
  capHeight: number;
  bbox: [number, number, number, number];
}

/** Writes a subset of a font with the given glyphs; `cmap` maps characters to old glyph ids for the font's own character table. */
export function subsetFont(font: Font, glyphIds: Iterable<number>, familyName: string, cmap: ReadonlyMap<number, number> = new Map(), weight = 400, italic = false): FontSubset {
  const ids = new Map<number, number>();
  const glyphs: SubsetGlyph[] = [{ commands: [], advanceWidth: Math.round(font.unitsPerEm / 2) }];
  const advances = [glyphs[0]?.advanceWidth ?? 0];
  for (const id of glyphIds) {
    if (ids.has(id) || id === 0) continue;
    ids.set(id, glyphs.length);
    let advance = 0;
    try {
      advance = font.getGlyph(id).advanceWidth;
    } catch {
      advance = 0;
    }
    glyphs.push({ commands: glyphCommands(font, id), advanceWidth: advance });
    advances.push(Math.round(advance));
  }
  const newCmap = new Map<number, number>();
  for (const [code, old] of cmap) {
    const now = ids.get(old);
    if (now !== undefined) newCmap.set(code, now);
  }
  const bytes = buildTrueType({ familyName, unitsPerEm: font.unitsPerEm, ascent: font.ascent, descent: font.descent, weight, italic, glyphs, cmap: newCmap });
  const box = font.bbox;
  return {
    bytes,
    ids,
    advances,
    unitsPerEm: font.unitsPerEm,
    ascent: font.ascent,
    descent: font.descent,
    capHeight: font.capHeight || font.ascent * 0.7,
    bbox: [box.minX, box.minY, box.maxX, box.maxY],
  };
}

/** Base64 of bytes, in browsers and Node alike. */
export function base64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** Text set in a face, for SVG @font-face rules. */
export interface FaceUse {
  family: string;
  weight: number;
  italic: boolean;
  text: Set<string>;
}

/** @font-face rules with subsets of the faces used (the characters' default glyphs), base64-encoded. */
export function svgFontFaces(uses: Iterable<FaceUse>): string {
  let css = '';
  for (const use of uses) {
    const text = [...use.text].join('');
    const found = fontFor(use.family, use.weight, use.italic, text);
    if (!found) continue;
    const font = instanceFor(found, { fontWeight: use.weight, fontVariations: null });
    const cmap = new Map<number, number>();
    for (const char of use.text) {
      const code = char.codePointAt(0) as number;
      if (font.hasGlyphForCodePoint(code)) cmap.set(code, font.glyphForCodePoint(code).id);
    }
    // Nothing of it is in this font but its spaces.
    if ([...cmap.keys()].every((code) => code <= 32 || code === 0xa0)) continue;
    const subset = subsetFont(font, cmap.values(), use.family, cmap, use.weight, use.italic);
    const family = use.family.replace(/["\\<>&]/g, '');
    css += `@font-face{font-family:"${family}";font-weight:${use.weight};font-style:${use.italic ? 'italic' : 'normal'};src:url(data:font/ttf;base64,${base64(subset.bytes)}) format("truetype")}`;
  }
  return css;
}
