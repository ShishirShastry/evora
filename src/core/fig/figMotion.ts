import { mirrorId } from '../components/instances';
import { MOTION_PROPERTIES, motionOf, motionStyleOf, type Keyframe, type Motion, type MotionProperty, type MotionStyleValues } from '../document/motionTypes';
import { patchNodes } from '../document/mutate';
import { isFrame, isLayer, type DesignNode, type Document, type EasingType, type EasingValue, type FrameNode, type LayerNode, type LayerPatch, type NodeId, type RGB, type Style } from '../document/schema';
import { currentValue } from '../prototype/motion';
import { linkMotionStyles, mapMotionStyle } from '../prototype/motionTokens';
import { evoraData, evoraEntry } from './figEvoraData';
import { guidKey, list, num, obj, str, withFields } from './figFields';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * Motion in `.fig` files: keyframes, timelines, and easing and timing
 * variables, with Figma's own fields.
 *
 * How Figma keeps them, as three separate projects found it in files Figma
 * made (openpencil, desigma and fanta-edit, whose notes agree) and as its
 * documentation for plugins says:
 *
 * - An animated field of a layer holds an expression, `KEYFRAME(base, track)`:
 *   its value at rest, and the `KEYFRAME_TRACK` node it follows. The field is
 *   an entry of `parameterConsumptionMap`, or a paint's `colorVar`.
 * - Tracks are on Figma's hidden page, or below the `ANIMATION_PRESET_INSTANCE`
 *   that made them, which starts at its `timelineOffset`. Keyframes are the
 *   tracks' children. Times are in microseconds, left out at 0.
 * - A keyframe's easing is that of the way *to* it. Here it is that of the way
 *   from it, so each is moved over by one; the first one's, which does nothing
 *   there, holds the last one's, which does nothing here.
 * - Moves are pixels from where the layer is, scales a factor, turns radians
 *   clockwise on top of the layer's own, opacity in percent. A track sets the
 *   value, or with `keyframeOperation` adds to it or multiplies it.
 * - Only the outermost frame has a timeline: `timelineDuration` (2 seconds
 *   when left out) and `videoPlayback`.
 *
 * - The variable a keyframe's easing follows is `EASING_DATA` on the keyframe,
 *   and that of a timeline's length `TIMELINE_DURATION` on the frame.
 *
 * Checked in Figma on 2026-12-22: files written this way were opened there and
 * read with its plugin API, and keyframes made there were decoded.
 *
 * What Figma has no field for is kept as Evora's plugin data: a timeline's
 * trigger and delay, which frame's timeline moves a layer when it is not the
 * outermost one's, keyframes of layers inside instances, and animation styles
 * (Figma's are lists of its own presets, so in Figma the keyframes a style
 * gives are ordinary ones).
 */

// ------------------------------------------------------------------ schema

const FIELDS: [string, string, string][] = [
  ['NodeChange', 'videoPlayback', 'VideoPlayback videoPlayback = 300'],
  ['NodeChange', 'timelinePosition', 'int64 timelinePosition = 506'],
  ['NodeChange', 'keyframeValue', 'KeyframeValueData keyframeValue = 507'],
  ['NodeChange', 'keyframeOperation', 'KeyframeOperation keyframeOperation = 509'],
  ['NodeChange', 'timelineDuration', 'uint64 timelineDuration = 512'],
  ['NodeChange', 'easingData', 'EasingData easingData = 535'],
  ['VariableAnyValue', 'keyframeTrackParameterValue', 'KeyframeTrackParameterValue keyframeTrackParameterValue = 20'],
  ['VariableAnyValue', 'easingValue', 'EasingData easingValue = 21'],
  ['VariableAnyValue', 'vectorValue', 'Vector vectorValue = 22'],
];
const DEFINITIONS: string[] = [
  'message VideoPlayback { bool autoplay = 1; bool mediaLoop = 2; bool muted = 3; }',
  'enum KeyframeOperation { SET = 0; SCALE = 1; OFFSET = 2; }',
  'enum KeyframeValueType { FLOAT = 0; INVALID = 1; COLOR = 2; TEXT_DATA = 3; VECTOR = 4; }',
  'message KeyframeAnyValue { float floatValue = 1; Color colorValue = 2; Vector vectorValue = 4; }',
  'message KeyframeValueData { KeyframeAnyValue value = 1; KeyframeValueType valueType = 2; }',
  'message BezierHandles { float p1x = 1; float p1y = 2; float p2x = 3; float p2y = 4; }',
  'message SpringParams { float stiffness = 1; float damping = 2; float mass = 3; }',
  'message TransitionEasingAnyValue { SpringParams springEasing = 1; BezierHandles bezierEasing = 2; }',
  'message EasingData { EasingType easingType = 1; TransitionEasingAnyValue easingValue = 2; }',
  'message KeyframeTrackId { GUID guid = 1; }',
  'message ManualKeyframeTrackParameter { KeyframeTrackId keyframeTrackId = 1; }',
  'message KeyframeTrackAnyParameter { ManualKeyframeTrackParameter manual = 1; }',
  'enum KeyframeTrackParameterType { INVALID = 0; MANUAL = 1; ANIMATION_PRESET = 2; }',
  'message KeyframeTrackParameter { KeyframeTrackAnyParameter value = 1; KeyframeTrackParameterType type = 2; }',
  'message KeyframeTrackParameterValue { KeyframeTrackParameter[] parameters = 1; }',
];
/** Members added to lists the schema has already. */
const MEMBERS: Record<string, string> = {
  VariableDataType: 'EASING = 22; TIMING = 23; VECTOR = 24;',
  VariableResolvedDataType: 'EASING = 15; TIMING = 16; VECTOR = 17;',
  VariableField: 'MOTION_TRANSLATION_X = 46; MOTION_TRANSLATION_Y = 47; MOTION_ROTATION = 48; EASING_DATA = 57; MOTION_SCALE_XY = 70; TIMELINE_DURATION = 82;',
};

