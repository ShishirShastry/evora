/**
 * Version 1.1 prototype additions, kept out of `schema.ts` so it only refers
 * here: a page's prototype settings (device, orientation, model colour,
 * background, scaling) and a frame's motion timeline (keyframe animation of
 * its layers). Both are optional fields with defaults: a file without them
 * reads, plays and saves as before, and the schema version is unchanged.
 * The validators read untrusted data the way `validate.ts` does.
 */
import { EASING_TYPES, type EasingType, type RGB, type Spring } from './schema';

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

/** What a track animates. `scale` scales a layer's box about its centre; `fill` is the first solid fill's colour. */
export type MotionProperty = 'x' | 'y' | 'rotation' | 'scale' | 'opacity' | 'fill' | 'cornerRadius' | 'width' | 'height';
export const MOTION_PROPERTIES: readonly MotionProperty[] = ['x', 'y', 'rotation', 'scale', 'opacity', 'fill', 'cornerRadius', 'width', 'height'];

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
}

export const DEFAULT_MOTION: Motion = { duration: 1000, loop: false, trigger: 'ON_LOAD', delay: 0, tracks: [] };
export const MOTION_MAX_DURATION = 600000;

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

function keyframeOf(raw: unknown, property: MotionProperty): Keyframe | null {
  if (!isObject(raw)) return null;
  const value = property === 'fill' ? color(raw.value) : typeof raw.value === 'number' && Number.isFinite(raw.value) ? raw.value : null;
  if (value === null) return null;
  const easing = (EASING_TYPES as readonly unknown[]).includes(raw.easing) ? (raw.easing as EasingType) : 'EASE_IN_OUT';
  const frame: Keyframe = { time: num(raw.time, 0, 0, MOTION_MAX_DURATION), value: typeof value === 'number' ? Math.min(1e6, Math.max(-1e6, value)) : value, easing };
  if (Array.isArray(raw.bezier) && raw.bezier.length === 4 && raw.bezier.every((n) => typeof n === 'number' && Number.isFinite(n))) {
    const [a, b, c, d] = raw.bezier as number[];
    frame.bezier = [num(a, 0, 0, 1), num(b, 0, -5, 5), num(c, 1, 0, 1), num(d, 1, -5, 5)];
  }
  if (isObject(raw.spring)) frame.spring = { mass: num(raw.spring.mass, 1, 0.01, 100), stiffness: num(raw.spring.stiffness, 100, 0.01, 10000), damping: num(raw.spring.damping, 15, 0, 1000) };
  return frame;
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
  return {
    duration: num(raw.duration, DEFAULT_MOTION.duration, 1, MOTION_MAX_DURATION),
    loop: raw.loop === true,
    trigger: (MOTION_TRIGGERS as readonly unknown[]).includes(raw.trigger) ? (raw.trigger as MotionTrigger) : 'ON_LOAD',
    delay: num(raw.delay, 0, 0, MOTION_MAX_DURATION),
    tracks,
  };
}
