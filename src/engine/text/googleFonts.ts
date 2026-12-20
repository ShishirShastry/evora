import { inRanges, parseUnicodeRange } from '../../core/text/fontAsset';
import { addFontSource, registerFontBytes } from './fontData';

/**
 * Google Fonts: the bundled list of families (so search works without a
 * network), the CSS API that names a style's files, the files themselves
 * (fetched on demand from fonts.gstatic.com and kept in a cache for offline
 * use: the desktop app's data folder, the browser's Cache Storage), and the
 * setting that turns all of it off. Only https://fonts.googleapis.com and
 * https://fonts.gstatic.com are ever contacted; the app's Content-Security-
 * Policy allows exactly those two. Files used in a document are embedded in
 * it like uploaded fonts (src/engine/text/googleFontSync.ts).
 */

export const GOOGLE_FONTS_CSS_ORIGIN = 'https://fonts.googleapis.com';
export const GOOGLE_FONTS_FILE_ORIGIN = 'https://fonts.gstatic.com';

export type GoogleCategory = 'sans-serif' | 'serif' | 'display' | 'handwriting' | 'monospace';

export const GOOGLE_CATEGORIES: readonly { id: GoogleCategory; label: string }[] = [
  { id: 'sans-serif', label: 'Sans serif' },
  { id: 'serif', label: 'Serif' },
  { id: 'display', label: 'Display' },
  { id: 'handwriting', label: 'Handwriting' },
  { id: 'monospace', label: 'Monospace' },
];

export interface GoogleAxis {
  tag: string;
  min: number;
  max: number;
  default: number;
}

export interface GoogleStyle {
  weight: number;
  italic: boolean;
}

export interface GoogleFamily {
  family: string;
  category: GoogleCategory;
  /** The static styles (weights and italics) the family comes in. */
  styles: GoogleStyle[];
  /** Variable axes; empty for a static family. `ital` is listed when italics are an axis. */
  axes: GoogleAxis[];
}

const CATEGORY_CODES: Record<string, GoogleCategory> = { s: 'sans-serif', e: 'serif', d: 'display', h: 'handwriting', m: 'monospace' };

/** Reads the bundled list (googleFontsList.json, written by scripts/google-fonts-list.mjs). */
export function parseGoogleFontList(data: { families?: unknown }): GoogleFamily[] {
  const out: GoogleFamily[] = [];
  if (!Array.isArray(data.families)) return out;
  for (const entry of data.families) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string') continue;
    const [family, code, styles, axes] = entry as [string, string, string, string];
    out.push({
      family,
      category: CATEGORY_CODES[code] ?? 'sans-serif',
      styles: String(styles ?? '')
        .split(',')
        .filter(Boolean)
        .map((token) => ({ weight: parseInt(token, 10) * 100, italic: token.endsWith('i') })),
      axes: String(axes ?? '')
        .split(' ')
        .filter(Boolean)
        .map((token) => {
          const [tag, min, max, value] = token.split(':');
          return { tag: tag as string, min: Number(min), max: Number(max), default: Number(value) };
        }),
    });
  }
  return out;
}

let list: GoogleFamily[] | null = null;
let byName = new Map<string, GoogleFamily>();
let listLoading: Promise<GoogleFamily[]> | null = null;
const key = (family: string): string => family.trim().toLowerCase();

/** Uses this list in place of the bundled one (tests). */
export function setGoogleFontList(families: GoogleFamily[] | null): void {
  list = families;
  byName = new Map((families ?? []).map((family) => [key(family.family), family]));
  listLoading = families ? Promise.resolve(families) : null;
  changed();
}

/** The bundled list, once loaded; null before. */
export function googleFontList(): GoogleFamily[] | null {
  return list;
}

/** Loads the bundled list (a separate chunk, about 80 KB). Never needs a network. */
export function loadGoogleFontList(): Promise<GoogleFamily[]> {
  listLoading ??= import('./googleFontsList.json')
    .then((module) => {
      const families = parseGoogleFontList((module as { default?: { families?: unknown } }).default ?? (module as { families?: unknown }));
      setGoogleFontList(families);
      return families;
    })
    .catch(() => []);
  return listLoading;
}

/** A Google family by name (any case), once the list is loaded. */
export function googleFamily(name: string): GoogleFamily | null {
  return byName.get(key(name)) ?? null;
}

/** Families matching a search (name contains the query; names that start with it first), optionally of one category. */
export function searchGoogleFonts(families: readonly GoogleFamily[], query: string, category: GoogleCategory | null = null): GoogleFamily[] {
  const q = query.trim().toLowerCase();
  const matches = families.filter((family) => (!category || family.category === category) && (!q || family.family.toLowerCase().includes(q)));
  if (!q) return matches;
  const starts = matches.filter((family) => family.family.toLowerCase().startsWith(q));
  return [...starts, ...matches.filter((family) => !family.family.toLowerCase().startsWith(q))];
}

