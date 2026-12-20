import type { NodeId } from '../core';

/**
 * Whether the "Export animation" dialog is open, and for which frame (null:
 * it picks one from the selection). Kept apart from the editor store: it is
 * not part of the document or of undo.
 */
export interface AnimationExportState {
  open: boolean;
  frameId: NodeId | null;
}

let state: AnimationExportState = { open: false, frameId: null };
const listeners = new Set<() => void>();

export function getAnimationExport(): AnimationExportState {
  return state;
}

function set(next: AnimationExportState): void {
  state = next;
  for (const listener of listeners) listener();
}

export function openAnimationExport(frameId: NodeId | null = null): void {
  set({ open: true, frameId });
}

export function closeAnimationExport(): void {
  if (state.open) set({ open: false, frameId: null });
}

export function subscribeAnimationExport(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
