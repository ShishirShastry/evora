import type { AssetInfo } from '../document/schema';

type FontExtras = Pick<NonNullable<AssetInfo['font']>, 'weightMax' | 'unicodeRange' | 'source'>;

/** A CSS unicode-range: comma-separated U+hex, U+hex-hex or U+hex? wildcards. */
const UNICODE_RANGE = /^\s*U\+[0-9A-F?]{1,6}(-[0-9A-F]{1,6})?(\s*,\s*U\+[0-9A-F?]{1,6}(-[0-9A-F]{1,6})?)*\s*$/i;

/**
 * The optional details of an embedded font file, read from a file (validate.ts): a variable font's weight range, the
 * characters a file covers (Google Fonts come in one file per script) and where it came from. Anything malformed is
 * dropped, so the face then covers every character at its one weight, as before.
 */
export function fontAssetExtras(font: Record<string, unknown>): FontExtras {
  const out: FontExtras = {};
  if (typeof font.weightMax === 'number' && Number.isFinite(font.weightMax)) out.weightMax = Math.round(Math.min(1000, Math.max(1, font.weightMax)));
  if (typeof font.unicodeRange === 'string' && font.unicodeRange.length <= 20000 && UNICODE_RANGE.test(font.unicodeRange)) out.unicodeRange = font.unicodeRange.trim();
  if (font.source === 'google' || font.source === 'figma') out.source = font.source;
  return out;
}

/** The code point ranges of a CSS unicode-range ("U+0000-00FF, U+0131, U+4??"); empty when it cannot be read. */
export function parseUnicodeRange(range: string): [number, number][] {
  const out: [number, number][] = [];
  for (const part of range.split(',')) {
    const match = /^\s*U\+([0-9A-F?]{1,6})(?:-([0-9A-F]{1,6}))?\s*$/i.exec(part);
    if (!match) continue;
    const start = match[1] as string;
    if (start.includes('?')) {
      out.push([parseInt(start.replace(/\?/g, '0'), 16), parseInt(start.replace(/\?/g, 'F'), 16)]);
    } else {
      const from = parseInt(start, 16);
      out.push([from, match[2] ? parseInt(match[2], 16) : from]);
    }
  }
  return out;
}

/** Whether a code point is in any of the ranges. */
export function inRanges(ranges: readonly (readonly [number, number])[], code: number): boolean {
  return ranges.some(([from, to]) => code >= from && code <= to);
}