/** The schema given, with what motion needs. */
export function figMotionSchema(schema: string): string {
  let out = withFields(schema, FIELDS, DEFINITIONS);
  for (const [name, members] of Object.entries(MEMBERS)) {
    out = out.replace(new RegExp(`(enum ${name} \\{)([^}]*)\\}`), (whole, head: string, body: string) => (body.includes(members) ? whole : `${head}${body.trimEnd()} ${members} }`));
  }
  return out;
}

// ------------------------------------------------------------------ easings

/** Ease in is `EASE_IN`: Figma shows a keyframe with its older `IN_CUBIC` as its default curve. */
const EASINGS: Record<EasingType, string> = { LINEAR: 'LINEAR', EASE_IN: 'EASE_IN', EASE_OUT: 'OUT_CUBIC', EASE_IN_OUT: 'INOUT_CUBIC', EASE_IN_BACK: 'IN_BACK_CUBIC', EASE_OUT_BACK: 'OUT_BACK_CUBIC', EASE_IN_OUT_BACK: 'INOUT_BACK_CUBIC', CUSTOM: 'CUSTOM_CUBIC', GENTLE: 'GENTLE_SPRING', QUICK: 'SPRING_PRESET_ONE', BOUNCY: 'SPRING_PRESET_TWO', SLOW: 'SPRING_PRESET_THREE', CUSTOM_SPRING: 'CUSTOM_SPRING' };
const EASINGS_IN = new Map(Object.entries(EASINGS).map(([own, theirs]) => [theirs, own as EasingType]));

/** A number of 32 bits as the decimal it was written from. */
const decimal = (value: number): number => Number(value.toPrecision(7));
const pixels = (value: number): number => Math.round(value * 1e4) / 1e4 + 0;

/** An easing as Figma keeps one. */
export function figEasingOut(value: EasingValue): KiwiObject {
  if (value.easing === 'CUSTOM') {
    const [p1x, p1y, p2x, p2y] = value.bezier ?? [0.42, 0, 0.58, 1];
    return { easingType: 'CUSTOM_CUBIC', easingValue: { bezierEasing: { p1x, p1y, p2x, p2y } } };
  }
  if (value.easing === 'CUSTOM_SPRING') {
    if (!value.spring) return { easingType: EASINGS.GENTLE };
    const { stiffness, damping, mass } = value.spring;
    return { easingType: 'CUSTOM_SPRING', easingValue: { springEasing: { stiffness, damping, mass } } };
  }
  return { easingType: EASINGS[value.easing] };
}

/** An easing of a file; without one, what Figma gives new keyframes. */
export function figEasingIn(data: KiwiValue | undefined): EasingValue {
  const type = str(obj(data).easingType);
  const value = obj(obj(data).easingValue);
  if (type === '') return { easing: 'CUSTOM', bezier: [0.5, 0, 0.5, 1] };
  if ((type === 'CUSTOM_SPRING' || type === 'SPRING') && value.springEasing) {
    const spring = obj(value.springEasing);
    return { easing: 'CUSTOM_SPRING', spring: { mass: decimal(num(spring.mass, 1)), stiffness: decimal(num(spring.stiffness, 100)), damping: decimal(num(spring.damping, 15)) } };
  }
  if (type === 'CUSTOM_CUBIC') {
    const curve = obj(value.bezierEasing);
    return { easing: 'CUSTOM', bezier: value.bezierEasing ? [decimal(num(curve.p1x)), decimal(num(curve.p1y)), decimal(num(curve.p2x)), decimal(num(curve.p2y))] : [0.5, 0, 0.5, 1] };
  }
  // What Evora wrote for ease in before.
  if (type === 'IN_CUBIC') return { easing: 'EASE_IN' };
  if (type === 'SPRING' || type === 'CUSTOM_SPRING') return { easing: 'GENTLE' };
  return { easing: EASINGS_IN.get(type) ?? 'LINEAR' };
}

// ------------------------------------------------------------------ both ways

const MICROSECONDS = 1000;
const DEGREES = 180 / Math.PI;
/** How long a timeline is when a file does not say, in milliseconds. */
const FIGMA_DURATION = 2000;
const STYLES_KEY = 'motionStyles';

/** Evora's data on a frame with a timeline. */
interface TimelineData {
  trigger?: unknown;
  delay?: unknown;
  /** The GUID key of the TIMING variable the delay follows. */
  delayVariable?: unknown;
  /**
   * What Figma has no place for: keyframes and styles of layers inside instances (the instance and the way to the layer in
   * it), and of layers themselves (a way of one step) their blur and how a text's animation is split.
   */
  inside?: unknown;
}

/** Evora's data on an animated layer. */
interface LayerData {
  /** Whose timeline it is that moves each property, as so many parents up, when it is not the outermost frame's. */
  frames?: unknown;
  styles?: unknown;
}

/** An animation style on a layer: the style's key, when it starts, and whose timeline it is on. */
interface UseData {
  style: string;
  offset: number;
  up?: number;
}

const upTo = (doc: Document, from: NodeId, to: NodeId): number => {
  let id = from;
  for (let step = 0; step < 1000; step++) {
    if (id === to) return step;
    const node = doc.nodes[id];
    if (!isLayer(node)) return -1;
    id = node.parentId;
  }
  return -1;
};

const holdsTimeline = (node: LayerNode): node is FrameNode => node.type === 'FRAME' && node.kind !== 'SECTION' && node.kind !== 'COMPONENT_SET';

