// Inter, Evora's font, carried in evora-mcp.mjs: for drawing pictures of
// designs (render.ts), and for measuring text exactly as it will be drawn, so
// text and the auto layout around it come out at their real sizes.

import inter300 from '@expo-google-fonts/inter/300Light/Inter_300Light.ttf?base64';
import inter400 from '@expo-google-fonts/inter/400Regular/Inter_400Regular.ttf?base64';
import inter400i from '@expo-google-fonts/inter/400Regular_Italic/Inter_400Regular_Italic.ttf?base64';
import inter500 from '@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf?base64';
import inter600 from '@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf?base64';
import inter700 from '@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf?base64';
import inter800 from '@expo-google-fonts/inter/800ExtraBold/Inter_800ExtraBold.ttf?base64';
import type { TextMeasurer } from '../src/core';

const SOURCES: { weight: number; italic: boolean; base64: string }[] = [
  { weight: 300, italic: false, base64: inter300 },
  { weight: 400, italic: false, base64: inter400 },
  { weight: 400, italic: true, base64: inter400i },
  { weight: 500, italic: false, base64: inter500 },
  { weight: 600, italic: false, base64: inter600 },
  { weight: 700, italic: false, base64: inter700 },
  { weight: 800, italic: false, base64: inter800 },
];

let bytes: Uint8Array[] | null = null;

/** The font files, decoded once. */
export function interFonts(): Uint8Array[] {
  bytes ??= SOURCES.map((s) => Uint8Array.from(Buffer.from(s.base64, 'base64')));
  return bytes;
}

/** What text is measured with in one font file: advance widths by character, and the vertical metrics. */
interface Metrics {
  unitsPerEm: number;
  ascender: number;
  descender: number;
  advance(code: number): number;
}

/** Reads the tables of a TrueType font that give each character's advance width. */
function readMetrics(data: Uint8Array): Metrics {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const tables = new Map<string, number>();
  const count = view.getUint16(4);
  for (let i = 0; i < count; i++) {
    const at = 12 + i * 16;
    tables.set(String.fromCharCode(data[at]!, data[at + 1]!, data[at + 2]!, data[at + 3]!), view.getUint32(at + 8));
  }
  const head = tables.get('head')!;
  const hhea = tables.get('hhea')!;
  const hmtx = tables.get('hmtx')!;
  const cmap = tables.get('cmap')!;
  const unitsPerEm = view.getUint16(head + 18);
  const ascender = view.getInt16(hhea + 4);
  const descender = view.getInt16(hhea + 6);
  const metricCount = view.getUint16(hhea + 34);
  const glyphAdvance = (glyph: number) => view.getUint16(hmtx + Math.min(glyph, metricCount - 1) * 4);

  // A Unicode subtable: format 12 (all of Unicode) if there is one, else format 4.
  let best = -1;
  let format = 0;
  for (let i = 0, n = view.getUint16(cmap + 2); i < n; i++) {
    const platform = view.getUint16(cmap + 4 + i * 8);
    const encoding = view.getUint16(cmap + 6 + i * 8);
    const offset = cmap + view.getUint32(cmap + 8 + i * 8);
    const f = view.getUint16(offset);
    if ((platform === 3 && (encoding === 1 || encoding === 10)) || platform === 0) {
      if (f === 12 && format !== 12) (best = offset), (format = 12);
      else if (f === 4 && format === 0) (best = offset), (format = 4);
    }
  }
  const cache = new Map<number, number>();
  const glyphOf = (code: number): number => {
    if (best < 0) return 0;
    if (format === 12) {
      const groups = view.getUint32(best + 12);
      for (let lo = 0, hi = groups - 1; lo <= hi; ) {
        const mid = (lo + hi) >> 1;
        const at = best + 16 + mid * 12;
        const start = view.getUint32(at);
        const end = view.getUint32(at + 4);
        if (code < start) hi = mid - 1;
        else if (code > end) lo = mid + 1;
        else return view.getUint32(at + 8) + (code - start);
      }
      return 0;
    }
    if (code > 0xffff) return 0;
    const segX2 = view.getUint16(best + 6);
    const ends = best + 14;
    const starts = ends + segX2 + 2;
    const deltas = starts + segX2;
    const ranges = deltas + segX2;
    for (let i = 0; i < segX2; i += 2) {
      if (code > view.getUint16(ends + i)) continue;
      const start = view.getUint16(starts + i);
      if (code < start) return 0;
      const delta = view.getInt16(deltas + i);
      const range = view.getUint16(ranges + i);
      if (range === 0) return (code + delta) & 0xffff;
      const glyph = view.getUint16(ranges + i + range + (code - start) * 2);
      return glyph === 0 ? 0 : (glyph + delta) & 0xffff;
    }
    return 0;
  };
  return {
    unitsPerEm,
    ascender,
    descender,
    advance(code) {
      let width = cache.get(code);
      if (width === undefined) {
        width = glyphAdvance(glyphOf(code));
        cache.set(code, width);
      }
      return width;
    },
  };
}

let metrics: Metrics[] | null = null;

function metricsFor(weight: number, italic: boolean): Metrics {
  metrics ??= interFonts().map(readMetrics);
  let best = 0;
  let score = Infinity;
  SOURCES.forEach((s, i) => {
    const d = Math.abs(s.weight - weight) + (s.italic === italic ? 0 : 150);
    if (d < score) (score = d), (best = i);
  });
  return metrics[best]!;
}

/** Measures text in Inter from the font's own advance widths (other fonts are measured as Inter). */
export const fontMeasurer: TextMeasurer = {
  width(text, style) {
    const m = metricsFor(style.fontWeight, style.italic);
    let units = 0;
    let count = 0;
    for (const ch of text) {
      units += m.advance(ch.codePointAt(0)!);
      count++;
    }
    return (units / m.unitsPerEm) * style.fontSize + count * style.letterSpacing;
  },
  metrics(style) {
    const m = metricsFor(style.fontWeight, style.italic);
    return { ascent: (m.ascender / m.unitsPerEm) * style.fontSize, descent: (-m.descender / m.unitsPerEm) * style.fontSize };
  },
};
