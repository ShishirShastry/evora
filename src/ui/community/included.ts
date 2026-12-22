/**
 * What the Community has without a server: files, plugins and widgets that
 * come with Evora (`public/community/`, listed by `community/build-index.ts`),
 * read from the app's own address. In the desktop app that is the installed
 * app itself, so they are there offline. With a server, what people published
 * there comes first and these follow. After them comes the public list, what
 * people offer to everyone on GitHub (publicList.ts).
 */
import type { DirectoryEntry as PluginEntry } from '../../plugins/directory';
import { parseBundle, type PluginBundle } from '../../plugins/manifest';
import type { BrowseQuery, CommunityApi, ResourceDetail, ResourceKind, ResourceSummary } from '../../collab/community';
import { isListed, type ListedEntryPlugin, type ListedResource } from './listFormat';
import { publicList, withPublicList, type PublicList } from './publicList';

export interface IncludedResource {
  /** Starts with `evora-`, which no server gives a resource. */
  id: string;
  kind: ResourceKind;
  title: string;
  description: string;
  tags: string[];
  license: string;
  createdAt: string;
  updatedAt: string;
}

export interface IncludedPlugin {
  id: string;
  name: string;
  description: string;
  version: string;
  kind: 'plugin' | 'widget';
  author: string;
  updatedAt: string;
  /** Its bundle, from `public/community/`. */
  file: string;
}

/** `public/community/index.json`. Both lists are in the order they are recommended in. */
export interface IncludedIndex {
  resources: IncludedResource[];
  plugins: IncludedPlugin[];
}

export interface Included {
  index(): Promise<IncludedIndex>;
  file(resourceId: string): Promise<Uint8Array>;
  bundle(pluginId: string): Promise<PluginBundle>;
  coverUrl(resourceId: string): string | null;
  /** The public list, where it is part of this. */
  list?: PublicList;
}

const PREFIX = 'evora-';
const EMPTY: IncludedIndex = { resources: [], plugins: [] };

export function isIncluded(resourceId: string): boolean {
  return resourceId.startsWith(PREFIX);
}

/** Whether a resource is read without a server: it comes with Evora, or is on the public list. */
export const needsNoServer = (resourceId: string): boolean => isIncluded(resourceId) || isListed(resourceId);

/** A resource of the public list, with who sent it in; null for what comes with Evora. */
export const asListed = (resource: IncludedResource | undefined): ListedResource | null => (resource && 'by' in resource ? (resource as ListedResource) : null);

export function createIncluded(options: { fetch?: (url: string) => Promise<Response>; base?: string } = {}): Included {
  const address = (path: string): string => new URL(path, options.base ?? new URL('community/', document.baseURI)).toString();
  const get = async (path: string): Promise<Response> => {
    const url = address(path);
    const response = await (options.fetch ? options.fetch(url) : globalThis.fetch(url));
    if (!response.ok) throw new Error('This item could not be read. Check that you are online, or install Evora again.');
    return response;
  };
  let list: Promise<IncludedIndex> | null = null;
  const index = (): Promise<IncludedIndex> => {
    list ??= get('index.json')
      .then((response) => response.json() as Promise<IncludedIndex>)
      .catch(() => {
        // Offline in a browser, say: tried again the next time it is asked for.
        list = null;
        return EMPTY;
      });
    return list;
  };
  return {
    index,
    file: async (resourceId) => new Uint8Array(await (await get(`files/${resourceId}.evora`)).arrayBuffer()),
    bundle: async (pluginId) => {
      const entry = (await index()).plugins.find((plugin) => plugin.id === pluginId);
      if (!entry) throw new Error('This plugin does not come with this version of Evora.');
      return parseBundle(await (await get(entry.file)).json());
    },
    coverUrl: (resourceId) => address(`covers/${resourceId}.png`),
  };
}

/** What comes with this copy of Evora, and the public list. */
export const included: Included = withPublicList(createIncluded(), publicList);

// ------------------------------------------------------------------ with the server's

/** `none`: there is no server (none is set, or it cannot be reached), which is no fault; `failed`: there is one and it answered with an error. */
export type ServerState = 'ok' | 'none' | 'failed';

/** Whether a request failed because there is no server to answer it, rather than because a server refused it. */
export function isNoServer(error: unknown): boolean {
  const status = (error as { status?: unknown } | null)?.status;
  // 0: not reached. 502 to 504: the desktop app or a proxy has none behind it. 404, 405 and an answer that is
  // no JSON (200): the app is on a plain web host, with nothing at /api.
  return typeof status === 'number' && [0, 200, 404, 405, 502, 503, 504].includes(status);
}

interface FromServer<T> {
  value: T | null;
  server: ServerState;
  error: unknown;
}

async function ask<T>(request: Promise<T>): Promise<FromServer<T>> {
  try {
    return { value: await request, server: 'ok', error: null };
  } catch (error) {
    return { value: null, server: isNoServer(error) ? 'none' : 'failed', error };
  }
}