/** The outermost frame round a layer, or the layer itself: the one whose timeline moves it in Figma. */
function outermost(doc: Document, id: NodeId): FrameNode | null {
  let found: FrameNode | null = null;
  let node = doc.nodes[id];
  for (let step = 0; isLayer(node) && step < 1000; step++) {
    if (holdsTimeline(node)) found = node;
    node = doc.nodes[node.parentId];
  }
  return found;
}

// ------------------------------------------------------------------ writing

export interface FigMotionOutContext {
  guid(key: string): KiwiObject;
  /** The hidden page, made when there is none yet. */
  hidden(): KiwiObject;
  position(index: number): string;
  miss(what: string): void;
}

/** Figma's field, value at rest and unit for each property but the fill. */
const FIELD_OF: Record<Exclude<MotionProperty, 'fill' | 'blur'>, string> = { x: 'MOTION_TRANSLATION_X', y: 'MOTION_TRANSLATION_Y', rotation: 'MOTION_ROTATION', scale: 'MOTION_SCALE_XY', opacity: 'OPACITY', cornerRadius: 'CORNER_RADIUS', width: 'WIDTH', height: 'HEIGHT' };

function fileValue(node: LayerNode, property: MotionProperty, value: number | RGB): { value: KiwiObject; type: string } {
  if (typeof value === 'object') return { value: { colorValue: { r: value.r, g: value.g, b: value.b, a: 1 } }, type: 'COLOR' };
  if (property === 'scale') return { value: { vectorValue: { x: value, y: value } }, type: 'VECTOR' };
  const own = currentValue(node, property) as number;
  const out = property === 'x' || property === 'y' ? value - own : property === 'rotation' ? (value - own) / DEGREES : property === 'opacity' ? value * 100 : value;
  return { value: { floatValue: out }, type: 'FLOAT' };
}

