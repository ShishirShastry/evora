/**
 * Reading the public list (src/ui/community/listFormat.ts) in the app. It is
 * asked for only when the Community or the plugins' Browse tab is open, and
 * nothing waits for it: what was read last is shown until it answers, and
 * when it does not answer, nothing is said. It can be turned off on this
 * device, and by the owner of the server for everyone who uses it.
 */
import { api } from '../../collab/api';
import { parseBundle, type PluginBundle } from '../../plugins/manifest';
import type { Included, IncludedIndex } from './included';
import { isListed, LIST_URL, readListIndex, type ListIndex } from './listFormat';

const SETTING_KEY = 'evora:public-list';
const CACHE_KEY = 'evora:public-list-index';
const EMPTY: ListIndex = { resources: [], plugins: [] };
/** How long what was read is good for, and how long an answer may take. */
const FRESH_MS = 5 * 60_000;
const INDEX_WAIT_MS = 8_000;
const FILE_WAIT_MS = 60_000;
const MAX_INDEX_LENGTH = 5_000_000;
/** The checks let nothing larger into the list. */
const MAX_FILE_BYTES = 80 * 1024 * 1024;

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

function deviceStore(): Store | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

export interface PublicList {
  /** What is known now, without waiting. Empty while it is off. */
  current(): ListIndex;
  /** Asks for the list, unless it was read a moment ago or is off. Never fails. */
  refresh(): Promise<void>;
  file(resourceId: string): Promise<Uint8Array>;
  bundle(pluginId: string): Promise<PluginBundle>;
  coverUrl(resourceId: string): string | null;
  enabled(): boolean;
  setEnabled(enabled: boolean): void;
  /** Calls back when the list or the setting changed. */
  onChange(callback: () => void): () => void;
}

export interface PublicListOptions {
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Whether the server's owner allows the list. */
  allowed?: () => Promise<boolean>;
  store?: Store;
  base?: string;
  now?: () => number;
}

/** Whether the server's owner allows the public list. Without a server, or one that does not say, it is allowed. */
export async function publicListAllowed(health: () => Promise<unknown> = () => api.health()): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), 3000)));
  try {
    const answer = (await Promise.race([health(), late])) as { publicList?: unknown } | null;
    return answer?.publicList !== false;
  } catch {
    return true;
  } finally {
    clearTimeout(timer);
  }
}

export function createPublicList(options: PublicListOptions = {}): PublicList {
  const store = 'store' in options ? options.store : deviceStore();
  const base = options.base ?? LIST_URL;
  const now = options.now ?? Date.now;
  const allowed = options.allowed ?? (() => publicListAllowed());
  const listeners = new Set<() => void>();
  let known: ListIndex | null = null;
  let readAt = -Infinity;
  let asking: Promise<void> | null = null;
  /** The setting, kept here too for where nothing can be stored. */
  let on: boolean | null = null;

  const changed = (): void => listeners.forEach((listener) => listener());
  const enabled = (): boolean => {
    if (on !== null) return on;
    try {
      return store?.getItem(SETTING_KEY) !== 'off';
    } catch {
      return true;
    }
  };
  const get = async (path: string, wait: number): Promise<Response> => {
    // Nothing about the person goes along: no cookies, and not where they came from.
    const init: RequestInit = { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(wait) };
    const url = new URL(path, base).toString();
    const response = await (options.fetch ? options.fetch(url, init) : globalThis.fetch(url, init));
    if (!response.ok || Number(response.headers.get('content-length') ?? 0) > MAX_FILE_BYTES) throw new Error(`The public list answered ${response.status}.`);
    return response;
  };
  /** For something the person asked for, which says so when it cannot be had. */
  const download = async (path: string): Promise<Response> => {
    try {
      return await get(path, FILE_WAIT_MS);
    } catch {
      throw new Error('This could not be downloaded from the public list. Check that you are online, and try again.');
    }
  };
  const current = (): ListIndex => {
    if (!enabled()) return EMPTY;
    if (!known) {
      try {
        known = readListIndex(JSON.parse(store?.getItem(CACHE_KEY) ?? 'null'));
      } catch {
        known = EMPTY;
      }
    }
    return known;
  };
  const read = async (): Promise<void> => {
    if (!(await allowed())) {
      const had = current();
      known = EMPTY;
      if (had.resources.length + had.plugins.length > 0) changed();
      return;
    }
    const text = await (await get('index.json', INDEX_WAIT_MS)).text();
    if (text.length > MAX_INDEX_LENGTH) return;
    const next = readListIndex(JSON.parse(text));
    const same = JSON.stringify(next) === JSON.stringify(current());
    known = next;
    if (same) return;
    try {
      store?.setItem(CACHE_KEY, JSON.stringify(next));
    } catch {
      // Too large to keep: it is there until Evora is closed.
    }
    changed();
  };
  return {
    current,
    enabled,
    refresh: () => {
      if (!enabled() || (!asking && now() - readAt < FRESH_MS)) return Promise.resolve();
      asking ??= read()
        .catch(() => undefined)
        .finally(() => {
          readAt = now();
          asking = null;
        });
      return asking;
    },
    file: async (resourceId) => {
      if (!/^list-\d+$/.test(resourceId)) throw new Error('This is not on the public list.');
      const bytes = new Uint8Array(await (await download(`files/${resourceId}.evora`)).arrayBuffer());
      if (bytes.length > MAX_FILE_BYTES) throw new Error('This file is larger than the public list allows.');
      return bytes;
    },
    bundle: async (pluginId) => {
      const entry = current().plugins.find((plugin) => plugin.id === pluginId);
      if (!entry) throw new Error('This plugin is no longer on the public list.');
      const bundle = parseBundle(await (await download(entry.file)).json());
      if (bundle.manifest.id !== entry.id) throw new Error('This plugin is not the one the public list names.');
      return bundle;
    },
    coverUrl: (resourceId) => {
      const cover = current().resources.find((resource) => resource.id === resourceId)?.cover;
      return cover ? new URL(cover, base).toString() : null;
    },
    setEnabled: (enabled) => {
      on = enabled;
      readAt = -Infinity;
      try {
        if (enabled) store?.removeItem(SETTING_KEY);
        else store?.setItem(SETTING_KEY, 'off');
        // Off: nothing of it is kept either.
        if (!enabled) store?.removeItem(CACHE_KEY);
      } catch {
        // Kept until Evora is closed.
      }
      if (!enabled) known = null;
      changed();
    },
    onChange: (callback) => {
      listeners.add(callback);
      return () => listeners.delete(callback);
    },
  };
}

/** What comes with Evora, then the public list. Reading the index starts reading the list, and does not wait for it. */
export function withPublicList(own: Included, list: PublicList): Included {
  const index = async (): Promise<IncludedIndex> => {
    void list.refresh();
    const mine = await own.index();
    const { resources, plugins } = list.current();
    return { resources: [...mine.resources, ...resources], plugins: [...mine.plugins, ...plugins.filter((plugin) => !mine.plugins.some((entry) => entry.id === plugin.id))] };
  };
  return {
    index,
    file: (id) => (isListed(id) ? list.file(id) : own.file(id)),
    bundle: async (id) => ((await own.index()).plugins.some((plugin) => plugin.id === id) ? own.bundle(id) : list.bundle(id)),
    coverUrl: (id) => (isListed(id) ? list.coverUrl(id) : own.coverUrl(id)),
    list,
  };
}

export const publicList: PublicList = createPublicList();
