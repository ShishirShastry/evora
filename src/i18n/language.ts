import { isLanguage, type Language } from './languages';
import { setTranslations } from './translate';

/** The interface language chosen on this device, kept in the browser's local storage; never part of a document. */
const KEY = 'evora:language';

export function savedLanguage(): Language {
  try {
    const saved = localStorage.getItem(KEY);
    return isLanguage(saved) ? saved : 'en';
  } catch {
    return 'en';
  }
}

export function saveLanguage(language: Language): void {
  try {
    localStorage.setItem(KEY, language);
  } catch {
    // Storage full or unavailable: the choice simply is not remembered.
  }
}

/** Each language's words are a file of their own, fetched only when it is the one chosen. */
const LOCALES = import.meta.glob<{ default: Record<string, string> }>('./locales/*.json');

/**
 * Loads the words of the chosen language. It has to finish before any module
 * of the interface is loaded, since some of their texts are constants. If the
 * file cannot be fetched, the interface is in English.
 */
export async function loadLanguage(language: Language = savedLanguage()): Promise<void> {
  if (language === 'en') return;
  try {
    const load = LOCALES[`./locales/${language}.json`];
    if (!load) return;
    setTranslations(language, (await load()).default);
    // On the body, not the root element: a canvas that is not on the page picks its glyphs by the
    // root's language, and a design must look the same whatever language the interface is in. The
    // canvases on the page have `lang="en"` for the same reason.
    document.body.lang = language;
  } catch {
    setTranslations('en', null);
  }
}

/** The language dialog opens on this event. */
export const LANGUAGE_EVENT = 'evora:language-dialog';

export function openLanguageDialog(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(LANGUAGE_EVENT));
}
