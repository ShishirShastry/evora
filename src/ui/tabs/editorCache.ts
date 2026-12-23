import { useEffect, type MutableRefObject } from 'react';
import { idsOf, type FileMeta } from '../../core';
import { releaseHandOver } from '../../collab/live';
import { collectLetGo } from '../../engine/perf/collect';
import type { Autosaver } from '../../persistence/autosave';
import type { EditorState, EditorStore } from '../../state/editorStore';
import { tabs, tabsStore } from '../../state/tabs';

/**
 * The editors of tabs in the background. Only the active tab's editor is
 * mounted (the canvas, panels, listeners and render loop of the others are
 * gone, so they cost no drawing); its store, which holds the document, the
 * undo and redo history, the selection, the page and the view, is kept here
 * while its tab is open, and the editor is mounted on it again when the tab
 * is chosen. Closing the tab lets it go.
 *
 * A document of 300,000 layers takes a gigabyte or more, and a window has
 * about four, so the documents of files in the background are kept only up to
 * `KEPT_LAYERS` together. Beyond that the ones longest out of view are let go
 * once they are written, and read from storage again when their tab is chosen.
 * Their undo and redo steps stay (`RestingEditor`): those say what changed and
 * do not hold the document.
 */
export interface KeptEditor {
  store: EditorStore;
  /** The file's metadata as last written (the autosave's, once it has written what was pending). */
  meta: FileMeta;
  /** For a shared document: the server's sequence number it was read at (the live connection hands over the rest). */
  seq: number;
  /** Resolves once what the editor had pending when it was put in the background is written. */
  settled: Promise<void>;
  /** Whether that write is still going on. */
  pending: boolean;
}

/** In the order in which they were last in view. */
const kept = new Map<string, KeptEditor>();

/** How many layers the documents of files in the background may have together. */
export const KEPT_LAYERS = 100_000;
/** How many layers the undo and redo steps of one file may hold once its document is let go; the oldest go beyond that. */
export const KEPT_STEP_LAYERS = 50_000;

/** What stays of an editor whose document was let go. */
interface RestingEditor {
  view: Pick<EditorState, 'undoStack' | 'redoStack' | 'selection' | 'pageId' | 'viewport' | 'viewports' | 'collapsed' | 'rightTab'>;
  /** Which version of the file the steps belong to: when it was written, or for a shared document the server's sequence number. */
  version: string | number;
}

const resting = new Map<string, RestingEditor>();

/** The newest of these steps (the last ones) that together hold no more than so many layers. */
function newestSteps(steps: EditorState['undoStack'], room: number): { steps: EditorState['undoStack']; left: number } {
  let from = steps.length;
  while (from > 0) {
    const size = Object.keys(steps[from - 1]?.patch.nodes ?? {}).length;
    if (size > room) break;
    room -= size;
    from--;
  }
  return { steps: from === 0 ? steps : steps.slice(from), left: room };
}

/** Lets go of a background editor's document, keeping its steps and view. False when it has to stay: it is in view, or something of it is not written yet. */
function rest(key: string, entry: KeptEditor): boolean {
  const state = entry.store.getState();
  if (entry.pending || !tabs.isOpen(key) || tabsStore.getState().active === key || state.gesture) return false;
  let version: string | number;
  if (key.startsWith('doc:')) {
    if (tabs.find(key)?.unsaved) return false;
    const seq = releaseHandOver(key.slice('doc:'.length));
    if (seq === null) return false;
    version = seq;
  } else {
    if (state.saveStatus !== 'saved') return false;
    version = entry.meta.updatedAt;
  }
  const undo = newestSteps(state.undoStack, KEPT_STEP_LAYERS);
  const redo = newestSteps(state.redoStack, undo.left);
  resting.set(key, {
    view: {
      undoStack: undo.steps,
      redoStack: redo.steps,
      selection: state.selection,
      pageId: state.pageId,
      viewport: state.viewport,
      viewports: state.viewports,
      collapsed: state.collapsed,
      rightTab: state.rightTab,
    },
    version,
  });
  kept.delete(key);
  return true;
}

/** `localStorage['evora.keptLayers']` sets another number, to try it. */
function keptLayers(): number {
  try {
    const given = Number(localStorage.getItem('evora.keptLayers') ?? NaN);
    return Number.isFinite(given) && given >= 0 ? given : KEPT_LAYERS;
  } catch {
    return KEPT_LAYERS;
  }
}

/** Once the editor is unmounted, and once what it still had going (a picture or version of the file) has ended, unless a file is in view by then. */
function collectSoon(): void {
  setTimeout(() => void collectLetGo(), 1000);
  setTimeout(() => {
    if (tabsStore.getState().active === null) void collectLetGo();
  }, 10_000);
}

const layersOf = (entry: KeptEditor): number => idsOf(entry.store.getState().doc.nodes).length;

