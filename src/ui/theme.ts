import type { Theme } from '../persistence/prefs';

/**
 * Switches the colours of the application. Every colour of its chrome comes
 * from CSS variables, and each theme is a set of values for them, chosen by
 * this attribute on the document's root element.
 */
export function applyTheme(theme: Theme): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.theme = theme;
  document.documentElement.style.colorScheme = theme;
}

/** Turns enhanced contrast on or off: stronger lines, text and focus rings (`:root[data-contrast="more"]`). */
export function applyContrast(more: boolean): void {
  if (typeof document === 'undefined') return;
  if (more) document.documentElement.dataset.contrast = 'more';
  else delete document.documentElement.dataset.contrast;
}

type MediaQuery = Pick<MediaQueryList, 'matches'> & { addEventListener?: MediaQueryList['addEventListener']; removeEventListener?: MediaQueryList['removeEventListener'] };
export type MatchMedia = (q: string) => MediaQuery | null;

function query(text: string, match?: MatchMedia): MediaQuery | null {
  if (match) return match(text);
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(text) : null;
}

/** The system's theme now: dark unless it asks for light. */
export function systemTheme(match?: MatchMedia): Theme {
  return query('(prefers-color-scheme: light)', match)?.matches ? 'light' : 'dark';
}

/** Whether the system asks for more contrast (Windows high contrast, macOS "Increase contrast"). */
export function systemWantsContrast(match?: MatchMedia): boolean {
  return query('(prefers-contrast: more)', match)?.matches === true || query('(forced-colors: active)', match)?.matches === true;
}

/** Calls `changed` whenever the system's theme or contrast setting changes. Returns a function that stops listening. */
export function watchSystemAppearance(changed: () => void, match?: MatchMedia): () => void {
  const queries = ['(prefers-color-scheme: light)', '(prefers-contrast: more)', '(forced-colors: active)'].map((q) => query(q, match)).filter((q): q is MediaQuery => q !== null);
  for (const q of queries) q.addEventListener?.('change', changed);
  return () => {
    for (const q of queries) q.removeEventListener?.('change', changed);
  };
}
