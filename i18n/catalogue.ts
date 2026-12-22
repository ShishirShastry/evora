import { existsSync, globSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHOWN_NAMES } from './rules.ts';
import { transformSource } from './transform.ts';

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const LOCALES = path.join(ROOT, 'src/i18n/locales');

/** Every English text of the interface, with the places ("file:line") it is in. */
export function catalogue(root = ROOT): Map<string, string[]> {
  const texts = new Map<string, string[]>();
  const add = (text: string, place: string): void => {
    const places = texts.get(text);
    if (places) places.push(place);
    else texts.set(text, [place]);
  };
  for (const found of globSync(['src/**/*.{ts,tsx}', 'server/*.ts', 'electron/*.ts'], { cwd: root }).sort()) {
    const file = found.split(path.sep).join('/');
    for (const { forms, line } of transformSource(file, readFileSync(path.join(root, file), 'utf8')).texts) for (const form of forms) add(form, `${file}:${line}`);
  }
  for (const name of SHOWN_NAMES) add(name, 'i18n/rules.ts');
  return texts;
}

export type Locale = Record<string, string>;

export const localeFile = (tag: string): string => path.join(LOCALES, `${tag}.json`);

export function localeTags(): string[] {
  return readdirSync(LOCALES).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5)).sort();
}

export function readLocale(tag: string): Locale {
  return existsSync(localeFile(tag)) ? (JSON.parse(readFileSync(localeFile(tag), 'utf8')) as Locale) : {};
}

const placeholders = (text: string): string[] => [...new Set(text.match(/\{\d+\}/g) ?? [])].sort();

/** What is wrong with a translation, or null: it must hold the same values as the English, and no others. */
export function problemWith(text: string, translation: string): string | null {
  if (!translation.trim()) return 'is empty';
  const wanted = placeholders(text).join(' ');
  const got = placeholders(translation).join(' ');
  if (wanted !== got) return `has the values ${got || 'none'} where the English has ${wanted || 'none'}`;
  if (translation.includes('##')) return 'keeps the note after ##, which is only for translators';
  return null;
}
