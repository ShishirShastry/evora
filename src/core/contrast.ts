import type { RGB } from './document/schema';

/**
 * Colour accessibility: WCAG 2 contrast ratios, APCA lightness contrast,
 * suggested fixes found in OKLCH (so the hue stays put), and simulations of
 * colour-vision deficiency. Channels are 0..1 sRGB, as in the document.
 */

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));

function toLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function fromLinear(c: number): number {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** WCAG 2 relative luminance, 0 (black) to 1 (white). */
export function relativeLuminance(c: RGB): number {
  return 0.2126 * toLinear(c.r) + 0.7152 * toLinear(c.g) + 0.0722 * toLinear(c.b);
}

/** A colour with its opacity laid over an opaque backdrop. */
export function composite(fg: RGB, alpha: number, bg: RGB): RGB {
  const a = clamp01(alpha);
  return { r: fg.r * a + bg.r * (1 - a), g: fg.g * a + bg.g * (1 - a), b: fg.b * a + bg.b * (1 - a) };
}

/** WCAG 2 contrast ratio, 1 to 21. */
export function contrastRatio(a: RGB, b: RGB): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** What the colour is used for, which decides the thresholds: body text, large text (24 px, or 18.66 px bold), or graphics and UI parts. */
export type ContrastCategory = 'NORMAL' | 'LARGE' | 'GRAPHICS';

/** The ratios WCAG 2.2 asks for, per category: AA and AAA. Graphics have only the AA level (1.4.11). */
export const WCAG_THRESHOLDS: Record<ContrastCategory, { AA: number; AAA: number | null }> = {
  NORMAL: { AA: 4.5, AAA: 7 },
  LARGE: { AA: 3, AAA: 4.5 },
  GRAPHICS: { AA: 3, AAA: null },
};

/** Which category text of this size and weight falls in. */
export function textCategory(fontSize: number, fontWeight: number): ContrastCategory {
  return fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700) ? 'LARGE' : 'NORMAL';
}

export interface WcagResult {
  ratio: number;
  AA: boolean;
  /** Null where the category has no AAA level. */
  AAA: boolean | null;
}

export function wcagCheck(fg: RGB, bg: RGB, category: ContrastCategory): WcagResult {
  const ratio = contrastRatio(fg, bg);
  const t = WCAG_THRESHOLDS[category];
  return { ratio, AA: ratio >= t.AA - 1e-9, AAA: t.AAA === null ? null : ratio >= t.AAA - 1e-9 };
}

/**
 * APCA lightness contrast (Lc), the method proposed for WCAG 3 (APCA-W3
 * 0.0.98G constants). Positive for dark text on a light ground, negative for
 * light on dark; its size, not its sign, is what matters: Lc 75 for body
 * text, 60 for large text, 45 for headlines and graphics.
 */
export function apcaContrast(text: RGB, background: RGB): number {
  const y = (c: RGB): number => 0.2126729 * Math.pow(c.r, 2.4) + 0.7151522 * Math.pow(c.g, 2.4) + 0.072175 * Math.pow(c.b, 2.4);
  const clampBlack = (v: number): number => (v > 0.022 ? v : v + Math.pow(0.022 - v, 1.414));
  const yt = clampBlack(y(text));
  const yb = clampBlack(y(background));
  if (Math.abs(yb - yt) < 0.0005) return 0;
  let sapc: number;
  let out: number;
  if (yb > yt) {
    sapc = (Math.pow(yb, 0.56) - Math.pow(yt, 0.57)) * 1.14;
    out = sapc < 0.1 ? 0 : sapc - 0.027;
  } else {
    sapc = (Math.pow(yb, 0.65) - Math.pow(yt, 0.62)) * 1.14;
    out = sapc > -0.1 ? 0 : sapc + 0.027;
  }
  return out * 100;
}

/** The APCA Lc a use needs: body text 75, large text 60, graphics 45. */
export const APCA_THRESHOLDS: Record<ContrastCategory, number> = { NORMAL: 75, LARGE: 60, GRAPHICS: 45 };

// ------------------------------------------------------------------ OKLCH

export interface OKLCH {
  /** Lightness 0..1. */
  l: number;
  /** Chroma, 0 to about 0.4. */
  c: number;
  /** Hue in degrees. */
  h: number;
}

export function rgbToOklch(c: RGB): OKLCH {
  const r = toLinear(c.r);
  const g = toLinear(c.g);
  const b = toLinear(c.b);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const C = Math.hypot(A, B);
  const H = C < 1e-7 ? 0 : ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360;
  return { l: L, c: C, h: H };
}

