/**
 * Version 1.1 prototype additions, kept out of `schema.ts` so it only refers
 * here: a page's prototype settings (device, orientation, model colour,
 * background, scaling) and a frame's motion timeline (keyframe animation of
 * its layers). Both are optional fields with defaults: a file without them
 * reads, plays and saves as before, and the schema version is unchanged.
 * The validators read untrusted data the way `validate.ts` does.
 */
import { EASING_TYPES, type EasingType, type EasingValue, type RGB, type Spring } from './schema';

// ------------------------------------------------------- prototype settings

export type DeviceOrientation = 'PORTRAIT' | 'LANDSCAPE';
export type DeviceScaling = 'FIT' | 'FILL' | 'ACTUAL' | 'RESPONSIVE';
export const DEVICE_SCALINGS: readonly DeviceScaling[] = ['FIT', 'FILL', 'ACTUAL', 'RESPONSIVE'];

/** How a page's prototype is presented. `device` is a preset's ID (see `core/prototype/devices.ts`) or CUSTOM. */
export interface PrototypeSettings {
  device: string;
  orientation: DeviceOrientation;
  /** The model's colour, by the preset's colour ID. */
  model: string;
  /** Behind the device in presentation. Null: the presentation's own dark ground. */
  background: RGB | null;
  scaling: DeviceScaling;
  /** CUSTOM: the screen's size. */
  width?: number;
  height?: number;
}

// --------------------------------------------------------------- motion

/** What a track animates. `scale` scales a layer's box about its centre; `fill` is the first solid fill's colour; `blur` the radius of its layer blur. */
export type MotionProperty = 'x' | 'y' | 'rotation' | 'scale' | 'opacity' | 'blur' | 'fill' | 'cornerRadius' | 'width' | 'height';
export const MOTION_PROPERTIES: readonly MotionProperty[] = ['x', 'y', 'rotation', 'scale', 'opacity', 'blur', 'fill', 'cornerRadius', 'width', 'height'];

/** A value at a moment. The easing is that of the segment from this keyframe to the next. */
export interface Keyframe {
  /** Milliseconds from the start of the timeline. */
  time: number;
  /** A number, or a colour for `fill`. */
  value: number | RGB;
  easing: EasingType;
  /** CUSTOM: the curve. */
  bezier?: [number, number, number, number];
  /** CUSTOM_SPRING: the spring. */
  spring?: Spring;
  /** The EASING variable the easing follows; its value is written into the three fields above. */
  easingVariable?: string;
  /** The applied animation style (`AppliedMotionStyle.id`) this keyframe is written by. */
  style?: string;
}

export interface MotionTrack {
  /** The frame itself or a layer inside it. */
  nodeId: string;
  property: MotionProperty;
  /** In time order, at most one per moment. */
  keyframes: Keyframe[];
}

/** When a frame's animation starts in a prototype, without an interaction. */
export type MotionTrigger = 'NONE' | 'ON_LOAD' | 'AFTER_DELAY';
export const MOTION_TRIGGERS: readonly MotionTrigger[] = ['NONE', 'ON_LOAD', 'AFTER_DELAY'];

/** A frame's keyframe animation: a timeline of tracks. */
export interface Motion {
  /** Milliseconds. */
  duration: number;
  loop: boolean;
  trigger: MotionTrigger;
  /** AFTER_DELAY: milliseconds. */
  delay: number;
  tracks: MotionTrack[];
  /** The TIMING variable the duration follows: keyframes are stretched or squeezed with it. */
  durationVariable?: string;
  /** The TIMING variable the delay follows. */
  delayVariable?: string;
  /** The animation styles used on the timeline. What they animate is written into `tracks` (see `prototype/motionTokens.ts`). */
  styles?: AppliedMotionStyle[];
  /** The texts whose animation goes letter by letter, word by word or line by line (see `prototype/textSplit.ts`): at most one for a layer. */
  splits?: TextSplit[];
  /** The sounds on the timeline (see `media/sound.ts`). */
  sounds?: MotionSound[];
}

