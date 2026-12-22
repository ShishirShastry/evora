import { changedIds } from '../document/changes';
import { patchNodes } from '../document/mutate';
import type { Document, LayerPatch, NodeId, TextDirection, TextListType, TextNode, TextWrapStyle } from '../document/schema';
import { rotatePoint } from '../math/geometry';
import { clean } from '../ops/transform';
import { detectDirection, embeddingLevels, hasRightToLeft, lineLevels, visualOrder, type Direction } from './bidi';
import { baseCharacterStyle, rangeCharacterStyle, type CharacterStyle } from './ranges';
import { keptLineCount, truncateEnd, truncateMiddle } from './truncate';

/** The font properties that decide how wide a run of text is. */
export interface TextStyle {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  letterSpacing: number;
  /** The language the text is in (a BCP 47 tag), which some fonts draw differently for; absent when it is not said. */
  language?: string;
}

/**
 * Measures text. The core cannot touch a canvas, so whoever lays text out
 * supplies this: the browser uses a 2D canvas context, tests use a fixed
 * formula. The same measurer must be used for sizing and for painting.
 */
export interface TextMeasurer {
  /** Advance width of `text` in pixels, including letter spacing. */
  width(text: string, style: TextStyle): number;
  /** Distance from the baseline to the top and bottom of the font's line box. */
  metrics(style: TextStyle): { ascent: number; descent: number };
  /** Height of capital letters above the baseline, for vertical trim. Optional: 0.7 × the size without it. */
  capHeight?(style: TextStyle): number;
}

/** A stretch of one line that is drawn in one style and runs one way. */
export interface TextRun {
  /** The characters as they are displayed. */
  text: string;
  /** Left edge inside the layer's box. */
  x: number;
  width: number;
  style: CharacterStyle;
  /** Which way its characters run; absent on a line that is all left to right. */
  direction?: Direction;
}

export interface TextLine {
  text: string;
  width: number;
  /** Left edge of the line inside the layer's box. */
  x: number;
  /** Baseline of the line inside the layer's box. */
  baseline: number;
  /** Top of the line's box inside the layer's box, and how tall it is. */
  top: number;
  height: number;
  /** The line's text in the stretches it is drawn in, in the order it is read; each one's `x` says where it is seen. */
  runs: TextRun[];
  /** The bullet or number of a list item, on the item's first line. */
  marker: TextRun | null;
  /** The direction of the line's paragraph; its runs have their own and are already placed. */
  direction: Direction;
}

export interface TextLayout {
  lines: TextLine[];
  /** Width of the widest line, with the space a list's markers take. */
  width: number;
  /** Height of all lines. */
  height: number;
  /** The line height of text in the layer's own style. */
  lineHeight: number;
  /** How far a list's text is set in from the left to make room for its markers; 0 without a list. */
  indent: number;
}

/** Fallbacks appended to every family so text is never invisible when a font is missing. */
export const FONT_FALLBACK = 'Arial, Helvetica, sans-serif';

/** The CSS font shorthand for a style, as canvas and DOM both understand it. */
export function fontString(style: Pick<TextStyle, 'fontFamily' | 'fontSize' | 'fontWeight' | 'italic'>): string {
  const family = /^[a-zA-Z0-9-]+$/.test(style.fontFamily) ? style.fontFamily : `"${style.fontFamily.replace(/"/g, '')}"`;
  return `${style.italic ? 'italic ' : ''}${style.fontWeight} ${style.fontSize}px ${family}, ${FONT_FALLBACK}`;
}

/** The line height of a layer's own text in px: its percentage of the font size, its pixels, or automatic (1.2 × the size). */
export function resolveLineHeight(node: Pick<TextNode, 'lineHeight' | 'fontSize'> & Partial<Pick<TextNode, 'lineHeightPercent'>>): number {
  if (node.lineHeightPercent !== undefined) return Math.round(((node.fontSize * node.lineHeightPercent) / 100) * 100) / 100;
  return node.lineHeight ?? Math.round(node.fontSize * 1.2);
}

