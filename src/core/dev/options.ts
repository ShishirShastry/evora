import { rgbToHsl } from '../color';
import type { RGB } from '../document/schema';

/**
 * How code is written for developers: the units each platform counts in,
 * the scale of those units, the way colours are written, and whether
 * variables are named or only their values given. A developer sets these
 * once (Inspect ▸ Code settings) and every generator follows them.
 *
 * The generators read the options in force through the helpers here, set
 * for the length of one call with `withCodeOptions`; a call made inside
 * another (whole-frame code writes each layer's CSS) keeps the outer
 * call's options.
 */

export type CssUnit = 'px' | 'rem';
export type IosUnit = 'pt' | 'px';
export type AndroidUnit = 'dp' | 'px';
export type AndroidTextUnit = 'sp' | 'dp' | 'px';
export type ColorFormat = 'HEX' | 'RGB' | 'HSL' | 'OKLCH';
export const COLOR_FORMATS: readonly ColorFormat[] = ['HEX', 'RGB', 'HSL', 'OKLCH'];

export interface CodeOptions {
  /** CSS lengths in pixels, or in rem of `remBase` pixels. */
  cssUnit: CssUnit;
  /** How many pixels one rem is: the root font size. */
  remBase: number;
  /** With rem, only type (font size, line height, letter spacing) is in rem; boxes stay in pixels. */
  remTextOnly: boolean;
  /** SwiftUI and UIKit: points, or pixels. */
  iosUnit: IosUnit;
  /** How many design pixels one point is (1 for a design drawn at @1x, 2 for one drawn at @2x). */
  iosScale: number;
  /** Compose and Android XML: density-independent pixels, or pixels. */
  androidUnit: AndroidUnit;
  /** Type on Android: scale-independent pixels (the default, which follow the user's text size), dp, or px. */
  androidTextUnit: AndroidTextUnit;
  /** How many design pixels one dp is. */
  androidScale: number;
  /** How CSS writes a colour. */
  colorFormat: ColorFormat;
  /** Name the variable a value is bound to (`var(--brand)`, `Color.brand`); off gives the raw values only. */
  variables: boolean;
}

export const DEFAULT_CODE_OPTIONS: Readonly<CodeOptions> = {
  cssUnit: 'px',
  remBase: 16,
  remTextOnly: false,
  iosUnit: 'pt',
  iosScale: 1,
  androidUnit: 'dp',
  androidTextUnit: 'sp',
  androidScale: 1,
  colorFormat: 'HEX',
  variables: true,
};

/** Options as given (from storage, say) made whole and sensible: unknown values fall back to the defaults. */
export function cleanCodeOptions(value: unknown): CodeOptions {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
  const pick = <T extends string>(given: unknown, allowed: readonly T[], fallback: T): T => (allowed as readonly unknown[]).includes(given) ? (given as T) : fallback;
  const positive = (given: unknown, fallback: number): number => (typeof given === 'number' && Number.isFinite(given) && given > 0 && given <= 1000 ? given : fallback);
  const d = DEFAULT_CODE_OPTIONS;
  return {
    cssUnit: pick(raw.cssUnit, ['px', 'rem'] as const, d.cssUnit),
    remBase: positive(raw.remBase, d.remBase),
    remTextOnly: raw.remTextOnly === true,
    iosUnit: pick(raw.iosUnit, ['pt', 'px'] as const, d.iosUnit),
    iosScale: positive(raw.iosScale, d.iosScale),
    androidUnit: pick(raw.androidUnit, ['dp', 'px'] as const, d.androidUnit),
    androidTextUnit: pick(raw.androidTextUnit, ['sp', 'dp', 'px'] as const, d.androidTextUnit),
    androidScale: positive(raw.androidScale, d.androidScale),
    colorFormat: pick(raw.colorFormat, COLOR_FORMATS, d.colorFormat),
    variables: raw.variables !== false,
  };
}

let active: CodeOptions = { ...DEFAULT_CODE_OPTIONS };

/** The options in force. */
export function codeOptions(): Readonly<CodeOptions> {
  return active;
}

