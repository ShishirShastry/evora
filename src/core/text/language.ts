/**
 * The language of a text layer: a BCP 47 tag such as "ar" or "pt-BR". It
 * picks the letterforms some fonts have for a language, decides capitals,
 * and goes with the text into the editor, the generated code and exports.
 */

/** Languages offered by name; any other can be typed as its tag. */
export const TEXT_LANGUAGES: readonly (readonly [tag: string, name: string])[] = [
  ['ar', 'Arabic'], ['bn', 'Bengali'], ['bg', 'Bulgarian'], ['ca', 'Catalan'], ['zh-Hans', 'Chinese (Simplified)'], ['zh-Hant', 'Chinese (Traditional)'], ['hr', 'Croatian'], ['cs', 'Czech'], ['da', 'Danish'], ['nl', 'Dutch'], ['en', 'English'], ['en-GB', 'English (UK)'], ['en-US', 'English (US)'], ['fi', 'Finnish'], ['fr', 'French'], ['de', 'German'], ['el', 'Greek'], ['he', 'Hebrew'], ['hi', 'Hindi'], ['hu', 'Hungarian'], ['id', 'Indonesian'], ['it', 'Italian'], ['ja', 'Japanese'], ['kn', 'Kannada'], ['ko', 'Korean'], ['mr', 'Marathi'], ['nb', 'Norwegian'], ['fa', 'Persian'], ['pl', 'Polish'], ['pt', 'Portuguese'], ['pt-BR', 'Portuguese (Brazil)'], ['ro', 'Romanian'], ['ru', 'Russian'], ['sr', 'Serbian'], ['sk', 'Slovak'], ['es', 'Spanish'], ['sv', 'Swedish'], ['ta', 'Tamil'], ['te', 'Telugu'], ['th', 'Thai'], ['tr', 'Turkish'], ['uk', 'Ukrainian'], ['ur', 'Urdu'], ['vi', 'Vietnamese'], ['yi', 'Yiddish'],
];

/** A language tag in its usual form ("AR-eg" is "ar-EG"), or undefined when it is not one. */
export function readLanguage(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 64) return undefined;
  const tag = value.trim().replace(/_/g, '-');
  if (tag === '') return undefined;
  try {
    return Intl.getCanonicalLocales(tag)[0];
  } catch {
    return undefined;
  }
}

/** A language as someone typed it, by name (in English or in the interface's language, `shownIn`) or by tag. Null when it is neither. */
export function languageFromTyped(typed: string, shownIn = 'en'): string | null {
  const text = typed.trim();
  const named = TEXT_LANGUAGES.find(([tag, name]) => [name, languageName(tag, shownIn)].some((known) => known.toLowerCase() === text.toLowerCase()));
  if (named) return named[0];
  // A longer single word is a name we do not know rather than a tag ("Klingon" is well formed).
  if (!/^[a-z]{2,3}([-_]|$)/i.test(text)) return null;
  return readLanguage(text) ?? null;
}

/** The name of a language for people, in the interface's language (`shownIn`), or its tag. */
export function languageName(tag: string, shownIn = 'en'): string {
  const name = TEXT_LANGUAGES.find(([known]) => known === tag)?.[1];
  if (name === undefined || shownIn === 'en') return name ?? tag;
  if (names?.shownIn !== shownIn) names = { shownIn, of: new Intl.DisplayNames([shownIn], { type: 'language', fallback: 'none' }) };
  return names.of.of(tag) ?? name;
}

/** The names in the interface's language, kept once looked up. */
let names: { shownIn: string; of: Intl.DisplayNames } | undefined;

/** Languages that fonts have forms of their own for, by OpenType's names for them. */
const OPENTYPE: Readonly<Record<string, string>> = {
  ar: 'ARA', az: 'AZE', ba: 'BSH', bg: 'BGR', bn: 'BEN', ca: 'CAT', crh: 'CRT', cs: 'CSY', de: 'DEU', el: 'ELL', en: 'ENG', es: 'ESP', fa: 'FAR', fr: 'FRA', he: 'IWR', hi: 'HIN', hu: 'HUN', it: 'ITA', ja: 'JAN', kk: 'KAZ', kn: 'KAN', ko: 'KOR', ks: 'KSH', ku: 'KUR', lt: 'LTH', mk: 'MKD', mr: 'MAR', ne: 'NEP', nl: 'NLD', pl: 'PLK', ps: 'PAS', pt: 'PTG', ro: 'ROM', ru: 'RUS', sd: 'SND', sk: 'SKY', sr: 'SRB', sv: 'SVE', ta: 'TAM', te: 'TEL', tr: 'TRK', tt: 'TAT', uk: 'UKR', ur: 'URD', vi: 'VIT', yi: 'JII',
};

/** OpenType's name for a language, or null when fonts have nothing special for it. */
export function openTypeLanguage(tag: string | undefined): string | null {
  if (!tag) return null;
  const [primary = '', ...rest] = tag.split('-');
  if (primary === 'zh') return rest.includes('HK') ? 'ZHH' : rest.includes('Hant') || rest.includes('TW') || rest.includes('MO') ? 'ZHT' : 'ZHS';
  return OPENTYPE[primary] ?? null;
}
