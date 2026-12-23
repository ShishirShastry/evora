import { imagePaint } from '../document/factory';
import { isFrame, isLayer, type Document, type LayerNode, type NodeId } from '../document/schema';
import { restoreLayout } from '../layout/restore';
import { getDescendantIds } from '../scene/tree';
import type { TextMeasurer } from '../text/layout';

/**
 * The content of a website: collections of items (the posts of a blog, the
 * projects of a studio), kept with the website's settings. A page of the
 * site can be the template of a collection's items, which gives each item a
 * page of its own, and a layer in an Auto Layout frame can be repeated for
 * each item. Which layer shows which field is kept beside them, by layer.
 *
 * Everything here is read from files anyone may have made: `collectionsOf`
 * and `linksOf` check it.
 */

export interface SiteItem {
  id: string;
  title: string;
  /** Its address: small letters, digits and hyphens, unlike any other in the collection. */
  slug: string;
  /** As YYYY-MM-DD, or empty. */
  date: string;
  /** The hash of an image of the document, or empty. */
  picture: string;
  text: string;
}

export interface SiteCollection {
  id: string;
  name: string;
  /** In the order they are listed in. */
  items: SiteItem[];
}

export type SiteField = 'title' | 'date' | 'text' | 'picture';
export const SITE_FIELDS: readonly SiteField[] = ['title', 'date', 'text', 'picture'];

/** A layer that is repeated for each item of a collection. */
export interface SiteList {
  layer: NodeId;
  collection: string;
}

/** A layer that shows a field of the item it is drawn for. */
export interface SiteBinding {
  layer: NodeId;
  field: SiteField;
}

export const MAX_COLLECTIONS = 20;
export const MAX_ITEMS = 500;
export const MAX_ITEM_TEXT = 20_000;
const MAX_NAME = 200;
const MAX_LINKS = 500;
export const MAX_SLUG = 50;

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '');
const idOf = (value: unknown): string | null => (typeof value === 'string' && value !== '' && value.length <= 200 ? value : null);

