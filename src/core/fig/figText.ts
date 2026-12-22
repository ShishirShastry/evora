import type { NodeId, TextDirection, TextListType, TextNode, TextRangeStyle, TextStyleRange } from '../document/schema';
import { safeHyperlink } from '../text/details';
import { readLanguage } from '../text/language';
import { AXIS_LABELS } from '../text/opentype';
import { normalizeRanges } from '../text/ranges';
import { paragraphStyleAt } from '../text/paragraphs';
import { evoraData, evoraEntry } from './figEvoraData';
import { FIG_SCHEMA } from './figSchema';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * Text in `.fig` files beyond the font, size and colour: OpenType features
 * (Figma's `toggledOnOTFeatures` / `toggledOffOTFeatures`, and its
 * `fontVariant…` fields for the numeric, caps and position features its
 * feature list does not name), variable font axes (`fontVariations`: the
 * axis as a four-letter tag packed into a number, its name and its value),
 * links (`hyperlink`: a URL, or a node by its GUID), line height and letter
 * spacing as a percentage (`Number` with units PERCENT; RAW is a multiple of
 * the font size), parts of a text styled apart (`textData.characterStyleIDs`
 * and `styleOverrideTable`, one style per code point) and lists per
 * paragraph (`textData.lines`, one per paragraph: its `lineType` and
 * `indentationLevel`).
 *
 * Confirmed from Figma's schema: every field name and type here. Not
 * confirmed against a file made by Figma: that an axis tag is packed
 * big-endian (as OpenType packs tags), that a list item's
 * `indentationLevel` counts from 1 (a plain paragraph's being 0), and when
 * Figma sets `isFirstLineOfList`.
 */

type Fields = Record<string, unknown>;

/** The OpenType features Figma's feature list names (its enum `OpenTypeFeature`), from the schema written. */
const OT_FEATURES: ReadonlySet<string> = new Set(
  (/enum OpenTypeFeature \{([^}]*)\}/.exec(FIG_SCHEMA)?.[1] ?? '')
    .split(';')
    .map((entry) => entry.split('=')[0]?.trim() ?? '')
    .filter((name) => name !== ''),
);

const WEIGHT_NAMES: Record<number, string> = { 100: 'Thin', 200: 'Extra Light', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'Semi Bold', 700: 'Bold', 800: 'Extra Bold', 900: 'Black' };

/** Figma's font name for a family, weight and slant. */
export function figFontName(family: string, weight: number, italic: boolean): KiwiObject {
  // (Font Awesome calls its heaviest face "Solid".)
  const name = weight === 900 && /awesome/i.test(family) ? 'Solid' : (WEIGHT_NAMES[weight] ?? 'Regular');
  return { family, style: italic ? (name === 'Regular' ? 'Italic' : `${name} Italic`) : name, postscript: '' };
}

/** A tag ("wght") as Figma's number for it: its four letters, big-endian. */
export function axisTagNumber(tag: string): number {
  const padded = `${tag}    `.slice(0, 4);
  return ((padded.charCodeAt(0) << 24) | (padded.charCodeAt(1) << 16) | (padded.charCodeAt(2) << 8) | padded.charCodeAt(3)) >>> 0;
}

