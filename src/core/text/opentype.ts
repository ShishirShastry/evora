/**
 * OpenType features and variable font axes of text (Figma's "Type details"):
 * which features there are, how they are stored and checked, and how they
 * become CSS. Stored on a text layer and on its ranges as optional maps
 * (absent = the font's defaults, no schema version bump):
 *
 *   fontFeatures:   { liga: 0, tnum: 1, ss01: 1 }   OpenType tag → 0 (off) or 1.. (on, or an alternate's number)
 *   fontVariations: { wght: 550, wdth: 87.5 }       axis tag → value on the font's own scale
 *
 * A range's map is merged over the layer's, tag by tag.
 */

export type FontFeatures = Record<string, number>;
export type FontVariations = Record<string, number>;

export type FeatureGroup = 'LETTERS' | 'NUMBERS' | 'POSITION' | 'CAPS' | 'STYLISTIC_SETS' | 'CHARACTER_VARIANTS';

export interface FeatureInfo {
  tag: string;
  label: string;
  group: FeatureGroup;
  /** On unless turned off (ligatures, contextual alternates, kerning). */
  onByDefault?: boolean;
}

const named: FeatureInfo[] = [
  { tag: 'liga', label: 'Standard ligatures', group: 'LETTERS', onByDefault: true },
  { tag: 'clig', label: 'Contextual ligatures', group: 'LETTERS', onByDefault: true },
  { tag: 'calt', label: 'Contextual alternates', group: 'LETTERS', onByDefault: true },
  { tag: 'kern', label: 'Kerning', group: 'LETTERS', onByDefault: true },
  { tag: 'dlig', label: 'Discretionary ligatures', group: 'LETTERS' },
  { tag: 'hlig', label: 'Historical ligatures', group: 'LETTERS' },
  { tag: 'case', label: 'Case-sensitive forms', group: 'LETTERS' },
  { tag: 'salt', label: 'Stylistic alternates', group: 'LETTERS' },
  { tag: 'swsh', label: 'Swashes', group: 'LETTERS' },
  { tag: 'titl', label: 'Titling alternates', group: 'LETTERS' },
  { tag: 'lnum', label: 'Lining numbers', group: 'NUMBERS' },
  { tag: 'onum', label: 'Old-style numbers', group: 'NUMBERS' },
  { tag: 'pnum', label: 'Proportional numbers', group: 'NUMBERS' },
  { tag: 'tnum', label: 'Tabular numbers', group: 'NUMBERS' },
  { tag: 'frac', label: 'Fractions', group: 'NUMBERS' },
  { tag: 'afrc', label: 'Stacked fractions', group: 'NUMBERS' },
  { tag: 'ordn', label: 'Ordinals', group: 'NUMBERS' },
  { tag: 'zero', label: 'Slashed zero', group: 'NUMBERS' },
  { tag: 'sups', label: 'Superscript', group: 'POSITION' },
  { tag: 'subs', label: 'Subscript', group: 'POSITION' },
  { tag: 'sinf', label: 'Scientific inferiors', group: 'POSITION' },
  { tag: 'numr', label: 'Numerators', group: 'POSITION' },
  { tag: 'dnom', label: 'Denominators', group: 'POSITION' },
  { tag: 'smcp', label: 'Small caps', group: 'CAPS' },
  { tag: 'c2sc', label: 'Capitals to small caps', group: 'CAPS' },
  { tag: 'pcap', label: 'Petite caps', group: 'CAPS' },
  { tag: 'c2pc', label: 'Capitals to petite caps', group: 'CAPS' },
  { tag: 'unic', label: 'Unicase', group: 'CAPS' },
];

for (let i = 1; i <= 20; i++) named.push({ tag: `ss${String(i).padStart(2, '0')}`, label: `Stylistic set ${i}`, group: 'STYLISTIC_SETS' });
for (let i = 1; i <= 99; i++) named.push({ tag: `cv${String(i).padStart(2, '0')}`, label: `Character variant ${i}`, group: 'CHARACTER_VARIANTS' });

/** Every feature the Type details panel knows, in the order it lists them. */
export const FONT_FEATURES: readonly FeatureInfo[] = named;
const byTag = new Map(named.map((info) => [info.tag, info]));

export function featureInfo(tag: string): FeatureInfo | undefined {
  return byTag.get(tag);
}

/** The features of a list the font has (`available`), in catalogue order; null `available` (not known) offers all named ones but the 99 character variants. */
export function offeredFeatures(available: readonly string[] | null): FeatureInfo[] {
  if (available === null) return named.filter((info) => info.group !== 'CHARACTER_VARIANTS');
  const has = new Set(available);
  return named.filter((info) => has.has(info.tag));
}

const TAG = /^[a-zA-Z0-9 ]{4}$/;
const MAX_ENTRIES = 64;

