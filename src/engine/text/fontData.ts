import type { Font } from 'fontkit';
import { BUNDLED_FONT_FAMILY } from './fonts';

/**
 * The bytes of fonts, parsed with fontkit, for what the canvas cannot do by
 * itself: OpenType features and variable axes (text is then shaped and drawn
 * glyph by glyph), fonts embedded in PDF and SVG, and text turned into
 * outlines. Faces come from three places: the bundled Inter (its woff2
 * files), fonts embedded in documents, and installed fonts (Local Font
 * Access, once the user has allowed it). fontkit is loaded on first need so
 * it stays out of the first download.
 */

type Fontkit = typeof import('fontkit');

interface Face {
  family: string;
  weight: number;
  italic: boolean;
  bytes: Uint8Array;
  font: Font | null;
  failed: boolean;
  /** Whether the face has a weight axis, so it serves every weight. */
  variable: boolean;
}

let fontkit: Fontkit | null = null;
let fontkitLoading: Promise<Fontkit | null> | null = null;
const faces: Face[] = [];
const listeners = new Set<() => void>();
const requested = new Set<string>();

/** Loads the font parser. Resolves to null where it cannot be loaded. */
export function ensureFontEngine(): Promise<Fontkit | null> {
  if (fontkit) return Promise.resolve(fontkit);
  fontkitLoading ??= import('fontkit')
    .then((module) => {
      fontkit = ((module as unknown as { default?: Fontkit }).default ?? module) as Fontkit;
      if (typeof fontkit.create !== 'function') fontkit = module as Fontkit;
      return fontkit;
    })
    .catch(() => null);
  return fontkitLoading;
}

/** Calls back when faces arrive: text shaped in a stand-in may shape differently now. */
export function onFontDataChange(callback: () => void): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

function changed(): void {
  for (const listener of listeners) listener();
}

const key = (family: string): string => family.trim().toLowerCase();

function parse(face: Face): Font | null {
  if (face.font || face.failed) return face.font;
  if (!fontkit) return null;
  try {
    const created = fontkit.create(face.bytes);
    const font = 'fonts' in created ? ((created as unknown as { fonts: Font[] }).fonts[0] ?? null) : (created as Font);
    face.font = font;
    face.variable = !!font && font.variationAxes.wght !== undefined;
  } catch {
    face.failed = true;
  }
  if (!face.font) face.failed = true;
  return face.font;
}

/**
 * Adds a face. `weight` and `italic` are what the face is used for; a
 * variable font with a weight axis serves every weight.
 */
export function registerFontBytes(family: string, weight: number, italic: boolean, bytes: Uint8Array | ArrayBuffer): void {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (faces.some((face) => key(face.family) === key(family) && face.weight === weight && face.italic === italic && face.bytes.length === data.length)) return;
  const face: Face = { family, weight, italic, bytes: data, font: null, failed: false, variable: false };
  faces.push(face);
  if (fontkit) parse(face);
  changed();
}

/** Forgets every face (tests). */
export function clearFontData(): void {
  faces.length = 0;
  requested.clear();
}

/** The registered faces nearest a family, weight and slant: every file of the nearest face (a font can come in several files by script). */
export function facesFor(family: string, weight: number, italic: boolean): Font[] {
  const wanted = faces.filter((face) => key(face.family) === key(family) && !face.failed);
  if (wanted.length === 0) return [];
  for (const face of wanted) parse(face);
  const usable = wanted.filter((face) => face.font);
  if (usable.length === 0) return [];
  const score = (face: Face): number => (face.italic === italic ? 0 : 10000) + (face.variable ? 0 : Math.abs(face.weight - weight));
  const best = Math.min(...usable.map(score));
  return usable.filter((face) => score(face) === best).map((face) => face.font as Font);
}

/** The face that has the most of a text's characters; null when none is registered (or the parser is not loaded yet). */
export function fontFor(family: string, weight: number, italic: boolean, text: string): Font | null {
  const candidates = facesFor(family, weight, italic);
  if (candidates.length <= 1) return candidates[0] ?? null;
  const codes = [...text].map((char) => char.codePointAt(0) as number).filter((code) => code > 32);
  let best: Font | null = null;
  let bestCount = -1;
  for (const font of candidates) {
    const count = codes.filter((code) => font.hasGlyphForCodePoint(code)).length;
    if (count > bestCount) {
      best = font;
      bestCount = count;
    }
  }
  return best;
}