/** The tag a number of Figma's stands for, or null when it is not four printable letters. */
export function axisTagOf(value: number): string | null {
  const tag = String.fromCharCode((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
  return /^[a-zA-Z0-9 ]{4}$/.test(tag) ? tag : null;
}

/** Features as Figma keeps them. Alternates past the first (salt 3) are written as on. */
export function figFeaturesOut(features: Readonly<Record<string, number>> | undefined, miss: (what: string) => void): Fields {
  if (!features) return {};
  const on: string[] = [];
  const off: string[] = [];
  const out: Fields = {};
  const has = (tag: string): boolean => (features[tag] ?? 0) > 0;
  for (const [tag, value] of Object.entries(features)) {
    const name = tag.toUpperCase();
    if (OT_FEATURES.has(name)) {
      (value > 0 ? on : off).push(name);
      if (value > 1) miss('OpenType alternates past the first (written as on)');
      continue;
    }
    // Features Figma keeps as a "variant" setting rather than in its list: off is their default.
    if (value <= 0) continue;
    if (tag === 'lnum' || tag === 'onum') out.fontVariantNumericFigure = tag === 'lnum' ? 'LINING' : 'OLDSTYLE';
    else if (tag === 'pnum' || tag === 'tnum') out.fontVariantNumericSpacing = tag === 'pnum' ? 'PROPORTIONAL' : 'TABULAR';
    else if (tag === 'frac') out.fontVariantNumericFraction = 'DIAGONAL';
    else if (tag === 'smcp' || tag === 'c2sc') out.fontVariantCaps = has('c2sc') ? 'ALL_SMALL' : 'SMALL';
    else if (tag === 'sups' || tag === 'subs') out.fontVariantPosition = tag === 'sups' ? 'SUPER' : 'SUB';
    else miss(`OpenType features Figma has no field for (“${tag}”)`);
  }
  if (on.length > 0) out.toggledOnOTFeatures = on;
  if (off.length > 0) out.toggledOffOTFeatures = off;
  return out;
}

/** Features from what Figma keeps: its "variant" settings, then its lists, which win. Undefined when there are none. */
export function figFeaturesIn(change: KiwiObject): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  const text = (value: KiwiValue | undefined): string => (typeof value === 'string' ? value : '');
  if (change.fontVariantCommonLigatures === false) Object.assign(out, { liga: 0, clig: 0 });
  if (change.fontVariantContextualLigatures === false) out.calt = 0;
  if (change.fontVariantDiscretionaryLigatures === true) out.dlig = 1;
  if (change.fontVariantHistoricalLigatures === true) out.hlig = 1;
  if (change.fontVariantOrdinal === true) out.ordn = 1;
  if (change.fontVariantSlashedZero === true) out.zero = 1;
  const figure = text(change.fontVariantNumericFigure);
  if (figure === 'LINING') out.lnum = 1;
  if (figure === 'OLDSTYLE') out.onum = 1;
  const spacing = text(change.fontVariantNumericSpacing);
  if (spacing === 'PROPORTIONAL') out.pnum = 1;
  if (spacing === 'TABULAR') out.tnum = 1;
  const fraction = text(change.fontVariantNumericFraction);
  if (fraction === 'DIAGONAL') out.frac = 1;
  if (fraction === 'STACKED') out.afrc = 1;
  const caps = text(change.fontVariantCaps);
  const capTags: Record<string, string[]> = { SMALL: ['smcp'], ALL_SMALL: ['smcp', 'c2sc'], PETITE: ['pcap'], ALL_PETITE: ['pcap', 'c2pc'], UNICASE: ['unic'], TITLING: ['titl'] };
  for (const tag of capTags[caps] ?? []) out[tag] = 1;
  const position = text(change.fontVariantPosition);
  if (position === 'SUPER') out.sups = 1;
  if (position === 'SUB') out.subs = 1;
  const tags = (value: KiwiValue | undefined): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && /^[A-Z0-9]{4}$/.test(item)).map((item) => item.toLowerCase()) : []);
  for (const tag of tags(change.toggledOnOTFeatures)) out[tag] = 1;
  for (const tag of tags(change.toggledOffOTFeatures)) out[tag] = 0;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function figVariationsOut(variations: Readonly<Record<string, number>> | undefined): Fields {
  if (!variations || Object.keys(variations).length === 0) return {};
  return { fontVariations: Object.entries(variations).map(([tag, value]) => ({ axisTag: axisTagNumber(tag), axisName: AXIS_LABELS[tag] ?? tag, value })) };
}

/**
 * Variable axes. Figma lists the axes of every variable font it sets, at the
 * values its style already gives (Inter Bold: “wght” 700, “slnt” 0), so with
 * the layer's `font`, the weight and an upright slant or italic that match it
 * are left out: only axes set apart from the style remain.
 */
