import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { currentLanguage, setTranslations, translateMessage } from '../src/i18n/translate.js';
import { APP_ROOT } from './paths.js';

/**
 * The words of the main process (menus, the system's dialogs) in the language
 * of the interface, from the same files as the app's pages. The main process
 * is not built by Vite, so its texts are translated here once they are whole,
 * just before they are shown; one without a translation stays in English.
 */

export function useWords(language: string): void {
  if (language === currentLanguage()) return;
  if (language === 'en') return setTranslations('en', null);
  try {
    // `language` is one of the languages of the app (electron/settings.ts), so this names no other file.
    setTranslations(language, JSON.parse(readFileSync(join(APP_ROOT, 'src', 'i18n', 'locales', `${language}.json`), 'utf8')) as Record<string, string>);
  } catch {
    setTranslations('en', null);
  }
}

export const say = translateMessage;

interface DialogWords {
  title?: string;
  message?: string;
  detail?: string;
  buttons?: string[];
  filters?: { name: string; extensions: string[] }[];
}

/** The options of a system dialog, with their texts in the chosen language. */
export function inWords<T extends DialogWords>(options: T): T {
  const said = { ...options };
  if (said.title) said.title = say(said.title);
  if (said.message) said.message = say(said.message);
  if (said.detail) said.detail = say(said.detail);
  if (said.buttons) said.buttons = said.buttons.map(say);
  if (said.filters) said.filters = said.filters.map((filter) => ({ ...filter, name: say(filter.name) }));
  return said;
}