/** Back to sRGB. Colours outside sRGB lose chroma until they fit, keeping lightness and hue. */
export function oklchToRgb({ l, c, h }: OKLCH): RGB {
  const convert = (chroma: number): { rgb: RGB; inside: boolean } => {
    const a = chroma * Math.cos((h * Math.PI) / 180);
    const b = chroma * Math.sin((h * Math.PI) / 180);
    const l_ = Math.pow(l + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m_ = Math.pow(l - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s_ = Math.pow(l - 0.0894841775 * a - 1.291485548 * b, 3);
    const lin = {
      r: 4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
      g: -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
      b: -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
    };
    const inside = [lin.r, lin.g, lin.b].every((v) => v >= -1e-4 && v <= 1 + 1e-4);
    return { rgb: { r: clamp01(fromLinear(clamp01(lin.r))), g: clamp01(fromLinear(clamp01(lin.g))), b: clamp01(fromLinear(clamp01(lin.b))) }, inside };
  };
  const first = convert(c);
  if (first.inside) return first.rgb;
  let lo = 0;
  let hi = c;
  for (let i = 0; i < 20; i++) {
    const mid = (lo + hi) / 2;
    if (convert(mid).inside) lo = mid;
    else hi = mid;
  }
  return convert(lo).rgb;
}

/**
 * The colour nearest to `fg`, changing only its OKLCH lightness, whose
 * contrast against `bg` reaches `target` (a WCAG ratio). Tries lighter and
 * darker and keeps the smaller change. Null if neither direction gets there.
 */
export function nearestPassing(fg: RGB, bg: RGB, target: number): RGB | null {
  if (contrastRatio(fg, bg) >= target) return fg;
  const base = rgbToOklch(fg);
  const search = (towards: 0 | 1): { rgb: RGB; delta: number } | null => {
    const end = oklchToRgb({ ...base, l: towards });
    if (contrastRatio(end, bg) < target) return null;
    let lo = base.l;
    let hi: number = towards;
    for (let i = 0; i < 30; i++) {
      const mid = (lo + hi) / 2;
      if (contrastRatio(oklchToRgb({ ...base, l: mid }), bg) >= target) hi = mid;
      else lo = mid;
    }
    return { rgb: oklchToRgb({ ...base, l: hi }), delta: Math.abs(hi - base.l) };
  };
  const options = [search(0), search(1)].filter((o): o is { rgb: RGB; delta: number } => o !== null);
  options.sort((a, b) => a.delta - b.delta);
  return options[0]?.rgb ?? null;
}

// ------------------------------------------------------- colour-vision simulation

export type VisionSimulation = 'NONE' | 'PROTANOPIA' | 'DEUTERANOPIA' | 'TRITANOPIA' | 'ACHROMATOPSIA';
export const VISION_SIMULATIONS: readonly VisionSimulation[] = ['NONE', 'PROTANOPIA', 'DEUTERANOPIA', 'TRITANOPIA', 'ACHROMATOPSIA'];

/**
 * 3×3 matrices in linear RGB, row-major. Protanopia, deuteranopia and
 * tritanopia are Machado, Oliveira and Fernandes (2009) at severity 1.0;
 * achromatopsia keeps only luminance.
 */
export const VISION_MATRICES: Record<Exclude<VisionSimulation, 'NONE'>, readonly number[]> = {
  PROTANOPIA: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  DEUTERANOPIA: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  TRITANOPIA: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
  ACHROMATOPSIA: [0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722, 0.2126, 0.7152, 0.0722],
};

/** How a colour looks to someone with the given colour-vision deficiency. */
export function simulateVision(c: RGB, kind: VisionSimulation): RGB {
  if (kind === 'NONE') return c;
  const m = VISION_MATRICES[kind];
  const r = toLinear(c.r);
  const g = toLinear(c.g);
  const b = toLinear(c.b);
  const at = (i: number): number => clamp01(fromLinear(clamp01((m[i] as number) * r + (m[i + 1] as number) * g + (m[i + 2] as number) * b)));
  return { r: at(0), g: at(3), b: at(6) };
}

/** The matrix as the `values` of an SVG `feColorMatrix type="matrix"` (4×5), applied in linearRGB. */
export function visionFilterValues(kind: Exclude<VisionSimulation, 'NONE'>): string {
  const m = VISION_MATRICES[kind];
  const row = (i: number): string => `${m[i]} ${m[i + 1]} ${m[i + 2]} 0 0`;
  return `${row(0)} ${row(3)} ${row(6)} 0 0 0 1 0`;
}