export function figVariationsIn(value: KiwiValue | undefined, font?: { fontWeight: number; italic: boolean }): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const item of Array.isArray(value) ? value : []) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || item instanceof Uint8Array) continue;
    const axis = item as KiwiObject;
    const tag = typeof axis.axisTag === 'number' && axis.axisTag > 0 ? axisTagOf(axis.axisTag) : null;
    if (!tag || typeof axis.value !== 'number' || !Number.isFinite(axis.value)) continue;
    out[tag] = axis.value;
  }
  return withoutStyleAxes(out, font);
}

/** Axes without those at the values a font's style gives them anyway (see `figVariationsIn`); undefined when none are left. */
export function withoutStyleAxes(axes: Readonly<Record<string, number>>, font?: { fontWeight: number; italic: boolean }): Record<string, number> | undefined {
  const out: Record<string, number> = {};
  for (const [tag, value] of Object.entries(axes)) {
    if (font && ((tag === 'wght' && value === font.fontWeight) || ((tag === 'slnt' || tag === 'ital') && value === 0 && !font.italic) || (tag === 'ital' && value === 1 && font.italic))) continue;
    out[tag] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** A link as Figma keeps it: a URL, or a layer of the file by its GUID. Null when the layer is not written. */
export function figHyperlinkOut(link: string, guidOf: (id: NodeId) => KiwiObject | null): KiwiObject | null {
  if (link.startsWith('#')) {
    const guid = guidOf(link.slice(1));
    return guid ? { guid } : null;
  }
  return { url: link };
}

export function figHyperlinkIn(value: KiwiValue | undefined, idOf: (guid: KiwiValue) => NodeId): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Uint8Array) return undefined;
  const link = value as KiwiObject;
  if (typeof link.url === 'string' && link.url !== '') return safeHyperlink(link.url);
  if (link.guid) return safeHyperlink(`#${idOf(link.guid)}`);
  return undefined;
}

/** Letter spacing: in % when it is kept so, else in px. */
export function figLetterSpacingOut(px: number, percent: number | undefined): KiwiObject {
  return percent !== undefined ? { value: percent, units: 'PERCENT' } : { value: px, units: 'PIXELS' };
}

/** Line height: in % when it is kept so (100 % as a multiple, since Figma's 100 % is its "Auto"), in px, or 100 % for auto: without one Figma gives its lines no height. */
export function figLineHeightOut(px: number | null | undefined, percent: number | undefined): KiwiObject {
  if (percent !== undefined) return percent === 100 ? { value: 1, units: 'RAW' } : { value: percent, units: 'PERCENT' };
  return px !== null && px !== undefined ? { value: px, units: 'PIXELS' } : { value: 100, units: 'PERCENT' };
}

/** Line height and letter spacing kept as percentages in a Figma `Number`. */
export function figPercentsIn(change: KiwiObject): { lineHeightPercent?: number; letterSpacingPercent?: number } {
  const out: { lineHeightPercent?: number; letterSpacingPercent?: number } = {};
  const leading = change.lineHeight && typeof change.lineHeight === 'object' ? (change.lineHeight as KiwiObject) : null;
  const spacing = change.letterSpacing && typeof change.letterSpacing === 'object' ? (change.letterSpacing as KiwiObject) : null;
  const value = (number: KiwiValue | undefined): number => (typeof number === 'number' && Number.isFinite(number) ? number : 0);
  if (leading && leading.units === 'PERCENT' && value(leading.value) !== 100 && value(leading.value) > 0) out.lineHeightPercent = value(leading.value);
  if (leading && leading.units === 'RAW' && value(leading.value) > 0) out.lineHeightPercent = Math.round(value(leading.value) * 100 * 1000) / 1000;
  if (spacing && spacing.units === 'PERCENT') out.letterSpacingPercent = value(spacing.value);
  return out;
}

