import { DEFAULT_MOTION, MOTION_MAX_DURATION, type AppliedMotionStyle, type Keyframe, type Motion, type MotionProperty, type MotionStyleKeyframe, type MotionStyleTrack, type MotionStyleValues, type MotionTrack } from '../document/motionTypes';
import { patchNodes, setTable } from '../document/mutate';
import { isLayer, type DesignNode, type Document, type EasingValue, type FrameNode, type LayerNode, type LayerPatch, type NodeId, type RGB, type Style } from '../document/schema';
import { createId } from '../ids';
import { nodesThat, type NodeTest } from '../scene/facts';
import { getDescendantIds } from '../scene/tree';
import { isEasing } from '../tokens/paths';
import { resolveVariable } from '../tokens/tokens';
import { currentValue, detachMotionStyle } from './motion';

/**
 * Motion with variables and styles. A timeline's duration and delay can
 * follow TIMING variables and the easing of a segment an EASING variable, and
 * a layer can use an animation style: a named animation, kept with the
 * document's other styles, that every layer using it follows.
 *
 * As with other tokens, what they come to is written into the ordinary
 * timeline (`applyMotionTokens`, run by the editor after every change), so
 * players, exports and code need to know nothing about them. The keyframes a
 * style writes carry the ID of its use (`Keyframe.style`). Editing one by
 * hand takes the layer off the style.
 */

/** Rounding noise from working out a time or value is taken off, so that going there and back ends where it began. */
const snap = (value: number): number => {
  const near = Math.round(value * 1e6) / 1e6;
  return Math.abs(near - value) < 1e-7 ? near : value;
};
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const trackKey = (nodeId: NodeId, property: MotionProperty): string => `${nodeId}/${property}`;
/** The frame's own place is not animated. */
const animates = (frameId: NodeId, nodeId: NodeId, property: MotionProperty): boolean => nodeId !== frameId || (property !== 'x' && property !== 'y');

function frameWithMotion(doc: Document, frameId: NodeId): (FrameNode & { motion: Motion }) | null {
  const frame = doc.nodes[frameId];
  return isLayer(frame) && frame.type === 'FRAME' && frame.motion ? (frame as FrameNode & { motion: Motion }) : null;
}

const motionStyle = (doc: Document, styleId: string): (Style & { motion: MotionStyleValues }) | null => {
  const style = doc.styles[styleId];
  return style?.type === 'MOTION' && style.motion ? (style as Style & { motion: MotionStyleValues }) : null;
};

// ------------------------------------------------------------- references

/** The variables an animation style uses. */
export function motionStyleVariables(values: MotionStyleValues | undefined): string[] {
  if (!values) return [];
  return [...new Set([values.durationVariable, ...values.tracks.flatMap((track) => track.keyframes.map((frame) => frame.easingVariable))].filter((id): id is string => Boolean(id)))];
}

/** The variables a timeline uses, itself and not through a style. */
export function motionVariables(motion: Motion | undefined): string[] {
  if (!motion) return [];
  return [...new Set([motion.durationVariable, motion.delayVariable, ...motion.tracks.flatMap((track) => track.keyframes.map((frame) => (frame.style ? undefined : frame.easingVariable)))].filter((id): id is string => Boolean(id)))];
}

const swapVariable = <T extends { easingVariable?: string }>(frame: T, map: (id: string) => string | undefined): T => {
  if (!frame.easingVariable) return frame;
  const to = map(frame.easingVariable);
  if (to === frame.easingVariable) return frame;
  const { easingVariable: _old, ...rest } = frame;
  return (to ? { ...rest, easingVariable: to } : rest) as T;
};

/** An animation style with its variables replaced; one mapped to nothing is let go, and its value stays. */
export function mapMotionStyle(values: MotionStyleValues, map: (id: string) => string | undefined): MotionStyleValues {
  const { durationVariable, ...rest } = values;
  const duration = durationVariable && map(durationVariable);
  return { ...rest, ...(duration ? { durationVariable: duration } : {}), tracks: values.tracks.map((track) => ({ ...track, keyframes: track.keyframes.map((frame) => swapVariable(frame, map)) })) };
}

/** A timeline with its variables and styles replaced. */
export function mapMotion(motion: Motion, map: (id: string) => string): Motion {
  return {
    ...motion,
    ...(motion.durationVariable ? { durationVariable: map(motion.durationVariable) } : {}),
    ...(motion.delayVariable ? { delayVariable: map(motion.delayVariable) } : {}),
    ...(motion.styles ? { styles: motion.styles.map((entry) => ({ ...entry, styleId: map(entry.styleId) })) } : {}),
    tracks: motion.tracks.map((track) => ({ ...track, keyframes: track.keyframes.map((frame) => swapVariable(frame, map)) })),
  };
}

