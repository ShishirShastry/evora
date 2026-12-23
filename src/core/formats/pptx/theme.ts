import type { RGB } from '../../document/schema';
import { elements, localName, type XmlElement } from '../../import/xml';
import { clamp01 } from '../common';

/** Colours and themes of a PowerPoint file: what a colour element says, and the palette and fonts it may refer to. */

export const child = (element: XmlElement | undefined | null, name: string): XmlElement | undefined => (element ? elements(element).find((each) => localName(each.name) === name) : undefined);
export const childrenOf = (element: XmlElement | undefined | null, name: string): XmlElement[] => (element ? elements(element).filter((each) => localName(each.name) === name) : []);
/** An attribute by its name without a prefix ("r:embed" and "embed" alike). */
export function attribute(element: XmlElement | undefined, name: string): string | undefined {
  if (!element) return undefined;
  if (Object.hasOwn(element.attributes, name)) return element.attributes[name];
  for (const key in element.attributes) if (localName(key) === name) return element.attributes[key];
  return undefined;
}

export interface Theme {
  name: string;
  /** dk1, lt1, dk2, lt2, accent1…6, hlink, folHlink. */
  colors: Map<string, RGB>;
  major: string | null;
  minor: string | null;
  fills: XmlElement[];
  lines: XmlElement[];
  effects: XmlElement[];
  backgrounds: XmlElement[];
}

export interface Color {
  color: RGB;
  alpha: number;
  /** The place in the theme it is exactly the colour of ("accent1"). */
  slot?: string;
}

/** What a colour element needs to be read: the theme, how the slide maps names to it, and the colour a style is used with. */
export interface Palette {
  theme: Theme;
  map: ReadonlyMap<string, string>;
  own?: Color | null;
}

export const DEFAULT_MAP: ReadonlyMap<string, string> = new Map([['bg1', 'lt1'], ['tx1', 'dk1'], ['bg2', 'lt2'], ['tx2', 'dk2']]);
const DEFAULT_COLORS: readonly [string, string][] = [['dk1', '000000'], ['lt1', 'FFFFFF'], ['dk2', '44546A'], ['lt2', 'E7E6E6'], ['accent1', '4472C4'], ['accent2', 'ED7D31'], ['accent3', 'A5A5A5'], ['accent4', 'FFC000'], ['accent5', '5B9BD5'], ['accent6', '70AD47'], ['hlink', '0563C1'], ['folHlink', '954F72']];

/** The preset colours files really use; the rest are shades of these names (`dkBlue`, `ltGray`) and handled by their stem. */
const NAMED = new Map<string, string>(Object.entries({ black: '000000', white: 'FFFFFF', red: 'FF0000', green: '008000', lime: '00FF00', blue: '0000FF', yellow: 'FFFF00', cyan: '00FFFF', aqua: '00FFFF', magenta: 'FF00FF', fuchsia: 'FF00FF', gray: '808080', grey: '808080', silver: 'C0C0C0', orange: 'FFA500', purple: '800080', maroon: '800000', navy: '000080', teal: '008080', olive: '808000', brown: 'A52A2A', pink: 'FFC0CB', gold: 'FFD700', violet: 'EE82EE', indigo: '4B0082', beige: 'F5F5DC', tan: 'D2B48C', coral: 'FF7F50', salmon: 'FA8072', khaki: 'F0E68C', crimson: 'DC143C', turquoise: '40E0D0', tomato: 'FF6347', whiteSmoke: 'F5F5F5', lightGray: 'D3D3D3', ltGray: 'D3D3D3', darkGray: 'A9A9A9', dkGray: 'A9A9A9', dimGray: '696969', darkBlue: '00008B', dkBlue: '00008B', lightBlue: 'ADD8E6', ltBlue: 'ADD8E6', darkRed: '8B0000', dkRed: '8B0000', darkGreen: '006400', dkGreen: '006400', lightGreen: '90EE90', ltGreen: '90EE90', darkOrange: 'FF8C00', royalBlue: '4169E1', steelBlue: '4682B4', skyBlue: '87CEEB', deepSkyBlue: '00BFFF', slateGray: '708090' }));

export function hexColor(text: string | undefined): RGB | null {
  if (!text || !/^[0-9a-f]{6}$/i.test(text)) return null;
  const at = (i: number): number => parseInt(text.slice(i, i + 2), 16) / 255;
  return { r: at(0), g: at(2), b: at(4) };
}

export const toLinear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
export const fromLinear = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

