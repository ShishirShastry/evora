import { isFrame, isLayer, isPage, type Document, type FrameNode, type LayerNode, type NodeId } from '../document/schema';
import { getChildIds, getDescendantIds } from '../scene/tree';
import { MAX_COLLECTIONS, MAX_ITEMS, MAX_ITEM_TEXT, collectionsOf, dayOf, guessBindings, itemSlug, linksOf, type SiteBinding, type SiteCollection, type SiteField, type SiteItem, type SiteList } from './collections';

/**
 * A page of the design as a website: its name, and the pages of the site
 * with the frames each one is made from. A site page made from more than one
 * frame shows the frame that suits the width of the visitor's window. The
 * settings are kept on the page of the design (`PageNode.website`, optional),
 * so they travel with the file; a frame that has since been deleted is passed
 * over wherever they are used.
 */

export interface SitePage {
  /** Its address in the site: lower-case letters, digits and hyphens. The first page is the home page, whatever this says. */
  path: string;
  title: string;
  /** What search engines and link previews say about it. Optional: the website's own. */
  description?: string;
  /** The frames it is made from. With several, each is for windows about as wide as it is. */
  frames: NodeId[];
  /** Optional: the collection whose items it is the template of; each item has a page of its own instead of this one. Never the home page. */
  collection?: string;
}

export interface SiteSettings {
  title: string;
  description: string;
  /** The language of its text, as a language tag ("en", "pt-BR"). */
  language: string;
  /** At least one; the first is the home page. */
  pages: SitePage[];
  /** Optional: the website's content (collections.ts), the layers repeated for its items, and what layers show of an item. */
  collections?: SiteCollection[];
  lists?: SiteList[];
  bindings?: SiteBinding[];
}

export const SITE_MAX_PAGES = 200;
const MAX_FRAMES = 20;
const MAX_TITLE = 200;
const MAX_DESCRIPTION = 500;
const MAX_PATH = 60;

/** Addresses the site uses itself. */
const RESERVED = new Set(['index', 'assets', '404']);

/** Text as part of an address: "About us" is about-us. Empty when nothing in it can be. */
export function siteSlug(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_PATH)
    .replace(/^-+|-+$/g, '');
}

/** An address like the one wanted that no other page has. */
export function freeSitePath(wanted: string, taken: ReadonlySet<string>): string {
  const base = siteSlug(wanted) || 'page';
  let path = base;
  for (let n = 2; RESERVED.has(path) || taken.has(path); n++) path = `${base}-${n}`;
  return path;
}

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');

/** Whether a value is a language tag a page can carry. */
export const isLanguageTag = (value: string): boolean => /^[A-Za-z]{2,8}(-[A-Za-z0-9]{1,8}){0,4}$/.test(value);

/** Website settings from untrusted data; undefined when there are none. Addresses are made valid and unique, and a frame is on one page only. */
export function siteSettingsOf(raw: unknown): SiteSettings | undefined {
  if (!isObject(raw) || !Array.isArray(raw.pages)) return undefined;
  const pages: SitePage[] = [];
  const collections = collectionsOf(raw.collections);
  const paths = new Set<string>();
  const used = new Set<NodeId>();
  for (const item of raw.pages.slice(0, SITE_MAX_PAGES)) {
    if (!isObject(item)) continue;
    const path = freeSitePath(text(item.path, MAX_PATH), paths);
    paths.add(path);
    const frames: NodeId[] = [];
    for (const id of Array.isArray(item.frames) ? item.frames : []) {
      if (typeof id !== 'string' || id === '' || id.length > 200 || used.has(id) || frames.length >= MAX_FRAMES) continue;
      used.add(id);
      frames.push(id);
    }
    const page: SitePage = { path, title: text(item.title, MAX_TITLE), frames };
    const description = text(item.description, MAX_DESCRIPTION);
    if (description) page.description = description;
    if (typeof item.collection === 'string' && collections?.some((collection) => collection.id === item.collection)) page.collection = item.collection;
    pages.push(page);
  }
  if (pages.length === 0) return undefined;
  const language = text(raw.language, 40);
  return { title: text(raw.title, MAX_TITLE), description: text(raw.description, MAX_DESCRIPTION), language: isLanguageTag(language) ? language : 'en', pages, ...(collections ? { collections, ...linksOf(raw.lists, raw.bindings, collections) } : {}) };
}

/** The frames of a page of the design that a website can be made from: those laid out on it, in sections or not, that show. */
export function siteFrames(doc: Document, pageId: NodeId): FrameNode[] {
  const out: FrameNode[] = [];
  const visit = (parentId: NodeId): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!isLayer(node) || !node.visible || !isFrame(node)) continue;
      if (node.kind === 'SECTION') visit(id);
      else if (node.kind !== 'COMPONENT_SET' && node.width > 0 && node.height > 0) out.push(node);
    }
  };
  visit(pageId);
  return out;
}