/** The bundled Inter's woff2 files (Latin and Latin Extended), by "weight-style". */
function bundledFiles(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  try {
    const urls = import.meta.glob('/node_modules/@fontsource/inter/files/inter-latin*-normal.woff2', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
    const italics = import.meta.glob('/node_modules/@fontsource/inter/files/inter-latin*-italic.woff2', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
    for (const [path, url] of Object.entries({ ...urls, ...italics })) {
      const match = /-(\d00)-(normal|italic)\.woff2$/.exec(path);
      if (!match) continue;
      (out[`${match[1]}-${match[2]}`] ??= []).push(url);
    }
  } catch {
    // Outside Vite there is no list of the files.
  }
  return out;
}

let bundled: Record<string, string[]> | null = null;

async function fetchBytes(url: string): Promise<Uint8Array | null> {
  try {
    const response = await fetch(url);
    return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
  } catch {
    return null;
  }
}

/** Reads the faces of an installed family (only when the user has already allowed the installed fonts to be read). */
async function loadInstalled(family: string): Promise<boolean> {
  if (typeof window === 'undefined' || !('queryLocalFonts' in window)) return false;
  try {
    const permission = await navigator.permissions?.query({ name: 'local-fonts' as PermissionName });
    if (permission && permission.state !== 'granted') return false;
    const query = (window as unknown as { queryLocalFonts: () => Promise<{ family: string; style: string; blob(): Promise<Blob> }[]> }).queryLocalFonts;
    const records = (await query()).filter((record) => key(record.family) === key(family));
    for (const record of records) {
      const bytes = new Uint8Array(await (await record.blob()).arrayBuffer());
      const style = record.style.toLowerCase();
      const weight = /thin|hairline/.test(style) ? 100 : /extra ?light|ultra ?light/.test(style) ? 200 : /light/.test(style) ? 300 : /medium/.test(style) ? 500 : /semi ?bold|demi/.test(style) ? 600 : /extra ?bold|ultra ?bold/.test(style) ? 800 : /black|heavy/.test(style) ? 900 : /bold/.test(style) ? 700 : 400;
      registerFontBytes(record.family, weight, /italic|oblique/.test(style), bytes);
    }
    return records.length > 0;
  } catch {
    return false;
  }
}

/**
 * Makes sure the faces for a style are here, fetching the bundled Inter's
 * files or reading an installed font. Never rejects; calls the listeners when
 * something arrived.
 */
export async function requestFontData(family: string, weight: number, italic: boolean): Promise<void> {
  const name = `${key(family)}|${weight}|${italic}`;
  if (requested.has(name)) return;
  requested.add(name);
  const engine = await ensureFontEngine();
  if (!engine) return;
  const read = faces.filter((face) => !face.font && parse(face));
  if (facesFor(family, weight, italic).some((font) => font)) {
    // Here already (embedded, or registered before the parser was loaded).
    const exact = faces.some((face) => key(face.family) === key(family) && face.italic === italic && (face.variable || face.weight === weight));
    if (exact) {
      // Text that asked for one that could not be read yet can be shaped now.
      if (read.length > 0) changed();
      return;
    }
  }
  if (key(family) === key(BUNDLED_FONT_FAMILY)) {
    bundled ??= bundledFiles();
    const nearest = Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
    const urls = bundled[`${nearest}-${italic ? 'italic' : 'normal'}`] ?? [];
    for (const url of urls) {
      const bytes = await fetchBytes(url);
      if (bytes) registerFontBytes(BUNDLED_FONT_FAMILY, nearest, italic, bytes);
    }
    return;
  }
  if (await loadInstalled(family)) return;
  for (const source of sources) if (await source(family, weight, italic).catch(() => false)) return;
}

/** Finds faces elsewhere (Google Fonts): registers them with `registerFontBytes` and resolves to whether it did. */
export type FontSource = (family: string, weight: number, italic: boolean) => Promise<boolean>;
const sources: FontSource[] = [];

/** Adds a place `requestFontData` looks for a family it has no face for, after the installed fonts. */
export function addFontSource(source: FontSource): () => void {
  sources.push(source);
  return () => {
    const index = sources.indexOf(source);
    if (index >= 0) sources.splice(index, 1);
  };
}

/** Loads every face a set of styles needs, then resolves. */
export async function prepareFontData(styles: Iterable<{ fontFamily: string; fontWeight: number; italic: boolean }>): Promise<void> {
  const seen = new Map<string, { fontFamily: string; fontWeight: number; italic: boolean }>();
  for (const style of styles) seen.set(`${style.fontFamily}|${style.fontWeight}|${style.italic}`, style);
  await Promise.all([...seen.values()].map((style) => requestFontData(style.fontFamily, style.fontWeight, style.italic)));
}