/** A sound on a timeline. It ends with the timeline, and starts again with it when that goes round. All times in milliseconds. */
export interface MotionSound {
  id: string;
  /** The sound file: an asset of the document. */
  hash: string;
  name: string;
  /** Where on the timeline it starts. */
  start: number;
  /** The part of the file that is heard: from and to. */
  trimStart: number;
  trimEnd: number;
  /** 0 to 1. */
  volume: number;
  muted: boolean;
  fadeIn: number;
  fadeOut: number;
  /** That part is repeated until the timeline ends. */
  loop: boolean;
}

/** What of a text moves by itself. LETTER is what a person sees as one (letters that are joined in writing stay together). */
export type TextSplitBy = 'LETTER' | 'WORD' | 'LINE';
export const TEXT_SPLIT_BY: readonly TextSplitBy[] = ['LETTER', 'WORD', 'LINE'];
/** Which part starts first. RANDOM is the same every time. */
export type TextSplitOrder = 'FORWARD' | 'BACKWARD' | 'CENTER' | 'RANDOM';
export const TEXT_SPLIT_ORDERS: readonly TextSplitOrder[] = ['FORWARD', 'BACKWARD', 'CENTER', 'RANDOM'];

/** A text layer whose animation its parts do one after another. */
export interface TextSplit {
  nodeId: string;
  by: TextSplitBy;
  order: TextSplitOrder;
  /** Milliseconds between one part's start and the next one's. */
  delay: number;
}

/** An animation style on a layer, from a moment of the timeline. */
export interface AppliedMotionStyle {
  id: string;
  styleId: string;
  nodeId: string;
  /** Milliseconds from the start of the timeline. */
  offset: number;
}

/** What an animation style holds: how one layer moves, whichever it is. */
export interface MotionStyleValues {
  /** Milliseconds. */
  duration: number;
  durationVariable?: string;
  tracks: MotionStyleTrack[];
}

export interface MotionStyleTrack {
  property: MotionProperty;
  /** Whether values are taken from the layer's own: added to it, or for the opacity multiplied by it. */
  relative: boolean;
  keyframes: MotionStyleKeyframe[];
}

/** A keyframe of a style: at a fraction (0 to 1) of its duration. */
export interface MotionStyleKeyframe extends Omit<Keyframe, 'time' | 'style'> {
  at: number;
}

export const DEFAULT_MOTION: Motion = { duration: 1000, loop: false, trigger: 'ON_LOAD', delay: 0, tracks: [] };
export const MOTION_MAX_DURATION = 600000;
export const DEFAULT_SPLIT_DELAY = 50;
export const MAX_SPLIT_DELAY = 60000;
export const MAX_MOTION_SOUNDS = 50;
/** The latest moment of a sound file that can be named: a day. */
const MAX_FILE_TIME = 86_400_000;

// ------------------------------------------------------------- validating

type Raw = Record<string, unknown>;
const isObject = (value: unknown): value is Raw => value !== null && typeof value === 'object' && !Array.isArray(value);
const num = (value: unknown, fallback: number, min: number, max: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback);
const color = (value: unknown): RGB | null => (isObject(value) && [value.r, value.g, value.b].every((c) => typeof c === 'number' && Number.isFinite(c)) ? { r: num(value.r, 0, 0, 1), g: num(value.g, 0, 0, 1), b: num(value.b, 0, 0, 1) } : null);

/** A page's prototype settings from untrusted data; undefined when there are none. */
export function prototypeSettingsOf(raw: unknown): PrototypeSettings | undefined {
  if (!isObject(raw)) return undefined;
  const device = typeof raw.device === 'string' && raw.device ? raw.device.slice(0, 64) : 'NONE';
  const out: PrototypeSettings = {
    device,
    orientation: raw.orientation === 'LANDSCAPE' ? 'LANDSCAPE' : 'PORTRAIT',
    model: typeof raw.model === 'string' ? raw.model.slice(0, 64) : '',
    background: color(raw.background),
    scaling: (DEVICE_SCALINGS as readonly unknown[]).includes(raw.scaling) ? (raw.scaling as DeviceScaling) : 'FIT',
  };
  if (device === 'CUSTOM') {
    out.width = Math.round(num(raw.width, 390, 1, 10000));
    out.height = Math.round(num(raw.height, 844, 1, 10000));
  }
  return out;
}

