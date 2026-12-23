import type { Keyframe, Motion, MotionProperty, MotionTrack } from '../document/motionTypes';
import type { EasingType, LayerNode, RGB, Spring, Transition } from '../document/schema';
import { durationOf, isSpring } from '../prototype/easing';
import { cssTiming, sampleTrack } from '../prototype/motion';
import { ease } from '../prototype/stage';
import { color, num, px } from './css';

/**
 * Animations of the design as CSS for a website: a frame's timeline as
 * `@keyframes`, one for each property so that each keeps its own keyframes
 * and easings, and the timing of transitions. A spring, which CSS does not
 * have, is written as the points it goes through.
 */

type Eased = { easing: EasingType; bezier?: [number, number, number, number]; spring?: Spring };

/** An easing as a CSS timing function. */
export function timingOf(eased: Eased): string {
  if (!isSpring(eased.easing)) return cssTiming(eased);
  const curve = { easing: eased.easing, bezier: eased.bezier ?? ([0, 0, 1, 1] as [number, number, number, number]), spring: eased.spring };
  return `linear(${Array.from({ length: 33 }, (_, i) => num(ease(curve, i / 32), 3)).join(', ')})`;
}

/** What a CSS transition of everything looks like for a change of variant; null when it changes at once. */
export function transitionCss(transition: Transition): { time: string; curve: string; delay: string } | null {
  if (transition.type === 'INSTANT') return null;
  const time = durationOf(transition);
  return time > 0 ? { time: `${num(time)}ms`, curve: timingOf(transition), delay: `${num(Math.max(0, transition.delay))}ms` } : null;
}

type Stop = { at: number; value: string; timing?: string };

const isNumber = (value: unknown): value is number => typeof value === 'number';

/** How a layer is drawn, which decides what of it can be animated. */
export interface Moving {
  node: LayerNode;
  /** The CSS property its fill is, or null when it is drawn another way. */
  fill: 'color' | 'background-color' | null;
  /** Whether its box has corners CSS draws. */
  corners: boolean;
  /** Its other CSS filters (shadows), which go on while its blur is animated. */
  filter?: string;
  /** Turns an offset into the space it is written in, for a part of a text in a layer that is turned. */
  turn?: (x: number, y: number) => { x: number; y: number };
}

/** The `@keyframes` bodies of a layer's tracks, by the CSS property each animates, and the properties that could not be written. */
export function motionKeyframes({ node, fill, corners, filter, turn }: Moving, motion: Motion, tracks: readonly MotionTrack[]): { animations: { property: string; body: string }[]; missing: MotionProperty[] } {
  const missing: MotionProperty[] = [];
  const out: { property: string; body: string }[] = [];
  const duration = Math.max(1, motion.duration);
  const write = (property: string, stops: Stop[]): void => {
    const lines = stops.map(({ at, value, timing }) => `    ${num((at / duration) * 100, 3)}% {\n      ${property}: ${value};\n${timing ? `      animation-timing-function: ${timing};\n` : ''}    }`);
    out.push({ property, body: lines.join('\n') });
  };
  /** The stops of one track: at its keyframes, held before the first and after the last. */
  const stopsOf = (frames: readonly Keyframe[], css: (value: number | RGB, time: number) => string): Stop[] => {
    const stops: Stop[] = [];
    const first = frames[0] as Keyframe;
    const last = frames[frames.length - 1] as Keyframe;
    if (first.time > 0) stops.push({ at: 0, value: css(first.value, 0) });
    frames.forEach((frame, index) => stops.push({ at: Math.min(duration, frame.time), value: css(frame.value, frame.time), ...(index < frames.length - 1 ? { timing: timingOf(frame) } : {}) }));
    if (last.time < duration) stops.push({ at: duration, value: css(last.value, duration) });
    return stops;
  };
  const known = new Map<MotionProperty, MotionTrack>();
  for (const track of tracks) if (track.keyframes.length > 0 && !known.has(track.property)) known.set(track.property, track);

  const [x, y] = [known.get('x'), known.get('y')];
  if (x || y) {
    const place = (time: number): string => {
      const at = (track: MotionTrack | undefined, own: number): number => {
        const value = track ? sampleTrack(track, time) : own;
        return isNumber(value) ? value - own : 0;
      };
      const to = { x: at(x, node.x), y: at(y, node.y) };
      const turned = turn ? turn(to.x, to.y) : to;
      return `${px(turned.x)} ${px(turned.y)}`;
    };
    const shape = (track: MotionTrack): string => JSON.stringify(track.keyframes.map((frame) => [frame.time, frame.easing, frame.bezier, frame.spring]));
    const one = !x || !y || shape(x) === shape(y) ? (x ?? y) : null;
    if (one) write('translate', stopsOf(one.keyframes, (_, time) => place(time)));
    else {
      // The two move on their own, and CSS has one property for both: many small straight steps.
      const times = new Set([0, duration]);
      for (let i = 1; i < 48; i++) times.add((duration * i) / 48);
      for (const frame of [...(x as MotionTrack).keyframes, ...(y as MotionTrack).keyframes]) times.add(Math.min(duration, frame.time));
      write('translate', [...times].sort((a, b) => a - b).map((at) => ({ at, value: place(at), timing: 'linear' })));
    }
  }
  const single = (property: MotionProperty, name: string, css: (value: number) => string): void => {
    const track = known.get(property);
    if (track) write(name, stopsOf(track.keyframes, (value) => css(isNumber(value) ? value : 0)));
  };
  // Beside the turn the layer has by design, which is a transform.
  single('rotation', 'rotate', (value) => `${num(value - node.rotation, 3)}deg`);
  single('scale', 'scale', (value) => num(Math.max(0, value), 4));
  single('opacity', 'opacity', (value) => num(Math.min(1, Math.max(0, value)), 3));
  single('blur', 'filter', (value) => `${filter ? `${filter} ` : ''}blur(${px(Math.max(0, value))})`);
  single('width', 'width', (value) => px(Math.max(0, value)));
  single('height', 'height', (value) => px(Math.max(0, value)));
  if (corners) single('cornerRadius', 'border-radius', (value) => px(Math.max(0, value)));
  else if (known.has('cornerRadius')) missing.push('cornerRadius');
  const fills = known.get('fill');
  if (fills && fill) {
    const paint = node.fills.find((entry) => entry.type === 'SOLID');
    write(fill, stopsOf(fills.keyframes, (value) => (isNumber(value) ? 'transparent' : color(value, paint?.opacity ?? 1))));
  } else if (fills) missing.push('fill');
  return { animations: out, missing };
}