export interface TextOutContext {
  guidOf(id: NodeId): KiwiObject | null;
  miss(what: string): void;
  /** Optional: adds a part's text style and variables to its entry (see `figRangeTokens.ts`). */
  rangeTokens?(range: TextRangeStyle, entry: KiwiObject): void;
}

const DECORATION_DETAILS = ['textDecorationStyle', 'textDecorationThickness', 'textDecorationOffset', 'textDecorationColor', 'textDecorationSkipInk'] as const;

/** What a part of a text changes, as an entry of Figma's style table (without its ID). */
function rangeOut(node: TextNode, range: TextRangeStyle, ctx: TextOutContext): KiwiObject {
  const out: KiwiObject = {};
  if (range.fontFamily !== undefined || range.fontWeight !== undefined || range.italic !== undefined) out.fontName = figFontName(range.fontFamily ?? node.fontFamily, range.fontWeight ?? node.fontWeight, range.italic ?? node.italic);
  if (range.fontSize !== undefined) out.fontSize = range.fontSize;
  if (range.textDecoration !== undefined) out.textDecoration = range.textDecoration;
  if (range.color) out.fillPaints = [{ type: 'SOLID', color: { ...range.color, a: 1 }, opacity: 1, visible: true, blendMode: 'NORMAL' }];
  if (range.letterSpacingPercent !== undefined || range.letterSpacing !== undefined) out.letterSpacing = figLetterSpacingOut(range.letterSpacing ?? node.letterSpacing, range.letterSpacingPercent);
  if (range.lineHeightPercent !== undefined || range.lineHeight !== undefined) out.lineHeight = figLineHeightOut(range.lineHeight, range.lineHeightPercent);
  if (range.hyperlink) {
    const link = figHyperlinkOut(range.hyperlink, ctx.guidOf);
    if (link) out.hyperlink = link;
    else ctx.miss('Links in text to layers that are not written');
  }
  // A part's features and axes replace the layer's in Figma; here they are laid over them, so the two are merged.
  if (range.fontFeatures) Object.assign(out, figFeaturesOut({ ...node.fontFeatures, ...range.fontFeatures }, ctx.miss));
  if (range.fontVariations) Object.assign(out, figVariationsOut({ ...node.fontVariations, ...range.fontVariations }));
  if (DECORATION_DETAILS.some((key) => range[key] !== undefined)) ctx.miss('Underline and strikethrough details (style, thickness, offset, colour, skip ink)');
  ctx.rangeTokens?.(range, out);
  return out;
}

/** Figma's line type for a list type. */
const LINE_TYPES: Record<TextListType, string> = { NONE: 'PLAIN', BULLETED: 'UNORDERED_LIST', NUMBERED: 'ORDERED_LIST' };

/**
 * What Figma writes for every text and style of text. Where they are left out
 * it shows the font and its features as “mixed”, and without the version of
 * its text layout, lines are a pixel taller than Figma makes them today.
 */
export function figTypeDefaultsOut(features?: Readonly<Record<string, number>>): Fields {
  return { textUserLayoutVersion: 5, fontVariations: [], fontVariantCommonLigatures: features?.liga !== 0 || features?.clig !== 0, fontVariantContextualLigatures: features?.calt !== 0 };
}

/**
 * A text layer's type details, its parts styled apart and its lists, as the
 * fields of its node (`textData` included).
 */