/**
 * The characters as they are displayed, after the text-case setting, and for
 * each position in the original where it is in what is displayed (changing
 * case can change how long a string is: "ß" in capitals is "SS").
 */
function displayed(node: Pick<TextNode, 'characters' | 'textCase' | 'language'>): { text: string; starts: number[] | null } {
  const chars = node.characters;
  if (node.textCase === 'ORIGINAL') return { text: chars, starts: null };
  const starts: number[] = new Array<number>(chars.length + 1);
  let text = '';
  // The language decides some capitals: Turkish i becomes İ.
  const language = node.language || undefined;
  // Title case: a letter is capitalised at the start, and after a space or a hyphen.
  let wordStart = true;
  for (let i = 0; i < chars.length; ) {
    const char = String.fromCodePoint(chars.codePointAt(i) as number);
    let shown = char;
    if (node.textCase === 'UPPER') shown = char.toLocaleUpperCase(language);
    else if (node.textCase === 'LOWER') shown = char.toLocaleLowerCase(language);
    else if (wordStart && /\p{L}/u.test(char)) shown = char.toLocaleUpperCase(language);
    for (let k = 0; k < char.length; k++) starts[i + k] = text.length;
    text += shown;
    wordStart = /[\s-]/.test(char);
    i += char.length;
  }
  starts[chars.length] = text.length;
  return { text, starts };
}

/** The characters as they are displayed, after the text-case setting. */
export function displayText(node: Pick<TextNode, 'characters' | 'textCase' | 'language'>): string {
  return displayed(node).text;
}

/** A piece of text in one style. */
interface Part {
  text: string;
  style: CharacterStyle;
}

/** A word, or the spaces between two words. */
interface Token {
  space: boolean;
  /** Where it starts in the displayed text. */
  start: number;
  parts: Part[];
}

/** A piece of a line in one style that runs one way. */
interface Piece extends Part {
  /** Its embedding level: odd runs right to left. Null on a line that is all left to right. */
  level: number | null;
}

/** Cuts pieces of a line where the direction changes; `levels` has one for every character of the line. */
function cutByLevel(parts: readonly Part[], levels: Uint8Array | null): Piece[] {
  if (!levels) return parts.map((part) => ({ ...part, level: null }));
  const out: Piece[] = [];
  let at = 0;
  for (const part of parts) {
    let from = 0;
    for (let i = 1; i <= part.text.length; i++) {
      const level = levels[at + from] as number;
      if (i < part.text.length && levels[at + i] === level) continue;
      out.push({ text: part.text.slice(from, i), style: part.style, level });
      from = i;
    }
    at += part.text.length;
  }
  return out;
}

/** Joins neighbouring pieces that are in the same style, so each stretch is measured and drawn as one string. */
function merged(parts: readonly Part[]): Part[] {
  const out: Part[] = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (last && last.style === part.style) out[out.length - 1] = { text: last.text + part.text, style: part.style };
    else out.push(part);
  }
  return out;
}

function widthOf(parts: readonly Part[], measurer: TextMeasurer): number {
  let width = 0;
  for (const part of merged(parts)) width += measurer.width(part.text, part.style);
  return width;
}

const partsOf = (tokens: readonly Token[]): Part[] => tokens.flatMap((token) => token.parts);

const graphemeSegmenter: { segment(text: string): Iterable<{ segment: string }> } | null =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new (Intl as unknown as { Segmenter: new (locale?: string, options?: object) => { segment(text: string): Iterable<{ segment: string }> } }).Segmenter(undefined, { granularity: 'grapheme' }) : null;

/** The user-perceived characters of a string: an emoji sequence or an Indic conjunct stays one piece. */
export function graphemes(text: string): string[] {
  return graphemeSegmenter ? Array.from(graphemeSegmenter.segment(text), (piece) => piece.segment) : [...text];
}

