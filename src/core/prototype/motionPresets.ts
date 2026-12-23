import { DEFAULT_MOTION, MOTION_MAX_DURATION, type Keyframe, type Motion, type MotionProperty } from '../document/motionTypes';
import { isLayer, type Document, type EasingType, type NodeId } from '../document/schema';
import { valueAt } from './autoKeyframe';
import { detachMotionStyle } from './motion';

/**
 * Ready-made animations for the timeline: each writes ordinary keyframes on
 * one or more tracks, starting at the playhead, which can then be changed
 * like any others. "In" presets end at the value the layer has when they
 * end, "out" presets start from it, and the others return to it.
 */

export type MotionPresetId = 'FADE_IN' | 'FADE_OUT' | 'MOVE_IN' | 'MOVE_OUT' | 'SCALE_IN' | 'SCALE_OUT' | 'RISE_IN' | 'POP_IN' | 'BLUR_IN' | 'BLUR_OUT' | 'SPIN' | 'PULSE' | 'SHAKE' | 'BOUNCE';
export type MotionDirection = 'LEFT' | 'RIGHT' | 'UP' | 'DOWN';

export interface MotionPresetOptions {
  /** Milliseconds each layer's animation takes. */
  duration: number;
  /** The way it moves, for presets that have one. */
  direction: MotionDirection;
  /** How far it moves, in design units. */
  distance: number;
  /** Milliseconds between one layer's start and the next one's. */
  stagger: number;
}

/** A keyframe of a preset: at a fraction of its length, a value worked out from the layer's own. */
interface Stop {
  at: number;
  value: (own: number) => number;
  easing?: EasingType;
}
type Part = { property: Exclude<MotionProperty, 'fill'>; stops: Stop[]; rest: 'START' | 'END' };

export interface MotionPreset {
  id: MotionPresetId;
  label: string;
  group: 'In' | 'Out' | 'Emphasis';
  /** Whether direction and distance change it. */
  directional: boolean;
  duration: number;
  parts: (options: MotionPresetOptions) => Part[];
}

const own = (value: number): number => value;
const from = (property: Part['property'], value: (own: number) => number, easing: EasingType): Part => ({ property, rest: 'END', stops: [{ at: 0, value, easing }, { at: 1, value: own }] });
const to = (property: Part['property'], value: (own: number) => number, easing: EasingType): Part => ({ property, rest: 'START', stops: [{ at: 0, value: own, easing }, { at: 1, value }] });

const step = (direction: MotionDirection): { property: 'x' | 'y'; sign: 1 | -1 } => ({ property: direction === 'LEFT' || direction === 'RIGHT' ? 'x' : 'y', sign: direction === 'RIGHT' || direction === 'DOWN' ? 1 : -1 });

/** Moving in: from the side opposite to the way it moves. */
const moveIn = ({ direction, distance }: MotionPresetOptions, easing: EasingType): Part => {
  const { property, sign } = step(direction);
  return from(property, (value) => value - sign * distance, easing);
};

const wave = (property: Part['property'], values: readonly ((own: number) => number)[], easing: EasingType): Part => ({
  property,
  rest: 'START',
  stops: values.map((value, index) => ({ at: index / (values.length - 1), value, easing })),
});

export const MOTION_PRESETS: readonly MotionPreset[] = [
  { id: 'FADE_IN', label: 'Fade in', group: 'In', directional: false, duration: 300, parts: () => [from('opacity', () => 0, 'EASE_OUT')] },
  { id: 'MOVE_IN', label: 'Move in', group: 'In', directional: true, duration: 400, parts: (options) => [moveIn(options, 'EASE_OUT')] },
  { id: 'SCALE_IN', label: 'Scale in', group: 'In', directional: false, duration: 400, parts: () => [from('scale', () => 0, 'EASE_OUT')] },
  { id: 'RISE_IN', label: 'Fade and move in', group: 'In', directional: true, duration: 400, parts: (options) => [from('opacity', () => 0, 'EASE_OUT'), moveIn(options, 'EASE_OUT')] },
  { id: 'POP_IN', label: 'Pop in', group: 'In', directional: false, duration: 500, parts: () => [from('opacity', () => 0, 'EASE_OUT'), from('scale', (value) => value * 0.6, 'EASE_OUT_BACK')] },
  { id: 'BLUR_IN', label: 'Blur in', group: 'In', directional: false, duration: 500, parts: () => [from('opacity', () => 0, 'EASE_OUT'), from('blur', (value) => value + 12, 'EASE_OUT')] },
  { id: 'FADE_OUT', label: 'Fade out', group: 'Out', directional: false, duration: 300, parts: () => [to('opacity', () => 0, 'EASE_IN')] },
  {
    id: 'MOVE_OUT',
    label: 'Move out',
    group: 'Out',
    directional: true,
    duration: 400,
    parts: ({ direction, distance }) => {
      const { property, sign } = step(direction);
      return [to(property, (value) => value + sign * distance, 'EASE_IN')];
    },
  },
  { id: 'SCALE_OUT', label: 'Scale out', group: 'Out', directional: false, duration: 400, parts: () => [to('scale', () => 0, 'EASE_IN')] },
  { id: 'BLUR_OUT', label: 'Blur out', group: 'Out', directional: false, duration: 500, parts: () => [to('opacity', () => 0, 'EASE_IN'), to('blur', (value) => value + 12, 'EASE_IN')] },
  { id: 'SPIN', label: 'Spin', group: 'Emphasis', directional: false, duration: 1000, parts: () => [to('rotation', (value) => value + 360, 'LINEAR')] },
  { id: 'PULSE', label: 'Pulse', group: 'Emphasis', directional: false, duration: 600, parts: () => [wave('scale', [own, (value) => value * 1.1, own], 'EASE_IN_OUT')] },
  {
    id: 'SHAKE',
    label: 'Shake',
    group: 'Emphasis',
    directional: false,
    duration: 500,
    parts: () => [wave('x', [own, (value) => value - 10, (value) => value + 10, (value) => value - 6, (value) => value + 6, own], 'EASE_IN_OUT')],
  },
  {
    id: 'BOUNCE',
    label: 'Bounce',
    group: 'Emphasis',
    directional: false,
    duration: 800,
    parts: () => [
      {
        property: 'y',
        rest: 'START',
        stops: [
          { at: 0, value: own, easing: 'EASE_OUT' },
          { at: 0.3, value: (value) => value - 30, easing: 'EASE_IN' },
          { at: 0.6, value: own, easing: 'EASE_OUT' },
          { at: 0.8, value: (value) => value - 10, easing: 'EASE_IN' },
          { at: 1, value: own },
        ],
      },
    ],
  },
];

