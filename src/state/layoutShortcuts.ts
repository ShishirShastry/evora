import { frameNodes, resizeToFit, tidyUp, type NodeId } from '../core';
import type { EditorStore } from './editorStore';

/** The commands of `core/ops/layoutShortcuts.ts` on the selection, each one undo step. */

export function resizeSelectionToFit(store: EditorStore): void {
  const { selection, apply } = store.getState();
  apply('Resize to fit', (doc) => resizeToFit(doc, selection));
}

export function frameSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  let created: NodeId | null = null;
  apply('Frame selection', (doc) => {
    const out = frameNodes(doc, selection);
    if (!out) return doc;
    created = out.id;
    return out.doc;
  });
  if (created) store.getState().setSelection([created]);
}

export function tidyUpSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  apply('Tidy up', (doc) => tidyUp(doc, selection));
}
