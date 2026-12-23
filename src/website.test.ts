import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  addCollection,
  addItem,
  approximateMeasurer,
  buildSite,
  createComponentSet,
  createInstance,
  DEFAULT_TRANSITION,
  newAction,
  restoreLayout,
  solidPaint,
  changeCollection,
  changeItem,
  changeSitePage,
  createDocument,
  createLayer,
  dateText,
  documentFor,
  isLayer,
  itemFile,
  referencedAssetHashes,
  repeatLayer,
  setTemplate,
  templateOf,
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
  type SiteItem,
  type SiteSettings,
} from './core';
import { motionKeyframes, timingOf } from './core/site/motion';
import { SITE_SCRIPT, SITE_SCRIPT_HASH } from './core/site/script';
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

/** A design with a button that has variants, and a frame with an instance of it. */
function withVariants(change: Props, options: { type?: string; press?: Props; same?: boolean } = {}): { doc: Document; pageId: NodeId; instance: NodeId; rest: NodeId } {
  const { doc: empty, pageId, ids } = design([['Home', { x: 3000 }]]);
  let doc = empty;
  const button = (name: string, y: number, props: Props, label: string): NodeId => {
    const frame = createLayer('FRAME', pageId, `z${y}`, { name, x: 0, y, width: 120, height: 40, fills: [solidPaint({ r: 1, g: 0, b: 0 })], ...props } as never) as LayerNode;
    const child = createLayer('TEXT', frame.id, 'a0', { name: 'Label', characters: label, x: 10, y: 10, width: 60, height: 20 } as never) as LayerNode;
    doc = { ...doc, nodes: { ...doc.nodes, [frame.id]: { ...frame, kind: 'COMPONENT' } as LayerNode, [child.id]: child } };
    return frame.id;
  };
  const rest = button('Button/Rest', 0, {}, 'Buy');
  const hover = button('Button/Hover', 100, change, options.same === false ? 'Buy now' : 'Buy');
  const pressed = options.press ? button('Button/Pressed', 200, options.press, 'Buy') : null;
  const set = createComponentSet(doc, [rest, hover, ...(pressed ? [pressed] : [])]);
  doc = set?.doc as Document;
  const to = (type: string, destinationId: NodeId) => ({ id: type, trigger: { type, delay: 0, key: '' }, actions: [newAction('CHANGE_TO', { destinationId, transition: { ...DEFAULT_TRANSITION, type: (options.type ?? 'SMART_ANIMATE') as never } })] });
  const patch = (id: NodeId, reactions: unknown[]): void => void (doc = { ...doc, nodes: { ...doc.nodes, [id]: { ...(doc.nodes[id] as LayerNode), reactions } as LayerNode } });
  patch(rest, [to('MOUSE_ENTER', hover)]);
  if (pressed) patch(hover, [to('ON_PRESS', pressed)]);
  const made = createInstance(doc, rest, { parentId: ids.Home as NodeId, at: { x: 20, y: 30 } });
  doc = restoreLayout(empty, made?.doc as Document, approximateMeasurer);
  return { doc, pageId, instance: made?.id as NodeId, rest };
}