/** Lets go of background documents, the longest out of view first, until the rest may stay. One that is too large by itself goes alone. */
export function makeRoom(limit = keptLayers()): void {
  const active = tabsStore.getState().active;
  const background = [...kept].filter(([key]) => key !== active).map(([key, entry]) => ({ key, entry, layers: layersOf(entry) }));
  let total = 0;
  let gone = false;
  for (const each of background) {
    if (each.layers > limit && rest(each.key, each.entry)) gone = true;
    else total += each.layers;
  }
  for (const each of background) {
    if (total <= limit) break;
    if (each.layers > limit || !rest(each.key, each.entry)) continue;
    total -= each.layers;
    gone = true;
  }
  if (gone) collectSoon();
}

/**
 * Gives an editor whose document was read again the undo steps and view it had before it was let go. The steps are left
 * out when the file is not the version they belong to (it was changed in another window, or by someone else): undoing
 * would then change what others did.
 */
function wake(key: string, store: EditorStore, version: string | number): void {
  const was = resting.get(key);
  resting.delete(key);
  if (!was) return;
  const { undoStack, redoStack, selection, pageId, viewport, viewports, collapsed, rightTab } = was.view;
  const { doc } = store.getState();
  if (doc.nodes[pageId]?.type === 'PAGE') {
    store.getState().setPage(pageId);
    store.setState({ viewport, viewports });
    store.getState().setSelection(selection);
  }
  store.setState({ collapsed, rightTab, ...(was.version === version ? { undoStack, redoStack } : {}) });
}

export function keptEditor(key: string): KeptEditor | undefined {
  return kept.get(key);
}

/** Keeps an editor for its tab (only while the tab is open). */
export function keepEditor(key: string, entry: Omit<KeptEditor, 'settled' | 'pending'>): void {
  if (!tabs.isOpen(key)) return;
  wake(key, entry.store, key.startsWith('doc:') ? entry.seq : entry.meta.updatedAt);
  kept.set(key, { ...entry, settled: Promise.resolve(), pending: false });
}

export function forgetEditor(key: string): void {
  const entry = kept.get(key);
  kept.delete(key);
  // (The editor is unmounted, and its last change written, a moment after its tab is closed.)
  if (entry && layersOf(entry) > KEPT_LAYERS) collectSoon();
  resting.delete(key);
}

/** Forgets the editors of tabs no longer open. */
export function forgetClosedEditors(): void {
  for (const key of [...kept.keys(), ...resting.keys()]) if (!tabs.isOpen(key)) forgetEditor(key);
}

/** Resolves once nothing an editor in the background had pending is still being written. */
export async function editorsSettled(): Promise<void> {
  await Promise.all([...kept.values()].map((entry) => entry.settled));
}

/**
 * Before a very large file is read: when the file in view is large too, the file list is shown (`goHome`) and the file
 * let go, as there is not room for both.
 */
export async function leaveLargeFile(goHome: () => void): Promise<void> {
  const { active } = tabsStore.getState();
  const entry = active === null ? undefined : kept.get(active);
  if (!entry || layersOf(entry) <= keptLayers()) return;
  goHome();
  // Until the editor is gone; not for ever, should something keep the window where it is.
  for (let i = 0; i < 100 && tabsStore.getState().active === active; i++) await new Promise((resolve) => setTimeout(resolve, 50));
  await editorsSettled();
}

/** How many editors are kept (for tests). */
export function keptEditorCount(): number {
  return kept.size;
}

/**
 * In the editor: when it is unmounted (its tab put in the background), text being typed is made part of the
 * document and the autosave's pending write is waited for, so the kept metadata is the file's latest.
 */
export function useKeepOnSuspend(key: string, store: EditorStore, saver: MutableRefObject<Autosaver | null>): void {
  useEffect(() => {
    return () => {
      const entry = kept.get(key);
      if (!entry || entry.store !== store) return;
      const state = store.getState();
      if (state.editingTextId !== null) state.commitGesture('Edit text');
      // The last in view is the last to be let go.
      kept.delete(key);
      kept.set(key, entry);
      const autosaver = saver.current;
      if (!autosaver) {
        // A shared document: once its live connection has closed and the tab bar knows what is in view.
        entry.settled = new Promise<void>((resolve) => setTimeout(resolve, 0)).then(() => makeRoom());
        return;
      }
      entry.pending = true;
      entry.settled = autosaver
        .flush()
        .then(() => {
          entry.meta = autosaver.meta();
        })
        .catch(() => undefined)
        .finally(() => {
          entry.pending = false;
          makeRoom();
        });
    };
  }, [key, store, saver]);
}

/**
 * A file renamed from the file browser while it is open in a background tab: the tab takes the new name, and
 * its kept editor is let go (it holds the old name), so the tab opens the file afresh.
 */
export function renamedOutside(key: string, name: string): void {
  tabs.update(key, { title: name });
  forgetEditor(key);
}

/** A file deleted from the file browser: its tab closes. */
export function deletedOutside(key: string): void {
  if (tabs.isOpen(key)) tabs.close(key);
  forgetEditor(key);
}
