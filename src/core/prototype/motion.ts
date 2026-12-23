import { DEFAULT_MOTION, MOTION_MAX_DURATION, type Keyframe, type Motion, type MotionProperty, type MotionTrack } from '../document/motionTypes';
import { isLayer, type BlurEffect, type DesignNode, type Document, type EasingType, type Effect, type LayerNode, type LayerPatch, type NodeId, type Paint, type RGB, type TextNode } from '../document/schema';
import { patchNodes } from '../document/mutate';
import { getDescendantIds } from '../scene/tree';
import { EASING_CURVES, isSpring, springOf } from './easing';
import { variableCodeName } from '../dev/code';
import { ease } from './stage';
import { NO_SOUND } from '../media/sound';
import { delayedTrack, isSplitProperty, localOffset, partValuesAt, splitCode, splitOf, withTextPose, type TextPose } from './textSplit';
import type { TextSplitBy } from '../document/motionTypes';
import { approximateMeasurer, type TextMeasurer } from '../text/layout';

/**
 * Motion (1.1): a frame's keyframe animation, as Figma Motion has it. A
 * frame holds a timeline (`FrameNode.motion`) of tracks, one per layer and
 * property, each a list of keyframes; between two keyframes a value moves
 * by the first one's easing (the prototype easings, springs included).
 * Everything here is pure: sampling a moment, laying the sampled values
 * over a document (for the editor's preview and the prototype's stage),
 * editing a timeline, and writing it as CSS `@keyframes` for Dev Mode.
 */

export const MOTION_PROPERTY_LABELS: Record<MotionProperty, string> = {
  x: 'X',
  y: 'Y',
  rotation: 'Rotation',
  scale: 'Scale',
  opacity: 'Opacity',
  blur: 'Blur',
  fill: 'Fill',
  cornerRadius: 'Corner radius',
  width: 'Width',
  height: 'Height',
};

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const lerpColor = (a: RGB, b: RGB, t: number): RGB => ({ r: lerp(a.r, b.r, t), g: lerp(a.g, b.g, t), b: lerp(a.b, b.b, t) });

function curveOf(frame: Keyframe): { easing: EasingType; bezier: [number, number, number, number]; spring?: Keyframe['spring'] } {
  return { easing: frame.easing, bezier: frame.bezier ?? [0.42, 0, 0.58, 1], spring: frame.spring };
}

/** A track's value at `time` milliseconds: held before the first keyframe and after the last. */
export function sampleTrack(track: MotionTrack, time: number): number | RGB | undefined {
  const frames = track.keyframes;
  if (frames.length === 0) return undefined;
  const first = frames[0] as Keyframe;
  if (time <= first.time) return first.value;
  for (let i = 0; i < frames.length - 1; i++) {
    const a = frames[i] as Keyframe;
    const b = frames[i + 1] as Keyframe;
    if (time >= b.time) continue;
    const span = b.time - a.time;
    const p = span <= 0 ? 1 : ease(curveOf(a), (time - a.time) / span);
    if (typeof a.value === 'number' && typeof b.value === 'number') return lerp(a.value, b.value, p);
    if (typeof a.value === 'object' && typeof b.value === 'object') return lerpColor(a.value, b.value, Math.min(1, Math.max(0, p)));
    return p < 1 ? a.value : b.value;
  }
  return (frames[frames.length - 1] as Keyframe).value;
}

/** Where on its timeline an animation is, `elapsed` milliseconds after it started: round again when it loops, held at the end when not. */
export function motionTime(motion: Pick<Motion, 'duration' | 'loop'>, elapsed: number): number {
  const duration = Math.max(1, motion.duration);
  if (elapsed <= 0) return 0;
  return motion.loop ? elapsed % duration : Math.min(elapsed, duration);
}

/** Whether an animation started `elapsed` ago has ended (one that loops never does). */
export function motionDone(motion: Pick<Motion, 'duration' | 'loop'>, elapsed: number): boolean {
  return !motion.loop && elapsed >= motion.duration;
}