/** Writes a document's timelines into the node changes of a file: tracks, keyframes, and Evora's own data beside them. */
export function figMotionOut(doc: Document, changes: KiwiObject[], ctx: FigMotionOutContext): void {
  const styles = Object.values(doc.styles).filter((style) => style.type === 'MOTION');
  const frames = Object.values(doc.nodes).filter((node): node is FrameNode & { motion: Motion } => {
    if (!isFrame(node) || !node.motion || node.sourceId !== null) return false;
    // What an instance has from its component is written with the component.
    const component = node.kind === 'INSTANCE' && node.componentId ? doc.nodes[node.componentId] : undefined;
    return !(isFrame(component) && component.motion);
  });
  if (frames.length === 0 && styles.length === 0) return;

  const byGuid = new Map<string, KiwiObject>();
  for (const change of changes) byGuid.set(guidKey(change.guid), change);
  const keyOf = (id: string): string => guidKey(ctx.guid(id));
  const changeOf = (id: NodeId): KiwiObject | undefined => byGuid.get(keyOf(id));
  const keep = (change: KiwiObject, key: string, value: unknown): void => {
    change.pluginData = [...list(change.pluginData), evoraEntry(key, value)];
  };
  const alias = (id: string, type: string): KiwiObject => ({ value: { alias: { guid: ctx.guid(id) } }, dataType: 'ALIAS', resolvedDataType: type });
  const variable = (id: string | undefined): string | undefined => (id && doc.variables[id] ? id : undefined);
  const bind = (change: KiwiObject, field: string, data: KiwiObject): void => {
    const entries = list(obj(change.parameterConsumptionMap).entries).filter((entry) => str(obj(entry).variableField) !== field);
    change.parameterConsumptionMap = { entries: [...entries, { variableField: field, variableData: data }] };
  };

  if (styles.length > 0) {
    ctx.hidden();
    const page = changes.find((change) => change.internalOnly === true) as KiwiObject;
    keep(
      page,
      STYLES_KEY,
      styles.map((style) => ({ key: style.id, name: style.name, description: style.description, motion: mapMotionStyle(motionStyleOf(style.motion), (id) => (doc.variables[id] ? keyOf(id) : undefined)) })),
    );
  }

  let tracks = 0;
  const trackOut = (node: LayerNode, property: MotionProperty, keyframes: readonly Keyframe[]): KiwiObject => {
    const track = ctx.guid(`track:${node.id}:${property}`);
    // After everything else on the hidden page.
    changes.push({ guid: track, phase: 'CREATED', parentIndex: { guid: ctx.hidden(), position: `~${ctx.position(tracks++)}` }, type: 'KEYFRAME_TRACK', name: 'Keyframe Track', visible: true });
    keyframes.forEach((frame, index) => {
      const from = keyframes[(index + keyframes.length - 1) % keyframes.length] as Keyframe;
      const { value, type } = fileValue(node, property, frame.value);
      const time = Math.round(frame.time * MICROSECONDS);
      const change: KiwiObject = {
        guid: ctx.guid(`keyframe:${node.id}:${property}:${index}`),
        phase: 'CREATED',
        parentIndex: { guid: track, position: ctx.position(index) },
        type: 'KEYFRAME',
        name: 'Keyframe',
        visible: true,
        ...(time > 0 ? { timelinePosition: BigInt(time) } : {}),
        keyframeValue: { value, valueType: type },
        easingData: figEasingOut(from),
      };
      const easing = variable(from.easingVariable);
      if (easing) bind(change, 'EASING_DATA', alias(easing, 'EASING'));
      changes.push(change);
    });
    return track;
  };
  /** An animated field: its value at rest and the track it follows. */
  const animated = (base: KiwiObject, type: string, track: KiwiObject): KiwiObject => ({
    value: {
      expressionValue: {
        expressionFunction: 'KEYFRAME',
        expressionArguments: [base, { value: { keyframeTrackParameterValue: { parameters: [{ value: { manual: { keyframeTrackId: { guid: track } } }, type: 'MANUAL' }] } }, dataType: 'KEYFRAME_TRACK_PARAMETER_DATA', resolvedDataType: 'KEYFRAME_TRACK_PARAMETER_DATA' }],
      },
    },
    dataType: 'EXPRESSION',
    resolvedDataType: type,
  });

  /** The instance on the pages a layer is in, and the way to the layer in it. */
  const pathTo = (id: NodeId): string[] | null => {
    const path: string[] = [];
    let node: DesignNode | undefined = doc.nodes[id];
    while (isLayer(node) && node.sourceId !== null) {
      path.unshift(keyOf(node.sourceId));
      do node = isLayer(node) ? doc.nodes[node.parentId] : undefined;
      while (isLayer(node) && !(isFrame(node) && node.kind === 'INSTANCE'));
    }
    return isLayer(node) && changeOf(node.id) ? [keyOf(node.id), ...path] : null;
  };

  const layers = new Map<NodeId, { frames: Record<string, number>; styles: UseData[] }>();
  const layerData = (id: NodeId): { frames: Record<string, number>; styles: UseData[] } => {
    const known = layers.get(id) ?? { frames: {}, styles: [] };
    layers.set(id, known);
    return known;
  };
  const written = new Set<string>();
  /** The length of the timelines inside outermost frames that have none of their own. */
  const inner = new Map<NodeId, number>();

  // Outermost first: where two frames move one thing, Figma plays the outer one's.
  const depth = (id: NodeId): number => {
    let count = 0;
    for (let node = doc.nodes[id]; isLayer(node) && count < 1000; node = doc.nodes[node.parentId]) count++;
    return count;
  };
  for (const frame of frames.sort((a, b) => depth(a.id) - depth(b.id))) {
    const change = changeOf(frame.id);
    if (!change) continue;
    const { motion } = frame;
    const top = outermost(doc, frame.id);
    if (top && top.id !== frame.id) {
      ctx.miss('Timelines of frames inside other frames (Figma plays them on the outer frame’s timeline; kept for Evora)');
      if (!top.motion) inner.set(top.id, Math.max(inner.get(top.id) ?? 0, motion.duration));
    }
    change.timelineDuration = BigInt(Math.round(motion.duration * MICROSECONDS));
    change.videoPlayback = { autoplay: motion.trigger !== 'NONE', mediaLoop: motion.loop, muted: true };
    const length = variable(motion.durationVariable);
    if (length) bind(change, 'TIMELINE_DURATION', alias(length, 'TIMING'));
    if (motion.trigger === 'AFTER_DELAY') ctx.miss('Delays before animations (kept for Evora)');

    const inside = new Map<NodeId, { path: string[]; tracks: unknown[]; styles: UseData[]; split?: unknown }>();
    const insideOf = (id: NodeId): { path: string[]; tracks: unknown[]; styles: UseData[]; split?: unknown } | null => {
      const known = inside.get(id);
      if (known) return known;
      const path = pathTo(id);
      if (!path) return null;
      const made = { path, tracks: [], styles: [] };
      inside.set(id, made);
      return made;
    };
    for (const { nodeId, property, keyframes } of motion.tracks) {
      const node = doc.nodes[nodeId];
      const up = upTo(doc, nodeId, frame.id);
      if (!isLayer(node) || up < 0 || keyframes.length === 0) continue;
      const layer = changeOf(nodeId);
      if (!layer || property === 'blur') {
        ctx.miss(layer ? 'Blur animation (kept for Evora)' : 'Animation of layers inside instances (kept for Evora)');
        insideOf(nodeId)?.tracks.push({
          property,
          keyframes: keyframes.map(({ style: _style, easingVariable, ...rest }) => ({ ...rest, ...(variable(easingVariable) ? { easingVariable: keyOf(easingVariable as string) } : {}) })),
        });
        continue;
      }
      if (written.has(`${nodeId}/${property}`)) {
        ctx.miss('Properties animated by two timelines at once (the outer frame’s is kept)');
        continue;
      }
      written.add(`${nodeId}/${property}`);
      if (top?.id !== frame.id) layerData(nodeId).frames[property] = up;
      if (property === 'fill') {
        const paints = list(layer.fillPaints).map(obj);
        const paint = paints.find((entry) => entry.type === 'SOLID');
        if (!paint) {
          ctx.miss('Fill colour animation of layers without a solid fill');
          continue;
        }
        const c = obj(paint.color);
        const base = paint.colorVar ? obj(paint.colorVar) : { value: { colorValue: { r: num(c.r), g: num(c.g), b: num(c.b), a: 1 } }, dataType: 'COLOR', resolvedDataType: 'COLOR' };
        paint.colorVar = animated(base, 'COLOR', trackOut(node, property, keyframes));
        continue;
      }
      const field = FIELD_OF[property];
      const bound = list(obj(layer.parameterConsumptionMap).entries).map(obj).find((entry) => entry.variableField === field)?.variableData;
      const rest = fileValue(node, property, currentValue(node, property));
      bind(layer, field, animated(bound ? obj(bound) : { value: rest.value, dataType: rest.type, resolvedDataType: rest.type }, rest.type, trackOut(node, property, keyframes)));
    }
    for (const use of motion.styles ?? []) {
      const up = upTo(doc, use.nodeId, frame.id);
      if (!isLayer(doc.nodes[use.nodeId]) || up < 0 || doc.styles[use.styleId]?.type !== 'MOTION') continue;
      const data: UseData = { style: use.styleId, offset: use.offset };
      if (changeOf(use.nodeId)) layerData(use.nodeId).styles.push({ ...data, ...(top?.id !== frame.id ? { up } : {}) });
      else insideOf(use.nodeId)?.styles.push(data);
    }

    for (const { nodeId, ...split } of motion.splits ?? []) {
      if (doc.nodes[nodeId]?.type !== 'TEXT' || upTo(doc, nodeId, frame.id) < 0) continue;
      ctx.miss('Text animated by letter, word or line (animated as a whole; kept for Evora)');
      const own = insideOf(nodeId);
      if (own) own.split = split;
    }

    if ((motion.sounds ?? []).length > 0) ctx.miss('Sound on timelines (left out)');

    const delay = variable(motion.delayVariable);
    const data: TimelineData = { trigger: motion.trigger, delay: motion.delay, ...(delay ? { delayVariable: keyOf(delay) } : {}), ...(inside.size > 0 ? { inside: [...inside.values()] } : {}) };
    keep(change, 'motion', data);
  }
  for (const [id, duration] of inner) {
    const change = changeOf(id);
    if (change) Object.assign(change, { timelineDuration: BigInt(Math.round(duration * MICROSECONDS)), videoPlayback: { autoplay: true, mediaLoop: false, muted: true } });
  }
  for (const [id, data] of layers) {
    const change = changeOf(id);
    if (change && (Object.keys(data.frames).length > 0 || data.styles.length > 0)) keep(change, 'animation', { ...(Object.keys(data.frames).length > 0 ? { frames: data.frames } : {}), ...(data.styles.length > 0 ? { styles: data.styles } : {}) });
  }
}