/** An easing with its curve or spring from untrusted data. */
export function easingValueOf(raw: unknown): EasingValue {
  const given = isObject(raw) ? raw : {};
  const out: EasingValue = { easing: (EASING_TYPES as readonly unknown[]).includes(given.easing) ? (given.easing as EasingType) : 'EASE_IN_OUT' };
  if (Array.isArray(given.bezier) && given.bezier.length === 4 && given.bezier.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    const [a, b, c, d] = given.bezier as number[];
    out.bezier = [num(a, 0, 0, 1), num(b, 0, -5, 5), num(c, 1, 0, 1), num(d, 1, -5, 5)];
  }
  if (isObject(given.spring)) out.spring = { mass: num(given.spring.mass, 1, 0.01, 100), stiffness: num(given.spring.stiffness, 100, 0.01, 10000), damping: num(given.spring.damping, 15, 0, 1000) };
  return out;
}

const idOf = (value: unknown): string | undefined => (typeof value === 'string' && value ? value : undefined);
const variableField = (raw: Raw): { easingVariable?: string } => (idOf(raw.easingVariable) ? { easingVariable: raw.easingVariable as string } : {});

function keyframeOf(raw: unknown, property: MotionProperty): Keyframe | null {
  if (!isObject(raw)) return null;
  const value = property === 'fill' ? color(raw.value) : typeof raw.value === 'number' && Number.isFinite(raw.value) ? raw.value : null;
  if (value === null) return null;
  const frame: Keyframe = { time: num(raw.time, 0, 0, MOTION_MAX_DURATION), value: typeof value === 'number' ? Math.min(1e6, Math.max(-1e6, value)) : value, ...easingValueOf(raw), ...variableField(raw) };
  if (idOf(raw.style)) frame.style = raw.style as string;
  return frame;
}

const HASH = /^[0-9a-f]{64}$/;

/** The sounds on a timeline from untrusted data. */
function soundsOf(raw: unknown): MotionSound[] {
  const out: MotionSound[] = [];
  for (const item of Array.isArray(raw) ? raw.slice(0, 1000) : []) {
    if (out.length >= MAX_MOTION_SOUNDS) break;
    if (!isObject(item) || !idOf(item.id) || typeof item.hash !== 'string' || !HASH.test(item.hash) || out.some((entry) => entry.id === item.id)) continue;
    const trimStart = num(item.trimStart, 0, 0, MAX_FILE_TIME);
    const trimEnd = num(item.trimEnd, 0, 0, MAX_FILE_TIME);
    // Nothing of it would be heard.
    if (trimEnd <= trimStart) continue;
    out.push({
      id: item.id as string,
      hash: item.hash,
      name: typeof item.name === 'string' && item.name ? item.name.slice(0, 255) : 'Sound',
      start: num(item.start, 0, 0, MOTION_MAX_DURATION),
      trimStart,
      trimEnd,
      volume: num(item.volume, 1, 0, 1),
      muted: item.muted === true,
      fadeIn: num(item.fadeIn, 0, 0, MOTION_MAX_DURATION),
      fadeOut: num(item.fadeOut, 0, 0, MOTION_MAX_DURATION),
      loop: item.loop === true,
    });
  }
  return out;
}