/** Text as an item's address. */
export function itemSlug(wanted: string, taken: ReadonlySet<string>): string {
  const base =
    wanted
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .slice(0, MAX_SLUG)
      .replace(/^-+|-+$/g, '') || 'item';
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** A day as YYYY-MM-DD when it is one, or empty. */
export function dayOf(value: unknown): string {
  const match = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
  if (!match) return '';
  const date = new Date(`${value as string}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value as string) ? (value as string) : '';
}

/** Collections from untrusted data; undefined when there are none. */
export function collectionsOf(raw: unknown): SiteCollection[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const ids = new Set<string>();
  const out: SiteCollection[] = [];
  for (const entry of raw.slice(0, MAX_COLLECTIONS)) {
    if (!isObject(entry)) continue;
    const id = idOf(entry.id);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    const items: SiteItem[] = [];
    const known = new Set<string>();
    const slugs = new Set<string>();
    for (const item of Array.isArray(entry.items) ? entry.items.slice(0, MAX_ITEMS) : []) {
      if (!isObject(item)) continue;
      const itemId = idOf(item.id);
      if (!itemId || known.has(itemId)) continue;
      known.add(itemId);
      const title = text(item.title, MAX_NAME);
      const slug = itemSlug(text(item.slug, 200) || title, slugs);
      slugs.add(slug);
      items.push({ id: itemId, title, slug, date: dayOf(item.date), picture: typeof item.picture === 'string' && /^[0-9a-f]{8,128}$/i.test(item.picture) ? item.picture : '', text: text(item.text, MAX_ITEM_TEXT) });
    }
    out.push({ id, name: text(entry.name, MAX_NAME), items });
  }
  return out.length > 0 ? out : undefined;
}

/** What layers are repeated and what they show, from untrusted data; one entry for a layer. */
export function linksOf(rawLists: unknown, rawBindings: unknown, collections: readonly SiteCollection[]): { lists?: SiteList[]; bindings?: SiteBinding[] } {
  const known = new Set(collections.map((collection) => collection.id));
  const read = <T extends { layer: NodeId }>(raw: unknown, make: (entry: Raw, layer: NodeId) => T | null): T[] | undefined => {
    const layers = new Set<NodeId>();
    const out: T[] = [];
    for (const entry of Array.isArray(raw) ? raw.slice(0, MAX_LINKS) : []) {
      const layer = isObject(entry) ? idOf(entry.layer) : null;
      const made = layer && !layers.has(layer) ? make(entry as Raw, layer) : null;
      if (!made) continue;
      layers.add(made.layer);
      out.push(made);
    }
    return out.length > 0 ? out : undefined;
  };
  const lists = read<SiteList>(rawLists, (entry, layer) => (typeof entry.collection === 'string' && known.has(entry.collection) ? { layer, collection: entry.collection } : null));
  const bindings = read<SiteBinding>(rawBindings, (entry, layer) => ((SITE_FIELDS as readonly unknown[]).includes(entry.field) ? { layer, field: entry.field as SiteField } : null));
  return { ...(lists ? { lists } : {}), ...(bindings ? { bindings } : {}) };
}

/** Whether a layer can show a field: text layers show text, boxes pictures. */
export function canShow(node: LayerNode, field: SiteField): boolean {
  return field === 'picture' ? node.type === 'RECTANGLE' || node.type === 'ELLIPSE' || node.type === 'FRAME' : node.type === 'TEXT';
}

/** Whether a layer can be repeated: Auto Layout has to place the copies. */
export function canRepeat(doc: Document, id: NodeId): boolean {
  const node = doc.nodes[id];
  const parent = isLayer(node) ? doc.nodes[node.parentId] : undefined;
  return isLayer(node) && node.layoutPositioning === 'AUTO' && isFrame(parent) && (parent.layoutMode === 'HORIZONTAL' || parent.layoutMode === 'VERTICAL');
}

/** What layers in another are named after, taken as what they are to show: a text called "Title" shows the title. */
export function guessBindings(doc: Document, rootId: NodeId): SiteBinding[] {
  const words: [SiteField, RegExp][] = [
    ['title', /^(title|headline|heading|name)$/i],
    ['date', /^(date|published|day)$/i],
    ['picture', /^(picture|image|photo|cover|thumbnail)$/i],
    ['text', /^(text|body|content|description|excerpt|summary)$/i],
  ];
  const out: SiteBinding[] = [];
  for (const id of [rootId, ...getDescendantIds(doc, rootId)]) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    const field = words.find(([wanted, name]) => name.test(node.name.trim()) && canShow(node, wanted))?.[0];
    if (field) out.push({ layer: id, field });
  }
  return out;
}

/** A day as people of a language write it. */
export function dateText(day: string, language: string): string {
  if (!day) return '';
  try {
    return new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  } catch {
    return day;
  }
}

/** The design with the layers in one of them (and it itself) showing an item, laid out for it. */
export function documentFor(doc: Document, rootId: NodeId, bindings: readonly SiteBinding[], item: SiteItem, language: string, measurer: TextMeasurer): Document {
  const inside = new Set([rootId, ...getDescendantIds(doc, rootId)]);
  const nodes: Record<NodeId, Document['nodes'][string]> = { ...doc.nodes };
  let changed = false;
  for (const { layer, field } of bindings) {
    const node = nodes[layer];
    if (!inside.has(layer) || !isLayer(node) || !canShow(node, field)) continue;
    changed = true;
    if (field === 'picture') {
      // Without a picture there is nothing to show, not the one of the design.
      const shown = item.picture && doc.assets[item.picture] ? { ...imagePaint(item.picture), scaleMode: 'FILL' as const } : null;
      const at = node.fills.findIndex((paint) => paint.type === 'IMAGE');
      const fills = shown ? (at >= 0 ? node.fills.map((paint, index) => (index === at ? shown : paint)) : [...node.fills, shown]) : node.fills.filter((paint) => paint.type !== 'IMAGE');
      nodes[layer] = { ...node, fills } as LayerNode;
    } else if (node.type === 'TEXT') {
      const characters = field === 'date' ? dateText(item.date, language) : item[field];
      // Styles of parts of the text belong to words that are no longer there.
      nodes[layer] = { ...node, characters, styleRanges: [] };
    }
  }
  return changed ? restoreLayout(doc, { ...doc, nodes }, measurer) : doc;
}

/** The pictures of a website's items, which belong to the file though no layer shows them. */
export function collectionPictures(raw: { collections?: readonly SiteCollection[] } | undefined): string[] {
  return (raw?.collections ?? []).flatMap((collection) => collection.items.flatMap((item) => (item.picture ? [item.picture] : [])));
}