// --------------------------------------------------------------- applying

const timing = (doc: Document, variableId: string | undefined, nodeId: NodeId): number | null => {
  if (!variableId || doc.variables[variableId]?.type !== 'TIMING') return null;
  const value = resolveVariable(doc, variableId, nodeId);
  return typeof value === 'number' ? Math.min(MOTION_MAX_DURATION, Math.max(0, value)) : null;
};

const easingOf = (doc: Document, variableId: string | undefined, nodeId: NodeId): EasingValue | null => {
  if (!variableId || doc.variables[variableId]?.type !== 'EASING') return null;
  const value = resolveVariable(doc, variableId, nodeId);
  return isEasing(value) ? value : null;
};

/** A keyframe with the easing its variable has at a layer; without the variable when that is gone. */
function eased<T extends EasingValue & { easingVariable?: string }>(doc: Document, frame: T, nodeId: NodeId): T {
  if (!frame.easingVariable) return frame;
  const { easing, bezier, spring, easingVariable, ...rest } = frame;
  if (!doc.variables[easingVariable] || doc.variables[easingVariable]?.type !== 'EASING') return { ...rest, easing, ...(bezier ? { bezier } : {}), ...(spring ? { spring } : {}) } as unknown as T;
  const value = easingOf(doc, easingVariable, nodeId);
  if (!value || (value.easing === easing && same(value.bezier, bezier) && same(value.spring, spring))) return frame;
  return { ...rest, easing: value.easing, ...(value.bezier ? { bezier: value.bezier } : {}), ...(value.spring ? { spring: value.spring } : {}), easingVariable } as unknown as T;
}

/** How long an animation style takes on a layer, in the modes that apply to it. */
export function motionStyleDuration(doc: Document, values: MotionStyleValues, nodeId: NodeId): number {
  return Math.max(1, timing(doc, values.durationVariable, nodeId) ?? values.duration);
}

/** When a style's animation ends on the timeline, or null when it has no layer or style any more. */
function endOf(doc: Document, entry: AppliedMotionStyle): number | null {
  const style = motionStyle(doc, entry.styleId);
  return style && isLayer(doc.nodes[entry.nodeId]) ? entry.offset + motionStyleDuration(doc, style.motion, entry.nodeId) : null;
}

/** A style's value on a layer. */
function valueOn(track: MotionStyleTrack, value: number | RGB, own: number | RGB): number | RGB {
  if (!track.relative || typeof value !== 'number' || typeof own !== 'number') return value;
  return snap(track.property === 'opacity' ? value * own : own + value);
}

/** The tracks a use of a style writes. Nothing goes past the timeline's end: what would, ends there. */
function styleTracks(doc: Document, frameId: NodeId, entry: AppliedMotionStyle, values: MotionStyleValues, length: number): MotionTrack[] {
  const node = doc.nodes[entry.nodeId] as LayerNode;
  const duration = motionStyleDuration(doc, values, entry.nodeId);
  const out: MotionTrack[] = [];
  for (const track of values.tracks) {
    if (!animates(frameId, entry.nodeId, track.property)) continue;
    if (track.property === 'cornerRadius' && !('cornerRadius' in node)) continue;
    const own = currentValue(node, track.property);
    const byTime = new Map<number, Keyframe>();
    for (const frame of track.keyframes) {
      const { at, value, ...rest } = eased(doc, frame, entry.nodeId);
      const time = Math.min(length, snap(entry.offset + at * duration));
      byTime.set(time, { time, value: valueOn(track, value, own), ...rest, style: entry.id });
    }
    out.push({ nodeId: entry.nodeId, property: track.property, keyframes: [...byTime.values()] });
  }
  return out;
}

