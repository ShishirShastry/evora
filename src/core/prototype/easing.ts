import { SPRING_EASINGS, type EasingType, type Spring, type Transition } from '../document/schema';

/**
 * Easing curves beyond the four CSS keywords: Figma's "back" curves, which
 * overshoot, and damped springs (Gentle, Quick, Bouncy, Slow, or one's own
 * mass, stiffness and damping). A spring's time is how long it takes to come
 * to rest, worked out here, not a duration typed in.
 */

/** The cubic Bézier curves of the named easings, as CSS writes them. Back curves go past 0 or 1. */
export const EASING_CURVES: Partial<Record<EasingType, [number, number, number, number]>> = {
  EASE_IN: [0.42, 0, 1, 1],
  EASE_OUT: [0, 0, 0.58, 1],
  EASE_IN_OUT: [0.42, 0, 0.58, 1],
  EASE_IN_BACK: [0.3, -0.05, 0.7, -0.5],
  EASE_OUT_BACK: [0.45, 1.45, 0.8, 1],
  EASE_IN_OUT_BACK: [0.7, -0.4, 0.4, 1.4],
};

/** Figma's spring presets. */
export const SPRING_PRESETS: Record<'GENTLE' | 'QUICK' | 'BOUNCY' | 'SLOW', Spring> = {
  GENTLE: { mass: 1, stiffness: 100, damping: 15 },
  QUICK: { mass: 1, stiffness: 300, damping: 20 },
  BOUNCY: { mass: 1, stiffness: 600, damping: 15 },
  SLOW: { mass: 1, stiffness: 80, damping: 20 },
};

export const isSpring = (easing: EasingType): boolean => SPRING_EASINGS.includes(easing);

/** The spring of a transition: a preset's, or its own (a gentle one when it has none). */
export function springOf(transition: Pick<Transition, 'easing' | 'spring'>): Spring {
  const preset = SPRING_PRESETS[transition.easing as keyof typeof SPRING_PRESETS];
  const own = transition.spring ?? SPRING_PRESETS.GENTLE;
  const spring = preset ?? own;
  return { mass: Math.max(0.01, spring.mass), stiffness: Math.max(0.01, spring.stiffness), damping: Math.max(0, spring.damping) };
}

/** Where a spring from 0 to 1, starting still, is after `t` seconds. */
export function springAt(spring: Spring, t: number): number {
  if (t <= 0) return 0;
  const w0 = Math.sqrt(spring.stiffness / spring.mass);
  const zeta = spring.damping / (2 * Math.sqrt(spring.stiffness * spring.mass));
  if (zeta < 1) {
    const wd = w0 * Math.sqrt(1 - zeta * zeta);
    return 1 - Math.exp(-zeta * w0 * t) * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
  }
  if (zeta === 1) return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
  const root = Math.sqrt(zeta * zeta - 1);
  const r1 = -w0 * (zeta - root);
  const r2 = -w0 * (zeta + root);
  return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
}

const settled = new Map<string, number>();

/** How long a spring takes to come to rest (within a thousandth of the way), in milliseconds, at most 10 seconds. */
export function springDuration(spring: Spring): number {
  const key = `${spring.mass}/${spring.stiffness}/${spring.damping}`;
  const known = settled.get(key);
  if (known !== undefined) return known;
  const step = 1 / 240;
  let last = 0;
  for (let t = step; t <= 10; t += step) if (Math.abs(springAt(spring, t) - 1) >= 1e-3) last = t;
  const ms = Math.min(10000, Math.ceil((last + step) * 1000));
  settled.set(key, ms);
  return ms;
}

/** How long a transition moves, in milliseconds: a spring's settling time, or the duration it was given. */
export function durationOf(transition: Pick<Transition, 'easing' | 'spring' | 'duration'>): number {
  return isSpring(transition.easing) ? springDuration(springOf(transition)) : transition.duration;
}

/** Reads a CSS timing function, `cubic-bezier(a, b, c, d)` or a keyword, as four numbers; null when it is neither. */
export function parseCubicBezier(text: string): [number, number, number, number] | null {
  const keywords: Record<string, [number, number, number, number]> = { linear: [0, 0, 1, 1], ease: [0.25, 0.1, 0.25, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1] };
  const trimmed = text.trim().toLowerCase().replace(/;$/, '');
  if (keywords[trimmed]) return [...keywords[trimmed]] as [number, number, number, number];
  const match = /^(?:cubic-bezier\()?\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)\s*\)?$/.exec(trimmed);
  if (!match) return null;
  const parts = match.slice(1).map(Number) as [number, number, number, number];
  if (parts.some((n) => !Number.isFinite(n)) || parts[0] < 0 || parts[0] > 1 || parts[2] < 0 || parts[2] > 1) return null;
  return parts;
}

/** A transition's curve as CSS writes it, for copying. */
export function formatCubicBezier(curve: readonly number[]): string {
  return `cubic-bezier(${curve.map((n) => Math.round(n * 1000) / 1000).join(', ')})`;
}
