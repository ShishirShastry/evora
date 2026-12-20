import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addLayer, approximateMeasurer, createDocument, getPages, repairDocument, solidPaint, type Document, type NodeId, type TextNode } from './core';
import { fontAssetExtras, inRanges, parseUnicodeRange } from './core/text/fontAsset';
import {
  cacheStorageFontCache,
  CACHE_STORAGE_NAME,
  cssUrlFor,
  describeGoogleFamily,
  enableGoogleFontSource,
  facesForText,
  fetchGoogleFont,
  googleFamily,
  googleFontsEnabled,
  googleFontStatus,
  loadGoogleFontList,
  memoryFontCache,
  nearestStyle,
  parseFontCss,
  resetGoogleFontState,
  searchGoogleFonts,
  setDefaultFontCache,
  setGoogleFontsEnabled,
  type GoogleFamily,
} from './engine/text/googleFonts';
import { googleFontAssetsFor, resetGoogleFontSync, stylesUsed, uncovered } from './engine/text/googleFontSync';
import { clearFontData, ensureFontEngine, facesFor, registerFontBytes, requestFontData } from './engine/text/fontData';
import { documentFonts, fontFaceDescriptors } from './engine/text/localFonts';
import { exportShaper, prepareExportFonts, subsetFont, svgFontFaces } from './engine/export/fontExport';
import { exportPdf } from './engine/export/pdf';
import { exportSvg } from './engine/export/svg';
import { buildVectorScene } from './engine/export/vector';
import { getRenderBounds } from './engine/render/scene';
import { desktopCsp, GOOGLE_FONTS_ORIGINS } from './persistence/desktopContract';

/**
 * Google Fonts with a mocked network: the bundled list, the CSS API, files
 * fetched once and then read from the cache, embedding in documents, exports,
 * the setting and the Content-Security-Policy. The "downloaded" files are the
 * bundled Inter's woff2 files from node_modules.
 */

// Node-only modules, loaded past the app's type settings (which have no Node types).
const { readFileSync, mkdtempSync, rmSync } = (await import('node:fs' as string)) as {
  readFileSync(path: string): Uint8Array;
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { tmpdir } = (await import('node:os' as string)) as { tmpdir(): string };
const { join } = (await import('node:path' as string)) as { join(...parts: string[]): string };
const { appCsp } = (await import('../server/static' as string)) as { appCsp(host: string | undefined): string };
const { cacheableFontUrl, fontCacheGet, fontCachePut } = (await import('../electron/fontCache' as string)) as {
  cacheableFontUrl(url: unknown): boolean;
  fontCacheGet(dir: string, url: unknown): Promise<Uint8Array | null>;
  fontCachePut(dir: string, url: unknown, bytes: unknown): Promise<void>;
};
const INTER = (script: string): Uint8Array => new Uint8Array(readFileSync(`node_modules/@fontsource/inter/files/inter-${script}-400-normal.woff2`));

const LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
const CYRILLIC = 'U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116';
const FILE = (subset: string): string => `https://fonts.gstatic.com/s/lobster/v30/${subset}.woff2`;

/** A CSS API answer as a current browser gets it: one file per script. */
const lobsterCss = `/* cyrillic */
@font-face {
  font-family: 'Lobster';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(${FILE('cyrillic')}) format('woff2');
  unicode-range: ${CYRILLIC};
}
/* latin */
@font-face {
  font-family: 'Lobster';
  font-style: normal;
  font-weight: 400;
  font-display: swap;
  src: url(${FILE('latin')}) format('woff2');
  unicode-range: ${LATIN};
}
/* evil */
@font-face {
  font-family: 'Lobster';
  src: url(https://evil.example/x.woff2) format('woff2');
}
`;

/** A fake network: answers the CSS API and the files, and counts the requests. */
function network() {
  const requests: string[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    requests.push(url);
    if (url.startsWith('https://fonts.googleapis.com/css2?family=Lobster')) return new Response(lobsterCss, { status: 200 });
    if (url === FILE('latin')) return new Response(INTER('latin').slice().buffer as ArrayBuffer, { status: 200 });
    if (url === FILE('cyrillic')) return new Response(INTER('cyrillic').slice().buffer as ArrayBuffer, { status: 200 });
    return new Response('nope', { status: 404 });
  });
  return { requests, fetch: fetchMock as unknown as typeof fetch };
}

