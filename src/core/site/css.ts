import type { BlendMode, GradientPaint, RGB } from '../document/schema';

/** Small pieces of CSS and HTML the website writer is made of. */

export type Declarations = [property: string, value: string][];

/** A number as CSS writes it, to hundredths. */
export const num = (value: number, places = 2): string => {
  const factor = 10 ** places;
  const rounded = Math.round(value * factor) / factor;
  return String(Object.is(rounded, -0) ? 0 : rounded);
};
export const px = (value: number): string => (num(value) === '0' ? '0' : `${num(value)}px`);
export const percent = (part: number, whole: number): string => (whole > 0 ? `${num((part / whole) * 100, 4)}%` : '0');

/** Text as HTML, safe inside an element and inside a quoted attribute. */
export const escapeHtml = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const byte = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 255);

export function color(value: RGB, opacity = 1): string {
  if (opacity >= 1) return `#${[value.r, value.g, value.b].map((part) => byte(part).toString(16).padStart(2, '0')).join('')}`;
  return `rgba(${byte(value.r)}, ${byte(value.g)}, ${byte(value.b)}, ${num(Math.max(0, opacity), 3)})`;
}

/**
 * A linear gradient as the canvas draws it on a box: its handles are points
 * of the box, while CSS measures along a line through the box's middle that
 * is as long as the box is in that direction, so each stop is moved to where
 * it falls on that line.
 */
export function linearGradient(paint: GradientPaint, width: number, height: number): string {
  const dx = (paint.to.x - paint.from.x) * width;
  const dy = (paint.to.y - paint.from.y) * height;
  const reach = Math.hypot(dx, dy);
  const last = paint.stops[paint.stops.length - 1];
  if (!last) return 'none';
  if (reach < 1e-6) return `linear-gradient(${color(last.color, last.opacity * paint.opacity)}, ${color(last.color, last.opacity * paint.opacity)})`;
  const ux = dx / reach;
  const uy = dy / reach;
  const length = Math.abs(width * ux) + Math.abs(height * uy);
  const start = ((paint.from.x - 0.5) * width * ux + (paint.from.y - 0.5) * height * uy + length / 2) / length;
  const angle = ((((Math.atan2(uy, ux) * 180) / Math.PI + 90) % 360) + 360) % 360;
  const stops = paint.stops.map((stop) => `${color(stop.color, stop.opacity * paint.opacity)} ${num((start + (stop.position * reach) / length) * 100)}%`);
  // One stop is a plain colour, which CSS wants two of.
  if (stops.length === 1) stops.push(stops[0] as string);
  return `linear-gradient(${num(angle)}deg, ${stops.join(', ')})`;
}

export const blendCss = (mode: BlendMode): string => mode.toLowerCase().replace(/_/g, '-');

/** A font family as CSS writes it, with nothing in it that could end the declaration. */
export function fontFamilyCss(family: string): string {
  const cleaned = family.replace(/[^\p{L}\p{N}\p{M} _.&+'-]/gu, '').trim();
  return cleaned ? `"${cleaned}"` : 'sans-serif';
}

/** A stylesheet at a moment (`StyleSheet.state`). */
export interface SheetState {
  classes: ReadonlyMap<string, string>;
  names: ReadonlySet<string>;
  rules: number;
}

/** The rules of a stylesheet: the same declarations give the same class. */
export class StyleSheet {
  private readonly classes = new Map<string, string>();
  private readonly names = new Set<string>();
  private readonly rules: string[] = [];
  private readonly known = new Map<string, { body: Declarations; after: Declarations }>();

  /** The class for some declarations, named after `hint` when it is new. Empty for none. `after` is what an overlay (`::after`) has. */
  classFor(declarations: Declarations, hint: string, after: Declarations = []): string {
    if (declarations.length === 0 && after.length === 0) return '';
    const body = declarations.map(([property, value]) => `  ${property}: ${value};\n`).join('');
    const overlay = after.map(([property, value]) => `  ${property}: ${value};\n`).join('');
    const key = `${body}|${overlay}`;
    const known = this.classes.get(key);
    if (known) return known;
    const name = this.name(hint);
    this.classes.set(key, name);
    this.known.set(name, { body: declarations, after });
    if (body) this.rules.push(`.${name} {\n${body}}`);
    if (overlay) this.rules.push(`.${name}::after {\n${overlay}}`);
    return name;
  }

  /** A class name after `hint` that no other rule has. */
  name(hint: string): string {
    const cleaned = hint.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40).replace(/^-+|-+$/g, '') || 'layer';
    const base = /^[a-z]/.test(cleaned) ? cleaned : `layer-${cleaned}`;
    let name = base;
    for (let n = 2; this.names.has(name); n++) name = `${base}-${n}`;
    this.names.add(name);
    return name;
  }

  /** What a class made by `classFor` declares. */
  declarationsOf(name: string): { body: Declarations; after: Declarations } | undefined {
    return this.known.get(name);
  }

  /** How it is now, to come back to when what is written next is not kept. */
  state(): SheetState {
    return { classes: new Map(this.classes), names: new Set(this.names), rules: this.rules.length };
  }

  restore(state: SheetState): void {
    this.rules.length = state.rules;
    this.classes.clear();
    for (const [key, value] of state.classes) this.classes.set(key, value);
    this.names.clear();
    for (const value of state.names) this.names.add(value);
  }

  /** Keeps a class name for a rule written by hand. */
  reserve(name: string): void {
    this.names.add(name);
  }

  add(rule: string): void {
    this.rules.push(rule);
  }

  toString(): string {
    return `${this.rules.join('\n\n')}\n`;
  }
}