const SCREEN_WORD = /(?:^|[\s\-–—/_.,(|]+)(?:desktop|laptop|tablet|mobile|phone|ipad|iphone|android)\)?(?:[\s\-–—_]*\(?\d{3,4}(?:\s*px)?\)?)?\s*$/i;

/** A frame's name without the kind of screen it ends with: "About – Mobile" is About. A name that is only that is empty. */
export function pageStem(name: string): string {
  return name.trim().replace(SCREEN_WORD, '').trim();
}

/** Top to bottom, then left to right, by where frames are on the design's page: the order they are read in. */
function readingOrder(doc: Document, frames: readonly FrameNode[]): FrameNode[] {
  const place = (node: LayerNode): { x: number; y: number } => {
    let x = node.x;
    let y = node.y;
    for (let parent = doc.nodes[node.parentId]; isLayer(parent); parent = doc.nodes[parent.parentId]) {
      x += parent.x;
      y += parent.y;
    }
    return { x, y };
  };
  const at = new Map(frames.map((frame) => [frame.id, place(frame)]));
  const rows: FrameNode[][] = [];
  for (const frame of [...frames].sort((a, b) => (at.get(a.id)?.y ?? 0) - (at.get(b.id)?.y ?? 0))) {
    const row = rows[rows.length - 1];
    const first = row?.[0];
    // Frames whose tops are near each other are in one row, even when they were not lined up exactly.
    if (row && first && (at.get(frame.id)?.y ?? 0) - (at.get(first.id)?.y ?? 0) < Math.min(first.height, frame.height) / 2) row.push(frame);
    else rows.push([frame]);
  }
  return rows.flatMap((row) => row.sort((a, b) => (at.get(a.id)?.x ?? 0) - (at.get(b.id)?.x ?? 0)));
}

/** The frames that are only ever opened over another: they are no pages of their own. */
function overlayFrames(doc: Document, pageId: NodeId): Set<NodeId> {
  const opened = new Set<NodeId>();
  const gone = new Set<NodeId>();
  for (const id of getDescendantIds(doc, pageId)) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    for (const reaction of node.reactions) {
      for (const action of reaction.actions) {
        if (!action.destinationId) continue;
        if (action.type === 'OPEN_OVERLAY' || action.type === 'SWAP_OVERLAY') opened.add(action.destinationId);
        else if (action.type === 'NAVIGATE') gone.add(action.destinationId);
      }
    }
  }
  const page = doc.nodes[pageId];
  for (const flow of isPage(page) ? page.flows : []) gone.add(flow.startId);
  return new Set([...opened].filter((id) => !gone.has(id)));
}

/**
 * The website a page of the design makes when nothing has been chosen: a
 * page for each frame, in reading order, starting with where the prototype
 * starts. Frames that are the same screen at different widths ("About –
 * Desktop" and "About – Mobile") are one page.
 */
export function defaultSite(doc: Document, pageId: NodeId): SiteSettings {
  const page = doc.nodes[pageId];
  const overlays = overlayFrames(doc, pageId);
  const frames = readingOrder(doc, siteFrames(doc, pageId).filter((frame) => frame.kind === 'FRAME' && !overlays.has(frame.id)));
  const start = isPage(page) ? page.flows.map((flow) => flow.startId).find((id) => frames.some((frame) => frame.id === id)) : undefined;
  if (start) frames.sort((a, b) => Number(b.id === start) - Number(a.id === start));

  const groups: { stem: string; frames: FrameNode[] }[] = [];
  for (const frame of frames) {
    const stem = pageStem(frame.name).toLowerCase();
    const named = SCREEN_WORD.test(frame.name.trim());
    const group = named ? groups.find((other) => other.stem === stem && other.frames.every((mate) => SCREEN_WORD.test(mate.name.trim()) && Math.round(mate.width) !== Math.round(frame.width))) : undefined;
    if (group) group.frames.push(frame);
    else groups.push({ stem, frames: [frame] });
  }
  const paths = new Set<string>();
  const pages = groups.slice(0, SITE_MAX_PAGES).map((group, index): SitePage => {
    const name = pageStem(group.frames[0]?.name ?? '') || (index === 0 ? 'Home' : (group.frames[0]?.name ?? 'Page'));
    const path = freeSitePath(name, paths);
    paths.add(path);
    return { path, title: name, frames: group.frames.map((frame) => frame.id) };
  });
  return { title: doc.name, description: '', language: 'en', pages: pages.length > 0 ? pages : [{ path: 'home', title: 'Home', frames: [] }] };
}

