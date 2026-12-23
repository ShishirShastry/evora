import { DEFAULT_MOTION, type Motion, type MotionProperty } from '../document/motionTypes';
import { isLayer, type DesignNode, type Document, type LayerNode, type NodeId, type Paint, type RGB } from '../document/schema';
import { normalizeAngle } from '../math/geometry';
import { applyValues, currentValue, evenBlurOf, posedByPart, sampleTrack, setKeyframe, splitPoses } from './motion';
import { isSplitProperty, splitOf, withoutTextPose } from './textSplit';

/**
 * Auto-keyframing: a frame shown at a moment of its animation (`poseDocument`),
 * and an edit made to it there turned into keyframes (`recordEdit`). Values
 * that can be animated go on the timeline and the design keeps its own;
 * everything else the edit did (new layers, names, strokes, an added fill)
 * is done to the design as always.
 */

type Values = Partial<Record<MotionProperty, number | RGB>>;
type SolidFill = Extract<Paint, { type: 'SOLID' }>;

/** The frame's own place is not animated on the canvas, as it is not in a prototype. */
const ownPlace = (frameId: NodeId, nodeId: NodeId, property: MotionProperty): boolean => nodeId === frameId && (property === 'x' || property === 'y');

const motionOfFrame = (doc: Document, frameId: NodeId): Motion | undefined => {
  const frame = doc.nodes[frameId];
  return isLayer(frame) && frame.type === 'FRAME' ? frame.motion : undefined;
};

const isInside = (doc: Document, frameId: NodeId, id: NodeId): boolean => {
  let at: NodeId | null | undefined = id;
  for (let step = 0; at && step < 1000; step++) {
    if (at === frameId) return true;
    at = doc.nodes[at]?.parentId;
  }
  return false;
};

/** The animated values of each layer of a frame at a moment. */
function valuesAt(doc: Document, frameId: NodeId, time: number): Map<NodeId, Values> {
  const out = new Map<NodeId, Values>();
  const motion = motionOfFrame(doc, frameId);
  for (const track of motion?.tracks ?? []) {
    // What a text's parts do leaves the layer itself where it is.
    if (motion?.splits && isSplitProperty(track.property) && splitOf(motion, doc.nodes[track.nodeId])) continue;
    if (ownPlace(frameId, track.nodeId, track.property) || !isInside(doc, frameId, track.nodeId)) continue;
    const value = sampleTrack(track, time);
    if (value === undefined) continue;
    const values = out.get(track.nodeId) ?? {};
    values[track.property] = value;
    out.set(track.nodeId, values);
  }
  return out;
}

/** The document with a frame's layers as they are at a moment of its animation. The document itself when nothing in it is animated. */
export function poseDocument(doc: Document, frameId: NodeId, time: number): Document {
  const values = valuesAt(doc, frameId, time);
  const motion = motionOfFrame(doc, frameId);
  const poses = motion?.splits ? [...splitPoses(doc, motion, time)].filter(([id]) => isInside(doc, frameId, id)) : [];
  if (values.size === 0 && poses.length === 0) return doc;
  const nodes: Record<NodeId, DesignNode> = { ...doc.nodes };
  for (const [id, own] of values) {
    const node = doc.nodes[id];
    if (isLayer(node)) nodes[id] = applyValues(node, own);
  }
  for (const [id, pose] of poses) nodes[id] = posedByPart(nodes[id] as LayerNode, pose);
  return { ...doc, nodes };
}

/** The value a layer's property has at a moment: its track's, or the design's when it has none. */
export function valueAt(doc: Document, frameId: NodeId, nodeId: NodeId, property: MotionProperty, time: number): number | RGB | undefined {
  const node = doc.nodes[nodeId];
  if (!isLayer(node)) return undefined;
  const track = motionOfFrame(doc, frameId)?.tracks.find((entry) => entry.nodeId === nodeId && entry.property === property);
  return (track && sampleTrack(track, time)) ?? currentValue(node, property);
}