/** The layer blur an animated blur stands in for: the first even one that shows. */
export const evenBlurOf = (node: LayerNode): BlurEffect | undefined => node.effects.find((effect): effect is BlurEffect => effect.type === 'LAYER_BLUR' && effect.visible && effect.blurType !== 'PROGRESSIVE');

/** A layer's effects with its layer blur at a radius; without it at 0. */
function blurred(node: LayerNode, radius: number): Effect[] {
  const own = evenBlurOf(node);
  if (radius <= 0) return own ? node.effects.filter((effect) => effect !== own) : node.effects;
  if (own) return node.effects.map((effect) => (effect === own ? { ...own, radius } : effect));
  return [...node.effects, { type: 'LAYER_BLUR', radius, blurType: 'NORMAL', startRadius: 0, startOffset: { x: 0.5, y: 0 }, endOffset: { x: 0.5, y: 1 }, visible: true }];
}

/** The value a property has on a layer as designed, for a new keyframe. */
export function currentValue(node: LayerNode, property: MotionProperty): number | RGB {
  switch (property) {
    case 'scale':
      return 1;
    case 'blur':
      return evenBlurOf(node)?.radius ?? 0;
    case 'fill': {
      const solid = node.fills.find((paint) => paint.type === 'SOLID');
      return solid && solid.type === 'SOLID' ? { ...solid.color } : { r: 0.8, g: 0.8, b: 0.8 };
    }
    case 'cornerRadius':
      return 'cornerRadius' in node && typeof node.cornerRadius === 'number' ? node.cornerRadius : 0;
    default:
      return node[property];
  }
}

/** A layer with the values of `values` laid over it. */
export function applyValues(node: LayerNode, values: Partial<Record<MotionProperty, number | RGB>>): LayerNode {
  const out = { ...node } as Record<string, unknown> & LayerNode;
  for (const key of ['x', 'y', 'rotation', 'width', 'height'] as const) {
    const value = values[key];
    if (typeof value === 'number') out[key] = key === 'width' || key === 'height' ? Math.max(0, value) : value;
  }
  if (typeof values.opacity === 'number') out.opacity = Math.min(1, Math.max(0, values.opacity));
  if (typeof values.cornerRadius === 'number' && 'cornerRadius' in node) {
    out.cornerRadius = Math.max(0, values.cornerRadius);
    if ('cornerRadii' in node) out.cornerRadii = null;
  }
  if (typeof values.blur === 'number') out.effects = blurred(node, values.blur);
  if (values.fill && typeof values.fill === 'object') {
    const color = values.fill;
    let done = false;
    const fills: Paint[] = node.fills.map((paint) => {
      if (done || paint.type !== 'SOLID') return paint;
      done = true;
      return { ...paint, color: { ...color } };
    });
    out.fills = done ? fills : [{ type: 'SOLID', color: { ...color }, opacity: 1, visible: true }, ...fills];
  }
  if (typeof values.scale === 'number') {
    // Scale is about the centre of the box.
    const s = Math.max(0, values.scale);
    const w = out.width * s;
    const h = out.height * s;
    out.x -= (w - out.width) / 2;
    out.y -= (h - out.height) / 2;
    out.width = w;
    out.height = h;
  }
  return out;
}

/**
 * The layers of a frame at a moment of its animation, to lay over the
 * document: each animated layer with its sampled values. `base` may hold
 * layers already changed (by a transition); they are animated from there.
 */