/** A short description: "Variable · wght 100–900, wdth 75–100" or "12 styles". */
export function describeGoogleFamily(family: GoogleFamily): string {
  const axes = family.axes.filter((axis) => axis.tag !== 'ital');
  if (axes.length > 0) return `Variable · ${axes.map((axis) => `${axis.tag} ${axis.min}–${axis.max}`).join(', ')}`;
  return family.styles.length === 1 ? '1 style' : `${family.styles.length} styles`;
}

// ------------------------------------------------------------------ the setting

const SETTING_KEY = 'evora:google-fonts';
const listeners = new Set<() => void>();
let enabledOverride: boolean | null = null;

function changed(): void {
  for (const listener of listeners) listener();
}

/** Calls back when the setting, the list or a family's download state changes. */
export function onGoogleFontsChange(callback: () => void): () => void {
  listeners.add(callback);
  return () => listeners.delete(callback);
}

function storage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** Whether Google Fonts are offered and fetched (on unless turned off on this device). */
export function googleFontsEnabled(): boolean {
  if (enabledOverride !== null) return enabledOverride;
  try {
    const raw = storage()?.getItem(SETTING_KEY);
    return raw ? (JSON.parse(raw) as { enabled?: unknown }).enabled !== false : true;
  } catch {
    return true;
  }
}

/** Turns Google Fonts on or off on this device. Off: no section in the font picker and nothing fetched; fonts already embedded in files still work. */
export function setGoogleFontsEnabled(enabled: boolean): void {
  enabledOverride = enabled;
  try {
    storage()?.setItem(SETTING_KEY, JSON.stringify({ enabled }));
  } catch {
    // Kept for this session only.
  }
  changed();
}

// ------------------------------------------------------------------ the CSS API

/** The family's style nearest a weight and slant (italic falls back to upright when the family has none). */
export function nearestStyle(family: GoogleFamily, weight: number, italic: boolean): GoogleStyle {
  const wght = family.axes.find((axis) => axis.tag === 'wght');
  const hasItalic = family.styles.some((style) => style.italic) || family.axes.some((axis) => axis.tag === 'ital' && axis.max >= 1);
  const wantItalic = italic && hasItalic;
  if (wght) return { weight: Math.min(wght.max, Math.max(wght.min, weight)), italic: wantItalic };
  const pool = family.styles.filter((style) => style.italic === wantItalic);
  const styles = pool.length > 0 ? pool : family.styles;
  let best = styles[0] ?? { weight: 400, italic: false };
  for (const style of styles) if (Math.abs(style.weight - weight) < Math.abs(best.weight - weight)) best = style;
  return { weight: best.weight, italic: best.italic };
}

