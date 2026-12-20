import { createStore } from 'zustand/vanilla';
import type { VisionSimulation } from '../core';
import type { ContrastPreference } from '../persistence/prefs';

/**
 * How the editor is being looked at, as opposed to what is in it: the UI
 * hidden, outline (wireframe) view, a colour-vision simulation of the canvas,
 * and the theme preferences that follow the operating system. Per window,
 * never part of a document, and kept apart from the editor store so that
 * none of it is an undo step.
 */
export interface ViewModes {
  /** The panels and toolbar are hidden, leaving only the canvas (Ctrl+\). */
  hideUI: boolean;
  /** Layers are drawn as thin outlines with no fills, strokes or effects (Ctrl+Shift+Y). */
  outline: boolean;
  /** The canvas as someone with this colour-vision deficiency sees it. */
  simulation: VisionSimulation;
  /** The theme follows the operating system. */
  followSystemTheme: boolean;
  /** The contrast preference, and whether the system currently asks for more. */
  contrast: ContrastPreference;
  systemWantsContrast: boolean;
}

export const viewModes = createStore<ViewModes>()(() => ({
  hideUI: false,
  outline: false,
  simulation: 'NONE',
  followSystemTheme: false,
  contrast: 'AUTO',
  systemWantsContrast: false,
}));

export function setViewModes(patch: Partial<ViewModes>): void {
  viewModes.setState(patch);
}

/** Whether enhanced contrast is in effect now. */
export function enhancedContrast(state: ViewModes = viewModes.getState()): boolean {
  return state.contrast === 'MORE' || (state.contrast === 'AUTO' && state.systemWantsContrast);
}