export function figTextDetailsOut(node: TextNode, ctx: TextOutContext): Fields {
  const out: Fields = { letterSpacing: figLetterSpacingOut(node.letterSpacing, node.letterSpacingPercent), lineHeight: figLineHeightOut(node.lineHeight, node.lineHeightPercent) };
  Object.assign(out, figTypeDefaultsOut(node.fontFeatures), figFeaturesOut(node.fontFeatures, ctx.miss), figVariationsOut(node.fontVariations));
  if (node.paragraphIndent) out.paragraphIndent = node.paragraphIndent;
  if (node.listSpacing) out.listSpacing = node.listSpacing;
  if (DECORATION_DETAILS.some((key) => node[key] !== undefined)) ctx.miss('Underline and strikethrough details (style, thickness, offset, colour, skip ink)');
  const textData: KiwiObject = { characters: node.characters };
  // Parts styled apart: one style per code point, 0 for the layer's own.
  const ranges = normalizeRanges(node.styleRanges, node.characters.length);
  const table: KiwiObject[] = [];
  const idsByKey = new Map<string, number>();
  const styleOfRange = ranges.map((range) => {
    const entry = rangeOut(node, range, ctx);
    if (Object.keys(entry).length === 0) return 0;
    const key = JSON.stringify(entry);
    let id = idsByKey.get(key);
    if (id === undefined) {
      id = table.length + 1;
      idsByKey.set(key, id);
      table.push({ styleID: id, ...entry });
    }
    return id;
  });
  if (table.length > 0) {
    const perCodePoint: number[] = [];
    let unit = 0;
    let index = 0;
    for (const char of node.characters) {
      while (index < ranges.length && (ranges[index] as TextStyleRange).end <= unit) index++;
      const range = ranges[index];
      perCodePoint.push(range && range.start <= unit && unit < range.end ? (styleOfRange[index] as number) : 0);
      unit += char.length;
    }
    while (perCodePoint.length > 0 && perCodePoint[perCodePoint.length - 1] === 0) perCodePoint.pop();
    textData.characterStyleIDs = perCodePoint;
    textData.styleOverrideTable = table;
  }
  // Lists and a direction the text is set to: a line for each paragraph, when any has something to say.
  const direction = node.direction === 'LTR' || node.direction === 'RTL' ? node.direction : null;
  const paragraphs = node.characters.split('\n');
  let head = 0;
  const lines: KiwiObject[] = [];
  let previous = 'PLAIN';
  let previousLevel = 0;
  for (const paragraph of paragraphs) {
    const { listType, indentLevel } = paragraphStyleAt(node, head);
    const lineType = LINE_TYPES[listType];
    const level = lineType === 'PLAIN' ? 0 : indentLevel + 1;
    // As Figma marks them: the first item of a list, and the first of a list nested deeper (not a return to a shallower one).
    const first = lineType !== 'PLAIN' && (previous !== lineType || level > previousLevel);
    lines.push({ lineType, indentationLevel: level, ...(first ? { isFirstLineOfList: true } : {}), ...(direction ? { sourceDirectionality: direction } : {}) });
    previous = lineType;
    previousLevel = level;
    head += paragraph.length + 1;
  }
  if (direction || lines.some((line) => line.lineType !== 'PLAIN')) textData.lines = lines;
  out.textData = textData;
  return out;
}

/** The style of an entry of Figma's style table, beyond font, size, decoration and colour. */
export function figRangeDetailsIn(entry: KiwiObject, _fontSize: number, idOf: (guid: KiwiValue) => NodeId): TextRangeStyle {
  const out: TextRangeStyle = {};
  const percents = figPercentsIn(entry);
  const spacing = entry.letterSpacing && typeof entry.letterSpacing === 'object' ? (entry.letterSpacing as KiwiObject) : null;
  const leading = entry.lineHeight && typeof entry.lineHeight === 'object' ? (entry.lineHeight as KiwiObject) : null;
  const value = (number: KiwiValue | undefined): number => (typeof number === 'number' && Number.isFinite(number) ? number : 0);
  if (spacing && spacing.units !== 'PERCENT') out.letterSpacing = value(spacing.value);
  if (percents.letterSpacingPercent !== undefined) out.letterSpacingPercent = percents.letterSpacingPercent;
  if (leading && leading.units === 'PIXELS' && value(leading.value) > 0) out.lineHeight = value(leading.value);
  if (percents.lineHeightPercent !== undefined) out.lineHeightPercent = percents.lineHeightPercent;
  const link = figHyperlinkIn(entry.hyperlink, idOf);
  if (link) out.hyperlink = link;
  const features = figFeaturesIn(entry);
  if (features) out.fontFeatures = features;
  const variations = figVariationsIn(entry.fontVariations);
  if (variations) out.fontVariations = variations;
  return out;
}