/** Scripts written without spaces, where a line may break between any two characters. */
const BREAK_ANYWHERE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
/** Characters that may not start a line (kinsoku) and stay with what is before them. */
const NO_LINE_START = /^[、。，．・：；？！ー」』）】〕〉》’”…‥ゝゞヽヾぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ!),.:;?\]}%]/u;
/** Characters that may not end a line and stay with what is after them. */
const NO_LINE_END = /^[「『（【〔〈《‘“([{]/u;

/** Cuts a word into the pieces a line may break between: only in scripts written without spaces. */
function breakPieces(word: string): string[] {
  if (!BREAK_ANYWHERE.test(word)) return [word];
  const pieces: string[] = [];
  let current = '';
  let last = '';
  let holdNext = false;
  for (const g of graphemes(word)) {
    if (current !== '' && !holdNext && !NO_LINE_START.test(g) && (BREAK_ANYWHERE.test(g) || BREAK_ANYWHERE.test(last))) {
      pieces.push(current);
      current = '';
    }
    current += g;
    last = g;
    holdNext = NO_LINE_END.test(g);
  }
  if (current !== '') pieces.push(current);
  return pieces;
}

/** Breaks one paragraph into lines no wider than `maxWidth` (the first no wider than `firstWidth`), at spaces where possible. */
function wrapParagraph(tokens: readonly Token[], maxWidth: number, measurer: TextMeasurer, firstWidth = maxWidth): Token[][] {
  if (tokens.length === 0 || widthOf(partsOf(tokens), measurer) <= firstWidth) return [[...tokens]];
  const lines: Token[][] = [];
  let line: Token[] = [];
  const limit = (): number => (lines.length === 0 ? firstWidth : maxWidth);
  const pushLine = (): void => {
    // Spaces at the end of a line may hang past the edge; they are not part of the line.
    while (line.length > 0 && (line[line.length - 1] as Token).space) line.pop();
    lines.push(line);
    line = [];
  };
  for (const token of tokens) {
    if (widthOf([...partsOf(line), ...token.parts], measurer) <= limit() || (token.space && line.length > 0)) {
      line.push(token);
      continue;
    }
    if (line.length > 0) pushLine();
    if (token.space) continue;
    if (widthOf(token.parts, measurer) <= limit()) {
      line = [token];
      continue;
    }
    // A single word wider than the box is broken between characters, never inside one (an emoji, a conjunct).
    let at = token.start;
    for (const part of token.parts) {
      for (const char of graphemes(part.text)) {
        const piece: Part = { text: char, style: part.style };
        if (line.length > 0 && widthOf([...partsOf(line), piece], measurer) > limit()) pushLine();
        line.push({ space: false, start: at, parts: [piece] });
        at += char.length;
      }
    }
  }
  if (line.length > 0 || lines.length === 0) pushLine();
  return lines;
}

/** Words on a line, not counting spaces. */
const wordsOn = (line: readonly Token[]): number => line.filter((token) => !token.space).length;

/**
 * Wraps a paragraph in a wrap style. BALANCE finds the narrowest width that
 * keeps the same number of lines, so the lines come out about equally long.
 * PRETTY avoids a last line of one word when a slightly narrower measure
 * gives the same number of lines without it.
 */
function wrapStyled(tokens: readonly Token[], maxWidth: number, measurer: TextMeasurer, firstWidth: number, style: TextWrapStyle): Token[][] {
  const lines = wrapParagraph(tokens, maxWidth, measurer, firstWidth);
  if (lines.length < 2 || style === 'AUTO') return lines;
  const at = (scale: number): Token[][] => wrapParagraph(tokens, maxWidth * scale, measurer, firstWidth * scale);
  if (style === 'BALANCE') {
    let lo = 0.3;
    let hi = 1;
    for (let i = 0; i < 14; i++) {
      const mid = (lo + hi) / 2;
      if (at(mid).length <= lines.length) hi = mid;
      else lo = mid;
    }
    return at(hi);
  }
  if (wordsOn(lines[lines.length - 1] as Token[]) > 1) return lines;
  for (let scale = 0.98; scale >= 0.8; scale -= 0.02) {
    const tried = at(scale);
    if (tried.length === lines.length && wordsOn(tried[tried.length - 1] as Token[]) > 1) return tried;
  }
  return lines;
}

/** The direction of a paragraph: as set, or from its first strong letter. */
export function paragraphDirection(text: string, setting: TextDirection = 'AUTO'): Direction {
  if (setting === 'LTR') return 'ltr';
  if (setting === 'RTL') return 'rtl';
  return detectDirection(text);
}

/** The marker of a list item: bullets and counters change with the nesting level, as in Figma and Word. */
export function listMarker(type: TextListType, level: number, counter: number): string {
  if (type === 'BULLETED') return ['•', '◦', '▪'][level % 3] as string;
  const kind = level % 3;
  if (kind === 1) return `${alphabetic(counter)}.`;
  if (kind === 2) return `${roman(counter)}.`;
  return `${counter}.`;
}

function alphabetic(n: number): string {
  let out = '';
  for (let value = n; value > 0; value = Math.floor((value - 1) / 26)) out = String.fromCharCode(97 + ((value - 1) % 26)) + out;
  return out || 'a';
}

function roman(n: number): string {
  const table: [number, string][] = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let out = '';
  let value = Math.max(1, Math.min(3999, n));
  for (const [amount, letters] of table) while (value >= amount) { out += letters; value -= amount; }
  return out;
}

/** Punctuation that hangs into the margin at the start of a line when hanging punctuation is on. */
const HANGING = /^["'“‘«‹„‚(\[•\-–—]/u;

let layoutCache = new WeakMap<TextMeasurer, WeakMap<TextNode, TextLayout>>();

/**
 * Forgets every layout worked out so far. Layouts are kept per layer for as
 * long as a measurer gives the same answers; when it stops doing so (a font
 * has finished loading, and text now measures differently) they are stale.
 */
export function clearTextLayoutCache(): void {
  layoutCache = new WeakMap();
  layoutsEpoch++;
}

let layoutsEpoch = 0;
/** Goes up each time the layouts are forgotten: what was worked out from text under another number may no longer hold. */
export function textLayoutEpoch(): number {
  return layoutsEpoch;
}

/**
 * Lays a text layer out into lines positioned inside its box. Auto-width text
 * never wraps; the other modes wrap at the layer's width, at spaces and,
 * in scripts written without them, between characters (never inside a
 * grapheme, so emoji and conjuncts stay whole). Each line is made of runs,
 * one for each stretch in one style; a line is as tall as its tallest run's
 * line height. Justified text spreads the words of every wrapped line across
 * the width, leaving the last line of each paragraph as it is. Every
 * paragraph can be a list item (the layer's list type, or its own from its
 * first character), nested up to five levels, with a bullet or a counter in
 * front; other paragraphs can have a first-line indent. The layer's
 * paragraph spacing is added after every paragraph but the last (list spacing
 * between two list items). Lines with right-to-left text are cut where the
 * direction changes too, and their stretches put in the order they are seen in
 * (see `bidi.ts`). Results are cached per layer object, which is immutable.
 */
export function layoutText(node: TextNode, measurer: TextMeasurer): TextLayout {
  let perMeasurer = layoutCache.get(measurer);
  if (!perMeasurer) {
    perMeasurer = new WeakMap();
    layoutCache.set(measurer, perMeasurer);
  }
  const cached = perMeasurer.get(node);
  if (cached) return cached;

  const base = baseCharacterStyle(node);
  const shown = displayed(node);
  const text = shown.text;
  const position = (index: number): number => (shown.starts ? (shown.starts[Math.min(index, node.characters.length)] as number) : index);
  // The styled stretches, in positions of the displayed text.
  const spans = node.styleRanges
    .map((range) => ({ start: position(range.start), end: position(range.end), style: rangeCharacterStyle(node, range) }))
    .filter((span) => span.end > span.start);
  const styleAt = (index: number): CharacterStyle => spans.find((span) => span.start <= index && span.end > index)?.style ?? base;
  /** The text between two positions, cut where its style changes. */
  const partsBetween = (from: number, to: number): Part[] => {
    const parts: Part[] = [];
    let cursor = from;
    for (const span of spans) {
      if (span.end <= cursor || span.start >= to) continue;
      if (span.start > cursor) parts.push({ text: text.slice(cursor, span.start), style: base });
      const end = Math.min(span.end, to);
      parts.push({ text: text.slice(Math.max(span.start, cursor), end), style: span.style });
      cursor = end;
    }
    if (cursor < to) parts.push({ text: text.slice(cursor, to), style: base });
    return parts;
  };

  const baseLineHeight = resolveLineHeight(node);
  const wraps = node.textAutoResize !== 'WIDTH_AND_HEIGHT';
  const levelStep = Math.round(node.fontSize * 1.5);

  // Paragraphs, each with its tokens, its list settings and, in a list, its marker.
  interface Paragraph {
    start: number;
    tokens: Token[];
    marker: Part | null;
    list: boolean;
    level: number;
    direction: Direction;
    /** The embedding level of each of its characters, or null when it is all left to right. */
    levels: Uint8Array | null;
    indent: number;
    /** Its own space after (a range's, read at its first character), or null for the layer's. */
    spacing: number | null;
  }
  const paragraphs: Paragraph[] = [];
  const counters: number[] = [];
  let offset = 0;
  for (const paragraph of text.split('\n')) {
    const tokens: Token[] = [];
    for (const match of paragraph.matchAll(/\s+|\S+/g)) {
      let from = offset + (match.index ?? 0);
      if (/^\s/.test(match[0])) {
        tokens.push({ space: true, start: from, parts: partsBetween(from, from + match[0].length) });
        continue;
      }
      for (const piece of breakPieces(match[0])) {
        tokens.push({ space: false, start: from, parts: partsBetween(from, from + piece.length) });
        from += piece.length;
      }
    }
    const first = styleAt(offset);
    const list = first.listType !== 'NONE';
    const level = Math.max(0, Math.min(4, Math.round(first.indentLevel)));
    let marker: Part | null = null;
    if (list) {
      counters.length = level + 1;
      counters[level] = (counters[level] ?? 0) + 1;
      // A marker looks like the start of its item, without any underline, strikethrough or link.
      marker = { text: listMarker(first.listType, level, counters[level] as number), style: { ...first, textDecoration: 'NONE', hyperlink: null } };
    } else counters.length = 0;
    const direction = paragraphDirection(paragraph, node.direction);
    const levels = direction === 'rtl' || hasRightToLeft(paragraph) ? embeddingLevels(paragraph, direction) : null;
    paragraphs.push({ start: offset, tokens, marker, list, level, direction, levels, indent: 0, spacing: first.paragraphSpacing ?? null });
    offset += paragraph.length + 1;
  }

  // A list's text starts after the widest marker and a gap; deeper levels further in.
  const markerGap = node.fontSize * 0.5;
  let indent = 0;
  if (paragraphs.some((paragraph) => paragraph.list)) {
    let widest = 0;
    for (const paragraph of paragraphs) if (paragraph.marker) widest = Math.max(widest, measurer.width(paragraph.marker.text, paragraph.marker.style));
    indent = Math.ceil(Math.max(node.fontSize * 1.5, widest + markerGap));
  }
  const firstLineIndent = node.paragraphIndent ?? 0;
  for (const paragraph of paragraphs) paragraph.indent = paragraph.list ? indent + paragraph.level * levelStep : paragraph.level * levelStep;

  // Lines as tokens, remembering which paragraph each belongs to and whether it was cut short by wrapping.
  const rows: { tokens: Token[]; paragraph: number; first: boolean; wrapped: boolean; inset: number }[] = [];
  paragraphs.forEach((paragraph, index) => {
    const width = Math.max(1, node.width - paragraph.indent);
    const firstInset = paragraph.list ? 0 : firstLineIndent;
    const wrappedLines = wraps ? wrapStyled(paragraph.tokens, width, measurer, Math.max(1, width - firstInset), node.textWrap ?? 'AUTO') : [paragraph.tokens];
    wrappedLines.forEach((tokens, i) => rows.push({ tokens, paragraph: index, first: i === 0, wrapped: i < wrappedLines.length - 1, inset: paragraph.indent + (i === 0 ? firstInset : 0) }));
  });

  type Row = (typeof rows)[number];
  const measureRow = (row: Row, given?: Part[]) => {
    const styled = given ?? merged(partsOf(row.tokens));
    const paragraph = paragraphs[row.paragraph] as Paragraph;
    let levels: Uint8Array | null = null;
    if (paragraph.levels) {
      const line = styled.map((part) => part.text).join('');
      // What was cut short is no longer a stretch of the paragraph, so it is worked out by itself.
      const from = (row.tokens[0]?.start ?? paragraph.start) - paragraph.start;
      levels = lineLevels(line, given ? embeddingLevels(line, paragraph.direction) : paragraph.levels.subarray(from, from + line.length), paragraph.direction);
    }
    const parts = cutByLevel(styled, levels);
    const widths = parts.map((part) => measurer.width(part.text, part.style));
    // An empty line is as tall as text at that place would be.
    const styles = parts.length > 0 ? parts.map((part) => part.style) : [styleAt(paragraph.start)];
    let height = 0;
    let ascent = 0;
    let descent = 0;
    for (const style of styles) {
      height = Math.max(height, style.lineHeight ?? Math.round(style.fontSize * 1.2));
      const metrics = measurer.metrics(style);
      ascent = Math.max(ascent, metrics.ascent);
      descent = Math.max(descent, metrics.descent);
    }
    return { row, parts, levels, widths, width: widths.reduce((sum, w) => sum + w, 0), height, ascent, descent };
  };
  let measured = rows.map((row) => measureRow(row));

  // Max lines and truncation: only the lines kept are placed, the last cut short with an ellipsis.
  const truncation = node.textTruncation ?? 'DISABLED';
  if ((node.maxLines ?? null) !== null || truncation !== 'DISABLED') {
    const keep = keptLineCount(
      measured.map((line) => line.height),
      node.maxLines,
      truncation !== 'DISABLED' && node.textAutoResize === 'NONE' ? node.height : null,
    );
    if (keep < measured.length) {
      const last = measured[keep - 1] as (typeof measured)[number];
      const room = Math.max(1, (node.textAutoResize === 'WIDTH_AND_HEIGHT' ? Math.max(...measured.map((line) => line.width)) : node.width) - indent);
      const measure = (parts: readonly Part[]): number => widthOf(parts, measurer);
      let cut: Part[] | null = null;
      if (truncation === 'ENDING') cut = truncateEnd(last.parts, room, measure);
      else if (truncation === 'MIDDLE') cut = truncateMiddle(last.parts, merged(measured.slice(keep).flatMap((line) => line.parts)), room, measure);
      measured = measured.slice(0, keep);
      if (cut) measured[keep - 1] = measureRow({ ...last.row, wrapped: false }, merged(cut));
    }
  }

  const width = Math.max(0, ...measured.map((line) => line.width + Math.max(0, line.row.inset)));
  // Space between paragraphs comes after the last line of each paragraph but the last.
  const spacing = Math.max(0, node.paragraphSpacing ?? 0);
  const listSpacing = Math.max(0, node.listSpacing ?? 0);
  const lastParagraph = paragraphs.length - 1;
  const spaceAfter = (row: { paragraph: number; wrapped: boolean }): number => {
    if (row.wrapped || row.paragraph >= lastParagraph) return 0;
    const both = (paragraphs[row.paragraph] as Paragraph).list && (paragraphs[row.paragraph + 1] as Paragraph).list;
    if (both && node.listSpacing !== undefined) return listSpacing;
    const own = (paragraphs[row.paragraph] as Paragraph).spacing;
    return own !== null ? Math.max(0, own) : spacing;
  };
  let height = measured.reduce((sum, line) => sum + line.height + spaceAfter(line.row), 0);
  // Vertical trim: the box starts at the first line's cap height and ends at the last line's baseline.
  let trimTop = 0;
  if (node.leadingTrim === 'CAP_HEIGHT' && measured.length > 0) {
    const firstLine = measured[0] as (typeof measured)[number];
    const lastLine = measured[measured.length - 1] as (typeof measured)[number];
    const capOf = (line: typeof firstLine): number => {
      const style = line.parts[0]?.style ?? base;
      return measurer.capHeight ? measurer.capHeight(style) : style.fontSize * 0.7;
    };
    trimTop = Math.max(0, (firstLine.height - (firstLine.ascent + firstLine.descent)) / 2 + firstLine.ascent - capOf(firstLine));
    const trimBottom = Math.max(0, lastLine.height - ((lastLine.height - (lastLine.ascent + lastLine.descent)) / 2 + lastLine.ascent));
    height = Math.max(1, height - trimTop - trimBottom);
  }
  // Lines are placed in the box the layer will have: its own size, except for
  // the dimensions that are fitted to the text.
  const boxWidth = node.textAutoResize === 'WIDTH_AND_HEIGHT' ? width : node.width;
  const boxHeight = node.textAutoResize === 'NONE' ? node.height : height;
  let top = (node.verticalAlign === 'MIDDLE' ? (boxHeight - height) / 2 : node.verticalAlign === 'BOTTOM' ? boxHeight - height : 0) - trimTop;

  const lines: TextLine[] = measured.map((line) => {
    const paragraph = paragraphs[line.row.paragraph] as Paragraph;
    const rtl = paragraph.direction === 'rtl';
    const inset = line.row.inset;
    const column = boxWidth - inset;
    const baseline = top + (line.height - (line.ascent + line.descent)) / 2 + line.ascent;
    const gaps = line.row.tokens.filter((token) => token.space).length;
    const spread = node.textAlign === 'JUSTIFIED' && wraps && line.row.wrapped && gaps > 0;
    const runs: TextRun[] = [];
    const align = node.textAlign === 'JUSTIFIED' && rtl ? 'RIGHT' : node.textAlign;
    // A right-to-left paragraph is set in from the right. A line spread over the width starts at its left.
    let x = (rtl ? 0 : inset) + (spread ? 0 : align === 'CENTER' ? (column - line.width) / 2 : align === 'RIGHT' ? column - line.width : 0);
    // Hanging punctuation: a quote or bullet at the start of a line sits outside the text's edge.
    const firstText = line.parts[0]?.text ?? '';
    if (node.hangingPunctuation && !rtl && (align === 'LEFT' || node.textAlign === 'JUSTIFIED') && HANGING.test(firstText)) {
      const head = graphemes(firstText)[0] as string;
      x -= measurer.width(head, (line.parts[0] as Part).style);
    }
    const lineX = x;
    const widths: number[] = [];
    let pieces = line.parts;
    if (spread) {
      // Each word is placed on its own, and what is left over is shared between the gaps.
      pieces = [];
      let at = 0;
      const gapEnds = new Set<number>();
      for (const token of line.row.tokens) {
        const parts = merged(token.parts);
        const length = parts.reduce((sum, part) => sum + part.text.length, 0);
        pieces.push(...cutByLevel(parts, line.levels?.subarray(at, at + length) ?? null));
        at += length;
        if (token.space) gapEnds.add(pieces.length - 1);
      }
      for (const piece of pieces) widths.push(measurer.width(piece.text, piece.style));
      const extra = Math.max(0, column - widths.reduce((sum, w) => sum + w, 0)) / gaps;
      // The space takes up the extra, so that an underline carries on across it.
      for (const i of gapEnds) widths[i] = (widths[i] as number) + extra;
    } else widths.push(...line.widths);
    pieces.forEach((piece, i) => {
      runs.push({ text: piece.text, x: 0, width: widths[i] as number, style: piece.style, ...(piece.level === null ? {} : { direction: piece.level % 2 === 1 ? 'rtl' : 'ltr' }) });
    });
    // Placed from the left in the order they are seen in.
    const order = line.levels ? visualOrder(pieces.map((piece) => piece.level ?? 0)) : null;
    for (let i = 0; i < runs.length; i++) {
      const run = runs[order ? (order[i] as number) : i] as TextRun;
      run.x = x;
      x += run.width;
    }
    const lineWidth = spread ? x - lineX : line.width;
    let marker: TextRun | null = null;
    if (paragraph.marker && line.row.first) {
      const markerWidth = measurer.width(paragraph.marker.text, paragraph.marker.style);
      const markerX = rtl ? boxWidth - paragraph.indent + markerGap : paragraph.indent - markerGap - markerWidth;
      marker = { text: paragraph.marker.text, x: markerX, width: markerWidth, style: paragraph.marker.style, ...(rtl ? { direction: 'rtl' as const } : {}) };
    }
    const result: TextLine = {
      text: runs.map((run) => run.text).join(''),
      width: lineWidth,
      x: lineX,
      baseline,
      top,
      height: line.height,
      runs,
      marker,
      direction: paragraph.direction,
    };
    top += line.height + spaceAfter(line.row);
    return result;
  });

  const layout: TextLayout = { lines, width, height, lineHeight: baseLineHeight, indent };
  perMeasurer.set(node, layout);
  return layout;
}

/**
 * Resizes text layers whose size follows their content. Auto-width text takes
 * the size of its lines; auto-height text keeps its width and takes the height
 * of its wrapped lines. The edge the text is aligned to stays where it is, so
 * right-aligned text grows to the left. Only layers that differ from
 * `previous` are measured, which keeps this cheap enough to run on every edit.
 */
export function fitTextLayers(previous: Document, doc: Document, measurer: TextMeasurer): Document {
  if (previous.nodes === doc.nodes) return doc;
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of changedIds(previous.nodes, doc.nodes)) {
    const node = doc.nodes[id];
    if (!node || node.type !== 'TEXT' || node.textAutoResize === 'NONE') continue;
    const layout = layoutText(node, measurer);
    const width = node.textAutoResize === 'WIDTH_AND_HEIGHT' ? Math.max(1, Math.ceil(layout.width)) : node.width;
    const height = Math.max(1, layout.height);
    if (width === node.width && height === node.height) continue;

    // Keep the aligned edge fixed in the layer's own (possibly rotated) frame.
    const anchor = node.textAlign === 'CENTER' ? 0.5 : node.textAlign === 'RIGHT' ? 1 : 0;
    const left = node.x + (node.width - width) * anchor;
    const c0 = { x: node.x + node.width / 2, y: node.y + node.height / 2 };
    const c1 = rotatePoint({ x: left + width / 2, y: node.y + height / 2 }, c0, node.rotation);
    patches[id] = { x: clean(c1.x - width / 2), y: clean(c1.y - height / 2), width: clean(width), height: clean(height) };
  }
  return patchNodes(doc, patches);
}

/** A layer name derived from its text, as shown in the layers panel. */
export function textLayerName(characters: string): string {
  const firstLine = characters.split('\n').find((line) => line.trim() !== '') ?? '';
  const trimmed = firstLine.trim().replace(/\s+/g, ' ');
  return trimmed.length > 40 ? `${trimmed.slice(0, 40)}…` : trimmed;
}

/** A measurer with fixed arithmetic, for tests and for environments without a canvas. */
export const approximateMeasurer: TextMeasurer = {
  width: (text, style) => [...text].length * (style.fontSize * 0.5 + style.letterSpacing),
  metrics: (style) => ({ ascent: style.fontSize * 0.8, descent: style.fontSize * 0.2 }),
  capHeight: (style) => style.fontSize * 0.7,
};