export function motionOverrides(doc: Document, frameId: NodeId, motion: Motion, time: number, base: Readonly<Record<NodeId, DesignNode>> = {}): Record<NodeId, DesignNode> {
  const inside = new Set([frameId, ...getDescendantIds(doc, frameId)]);
  const byNode = new Map<NodeId, Partial<Record<MotionProperty, number | RGB>>>();
  const poses = splitPoses(doc, motion, time);
  for (const track of motion.tracks) {
    if (!inside.has(track.nodeId) || (poses.has(track.nodeId) && isSplitProperty(track.property))) continue;
    const value = sampleTrack(track, time);
    if (value === undefined) continue;
    const values = byNode.get(track.nodeId) ?? {};
    values[track.property] = value;
    byNode.set(track.nodeId, values);
  }
  const out: Record<NodeId, DesignNode> = {};
  for (const [id, values] of byNode) {
    const node = base[id] ?? doc.nodes[id];
    if (isLayer(node)) out[id] = applyValues(node, values);
  }
  for (const [id, pose] of poses) {
    const node = out[id] ?? base[id] ?? doc.nodes[id];
    if (inside.has(id) && isLayer(node)) out[id] = posedByPart(node, pose);
  }
  return out;
}

/** How the parts of each text that is animated by part move, at a moment. */
export function splitPoses(doc: Document, motion: Motion, time: number): Map<NodeId, TextPose> {
  const out = new Map<NodeId, TextPose>();
  for (const { nodeId } of motion.splits ?? []) {
    const node = doc.nodes[nodeId];
    const found = splitOf(motion, node);
    if (found && node?.type === 'TEXT') out.set(nodeId, { base: node, ...found, duration: motion.duration, time });
  }
  return out;
}

/** A text whose parts are drawn as a pose says. An opacity or blur its parts have is no longer the whole layer's too. */
export function posedByPart(node: LayerNode, pose: TextPose): LayerNode {
  const has = (property: MotionProperty): boolean => pose.tracks.some((track) => track.property === property);
  return withTextPose({ ...node, ...(has('opacity') ? { opacity: 1 } : {}), ...(has('blur') ? { effects: blurred(node, 0) } : {}) } as LayerNode, pose);
}

/** A document showing a frame at a moment of its animation: for the editor's preview. */
export function documentAt(doc: Document, frameId: NodeId, time: number): Document {
  const frame = doc.nodes[frameId];
  if (!isLayer(frame) || frame.type !== 'FRAME' || !frame.motion) return doc;
  return { ...doc, nodes: { ...doc.nodes, ...motionOverrides(doc, frameId, frame.motion, time) } };
}

// ----------------------------------------------------------------- editing

const sameValue = (a: number | RGB, b: number | RGB): boolean => JSON.stringify(a) === JSON.stringify(b);
const clampTime = (motion: Motion, time: number): number => Math.round(Math.min(motion.duration, Math.max(0, time)));

/** A timeline where what a use of an animation style wrote is the timeline's own: it stays as it is and follows the style no more. */
export function detachMotionStyle(motion: Motion, useId: string): Motion {
  const { styles, ...rest } = motion;
  const left = (styles ?? []).filter((entry) => entry.id !== useId);
  return {
    ...rest,
    ...(left.length > 0 ? { styles: left } : {}),
    tracks: motion.tracks.map((track) =>
      track.keyframes.some((frame) => frame.style === useId)
        ? {
            ...track,
            keyframes: track.keyframes.map((frame) => {
              if (frame.style !== useId) return frame;
              const { style: _style, ...own } = frame;
              return own;
            }),
          }
        : track,
    ),
  };
}

/** The timeline with the styles let go that wrote any of the keyframes at some moments of a track, as those are about to be edited. */
function ownKeyframes(motion: Motion, nodeId: NodeId, property: MotionProperty, times: readonly number[]): Motion {
  let out = motion;
  for (const frame of motion.tracks.find((track) => track.nodeId === nodeId && track.property === property)?.keyframes ?? []) {
    if (frame.style && times.includes(frame.time)) out = detachMotionStyle(out, frame.style);
  }
  return out;
}

/**
 * The moment a keyframe set at `time` goes to: that of the one already there.
 * A duration that follows a variable can leave keyframes between milliseconds.
 */
export function keyframeTime(motion: Motion | undefined, nodeId: NodeId, property: MotionProperty, time: number): number {
  const at = motion ? clampTime(motion, time) : Math.max(0, Math.round(time));
  const near = motion?.tracks.find((track) => track.nodeId === nodeId && track.property === property)?.keyframes.find((frame) => Math.abs(frame.time - time) < 0.5 || frame.time === at);
  return near?.time ?? at;
}

