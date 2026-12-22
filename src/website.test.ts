import { describe, expect, it } from 'vitest';
import {
  approximateMeasurer,
  buildSite,
  changeSitePage,
  createDocument,
  createLayer,
  defaultSite,
  framesOfSitePage,
  makeHomePage,
  parseFileText,
  placeFrame,
  serializeFile,
  siteOf,
  siteSettingsOf,
  siteSlug,
  toFile,
  type Document,
  type LayerNode,
  type NodeId,
  type SiteSettings,
} from './core';
import { siteName, siteUrl } from './collab/sites';
import { sitePreview, type SiteFile } from './engine/export/website';
import { ImageCache } from './engine/images/imageCache';

/** Websites: the pages a design makes, what is written of it, and its preview. How the pages look is tested in a browser (e2e/websites.spec.ts). */

type Props = Record<string, unknown>;

function design(frames: [name: string, props?: Props, children?: [type: string, props: Props][]][]): { doc: Document; pageId: NodeId; ids: Record<string, NodeId> } {
  const empty = createDocument('Studio');
  const pageId = Object.values(empty.nodes).find((node) => node.type === 'PAGE')?.id as NodeId;
  const nodes = { ...empty.nodes };
  const ids: Record<string, NodeId> = {};
  frames.forEach(([name, props, children], i) => {
    const frame = createLayer('FRAME', pageId, `a${i}`, { name, x: i * 1500, y: 0, width: 1440, height: 900, ...props } as never) as LayerNode;
    nodes[frame.id] = frame;
    ids[name] = frame.id;
    (children ?? []).forEach(([type, childProps], j) => {
      const child = createLayer(type as never, frame.id, `a${j}`, childProps as never) as LayerNode;
      nodes[child.id] = child;
      ids[child.name] = child.id;
    });
  });
  return { doc: { ...empty, nodes }, pageId, ids };
}

const NOTHING = { top: 0, right: 0, bottom: 0, left: 0 };
const write = (doc: Document, pageId: NodeId, settings: SiteSettings = defaultSite(doc, pageId)) =>
  buildSite(doc, pageId, settings, { measurer: approximateMeasurer, reach: () => NOTHING, maskedBox: () => ({ x: 0, y: 0, width: 1, height: 1 }) });