describe('hovered and pressed', () => {
  it('writes variants built alike as rules, with their transition for those who want motion', () => {
    const { doc, pageId } = withVariants({ fills: [solidPaint({ r: 0, g: 0, b: 1 })], cornerRadius: 8 }, { press: { fills: [solidPaint({ r: 0, g: 1, b: 0 })] } });
    const site = write(doc, pageId, defaultSite(doc, pageId));
    expect(site.pages).toHaveLength(1);
    expect(site.pages[0]?.html.match(/>Buy</g)).toHaveLength(1);
    const name = /\.([\w-]+):hover, \.\1:focus-visible \{\n([^}]*)\}/.exec(site.css);
    expect(name?.[2]).toContain('background-color: #0000ff');
    expect(name?.[2]).toContain('border-radius: 8px');
    const active = new RegExp(`\\.${name?.[1]}:active \\{\\n([^}]*)\\}`).exec(site.css)?.[1];
    expect(active).toContain('background-color: #00ff00');
    expect(active).toContain('border-radius: revert');
    expect(site.css.indexOf(':active')).toBeGreaterThan(site.css.indexOf(':hover'));
    expect(site.css).toMatch(/prefers-reduced-motion: no-preference\) \{\n {2}\.[\w-]+ \{\n {4}transition: all 300ms cubic-bezier\(0, 0, 0.58, 1\)/);
    expect(site.pages[0]?.html).toContain(`class="button ${name?.[1]}"`);
    expect(site.notes).toEqual([]);
  });

  it('writes variants built differently one over the other', () => {
    const { doc, pageId } = withVariants({}, { same: false, type: 'INSTANT' });
    const { pages, css, notes } = write(doc, pageId, defaultSite(doc, pageId));
    const html = pages[0]?.html as string;
    expect(html).toMatch(/class="[\w-]+ states has-hover">[^]*state-rest[^]*>Buy<[^]*state-hover[^]*>Buy now</);
    expect(css).toContain('.has-hover:hover > .state-hover');
    expect(css).not.toContain('--state: ');
    expect(notes).toEqual([]);
  });

  it('leaves out changes that a click makes, and says so', () => {
    const { doc, pageId, rest: instance } = withVariants({});
    const node = doc.nodes[instance] as LayerNode;
    const reactions = node.reactions.map((reaction) => ({ ...reaction, trigger: { ...reaction.trigger, type: 'ON_CLICK' as const } }));
    const site = write({ ...doc, nodes: { ...doc.nodes, [instance]: { ...node, reactions } } }, pageId);
    expect(site.css).not.toContain(':hover');
    expect(site.notes.map((note) => note.layers)).toEqual([['Button']]);
  });
});

describe('the script of a page', () => {
  it('is named by its hash, holds nothing that ends it, and is only there when it is needed', () => {
    expect(SITE_SCRIPT_HASH).toBe(`sha256-${createHash('sha256').update(SITE_SCRIPT).digest('base64')}`);
    expect(SITE_SCRIPT).not.toMatch(/<\/script|<!--/i);
    const { doc, pageId, ids } = design([['Home'], ['About']]);
    const plain = write(doc, pageId).pages[0]?.html ?? '';
    expect(plain).toContain(`content="script-src 'none'; `);
    expect(plain).not.toContain('<script');
    const back = createLayer('RECTANGLE', ids.Home as string, 'a0', { name: 'Back', width: 10, height: 10, reactions: [{ id: 'r', trigger: { type: 'ON_CLICK', delay: 0, key: '' }, actions: [newAction('BACK')] }] } as never) as LayerNode;
    const html = write({ ...doc, nodes: { ...doc.nodes, [back.id]: back } }, pageId).pages[0]?.html ?? '';
    expect(html).toContain(`script-src '${SITE_SCRIPT_HASH}'`);
    expect(html.match(/<script>([^]*?)<\/script>/)?.[1]).toBe(SITE_SCRIPT);
  });
});

describe('animations', () => {
  it('writes springs as points, and two directions that move on their own as steps', () => {
    expect(timingOf({ easing: 'LINEAR' })).toBe('linear');
    expect(timingOf({ easing: 'BOUNCY' })).toMatch(/^linear\(0, [\d., -]+, 1\)$/);
    const node = createLayer('RECTANGLE', 'p', 'a0', { x: 10, y: 20, width: 5, height: 5, rotation: 30 } as never) as LayerNode;
    const track = (property: string, times: number[], easing = 'EASE_OUT') => ({ nodeId: node.id, property, keyframes: times.map((time, i) => ({ time, value: i * 10, easing })) }) as never;
    const motion = { duration: 100, loop: false, trigger: 'ON_LOAD' as const, delay: 0, tracks: [] };
    const of = (...tracks: never[]) => motionKeyframes({ node, fill: null, corners: false }, motion, tracks);
    expect(of(track('x', [0, 50]))).toEqual({ missing: [], animations: [{ property: 'translate', body: expect.stringContaining('50% {\n      translate: 0 0;') }] });
    expect(of(track('x', [0, 50]), track('y', [0, 100])).animations[0]?.body.match(/translate:/g)?.length).toBeGreaterThan(40);
    expect(of(track('rotation', [0, 100])).animations[0]?.body).toContain('rotate: -30deg');
    expect(of(track('fill', [0, 100]), track('cornerRadius', [0, 100])).missing).toEqual(['cornerRadius', 'fill']);
  });
});