/** Reads a stored feature map; drops what is not a tag → whole number 0..99. Undefined when nothing is left. */
export function readFontFeatures(raw: unknown): FontFeatures | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const out: FontFeatures = {};
  let count = 0;
  for (const [tag, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_ENTRIES || !TAG.test(tag)) continue;
    const number = typeof value === 'boolean' ? (value ? 1 : 0) : value;
    if (typeof number !== 'number' || !Number.isFinite(number)) continue;
    out[tag] = Math.round(Math.min(99, Math.max(0, number)));
    count++;
  }
  return count > 0 ? out : undefined;
}

/** Reads a stored axis map; drops what is not a tag → finite number. Undefined when nothing is left. */
export function readFontVariations(raw: unknown): FontVariations | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined;
  const out: FontVariations = {};
  let count = 0;
  for (const [tag, value] of Object.entries(raw as Record<string, unknown>)) {
    if (count >= MAX_ENTRIES || !TAG.test(tag) || typeof value !== 'number' || !Number.isFinite(value)) continue;
    out[tag] = Math.min(10000, Math.max(-10000, value));
    count++;
  }
  return count > 0 ? out : undefined;
}

/** A range's map over the layer's, tag by tag; null when both are empty. */
export function mergeTagMaps(layer: Record<string, number> | undefined, range: Record<string, number> | undefined): Record<string, number> | null {
  if (!layer && !range) return null;
  const out = { ...layer, ...range };
  return Object.keys(out).length > 0 ? out : null;
}

/** Whether a feature is on in a map, counting the ones that are on by default. */
export function isFeatureOn(features: FontFeatures | null | undefined, tag: string): boolean {
  const value = features?.[tag];
  if (value === undefined) return featureInfo(tag)?.onByDefault === true;
  return value > 0;
}

/** The features that change anything (differ from the font's defaults). */
export function activeFeatures(features: FontFeatures | null | undefined): FontFeatures {
  const out: FontFeatures = {};
  if (!features) return out;
  for (const tag of Object.keys(features).sort()) {
    const value = features[tag] as number;
    const byDefault = featureInfo(tag)?.onByDefault === true;
    if (byDefault ? value === 0 : value > 0) out[tag] = value;
  }
  return out;
}

/** CSS `font-feature-settings`, or '' when the defaults apply. */
export function featureSettingsCss(features: FontFeatures | null | undefined): string {
  return Object.entries(activeFeatures(features))
    .map(([tag, value]) => `"${tag}" ${value}`)
    .join(', ');
}

/** CSS `font-variation-settings`, or '' without axes. */
export function variationSettingsCss(variations: FontVariations | null | undefined): string {
  if (!variations) return '';
  return Object.keys(variations)
    .sort()
    .map((tag) => `"${tag}" ${Math.round((variations[tag] as number) * 1000) / 1000}`)
    .join(', ');
}

/** What a 2D canvas can do by itself: its caps setting. The rest needs a shaping engine. */
export function canvasVariantCaps(features: FontFeatures | null | undefined): 'normal' | 'small-caps' | 'all-small-caps' | 'petite-caps' | 'all-petite-caps' | 'unicase' | 'titling-caps' {
  if (isFeatureOn(features, 'smcp') && isFeatureOn(features, 'c2sc')) return 'all-small-caps';
  if (isFeatureOn(features, 'smcp')) return 'small-caps';
  if (isFeatureOn(features, 'pcap') && isFeatureOn(features, 'c2pc')) return 'all-petite-caps';
  if (isFeatureOn(features, 'pcap')) return 'petite-caps';
  if (isFeatureOn(features, 'unic')) return 'unicase';
  if (isFeatureOn(features, 'titl')) return 'titling-caps';
  return 'normal';
}

/** Whether text in these settings must be shaped by Evora (glyph by glyph) rather than drawn with `fillText`. */
export function needsShaping(features: FontFeatures | null | undefined, variations: FontVariations | null | undefined): boolean {
  if (variations && Object.keys(variations).length > 0) return true;
  // Caps features alone are drawn by the canvas itself (`canvasVariantCaps`), which also fakes them where the font has none.
  return Object.keys(activeFeatures(features)).some((tag) => !CANVAS_CAPS.has(tag));
}

/** Features a canvas does itself through `fontVariantCaps`. */
const CANVAS_CAPS: ReadonlySet<string> = new Set(['smcp', 'c2sc', 'pcap', 'c2pc', 'unic', 'titl']);

/** Named axes with friendly labels (custom axes keep their tag or the font's own name). */
export const AXIS_LABELS: Readonly<Record<string, string>> = { wght: 'Weight', wdth: 'Width', slnt: 'Slant', ital: 'Italic', opsz: 'Optical size' };

/** Figma-like grouped choices for the panel: which features a choice turns on and which it turns off. */
export interface FeatureChoice {
  label: string;
  on: string[];
  off: string[];
}

