import { sha256Hex, type AssetInfo, type Document } from '../../core';
import { inRanges, parseUnicodeRange } from '../../core/text/fontAsset';
import { BUNDLED_FONT_FAMILY } from './fonts';
import { fetchGoogleFont, googleFamily, googleFontsEnabled, loadGoogleFontList, type FetchOptions, type GoogleFontFile } from './googleFonts';

/**
 * Keeps the Google Fonts a document uses embedded in it: for every style of a
 * Google family that its text is set in, the files that hold its characters
 * are fetched (or read from the cache) and added to the document's assets,
 * like an uploaded font. So the file opens the same offline and on other
 * computers, and PDF and SVG exports embed the real font.
 */

/** A style of a family and the characters set in it. */
export interface StyleUse {
  family: string;
  weight: number;
  italic: boolean;
  text: string;
}

/** Every family, weight and slant a document's text is set in, with its characters. */
export function stylesUsed(doc: Pick<Document, 'nodes'>): StyleUse[] {
  const uses = new Map<string, StyleUse & { chars: Set<string>; seen: Set<string> }>();
  const add = (family: string, weight: number, italic: boolean, text: string): void => {
    const id = `${family}|${weight}|${italic}`;
    let use = uses.get(id);
    if (!use) {
      use = { family, weight, italic, text: '', chars: new Set(), seen: new Set() };
      uses.set(id, use);
    }
    // The same words again add nothing: a kit says "Button" ten thousand times.
    if (use.seen.has(text)) return;
    use.seen.add(text);
    for (const char of text + text.toUpperCase() + text.toLowerCase()) if (char !== '\n') use.chars.add(char);
  };
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!node || node.type !== 'TEXT') continue;
    add(node.fontFamily, node.fontWeight, node.italic, node.characters);
    for (const range of node.styleRanges) add(range.fontFamily ?? node.fontFamily, range.fontWeight ?? node.fontWeight, range.italic ?? node.italic, node.characters.slice(range.start, range.end));
  }
  return [...uses.values()].map(({ chars, seen: _, ...use }) => ({ ...use, text: [...chars].join('') }));
}

type FontInfo = NonNullable<AssetInfo['font']>;

/** Whether an embedded face serves a weight and slant. */
function serves(font: FontInfo, weight: number, italic: boolean): boolean {
  if (font.italic !== italic) return false;
  return font.weightMax !== undefined ? weight >= font.weight && weight <= font.weightMax : font.weight === weight;
}

/**
 * The characters of a style that no embedded face of its family covers (null
 * when no face serves the style at all).
 */
export function uncovered(doc: Pick<Document, 'assets'>, use: StyleUse): string | null {
  const faces = Object.values(doc.assets)
    .map((info) => info.font)
    .filter((font): font is FontInfo => !!font && font.family.trim().toLowerCase() === use.family.trim().toLowerCase() && serves(font, use.weight, use.italic));
  if (faces.length === 0) return null;
  if (faces.some((font) => !font.unicodeRange)) return '';
  const ranges = faces.flatMap((font) => parseUnicodeRange(font.unicodeRange as string));
  return [...use.text].filter((char) => {
    const code = char.codePointAt(0) as number;
    return code > 32 && code !== 0xa0 && !inRanges(ranges, code);
  }).join('');
}

/** The asset entry of a downloaded file. */
export function googleFontAsset(file: GoogleFontFile): AssetInfo {
  const extension = /\.(woff2|woff|ttf|otf)(?:$|\?)/i.exec(file.url)?.[1]?.toLowerCase() ?? 'woff2';
  const weight = Math.min(900, Math.max(100, Math.round(file.weightMin / 100) * 100));
  const font: FontInfo = { family: file.family, weight, italic: file.italic };
  if (file.weightMax > file.weightMin) font.weightMax = file.weightMax;
  if (file.unicodeRange) font.unicodeRange = file.unicodeRange;
  // Last, where a file that is opened has it: what is written differently counts as repaired.
  font.source = 'google';
  const style = `${weight}${file.weightMax > file.weightMin ? `-${file.weightMax}` : ''}${file.italic ? 'italic' : ''}`;
  return { mimeType: `font/${extension}`, width: 1, height: 1, name: `${file.family}-${style}${file.subset ? `-${file.subset}` : ''}.${extension}`, font };
}

export interface SyncDeps extends FetchOptions {
  saveAsset(hash: string, asset: { mimeType: string; bytes: ArrayBuffer }): Promise<void>;
  /** Whether the document was closed meanwhile: then the rest is not fetched, and the document not held for it. */
  stopped?(): boolean;
  /** Families installed on this computer: these are left alone. */
  installed?: readonly string[];
}

/** Fetches attempted already (style and missing characters), so a style that cannot be had is not asked for again and again until `resetGoogleFontSync`. */
const attempted = new Set<string>();

/** Forgets the attempts (tests, and after going online). */
export function resetGoogleFontSync(): void {
  attempted.clear();
}

/**
 * The asset entries to add so that every Google family the document uses is
 * embedded for its styles and characters. Saves the files with `saveAsset`.
 * Empty when there is nothing to add, Google Fonts are off, or the files cannot
 * be had (offline and not cached). Never rejects.
 */
export async function googleFontAssetsFor(doc: Pick<Document, 'nodes' | 'assets'>, deps: SyncDeps): Promise<Record<string, AssetInfo>> {
  const out: Record<string, AssetInfo> = {};
  if (!googleFontsEnabled() && deps.online !== true) return out;
  const uses = stylesUsed(doc);
  if (uses.length === 0) return out;
  await loadGoogleFontList();
  const installed = new Set((deps.installed ?? []).map((family) => family.toLowerCase()));
  for (const use of uses) {
    if (deps.stopped?.()) break;
    const family = googleFamily(use.family);
    if (!family || family.family.toLowerCase() === BUNDLED_FONT_FAMILY.toLowerCase() || installed.has(family.family.toLowerCase())) continue;
    const missing = uncovered(doc, use);
    if (missing === '') continue;
    const text = missing ?? use.text;
    const attempt = `${family.family}|${use.weight}|${use.italic}|${text}`;
    if (attempted.has(attempt)) continue;
    attempted.add(attempt);
    try {
      const files = await fetchGoogleFont(family, use.weight, use.italic, text, deps);
      for (const file of files) {
        const hash = await sha256Hex(file.bytes);
        if (doc.assets[hash] || out[hash]) continue;
        const info = googleFontAsset(file);
        await deps.saveAsset(hash, { mimeType: info.mimeType, bytes: file.bytes.slice().buffer as ArrayBuffer });
        out[hash] = info;
      }
    } catch {
      // Asked again after `resetGoogleFontSync` (back online, or the setting turned on).
    }
  }
  return out;
}