/** Runs `fn` with these options in force (merged over the defaults); with none, keeps those already in force. */
export function withCodeOptions<T>(options: Partial<CodeOptions> | undefined, fn: () => T): T {
  if (!options) return fn();
  const previous = active;
  active = { ...DEFAULT_CODE_OPTIONS, ...options };
  try {
    return fn();
  } finally {
    active = previous;
  }
}

export const roundTo = (value: number, places = 2): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};

/** What a length is: a box's (width, padding, radius) or type's (font size, line height, letter spacing). */
export type LengthKind = 'length' | 'font';

/** A length in design pixels as CSS writes it, in the unit in force. Zero has no unit. */
export function cssLength(pixels: number, kind: LengthKind = 'length'): string {
  const o = active;
  if (o.cssUnit === 'rem' && (kind === 'font' || !o.remTextOnly)) {
    const rem = roundTo(pixels / o.remBase, 4);
    return rem === 0 ? '0' : `${rem}rem`;
  }
  return roundTo(pixels) === 0 ? '0' : `${roundTo(pixels)}px`;
}

/** A length as a number for SwiftUI or UIKit, in points (or pixels) at the scale in force. */
export function iosNumber(pixels: number): number {
  return roundTo(active.iosUnit === 'pt' ? pixels / active.iosScale : pixels);
}

/** A length for Compose: `16.dp`, or a plain pixel count when pixels are chosen. */
export function composeLength(pixels: number): string {
  return active.androidUnit === 'dp' ? `${roundTo(pixels / active.androidScale)}.dp` : `${roundTo(pixels)}.dp /* px */`;
}

/** A text size for Compose: `16.sp` by default. */
export function composeFont(pixels: number): string {
  const unit = active.androidTextUnit;
  return unit === 'px' ? `${roundTo(pixels)}.sp /* px */` : `${roundTo(pixels / active.androidScale)}.${unit}`;
}

/** A length for Android XML: "16dp". */
export function xmlLength(pixels: number, kind: LengthKind = 'length'): string {
  const unit = kind === 'font' ? active.androidTextUnit : active.androidUnit;
  return unit === 'px' ? `${roundTo(pixels)}px` : `${roundTo(pixels / active.androidScale)}${unit}`;
}

const byte = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 255);
const hex2 = (value: number): string => byte(value).toString(16).padStart(2, '0').toUpperCase();

/** A colour as OKLCH: lightness 0..1, chroma, hue in degrees. */
export function rgbToOklch(color: RGB): { l: number; c: number; h: number } {
  const linear = (v: number): number => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const r = linear(color.r);
  const g = linear(color.g);
  const b = linear(color.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const c = Math.sqrt(A * A + B * B);
  const h = c < 1e-4 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return { l: L, c, h };
}

/** A colour as CSS writes it in a given format. */
export function formatColor(color: RGB, opacity = 1, format: ColorFormat = active.colorFormat): string {
  const alpha = roundTo(Math.min(1, Math.max(0, opacity)));
  if (format === 'HSL') {
    const hsl = rgbToHsl(color);
    const body = `${Math.round(hsl.h)} ${Math.round(hsl.s * 100)}% ${Math.round(hsl.l * 100)}%`;
    return alpha < 1 ? `hsl(${body} / ${alpha})` : `hsl(${body})`;
  }
  if (format === 'OKLCH') {
    const o = rgbToOklch(color);
    const body = `${roundTo(o.l * 100, 1)}% ${roundTo(o.c, 3)} ${roundTo(o.h, 1)}`;
    return alpha < 1 ? `oklch(${body} / ${alpha})` : `oklch(${body})`;
  }
  if (format === 'RGB' || alpha < 1) return alpha < 1 ? `rgba(${byte(color.r)}, ${byte(color.g)}, ${byte(color.b)}, ${alpha})` : `rgb(${byte(color.r)}, ${byte(color.g)}, ${byte(color.b)})`;
  return `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`;
}

/** A colour in the format in force: what CSS generators write. */
export const outColor = (color: RGB, opacity = 1): string => formatColor(color, opacity, active.colorFormat);