/** A keyframe at a moment; a property animated for the first time later than the start also gets one there, with the value it had, so that it moves. */
export function keyframeWithStart(motion: Motion | undefined, nodeId: NodeId, property: MotionProperty, time: number, value: number | RGB, designed: number | RGB): Motion {
  const tracked = motion?.tracks.some((track) => track.nodeId === nodeId && track.property === property);
  const started = tracked || time <= 0 ? motion : setKeyframe(motion, nodeId, property, 0, designed);
  return setKeyframe(started, nodeId, property, time, value);
}

export interface RecordOptions {
  frameId: NodeId;
  /** Milliseconds on the frame's timeline. */
  time: number;
  /** Whether a layer's changes are put on the timeline. Those of other layers are made to the design. */
  records: (id: NodeId) => boolean;
}

const differs = (a: number, b: number): boolean => Math.abs(a - b) > 1e-6;
const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const solidIndex = (fills: readonly Paint[]): number => fills.findIndex((paint) => paint.type === 'SOLID');

/** An edited layer with the scale at this moment taken out of its box. */
function unscaled(edited: LayerNode, posed: LayerNode, before: LayerNode, scale: number | undefined): { x: number; y: number; width: number; height: number } {
  if (scale === undefined) return { x: edited.x, y: edited.y, width: edited.width, height: edited.height };
  const width = !differs(edited.width, posed.width) || scale <= 0 ? before.width : edited.width / scale;
  const height = !differs(edited.height, posed.height) || scale <= 0 ? before.height : edited.height / scale;
  return { x: edited.x + (edited.width - width) / 2, y: edited.y + (edited.height - height) / 2, width, height };
}

/**
 * The document after an edit made to a pose of it. `edited` came from
 * `posed`, which is `poseDocument(base, …)` at the options' moment, or `base`
 * itself for an edit worked out from the design.
 */