// ------------------------------------------------------------------ reading

/** A keyframe of a file, in the file's units: one number, or two or a colour. */
interface FileKeyframe {
  /** Milliseconds. */
  time: number;
  value: KiwiObject;
  easing: EasingValue;
  hold: boolean;
  variable?: string;
}
interface FileTrack {
  operation: string;
  keyframes: FileKeyframe[];
}

/** What a file animates, taken off its nodes before they are read. */
export interface FigMotionNotes {
  /** The tracks of a layer, by its GUID key and then by Figma's field ("FILL" for the colour of its first solid fill). */
  layers: Map<string, Map<string, FileTrack[]>>;
  frames: Map<string, { duration: number | null; autoplay: boolean; loop: boolean; variable?: string; data: TimelineData | null }>;
  data: Map<string, LayerData>;
  styles: { key: string; name: string; description: string; motion: unknown }[];
}

const isKeyframed = (data: KiwiValue | undefined): boolean => str(obj(obj(obj(data).value).expressionValue).expressionFunction) === 'KEYFRAME';
const baseOf = (data: KiwiValue | undefined): KiwiObject => obj(list(obj(obj(obj(data).value).expressionValue).expressionArguments)[0]);
/** Whether what a field holds is more than a plain value the node's own field has too. */
const isLink = (data: KiwiObject): boolean => Boolean(obj(data.value).alias || obj(data.value).propRefValue || obj(data.value).expressionValue);
const milliseconds = (value: KiwiValue | undefined): number => (typeof value === 'bigint' || typeof value === 'number' ? Number(value) / MICROSECONDS : 0);
const aliasKey = (data: KiwiValue | undefined): string | undefined => {
  const guid = obj(obj(obj(data).value).alias).guid;
  return guid ? guidKey(guid) : undefined;
};
const entryOf = (change: KiwiObject, field: string): KiwiObject | undefined => {
  for (const map of [change.parameterConsumptionMap, change.variableConsumptionMap]) {
    const found = list(obj(map).entries).map(obj).find((entry) => str(entry.variableField) === field);
    if (found) return obj(found.variableData);
  }
  return undefined;
};

/** Puts what a field holds at rest in place of every animated field of a value, in place. Returns how many there were. */
function atRest(value: KiwiValue | undefined, depth = 0): number {
  if (!value || typeof value !== 'object' || value instanceof Uint8Array || depth > 24) return 0;
  let count = 0;
  if (Array.isArray(value)) {
    for (const item of value) count += atRest(item, depth + 1);
    return count;
  }
  if (Array.isArray(value.entries)) {
    value.entries = value.entries.filter((entry) => {
      if (!isKeyframed(obj(entry).variableData)) return true;
      count++;
      const base = baseOf(obj(entry).variableData);
      if (!isLink(base)) return false;
      obj(entry).variableData = base;
      return true;
    });
  }
  for (const key in value) {
    const item = value[key];
    if (isKeyframed(item)) {
      count++;
      const base = baseOf(item);
      if (isLink(base)) value[key] = base;
      else delete value[key];
    }
    count += atRest(value[key], depth + 1);
  }
  return count;
}

/**
 * Notes what a file animates and takes it off the nodes, which are left as
 * they are at rest, for the rest of the reader to read as any others.
 */
