import { createStore } from 'zustand/vanilla';
import { clampNudge, DEFAULT_PREFERENCES, loadPreferences, savePreferences } from '../persistence/prefs';

/**
 * How far the arrow keys move layers and points: the small amount, and the
 * big one with Shift. Kept on this device for every file, never part of a
 * document, so changing it is not an undo step.
 */
export interface NudgeAmounts {
  small: number;
  big: number;
}

export const DEFAULT_NUDGE: Readonly<NudgeAmounts> = { small: DEFAULT_PREFERENCES.nudgeSmall, big: DEFAULT_PREFERENCES.nudgeBig };

function saved(): NudgeAmounts {
  const { nudgeSmall, nudgeBig } = loadPreferences();
  return { small: nudgeSmall, big: nudgeBig };
}

export const nudgeAmounts = createStore<NudgeAmounts>()(saved);

/** Changes one or both amounts and remembers them. Anything that is not a usable distance leaves that amount as it was. */
export function setNudgeAmounts(patch: Partial<NudgeAmounts>): void {
  const current = nudgeAmounts.getState();
  const next = { small: clampNudge(patch.small, current.small), big: clampNudge(patch.big, current.big) };
  nudgeAmounts.setState(next);
  savePreferences({ nudgeSmall: next.small, nudgeBig: next.big });
}

/** The nudge amount dialog opens on this event. */
export const NUDGE_EVENT = 'evora:nudge-amount';

export function openNudgeAmount(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(NUDGE_EVENT));
}
