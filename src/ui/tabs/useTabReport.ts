import { useEffect } from 'react';
import type { EditorStore } from '../../state/editorStore';
import { tabs } from '../../state/tabs';
import type { CollabSession } from '../collab/session';

/**
 * Keeps the open editor's tab in step with it: the file's name, and the
 * unsaved mark (a file on this device whose latest changes are not written
 * yet, or a shared file whose changes have not reached the server). The
 * desktop app adds whether the disk file it is linked to has unsaved changes
 * (src/ui/desktop/docState.ts).
 */
export function useTabReport(key: string, store: EditorStore, session: CollabSession): void {
  useEffect(() => {
    const report = (): void => {
      const state = store.getState();
      const shared = session.store.getState().docId !== null;
      const unsaved = shared ? session.store.getState().pending > 0 : state.saveStatus !== 'saved';
      tabs.update(key, { title: state.doc.name, unsaved });
    };
    report();
    const stopEditor = store.subscribe((state, previous) => {
      if (state.doc.name !== previous.doc.name || state.saveStatus !== previous.saveStatus) report();
    });
    const stopSession = session.store.subscribe((state, previous) => {
      if (state.pending !== previous.pending) report();
    });
    return () => {
      stopEditor();
      stopSession();
    };
  }, [key, store, session]);
}