/** Whether every word typed is in one of the texts. */
function matches(words: string, texts: readonly string[]): boolean {
  const all = texts.join('\n').toLocaleLowerCase();
  return words
    .toLocaleLowerCase()
    .split(/\s+/)
    .every((word) => all.includes(word));
}

/** The newest first; what is as new as each other, by name. */
const newestFirst = (a: { updatedAt: string }, b: { updatedAt: string }): number => Date.parse(b.updatedAt) - Date.parse(a.updatedAt);

export function summaryOf(resource: IncludedResource): ResourceSummary {
  const by = asListed(resource)?.by;
  const author = by ? { id: `github:${by.id}`, name: by.name, color: '#7a7a7a' } : { id: 'evora', name: 'Evora', color: '#0d99ff' };
  const { id, kind, title, description, tags, license, createdAt, updatedAt } = resource;
  return { id, kind, title, description, tags, license, createdAt, updatedAt, author, coverAt: resource.updatedAt, version: 1, duplicates: 0 };
}

export function detailOf(resource: IncludedResource): ResourceDetail {
  return { ...summaryOf(resource), versions: [{ number: 1, name: resource.title, notes: '', createdAt: resource.updatedAt, assetCount: 0 }] };
}

export interface BrowseAnswer {
  items: ResourceSummary[];
  total: number;
  server: ServerState;
  error: unknown;
}

/**
 * A page of the Community: what the server has, page by page, then what comes
 * with Evora. `kindLabel` gives a kind's name on the screen, which is searched too.
 */
export async function browseCommunity(community: CommunityApi, source: Included, query: BrowseQuery, kindLabel: (kind: ResourceKind) => string): Promise<BrowseAnswer> {
  const [answer, index] = await Promise.all([ask(community.browse(query)), source.index()]);
  const own = index.resources.filter(
    (resource) =>
      (!query.kind || resource.kind === query.kind) &&
      (!query.tag || resource.tags.includes(query.tag)) &&
      (!query.q?.trim() || matches(query.q.trim(), [resource.title, resource.description, kindLabel(resource.kind), asListed(resource)?.by.name ?? '', ...resource.tags])),
  );
  // Nothing chosen: without a server, what comes with Evora is in the order it is recommended in.
  if (query.sort === 'newest' || (!query.sort && answer.server !== 'none')) own.sort((a, b) => newestFirst(a, b) || a.title.localeCompare(b.title));
  const served = answer.value ?? { items: [], total: 0 };
  const from = Math.max(0, (query.offset ?? 0) - served.total);
  const room = Math.max(0, (query.limit ?? 24) - served.items.length);
  return {
    items: [...served.items, ...own.slice(from, from + room).map(summaryOf)],
    total: served.total + own.length,
    server: answer.server,
    error: answer.error,
  };
}

/** The tags of both, the most used first. */
export async function communityTags(community: CommunityApi, source: Included, limit = 24): Promise<{ tag: string; count: number }[]> {
  const [answer, index] = await Promise.all([ask(community.tags()), source.index()]);
  const counts = new Map((answer.value ?? []).map((entry) => [entry.tag, entry.count]));
  for (const resource of index.resources) for (const tag of resource.tags) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit);
}

/** A plugin or widget in a list, with whether it is read without a server: it comes with Evora, or (`listed`) is on the public list. */
export type ListedPlugin = PluginEntry & { included?: boolean; listed?: Pick<ListedEntryPlugin, 'by' | 'issue' | 'license'> };

export interface PluginQuery {
  q?: string;
  kind?: '' | 'plugin' | 'widget';
  sort?: 'newest' | 'popular';
}

/** The plugins and widgets of the server's directory (`directory` asks it; null when it has none), then those that come with Evora and are not in it. */
export async function listPlugins(directory: Promise<readonly PluginEntry[] | null>, source: Included, query: PluginQuery = {}): Promise<{ entries: ListedPlugin[]; server: ServerState; error: unknown }> {
  const [answer, index] = await Promise.all([ask(directory), source.index()]);
  const served = [...(answer.value ?? [])];
  const own = index.plugins
    .filter((plugin) => !served.some((entry) => entry.id === plugin.id))
    .filter((plugin) => (!query.kind || plugin.kind === query.kind) && (!query.q?.trim() || matches(query.q.trim(), [plugin.name, plugin.description, plugin.author, plugin.kind])))
    .map((plugin): ListedPlugin => {
      const { id, name, description, version, kind, author, updatedAt } = plugin;
      const entry: ListedPlugin = { id, name, description, version, kind, updatedAt, author: { id: 'evora', name: author }, installs: 0, included: true };
      if (!('by' in plugin)) return entry;
      const { by, issue, license } = plugin as ListedEntryPlugin;
      return { ...entry, author: { id: `github:${by.id}`, name: by.name }, listed: { by, issue, license } };
    });
  if (query.sort === 'popular') served.sort((a, b) => b.installs - a.installs);
  else if (query.sort === 'newest') for (const list of [served, own]) list.sort(newestFirst);
  return { entries: [...served, ...own], server: answer.server, error: answer.error };
}