/** A page's website settings: those kept with it, or the ones it starts with. */
export function siteOf(doc: Document, pageId: NodeId): SiteSettings {
  const page = doc.nodes[pageId];
  return (isPage(page) ? page.website : undefined) ?? defaultSite(doc, pageId);
}

/** The frames of a site page that are still there, narrowest first; of two just as wide, the first. */
export function framesOfSitePage(doc: Document, pageId: NodeId, page: SitePage): FrameNode[] {
  const available = new Map(siteFrames(doc, pageId).map((frame) => [frame.id, frame]));
  const out: FrameNode[] = [];
  for (const id of page.frames) {
    const frame = available.get(id);
    if (frame && !out.some((other) => Math.round(other.width) === Math.round(frame.width))) out.push(frame);
  }
  return out.sort((a, b) => a.width - b.width);
}

/** The file a site page is written as. */
export function sitePageFile(settings: SiteSettings, page: SitePage): string {
  return settings.pages[0] === page ? 'index.html' : `${page.path}.html`;
}

/** The collection a page is the template of the items of; null for a page that is shown itself. */
export function templateOf(settings: SiteSettings, page: SitePage): SiteCollection | null {
  if (!page.collection || settings.pages[0] === page) return null;
  return settings.collections?.find((collection) => collection.id === page.collection) ?? null;
}

const itemFiles = new WeakMap<SiteSettings, Map<string, string>>();

/** The file the page of an item is written as: "blog-first-post.html", or the like where another page has that. */
export function itemFile(settings: SiteSettings, page: SitePage, item: SiteItem): string {
  let files = itemFiles.get(settings);
  if (!files) {
    files = new Map();
    const taken = new Set(settings.pages.filter((other) => !templateOf(settings, other)).map((other) => sitePageFile(settings, other)));
    for (const template of settings.pages) {
      for (const entry of templateOf(settings, template)?.items ?? []) {
        const base = `${template.path}-${entry.slug}`;
        let file = `${base}.html`;
        for (let n = 2; taken.has(file); n++) file = `${base}-${n}.html`;
        taken.add(file);
        files.set(`${template.path}/${entry.id}`, file);
      }
    }
    itemFiles.set(settings, files);
  }
  return files.get(`${page.path}/${item.id}`) ?? `${page.path}-${item.slug}.html`;
}

/** Pages left without a frame are taken out; the last one stays. */
function withoutEmpty(settings: SiteSettings, pages: SitePage[]): SiteSettings {
  const kept = pages.filter((page) => page.frames.length > 0);
  return { ...settings, pages: kept.length > 0 ? kept : [{ ...(pages[0] ?? settings.pages[0] ?? { path: 'home', title: 'Home' }), frames: [] }] };
}

/** Puts a frame on the page with that address, on a new page of its own ('NEW'), or on none (null). */
export function placeFrame(settings: SiteSettings, frame: { id: NodeId; name: string }, to: { path: string } | 'NEW' | null): SiteSettings {
  if (to !== null && to !== 'NEW' && settings.pages.some((page) => page.path === to.path && page.frames.includes(frame.id))) return settings;
  const pages = settings.pages.map((page) => ({ ...page, frames: page.frames.filter((id) => id !== frame.id) }));
  if (to === 'NEW') {
    if (pages.filter((page) => page.frames.length > 0).length >= SITE_MAX_PAGES) return settings;
    const title = pageStem(frame.name) || frame.name.trim() || 'Page';
    pages.push({ path: freeSitePath(title, new Set(pages.map((page) => page.path))), title: title.slice(0, MAX_TITLE), frames: [frame.id] });
  } else if (to !== null) {
    const page = pages.find((other) => other.path === to.path);
    if (!page || page.frames.length >= MAX_FRAMES) return settings;
    page.frames.push(frame.id);
  }
  return withoutEmpty(settings, pages);
}

/** Changes a page's title, address or description. An address that is taken or cannot be one becomes the nearest that can. */
export function changeSitePage(settings: SiteSettings, path: string, change: Partial<Pick<SitePage, 'title' | 'path' | 'description' | 'collection'>>): SiteSettings {
  const taken = new Set(settings.pages.map((page) => page.path).filter((other) => other !== path));
  const pages = settings.pages.map((page) => {
    if (page.path !== path) return page;
    const next: SitePage = { ...page, ...change, path: change.path === undefined ? page.path : freeSitePath(change.path, taken) };
    if (!next.description) delete next.description;
    if (!next.collection) delete next.collection;
    return next;
  });
  return { ...settings, pages };
}

