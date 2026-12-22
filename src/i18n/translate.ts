/**
 * Looks up the words of the interface in the language chosen on this device.
 *
 * Nothing calls this by hand for ordinary text: `i18n/plugin.ts` turns the
 * English texts of the source into these calls when the app is built. Text
 * that only exists while the app runs (a message from the server) goes
 * through `translateMessage`.
 *
 * The language is set once, before the interface is loaded, and changing it
 * reloads the page; so a text can be looked up anywhere, also in a constant.
 *
 * This file imports nothing: `src/core` uses it, and so does the desktop
 * app's main process, which compiles it with its own settings.
 */

let language = 'en';
let words: Readonly<Record<string, string>> | null = null;
let patterns: { match: RegExp; form: string }[] | null = null;

export function setTranslations(tag: string, translations: Readonly<Record<string, string>> | null): void {
  language = tag;
  words = translations;
  patterns = null;
}

export function currentLanguage(): string {
  return language;
}

/** What dates and numbers are written for: the chosen language, or for English whatever `otherwise` is (undefined: as the device has it). */
export function dateLocale(otherwise?: string): string | undefined {
  return language === 'en' ? otherwise : language;
}

/** A text with several forms: which one is chosen by the arguments whose count is not 0. */
export type Forms = readonly [forms: readonly string[], counts: readonly number[]];

/** A meaning noted after a text ("Light##font weight") tells two uses of one English word apart; it is never shown. */
function english(text: string): string {
  const at = text.indexOf('##');
  return at < 0 ? text : text.slice(0, at);
}

/** The text in the chosen language, or in English, with places for its values. */
export function lookUp(text: string | Forms, values: readonly unknown[]): string {
  let form: string;
  if (typeof text === 'string') form = text;
  else {
    const [forms, counts] = text;
    let index = 0;
    counts.forEach((count, at) => {
      if (count > 0) index = index * count + (values[at] as number);
    });
    form = forms[index] ?? '';
  }
  if (words && Object.hasOwn(words, form)) return words[form] || english(form);
  return english(form);
}

export const PLACE = /\{(\d+)\}/g;

/** The text in the chosen language, with its values put in. */
export function translate(text: string | Forms, ...values: unknown[]): string {
  const found = lookUp(text, values);
  return values.length === 0 ? found : found.replace(PLACE, (place, index: string) => (Number(index) < values.length ? String(values[Number(index)]) : place));
}

/** A name in lower case, for the middle of a sentence. German writes its nouns with a capital there too. */
export function lowerCase(text: string): string {
  return language === 'de' ? text : text.toLowerCase();
}

/**
 * A finished English message (from the collaboration server or the desktop
 * app) in the chosen language: found whole, or as a text whose values can be
 * read back out of it. English when it is neither.
 */
export function translateMessage(message: string): string {
  if (!words) return message;
  if (Object.hasOwn(words, message)) return words[message] || message;
  patterns ??= Object.keys(words)
    // A text that is mostly values would match anything.
    .filter((form) => !form.includes('##') && /\{\d+\}/.test(form) && form.replace(PLACE, '').replace(/[^\p{L}]/gu, '').length >= 10)
    .map((form) => ({ form, match: new RegExp(`^${form.split(PLACE).map((part, index) => (index % 2 === 1 ? '(.+?)' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))).join('')}$`, 's') }))
    // The most particular first.
    .sort((a, b) => b.form.length - a.form.length);
  for (const { form, match } of patterns) {
    const found = match.exec(message);
    if (!found) continue;
    const values: string[] = [];
    [...form.matchAll(PLACE)].forEach((place, index) => {
      values[Number(place[1])] = found[index + 1] ?? '';
    });
    return (words[form] || message).replace(PLACE, (place, index: string) => values[Number(index)] ?? place);
  }
  return message;
}
