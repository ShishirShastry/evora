import { useEffect } from 'react';
import { api as defaultApi, type EvoraApi } from '../../collab/api';
import { sharingApi } from '../../collab/sharing';
import { setCopyRestricted } from '../../state/shareRestrictions';
import type { EditorStore } from '../../state/editorStore';
import { presentHash } from '../prototype/links';

/** How often an open shared file's sharing settings are read again (also when the window gets focus). */
export const SHARING_POLL_MS = 30_000;

/**
 * Keeps the open shared file's sharing settings in force in the app: someone
 * who may open only the prototype is taken to it, and copying, exporting and
 * Dev Mode are turned off for a viewer the file restricts (and on again when
 * the file closes).
 */
export function SharingSync({ docId, store, api = defaultApi, onPrototypeOnly }: { docId: string; store: EditorStore; api?: EvoraApi; onPrototypeOnly?: (hash: string) => void }) {
  useEffect(() => {
    const sharing = sharingApi(api);
    let current = true;
    const check = (): void => {
      sharing
        .info(docId)
        .then((info) => {
          if (!current) return;
          if (info.scope === 'prototype') {
            const hash = presentHash(docId);
            if (onPrototypeOnly) onPrototypeOnly(hash);
            else window.location.replace(hash);
            return;
          }
          setCopyRestricted(info.copyRestricted);
          if (info.copyRestricted && store.getState().rightTab === 'inspect') store.getState().setRightTab('design');
        })
        // Offline, or a server without these settings: nothing changes.
        .catch(() => undefined);
    };
    check();
    const timer = setInterval(check, SHARING_POLL_MS);
    window.addEventListener('focus', check);
    return () => {
      current = false;
      clearInterval(timer);
      window.removeEventListener('focus', check);
      setCopyRestricted(false);
    };
  }, [docId, store, api, onPrototypeOnly]);
  return null;
}