function toHsl({ r, g, b }: RGB): [number, number, number] {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function fromHsl(h: number, s: number, l: number): RGB {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const at = (t: number): number => {
    const u = ((t % 1) + 1) % 1;
    return u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p;
  };
  return { r: at(h + 1 / 3), g: at(h), b: at(h - 1 / 3) };
}

const part = (element: XmlElement): number => {
  const text = attribute(element, 'val') ?? '';
  const value = text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : Number(text) / 100_000;
  return Number.isFinite(value) ? Math.min(100, Math.max(-100, value)) : 0;
};

/** The colour an element holds (`a:solidFill`, a gradient stop…); null when it holds none. */
export function colorIn(parent: XmlElement | undefined | null, palette: Palette): Color | null {
  if (!parent) return null;
  for (const element of elements(parent)) {
    const kind = localName(element.name);
    const value = attribute(element, 'val');
    let found: Color | null = null;
    if (kind === 'srgbClr') {
      const color = hexColor(value);
      found = color && { color, alpha: 1 };
    } else if (kind === 'schemeClr') {
      if (value === 'phClr') found = palette.own ? { ...palette.own } : null;
      else {
        const slot = palette.map.get(value ?? '') ?? value ?? '';
        const color = palette.theme.colors.get(slot);
        found = color ? { color, alpha: 1, slot } : null;
      }
    } else if (kind === 'sysClr') {
      const color = hexColor(attribute(element, 'lastClr')) ?? hexColor(value === 'window' ? 'FFFFFF' : '000000');
      found = color && { color, alpha: 1 };
    } else if (kind === 'prstClr') {
      const color = hexColor(NAMED.get(value ?? '') ?? '808080');
      found = color && { color, alpha: 1 };
    } else if (kind === 'scrgbClr') {
      const at = (key: string): number => {
        const text = attribute(element, key) ?? '0';
        return clamp01(fromLinear(clamp01(text.endsWith('%') ? Number(text.slice(0, -1)) / 100 : Number(text) / 100_000)));
      };
      found = { color: { r: at('r'), g: at('g'), b: at('b') }, alpha: 1 };
    } else if (kind === 'hslClr') {
      const at = (key: string, of: number): number => clamp01(Number((attribute(element, key) ?? '0').replace('%', '')) / of);
      found = { color: fromHsl(at('hue', 21_600_000), at('sat', 100_000), at('lum', 100_000)), alpha: 1 };
    } else continue;
    return found && changed(found, element);
  }
  return null;
}

/** A colour with the changes written inside it: lighter, darker, see-through. */
function changed(from: Color, element: XmlElement): Color {
  let { color, alpha } = from;
  let slot = from.slot;
  for (const change of elements(element).slice(0, 20)) {
    const by = part(change);
    const kind = localName(change.name);
    const hsl = (edit: (h: number, s: number, l: number) => [number, number, number]): void => {
      const [h, s, l] = edit(...toHsl(color));
      color = fromHsl(h, clamp01(s), clamp01(l));
    };
    if (kind === 'alpha') alpha = clamp01(by);
    else if (kind === 'alphaMod') alpha = clamp01(alpha * by);
    else if (kind === 'alphaOff') alpha = clamp01(alpha + by);
    else if (kind === 'lumMod') hsl((h, s, l) => [h, s, l * by]);
    else if (kind === 'lumOff') hsl((h, s, l) => [h, s, l + by]);
    else if (kind === 'lum') hsl((h, s) => [h, s, by]);
    else if (kind === 'satMod') hsl((h, s, l) => [h, s * by, l]);
    else if (kind === 'satOff') hsl((h, s, l) => [h, s + by, l]);
    else if (kind === 'hueOff') hsl((h, s, l) => [h + (by * 100_000) / 21_600_000, s, l]);
    else if (kind === 'shade' || kind === 'tint') {
      const to = kind === 'shade' ? 0 : 1;
      const mix = (v: number): number => clamp01(fromLinear(clamp01(toLinear(v) * by + to * (1 - by))));
      color = { r: mix(color.r), g: mix(color.g), b: mix(color.b) };
    } else if (kind === 'inv') color = { r: 1 - color.r, g: 1 - color.g, b: 1 - color.b };
    else if (kind === 'gray') {
      const y = 0.299 * color.r + 0.587 * color.g + 0.114 * color.b;
      color = { r: y, g: y, b: y };
    } else continue;
    // Not the theme's colour any more, but one made from it.
    slot = undefined;
  }
  return slot === undefined ? { color, alpha } : { color, alpha, slot };
}

export function readTheme(root: XmlElement | null): Theme {
  const parts = child(root, 'themeElements');
  const scheme = child(parts, 'clrScheme');
  const colors = new Map<string, RGB>(DEFAULT_COLORS.map(([slot, hex]) => [slot, hexColor(hex) as RGB]));
  const none: Palette = { theme: { name: '', colors: new Map(), major: null, minor: null, fills: [], lines: [], effects: [], backgrounds: [] }, map: new Map() };
  for (const slot of scheme ? elements(scheme).slice(0, 20) : []) {
    const found = colorIn(slot, none);
    if (found && colors.has(localName(slot.name))) colors.set(localName(slot.name), found.color);
  }
  const fonts = child(parts, 'fontScheme');
  const face = (tag: string): string | null => attribute(child(child(fonts, tag), 'latin'), 'typeface') || null;
  const formats = child(parts, 'fmtScheme');
  const list = (tag: string): XmlElement[] => {
    const found = child(formats, tag);
    return found ? elements(found) : [];
  };
  return { name: attribute(scheme, 'name') || (root && attribute(root, 'name')) || 'Theme', colors, major: face('majorFont'), minor: face('minorFont'), fills: list('fillStyleLst'), lines: list('lnStyleLst'), effects: list('effectStyleLst'), backgrounds: list('bgFillStyleLst') };
}
