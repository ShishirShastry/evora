import { describe, expect, it } from 'vitest';
import { menuSpec } from '../electron/menuSpec';
import { LANGUAGES } from '../src/i18n/languages';
import { catalogue, localeTags, problemWith, readLocale } from './catalogue';

describe('translations', () => {
  it('has a file for every language but English, and no other', () => {
    expect(localeTags()).toEqual(LANGUAGES.map(({ tag }) => tag).filter((tag) => tag !== 'en').sort());
  });

  // A text that lacks a translation is shown in English, so a missing one is no failure: `npm run i18n` counts them.
  it.each(localeTags())('%s: every translation holds the values of its English text', (tag) => {
    const problems = Object.entries(readLocale(tag)).flatMap(([text, translation]) => {
      const problem = problemWith(text, translation);
      return problem ? [`${text}: ${problem}`] : [];
    });
    expect(problems).toEqual([]);
  });

  it('lists the words of the desktop app’s menus, so that they can be translated', () => {
    const texts = catalogue();
    const labels = ['win32', 'darwin'].flatMap((platform) => menuSpec(platform).flatMap((menu) => [menu.label, ...menu.items.flatMap((item) => ('label' in item && item.label ? [item.label] : []))]));
    expect([...new Set(labels)].filter((label) => label !== 'Evora' && !texts.has(label))).toEqual([]);
    // It reads the whole source, which takes a few seconds.
  }, 30_000);
});