function textDoc(characters: string, props: Partial<TextNode> = {}): { doc: Document; id: NodeId } {
  const doc = createDocument('Google');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const out = addLayer(doc, 'TEXT', pageId, { x: 10, y: 20, characters, fontSize: 32, fontFamily: 'Lobster', fills: [solidPaint({ r: 0, g: 0, b: 1 })], ...props } as never);
  return { doc: out.doc, id: out.id };
}

let families: GoogleFamily[] = [];
beforeAll(async () => {
  families = await loadGoogleFontList();
  await ensureFontEngine();
});
beforeEach(() => {
  resetGoogleFontState();
  resetGoogleFontSync();
  setGoogleFontsEnabled(true);
  setDefaultFontCache(memoryFontCache());
});
afterEach(() => {
  setDefaultFontCache(null);
  resetGoogleFontState();
});

describe('the bundled list', () => {
  it('has every family with its category, styles and axes, without a network', () => {
    expect(families.length).toBeGreaterThan(1500);
    expect(googleFamily('lobster')).toEqual({ family: 'Lobster', category: 'display', styles: [{ weight: 400, italic: false }], axes: [] });
    const flex = googleFamily('Roboto Flex') as GoogleFamily;
    expect(flex.axes.find((axis) => axis.tag === 'wght')).toEqual({ tag: 'wght', min: 100, max: 1000, default: 400 });
    expect(flex.axes.map((axis) => axis.tag)).toContain('GRAD');
    expect(googleFamily('Playfair Display')?.category).toBe('serif');
    expect(describeGoogleFamily(googleFamily('Abel') as GoogleFamily)).toBe('1 style');
    expect(describeGoogleFamily(googleFamily('Roboto') as GoogleFamily)).toBe('Variable · wdth 75–100, wght 100–900');
  });

  it('searches names, those that start with the query first, and filters by category', () => {
    const found = searchGoogleFonts(families, 'robo');
    expect(found[0]?.family.toLowerCase().startsWith('robo')).toBe(true);
    expect(found.some((family) => family.family === 'Roboto Mono')).toBe(true);
    expect(searchGoogleFonts(families, 'roboto', 'monospace').map((family) => family.family)).toEqual(['Roboto Mono']);
    expect(searchGoogleFonts(families, '', 'handwriting').every((family) => family.category === 'handwriting')).toBe(true);
  });
});

describe('the CSS API', () => {
  it('asks for the nearest static style, or a variable family’s whole axes in the API’s order', () => {
    expect(cssUrlFor(googleFamily('Abel') as GoogleFamily, 700, true)).toBe('https://fonts.googleapis.com/css2?family=Abel:wght@400&display=swap');
    expect(cssUrlFor(googleFamily('Roboto') as GoogleFamily, 700, true)).toBe('https://fonts.googleapis.com/css2?family=Roboto:ital,wdth,wght@1,75..100,100..900&display=swap');
    expect(cssUrlFor(googleFamily('Playfair Display') as GoogleFamily, 400, false)).toBe('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400..900&display=swap');
    const flex = cssUrlFor(googleFamily('Roboto Flex') as GoogleFamily, 400, false);
    expect(flex).toMatch(/family=Roboto\+Flex:opsz,slnt,wdth,wght,GRAD,XOPQ,XTRA,YOPQ,YTAS,YTDE,YTFI,YTLC,YTUC@8\.\.144,-10\.\.0,25\.\.151,100\.\.1000,-200\.\.150,/);
    const lato: GoogleFamily = { family: 'Lato', category: 'sans-serif', styles: [100, 300, 400, 700, 900].flatMap((weight) => [{ weight, italic: false }, { weight, italic: true }]), axes: [] };
    expect(nearestStyle(lato, 600, true)).toEqual({ weight: 700, italic: true });
    expect(cssUrlFor(lato, 500, false)).toBe('https://fonts.googleapis.com/css2?family=Lato:ital,wght@0,400&display=swap');
  });

  it('reads the files and scripts of an answer, keeping only fonts.gstatic.com', () => {
    const faces = parseFontCss(lobsterCss);
    expect(faces.map((face) => face.subset)).toEqual(['cyrillic', 'latin']);
    expect(faces[1]).toEqual({ family: 'Lobster', italic: false, weightMin: 400, weightMax: 400, unicodeRange: LATIN, url: FILE('latin'), subset: 'latin' });
    const variable = parseFontCss("/* [12] */\n@font-face { font-family: 'Noto Sans JP'; font-style: italic; font-weight: 100 900; src: url(https://fonts.gstatic.com/s/x/12.woff2) format('woff2'); unicode-range: U+4E??; }");
    expect(variable[0]).toMatchObject({ italic: true, weightMin: 100, weightMax: 900, subset: '12', unicodeRange: 'U+4E??' });
  });

  it('picks the files a text needs, Latin when nothing else is asked for', () => {
    const faces = parseFontCss(lobsterCss);
    expect(facesForText(faces, 'Hello').map((face) => face.subset)).toEqual(['latin']);
    expect(facesForText(faces, 'Привет').map((face) => face.subset)).toEqual(['cyrillic']);
    expect(facesForText(faces, 'Hi Привет').map((face) => face.subset)).toEqual(['cyrillic', 'latin']);
    expect(facesForText(faces, '').map((face) => face.subset)).toEqual(['latin']);
    expect(parseUnicodeRange('U+0000-00FF, U+4??')).toEqual([[0, 255], [0x400, 0x4ff]]);
    expect(inRanges(parseUnicodeRange('U+4??'), 0x41f)).toBe(true);
  });
});