/** Makes a page the home page: the first. */
export function makeHomePage(settings: SiteSettings, path: string): SiteSettings {
  const page = settings.pages.find((other) => other.path === path);
  return page ? { ...settings, pages: [page, ...settings.pages.filter((other) => other !== page)] } : settings;
}

// ---------------------------------------------------------------- content

const withCollections = (settings: SiteSettings, collections: SiteCollection[]): SiteSettings => {
  const { collections: _all, lists, bindings, ...rest } = settings;
  if (collections.length === 0) return { ...rest, pages: rest.pages.map(({ collection: _gone, ...page }) => page) };
  const known = new Set(collections.map((collection) => collection.id));
  const kept = lists?.filter((list) => known.has(list.collection));
  return {
    ...rest,
    pages: rest.pages.map(({ collection, ...page }) => (collection && known.has(collection) ? { ...page, collection } : page)),
    collections,
    ...(kept && kept.length > 0 ? { lists: kept } : {}),
    ...(bindings ? { bindings } : {}),
  };
};

/** Adds a collection with nothing in it. */
export function addCollection(settings: SiteSettings, id: string, name: string): SiteSettings {
  const collections = settings.collections ?? [];
  return collections.length >= MAX_COLLECTIONS ? settings : withCollections(settings, [...collections, { id, name: name.slice(0, MAX_TITLE), items: [] }]);
}

/** Changes a collection, or takes it out (null), and with it the lists and the template it has. */
export function changeCollection(settings: SiteSettings, id: string, change: ((collection: SiteCollection) => SiteCollection) | null): SiteSettings {
  return withCollections(settings, (settings.collections ?? []).flatMap((collection) => (collection.id !== id ? [collection] : change ? [change(collection)] : [])));
}

/** Adds an item, first in the list as the newest. */
export function addItem(collection: SiteCollection, id: string, title: string, date: string): SiteCollection {
  if (collection.items.length >= MAX_ITEMS) return collection;
  return { ...collection, items: [{ id, title, slug: itemSlug(title, new Set(collection.items.map((item) => item.slug))), date: dayOf(date), picture: '', text: '' }, ...collection.items] };
}

/** Changes an item. Its address becomes the nearest free one that can be one, and follows the title for as long as it was made from it. */
export function changeItem(collection: SiteCollection, id: string, change: Partial<Omit<SiteItem, 'id'>>): SiteCollection {
  const taken = new Set(collection.items.filter((item) => item.id !== id).map((item) => item.slug));
  const items = collection.items.map((item) => {
    if (item.id !== id) return item;
    const follows = change.slug === undefined && change.title !== undefined && item.slug === itemSlug(item.title, taken);
    const next = { ...item, ...change };
    return { ...next, title: next.title.slice(0, MAX_TITLE), text: next.text.slice(0, MAX_ITEM_TEXT), date: dayOf(next.date), slug: itemSlug(follows ? next.title : next.slug || next.title, taken) };
  });
  return { ...collection, items };
}

/** Repeats a layer for the items of a collection, or no longer (null), with what the layers in it are named after. */
export function repeatLayer(settings: SiteSettings, doc: Document, layer: NodeId, collection: string | null): SiteSettings {
  const { lists = [], ...rest } = settings;
  const next = [...lists.filter((list) => list.layer !== layer), ...(collection ? [{ layer, collection }] : [])];
  const out = next.length > 0 ? { ...rest, lists: next } : rest;
  return collection ? withGuesses(out, doc, [layer]) : out;
}

/** Makes a page the template of a collection's items, or a page of its own again (null). */
export function setTemplate(settings: SiteSettings, doc: Document, path: string, collection: string | null): SiteSettings {
  const out = changeSitePage(settings, path, { collection: collection ?? undefined });
  return collection ? withGuesses(out, doc, out.pages.find((page) => page.path === path)?.frames ?? []) : out;
}

function withGuesses(settings: SiteSettings, doc: Document, roots: readonly NodeId[]): SiteSettings {
  const bindings = settings.bindings ?? [];
  const added = roots.filter((id) => doc.nodes[id]).flatMap((id) => guessBindings(doc, id)).filter((guess) => !bindings.some((known) => known.layer === guess.layer));
  return added.length > 0 ? { ...settings, bindings: [...bindings, ...added] } : settings;
}

/** What a layer shows of an item; null: what it was designed with. */
export function bindLayer(settings: SiteSettings, layer: NodeId, field: SiteField | null): SiteSettings {
  const { bindings = [], ...rest } = settings;
  const next = [...bindings.filter((binding) => binding.layer !== layer), ...(field ? [{ layer, field }] : [])];
  return next.length > 0 ? { ...rest, bindings: next } : rest;
}