/** A timeline with a keyframe set at `time` on a layer's property (a new track if it has none); one already at that moment is replaced. */
export function setKeyframe(motion: Motion | undefined, nodeId: NodeId, property: MotionProperty, time: number, value: number | RGB, easing: EasingType = 'EASE_IN_OUT'): Motion {
  const given = motion ?? { ...DEFAULT_MOTION, tracks: [] };
  const at = keyframeTime(given, nodeId, property, time);
  const there = given.tracks.find((track) => track.nodeId === nodeId && track.property === property)?.keyframes.find((frame) => frame.time === at);
  const base = there && !sameValue(there.value, value) ? ownKeyframes(given, nodeId, property, [at]) : given;
  const tracks = base.tracks.some((track) => track.nodeId === nodeId && track.property === property) ? base.tracks : [...base.tracks, { nodeId, property, keyframes: [] }];
  return {
    ...base,
    tracks: tracks.map((track) => {
      if (track.nodeId !== nodeId || track.property !== property) return track;
      const existing = track.keyframes.find((frame) => frame.time === at);
      if (existing && sameValue(existing.value, value)) return track;
      const kept = track.keyframes.filter((frame) => frame.time !== at);
      return { ...track, keyframes: [...kept, { ...(existing ?? {}), time: at, value, easing: existing?.easing ?? easing }].sort((a, b) => a.time - b.time) };
    }),
  };
}

/** A timeline with the keyframe at `from` on a track moved to `to` (it replaces one there). */
export function moveKeyframe(motion: Motion, nodeId: NodeId, property: MotionProperty, from: number, to: number): Motion {
  const at = clampTime(motion, to);
  if (from === at) return motion;
  const base = ownKeyframes(motion, nodeId, property, [from, at]);
  return {
    ...base,
    tracks: base.tracks.map((track) => {
      if (track.nodeId !== nodeId || track.property !== property) return track;
      const moving = track.keyframes.find((frame) => frame.time === from);
      if (!moving) return track;
      return { ...track, keyframes: [...track.keyframes.filter((frame) => frame.time !== from && frame.time !== at), { ...moving, time: at }].sort((a, b) => a.time - b.time) };
    }),
  };
}

/** A timeline without the keyframe at `time` on a track; a track left with none goes too. */
export function deleteKeyframe(motion: Motion, nodeId: NodeId, property: MotionProperty, time: number): Motion {
  const base = ownKeyframes(motion, nodeId, property, [time]);
  return {
    ...base,
    tracks: base.tracks
      .map((track) => (track.nodeId === nodeId && track.property === property ? { ...track, keyframes: track.keyframes.filter((frame) => frame.time !== time) } : track))
      .filter((track) => track.keyframes.length > 0),
  };
}

/** A timeline with the easing of the segment that starts at the keyframe at `time`. */
export function setSegmentEasing(motion: Motion, nodeId: NodeId, property: MotionProperty, time: number, easing: EasingType, extra: Pick<Keyframe, 'bezier' | 'spring'> = {}): Motion {
  const base = ownKeyframes(motion, nodeId, property, [time]);
  const own = ({ easingVariable: _variable, ...frame }: Keyframe): Keyframe => frame;
  return {
    ...base,
    tracks: base.tracks.map((track) =>
      track.nodeId === nodeId && track.property === property
        ? { ...track, keyframes: track.keyframes.map((frame) => (frame.time === time ? { ...own(frame), easing, ...(extra.bezier ? { bezier: extra.bezier } : {}), ...(extra.spring ? { spring: extra.spring } : {}) } : frame)) }
        : track,
    ),
  };
}

/** A timeline of another length, its own and not a variable's: keyframes past the end are pulled back to it. */
export function setDuration(motion: Motion, duration: number): Motion {
  const length = Math.round(Math.min(MOTION_MAX_DURATION, Math.max(1, duration)));
  const { durationVariable: _variable, ...rest } = motion;
  return { ...rest, duration: length, tracks: motion.tracks.map((track) => ({ ...track, keyframes: dedupe(track.keyframes.map((frame) => ({ ...frame, time: Math.min(frame.time, length) }))) })) };
}

