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
  /** The playhead is being dragged: the canvas shows the moment under it. */
  scrubbing: boolean;
  /** Changes to layers of the frame are recorded as keyframes at the playhead (see `motionPose.ts`). */
  autoKey: boolean;
  /** The frame the panel shows, kept while nothing is selected. */
  frameId: string | null;
}

let state: TimelineState = { open: false, time: 0, playing: false, scrubbing: false, autoKey: false, frameId: null };
const listeners = new Set<() => void>();

export function getTimeline(): TimelineState {
  return state;
}

export function setTimeline(patch: Partial<TimelineState>): void {
  const next = { ...state, ...patch };
  // A closed timeline neither plays nor records.
  if (!next.open) Object.assign(next, { playing: false, scrubbing: false, autoKey: false });
  if ((Object.keys(next) as (keyof TimelineState)[]).every((key) => next[key] === state[key])) return;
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