export function recordEdit(base: Document, posed: Document, edited: Document, options: RecordOptions): Document {
  if (edited === posed) return base;
  const { frameId, time } = options;
  const frame = edited.nodes[frameId];
  let motion = motionOfFrame(edited, frameId);
  const recorded = motion;
  const canRecord = isLayer(frame) && frame.type === 'FRAME';
  const posedValues = posed === base ? new Map<NodeId, Values>() : valuesAt(base, frameId, time);
  const nodes: Record<NodeId, DesignNode> = { ...edited.nodes };

  for (const id in edited.nodes) {
    const e = edited.nodes[id];
    const p = posed.nodes[id];
    const b = base.nodes[id];
    if (e === p) {
      if (b) nodes[id] = b;
      continue;
    }
    if (!isLayer(e) || !isLayer(p) || !isLayer(b)) {
      // One made from a posed text is as that is, but does not go on moving.
      if (isLayer(e)) nodes[id] = withoutTextPose(e);
      continue;
    }
    const inFrame = canRecord && isInside(edited, frameId, id);
    if (!inFrame && p === b) continue;

    const values = posedValues.get(id) ?? {};
    const { scale, ...rest } = values;
    // The layer at this moment, before it is scaled.
    const before = p === b ? b : applyValues(b, rest);
    const box = unscaled(e, p, before, typeof scale === 'number' ? Math.max(0, scale) : undefined);
    const out = { ...withoutTextPose(e) } as LayerNode & Record<string, unknown>;
    // A change of what the layer takes its values from is a change to the design, and so is one of a vector's points.
    const rebound = !same(e.styleRefs, p.styleRefs) || !same(e.boundVariables, p.boundVariables);
    const reshaped = e.type === 'VECTOR' && p.type === 'VECTOR' && e.network !== p.network;
    const moved = e.parentId !== p.parentId;
    const records = inFrame && !rebound && options.records(id);
    const record = (property: MotionProperty, value: number | RGB): void => {
      motion = keyframeWithStart(motion, id, property, time, value, currentValue(b, property));
    };

    for (const key of ['x', 'y', 'width', 'height'] as const) {
      if (!differs(box[key], before[key])) out[key] = moved ? box[key] : b[key];
      else if (reshaped) out[key] = key === 'x' || key === 'y' ? b[key] + (box[key] - before[key]) : box[key];
      else if (records && !moved && !ownPlace(frameId, id, key)) {
        record(key, box[key]);
        out[key] = b[key];
      } else out[key] = box[key];
    }

    // The short way round from where it is, so that turning past half a turn does not spin back.
    const rotation = p.rotation + normalizeAngle(e.rotation - p.rotation);
    if (!differs(rotation, p.rotation)) out.rotation = moved ? e.rotation : b.rotation;
    else if (records && !moved) {
      record('rotation', rotation);
      out.rotation = b.rotation;
    }

    if (!differs(e.opacity, p.opacity)) out.opacity = b.opacity;
    else if (records) {
      record('opacity', e.opacity);
      out.opacity = b.opacity;
    }

    // An animated blur is an effect of the pose; other changes of the effects are the design's.
    if (same(e.effects, p.effects)) out.effects = b.effects;
    else if (typeof values.blur === 'number') {
      const [eBlur, bBlur] = [evenBlurOf(e), evenBlurOf(b)];
      if (records && differs(eBlur?.radius ?? 0, evenBlurOf(p)?.radius ?? 0)) record('blur', eBlur?.radius ?? 0);
      out.effects = eBlur ? e.effects.flatMap((effect) => (effect !== eBlur ? [effect] : bBlur ? [bBlur] : [])) : bBlur ? [...e.effects, bBlur] : e.effects;
    }

    const round = (node: LayerNode): number | undefined => ('cornerRadius' in node ? node.cornerRadius : undefined);
    const [eRadius, pRadius, bRadius] = [round(e), round(p), round(b)];
    if (eRadius !== undefined && pRadius !== undefined && bRadius !== undefined) {
      const radius = out as LayerNode & { cornerRadius: number; cornerRadii?: unknown };
      const radii = (node: LayerNode): unknown => ('cornerRadii' in node ? (node.cornerRadii ?? null) : null);
      const plain = radii(e) === null;
      const restore = (): void => {
        radius.cornerRadius = bRadius;
        if ('cornerRadii' in b) radius.cornerRadii = b.cornerRadii;
      };
      if (same(radii(e), radii(p)) && !differs(eRadius, pRadius)) restore();
      else if (records && plain && differs(eRadius, pRadius)) {
        record('cornerRadius', eRadius);
        restore();
      }
    }

    out.fills = fillsAfter(b, p, e, records ? (color) => record('fill', color) : null);
    nodes[id] = out;
  }

  if (motion !== recorded && canRecord) nodes[frameId] = { ...(nodes[frameId] as LayerNode), motion: motion ?? { ...DEFAULT_MOTION, tracks: [] } } as DesignNode;
  return { ...edited, nodes };
}

/** The design's fills after an edit of the fills as posed: a new colour of the first solid fill is recorded, anything else is kept. */
function fillsAfter(base: LayerNode, posed: LayerNode, edited: LayerNode, record: ((color: RGB) => void) | null): Paint[] {
  if (edited.fills === posed.fills || same(edited.fills, posed.fills)) return base.fills;
  const at = solidIndex(posed.fills);
  if (at < 0) return edited.fills;
  const shown = posed.fills[at] as SolidFill;
  // Null when the pose itself put the fill there, for a colour animated on a layer that has none.
  const own = posed.fills.length === base.fills.length ? (base.fills[at] as SolidFill) : null;
  const next = edited.fills[at];
  if (record && edited.fills.length === posed.fills.length && next?.type === 'SOLID' && !same(next.color, shown.color)) {
    record({ ...next.color });
    return own ? edited.fills.map((paint, index) => (index === at ? { ...next, color: own.color } : paint)) : edited.fills.filter((_, index) => index !== at);
  }
  // The animated fill, wherever it now is, gets its own colour back.
  const kept = edited.fills.findIndex((paint) => paint.type === 'SOLID' && same(paint.color, shown.color));
  if (kept < 0) return edited.fills;
  return own ? edited.fills.map((paint, index) => (index === kept ? ({ ...paint, color: own.color } as Paint) : paint)) : edited.fills.filter((_, index) => index !== kept);
}