describe('fetching and the cache', () => {
  it('fetches a style once, then reads it from the cache, also offline', async () => {
    const net = network();
    const cache = memoryFontCache();
    const lobster = googleFamily('Lobster') as GoogleFamily;
    const files = await fetchGoogleFont(lobster, 400, false, 'Hello', { fetch: net.fetch, cache });
    expect(files.map((file) => file.subset)).toEqual(['latin']);
    expect(files[0]?.bytes.length).toBe(INTER('latin').length);
    expect(net.requests).toEqual([cssUrlFor(lobster, 400, false), FILE('latin')]);
    expect(cache.size()).toBe(2);
    const again = await fetchGoogleFont(lobster, 400, false, 'Hello', { fetch: net.fetch, cache, online: false });
    expect(again).toHaveLength(1);
    expect(net.requests).toHaveLength(2);
    expect(googleFontStatus('Lobster')).toBeNull();
  });

  it('fetches nothing when turned off or offline, and says the family could not be had', async () => {
    const net = network();
    setGoogleFontsEnabled(false);
    expect(googleFontsEnabled()).toBe(false);
    expect(await fetchGoogleFont(googleFamily('Lobster') as GoogleFamily, 400, false, 'Hi', { fetch: net.fetch, cache: memoryFontCache() })).toEqual([]);
    expect(net.requests).toEqual([]);
    expect(googleFontStatus('Lobster')).toBe('failed');
    setGoogleFontsEnabled(true);
    const failing = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect(await fetchGoogleFont(googleFamily('Lobster') as GoogleFamily, 400, false, 'Hi', { fetch: failing, cache: memoryFontCache() })).toEqual([]);
  });

  it('keeps files in the browser’s Cache Storage', async () => {
    const stores = new Map<string, Map<string, Response>>();
    const fake = {
      open: async (name: string) => {
        const entries = stores.get(name) ?? new Map<string, Response>();
        stores.set(name, entries);
        return {
          match: async (url: string) => entries.get(url)?.clone(),
          put: async (url: string, response: Response) => void entries.set(url, response),
        };
      },
    } as unknown as CacheStorage;
    const cache = cacheStorageFontCache(fake);
    await cache.put(FILE('latin'), new Uint8Array([1, 2, 3]));
    expect([...(stores.get(CACHE_STORAGE_NAME)?.keys() ?? [])]).toEqual([FILE('latin')]);
    expect(await cache.get(FILE('latin'))).toEqual(new Uint8Array([1, 2, 3]));
    expect(await cache.get(FILE('cyrillic'))).toBeNull();
  });

  it('keeps files in the desktop app’s data folder, only for the two Google hosts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'evora-gfonts-'));
    try {
      expect(cacheableFontUrl(FILE('latin'))).toBe(true);
      expect(cacheableFontUrl('https://fonts.gstatic.com.evil.example/x')).toBe(false);
      expect(cacheableFontUrl('http://fonts.gstatic.com/x')).toBe(false);
      await fontCachePut(dir, FILE('latin'), new Uint8Array([4, 5]));
      await fontCachePut(dir, 'https://evil.example/x', new Uint8Array([6]));
      expect(await fontCacheGet(dir, FILE('latin'))).toEqual(new Uint8Array([4, 5]));
      expect(await fontCacheGet(dir, 'https://evil.example/x')).toBeNull();
      expect(await fontCacheGet(dir, FILE('cyrillic'))).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('embedding in documents', () => {
  it('embeds the files a document’s Google fonts need, like uploaded fonts, once', async () => {
    const net = network();
    const saved = new Map<string, { mimeType: string; bytes: ArrayBuffer }>();
    const deps = { fetch: net.fetch, cache: memoryFontCache(), saveAsset: async (hash: string, asset: { mimeType: string; bytes: ArrayBuffer }) => void saved.set(hash, asset) };
    let { doc } = textDoc('Hello');
    doc = addLayer(doc, 'TEXT', (getPages(doc)[0] as { id: NodeId }).id, { characters: 'Plain', fontFamily: 'Inter' } as never).doc;
    expect(stylesUsed(doc).map((use) => use.family).sort()).toEqual(['Inter', 'Lobster']);
    const assets = await googleFontAssetsFor(doc, deps);
    const entries = Object.entries(assets);
    expect(entries).toHaveLength(1);
    const [hash, info] = entries[0] as [string, NonNullable<Document['assets'][string]>];
    expect(info).toEqual({ mimeType: 'font/woff2', width: 1, height: 1, name: 'Lobster-400-latin.woff2', font: { family: 'Lobster', weight: 400, italic: false, unicodeRange: LATIN, source: 'google' } });
    expect(saved.get(hash)?.bytes.byteLength).toBe(INTER('latin').length);
    doc = { ...doc, assets: { ...doc.assets, ...assets } };
    expect(uncovered(doc, stylesUsed(doc).find((use) => use.family === 'Lobster') as never)).toBe('');
    expect(await googleFontAssetsFor(doc, deps)).toEqual({});
    // Cyrillic typed later brings that script's file.
    const node = Object.values(doc.nodes).find((n) => n.type === 'TEXT' && n.fontFamily === 'Lobster') as TextNode;
    doc = { ...doc, nodes: { ...doc.nodes, [node.id]: { ...node, characters: 'Hello Привет' } } };
    const more = await googleFontAssetsFor(doc, deps);
    expect(Object.values(more).map((entry) => entry.name)).toEqual(['Lobster-400-cyrillic.woff2']);
    // The details survive saving and opening the file.
    doc = { ...doc, assets: { ...doc.assets, ...more } };
    const reopened = repairDocument(JSON.parse(JSON.stringify(doc))).doc;
    expect(documentFonts(reopened).map(({ info: entry }) => entry.font)).toEqual(documentFonts(doc).map(({ info: entry }) => entry.font));
  });

  it('leaves families installed here alone, and does nothing when turned off', async () => {
    const net = network();
    const deps = { fetch: net.fetch, cache: memoryFontCache(), saveAsset: async () => {} };
    const { doc } = textDoc('Hello');
    expect(await googleFontAssetsFor(doc, { ...deps, installed: ['Lobster'] })).toEqual({});
    setGoogleFontsEnabled(false);
    expect(await googleFontAssetsFor(doc, deps)).toEqual({});
    expect(net.requests).toEqual([]);
  });

  it('reads and checks the new font details, and gives the browser a weight range and characters', () => {
    expect(fontAssetExtras({ weightMax: 1000, unicodeRange: LATIN, source: 'google' })).toEqual({ weightMax: 1000, unicodeRange: LATIN, source: 'google' });
    expect(fontAssetExtras({ weightMax: 'x', unicodeRange: 'url(evil)', source: 'other' })).toEqual({});
    expect(fontFaceDescriptors({ family: 'Roboto', weight: 100, weightMax: 900, italic: true, unicodeRange: LATIN })).toEqual({ weight: '100 900', style: 'italic', unicodeRange: LATIN });
    expect(fontFaceDescriptors({ family: 'Lobster', weight: 400, italic: false })).toEqual({ weight: '400', style: 'normal' });
  });
});

describe('exports', () => {
  const scene = (doc: Document, id: NodeId) => {
    const bounds = getRenderBounds(doc, id);
    return { bounds, vectors: buildVectorScene(doc, [id], { measurer: approximateMeasurer, origin: { x: bounds.x, y: bounds.y } }) };
  };

  it('embeds a Google font from the document in PDF and SVG, on a computer that never downloaded it', async () => {
    const net = network();
    let { doc, id } = textDoc('Hello');
    const saved = new Map<string, ArrayBuffer>();
    const assets = await googleFontAssetsFor(doc, { fetch: net.fetch, cache: memoryFontCache(), saveAsset: async (hash, asset) => void saved.set(hash, asset.bytes) });
    doc = { ...doc, assets: { ...doc.assets, ...assets } };
    // Another computer: no cache, no network; the faces come from the file (as registerEmbeddedFonts does).
    clearFontData();
    for (const { hash, info } of documentFonts(doc)) registerFontBytes(info.font?.family as string, info.font?.weight as number, info.font?.italic === true, new Uint8Array(saved.get(hash) as ArrayBuffer));
    expect(facesFor('Lobster', 400, false)).toHaveLength(1);
    const { bounds, vectors } = scene(doc, id);
    const pdf = new TextDecoder('latin1').decode((await exportPdf([{ width: bounds.width, height: bounds.height, scene: vectors }], { shape: exportShaper, subset: (f, g, n) => subsetFont(f, g, n) })).bytes);
    expect(pdf).toContain('/FontFile2');
    expect(pdf).toMatch(/\/BaseFont \/[A-Z]{6}\+Lobster/);
    const svg = exportSvg(vectors, { width: bounds.width, height: bounds.height, textMode: 'EMBED', shape: exportShaper, fontFaces: svgFontFaces }).svg;
    expect(svg).toContain('@font-face{font-family:"Lobster"');
  });

  it('finds a Google font that is not embedded for an export, from the cache or the network', async () => {
    const net = network();
    vi.stubGlobal('fetch', net.fetch);
    try {
      clearFontData();
      enableGoogleFontSource();
      const { doc, id } = textDoc('Hello');
      await prepareExportFonts(doc, [id]);
      expect(facesFor('Lobster', 400, false)).toHaveLength(1);
      expect(net.requests).toContain(FILE('latin'));
      clearFontData();
      setGoogleFontsEnabled(false);
      await requestFontData('Lobster', 400, false);
      expect(facesFor('Lobster', 400, false)).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('the Content-Security-Policy', () => {
  const directive = (csp: string, name: string): string[] => (csp.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${name} `)) ?? '').split(' ').slice(1);

  it('allows exactly the two Google Fonts hosts, for styles, fonts and fetching, in the browser and the desktop app', () => {
    for (const csp of [appCsp('localhost:8787'), desktopCsp(null), desktopCsp('http://10.0.0.5:8787')]) {
      for (const name of ['style-src', 'font-src', 'connect-src']) {
        const sources = directive(csp, name);
        expect(sources).toContain('https://fonts.googleapis.com');
        expect(sources).toContain('https://fonts.gstatic.com');
        expect(sources.filter((source) => /google|gstatic|\*/.test(source))).toEqual([...GOOGLE_FONTS_ORIGINS]);
      }
      for (const name of ['script-src', 'img-src', 'frame-src', 'default-src']) expect(directive(csp, name).join(' ')).not.toMatch(/google|gstatic/);
    }
  });
});

describe('the font picker', () => {
  it('offers Google Fonts after the file’s and the machine’s fonts, filtered by category', async () => {
    const { fontChoices } = await import('./ui/panels/FontPicker');
    const choices = fontChoices(['Lobster'], 'lob', { families });
    expect(choices[0]).toEqual({ family: 'Lobster', group: 'file' });
    expect(choices.slice(1).every((choice) => choice.group === 'google')).toBe(true);
    expect(choices.some((choice) => choice.family === 'Lobster Two')).toBe(true);
    const mono = fontChoices([], 'roboto', { families, category: 'monospace' });
    expect(mono.filter((choice) => choice.group === 'google').map((choice) => choice.family)).toEqual(['Roboto Mono']);
    expect(fontChoices([], 'lobster').every((choice) => choice.group !== 'google')).toBe(true);
  });
});