export const NUMBER_STYLE: readonly FeatureChoice[] = [
  { label: 'Default', on: [], off: ['lnum', 'onum'] },
  { label: 'Lining', on: ['lnum'], off: ['onum'] },
  { label: 'Old-style', on: ['onum'], off: ['lnum'] },
];
export const NUMBER_SPACING: readonly FeatureChoice[] = [
  { label: 'Default', on: [], off: ['pnum', 'tnum'] },
  { label: 'Proportional', on: ['pnum'], off: ['tnum'] },
  { label: 'Tabular', on: ['tnum'], off: ['pnum'] },
];
export const POSITION: readonly FeatureChoice[] = [
  { label: 'None', on: [], off: ['sups', 'subs', 'sinf'] },
  { label: 'Superscript', on: ['sups'], off: ['subs', 'sinf'] },
  { label: 'Subscript', on: ['subs'], off: ['sups', 'sinf'] },
];
export const CAPS: readonly FeatureChoice[] = [
  { label: 'None', on: [], off: ['smcp', 'c2sc'] },
  { label: 'Small caps', on: ['smcp'], off: ['c2sc'] },
  { label: 'All small caps', on: ['smcp', 'c2sc'], off: [] },
];

/** Applies a choice to a feature map: its features on, the others of its group taken out. */
export function applyChoice(features: FontFeatures | null | undefined, choice: FeatureChoice): FontFeatures {
  const out: FontFeatures = { ...features };
  for (const tag of choice.off) delete out[tag];
  for (const tag of choice.on) out[tag] = 1;
  return out;
}

/** Which choice of a group a map is at (the first whose features are all on); 0 when none. */
export function choiceIndex(features: FontFeatures | null | undefined, choices: readonly FeatureChoice[]): number {
  for (let i = choices.length - 1; i > 0; i--) if ((choices[i] as FeatureChoice).on.every((tag) => isFeatureOn(features, tag))) return i;
  return 0;
}

/**
 * CSS for a text's OpenType features and variable axes, as Dev Mode writes
 * it: the `font-variant-*` keywords where one says exactly what the features
 * do, `font-kerning: none` for kerning off, `font-feature-settings` for the
 * rest (stylistic sets, character variants, alternates by number), and
 * `font-variation-settings` for the axes. Property and value pairs, in order.
 */
export function fontFeatureCss(features: FontFeatures | null | undefined, variations: FontVariations | null | undefined): [string, string][] {
  const left = { ...activeFeatures(features) };
  const out: [string, string][] = [];
  const take = (tag: string, value = 1): boolean => {
    if (left[tag] !== value) return false;
    delete left[tag];
    return true;
  };
  const ligatures: string[] = [];
  if (left.liga === 0 && left.clig === 0) {
    delete left.liga;
    delete left.clig;
    ligatures.push('no-common-ligatures');
  }
  if (take('dlig')) ligatures.push('discretionary-ligatures');
  if (take('hlig')) ligatures.push('historical-ligatures');
  if (take('calt', 0)) ligatures.push('no-contextual');
  if (ligatures.length > 0) out.push(['font-variant-ligatures', ligatures.join(' ')]);
  const numeric: string[] = [];
  // Each pair is one CSS choice: with both on, the features are written as settings instead.
  for (const [a, b, wordA, wordB] of [
    ['lnum', 'onum', 'lining-nums', 'oldstyle-nums'],
    ['pnum', 'tnum', 'proportional-nums', 'tabular-nums'],
    ['frac', 'afrc', 'diagonal-fractions', 'stacked-fractions'],
  ] as const) {
    if (left[a] === 1 && left[b] !== 1 && take(a)) numeric.push(wordA);
    else if (left[b] === 1 && left[a] !== 1 && take(b)) numeric.push(wordB);
  }
  if (take('ordn')) numeric.push('ordinal');
  if (take('zero')) numeric.push('slashed-zero');
  if (numeric.length > 0) out.push(['font-variant-numeric', numeric.join(' ')]);
  const caps = canvasVariantCaps(left);
  if (caps !== 'normal') {
    out.push(['font-variant-caps', caps]);
    const used: Record<string, string[]> = {
      'all-small-caps': ['smcp', 'c2sc'],
      'small-caps': ['smcp'],
      'all-petite-caps': ['pcap', 'c2pc'],
      'petite-caps': ['pcap'],
      unicase: ['unic'],
      'titling-caps': ['titl'],
    };
    for (const tag of used[caps] ?? []) delete left[tag];
  }
  if (left.sups === 1 && left.subs !== 1 && take('sups')) out.push(['font-variant-position', 'super']);
  else if (left.subs === 1 && left.sups !== 1 && take('subs')) out.push(['font-variant-position', 'sub']);
  if (take('kern', 0)) out.push(['font-kerning', 'none']);
  const rest = featureSettingsCss(left);
  if (rest) out.push(['font-feature-settings', rest]);
  const axes = variationSettingsCss(variations);
  if (axes) out.push(['font-variation-settings', axes]);
  return out;
}

/** An axis or feature tag as the 32-bit number Core Text keys variation axes by. */
export function tagNumber(tag: string): number {
  let n = 0;
  for (let i = 0; i < 4; i++) n = n * 256 + (tag.charCodeAt(i) || 32);
  return n;
}