/** A frame's timeline with the values of its variables and styles written into it. The same one when they are there already. */
function resolvedMotion(previous: Document, doc: Document, frame: FrameNode & { motion: Motion }): Motion {
  let motion = frame.motion;
  const drop = (key: 'durationVariable' | 'delayVariable'): void => {
    const { [key]: _gone, ...rest } = motion;
    motion = rest;
  };

  if (motion.durationVariable) {
    if (doc.variables[motion.durationVariable]?.type !== 'TIMING') drop('durationVariable');
    else {
      const duration = Math.max(1, timing(doc, motion.durationVariable, frame.id) ?? motion.duration);
      if (duration !== motion.duration) {
        const by = duration / Math.max(1, motion.duration);
        motion = { ...motion, duration, ...(motion.splits ? { splits: motion.splits.map((split) => ({ ...split, delay: snap(split.delay * by) })) } : {}), ...(motion.sounds ? { sounds: motion.sounds.map((sound) => ({ ...sound, start: Math.min(MOTION_MAX_DURATION, snap(sound.start * by)) })) } : {}), tracks: motion.tracks.map((track) => ({ ...track, keyframes: track.keyframes.map((entry) => (entry.style ? entry : { ...entry, time: Math.min(duration, snap(entry.time * by)) })) })) };
      }
    }
  }
  if (motion.delayVariable) {
    if (doc.variables[motion.delayVariable]?.type !== 'TIMING') drop('delayVariable');
    else {
      const delay = timing(doc, motion.delayVariable, frame.id) ?? motion.delay;
      if (delay !== motion.delay) motion = { ...motion, delay };
    }
  }

  for (const entry of motion.styles ?? []) if (!motionStyle(doc, entry.styleId)) motion = detachMotionStyle(motion, entry.id);

  // A style (or a variable in it) that now takes longer makes room for itself.
  if (!motion.durationVariable) {
    const before = frameWithMotion(previous, frame.id)?.motion;
    for (const entry of motion.styles ?? []) {
      const end = endOf(doc, entry);
      const old = before?.styles?.find((other) => other.id === entry.id);
      const oldEnd = old ? endOf(previous, old) : null;
      if (end !== null && oldEnd !== null && end > oldEnd && end > motion.duration) motion = { ...motion, duration: Math.min(MOTION_MAX_DURATION, end) };
    }
  }

  // The timeline's own keyframes, then those of each style, in the order they were used.
  const uses = motion.styles ?? [];
  const inside = uses.length > 0 ? new Set([frame.id, ...getDescendantIds(doc, frame.id)]) : new Set<NodeId>();
  const written = new Map<string, Map<number, Keyframe>>();
  const live = new Set<string>();
  for (const entry of uses) {
    const style = motionStyle(doc, entry.styleId);
    // On a layer that is not in the frame (any more) the style leaves what it wrote.
    if (!style || !inside.has(entry.nodeId)) continue;
    live.add(entry.id);
    for (const track of styleTracks(doc, frame.id, entry, style.motion, motion.duration)) {
      const key = trackKey(track.nodeId, track.property);
      const at = written.get(key) ?? new Map<number, Keyframe>();
      for (const keyframe of track.keyframes) at.set(keyframe.time, keyframe);
      written.set(key, at);
    }
  }
  const known = new Set(uses.map((entry) => entry.id));
  const tracks: MotionTrack[] = [];
  let changed = false;
  for (const track of motion.tracks) {
    const key = trackKey(track.nodeId, track.property);
    const frames = new Map<number, Keyframe>(written.get(key) ?? []);
    written.delete(key);
    for (const keyframe of track.keyframes) {
      if (keyframe.style && live.has(keyframe.style)) continue;
      let own = eased(doc, keyframe, track.nodeId);
      if (own.style && !known.has(own.style)) {
        const { style: _gone, ...rest } = own;
        own = rest;
      }
      frames.set(own.time, own);
    }
    const keyframes = [...frames.values()].sort((a, b) => a.time - b.time);
    if (keyframes.length === 0 && track.keyframes.length > 0) {
      changed = true;
      continue;
    }
    if (same(keyframes, track.keyframes)) tracks.push(track);
    else {
      changed = true;
      tracks.push({ ...track, keyframes });
    }
  }
  for (const [key, frames] of written) {
    const slash = key.lastIndexOf('/');
    changed = true;
    tracks.push({ nodeId: key.slice(0, slash), property: key.slice(slash + 1) as MotionProperty, keyframes: [...frames.values()].sort((a, b) => a.time - b.time) });
  }
  return changed ? { ...motion, tracks } : motion;
}

const usesTokens = (motion: Motion): boolean =>
  Boolean(motion.durationVariable || motion.delayVariable || motion.styles) || motion.tracks.some((track) => track.keyframes.some((frame) => frame.easingVariable || frame.style));

const followsTokens = (node: DesignNode): boolean => isLayer(node) && node.type === 'FRAME' && !!node.motion && node.sourceId === null && node.componentId === null && usesTokens(node.motion);