function dedupe(frames: Keyframe[]): Keyframe[] {
  const byTime = new Map<number, Keyframe>();
  for (const frame of frames) byTime.set(frame.time, frame);
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

/** A timeline without the tracks of layers that are no longer in the frame. */
export function pruneMotion(doc: Document, frameId: NodeId, motion: Motion): Motion {
  const inside = new Set([frameId, ...getDescendantIds(doc, frameId)]);
  const styles = motion.styles?.filter((entry) => inside.has(entry.nodeId));
  const splits = motion.splits?.filter((entry) => inside.has(entry.nodeId));
  return { ...motion, ...(styles ? { styles } : {}), ...(splits ? { splits } : {}), tracks: motion.tracks.filter((track) => inside.has(track.nodeId)) };
}

/** Makes the timelines of copied frames move the copies of the layers they moved. `copies` says which layer each one is a copy of. */
export function relinkMotion(doc: Document, copies: ReadonlyMap<NodeId, NodeId>): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  const moved = <T extends { nodeId: NodeId }>(entry: T): T => (copies.has(entry.nodeId) ? { ...entry, nodeId: copies.get(entry.nodeId) as NodeId } : entry);
  for (const id of copies.values()) {
    const node = doc.nodes[id];
    if (!isLayer(node) || node.type !== 'FRAME' || !node.motion) continue;
    const { motion } = node;
    patches[id] = { motion: { ...motion, tracks: motion.tracks.map(moved), ...(motion.styles ? { styles: motion.styles.map(moved) } : {}), ...(motion.splits ? { splits: motion.splits.map(moved) } : {}) } } as LayerPatch;
  }
  return Object.keys(patches).length > 0 ? patchNodes(doc, patches) : doc;
}

// ------------------------------------------------------------------- CSS

export const cssName = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'layer';
const cssNumber = (n: number): string => String(Math.round(n * 1000) / 1000);
const cssColor = (c: RGB): string => `rgb(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)})`;

/** An animated colour as CSS and Motion write it. */
export const motionColor = cssColor;

/** A keyframe's easing as a CSS timing function; a spring is written as the curve nearest it (CSS has no springs). */
export function cssTiming(frame: Pick<Keyframe, 'easing' | 'bezier' | 'spring'>): string {
  if (frame.easing === 'LINEAR') return 'linear';
  if (isSpring(frame.easing)) {
    // A damped spring overshoots when its damping is low: an "out back" curve; otherwise ease-out.
    const spring = springOf({ easing: frame.easing, spring: frame.spring });
    const zeta = spring.damping / (2 * Math.sqrt(spring.stiffness * spring.mass));
    return zeta < 0.5 ? 'cubic-bezier(0.34, 1.56, 0.64, 1)' : zeta < 1 ? 'cubic-bezier(0.22, 1.2, 0.36, 1)' : 'cubic-bezier(0.25, 1, 0.5, 1)';
  }
  const curve = frame.easing === 'CUSTOM' ? (frame.bezier ?? [0.42, 0, 0.58, 1]) : (EASING_CURVES[frame.easing] ?? [0.42, 0, 0.58, 1]);
  return `cubic-bezier(${curve.map(cssNumber).join(', ')})`;
}

/** A value as CSS that reads the variable it follows, as the CSS export names it, with the value itself for a page without it. */
const cssToken = (doc: Document, variableId: string | undefined, value: string): string => {
  const variable = variableId ? doc.variables[variableId] : undefined;
  if (!variable) return value;
  const code = variableCodeName(variable, 'WEB');
  const name = /^var\((--[\w-]+)\)$/.exec(code)?.[1];
  return name ? `var(${name}, ${value})` : value;
};

