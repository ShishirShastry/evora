import { createStore } from 'zustand/vanilla';

/**
 * Files open in tabs (as in Figma): the home tab (the file browser, and the
 * Community) is always first and cannot be closed; every file or shared
 * document opened gets a tab of its own after it. The address (`#/file/<id>`,
 * `#/doc/<id>`) says which tab is active; this store holds the open tabs,
 * their order, names and unsaved marks. Per window: kept in sessionStorage
 * (a reload keeps it) and in localStorage (restored when the app starts
 * again). Each tab's editor state (undo history, selection, view) is kept by
 * src/ui/tabs/editorCache.ts while it is in the background.
 */

export type TabKind = 'file' | 'doc';

export interface Tab {
  /** `file:<id>` for a file on this device, `doc:<id>` for a shared document. */
  key: string;
  kind: TabKind;
  id: string;
  title: string;
  /** Changes not yet written (autosave pending, or a shared file's changes not yet sent). */
  unsaved?: boolean;
  /** Desktop app: changes not yet saved to the file on disk it is linked to. */
  diskDirty?: boolean;
  /** Desktop app: the file on disk it is linked to. */
  path?: string | null;
}

export interface TabsState {
  tabs: Tab[];
  /** The active tab's key; null is the home tab. */
  active: string | null;
  /** Where the home tab goes back to (the file browser's last view, or the Community). */
  homeHash: string;
}

export const HOME_HASH = '#/';

export function tabKey(kind: TabKind, id: string): string {
  return `${kind}:${id}`;
}

export function tabHash(tab: Pick<Tab, 'kind' | 'id'>): string {
  return tab.kind === 'file' ? `#/file/${tab.id}` : `#/doc/${tab.id}`;
}

/** Adds a tab (after the active one when it is new) or leaves an open one where it is; activates it unless `background`. */
export function openTab(state: TabsState, tab: { kind: TabKind; id: string; title?: string }, background = false): TabsState {
  const key = tabKey(tab.kind, tab.id);
  const existing = state.tabs.find((candidate) => candidate.key === key);
  let tabs = state.tabs;
  if (!existing) {
    const added: Tab = { key, kind: tab.kind, id: tab.id, title: tab.title ?? (tab.kind === 'file' ? 'Untitled' : 'Shared file') };
    // A tab opened from another tab goes right after it; from the home tab, at the end.
    const at = state.active === null ? tabs.length : tabs.findIndex((candidate) => candidate.key === state.active) + 1;
    tabs = [...tabs.slice(0, at), added, ...tabs.slice(at)];
  } else if (tab.title && existing.title !== tab.title) {
    tabs = tabs.map((candidate) => (candidate.key === key ? { ...candidate, title: tab.title as string } : candidate));
  }
  return { ...state, tabs, active: background ? state.active : key };
}

/** Closes a tab. When it was active, its right neighbour (else its left one, else home) becomes active. */
export function closeTab(state: TabsState, key: string): TabsState {
  const index = state.tabs.findIndex((tab) => tab.key === key);
  if (index < 0) return state;
  const tabs = state.tabs.filter((tab) => tab.key !== key);
  if (state.active !== key) return { ...state, tabs };
  const next = tabs[index] ?? tabs[index - 1] ?? null;
  return { ...state, tabs, active: next ? next.key : null };
}

/** Moves the tab at `from` to `to` (indices among the file tabs). */
export function moveTab(state: TabsState, from: number, to: number): TabsState {
  if (from === to || from < 0 || from >= state.tabs.length) return state;
  const tabs = [...state.tabs];
  const [moved] = tabs.splice(from, 1);
  if (!moved) return state;
  tabs.splice(Math.max(0, Math.min(to, tabs.length)), 0, moved);
  return { ...state, tabs };
}

/** The tab `step` places after the active one (negative: before), the home tab included, round the end. Null is home. */
export function cycleTab(state: TabsState, step: number): string | null {
  const keys: (string | null)[] = [null, ...state.tabs.map((tab) => tab.key)];
  const index = Math.max(0, keys.indexOf(state.active));
  const count = keys.length;
  return keys[(((index + step) % count) + count) % count] ?? null;
}

/** Ctrl+1 … Ctrl+8: the home tab, then the file tabs in order; Ctrl+9 is always the last tab. Undefined: no such tab. */
export function tabByNumber(state: TabsState, number: number): string | null | undefined {
  const keys: (string | null)[] = [null, ...state.tabs.map((tab) => tab.key)];
  if (number === 9) return keys[keys.length - 1];
  return number >= 1 && number <= keys.length ? keys[number - 1] : undefined;
}

export function updateTab(state: TabsState, key: string, patch: Partial<Omit<Tab, 'key' | 'kind' | 'id'>>): TabsState {
  const tab = state.tabs.find((candidate) => candidate.key === key);
  if (!tab) return state;
  const changed = (Object.keys(patch) as (keyof typeof patch)[]).some((name) => tab[name] !== patch[name]);
  if (!changed) return state;
  return { ...state, tabs: state.tabs.map((candidate) => (candidate.key === key ? { ...candidate, ...patch } : candidate)) };
}

// ------------------------------------------------------------------ keeping the tabs

const SESSION_KEY = 'evora.tabs.window';
const SAVED_KEY = 'evora.tabs';

interface SavedTabs {
  tabs: { kind: TabKind; id: string; title: string }[];
  active: string | null;
}