export const FOLLOWING_TIMELINES: NodeTest = ['followTimelineTokens', followsTokens];

/**
 * Writes the variables and animation styles of every timeline into it.
 * `previous` is the document before the last change. Copies of a component's
 * frames in instances have what the component has. Returns the same document
 * when nothing needs doing.
 */
export function applyMotionTokens(previous: Document, doc: Document): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of nodesThat(doc.nodes, ...FOLLOWING_TIMELINES)) {
    const node = doc.nodes[id] as FrameNode & { motion: Motion };
    const motion = resolvedMotion(previous, doc, node);
    if (motion !== node.motion) patches[id] = { motion } as LayerPatch;
  }
  return Object.keys(patches).length > 0 ? patchNodes(doc, patches) : doc;
}

/**
 * A timeline that was read back from a file whose keyframes do not say which
 * style wrote them, with its uses of styles again: a use counts when every
 * keyframe the style gives is there with its value. One changed since stays
 * as ordinary keyframes.
 */
export function linkMotionStyles(doc: Document, frameId: NodeId, motion: Motion, uses: readonly Omit<AppliedMotionStyle, 'id'>[]): Motion {
  const near = (a: number | RGB, b: number | RGB): boolean =>
    typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) < 0.01 : typeof a === 'object' && typeof b === 'object' && Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 0.01;
  let out = motion;
  for (const use of uses) {
    const style = motionStyle(doc, use.styleId);
    if (!style || !isLayer(doc.nodes[use.nodeId])) continue;
    const entry: AppliedMotionStyle = { id: createId(), ...use };
    const found = new Map<Keyframe, Keyframe>();
    let whole = true;
    for (const track of styleTracks(doc, frameId, entry, style.motion, out.duration)) {
      const own = out.tracks.find((other) => other.nodeId === track.nodeId && other.property === track.property)?.keyframes ?? [];
      for (const keyframe of track.keyframes) {
        const same = own.find((other) => Math.abs(other.time - keyframe.time) < 0.01 && near(other.value, keyframe.value));
        if (same) found.set(same, keyframe);
        else whole = false;
      }
    }
    if (!whole || found.size === 0) continue;
    out = { ...out, styles: [...(out.styles ?? []), entry], tracks: out.tracks.map((track) => ({ ...track, keyframes: track.keyframes.map((keyframe) => found.get(keyframe) ?? keyframe) })) };
  }
  return out;
}

// -------------------------------------------------------------- variables

/** A timeline whose duration or delay follows a TIMING variable, or with null no longer does (it keeps the value). */
export function bindMotionTiming(motion: Motion, field: 'duration' | 'delay', variableId: string | null): Motion {
  const key = field === 'duration' ? 'durationVariable' : 'delayVariable';
  const { [key]: _old, ...rest } = motion;
  return variableId === null ? rest : { ...rest, [key]: variableId };
}

/** A timeline where the easing of the segment that starts at a keyframe follows an EASING variable, or with null no longer does. */
export function bindSegmentEasing(motion: Motion, nodeId: NodeId, property: MotionProperty, time: number, variableId: string | null): Motion {
  const here = motion.tracks.find((track) => track.nodeId === nodeId && track.property === property)?.keyframes.find((frame) => frame.time === time);
  const from = here?.style ? detachMotionStyle(motion, here.style) : motion;
  return {
    ...from,
    tracks: from.tracks.map((track) =>
      track.nodeId !== nodeId || track.property !== property
        ? track
        : {
            ...track,
            keyframes: track.keyframes.map((frame) => {
              if (frame.time !== time) return frame;
              const { easingVariable: _old, ...rest } = frame;
              return variableId === null ? rest : { ...rest, easingVariable: variableId };
            }),
          },
    ),
  };
}

// ----------------------------------------------------------------- styles