/** A frame's motion from untrusted data; undefined when there is none. Keyframes are sorted, one per moment. */
export function motionOf(raw: unknown): Motion | undefined {
  if (!isObject(raw)) return undefined;
  const tracks: MotionTrack[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(raw.tracks) ? raw.tracks.slice(0, 1000) : []) {
    if (!isObject(item) || typeof item.nodeId !== 'string' || !item.nodeId) continue;
    if (!(MOTION_PROPERTIES as readonly unknown[]).includes(item.property)) continue;
    const property = item.property as MotionProperty;
    const key = `${item.nodeId}/${property}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const byTime = new Map<number, Keyframe>();
    for (const entry of Array.isArray(item.keyframes) ? item.keyframes.slice(0, 1000) : []) {
      const frame = keyframeOf(entry, property);
      if (frame) byTime.set(frame.time, frame);
    }
    tracks.push({ nodeId: item.nodeId, property, keyframes: [...byTime.values()].sort((a, b) => a.time - b.time) });
  }
  const styles: AppliedMotionStyle[] = [];
  for (const item of Array.isArray(raw.styles) ? raw.styles.slice(0, 1000) : []) {
    if (!isObject(item) || !idOf(item.id) || !idOf(item.styleId) || !idOf(item.nodeId) || styles.some((entry) => entry.id === item.id)) continue;
    styles.push({ id: item.id as string, styleId: item.styleId as string, nodeId: item.nodeId as string, offset: num(item.offset, 0, 0, MOTION_MAX_DURATION) });
  }
  const splits: TextSplit[] = [];
  for (const item of Array.isArray(raw.splits) ? raw.splits.slice(0, 1000) : []) {
    if (!isObject(item) || !idOf(item.nodeId) || !(TEXT_SPLIT_BY as readonly unknown[]).includes(item.by) || splits.some((entry) => entry.nodeId === item.nodeId)) continue;
    splits.push({
      nodeId: item.nodeId as string,
      by: item.by as TextSplitBy,
      order: (TEXT_SPLIT_ORDERS as readonly unknown[]).includes(item.order) ? (item.order as TextSplitOrder) : 'FORWARD',
      delay: num(item.delay, DEFAULT_SPLIT_DELAY, 0, MAX_SPLIT_DELAY),
    });
  }
  const sounds = soundsOf(raw.sounds);
  return {
    duration: num(raw.duration, DEFAULT_MOTION.duration, 1, MOTION_MAX_DURATION),
    loop: raw.loop === true,
    trigger: (MOTION_TRIGGERS as readonly unknown[]).includes(raw.trigger) ? (raw.trigger as MotionTrigger) : 'ON_LOAD',
    delay: num(raw.delay, 0, 0, MOTION_MAX_DURATION),
    tracks,
    ...(idOf(raw.durationVariable) ? { durationVariable: raw.durationVariable as string } : {}),
    ...(idOf(raw.delayVariable) ? { delayVariable: raw.delayVariable as string } : {}),
    ...(styles.length > 0 ? { styles } : {}),
    ...(splits.length > 0 ? { splits } : {}),
    ...(sounds.length > 0 ? { sounds } : {}),
  };
}

/** What an animation style holds, from untrusted data: one track per property, its keyframes in order. */
export function motionStyleOf(raw: unknown): MotionStyleValues {
  const given = isObject(raw) ? raw : {};
  const tracks: MotionStyleTrack[] = [];
  for (const item of Array.isArray(given.tracks) ? given.tracks.slice(0, 100) : []) {
    if (!isObject(item) || !(MOTION_PROPERTIES as readonly unknown[]).includes(item.property) || tracks.some((track) => track.property === item.property)) continue;
    const property = item.property as MotionProperty;
    const byPlace = new Map<number, MotionStyleKeyframe>();
    for (const entry of Array.isArray(item.keyframes) ? item.keyframes.slice(0, 1000) : []) {
      const frame = keyframeOf(entry, property);
      if (!frame || !isObject(entry)) continue;
      const { time: _time, style: _style, ...rest } = frame;
      const at = num(entry.at, 0, 0, 1);
      byPlace.set(at, { at, ...rest });
    }
    if (byPlace.size > 0) tracks.push({ property, relative: item.relative === true && property !== 'fill', keyframes: [...byPlace.values()].sort((a, b) => a.at - b.at) });
  }
  return { duration: num(given.duration, 300, 1, MOTION_MAX_DURATION), ...(idOf(given.durationVariable) ? { durationVariable: given.durationVariable as string } : {}), tracks };
}