function storageOf(name: 'localStorage' | 'sessionStorage'): Storage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window[name];
  } catch {
    return undefined;
  }
}

/** Reads kept tabs, ignoring anything that is not a list of tabs. */
export function parseSavedTabs(text: string | null | undefined): SavedTabs | null {
  if (!text) return null;
  try {
    const value = JSON.parse(text) as Partial<SavedTabs>;
    if (!Array.isArray(value.tabs)) return null;
    const tabs = value.tabs.filter(
      (tab): tab is SavedTabs['tabs'][number] =>
        typeof tab === 'object' && tab !== null && (tab.kind === 'file' || tab.kind === 'doc') && typeof tab.id === 'string' && /^[0-9A-Za-z_-]+$/.test(tab.id),
    );
    const seen = new Set<string>();
    const unique = tabs.filter((tab) => !seen.has(tabKey(tab.kind, tab.id)) && seen.add(tabKey(tab.kind, tab.id)));
    const active = typeof value.active === 'string' && seen.has(value.active) ? value.active : null;
    return { tabs: unique.map((tab) => ({ kind: tab.kind, id: tab.id, title: typeof tab.title === 'string' ? tab.title : 'Untitled' })), active };
  } catch {
    return null;
  }
}

export function serializeTabs(state: TabsState): string {
  const saved: SavedTabs = { tabs: state.tabs.map((tab) => ({ kind: tab.kind, id: tab.id, title: tab.title })), active: state.active };
  return JSON.stringify(saved);
}

function fromSaved(saved: SavedTabs | null): TabsState {
  return {
    tabs: (saved?.tabs ?? []).map((tab) => ({ ...tab, key: tabKey(tab.kind, tab.id) })),
    active: saved?.active ?? null,
    homeHash: HOME_HASH,
  };
}

/**
 * The tabs a window starts with: this window's own after a reload; else, in a browser, those last open
 * (restored when the app starts again). The desktop app restores them in its first window only
 * (`restoreSavedTabs`, from src/ui/desktop/DesktopMount.tsx).
 */
function initialTabs(): TabsState {
  const own = parseSavedTabs(storageOf('sessionStorage')?.getItem(SESSION_KEY));
  if (own) return fromSaved(own);
  const desktop = typeof window !== 'undefined' && (window as { evoraDesktop?: unknown }).evoraDesktop !== undefined;
  return fromSaved(desktop ? null : parseSavedTabs(storageOf('localStorage')?.getItem(SAVED_KEY)));
}

export const tabsStore = createStore<TabsState>()(() => initialTabs());

let restoredOwn = storageOf('sessionStorage')?.getItem(SESSION_KEY) != null;

tabsStore.subscribe((state, previous) => {
  if (state.tabs === previous.tabs && state.active === previous.active) return;
  const text = serializeTabs(state);
  try {
    storageOf('sessionStorage')?.setItem(SESSION_KEY, text);
    storageOf('localStorage')?.setItem(SAVED_KEY, text);
  } catch {
    // Storage full or unavailable: the tabs are simply not kept.
  }
});

/**
 * Desktop app, first window: the tabs open when the app was last closed come back, before any opened since.
 * Returns the tab that was active then (null: home), or undefined when nothing was restored.
 */
export function restoreSavedTabs(): string | null | undefined {
  if (restoredOwn) return undefined;
  restoredOwn = true;
  const saved = parseSavedTabs(storageOf('localStorage')?.getItem(SAVED_KEY));
  if (!saved || saved.tabs.length === 0) return undefined;
  const state = tabsStore.getState();
  const open = new Set(state.tabs.map((tab) => tab.key));
  const restored = fromSaved(saved).tabs.filter((tab) => !open.has(tab.key));
  tabsStore.setState({ tabs: [...restored, ...state.tabs] });
  return saved.active;
}

// ------------------------------------------------------------------ actions on the store

export const tabs = {
  open(tab: { kind: TabKind; id: string; title?: string }, background = false): void {
    tabsStore.setState(openTab(tabsStore.getState(), tab, background));
  },
  /** The home tab is shown, at this address. */
  showHome(hash: string): void {
    tabsStore.setState({ active: null, homeHash: hash });
  },
  close(key: string): TabsState {
    tabsStore.setState(closeTab(tabsStore.getState(), key));
    return tabsStore.getState();
  },
  move(from: number, to: number): void {
    tabsStore.setState(moveTab(tabsStore.getState(), from, to));
  },
  update(key: string, patch: Partial<Omit<Tab, 'key' | 'kind' | 'id'>>): void {
    tabsStore.setState(updateTab(tabsStore.getState(), key, patch));
  },
  find(key: string): Tab | undefined {
    return tabsStore.getState().tabs.find((tab) => tab.key === key);
  },
  isOpen(key: string): boolean {
    return tabsStore.getState().tabs.some((tab) => tab.key === key);
  },
  /** The address to go to for a tab key (null: home). */
  hashOf(key: string | null): string {
    if (key === null) return tabsStore.getState().homeHash;
    const tab = tabs.find(key);
    return tab ? tabHash(tab) : HOME_HASH;
  },
};

/** "Open in new tab" in the file browser: the file gets a tab, which is not opened yet (the browser stays in front). */
export function openInNewTab(tab: { kind: TabKind; id: string; title?: string }): void {
  tabs.open(tab, true);
}
