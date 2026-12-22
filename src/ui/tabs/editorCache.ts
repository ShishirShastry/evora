import { useEffect, type MutableRefObject } from 'react';
import type { FileMeta } from '../../core';
import type { Autosaver } from '../../persistence/autosave';
import type { EditorStore } from '../../state/editorStore';
import { tabs } from '../../state/tabs';

/**
 * The editors of tabs in the background. Only the active tab's editor is
 * mounted (the canvas, panels, listeners and render loop of the others are
 * gone, so they cost no drawing); its store, which holds the document, the
 * undo and redo history, the selection, the page and the view, is kept here
 * while its tab is open, and the editor is mounted on it again when the tab
 * is chosen. Closing the tab lets it go.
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

const kept = new Map<string, KeptEditor>();

export function keptEditor(key: string): KeptEditor | undefined {
  return kept.get(key);
}

/** Keeps an editor for its tab (only while the tab is open). */
export function keepEditor(key: string, entry: Omit<KeptEditor, 'settled' | 'pending'>): void {
  if (!tabs.isOpen(key)) return;
  kept.set(key, { ...entry, settled: Promise.resolve(), pending: false });
}

export function forgetEditor(key: string): void {
  kept.delete(key);
}

/** Forgets the editors of tabs no longer open. */
export function forgetClosedEditors(): void {
  for (const key of [...kept.keys()]) if (!tabs.isOpen(key)) kept.delete(key);
}

/** Resolves once nothing an editor in the background had pending is still being written. */
export async function editorsSettled(): Promise<void> {
  await Promise.all([...kept.values()].map((entry) => entry.settled));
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
      const autosaver = saver.current;
      if (!autosaver) return;
      entry.pending = true;
      entry.settled = autosaver
        .flush()
        .then(() => {
          entry.meta = autosaver.meta();
        })
        .catch(() => undefined)
        .finally(() => {
          entry.pending = false;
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
  kept.delete(key);
}

/** A file deleted from the file browser: its tab closes. */
export function deletedOutside(key: string): void {
  if (tabs.isOpen(key)) tabs.close(key);
  kept.delete(key);
}
