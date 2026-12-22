// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { translateRich } from './rich';
import { dateLocale, lowerCase, setTranslations, translate, translateMessage } from './translate';

const german = {
  'Copied {0} to {1}.': 'Nach {1} wurde {0} kopiert.',
  '{0} layer': '{0} Ebene',
  '{0} layers': '{0} Ebenen',
  'Light##font weight': 'Leicht',
  Light: 'Licht',
  'Delete {0} for good?': '{0} endgültig löschen?',
  'This file is damaged.': 'Diese Datei ist beschädigt.',
  '“{0}” in {1} could not be written.': '„{0}“ in {1} konnte nicht geschrieben werden.',
};

afterEach(() => {
  cleanup();
  setTranslations('en', null);
});

describe('looking up a text', () => {
  it('gives the English text back when the language is English', () => {
    expect(translate('Copied {0} to {1}.', 'A', 'B')).toBe('Copied A to B.');
    expect(translate([['{0} layer', '{0} layers'], [0, 2]], 1, 0)).toBe('1 layer');
    expect(translate('Light##font weight')).toBe('Light');
    expect(dateLocale('en-GB')).toBe('en-GB');
  });

  it('puts the values where the translation has them, and picks the form', () => {
    setTranslations('de', german);
    expect(translate('Copied {0} to {1}.', 'A', 'B')).toBe('Nach B wurde A kopiert.');
    expect(translate([['{0} layer', '{0} layers'], [0, 2]], 3, 1)).toBe('3 Ebenen');
    expect(dateLocale('en-GB')).toBe('de');
  });

  it('tells two meanings of a word apart, and falls back to English', () => {
    setTranslations('de', german);
    expect([translate('Light'), translate('Light##font weight'), translate('Bold##font weight')]).toEqual(['Licht', 'Leicht', 'Bold']);
    expect(translate('Not translated yet: {0}', 5)).toBe('Not translated yet: 5');
    // A word that every object has is no translation.
    expect(translate('constructor')).toBe('constructor');
  });

  it('does not take the values for places of their own', () => {
    setTranslations('de', german);
    expect(translate('Copied {0} to {1}.', '{1}', 'B')).toBe('Nach B wurde {1} kopiert.');
  });

  it('keeps the capitals of German nouns in the middle of a sentence', () => {
    expect(lowerCase('Fill')).toBe('fill');
    setTranslations('de', german);
    expect(lowerCase('Füllung')).toBe('Füllung');
  });

  it('keeps the elements inside a sentence', () => {
    setTranslations('de', german);
    const { container } = render(<p>{translateRich('Delete {0} for good?', <strong>Logo</strong>)}</p>);
    expect(container.innerHTML).toBe('<p><strong>Logo</strong> endgültig löschen?</p>');
  });
});

describe('translating a finished message', () => {
  it('finds it whole, or by its pattern, and otherwise leaves it', () => {
    setTranslations('de', german);
    expect(translateMessage('This file is damaged.')).toBe('Diese Datei ist beschädigt.');
    expect(translateMessage('“Logo.evora” in C:\\Work could not be written.')).toBe('„Logo.evora“ in C:\\Work konnte nicht geschrieben werden.');
    expect(translateMessage('Something else happened.')).toBe('Something else happened.');
  });
});