/**
 * Lists per paragraph from Figma's lines. A text whose paragraphs are all
 * items of one kind at the first level is a list as a whole (`listType`);
 * otherwise each item is a range with its own list type and level.
 */
export function figListsIn(lines: KiwiValue | undefined, characters: string): { listType?: TextListType; ranges: TextStyleRange[]; other: boolean } {
  const items = (Array.isArray(lines) ? lines : []).map((line) => (line && typeof line === 'object' && !Array.isArray(line) && !(line instanceof Uint8Array) ? (line as KiwiObject) : {}));
  if (items.length === 0) return { ranges: [], other: false };
  const paragraphs = characters.split('\n');
  const kinds = paragraphs.map((_, index) => {
    const line = items[index] ?? {};
    const type = typeof line.lineType === 'string' ? line.lineType : 'PLAIN';
    const listType: TextListType = type === 'ORDERED_LIST' ? 'NUMBERED' : type === 'UNORDERED_LIST' ? 'BULLETED' : 'NONE';
    const level = typeof line.indentationLevel === 'number' ? Math.max(0, Math.min(4, Math.round(line.indentationLevel) - 1)) : 0;
    return { listType, level: listType === 'NONE' ? 0 : level, other: type === 'BLOCKQUOTE' || type === 'CHECKLIST' };
  });
  const other = kinds.some((kind) => kind.other);
  const first = kinds[0] as { listType: TextListType; level: number };
  if (first.listType !== 'NONE' && kinds.every((kind) => kind.listType === first.listType && kind.level === 0)) return { listType: first.listType, ranges: [], other };
  const ranges: TextStyleRange[] = [];
  let head = 0;
  paragraphs.forEach((paragraph, index) => {
    const kind = kinds[index] as { listType: TextListType; level: number };
    const end = Math.min(characters.length, head + paragraph.length + 1);
    if (kind.listType !== 'NONE' && end > head) ranges.push({ start: head, end, listType: kind.listType, ...(kind.level > 0 ? { indentLevel: kind.level } : {}) });
    head += paragraph.length + 1;
  });
  return { ranges, other };
}

/**
 * The direction Figma's lines (one per paragraph) are set to. A text has one
 * direction here: `mixed` says that its paragraphs did not agree on one, and
 * it is then worked out from the letters.
 */
export function figDirectionIn(lines: KiwiValue | undefined, characters: string): { direction: TextDirection; mixed: boolean } {
  const list = Array.isArray(lines) ? lines : [];
  const set = new Set(
    characters.split('\n').map((_, index) => {
      const line = list[index];
      const value = line && typeof line === 'object' && !Array.isArray(line) && !(line instanceof Uint8Array) ? line.sourceDirectionality : undefined;
      return value === 'LTR' || value === 'RTL' ? value : 'AUTO';
    }),
  );
  const [direction = 'AUTO'] = set;
  return set.size > 1 ? { direction: 'AUTO', mixed: true } : { direction, mixed: false };
}

/** Evora's name for a text's language among the data it keeps in a file. */
const LANGUAGE = 'language';

/**
 * A text's language. Figma's files have a field for one (`textLanguage`), but
 * none of the files looked at has a value in it, so how Figma writes a
 * language is not known: the field is read, and Evora keeps its own beside.
 */
export function figLanguageOut(language: string | undefined): KiwiObject {
  return evoraEntry(LANGUAGE, language ?? '');
}

/** The language a text's node says, '' for none, or undefined when it says nothing of it. */
export function figLanguageIn(change: KiwiObject): string | undefined {
  const figma = readLanguage(change.textLanguage);
  if (figma) return figma;
  const own = evoraData(change)[LANGUAGE];
  return typeof own === 'string' ? (readLanguage(own) ?? '') : undefined;
}