export function figMotionNotes(changes: readonly KiwiObject[], children: ReadonlyMap<string, readonly KiwiObject[]>, miss: (what: string) => void): FigMotionNotes {
  const notes: FigMotionNotes = { layers: new Map(), frames: new Map(), data: new Map(), styles: [] };
  const byKey = new Map<string, KiwiObject>();
  for (const change of changes) if (change.type === 'KEYFRAME_TRACK' || change.type === 'ANIMATION_PRESET_INSTANCE') byKey.set(guidKey(change.guid), change);

  const trackOf = (key: string): FileTrack | null => {
    const change = byKey.get(key);
    if (change?.type !== 'KEYFRAME_TRACK') return null;
    // A preset's track counts from where the preset starts.
    const start = milliseconds(byKey.get(guidKey(obj(change.parentIndex).guid))?.timelineOffset);
    const keyframes = (children.get(key) ?? [])
      .filter((child) => child.type === 'KEYFRAME')
      .map((child): FileKeyframe => {
        const variable = aliasKey(entryOf(child, 'EASING_DATA'));
        const hold = str(obj(child.easingData).easingType) === 'HOLD';
        return { time: Math.max(0, start + milliseconds(child.timelinePosition)), value: obj(obj(child.keyframeValue).value), easing: figEasingIn(child.easingData), hold, ...(variable ? { variable } : {}) };
      })
      .sort((a, b) => a.time - b.time);
    return keyframes.length > 0 ? { operation: str(change.keyframeOperation, 'SET'), keyframes } : null;
  };
  const tracksOf = (data: KiwiValue | undefined): FileTrack[] =>
    list(obj(obj(obj(list(obj(obj(obj(data).value).expressionValue).expressionArguments)[1]).value).keyframeTrackParameterValue).parameters).flatMap((parameter) => {
      const value = obj(obj(parameter).value);
      const id = obj(obj(value.manual).keyframeTrackId).guid ?? obj(obj(value.animationPreset).keyframeTrackId).guid;
      return (id && trackOf(guidKey(id))) || [];
    });

  for (const change of changes) {
    const key = guidKey(change.guid);
    if (change.pluginData) {
      const data = evoraData(change);
      if (data.animation) notes.data.set(key, data.animation as LayerData);
      if (data.motion) notes.frames.set(key, { duration: null, autoplay: true, loop: false, data: data.motion as TimelineData });
      if (Array.isArray(data[STYLES_KEY])) {
        for (const raw of data[STYLES_KEY] as unknown[]) {
          const style = raw as { key?: unknown; name?: unknown; description?: unknown; motion?: unknown } | null;
          if (style && typeof style.key === 'string') notes.styles.push({ key: style.key, name: typeof style.name === 'string' ? style.name : 'Animation style', description: typeof style.description === 'string' ? style.description : '', motion: style.motion });
        }
      }
    }
    // How a frame's timeline plays.
    const variable = aliasKey(entryOf(change, 'TIMELINE_DURATION'));
    const definition = obj(list(obj(change.timelineDefinitions).entries).map((entry) => obj(obj(entry).data)).find((data) => data.defaultTimeline === true));
    if (change.timelineDuration !== undefined || variable || Object.keys(definition).length > 0 || notes.frames.has(key)) {
      const own = milliseconds(change.timelineDuration) || milliseconds(definition.durationUs);
      const playback = obj(change.videoPlayback);
      notes.frames.set(key, {
        duration: own > 0 ? own : null,
        autoplay: (playback.autoplay ?? definition.autoplay) !== false,
        loop: playback.mediaLoop === true || str(definition.playbackStyle, 'ONCE') !== 'ONCE',
        ...(variable ? { variable } : {}),
        data: notes.frames.get(key)?.data ?? null,
      });
      for (const name of ['parameterConsumptionMap', 'variableConsumptionMap']) {
        const map = obj(change[name]);
        if (map.entries) map.entries = list(map.entries).filter((entry) => str(obj(entry).variableField) !== 'TIMELINE_DURATION');
      }
    }
    if (byKey.size === 0 || change.type === 'KEYFRAME' || change.type === 'KEYFRAME_TRACK') continue;

    // What moves it.
    const fields = new Map<string, FileTrack[]>();
    let noted = 0;
    const seen = new Set<string>();
    for (const map of [change.parameterConsumptionMap, change.variableConsumptionMap]) {
      for (const entry of list(obj(map).entries).map(obj)) {
        if (!isKeyframed(entry.variableData)) continue;
        noted++;
        const field = str(entry.variableField);
        if (seen.has(field)) continue;
        seen.add(field);
        const tracks = tracksOf(entry.variableData);
        if (tracks.length > 0) fields.set(field, tracks);
      }
    }
    const paint = list(change.fillPaints).map(obj).find((entry) => str(entry.type) === 'SOLID');
    if (paint && isKeyframed(paint.colorVar)) {
      noted++;
      const tracks = tracksOf(paint.colorVar);
      if (tracks.length > 0) fields.set('FILL', tracks);
    }
    if (fields.size > 0) notes.layers.set(key, fields);
    for (let left = atRest(change) - noted; left > 0; left--) miss('Animation of other fills, strokes and effects, and of layers inside instances (shown at rest)');
  }
  return notes;
}

/** Evora's animation styles kept in a file, by the key its layers name them with. */
export function figMotionStylesIn(notes: FigMotionNotes, idOf: (key: string) => string, hasVariable: (id: string) => boolean): Map<string, Style & { motion: MotionStyleValues }> {
  const out = new Map<string, Style & { motion: MotionStyleValues }>();
  for (const { key, name, description, motion } of notes.styles) {
    const values = mapMotionStyle(motionStyleOf(motion), (from) => (hasVariable(idOf(from)) ? idOf(from) : undefined));
    out.set(key, {
      id: idOf(`motionStyle:${key}`),
      name,
      description,
      type: 'MOTION',
      paints: [],
      text: { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: null, letterSpacing: 0, textDecoration: 'NONE', textCase: 'ORIGINAL', paragraphSpacing: 0 },
      effects: [],
      grids: [],
      remote: null,
      motion: values,
    });
  }
  return out;
}

type Numbers = { time: number; value: number; easing: EasingValue; hold: boolean; variable?: string }[];

