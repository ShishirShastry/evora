import { useEffect } from 'react';
import { changedIds, type Document } from '../../core';
import type { DocumentStorage } from '../../persistence/storage';
import type { EditorStore } from '../../state/editorStore';
import { enableGoogleFontSource, googleFontsEnabled, onGoogleFontsChange } from '../../engine/text/googleFonts';
import { googleFontAssetsFor, resetGoogleFontSync } from '../../engine/text/googleFontSync';
import { installedFonts } from '../../engine/text/localFonts';

/**
 * Embeds the Google Fonts the open document uses (googleFontSync.ts): after
 * its text or assets change, when Google Fonts are turned on, and when the
 * computer comes back online. Files arrive as assets without an undo step, like
 * images other people add.
 */
export function useGoogleFontSync(store: EditorStore, storage: Pick<DocumentStorage, 'saveAsset'>): void {
  useEffect(() => {
    enableGoogleFontSource();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let again = false;
    let stopped = false;
    /** The document as it was last gone through. */
    let seen: Document | null = null;
    let enabled = googleFontsEnabled();
    const run = async (): Promise<void> => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      try {
        const state = store.getState();
        if (state.readOnly || !googleFontsEnabled()) return;
        // In a large file going through all text takes long: only after a change to some of it.
        const before = seen;
        seen = state.doc;
        if (before && before.assets === state.doc.assets && changedIds(before.nodes, state.doc.nodes).every((id) => before.nodes[id]?.type !== 'TEXT' && state.doc.nodes[id]?.type !== 'TEXT')) return;
        const assets = await googleFontAssetsFor(state.doc, { saveAsset: (hash, asset) => storage.saveAsset(hash, asset), installed: installedFonts() ?? [], stopped: () => stopped });
        if (!stopped && Object.keys(assets).length > 0) store.getState().addAssets(assets);
      } finally {
        running = false;
        if (again && !stopped) {
          again = false;
          schedule();
        }
      }
    };
    const schedule = (): void => {
      clearTimeout(timer);
      timer = setTimeout(() => void run(), 300);
    };
    schedule();
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.doc.nodes !== previous.doc.nodes || state.doc.assets !== previous.doc.assets) schedule();
    });
    const stopSetting = onGoogleFontsChange(() => {
      if (googleFontsEnabled() === enabled) return;
      enabled = googleFontsEnabled();
      seen = null;
      resetGoogleFontSync();
      schedule();
    });
    const online = (): void => {
      seen = null;
      resetGoogleFontSync();
      schedule();
    };
    window.addEventListener('online', online);
    return () => {
      stopped = true;
      clearTimeout(timer);
      unsubscribe();
      stopSetting();
      window.removeEventListener('online', online);
    };
  }, [store, storage]);
}