function cssDeclarations(node: LayerNode, values: Partial<Record<MotionProperty, number | RGB>>): string[] {
  const out: string[] = [];
  const transforms: string[] = [];
  if (typeof values.x === 'number' || typeof values.y === 'number') transforms.push(`translate(${cssNumber((typeof values.x === 'number' ? values.x : node.x) - node.x)}px, ${cssNumber((typeof values.y === 'number' ? values.y : node.y) - node.y)}px)`);
  if (typeof values.rotation === 'number') transforms.push(`rotate(${cssNumber(values.rotation)}deg)`);
  if (typeof values.scale === 'number') transforms.push(`scale(${cssNumber(values.scale)})`);
  if (transforms.length > 0) out.push(`transform: ${transforms.join(' ')};`);
  if (typeof values.opacity === 'number') out.push(`opacity: ${cssNumber(values.opacity)};`);
  if (typeof values.blur === 'number') out.push(`filter: blur(${cssNumber(Math.max(0, values.blur))}px);`);
  if (typeof values.width === 'number') out.push(`width: ${cssNumber(values.width)}px;`);
  if (typeof values.height === 'number') out.push(`height: ${cssNumber(values.height)}px;`);
  if (typeof values.cornerRadius === 'number') out.push(`border-radius: ${cssNumber(values.cornerRadius)}px;`);
  if (values.fill && typeof values.fill === 'object') out.push(`${node.type === 'TEXT' ? 'color' : 'background-color'}: ${cssColor(values.fill)};`);
  return out;
}

/**
 * A frame's animation as CSS: one `@keyframes` rule per animated layer, with
 * a stop at every keyframe of any of its tracks (each property sampled
 * there) and each stop's timing function from the first of its tracks with
 * a keyframe at that moment, and the `animation` declaration to use it.
 * Positions are written as a `translate` from where the layer was designed.
 * The classes are named after the layers unless `classOf` says otherwise.
 */