export const DEFAULT_PRESET_OPTIONS: MotionPresetOptions = { duration: 400, direction: 'UP', distance: 100, stagger: 0 };

/** Lets go of the animation styles that wrote keyframes a preset is about to replace. */
function releaseTrack(motion: Motion, nodeId: NodeId, property: MotionProperty, begin: number, end: number): Motion {
  let out = motion;
  for (const frame of motion.tracks.find((entry) => entry.nodeId === nodeId && entry.property === property)?.keyframes ?? []) {
    if (frame.style && frame.time >= begin && frame.time <= end) out = detachMotionStyle(out, frame.style);
  }
  return out;
}

/**
 * A frame's timeline with a preset on some of its layers, from `time`. What
 * was on the same tracks during the preset is replaced; the rest stays. The
 * timeline is made longer when the preset runs past its end. The frame's own
 * place is not animated, as it does not move in a prototype.
 */
export function applyMotionPreset(doc: Document, frameId: NodeId, nodeIds: readonly NodeId[], presetId: MotionPresetId, time: number, given: Partial<MotionPresetOptions> = {}): Motion | undefined {
  const frame = doc.nodes[frameId];
  const preset = MOTION_PRESETS.find((entry) => entry.id === presetId);
  if (!isLayer(frame) || frame.type !== 'FRAME' || !preset) return undefined;
  const options: MotionPresetOptions = { ...DEFAULT_PRESET_OPTIONS, duration: preset.duration, ...given };
  const length = Math.max(1, Math.round(options.duration));
  const start = Math.max(0, Math.round(time));
  let motion: Motion = frame.motion ?? { ...DEFAULT_MOTION, tracks: [] };
  let changed = false;

  nodeIds.forEach((nodeId, index) => {
    if (!isLayer(doc.nodes[nodeId])) return;
    const begin = start + Math.round(index * Math.max(0, options.stagger));
    const end = begin + length;
    if (end > MOTION_MAX_DURATION) return;
    for (const part of preset.parts(options)) {
      if (nodeId === frameId && (part.property === 'x' || part.property === 'y')) continue;
      const rest = valueAt(doc, frameId, nodeId, part.property, part.rest === 'START' ? begin : end);
      if (typeof rest !== 'number') continue;
      const frames = part.stops.map((stop): Keyframe => ({ time: begin + Math.round(stop.at * length), value: stop.value(rest), easing: stop.easing ?? 'EASE_IN_OUT' }));
      motion = releaseTrack(motion, nodeId, part.property, begin, end);
      const track = motion.tracks.find((entry) => entry.nodeId === nodeId && entry.property === part.property);
      const byTime = new Map<number, Keyframe>();
      for (const frame of track?.keyframes ?? []) {
        if (frame.time < begin || frame.time > end) byTime.set(frame.time, frame);
        // What follows from the preset's end goes on with the easing it had.
        else if (frame.time === end) Object.assign(frames[frames.length - 1] as Keyframe, { easing: frame.easing, ...(frame.easingVariable ? { easingVariable: frame.easingVariable } : {}), ...(frame.bezier ? { bezier: frame.bezier } : {}), ...(frame.spring ? { spring: frame.spring } : {}) });
      }
      for (const frame of frames) byTime.set(frame.time, frame);
      const next = { nodeId, property: part.property, keyframes: [...byTime.values()].sort((a, b) => a.time - b.time) };
      motion = { ...motion, tracks: track ? motion.tracks.map((entry) => (entry === track ? next : entry)) : [...motion.tracks, next] };
      changed = true;
    }
    if (end > motion.duration) {
      // Longer than the variable it followed says.
      const { durationVariable: _variable, ...rest } = motion;
      motion = { ...rest, duration: end };
    }
  });
  return changed ? motion : undefined;
}
