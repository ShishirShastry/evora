import { fontFileFace, sha256Hex, type AssetInfo, type Document } from '../../core';
import { registerFontBytes } from './fontData';
import { isFontAvailable } from './measure';

/** Where asset bytes are kept: the application's document storage satisfies this. */
interface AssetStore {
  loadAsset(hash: string): Promise<{ mimeType: string; bytes: ArrayBuffer } | null | undefined>;
  saveAsset(hash: string, asset: { mimeType: string; bytes: ArrayBuffer }): Promise<void>;
}

/**
 * Fonts beyond the bundled one: the fonts installed on this computer, read
 * with the Local Font Access API (Chromium and the desktop app, after the
 * user allows it), and font files embedded in a document, which travel with
 * the file and are registered with the browser when it is opened.
 */

let installed: string[] | null = null;
const listeners = new Set<() => void>();

/** The installed families found so far, or null before they were asked for. */
export function installedFonts(): string[] | null {
  return installed;
}

/** Calls back when the list of installed fonts or embedded faces changes. Returns a function that stops it. */
export function onFontListChange(callback: () => void): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

/** Whether this browser can list installed fonts. */
export function canListInstalledFonts(): boolean {
  return typeof window !== 'undefined' && 'queryLocalFonts' in window;
}

/** The families of a list of font records, without duplicates, sorted. */
export function familiesOf(records: readonly { family: string }[]): string[] {
  return [...new Set(records.map((record) => record.family).filter((family) => family.trim() !== ''))].sort((a, b) => a.localeCompare(b));
}

/**
 * Asks for the installed fonts. Needs a user gesture the first time (the
 * browser asks for permission). Resolves to the families, or to an empty
 * list when the API is missing or permission is refused.
 */
export async function loadInstalledFonts(): Promise<string[]> {
  if (!canListInstalledFonts()) return [];
  try {
    const query = (window as unknown as { queryLocalFonts: () => Promise<{ family: string }[]> }).queryLocalFonts;
    installed = familiesOf(await query());
  } catch {
    installed = [];
  }
  for (const listener of listeners) listener();
  return installed;
}

const registered = new Set<string>();
const iconFaces = new Map<string, FontFace>();
const embeddedFamilies = new Set<string>();

/** Families provided by font files embedded in open documents. */
export function embeddedFontFamilies(): ReadonlySet<string> {
  return embeddedFamilies;
}

/** The font assets of a document. */
export function documentFonts(doc: Pick<Document, 'assets'>): { hash: string; info: AssetInfo }[] {
  return Object.entries(doc.assets)
    .filter(([, info]) => info.font)
    .map(([hash, info]) => ({ hash, info }));
}

/**
 * Registers the font files embedded in a document with the browser. Each is
 * added to the document's font set before it loads, so the set announces it
 * when it is ready and text is measured again.
 */
export async function registerEmbeddedFonts(doc: Pick<Document, 'assets'>, storage: Pick<AssetStore, 'loadAsset'>): Promise<void> {
  // (A worker has a font set of its own.)
  const fonts = typeof document === 'undefined' ? (globalThis as { fonts?: FontFaceSet }).fonts : document.fonts;
  if (typeof FontFace === 'undefined' || !fonts) return;
  for (const { hash, info } of documentFonts(doc)) {
    if (!info.font) continue;
    const icons = iconFaces.get(hash);
    if (icons) {
      // Two files can each have some icons of the same font: those of the file that is open are looked in first.
      fonts.delete(icons);
      fonts.add(icons);
      continue;
    }
    if (registered.has(hash)) continue;
    // The icons of a `.fig` file stand in for a font that is not installed, and never for one that is.
    if (info.font.source === 'figma' && !embeddedFamilies.has(info.font.family) && isFontAvailable(info.font.family)) continue;
    registered.add(hash);
    const asset = await storage.loadAsset(hash);
    if (!asset) continue;
    // The bytes are kept for shaping (OpenType features, variable axes) and for embedding in PDF and SVG.
    registerFontBytes(info.font.family, info.font.weight, info.font.italic, new Uint8Array(asset.bytes.slice(0)));
    const face = new FontFace(info.font.family, asset.bytes, fontFaceDescriptors(info.font));
    fonts.add(face);
    if (info.font.source === 'figma') iconFaces.set(hash, face);
    embeddedFamilies.add(info.font.family);
    try {
      await face.load();
    } catch {
      fonts.delete(face);
      embeddedFamilies.delete(info.font.family);
    }
    for (const listener of listeners) listener();
  }
}

/** The FontFace descriptors of an embedded file: its weight (a range for a variable font), slant and, for a file of one script, its characters. */
export function fontFaceDescriptors(font: NonNullable<AssetInfo['font']>): FontFaceDescriptors {
  const weight = font.weightMax !== undefined && font.weightMax > font.weight ? `${font.weight} ${font.weightMax}` : String(font.weight);
  return { weight, style: font.italic ? 'italic' : 'normal', ...(font.unicodeRange ? { unicodeRange: font.unicodeRange } : {}) };
}

/** Reads a font file the user chose into an asset. Null when it is not a font file. */
export async function importFontFile(storage: Pick<AssetStore, 'saveAsset'>, file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<{ hash: string; info: AssetInfo } | null> {
  const face = fontFileFace(file.name);
  if (!face) return null;
  const bytes = await file.arrayBuffer();
  const hash = await sha256Hex(bytes);
  await storage.saveAsset(hash, { mimeType: face.mimeType, bytes });
  return { hash, info: { mimeType: face.mimeType, width: 1, height: 1, name: file.name, font: { family: face.family, weight: face.weight, italic: face.italic } } };
}