export function motionCss(doc: Document, frameId: NodeId, motion: Motion, classOf?: ((id: NodeId) => string | null) | null, measurer: TextMeasurer = approximateMeasurer): string {
  const blocks: string[] = [];
  const ids = [...new Set(motion.tracks.map((track) => track.nodeId))];
  const used = new Map<string, number>();
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    const all = motion.tracks.filter((track) => track.nodeId === id && track.keyframes.length > 0);
    if (all.length === 0) continue;
    let name = `${cssName(doc.nodes[frameId]?.name ?? 'frame')}-${cssName(node.name)}`;
    const count = used.get(name) ?? 0;
    used.set(name, count + 1);
    // Layers of the same name each get a class of their own.
    const className = classOf ? classOf(id) : count > 0 ? `${cssName(node.name)}-${count + 1}` : cssName(node.name);
    if (className === null) continue;
    if (count > 0) name = `${name}-${count + 1}`;
    const delay = motion.trigger === 'AFTER_DELAY' && motion.delay > 0 ? cssToken(doc, motion.delayVariable, `${cssNumber(motion.delay)}ms`) : null;
    /** The keyframes of some tracks and the `animation` that plays them. */
    const animation = (tracks: readonly MotionTrack[], keyframes: string, more: string | null, still: LayerNode): { rule: string; declarations: string } => {
      const times = [...new Set([0, motion.duration, ...tracks.flatMap((track) => track.keyframes.map((frame) => frame.time))])].sort((a, b) => a - b);
      const startingAt = (time: number): Keyframe | undefined => tracks.map((track) => track.keyframes.find((frame) => frame.time === time)).find((frame) => frame !== undefined);
      // Browsers read no variables in the timing of a stop, only in the animation's own, so the variable goes there when all segments follow it.
      const timed = times.filter((time) => time < motion.duration).flatMap((time) => startingAt(time) ?? []);
      const shared = timed[0]?.easingVariable && timed.every((frame) => frame.easingVariable === timed[0]?.easingVariable) ? timed[0] : undefined;
      const stops = times.map((time) => {
        const values: Partial<Record<MotionProperty, number | RGB>> = {};
        for (const track of tracks) {
          const value = sampleTrack(track, time);
          if (value !== undefined) values[track.property] = value;
        }
        if (still !== node) {
          // A part of a text: against the still text, in the space of the layer it is in.
          const part = partValuesAt(node as TextNode, tracks, time);
          const offset = localOffset(node as TextNode, part.x, part.y);
          if (values.x !== undefined || values.y !== undefined) Object.assign(values, { x: offset.x, y: offset.y });
          if (values.rotation !== undefined) values.rotation = part.rotation;
        }
        const starting = startingAt(time);
        const timing = starting && !shared && time < motion.duration ? [`    animation-timing-function: ${cssTiming(starting)};`] : [];
        const pct = cssNumber((time / Math.max(1, motion.duration)) * 100);
        return [`  ${pct}% {`, ...cssDeclarations(still, values).map((line) => `    ${line}`), ...timing, '  }'].join('\n');
      });
      const origin = tracks.some((track) => track.property === 'rotation' || track.property === 'scale') ? '\n  transform-origin: center;' : '';
      const wait = more !== null ? ` ${more}` : delay ? ` ${delay}` : '';
      return {
        rule: `@keyframes ${keyframes} {\n${stops.join('\n')}\n}`,
        declarations: `  animation: ${keyframes} ${cssToken(doc, motion.durationVariable, `${cssNumber(motion.duration)}ms`)}${wait}${shared ? ` ${cssToken(doc, shared.easingVariable, cssTiming(shared))}` : ''} ${motion.loop ? 'infinite' : more !== null ? '1 both' : '1 forwards'};${origin}`,
      };
    };
    const parts = splitCode(doc, motion, node, measurer);
    const tracks = parts ? all.filter((track) => !isSplitProperty(track.property)) : all;
    if (tracks.length > 0) {
      const { rule, declarations } = animation(tracks, name, null, node);
      blocks.push(`${rule}\n.${className} {\n${declarations}\n}`);
    }
    if (!parts) continue;
    const still = { ...node, x: 0, y: 0, rotation: 0 } as LayerNode;
    const own = all.filter((track) => isSplitProperty(track.property));
    // Comments end at the first of these, whatever the text says.
    const markup = parts.lines.map((line) => `     <div>${line.map((part) => `<span class="${className}-part${motion.loop ? ` wait-${part.rank}` : ''}"${motion.loop ? '' : ` style="--wait: ${part.rank}"`}>${htmlText(part.text)}</span>`).join('')}</div>`).join('\n').replace(/\*\//g, '*&#47;');
    const box = `.${className}-part {\n  display: ${parts.split.by === 'LINE' ? 'block' : 'inline-block'};\n  white-space: pre;`;
    const note = `/* The ${SPLIT_WORDS[parts.split.by]} of “${node.name.replace(/\*\//g, '')}” move one after another. Write its text so:\n${markup} */\n`;
    if (!motion.loop) {
      const { rule, declarations } = animation(own, `${name}-part`, `calc(${delay ? `${delay} + ` : ''}var(--wait) * ${cssNumber(parts.step)}ms)`, still);
      blocks.push(`${note}${rule}\n${box}\n${declarations}\n}`);
      continue;
    }
    // One that goes round starts again with the timeline, so each part needs keyframes that have its delay in them.
    const last = Math.max(...parts.lines.flat().map((part) => part.rank));
    const rules = Array.from({ length: last + 1 }, (_, rank) => {
      const { rule, declarations } = animation(own.map((track) => delayedTrack(track, rank * parts.step, motion.duration)), `${name}-part-${rank}`, delay, still);
      return `${rule}\n.${className}-part.wait-${rank} {\n${declarations}\n}`;
    });
    blocks.push(`${note}${box}\n}\n${rules.join('\n')}`);
  }
  if (blocks.length > 0 && (motion.sounds ?? []).length > 0) blocks.unshift(`/* ${NO_SOUND}: CSS has none. */`);
  return blocks.join('\n\n');
}

const SPLIT_WORDS: Record<TextSplitBy, string> = { LETTER: 'letters', WORD: 'words', LINE: 'lines' };
const htmlText = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