/** Axis tags in the order the CSS API wants them: lowercase tags first, then uppercase, each alphabetical. */
function axisOrder(a: string, b: string): number {
  const upperA = a !== a.toLowerCase();
  const upperB = b !== b.toLowerCase();
  if (upperA !== upperB) return upperA ? 1 : -1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The CSS API address for one style of a family. A variable family is asked
 * for its whole range on every axis (so one file serves every weight and the
 * axes can be set per layer); a static family for the nearest style.
 */
export function cssUrlFor(family: GoogleFamily, weight: number, italic: boolean): string {
  const style = nearestStyle(family, weight, italic);
  const name = encodeURIComponent(family.family).replace(/%20/g, '+');
  const axes = family.axes.filter((axis) => axis.tag !== 'ital');
  const hasItalic = family.styles.some((s) => s.italic) || family.axes.some((axis) => axis.tag === 'ital');
  const tags: string[] = [];
  const values: string[] = [];
  if (hasItalic) {
    tags.push('ital');
    values.push(style.italic ? '1' : '0');
  }
  if (axes.length > 0) {
    for (const axis of [...axes].sort((a, b) => axisOrder(a.tag, b.tag))) {
      tags.push(axis.tag);
      values.push(axis.min === axis.max ? String(axis.min) : `${axis.min}..${axis.max}`);
    }
  } else {
    tags.push('wght');
    values.push(String(style.weight));
  }
  // `ital` sorts among the lowercase tags.
  const order = tags.map((tag, i) => ({ tag, value: values[i] as string })).sort((a, b) => axisOrder(a.tag, b.tag));
  return `${GOOGLE_FONTS_CSS_ORIGIN}/css2?family=${name}:${order.map((o) => o.tag).join(',')}@${order.map((o) => o.value).join(',')}&display=swap`;
}

/** One @font-face of a CSS API answer. */
export interface CssFace {
  family: string;
  italic: boolean;
  weightMin: number;
  weightMax: number;
  unicodeRange: string | null;
  url: string;
  /** The script the file is for ("latin", "cyrillic"…), from the comment before it; null when unnamed. */
  subset: string | null;
}

/** Reads the @font-face rules of a CSS API answer. Only files on fonts.gstatic.com are kept. */
export function parseFontCss(css: string): CssFace[] {
  const out: CssFace[] = [];
  const rule = /(?:\/\*\s*([^*]*?)\s*\*\/\s*)?@font-face\s*\{([^}]*)\}/g;
  for (let match = rule.exec(css); match; match = rule.exec(css)) {
    const body = match[2] as string;
    const prop = (name: string): string | null => new RegExp(`(?:^|;)\\s*${name}\\s*:\\s*([^;]+)`, 'i').exec(body)?.[1]?.trim() ?? null;
    const url = /url\(\s*['"]?([^'")]+)['"]?\s*\)/.exec(prop('src') ?? '')?.[1];
    const family = prop('font-family')?.replace(/^['"]|['"]$/g, '');
    if (!url || !family || !url.startsWith(`${GOOGLE_FONTS_FILE_ORIGIN}/`)) continue;
    const weights = (prop('font-weight') ?? '400').split(/\s+/).map(Number).filter(Number.isFinite);
    out.push({
      family,
      italic: /italic|oblique/i.test(prop('font-style') ?? ''),
      weightMin: weights[0] ?? 400,
      weightMax: weights[1] ?? weights[0] ?? 400,
      unicodeRange: prop('unicode-range'),
      url,
      subset: match[1] ? match[1].replace(/^\[|\]$/g, '') : null,
    });
  }
  return out;
}

/** The files a text needs: those whose characters it uses; with no such text, the Latin file (or the first). */
export function facesForText(faces: readonly CssFace[], text: string): CssFace[] {
  const codes = [...new Set([...text].map((char) => char.codePointAt(0) as number))].filter((code) => code > 32 && code !== 0xa0);
  const picked = faces.filter((face) => !face.unicodeRange || codes.some((code) => inRanges(parseUnicodeRange(face.unicodeRange as string), code)));
  if (picked.length > 0) return picked;
  const latin = faces.find((face) => face.subset === 'latin');
  return latin ? [latin] : faces.slice(0, 1);
}

// ------------------------------------------------------------------ the cache

/** Where downloaded CSS and font files are kept for offline use, by their address. */
export interface FontFileCache {
  get(url: string): Promise<Uint8Array | null>;
  put(url: string, bytes: Uint8Array): Promise<void>;
}

/** A cache in memory (tests, and in front of the slower ones). */
export function memoryFontCache(): FontFileCache & { size(): number } {
  const entries = new Map<string, Uint8Array>();
  return {
    get: async (url) => entries.get(url) ?? null,
    put: async (url, bytes) => {
      entries.set(url, bytes);
    },
    size: () => entries.size,
  };
}

export const CACHE_STORAGE_NAME = 'evora-google-fonts-v1';

/** The browser's Cache Storage. */
export function cacheStorageFontCache(storageApi: CacheStorage): FontFileCache {
  const open = (): Promise<Cache> => storageApi.open(CACHE_STORAGE_NAME);
  return {
    async get(url) {
      try {
        const response = await (await open()).match(url);
        return response ? new Uint8Array(await response.arrayBuffer()) : null;
      } catch {
        return null;
      }
    },
    async put(url, bytes) {
      try {
        await (await open()).put(url, new Response(bytes.slice().buffer as ArrayBuffer, { headers: { 'Content-Type': 'application/octet-stream' } }));
      } catch {
        // A full or unavailable cache only means the file is fetched again next time.
      }
    },
  };
}

/** What the desktop app's bridge offers for the cache (src/persistence/desktopContract.ts). */
interface DesktopFontCacheBridge {
  fontCacheGet?(url: string): Promise<Uint8Array | null>;
  fontCachePut?(url: string, bytes: Uint8Array): Promise<void>;
}

/** The desktop app's cache, in its user-data folder (electron/fontCache.ts). */
export function desktopFontCache(bridge: Required<DesktopFontCacheBridge>): FontFileCache {
  return {
    get: async (url) => {
      try {
        const bytes = await bridge.fontCacheGet(url);
        return bytes ? new Uint8Array(bytes) : null;
      } catch {
        return null;
      }
    },
    put: async (url, bytes) => {
      try {
        await bridge.fontCachePut(url, bytes);
      } catch {
        // Fetched again next time.
      }
    },
  };
}

/** A memory cache in front of another. */
function layered(slow: FontFileCache): FontFileCache {
  const fast = memoryFontCache();
  return {
    async get(url) {
      const hit = await fast.get(url);
      if (hit) return hit;
      const bytes = await slow.get(url);
      if (bytes) await fast.put(url, bytes);
      return bytes;
    },
    async put(url, bytes) {
      await fast.put(url, bytes);
      await slow.put(url, bytes);
    },
  };
}

let defaultCache: FontFileCache | null = null;

/** The cache for this app: the desktop app's folder, else Cache Storage, else memory only. */
export function defaultFontCache(): FontFileCache {
  if (defaultCache) return defaultCache;
  const bridge = typeof window !== 'undefined' ? (window as unknown as { evoraDesktop?: DesktopFontCacheBridge }).evoraDesktop : undefined;
  if (bridge?.fontCacheGet && bridge.fontCachePut) defaultCache = layered(desktopFontCache(bridge as Required<DesktopFontCacheBridge>));
  else if (typeof caches !== 'undefined') defaultCache = layered(cacheStorageFontCache(caches));
  else defaultCache = memoryFontCache();
  return defaultCache;
}

/** Uses this cache in place of the default (tests). */
export function setDefaultFontCache(cache: FontFileCache | null): void {
  defaultCache = cache;
}

// ------------------------------------------------------------------ fetching

/** The most a CSS answer or font file may weigh. */
const MAX_BYTES = 32 * 1024 * 1024;

/** A downloaded (or cached) file of a style. */
export interface GoogleFontFile extends CssFace {
  bytes: Uint8Array;
}

export interface FetchOptions {
  fetch?: typeof fetch;
  cache?: FontFileCache;
  /** Whether the network may be used (false: the cache only). Default: the setting. */
  online?: boolean;
}

async function download(url: string, options: FetchOptions): Promise<Uint8Array | null> {
  const cache = options.cache ?? defaultFontCache();
  const cached = await cache.get(url);
  if (cached) return cached;
  const online = options.online ?? googleFontsEnabled();
  if (!online || !(url.startsWith(`${GOOGLE_FONTS_CSS_ORIGIN}/`) || url.startsWith(`${GOOGLE_FONTS_FILE_ORIGIN}/`))) return null;
  const doFetch = options.fetch ?? (typeof fetch === 'function' ? fetch : null);
  if (!doFetch) return null;
  try {
    const response = await doFetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
    if (!response.ok) return null;
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return null;
    await cache.put(url, bytes);
    return bytes;
  } catch {
    return null;
  }
}

const status = new Map<string, 'loading' | 'failed'>();

/** Whether a family is being downloaded, or the last attempt failed (offline and not cached). */
export function googleFontStatus(family: string): 'loading' | 'failed' | null {
  return status.get(key(family)) ?? null;
}

/**
 * The files of one style of a family that a text needs (see `facesForText`),
 * from the cache or else the network. Empty when they cannot be had (offline
 * and not cached, or turned off). Never rejects.
 */
export async function fetchGoogleFont(family: GoogleFamily, weight: number, italic: boolean, text: string, options: FetchOptions = {}): Promise<GoogleFontFile[]> {
  const name = key(family.family);
  if (status.get(name) !== 'loading') {
    status.set(name, 'loading');
    changed();
  }
  const out: GoogleFontFile[] = [];
  try {
    const css = await download(cssUrlFor(family, weight, italic), options);
    if (css) {
      const faces = parseFontCss(new TextDecoder().decode(css)).filter((face) => key(face.family) === name);
      for (const face of facesForText(faces, text)) {
        const bytes = await download(face.url, options);
        if (bytes) out.push({ ...face, family: family.family, bytes });
      }
    }
  } finally {
    if (out.length > 0) status.delete(name);
    else status.set(name, 'failed');
    changed();
  }
  return out;
}

/** Forgets download states (tests). */
export function resetGoogleFontState(): void {
  status.clear();
  enabledOverride = null;
}

let sourceAdded = false;

/**
 * Lets exports and outlined text find Google families that are not embedded
 * in the open file (`requestFontData`): their Latin files from the cache or
 * the network.
 */
export function enableGoogleFontSource(options: FetchOptions = {}): void {
  if (sourceAdded) return;
  sourceAdded = true;
  addFontSource(async (familyName, weight, italic) => {
    if (!googleFontsEnabled() && options.online !== true) return false;
    await loadGoogleFontList();
    const family = googleFamily(familyName);
    if (!family) return false;
    const files = await fetchGoogleFont(family, weight, italic, '', options);
    for (const file of files) registerFontBytes(family.family, file.weightMin, file.italic, file.bytes);
    return files.length > 0;
  });
}