/** The animation a layer has on a frame's timeline as what a style holds, and when it starts there. Null when it has none. */
export function motionStyleFrom(doc: Document, frameId: NodeId, nodeId: NodeId): { values: MotionStyleValues; start: number } | null {
  const frame = frameWithMotion(doc, frameId);
  const node = doc.nodes[nodeId];
  if (!frame || !isLayer(node)) return null;
  const tracks = frame.motion.tracks.filter((track) => track.nodeId === nodeId && track.keyframes.length > 0 && animates(frameId, nodeId, track.property));
  if (tracks.length === 0) return null;
  const times = tracks.flatMap((track) => track.keyframes.map((entry) => entry.time));
  const start = Math.min(...times);
  const duration = Math.max(1, Math.max(...times) - start);
  return {
    start,
    values: {
      duration,
      tracks: tracks.map((track): MotionStyleTrack => {
        const own = currentValue(node, track.property);
        // A size or place is kept as the way from the layer's own; an opacity as a part of it, unless it has none to take a part of.
        const relative = typeof own === 'number' && track.property !== 'scale' && (track.property !== 'opacity' || own > 0);
        return {
          property: track.property,
          relative,
          keyframes: track.keyframes.map(({ time, value, style: _style, ...rest }): MotionStyleKeyframe => ({
            at: Math.min(1, (time - start) / duration),
            value: relative && typeof value === 'number' ? snap(track.property === 'opacity' ? value / (own as number) : value - (own as number)) : value,
            ...rest,
          })),
        };
      }),
    },
  };
}

/** A timeline without anything on a layer. */
function withoutLayer(motion: Motion, nodeId: NodeId, frameId: NodeId): Motion {
  const { styles, ...rest } = motion;
  const left = (styles ?? []).filter((entry) => entry.nodeId !== nodeId);
  return { ...rest, ...(left.length > 0 ? { styles: left } : {}), tracks: motion.tracks.filter((track) => track.nodeId !== nodeId || !animates(frameId, nodeId, track.property)) };
}

/** Makes the whole animation of a layer a use of a style. */
function linkLayer(doc: Document, frameId: NodeId, nodeId: NodeId, styleId: string, offset: number): Document {
  const frame = frameWithMotion(doc, frameId);
  if (!frame) return doc;
  const motion = withoutLayer(frame.motion, nodeId, frameId);
  return patchNodes(doc, { [frameId]: { motion: { ...motion, styles: [...(motion.styles ?? []), { id: createId(), styleId, nodeId, offset }] } } as LayerPatch });
}

/** Makes an animation style of a layer's animation on a frame's timeline, and makes the layer use it. */
export function createMotionStyle(doc: Document, frameId: NodeId, nodeId: NodeId, name?: string): { doc: Document; id: string } | null {
  const made = motionStyleFrom(doc, frameId, nodeId);
  if (!made) return null;
  const taken = new Set(Object.values(doc.styles).map((style) => style.name));
  const wanted = name?.trim() || 'Animation style';
  let unique = wanted;
  for (let n = 2; taken.has(unique); n++) unique = `${wanted} ${n}`;
  const style: Style = {
    id: createId(),
    name: unique,
    description: '',
    type: 'MOTION',
    paints: [],
    text: { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: null, letterSpacing: 0, textDecoration: 'NONE', textCase: 'ORIGINAL' },
    effects: [],
    grids: [],
    motion: made.values,
    remote: null,
  };
  return { doc: linkLayer(setTable(doc, 'styles', { [style.id]: style }), frameId, nodeId, style.id, made.start), id: style.id };
}

/** Makes an animation style what a layer's animation is now. Every layer that uses the style follows, and this one uses it too. */
export function redefineMotionStyle(doc: Document, styleId: string, frameId: NodeId, nodeId: NodeId): Document {
  const style = motionStyle(doc, styleId);
  const made = motionStyleFrom(doc, frameId, nodeId);
  if (!style || style.remote || !made) return doc;
  const { durationVariable } = style.motion;
  // The duration goes on following its variable only while it is still what the variable gives.
  const kept = durationVariable && motionStyleDuration(doc, style.motion, nodeId) === made.values.duration ? { durationVariable } : {};
  return linkLayer(setTable(doc, 'styles', { [styleId]: { ...style, motion: { ...made.values, ...kept } } }), frameId, nodeId, styleId, made.start);
}

/** Changes how long a style takes, or the TIMING variable that says so. */
export function setMotionStyleTiming(doc: Document, styleId: string, change: { duration: number } | { variableId: string | null }): Document {
  const style = motionStyle(doc, styleId);
  if (!style || style.remote) return doc;
  const { durationVariable: _old, ...rest } = style.motion;
  const motion: MotionStyleValues =
    'duration' in change
      ? { ...rest, duration: Math.min(MOTION_MAX_DURATION, Math.max(1, change.duration)) }
      : change.variableId === null
        ? rest
        : { ...rest, durationVariable: change.variableId };
  return setTable(doc, 'styles', { [styleId]: { ...style, motion } });
}