describe('the pages of a website', () => {
  it('starts with a page for each frame, screens of one name at different widths together', () => {
    const { doc, pageId, ids } = design([['Home – Desktop'], ['About'], ['Home – Mobile', { width: 390 }], ['About us!', { x: 4000 }]]);
    const site = defaultSite(doc, pageId);
    expect(site).toMatchObject({ title: 'Studio', language: 'en' });
    expect(site.pages).toEqual([
      { path: 'home', title: 'Home', frames: [ids['Home – Desktop'], ids['Home – Mobile']] },
      { path: 'about', title: 'About', frames: [ids.About] },
      { path: 'about-us', title: 'About us!', frames: [ids['About us!']] },
    ]);
    expect(framesOfSitePage(doc, pageId, site.pages[0] as never).map((frame) => frame.width)).toEqual([390, 1440]);
  });

  it('makes addresses that are safe and unique', () => {
    expect(siteSlug('  Über uns / Kontakt ')).toBe('uber-uns-kontakt');
    expect(siteSlug('日本語')).toBe('');
    const settings = siteSettingsOf({ title: 1, language: 'en"><script>', pages: [{ path: '../../etc', frames: ['a', 'a', 7] }, { path: 'ETC', title: 'x', frames: ['a', 'b'] }, { path: 'index' }, 'no'] });
    expect(settings).toEqual({
      title: '',
      description: '',
      language: 'en',
      pages: [
        { path: 'etc', title: '', frames: ['a'] },
        { path: 'etc-2', title: 'x', frames: ['b'] },
        { path: 'index-2', title: '', frames: [] },
      ],
    });
    for (const none of [null, 'x', {}, { pages: [] }, { pages: 'x' }]) expect(siteSettingsOf(none)).toBeUndefined();
  });

  it('moves frames between pages, renames pages and changes the home page', () => {
    const frame = (id: string) => ({ id, name: `Frame ${id}` });
    let site: SiteSettings = { title: 'S', description: '', language: 'en', pages: [{ path: 'one', title: 'One', frames: ['a'] }, { path: 'two', title: 'Two', frames: ['b'] }] };
    expect(placeFrame(site, frame('a'), { path: 'one' })).toBe(site);
    site = placeFrame(site, frame('c'), { path: 'one' });
    expect(site.pages.map((page) => page.frames)).toEqual([['a', 'c'], ['b']]);
    // A page left with no frame goes; the last one stays.
    site = placeFrame(site, frame('b'), { path: 'one' });
    expect(site.pages.map((page) => page.frames)).toEqual([['a', 'c', 'b']]);
    site = placeFrame(site, frame('b'), 'NEW');
    expect(site.pages[1]).toEqual({ path: 'frame-b', title: 'Frame b', frames: ['b'] });
    site = changeSitePage(site, 'frame-b', { path: 'One', title: 'Second' });
    expect(site.pages[1]).toMatchObject({ path: 'one-2', title: 'Second' });
    site = makeHomePage(site, 'one-2');
    expect(site.pages.map((page) => page.path)).toEqual(['one-2', 'one']);
    for (const id of ['a', 'b', 'c']) site = placeFrame(site, frame(id), null);
    expect(site.pages).toHaveLength(1);
    expect(site.pages[0]?.frames).toEqual([]);
  });

  it('is kept with the file, checked when it is read, and passes over deleted frames', () => {
    const { doc, pageId, ids } = design([['Home'], ['About']]);
    const website: SiteSettings = { title: 'Kept', description: 'd', language: 'pt-BR', pages: [{ path: 'home', title: 'H', frames: [ids.Home as string, 'gone'] }] };
    const saved = serializeFile(toFile({ ...doc, nodes: { ...doc.nodes, [pageId]: { ...(doc.nodes[pageId] as object), website } as never } }, { id: 'f', name: 'Studio', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as never));
    const read = parseFileText(saved).file.document;
    expect(siteOf(read, pageId)).toEqual(website);
    expect(framesOfSitePage(read, pageId, website.pages[0] as never)).toHaveLength(1);
    const broken = parseFileText(saved.replace('"pt-BR"', '"<script>"').replace('"path":"home"', '"path":"a/b"')).file.document;
    expect(siteOf(broken, pageId)).toMatchObject({ language: 'en', pages: [{ path: 'a-b' }] });
  });
});

describe('what is written', () => {
  it('escapes everything that comes from the design', () => {
    const evil = `"><script>alert(1)</script>`;
    const { doc, pageId } = design([[evil, {}, [['TEXT', { name: evil, characters: `</p>${evil}&amp;`, x: 0, y: 0, width: 300, height: 40, fontFamily: `Evil"; } body { x: url(//evil)` }], ['RECTANGLE', { name: evil, x: 0, y: 50, width: 10, height: 10 }]]]]);
    const site = write(doc, pageId, { ...defaultSite(doc, pageId), title: evil, description: evil });
    for (const page of site.pages) {
      expect(page.html).not.toContain('<script>alert');
      expect(page.html).toContain('&lt;script&gt;');
    }
    expect(site.css).not.toMatch(/url\(\/\/evil\)[^"]*$/m);
    expect(site.css.match(/font-family: [^\n]*/)?.[0]).toMatch(/^font-family: "[^"\n]*(\\"[^"\n]*)*"/);
  });

  it('says which way right-to-left text goes, and its language', () => {
    const { doc, pageId } = design([['Home', {}, [['TEXT', { name: 'Hi', characters: 'שלום Evora!', language: 'he', x: 0, y: 0, width: 300, height: 40 }]]]]);
    const site = write(doc, pageId, defaultSite(doc, pageId));
    expect(site.css).toContain('direction: rtl');
    expect(site.pages[0]?.html).toMatch(/<p [^>]*lang="he"[^>]*>שלום Evora!</);
  });

  it('links pages and web addresses, and never runs a link', () => {
    const click = (action: object) => ({ reactions: [{ trigger: { type: 'ON_CLICK' }, actions: [action] }] });
    const { doc, pageId, ids } = design([['Home'], ['About']]);
    const child = (name: string, action: object, y: number): LayerNode => createLayer('RECTANGLE', ids.Home as string, `b${y}`, { name, x: 0, y, width: 10, height: 10, ...click(action) } as never) as LayerNode;
    const nodes = { ...doc.nodes };
    const add = (node: LayerNode): void => void (nodes[node.id] = node);
    add(child('page', { type: 'NAVIGATE', destinationId: ids.About }, 0));
    add(child('web', { type: 'OPEN_LINK', expression: 'https://example.com/?a=1&b="2' }, 20));
    add(child('script', { type: 'OPEN_LINK', expression: 'javascript:alert(1)' }, 40));
    add(child('data', { type: 'OPEN_LINK', expression: 'data:text/html,x' }, 60));
    const html = write({ ...doc, nodes }, pageId).pages[0]?.html ?? '';
    expect([...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map((match) => match[1])).toEqual(expect.arrayContaining(['about.html']));
    expect(html).toContain('https://example.com/?a=1&amp;b=');
    expect(html).not.toContain('javascript:');
    expect(html).not.toContain('data:text/html');
  });
});

it('previews a page as one piece that loads and runs nothing', () => {
  const file = (path: string, mimeType: string, body: string): SiteFile => ({ path, mimeType, bytes: new TextEncoder().encode(body) });
  const html =
    '<!doctype html><head><link rel="stylesheet" href="style.css"></head><a class="x" href="about.html" target="_blank">src="assets/a.png"</a><img src="assets/a.png"><img src="assets/none.png"><video class="v" src="assets/b.mp4" poster="assets/a.png"></video><script>go()</script>';
  const out = sitePreview([file('index.html', 'text/html', html), file('style.css', 'text/css', '.x{background:url("assets/a.png")}'), file('assets/a.png', 'image/png', 'A'), file('assets/b.mp4', 'video/mp4', 'B')], 'index.html');
  expect(out).toBe(
    '<!doctype html><head><style>.x{background:url("data:image/png;base64,QQ==")}</style></head><a class="x"  target="_blank">src="assets/a.png"</a><img src="data:image/png;base64,QQ=="><img src="data:,"><video class="v"  poster="data:image/png;base64,QQ=="></video>',
  );
  expect(sitePreview([], 'index.html')).toBe('');
});

it('waits for images that are still loading, and gives up on those that cannot', async () => {
  const cache = new ImageCache(
    async (hash) => (hash === 'gone' ? null : { mimeType: 'image/png', bytes: new ArrayBuffer(1) }),
    async () => ({ image: {} as CanvasImageSource, width: 2, height: 3 }),
  );
  expect(cache.get('here')).toBeNull();
  expect(await cache.whenLoaded('here')).toMatchObject({ width: 2 });
  expect(await cache.whenLoaded('here')).toMatchObject({ width: 2 });
  expect(await cache.whenLoaded('gone')).toBeNull();
});

it('names a website for the server', () => {
  expect(siteName('Ångström & Co.')).toBe('angstrom-co');
  expect(siteName('Hi')).toBe('hi-site');
  expect(siteName('日本')).toBe('my-site');
  expect(siteName(`${'a'.repeat(47)}-b`)).toBe('a'.repeat(47));
  expect(siteUrl('x-y', 'https://evora.example')).toBe('https://evora.example/site/x-y/');
});
