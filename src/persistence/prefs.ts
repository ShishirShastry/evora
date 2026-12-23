/**
 * Editor preferences that apply to every file on this device, kept in the
 * browser's local storage. They are per user and never part of a document.
 */

/** The colours of the application itself. The colours of a design are part of its document and do not change with it. */
export type Theme = 'dark' | 'light';

export type ContrastPreference = 'AUTO' | 'MORE' | 'STANDARD';

/** Screen reader support: on, off, or on when the desktop app is told that assistive technology runs. */
export type ReaderPreference = 'AUTO' | 'ON' | 'OFF';

export interface Preferences {
  snapping: boolean;
  pixelSnap: boolean;
  showLayoutGrids: boolean;
  showRulers: boolean;
  /** Draw the pixel grid when zoomed in to 400% or more. */
  showPixelGrid: boolean;
  theme: Theme;
  /** Follow the operating system's light or dark setting, in place of `theme`. */
  followSystemTheme: boolean;
  /** Stronger borders, text and canvas overlays: always, never, or when the system asks for more contrast. */
  contrast: ContrastPreference;
  /** Whether the canvas can be read by a screen reader (src/state/reader.ts). */
  screenReader: ReaderPreference;
  /** Widths of the panels beside the canvas, in pixels. */
  leftPanelWidth: number;
  rightPanelWidth: number;
  /** How far the arrow keys move layers, and with Shift, in pixels. */
  nudgeSmall: number;
  nudgeBig: number;
}

/** The narrowest and widest a side panel can be dragged. */
export const PANEL_WIDTH_MIN = 180;
export const PANEL_WIDTH_MAX = 480;

/** The smallest and largest distance a nudge can be. */
export const NUDGE_MIN = 0.01;
export const NUDGE_MAX = 1000;

export const DEFAULT_PREFERENCES: Preferences = {
  snapping: true,
  pixelSnap: true,
  showLayoutGrids: true,
  showRulers: false,
  showPixelGrid: true,
  theme: 'dark',
  followSystemTheme: false,
  contrast: 'AUTO',
  screenReader: 'AUTO',
  leftPanelWidth: 240,
  rightPanelWidth: 252,
  nudgeSmall: 1,
  nudgeBig: 10,
};

const KEY = 'evora:preferences';
/** Where preferences were kept before the application was renamed Evora; read until they are saved under the new name. */
const LEGACY_KEY = 'open-design:preferences';

function safeLocalStorage(): Storage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined;
  }
}

/** A panel width kept within what a panel can be; anything that is not a number is the fallback. */
export function clampPanelWidth(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.round(Math.min(PANEL_WIDTH_MAX, Math.max(PANEL_WIDTH_MIN, value)));
}

/** A nudge distance kept within its limits, to hundredths of a pixel; anything that is not a positive number is the fallback. */
export function clampNudge(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
  return Math.round(Math.min(NUDGE_MAX, Math.max(NUDGE_MIN, value)) * 100) / 100;
}

export function loadPreferences(storage: Storage | undefined = safeLocalStorage()): Preferences {
  if (!storage) return { ...DEFAULT_PREFERENCES };
  try {
    const parsed = JSON.parse(storage.getItem(KEY) ?? storage.getItem(LEGACY_KEY) ?? '{}') as Record<string, unknown>;
    const flag = (key: 'snapping' | 'pixelSnap' | 'showLayoutGrids' | 'showRulers' | 'showPixelGrid'): boolean =>
      typeof parsed[key] === 'boolean' ? (parsed[key] as boolean) : DEFAULT_PREFERENCES[key];
    return {
      snapping: flag('snapping'),
      pixelSnap: flag('pixelSnap'),
      showLayoutGrids: flag('showLayoutGrids'),
      showRulers: flag('showRulers'),
      showPixelGrid: flag('showPixelGrid'),
      theme: parsed.theme === 'light' ? 'light' : 'dark',
      followSystemTheme: parsed.followSystemTheme === true,
      contrast: parsed.contrast === 'MORE' || parsed.contrast === 'STANDARD' ? parsed.contrast : 'AUTO',
      screenReader: parsed.screenReader === 'ON' || parsed.screenReader === 'OFF' ? parsed.screenReader : 'AUTO',
      leftPanelWidth: clampPanelWidth(parsed.leftPanelWidth, DEFAULT_PREFERENCES.leftPanelWidth),
      rightPanelWidth: clampPanelWidth(parsed.rightPanelWidth, DEFAULT_PREFERENCES.rightPanelWidth),
      nudgeSmall: clampNudge(parsed.nudgeSmall, DEFAULT_PREFERENCES.nudgeSmall),
      nudgeBig: clampNudge(parsed.nudgeBig, DEFAULT_PREFERENCES.nudgeBig),
    };
  } catch {
    return { ...DEFAULT_PREFERENCES };
  }
}

/** Remembers the preferences given; the ones left out stay as they were. */
export function savePreferences(preferences: Partial<Preferences>, storage: Storage | undefined = safeLocalStorage()): void {
  try {
    storage?.setItem(KEY, JSON.stringify({ ...loadPreferences(storage), ...preferences }));
  } catch {
    // Storage full or unavailable: the preference simply is not remembered.
  }
}
