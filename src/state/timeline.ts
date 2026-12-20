/**
 * The Timeline panel's own state (1.1): whether it is open, where the
 * playhead is and whether it plays. Kept here, apart from the editor store,
 * as it is not part of the document or of undo.
 */
export interface TimelineState {
  open: boolean;
  /** Milliseconds. */
  time: number;
  playing: boolean;
}

let state: TimelineState = { open: false, time: 0, playing: false };
const listeners = new Set<() => void>();

export function getTimeline(): TimelineState {
  return state;
}

export function setTimeline(patch: Partial<TimelineState>): void {
  const next = { ...state, ...patch };
  if (next.open === state.open && next.time === state.time && next.playing === state.playing) return;
  state = next;
  for (const listener of listeners) listener();
}

export function toggleTimeline(): void {
  setTimeline({ open: !state.open, playing: false });
}

export function subscribeTimeline(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

