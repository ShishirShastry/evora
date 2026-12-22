import { readRangeTokens } from './rangeTokenFields';
import {
  LEADING_TRIMS,
  TEXT_DECORATION_STYLES,
  TEXT_DIRECTIONS,
  TEXT_LIST_TYPES,
  TEXT_WRAP_STYLES,
  type RGB,
  type TextDetailStyle,
  type TextNode,
  type TextRangeStyle,
} from '../document/schema';
import { readLanguage } from './language';
import { readFontFeatures, readFontVariations } from './opentype';

/**
 * Reading the optional typography details of text (added without a schema
 * version bump: every field is optional, and absent means what files had
 * before). A value that is not what it should be is left out.
 */

type Raw = Record<string, unknown>;
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
const colour = (v: unknown): RGB | undefined => {
  if (typeof v !== 'object' || v === null) return undefined;
  const c = v as Raw;
  if (!isNumber(c.r) || !isNumber(c.g) || !isNumber(c.b)) return undefined;
  return { r: clamp(c.r, 0, 1), g: clamp(c.g, 0, 1), b: clamp(c.b, 0, 1) };
};
function pick<T extends string>(value: unknown, allowed: readonly T[]): T | undefined {
  return allowed.includes(value as T) ? (value as T) : undefined;
}

/** Schemes a link in text may use; anything else (javascript:, data:) is dropped. `#id` links to a layer in the file. */
export function safeHyperlink(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const link = value.trim();
  if (link === '' || link.length > 2048) return undefined;
  if (/^#[\w:.-]+$/.test(link)) return link;
  if (/^(https?:\/\/|mailto:|tel:)/i.test(link) && !/\s/.test(link)) return link;
  return undefined;
}

/** A link as the user typed it: a bare domain gets https://, an address gets mailto:. Null when it cannot be a link. */
export function normalizeHyperlink(typed: string): string | null {
  const text = typed.trim();
  if (text === '') return null;
  if (/^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/.test(text)) return `mailto:${text}`;
  if (/^(www\.)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(text)) return safeHyperlink(`https://${text}`) ?? null;
  return safeHyperlink(text) ?? null;
}

/** Whether pasted text is just one link (so pasting it over a selection links the selection). */
export function isLinkText(text: string): boolean {
  return /^(https?:\/\/|mailto:)\S+$/i.test(text.trim());
}

/** The details shared by layers and ranges. */
export function readDetails(raw: Raw): TextDetailStyle {
  const out: TextDetailStyle = {};
  if (isNumber(raw.lineHeightPercent)) out.lineHeightPercent = clamp(raw.lineHeightPercent, 1, 1000);
  if (isNumber(raw.letterSpacingPercent)) out.letterSpacingPercent = clamp(raw.letterSpacingPercent, -100, 500);
  const style = pick(raw.textDecorationStyle, TEXT_DECORATION_STYLES);
  if (style) out.textDecorationStyle = style;
  if (isNumber(raw.textDecorationThickness)) out.textDecorationThickness = clamp(raw.textDecorationThickness, 0.1, 200);
  if (isNumber(raw.textDecorationOffset)) out.textDecorationOffset = clamp(raw.textDecorationOffset, -200, 200);
  const c = colour(raw.textDecorationColor);
  if (c) out.textDecorationColor = c;
  if (typeof raw.textDecorationSkipInk === 'boolean') out.textDecorationSkipInk = raw.textDecorationSkipInk;
  const features = readFontFeatures(raw.fontFeatures);
  if (features) out.fontFeatures = features;
  const variations = readFontVariations(raw.fontVariations);
  if (variations) out.fontVariations = variations;
  return out;
}

/** The range-only keys: line height in px, a link, and the paragraph's list settings. */
export function readRangeExtras(raw: Raw): TextRangeStyle {
  const out: TextRangeStyle = readDetails(raw);
  if (isNumber(raw.lineHeight)) out.lineHeight = clamp(raw.lineHeight, 1, 10000);
  const link = safeHyperlink(raw.hyperlink);
  if (link) out.hyperlink = link;
  const list = pick(raw.listType, TEXT_LIST_TYPES);
  if (list) out.listType = list;
  if (isNumber(raw.indentLevel)) out.indentLevel = Math.round(clamp(raw.indentLevel, 0, 4));
  Object.assign(out, readRangeTokens(raw));
  return out;
}

/** The layer-only optional settings. */
export function readLayerExtras(raw: Raw): Partial<TextNode> {
  const out: Partial<TextNode> = readDetails(raw);
  if (isNumber(raw.paragraphIndent)) out.paragraphIndent = clamp(raw.paragraphIndent, -10000, 10000);
  if (isNumber(raw.listSpacing)) out.listSpacing = clamp(raw.listSpacing, 0, 10000);
  if (typeof raw.hangingPunctuation === 'boolean') out.hangingPunctuation = raw.hangingPunctuation;
  const wrap = pick(raw.textWrap, TEXT_WRAP_STYLES);
  if (wrap) out.textWrap = wrap;
  const trim = pick(raw.leadingTrim, LEADING_TRIMS);
  if (trim) out.leadingTrim = trim;
  const direction = pick(raw.direction, TEXT_DIRECTIONS);
  if (direction) out.direction = direction;
  const language = readLanguage(raw.language);
  if (language) out.language = language;
  return out;
}