/** One track of a field out of the several that a layer's own keyframes and presets give it, each working on what the ones before it leave. */
function together(tracks: readonly { operation: string; keyframes: Numbers }[], base: number): { keyframes: Numbers; exact: boolean } {
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;
  let out: Numbers = [];
  let exact = true;
  for (const { operation, keyframes } of tracks) {
    const rest = operation === 'SCALE' ? 1 : operation === 'OFFSET' ? 0 : null;
    const on = (value: number, under: number): number => (operation === 'SCALE' ? under * value : operation === 'OFFSET' ? under + value : value);
    const first = keyframes[0] as Numbers[number];
    const last = keyframes[keyframes.length - 1] as Numbers[number];
    if (out.length === 0 || rest === null) {
      out = keyframes.map((frame) => ({ ...frame, value: on(frame.value, base) }));
      continue;
    }
    // One after the other, each at rest where the other one plays: a fade in and a fade out, say.
    const outFirst = out[0] as Numbers[number];
    const outLast = out[out.length - 1] as Numbers[number];
    if (first.time >= outLast.time && near(first.value, rest)) out = [...out, ...keyframes.filter((frame) => frame.time > outLast.time || !near(frame.value, rest)).map((frame) => ({ ...frame, value: on(frame.value, outLast.value) }))];
    else if (last.time <= outFirst.time && near(last.value, rest)) out = [...keyframes.map((frame) => ({ ...frame, value: on(frame.value, outFirst.value) })), ...out.filter((frame) => frame.time > last.time)];
    else exact = false;
  }
  return { keyframes: out, exact };
}

export interface FigMotionInContext {
  idOf(key: string): string;
  /** The document's styles by the key a file's layers name them with. */
  styles: ReadonlyMap<string, Style>;
  miss(what: string): void;
}