/** Gives every segment of a style one easing, or makes them follow an EASING variable. */
export function setMotionStyleEasing(doc: Document, styleId: string, change: EasingValue | { variableId: string }): Document {
  const style = motionStyle(doc, styleId);
  if (!style || style.remote) return doc;
  const motion: MotionStyleValues = {
    ...style.motion,
    tracks: style.motion.tracks.map((track) => ({
      ...track,
      keyframes: track.keyframes.map((frame): MotionStyleKeyframe => {
        if ('variableId' in change) return { ...frame, easingVariable: change.variableId };
        return { at: frame.at, value: frame.value, ...change };
      }),
    })),
  };
  return setTable(doc, 'styles', { [styleId]: { ...style, motion } });
}

/**
 * A frame's timeline with an animation style on some of its layers, from
 * `time`, each `stagger` milliseconds after the one before. What was on the
 * same tracks meanwhile is replaced. The timeline is made longer when the
 * style runs past its end. What the style writes comes with
 * `applyMotionTokens`.
 */
export function applyMotionStyle(doc: Document, frameId: NodeId, nodeIds: readonly NodeId[], styleId: string, time: number, stagger = 0): Motion | undefined {
  const frame = doc.nodes[frameId];
  const style = motionStyle(doc, styleId);
  if (!isLayer(frame) || frame.type !== 'FRAME' || !style) return undefined;
  let motion: Motion = frame.motion ?? { ...DEFAULT_MOTION, tracks: [] };
  let changed = false;
  nodeIds.forEach((nodeId, index) => {
    const properties = style.motion.tracks.map((track) => track.property).filter((property) => animates(frameId, nodeId, property));
    if (!isLayer(doc.nodes[nodeId]) || properties.length === 0) return;
    const begin = Math.max(0, Math.round(time)) + Math.round(index * Math.max(0, stagger));
    const end = begin + motionStyleDuration(doc, style.motion, nodeId);
    if (end > MOTION_MAX_DURATION) return;
    // Other styles in the way: what they wrote before or after stays, as the timeline's own.
    motion = clearTracks(motion, nodeId, properties, begin, end);
    motion = { ...motion, styles: [...(motion.styles ?? []), { id: createId(), styleId, nodeId, offset: begin }] };
    if (end > motion.duration) motion = { ...bindMotionTiming(motion, 'duration', null), duration: end };
    changed = true;
  });
  return changed ? motion : undefined;
}

/** A timeline without the keyframes on some tracks of a layer between two moments. Styles that wrote any are let go. */
export function clearTracks(motion: Motion, nodeId: NodeId, properties: readonly MotionProperty[], begin: number, end: number): Motion {
  const on = (track: MotionTrack): boolean => track.nodeId === nodeId && properties.includes(track.property);
  let out = motion;
  for (const track of motion.tracks.filter(on)) for (const frame of track.keyframes) if (frame.style && frame.time >= begin && frame.time <= end) out = detachMotionStyle(out, frame.style);
  return {
    ...out,
    tracks: out.tracks.map((track) => (on(track) ? { ...track, keyframes: track.keyframes.filter((frame) => frame.time < begin || frame.time > end) } : track)).filter((track) => !on(track) || track.keyframes.length > 0),
  };
}

/** A timeline with a use of a style starting at another moment. */
export function moveMotionStyle(motion: Motion, useId: string, offset: number): Motion {
  return { ...motion, styles: (motion.styles ?? []).map((entry) => (entry.id === useId ? { ...entry, offset: Math.min(MOTION_MAX_DURATION, Math.max(0, Math.round(offset))) } : entry)) };
}

/** A timeline without a use of a style and what it animated. */
export function removeMotionStyle(motion: Motion, useId: string): Motion {
  const { styles, ...rest } = motion;
  const left = (styles ?? []).filter((entry) => entry.id !== useId);
  return { ...rest, ...(left.length > 0 ? { styles: left } : {}), tracks: motion.tracks.map((track) => ({ ...track, keyframes: track.keyframes.filter((frame) => frame.style !== useId) })).filter((track) => track.keyframes.length > 0) };
}

/** The layers that use a style, over all timelines. */
export function motionStyleUses(doc: Document, styleId: string): { frameId: NodeId; use: AppliedMotionStyle }[] {
  return Object.values(doc.nodes).flatMap((node) => (isLayer(node) && node.type === 'FRAME' && node.sourceId === null ? (node.motion?.styles ?? []).filter((use) => use.styleId === styleId).map((use) => ({ frameId: node.id, use })) : []));
}
