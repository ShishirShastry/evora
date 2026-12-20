import { useSyncExternalStore } from 'react';
import { CODE_TARGETS, cleanCodeOptions, DEFAULT_CODE_OPTIONS, type CodeOptions, type CodeTarget } from '../../core';

/**
 * Developer Mode's code settings, kept for the person on this device: the
 * language (target), whether code is for the layer or the whole frame, and
 * the units, scales and colour format. They stay the same from one
 * selection to the next and from one visit to the next, as in Figma.
 */

export type CodeScope = 'LAYER' | 'FRAME';

export interface DevSettings {
  target: CodeTarget;
  scope: CodeScope;
  options: CodeOptions;
}

export const DEV_SETTINGS_KEY = 'evora.devSettings';
const DEFAULTS: DevSettings = { target: 'CSS', scope: 'LAYER', options: { ...DEFAULT_CODE_OPTIONS } };

/** Settings as stored, made whole: anything unknown falls back to the default. */
export function parseDevSettings(text: string | null): DevSettings {
  if (!text) return { ...DEFAULTS, options: { ...DEFAULTS.options } };
  try {
    const raw = JSON.parse(text) as Record<string, unknown>;
    return {
      target: (CODE_TARGETS as readonly unknown[]).includes(raw.target) ? (raw.target as CodeTarget) : DEFAULTS.target,
      scope: raw.scope === 'FRAME' ? 'FRAME' : 'LAYER',
      options: cleanCodeOptions(raw.options),
    };
  } catch {
    return { ...DEFAULTS, options: { ...DEFAULTS.options } };
  }
}

const read = (): DevSettings => {
  try {
    return parseDevSettings(globalThis.localStorage?.getItem(DEV_SETTINGS_KEY) ?? null);
  } catch {
    return parseDevSettings(null);
  }
};

let current: DevSettings | null = null;
const listeners = new Set<() => void>();

export function getDevSettings(): DevSettings {
  current ??= read();
  return current;
}

export function setDevSettings(change: Partial<Omit<DevSettings, 'options'>> & { options?: Partial<CodeOptions> }): void {
  const before = getDevSettings();
  current = { ...before, ...change, options: { ...before.options, ...change.options } };
  try {
    globalThis.localStorage?.setItem(DEV_SETTINGS_KEY, JSON.stringify(current));
  } catch {
    // Storage may be full or off; the settings still hold for this session.
  }
  for (const listener of listeners) listener();
}

/** Forgets the settings held in memory, so that they are read again from storage (for tests). */
export function resetDevSettings(): void {
  current = null;
}

export function useDevSettings(): DevSettings {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getDevSettings,
    getDevSettings,
  );
}