/** Gives the frames of a document that has been read, its layers in their places, the timelines a file has for them. */
export function figMotionIn(doc: Document, notes: FigMotionNotes, ctx: FigMotionInContext): Document {
  if (notes.layers.size === 0 && ![...notes.frames.values()].some((frame) => frame.data)) return doc;
  type Track = { nodeId: NodeId; property: MotionProperty; keyframes: unknown[] };
  const timelines = new Map<NodeId, { tracks: Track[]; uses: { styleId: string; nodeId: NodeId; offset: number }[]; splits: unknown[] }>();
  const timelineOf = (id: NodeId): { tracks: Track[]; uses: { styleId: string; nodeId: NodeId; offset: number }[]; splits: unknown[] } => {
    const known = timelines.get(id) ?? { tracks: [], uses: [], splits: [] };
    timelines.set(id, known);
    return known;
  };
  const variableOf = (key: unknown, type: string): string | undefined => {
    const id = typeof key === 'string' ? ctx.idOf(key) : undefined;
    return id && doc.variables[id]?.type === type ? id : undefined;
  };
  /** The frame so many parents up from a layer, or else its outermost one. */
  const frameFor = (id: NodeId, up: unknown): FrameNode | null => {
    if (typeof up !== 'number') return outermost(doc, id);
    let node = doc.nodes[id];
    for (let step = 0; step < up && isLayer(node); step++) node = doc.nodes[node.parentId];
    return isFrame(node) ? node : outermost(doc, id);
  };
  const use = (raw: unknown, nodeId: NodeId, frame: (data: UseData) => FrameNode | null): void => {
    for (const entry of Array.isArray(raw) ? raw : []) {
      const data = entry as UseData | null;
      const style = typeof data?.style === 'string' ? ctx.styles.get(data.style) : undefined;
      const target = data && style ? frame(data) : null;
      if (target && style && typeof data?.offset === 'number') timelineOf(target.id).uses.push({ styleId: style.id, nodeId, offset: data.offset });
    }
  };

  /** Keyframes in this application's order of things: the easing of a segment on the keyframe it starts from. */
  const shifted = (keyframes: Numbers | { time: number; value: RGB; easing: EasingValue; hold: boolean; variable?: string }[]): unknown[] => {
    const out: unknown[] = [];
    keyframes.forEach((frame, index) => {
      const next = keyframes[(index + 1) % keyframes.length] as Numbers[number];
      const variable = variableOf(next.variable, 'EASING');
      const segment = index + 1 < keyframes.length;
      out.push({ time: frame.time, value: frame.value, ...(next.hold ? { easing: 'LINEAR' } : next.easing), ...(variable && !next.hold ? { easingVariable: variable } : {}) });
      // Held until the next one: there is no such easing here, so it stays until just before.
      if (segment && next.hold && next.time > frame.time) out.push({ time: Math.max((frame.time + next.time) / 2, next.time - 1), value: frame.value, easing: 'LINEAR' });
    });
    return out;
  };
  const numbers = (track: FileTrack, part: 'x' | 'y' | null): Numbers => track.keyframes.map(({ value, ...rest }) => ({ ...rest, value: part ? num(obj(value.vectorValue)[part]) : num(value.floatValue) }));

  for (const [key, fields] of notes.layers) {
    const nodeId = ctx.idOf(key);
    const node = doc.nodes[nodeId];
    if (!isLayer(node)) continue;
    const kept = notes.data.get(key);
    const frames = (kept?.frames && typeof kept.frames === 'object' ? kept.frames : {}) as Record<string, unknown>;
    const add = (property: MotionProperty, keyframes: unknown[]): void => {
      const frame = frameFor(nodeId, frames[property]);
      if (!frame || (frame.id === nodeId && (property === 'x' || property === 'y'))) {
        ctx.miss('Animation of layers that are not in a frame (shown at rest)');
        return;
      }
      timelineOf(frame.id).tracks.push({ nodeId, property, keyframes });
    };
    const number = (property: MotionProperty, tracks: readonly FileTrack[], part: 'x' | 'y' | null, base: number, own: (value: number) => number): void => {
      const { keyframes, exact } = together(tracks.map((track) => ({ operation: track.operation, keyframes: numbers(track, part) })), base);
      if (!exact) ctx.miss('Animations on top of each other on one property (the first is kept)');
      add(property, shifted(keyframes.map((frame) => ({ ...frame, value: own(frame.value) }))));
    };
    const get = (field: string): FileTrack[] | undefined => fields.get(field);
    for (const [field, tracks] of fields) {
      if (field === 'MOTION_TRANSLATION_XY') {
        number('x', tracks, 'x', 0, (value) => pixels(node.x + value));
        number('y', tracks, 'y', 0, (value) => pixels(node.y + value));
      } else if (field === 'MOTION_TRANSLATION_X') number('x', tracks, null, 0, (value) => pixels(node.x + value));
      else if (field === 'MOTION_TRANSLATION_Y') number('y', tracks, null, 0, (value) => pixels(node.y + value));
      else if (field === 'MOTION_ROTATION') number('rotation', tracks, null, 0, (value) => pixels(node.rotation + value * DEGREES));
      else if (field === 'OPACITY') number('opacity', tracks, null, node.opacity * 100, (value) => decimal(value / 100));
      else if (field === 'WIDTH' || field === 'HEIGHT') number(field === 'WIDTH' ? 'width' : 'height', tracks, null, field === 'WIDTH' ? node.width : node.height, pixels);
      else if (field === 'CORNER_RADIUS') number('cornerRadius', tracks, null, currentValue(node, 'cornerRadius') as number, pixels);
      else if (field === 'MOTION_SCALE_XY') {
        if (tracks.some((track) => track.keyframes.some(({ value }) => Math.abs(num(obj(value.vectorValue).x) - num(obj(value.vectorValue).y)) > 1e-4))) ctx.miss('Scaling by different amounts across and down (the amount across is used for both)');
        number('scale', tracks, 'x', 1, decimal);
      } else if (field === 'MOTION_SCALE_X' || field === 'MOTION_SCALE_Y') {
        const across = get('MOTION_SCALE_X');
        const down = get('MOTION_SCALE_Y');
        if (field === 'MOTION_SCALE_Y' && across) continue;
        const values = (all: FileTrack[] | undefined): string => JSON.stringify(all?.map((track) => track.keyframes.map((frame) => [Math.round(frame.time), num(frame.value.floatValue).toFixed(3)])));
        if (values(across) !== values(down)) ctx.miss('Scaling by different amounts across and down (the amount across is used for both)');
        number('scale', tracks, null, 1, decimal);
      } else if (field === 'FILL') {
        if (tracks.length > 1) ctx.miss('Animations on top of each other on one property (the first is kept)');
        add(
          'fill',
          shifted(
            (tracks[0] as FileTrack).keyframes.map(({ value, ...rest }) => {
              const c = obj(value.colorValue);
              return { ...rest, value: { r: decimal(num(c.r)), g: decimal(num(c.g)), b: decimal(num(c.b)) } };
            }),
          ),
        );
      } else ctx.miss(`Animation of “${field}” (shown at rest)`);
    }
  }
  for (const [key, data] of notes.data) {
    const nodeId = ctx.idOf(key);
    if (isLayer(doc.nodes[nodeId])) use(data.styles, nodeId, (entry) => frameFor(nodeId, entry.up));
  }
  // Layers inside instances, which only Evora's own data has.
  for (const [key, { data }] of notes.frames) {
    const frame = doc.nodes[ctx.idOf(key)];
    if (!data || !isFrame(frame)) continue;
    const timeline = timelineOf(frame.id);
    for (const raw of Array.isArray(data.inside) ? data.inside : []) {
      const entry = raw as { path?: unknown; tracks?: unknown; styles?: unknown; split?: unknown } | null;
      const path = Array.isArray(entry?.path) ? entry.path.filter((step): step is string => typeof step === 'string') : [];
      if (!entry || path.length < 1) continue;
      let id = ctx.idOf(path[0] as string);
      for (const step of path.slice(1)) id = mirrorId(id, ctx.idOf(step));
      if (!isLayer(doc.nodes[id])) continue;
      for (const item of Array.isArray(entry.tracks) ? entry.tracks : []) {
        const track = item as { property?: unknown; keyframes?: unknown } | null;
        if (!track || !(MOTION_PROPERTIES as readonly unknown[]).includes(track.property) || !Array.isArray(track.keyframes)) continue;
        const keyframes = (track.keyframes as Record<string, unknown>[]).map(({ easingVariable, ...rest }) => ({ ...rest, ...(variableOf(easingVariable, 'EASING') ? { easingVariable: variableOf(easingVariable, 'EASING') } : {}) }));
        timeline.tracks.push({ nodeId: id, property: track.property as MotionProperty, keyframes });
      }
      if (entry.split && typeof entry.split === 'object') timeline.splits.push({ ...entry.split, nodeId: id });
      use(entry.styles, id, () => frame);
    }
  }

  const patches: Record<NodeId, LayerPatch> = {};
  const settings = new Map([...notes.frames].map(([key, frame]) => [ctx.idOf(key), frame]));
  for (const [id, { tracks, uses, splits }] of timelines) {
    const frame = settings.get(id);
    const data = frame?.data;
    const trigger = frame && !frame.autoplay ? 'NONE' : data?.trigger === 'AFTER_DELAY' ? 'AFTER_DELAY' : 'ON_LOAD';
    const duration = variableOf(frame?.variable, 'TIMING');
    const delay = variableOf(data?.delayVariable, 'TIMING');
    const motion = motionOf({
      duration: frame?.duration ?? FIGMA_DURATION,
      loop: frame?.loop ?? false,
      trigger,
      delay: data?.delay ?? 0,
      tracks,
      splits,
      ...(duration ? { durationVariable: duration } : {}),
      ...(delay ? { delayVariable: delay } : {}),
    });
    if (motion) patches[id] = { motion: linkMotionStyles(doc, id, motion, uses) } as LayerPatch;
  }
  return Object.keys(patches).length > 0 ? patchNodes(doc, patches) : doc;
}