describe('content', () => {
  const settings: SiteSettings = { title: 'S', description: '', language: 'en', pages: [{ path: 'home', title: 'Home', frames: ['h'] }, { path: 'blog', title: 'Blog', frames: ['b'] }, { path: 'blog-one', title: 'Taken', frames: ['c'] }] };
  const empty = createDocument('D');

  it('is checked when it is read', () => {
    const read = siteSettingsOf({
      pages: [{ path: 'home', collection: 'a' }, { path: 'blog', collection: 'gone' }, { path: 'news', collection: 'a' }],
      collections: [{ id: 'a', name: 5, items: [{ id: '1', title: '<b>', slug: '../x', date: '2026-02-31', picture: 'javascript:1', text: {} }, { id: '1' }, { id: '2', slug: 'x' }, null] }, { id: 'a' }, 'x'],
      lists: [{ layer: 'l', collection: 'a' }, { layer: 'l', collection: 'a' }, { layer: 'm', collection: 'gone' }, {}],
      bindings: [{ layer: 't', field: 'title' }, { layer: 'u', field: '__proto__' }, { layer: 7, field: 'text' }],
    });
    expect(read).toMatchObject({
      collections: [{ id: 'a', name: '', items: [{ id: '1', title: '<b>', slug: 'x', date: '', picture: '', text: '' }, { id: '2', slug: 'x-2' }] }],
      lists: [{ layer: 'l', collection: 'a' }],
      bindings: [{ layer: 't', field: 'title' }],
    });
    expect(read?.collections).toHaveLength(1);
    expect(read?.pages.map((page) => page.collection)).toEqual(['a', undefined, 'a']);
    // A home page is always shown itself.
    expect(templateOf(read as SiteSettings, read?.pages[0] as never)).toBeNull();
    // Files from before have none of it.
    expect(siteSettingsOf({ pages: [{ path: 'home' }] })).not.toHaveProperty('collections');
  });

  it('is edited, and items get addresses no other page has', () => {
    let site = addCollection(settings, 'a', 'Posts');
    site = changeCollection(site, 'a', (c) => addItem(addItem(c, '1', 'One', '2026-01-02'), '2', 'One', 'yesterday'));
    site = setTemplate(site, empty, 'blog', 'a');
    const [second, first] = site.collections?.[0]?.items as [SiteItem, SiteItem];
    expect([first.slug, second.slug, second.date]).toEqual(['one', 'one-2', '']);
    expect(itemFile(site, site.pages[1] as never, first)).toBe('blog-one-3.html');
    expect(new Set([first, second].map((item) => itemFile(site, site.pages[1] as never, item))).size).toBe(2);
    // The address follows the title until it is changed itself.
    site = changeCollection(site, 'a', (c) => changeItem(c, '1', { title: 'First!' }));
    expect(site.collections?.[0]?.items[1]).toMatchObject({ title: 'First!', slug: 'first' });
    site = changeCollection(site, 'a', (c) => changeItem(changeItem(c, '1', { slug: 'Own one' }), '1', { title: 'Again' }));
    expect(site.collections?.[0]?.items[1]).toMatchObject({ title: 'Again', slug: 'own-one' });
    site = repeatLayer(site, empty, 'l', 'a');
    expect(changeCollection(site, 'a', null)).toEqual(settings);
  });

  it('shows an item in the layers of an instance too, and leaves the design as it was', () => {
    const { doc, pageId, instance } = withVariants({});
    const label = Object.values(doc.nodes).find((node) => node.type === 'TEXT' && node.parentId === instance) as LayerNode;
    const item: SiteItem = { id: '1', title: 'Shown', slug: 'shown', date: '2026-02-03', picture: '', text: '' };
    const next = documentFor(doc, instance, [{ layer: label.id, field: 'title' }], item, 'en', approximateMeasurer);
    expect(next.nodes[label.id]).toMatchObject({ characters: 'Shown' });
    expect(doc.nodes[label.id]).toMatchObject({ characters: 'Buy' });
    expect(dateText('2026-02-03', 'de')).toBe('3. Februar 2026');
    expect(isLayer(next.nodes[pageId])).toBe(false);
  });

  it('keeps its pictures with the file', () => {
    const { doc, pageId } = design([['Home']]);
    const hash = 'ab'.repeat(32);
    const website = siteSettingsOf({ pages: [{ path: 'home' }], collections: [{ id: 'a', items: [{ id: '1', picture: hash }] }] });
    const page = { ...(doc.nodes[pageId] as object), website } as never;
    const assets = { [hash]: { mimeType: 'image/png', width: 1, height: 1, name: 'p.png' } } as never;
    expect(referencedAssetHashes({ ...doc, assets, nodes: { ...doc.nodes, [pageId]: page } })).toEqual([hash]);
  });
});
