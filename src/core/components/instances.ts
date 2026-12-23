import { Draft } from '../document/draft';
import { changedIds, changedIdsInOrder, idsOf, inRuns, settle, touchedSince } from '../document/changes';
import { factsOf, withInside } from '../scene/facts';
import { applyConstraints } from '../ops/transform';
import { textLayoutSizing } from '../document/factory';
import { setNodes } from '../document/mutate';
import { isFrame, isLayer, type ComponentProp, type DesignNode, type Document, type FrameNode, type InstanceOverrides, type LayerNode, type NodeId, type TextNode } from '../document/schema';
import { getAncestorIds, getChildIds } from '../scene/tree';
import { refsBeside, tokenControlled } from '../tokens/tokens';
import { scaleNetwork } from '../vector/network';
import { DELETED_MAIN_KEY, deletedMainData } from './restore';
import { withComponentCopyAssets } from './componentCopies';
import { recordDeletedComponents } from './deletedComponents';
import { documentHasSlots, instanceSlotFrames, prepareSlots, slotSkips } from './slots';

/**
 * Components and instances. A component is a frame that is the original of a
 * reusable piece of design; an instance is a frame that shows a component
 * somewhere else. What is in an instance is real layers, so that everything
 * else in the application (painting, selecting, Auto Layout) treats it as it
 * treats any frame, but those layers are not the designer's to arrange: each
 * mirrors one layer of the component (`sourceId`) and `syncInstances` keeps
 * it in step, after every change, the way a layout is kept in order.
 *
 * What a designer changes in an instance (a text, a fill, whether something
 * shows) is kept apart from the layers, on the instance, as `overrides`: for
 * a layer of the component, the properties that differ here. So a change to
 * the component reaches every instance and takes nothing away that was
 * changed in one.
 */

/** The properties of a layer inside an instance that may differ from the component's: what it shows, not where it is. */
export const OVERRIDABLE: readonly string[] = [
  'visible',
  'opacity',
  'fills',
  // The code of a code layer, with its picture (an image fill).
  'code',
  // What its React component is given, each prop for itself.
  'codeProps',
  'strokes',
  'strokeWeight',
  'strokeSides',
  // Its name, which a designer may change in one instance.
  'name',
  // Whether it is taken out of its Auto Layout frame's flow, which an instance may say for itself.
  'layoutPositioning',
  'strokeAlign',
  'strokeCap',
  'strokeJoin',
  'dashPattern',
  'regionFills',
  'strokeMiterAngle',
  'dashCap',
  'startCap',
  'endCap',
  'effects',
  'blendMode',
  'cornerRadius',
  'cornerRadii',
  'clipsContent',
  'characters',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'italic',
  'lineHeight',
  'letterSpacing',
  'textAlign',
  'verticalAlign',
  'textDecoration',
  'textCase',
  'listType',
  'paragraphSpacing',
  'styleRanges',
  // An instance may hold a translation of its component's text.
  'direction',
  'language',
  // A component used inside the component: which one it is, what was changed in it, and what its properties are set to.
  'componentId',
  'overrides',
  'propValues',
  // Its styles, the variables it is bound to, and the modes chosen on it.
  'styleRefs',
  'boundVariables',
  'variableModes',
  // What it does in a prototype.
  'reactions',
  // How a text grows, and a frame's layout grids (Figma lets an instance change both).
  'textAutoResize',
  'layoutGrids',
  // The spacing, padding and alignment of an Auto Layout frame inside the component.
  'itemSpacing',
  'counterAxisSpacing',
  'paddingLeft',
  'paddingRight',
  'paddingTop',
  'paddingBottom',
  'primaryAxisAlignItems',
  'counterAxisAlignItems',
  // How it is sized in Auto Layout (fixed, hugging, filling), whether it is locked, how its corners are smoothed, and an ellipse's arc.
  'layoutSizingHorizontal',
  'layoutSizingVertical',
  'locked',
  'cornerSmoothing',
  'arcStart',
  'arcSweep',
  'arcRatio',
];

/** What a component property can decide about a layer, and the type of property that decides it. */
const BOUND: readonly (readonly ['visible' | 'characters' | 'componentId', ComponentProp['type']])[] = [
  ['visible', 'BOOLEAN'],
  ['characters', 'TEXT'],
  ['componentId', 'INSTANCE_SWAP'],
];

/** The component set a component is a variant in, if it is in one. */
export function setOf(doc: Document, componentId: NodeId): FrameNode | null {
  const component = doc.nodes[componentId];
  const parent = isLayer(component) ? doc.nodes[component.parentId] : undefined;
  return isFrame(parent) && parent.kind === 'COMPONENT_SET' ? parent : null;
}

/** The properties of a component: its own, and those of the component set it is a variant in. */
export function propsOf(doc: Document, componentId: NodeId): ComponentProp[] {
  const component = doc.nodes[componentId];
  if (!isFrame(component)) return [];
  return [...(setOf(doc, componentId)?.componentProps ?? []), ...component.componentProps];
}

/** What an instance takes from its component for itself, as a frame: its look and its layout. */
const ROOT_COPIED: readonly string[] = [
  'fills',
  'strokes',
  'strokeWeight',
  'strokeSides',
  'strokeAlign',
  'strokeCap',
  'strokeJoin',
  'dashPattern',
  'effects',
  'cornerRadius',
  'cornerRadii',
  'clipsContent',
  'layoutMode',
  'layoutWrap',
  'primaryAxisAlignItems',
  'counterAxisAlignItems',
  'counterAxisAlignContent',
  'itemSpacing',
  'counterAxisSpacing',
  'paddingLeft',
  'paddingRight',
  'paddingTop',
  'paddingBottom',
  'itemsReversed',
  'overflow',
  'strokesIncludedInLayout',
  'itemReverseZIndex',
];

/**
 * Of those, the ones an instance may have its own way: its look, and (as in
 * Figma) the spacing, padding, alignment and order of its Auto Layout. Its
 * direction and wrapping stay the component's.
 */
export const ROOT_OVERRIDABLE: readonly string[] = [
  ...ROOT_COPIED.slice(0, 12),
  'primaryAxisAlignItems',
  'counterAxisAlignItems',
  'counterAxisAlignContent',
  'itemSpacing',
  'counterAxisSpacing',
  'paddingLeft',
  'paddingRight',
  'paddingTop',
  'paddingBottom',
  'itemsReversed',
  'strokeMiterAngle',
  'dashCap',
];

/** What a layer inside an instance does not take from the layer it mirrors: who it is, and where the layout has put it. */
const NOT_COPIED = new Set(['id', 'parentId', 'order', 'sourceId', 'exportSettings', 'devStatus', 'devHandoff', 'annotations', 'devResources', 'codeConnect']);
const GEOMETRY: readonly string[] = ['x', 'y', 'width', 'height', 'rotation'];

type Props = Record<string, unknown>;

/** Whether two values are written the same. Most that are compared are the very same, or two empty lists. */
const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a === 'string' || typeof a === 'boolean' || typeof b === 'string' || typeof b === 'boolean') return false;
  if (Array.isArray(a) && Array.isArray(b) && (a.length === 0 || b.length === 0)) return a.length === b.length;
  return JSON.stringify(a) === JSON.stringify(b);
};

export function isComponent(node: DesignNode | undefined): node is FrameNode {
  return isFrame(node) && node.kind === 'COMPONENT';
}

export function isInstance(node: DesignNode | undefined): node is FrameNode {
  return isFrame(node) && node.kind === 'INSTANCE';
}

/**
 * The instance a layer is part of, when the layer mirrors one of a
 * component's: the frame above it that is an instance and whose mirror of
 * that layer it is (`mirrorId`). That is the nearest instance above it,
 * except for what a component's nested instance holds in a slot: there the
 * copy in an instance of the outer component is the outer instance's. The
 * nearest instance when none matches.
 */
export function instanceOf(doc: Document, id: NodeId): FrameNode | null {
  const node = doc.nodes[id];
  if (!isLayer(node) || node.sourceId === null) return null;
  let nearest: FrameNode | null = null;
  for (const ancestorId of getAncestorIds(doc, id)) {
    const ancestor = doc.nodes[ancestorId];
    if (!isInstance(ancestor)) continue;
    if (mirrorId(ancestorId, node.sourceId) === id) return ancestor;
    nearest ??= ancestor;
  }
  return nearest;
}

/** Whether a layer is inside a component or an instance, or is one. Such a layer cannot be made into a component. */
export function inComponent(doc: Document, id: NodeId): boolean {
  return [id, ...getAncestorIds(doc, id)].some((nodeId) => {
    const node = doc.nodes[nodeId];
    return isFrame(node) && node.kind !== 'FRAME';
  });
}

/**
 * The ID of the layer that mirrors `sourceId` in the instance `instanceId`.
 * It is worked out from the two, so that the same layer of the same instance
 * is the same node however often the instance is rebuilt, and undo, selection
 * and collaboration can rely on it.
 */
export function mirrorId(instanceId: NodeId, sourceId: NodeId): NodeId {
  let known = mirrorIds.get(instanceId);
  let id = known?.get(sourceId);
  if (id !== undefined) return id;
  id = workOutMirrorId(instanceId, sourceId);
  if (mirrorIdsKept >= MIRROR_IDS_MAX) {
    mirrorIds.clear();
    mirrorIdsKept = 0;
    known = undefined;
  }
  if (!known) mirrorIds.set(instanceId, (known = new Map()));
  known.set(sourceId, id);
  mirrorIdsKept++;
  return id;
}

/** The IDs worked out, by instance and source: the same ones are asked for again at every pass. */
const mirrorIds = new Map<NodeId, Map<NodeId, NodeId>>();
const MIRROR_IDS_MAX = 250_000;
let mirrorIdsKept = 0;

function workOutMirrorId(instanceId: NodeId, sourceId: NodeId): NodeId {
  const text = `${instanceId}:${sourceId}`;
  const alphabet = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  let out = '';
  for (let round = 0; out.length < 16; round++) {
    // FNV-1a, with a different start for each round.
    let hash = (0x811c9dc5 ^ (round * 0x9e3779b1)) >>> 0;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 0x01000193) >>> 0;
    }
    for (let k = 0; k < 5 && out.length < 16; k++) {
      out += alphabet[hash % 62];
      hash = Math.floor(hash / 62);
    }
  }
  return out;
}

/** What was changed in a component used inside a component, on top of what the component itself changed in it. */
export function mergeOverrides(base: InstanceOverrides, extra: InstanceOverrides | undefined): InstanceOverrides {
  if (!extra) return base;
  const merged: Record<NodeId, Props> = { ...base };
  for (const id in extra) {
    const own = base[id] ?? {};
    const props: Props = { ...own, ...extra[id] };
    // What is changed further in is laid over in the same way, at every depth.
    if (own.overrides && extra[id]?.overrides) props.overrides = mergeOverrides(own.overrides as InstanceOverrides, extra[id].overrides as InstanceOverrides);
    merged[id] = props;
  }
  return merged;
}

/** The part of `now` that is not already in `base`. */
function overridesBeyond(now: InstanceOverrides, base: InstanceOverrides): InstanceOverrides {
  const out: Record<NodeId, Props> = {};
  for (const id in now) {
    const props: Props = {};
    for (const key in now[id]) {
      const value = (now[id] as Props)[key];
      const before = base[id]?.[key];
      if (same(value, before)) continue;
      if (key !== 'overrides' || !before) props[key] = value;
      else {
        const deeper = overridesBeyond(value as InstanceOverrides, before as InstanceOverrides);
        if (Object.keys(deeper).length > 0) props[key] = deeper;
      }
    }
    if (Object.keys(props).length > 0) out[id] = props;
  }
  return out;
}

/**
 * The layers of a component that an instance mirrors: everything in it, down
 * to but not into the components it uses, except what an instance in it
 * holds as its own in a slot (slots.ts), which is the component's too.
 */
export function sourcesOf(doc: Document, componentId: NodeId): LayerNode[] {
  const out: LayerNode[] = [];
  const slots = documentHasSlots(doc);
  const walk = (parentId: NodeId, ownedOnly: boolean): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!isLayer(node) || (ownedOnly && node.sourceId !== null)) continue;
      out.push(node);
      if (!isInstance(node)) walk(id, false);
      else if (slots) for (const frameId of instanceSlotFrames(doc, id)) walk(frameId, true);
    }
  };
  walk(componentId, false);
  return out;
}

/**
 * The layers an instance holds as its own mirrors, with everything under
 * each. In a file with slots, only the layers that are this instance's
 * mirrors by their ID, which takes in the copies it holds in the slots of
 * instances inside it, and leaves out what those hold for themselves.
 */
export function mirrorsIn(doc: Document, instanceId: NodeId): LayerNode[] {
  const out: LayerNode[] = [];
  const slots = documentHasSlots(doc);
  const walk = (parentId: NodeId): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!isLayer(node)) continue;
      const mine = node.sourceId !== null && (!slots || mirrorId(instanceId, node.sourceId) === id);
      if (mine) out.push(node);
      else if (slots && node.sourceId !== null) continue;
      if (!isInstance(node)) walk(id);
      else if (slots) for (const frameId of instanceSlotFrames(doc, id)) walk(frameId);
    }
  };
  walk(instanceId);
  return out;
}

function subtreeIds(doc: Document, id: NodeId, into: Set<NodeId>): void {
  into.add(id);
  for (const childId of getChildIds(doc, id)) subtreeIds(doc, childId, into);
}

/**
 * Takes what the last edit changed inside instances and records it as
 * overrides. `previous` is the document before the edit, in which every
 * instance was in step with its component, so whatever differs now in a
 * layer of an instance was changed by the designer.
 */
function captureOverrides(previous: Document, doc: Document): Document {
  const changed: { id: NodeId; depth: number }[] = [];
  for (const id of changedIdsInOrder(previous.nodes, doc.nodes)) {
    const node = doc.nodes[id];
    const before = previous.nodes[id];
    if (!isLayer(node) || !isLayer(before)) continue;
    if (node.sourceId !== null && node.sourceId === before.sourceId) changed.push({ id, depth: getAncestorIds(doc, id).length });
    else if (isInstance(node) && isInstance(before) && node.componentId === before.componentId) changed.push({ id, depth: getAncestorIds(doc, id).length });
  }
  if (changed.length === 0) return doc;
  // Innermost first: what is recorded on an instance inside an instance is in turn a change to that instance.
  changed.sort((a, b) => b.depth - a.depth);
  // Only what an instance keeps is written here, never what it is in, so the document itself says which instance a layer is part of.
  const nodes: Record<NodeId, DesignNode> = {};
  const now = (id: NodeId): DesignNode => (nodes[id] ?? doc.nodes[id]) as DesignNode;
  const record = (ownerId: NodeId, sourceId: NodeId, props: Props): void => {
    const owner = now(ownerId) as FrameNode;
    nodes[ownerId] = { ...owner, overrides: { ...owner.overrides, [sourceId]: { ...(owner.overrides[sourceId] ?? {}), ...props } } };
    // An instance inside an instance has now changed too, and is looked at in its turn (it is further out, so later).
    if (owner.sourceId !== null && isLayer(previous.nodes[ownerId]) && !changed.some((entry) => entry.id === ownerId)) {
      changed.push({ id: ownerId, depth: getAncestorIds(doc, ownerId).length });
    }
  };
  for (let i = 0; i < changed.length; i++) {
    const { id } = changed[i] as { id: NodeId };
    const node = now(id) as LayerNode;
    const before = previous.nodes[id] as LayerNode;
    const is = node as unknown as Props;
    const was = before as unknown as Props;
    // Its own look, as an instance, when it differs from the component's, is recorded on itself.
    const own = isInstance(node) && isInstance(before) && node.componentId !== null && node.componentId === before.componentId;
    // What a style or a variable decides is written by them, and is no change of the designer's.
    const controlled = tokenControlled(node.styleRefs, node.boundVariables);
    if (own) {
      const props: Props = {};
      for (const key of ROOT_OVERRIDABLE) if (!controlled.has(key) && !same(is[key], was[key])) props[key] = is[key];
      for (const key of ['styleRefs', 'boundVariables']) if (!same(is[key], was[key])) props[key] = is[key];
      if (Object.keys(props).length > 0) record(id, node.componentId as NodeId, props);
    }
    if (node.sourceId === null) continue;
    const owner = instanceOf(doc, id);
    if (!owner) continue;
    // What a component property decides about this layer is recorded as the instance's value for that property.
    const source = doc.nodes[node.sourceId];
    const defined = owner.componentId === null ? [] : propsOf(doc, owner.componentId);
    const viaProperty = new Set<string>();
    if (isLayer(source)) {
      for (const [key, type] of BOUND) {
        const ref = source.propRefs[key];
        const value = (now(id) as unknown as Props)[key];
        if (!ref || same(value, was[key]) || !defined.some((prop) => prop.id === ref && prop.type === type)) continue;
        const current = now(owner.id) as FrameNode;
        nodes[owner.id] = { ...current, propValues: { ...current.propValues, [ref]: value as boolean | string } };
        viaProperty.add(key);
      }
    }
    // For an instance inside an instance, that record is what the outer one keeps (as part of `overrides`).
    const current = now(id) as unknown as Props;
    const props: Props = {};
    for (const key of OVERRIDABLE) {
      if ((own && (ROOT_OVERRIDABLE.includes(key) || key === 'styleRefs' || key === 'boundVariables')) || viaProperty.has(key) || controlled.has(key)) continue;
      if (key === 'codeProps') {
        const kept = codePropsBeyond(owner.overrides[node.sourceId]?.codeProps as Props | undefined, current.codeProps as Props | undefined, was.codeProps as Props | undefined, node.boundVariables);
        if (kept) props[key] = kept;
        continue;
      }
      if (!(key in current) || same(current[key], was[key])) continue;
      if (key === 'overrides') {
        const source = doc.nodes[node.sourceId];
        props[key] = overridesBeyond(current[key] as InstanceOverrides, isFrame(source) ? source.overrides : {});
      } else props[key] = current[key];
    }
    if (Object.keys(props).length > 0) record(owner.id, node.sourceId, props);
  }
  return setNodes(doc, nodes);
}

/**
 * What an instance keeps about the props of a React component after an edit:
 * those that changed, but not what a variable wrote, beside those it kept
 * already. A prop that was taken away follows the component again. Undefined
 * when nothing changed.
 */
function codePropsBeyond(kept: Props | undefined, now: Props = {}, was: Props = {}, bound: Readonly<Record<string, string>>): Props | undefined {
  const out: Props = { ...kept };
  let changed = false;
  for (const name of new Set([...Object.keys(now), ...Object.keys(was)])) {
    if (now[name] === was[name] || `codeProps.${name}` in bound) continue;
    changed = true;
    if (now[name] === undefined) delete out[name];
    else out[name] = now[name];
  }
  return changed ? out : undefined;
}

/** The props of a React component in an instance: the component's, with the instance's own over them, and those a variable decides as they are. */
function mirroredCodeProps(from: Props | undefined, override: Props | undefined, existing: Props | undefined, bound: Readonly<Record<string, string>>): Props | undefined {
  const out: Props = { ...from, ...override };
  for (const name in existing) if (`codeProps.${name}` in bound) out[name] = existing[name];
  return Object.keys(out).length > 0 ? out : undefined;
}

/** For a layer of a component, what every new mirror of it that differs in nothing has in common. */
const plainMirrors = new WeakMap<LayerNode, Props>();

/** A new mirror of a component's layer, as it is where the instance says nothing about it; its own ID and parent are still to be given. */
function plainMirror(source: LayerNode): Props {
  let made = plainMirrors.get(source);
  if (!made) {
    made = {};
    const from = source as unknown as Props;
    for (const key in from) if (!NOT_COPIED.has(key)) made[key] = from[key];
    // What it is exported as and what developers are told about it are the instance's own; a new one starts with none.
    Object.assign(made, { exportSettings: [], devStatus: 'NONE', annotations: [], devResources: [], codeConnect: null, id: '', sourceId: source.id, parentId: '', order: source.order });
    plainMirrors.set(source, made);
  }
  return made;
}

/** The properties of a component's layer that a mirror of it takes and that are not its geometry. */
const takenKeys = new WeakMap<LayerNode, readonly string[]>();

/**
 * Whether a mirror about which its instance says nothing is in step with the
 * component's layer already. False when that is not plain to see.
 */
function isPlainMirror(existing: LayerNode, source: LayerNode, sourceBefore: DesignNode | undefined): boolean {
  if (existing.order !== source.order || existing.type !== source.type) return false;
  const [now, from] = [existing as unknown as Props, source as unknown as Props];
  if (sourceBefore !== source && isLayer(sourceBefore)) for (const key of GEOMETRY) if ((sourceBefore as unknown as Props)[key] !== from[key]) return false;
  // At another size, its points are the component's scaled.
  if (source.type === 'VECTOR' && (existing.width !== source.width || existing.height !== source.height)) return false;
  let keys = takenKeys.get(source);
  if (!keys) takenKeys.set(source, (keys = Object.keys(from).filter((key) => !NOT_COPIED.has(key) && !GEOMETRY.includes(key))));
  for (const key of keys) if (now[key] !== from[key] && !same(now[key], from[key])) return false;
  return true;
}

/** What a mirror was worked out from when it was found to be in step with the component's layer. */
interface InStep {
  existing: LayerNode;
  override: Props | undefined;
  propValues: FrameNode['propValues'];
  properties: readonly ComponentProp[];
}

/** For a layer of a component, the mirrors of it that were found in step, by their IDs. */
const inStep = new WeakMap<LayerNode, Map<NodeId, InStep>>();

/**
 * Whether a mirror was found in step before and nothing that was worked out
 * from has changed since, other than where the mirror is and how big: that is
 * the instance's own.
 */
function stillInStep(existing: LayerNode, source: LayerNode, sourceBefore: DesignNode | undefined, instance: FrameNode, properties: readonly ComponentProp[]): boolean {
  const known = inStep.get(source)?.get(existing.id);
  if (!known) return false;
  if (sourceBefore !== source && isLayer(sourceBefore)) for (const key of GEOMETRY) if ((sourceBefore as unknown as Props)[key] !== (source as unknown as Props)[key]) return false;
  if (known.override !== instance.overrides[source.id] && !same(known.override, instance.overrides[source.id])) return false;
  if (known.propValues !== instance.propValues && !same(known.propValues, instance.propValues)) return false;
  if (known.properties !== properties && !same(known.properties, properties)) return false;
  if (known.existing === existing) return true;
  // Its points go by its size.
  if (source.type === 'VECTOR' && (known.existing.width !== existing.width || known.existing.height !== existing.height)) return false;
  const [now, then] = [existing as unknown as Props, known.existing as unknown as Props];
  for (const key in now) if (now[key] !== then[key] && !GEOMETRY.includes(key)) return false;
  for (const key in then) if (!(key in now)) return false;
  return true;
}

const hasNone = (of: object): boolean => {
  for (const _ in of) return false;
  return true;
};

/**
 * Whether an instance of its own look is in step with its component's already,
 * when it says nothing about that look. False when that is not plain to see.
 */
function isPlainRoot(instance: FrameNode, component: FrameNode, componentBefore: DesignNode | undefined): boolean {
  if (component.id in instance.overrides) return false;
  if (!hasNone(instance.styleRefs) || !hasNone(component.styleRefs) || !hasNone(instance.boundVariables) || !hasNone(component.boundVariables)) return false;
  if (componentBefore !== component && isFrame(componentBefore) && (componentBefore.width !== component.width || componentBefore.height !== component.height)) return false;
  const [now, from] = [instance as unknown as Props, component as unknown as Props];
  for (const key of ROOT_COPIED) if (now[key] !== from[key] && !same(now[key], from[key])) return false;
  return true;
}

/** Whether a component holds an instance of itself, by way of the components of the instances in it. */
function holdsItself(doc: Document, componentId: NodeId): boolean {
  const seen = new Set<NodeId>();
  const stack: NodeId[] = [componentId];
  while (stack.length > 0) {
    for (const childId of getChildIds(doc, stack.pop() as NodeId)) {
      stack.push(childId);
      const child = doc.nodes[childId];
      if (!isInstance(child) || child.componentId === null) continue;
      if (child.componentId === componentId) return true;
      if (seen.has(child.componentId)) continue;
      seen.add(child.componentId);
      stack.push(child.componentId);
    }
  }
  return false;
}

/** What brings one instance into step with its component, and the instances inside it that it makes or changes. */
function mirror(doc: Document, since: Document, instanceId: NodeId): { changes: Record<NodeId, DesignNode | null>; inner: NodeId[]; resized?: { width: number; height: number } } {
  const instance = doc.nodes[instanceId];
  if (!isInstance(instance)) return { changes: {}, inner: [] };
  const component = instance.componentId === null ? undefined : doc.nodes[instance.componentId];
  const changes: Record<NodeId, DesignNode | null> = {};

  if (!isComponent(component)) {
    // Its component is gone: it stays as it is, as an ordinary frame with ordinary layers in it. When the component was
    // deleted just now, the frame keeps a copy of it, so that "Restore component" can bring it back (restore.ts).
    const kept = deletedMainData(since, instance);
    const pluginData = kept ? { ...instance.pluginData, [DELETED_MAIN_KEY]: kept } : instance.pluginData;
    changes[instanceId] = { ...instance, kind: 'FRAME', componentId: null, overrides: {}, ...(pluginData ? { pluginData } : {}) };
    for (const node of mirrorsIn(doc, instanceId)) changes[node.id] = { ...node, sourceId: null };
    return { changes, inner: [] };
  }
  // A component cannot hold an instance of itself, however indirectly: there would be no end to it.
  const above = getAncestorIds(doc, instanceId);
  if (above.includes(component.id)) return { changes: {}, inner: [] };
  // Nor is there where two components hold instances of each other: in an instance of one, the second time it comes
  // round is where it stops. (Inside a slot an instance may well hold another of the same component.)
  const within = above.some((id) => isInstance(doc.nodes[id]) && (doc.nodes[id] as FrameNode).componentId === component.id);
  if (within && holdsItself(doc, component.id)) return { changes: {}, inner: [] };
  if (above.length > 60) return { changes: {}, inner: [] };

  const before = since.nodes[instanceId];
  const fresh = before === undefined ? !mirrorsIn(doc, instanceId).length : !isInstance(before) || before.componentId !== instance.componentId;
  const componentBefore = since.nodes[component.id];

  // The instance itself: its look and layout are the component's, except where it has its own.
  const plainRoot = !fresh && isPlainRoot(instance, component, componentBefore);
  const root: Props = plainRoot ? (instance as unknown as Props) : { ...(instance as unknown as Props) };
  if (!plainRoot) {
    const rootOverrides = instance.overrides[component.id] ?? {};
    for (const key of ROOT_COPIED) root[key] = key in rootOverrides && ROOT_OVERRIDABLE.includes(key) ? rootOverrides[key] : (component as unknown as Props)[key];
    // Its styles and bindings for that look are the component's too, unless it has its own; those for anything else are its own.
    if ('styleRefs' in rootOverrides) root.styleRefs = rootOverrides.styleRefs;
    else {
      const refs: Props = { ...instance.styleRefs };
      for (const ref of ['fills', 'strokes', 'effects'] as const) {
        if (component.styleRefs[ref] && !(ref in rootOverrides)) refs[ref] = component.styleRefs[ref];
        else delete refs[ref];
      }
      root.styleRefs = refs;
    }
    if ('boundVariables' in rootOverrides) root.boundVariables = rootOverrides.boundVariables;
    else {
      const copied = (key: string): boolean => ROOT_COPIED.includes(key.split('.')[0] as string);
      const bound: Record<string, string> = {};
      for (const key in instance.boundVariables) if (!copied(key)) bound[key] = instance.boundVariables[key] as string;
      for (const key in component.boundVariables) if (copied(key) && !((key.split('.')[0] as string) in rootOverrides)) bound[key] = component.boundVariables[key] as string;
      root.boundVariables = bound;
    }
    if (!fresh) {
      for (const key of tokenControlled(root.styleRefs as LayerNode['styleRefs'], root.boundVariables as LayerNode['boundVariables'])) {
        if (ROOT_COPIED.includes(key) && !(key in rootOverrides)) root[key] = (instance as unknown as Props)[key];
      }
    }
    // It is as big as the component until it is given a size of its own, and follows the component while it is.
    if (isFrame(componentBefore) && !fresh) {
      if (instance.width === componentBefore.width && component.width !== componentBefore.width) root.width = component.width;
      if (instance.height === componentBefore.height && component.height !== componentBefore.height) root.height = component.height;
    }
    let rootChanged = false;
    for (const key in root) if (!same(root[key], (instance as unknown as Props)[key])) rootChanged = true;
    if (rootChanged) changes[instanceId] = root as unknown as DesignNode;
  }

  const expected = new Set<NodeId>();
  const inner: NodeId[] = [];
  const properties = propsOf(doc, component.id);
  // What is in a slot the instance holds its own content in is not mirrored (slots.ts).
  const skipped = slotSkips(doc, component.id, instance);
  for (const source of sourcesOf(doc, component.id)) {
    if (skipped?.has(source.id)) continue;
    const id = mirrorId(instanceId, source.id);
    expected.add(id);
    const existing = doc.nodes[id];
    const override = instance.overrides[source.id] ?? {};
    const sourceBefore = since.nodes[source.id];
    const made = !isLayer(existing) || existing.sourceId !== source.id || fresh;
    if (!made && stillInStep(existing, source, sourceBefore, instance, properties) && existing.parentId === (source.parentId === component.id ? instanceId : mirroredParent(doc, instanceId, source.parentId))) continue;
    const next: Props = made ? {} : { ...(existing as unknown as Props) };
    const from = source as unknown as Props;
    // Most layers are simply the component's: nothing is said about them here. That is seen without working them out.
    if (!(source.id in instance.overrides) && !BOUND.some(([key]) => source.propRefs[key] !== undefined && (source.propRefs[key] as string) in instance.propValues)) {
      const parentId = source.parentId === component.id ? instanceId : mirroredParent(doc, instanceId, source.parentId);
      if (!isLayer(existing)) {
        changes[id] = { ...plainMirror(source), id, parentId } as DesignNode;
        if (isInstance(source)) inner.push(id);
        continue;
      }
      if (!made && existing.parentId === parentId && isPlainMirror(existing, source, sourceBefore)) continue;
    }
    const swappedHere = !made && isInstance(source) && isInstance(existing) && existing.componentId !== source.componentId;
    for (const key in from) {
      if (NOT_COPIED.has(key)) continue;
      if (GEOMETRY.includes(key)) {
        // Where a layer is and how big belong to the layout of the instance; the component's are taken when they change.
        // Compared with nothing (a document laid out again from scratch), an existing layer keeps the instance's layout.
        // (The size of what it was swapped for is not the component's to change.)
        if (swappedHere && (key === 'width' || key === 'height')) continue;
        // (Nor is the size of one that fills its frame here: the layout gives it that, and scales what is in it only once.)
        if (!made && (key === 'width' || key === 'height') && fills(doc, instance, source, key)) continue;
        if (made || (isLayer(sourceBefore) && (sourceBefore as unknown as Props)[key] !== from[key] && !movedByFilling(doc, since, instance, source, key))) next[key] = from[key];
        continue;
      }
      if (key === 'overrides') next[key] = mergeOverrides(from[key] as InstanceOverrides, override[key] as InstanceOverrides | undefined);
      else next[key] = key in override && OVERRIDABLE.includes(key) ? override[key] : from[key];
    }
    // A setting that layers may do without: the instance's own where the component has none, and none once both have none.
    for (const key of OVERRIDABLE) {
      if (key in from) continue;
      if (key in override) next[key] = override[key];
      else if (key in next) delete next[key];
    }
    // A property of the component that this layer is bound to decides it, where the instance has set the property.
    for (const [key, type] of BOUND) {
      const ref = source.propRefs[key];
      if (!ref || !(ref in instance.propValues) || !properties.some((prop) => prop.id === ref && prop.type === type)) continue;
      const value = instance.propValues[ref];
      if (type === 'BOOLEAN' ? typeof value !== 'boolean' : typeof value !== 'string') continue;
      if (type === 'INSTANCE_SWAP' && !isComponent(doc.nodes[value as string])) continue;
      if (key in next) next[key] = value;
    }
    // A text that the instance fits to its box otherwise hugs in the directions that says.
    if (source.type === 'TEXT') Object.assign(next, textLayoutSizing(next as unknown as TextNode));
    // An instance in it swapped for another component (by an override or a property) is the new one's size, as when an
    // instance is swapped by hand, where it was the size of the one it replaced.
    const had = isInstance(source) ? (made ? source.componentId : ((existing as unknown as Props).componentId as NodeId | null)) : null;
    if (isInstance(source) && typeof next.componentId === 'string' && next.componentId !== had) {
      const replaced = had === null ? undefined : doc.nodes[had];
      const swapped = doc.nodes[next.componentId];
      if (isFrame(replaced) && isFrame(swapped)) {
        // A size that came from hugging the old content is not one the designer gave it.
        const hugged = replaced.layoutMode !== 'NONE';
        if (next.width === replaced.width || (hugged && next.layoutSizingHorizontal === 'HUG')) next.width = swapped.width;
        if (next.height === replaced.height || (hugged && next.layoutSizingVertical === 'HUG')) next.height = swapped.height;
      }
    }
    // Where the instance has its own value, the component's style or variable for it does not apply.
    Object.assign(next, refsBeside(next.styleRefs as LayerNode['styleRefs'], next.boundVariables as LayerNode['boundVariables'], override));
    if ('codeProps' in from || 'codeProps' in override) {
      const given = mirroredCodeProps(from.codeProps as Props | undefined, override.codeProps as Props | undefined, made ? undefined : ((existing as unknown as Props).codeProps as Props | undefined), next.boundVariables as LayerNode['boundVariables']);
      if (given) next.codeProps = given;
      else delete next.codeProps;
    }
    // What a style or a variable decides here is theirs to write: the mode that applies in this instance may be another.
    if (isLayer(existing) && !made) {
      for (const key of tokenControlled(next.styleRefs as LayerNode['styleRefs'], next.boundVariables as LayerNode['boundVariables'])) {
        if (key in (existing as unknown as Props)) next[key] = (existing as unknown as Props)[key];
      }
    }
    // What it is exported as and what developers are told about it are the instance's own; a new one starts with none.
    if (made) Object.assign(next, { exportSettings: [], devStatus: 'NONE', annotations: [], devResources: [], codeConnect: null });
    // A vector the instance has at a size of its own (its constraints scaled it) has the component's points at that size.
    if (source.type === 'VECTOR' && !('network' in override)) {
      const sx = source.width > 0 && typeof next.width === 'number' ? next.width / source.width : 1;
      const sy = source.height > 0 && typeof next.height === 'number' ? next.height / source.height : 1;
      if (sx !== 1 || sy !== 1) next.network = scaleNetwork(source.network, sx, sy);
    }
    // A text the instance says otherwise keeps the component's styled parts only as far as its own text goes.
    if (typeof next.characters === 'string' && Array.isArray(next.styleRanges) && next.characters !== (from.characters as string | undefined)) {
      const length = next.characters.length;
      next.styleRanges = (next.styleRanges as { start: number; end: number }[]).filter((range) => range.start < length).map((range) => (range.end > length ? { ...range, end: length } : range));
    }
    next.id = id;
    next.sourceId = source.id;
    next.parentId = source.parentId === component.id ? instanceId : mirroredParent(doc, instanceId, source.parentId);
    next.order = source.order;
    let differs = !isLayer(existing);
    if (!differs) for (const key in next) if (!same(next[key], (existing as unknown as Props)[key])) differs = true;
    if (differs) {
      changes[id] = next as unknown as DesignNode;
      if (isInstance(source)) inner.push(id);
    } else if (!made && !(source.propRefs.componentId && source.propRefs.componentId in instance.propValues)) {
      // (What a property swaps in also goes by whether that component is there.)
      let known = inStep.get(source);
      if (!known) inStep.set(source, (known = new Map()));
      known.set(id, { existing: existing as LayerNode, override: instance.overrides[source.id] as Props | undefined, propValues: instance.propValues, properties });
    }
  }
  // Mirrors of layers the component no longer has go, with what is in them.
  const gone = new Set<NodeId>();
  for (const node of mirrorsIn(doc, instanceId)) if (!expected.has(node.id) && !gone.has(node.id)) subtreeIds(doc, node.id, gone);
  for (const id of gone) if (!expected.has(id)) changes[id] = null;
  // Layers just made are where the component has them: in an instance of another size they move by their constraints.
  const resized = fresh && (root.width !== component.width || root.height !== component.height);
  return { changes, inner, ...(resized ? { resized: { width: component.width, height: component.height } } : {}) };
}

/** Whether a layer of the component fills its Auto Layout frame in the instance, with its own settings there: the layout gives it that size. */
function fills(doc: Document, instance: FrameNode, source: LayerNode, side: 'width' | 'height'): boolean {
  const around = doc.nodes[source.parentId];
  if (!isFrame(around) || around.layoutMode === 'NONE') return false;
  const own = (instance.overrides[source.id] ?? {}) as Props;
  const setting = (key: string): unknown => own[key] ?? (source as unknown as Props)[key];
  return setting('layoutPositioning') !== 'ABSOLUTE' && setting(side === 'width' ? 'layoutSizingHorizontal' : 'layoutSizingVertical') === 'FILL';
}

/**
 * Whether a layer of the component moved or changed size only as the constraints
 * had it, in a layer that fills its frame and was given another size. In the
 * instance that layer has the size its own frame gives it, and what is in it
 * has already followed that: the component's place and size would undo it.
 */
function movedByFilling(doc: Document, since: Document, instance: FrameNode, source: LayerNode, key: string): boolean {
  const side = key === 'width' || key === 'x' ? 'width' : key === 'height' || key === 'y' ? 'height' : null;
  if (side === null || source.constraints[side === 'width' ? 'horizontal' : 'vertical'] === 'MIN') return false;
  const around = doc.nodes[source.parentId];
  const aroundBefore = since.nodes[source.parentId];
  if (!isFrame(around) || around.id === instance.componentId || around.layoutMode !== 'NONE' || !isLayer(aroundBefore) || around[side] === aroundBefore[side]) return false;
  return fills(doc, instance, around, side) || movedByFilling(doc, since, instance, around, side);
}

/**
 * The layers of instances that move by their constraints, as each instance is
 * another size than its component (`width` and `height`). Each is worked on by
 * itself, a few layers at a time, and not against the whole document.
 */
function constrained(doc: Document, resized: readonly { id: NodeId; width: number; height: number }[]): Record<NodeId, DesignNode> {
  const out: Record<NodeId, DesignNode> = {};
  for (const { id, width, height } of resized) {
    const instance = doc.nodes[id];
    if (!isLayer(instance)) continue;
    const nodes: Record<NodeId, DesignNode> = {};
    const walk = (nodeId: NodeId): void => {
      nodes[nodeId] = doc.nodes[nodeId] as DesignNode;
      for (const childId of getChildIds(doc, nodeId)) walk(childId);
    };
    walk(id);
    const placed = applyConstraints({ ...doc, nodes }, id, width, height, instance.width, instance.height);
    for (const key in placed.nodes) if (placed.nodes[key] !== nodes[key]) out[key] = placed.nodes[key] as DesignNode;
  }
  return out;
}

/**
 * Where a mirror goes in an instance: the mirror of its source's parent; for
 * what an instance inside the component holds in a slot (its parent is that
 * instance's slot frame), the same slot frame in the copy of that instance.
 */
function mirroredParent(doc: Document, instanceId: NodeId, parentId: NodeId): NodeId {
  const parent = doc.nodes[parentId];
  if (isLayer(parent) && parent.sourceId !== null) {
    const holder = instanceOf(doc, parentId);
    if (holder) return mirrorId(mirrorId(instanceId, holder.id), parent.sourceId);
  }
  return mirrorId(instanceId, parentId);
}

/** The name under which it is remembered that every layer that mirrors another is in an instance. */
const LOOSE_PASS = 'mirrorsInInstances';

/** Finds out ahead of the first edit which layers mirror another without being in an instance, pausing now and then (layout/ahead.ts). */
export function* mirrorsAhead(doc: Document): Generator<void, void> {
  if (touchedSince(LOOSE_PASS, doc.nodes)) return;
  const owed: NodeId[] = [];
  for (const ids of inRuns(idsOf(doc.nodes))) {
    for (const id of ids) {
      const node = doc.nodes[id];
      if (isLayer(node) && node.sourceId !== null && !instanceOf(doc, id)) owed.push(id);
    }
    yield;
  }
  settle(LOOSE_PASS, doc.nodes, doc.nodes, [], [], owed);
}

/**
 * Keeps every instance in step with its component. With `capture`, what the
 * last edit changed inside instances is first recorded as their overrides
 * (`since` must then be the document before that edit). After that each
 * instance is given the component's layers as they are now, with its
 * overrides laid over them; a layer's place and size are only taken from the
 * component where the component's changed since `since`, since in between
 * they are the instance's own layout. Returns the same document when every
 * instance is in step already.
 */
export function syncInstances(since: Document, doc: Document, capture: boolean): Document {
  // Main components this edit deleted go in their page's deleted components list (deletedComponents.ts).
  if (capture) doc = recordDeletedComponents(since, doc);
  if (factsOf(doc.nodes).mirrors === 0) return withComponentCopyAssets(doc);

  // Slots first: content an instance holds in a slot is its own, and follows it to another variant (slots.ts).
  const slotted = prepareSlots(since, doc, capture);
  let next = capture ? captureOverrides(since, slotted) : slotted;

  // A layer that mirrors another but is in no instance (it was copied out of one) is an ordinary layer.
  // Once that holds, it can only stop holding for a layer that changed, or that is in something that was moved or is no
  // longer an instance.
  const loose: Record<NodeId, DesignNode> = {};
  const touchedMirrors = touchedSince(LOOSE_PASS, next.nodes);
  for (const id of touchedMirrors ? withInside(next, touchedMirrors) : idsOf(next.nodes)) {
    const node = next.nodes[id];
    if (isLayer(node) && node.sourceId !== null && !instanceOf(next, id)) loose[id] = { ...node, sourceId: null };
  }
  const tight = setNodes(next, loose);
  settle(LOOSE_PASS, next.nodes, tight.nodes);
  next = tight;

  // Only the instances a change can reach need bringing into step: those that changed, or have something in them
  // that changed, and those whose component (or the set it is a variant in) changed. Everything above each layer
  // that changed since `since` is marked; a file with a thousand instances then checks the few that matter.
  const touched = new Set<NodeId>();
  const mark = (doc: Document, id: NodeId): void => {
    touched.add(id);
    for (let current: NodeId | null = doc.nodes[id]?.parentId ?? null, step = 0; current !== null && step < 1000 && !touched.has(current); step++) {
      touched.add(current);
      current = doc.nodes[current]?.parentId ?? null;
    }
  };
  // Where a changed layer is now, and where it was: a layer moved out of an instance changes that instance too.
  const changedNow = changedIds(since.nodes, next.nodes);
  for (const id of changedNow) {
    if (next.nodes[id]) mark(next, id);
    if (since.nodes[id]) mark(since, id);
  }
  // An instance is reached when it is marked itself, when anything it refers to is (its component; a component it swaps
  // in, by a property's value or by a change inside it, at any depth), or when it shows no component that is there.
  const facts = factsOf(next.nodes);
  const reached = new Set<NodeId>(facts.detached);
  for (const id of touched) {
    if (isInstance(next.nodes[id])) reached.add(id);
    for (const user of facts.usersOf(id)) reached.add(user);
  }
  // A change to a component set itself (not to what is in it) reaches the instances of all its variants.
  for (const id of changedNow) {
    const set = next.nodes[id];
    if (!isFrame(set) || set.kind !== 'COMPONENT_SET') continue;
    for (const variantId of getChildIds(next, id)) for (const user of facts.usersOf(variantId)) if ((next.nodes[user] as FrameNode).componentId === variantId) reached.add(user);
  }

  // Outermost first: an instance inside another exists only once the outer one has been given its layers.
  const queue: NodeId[] = [...reached];
  const depth = new Map<NodeId, number>();
  for (const id of queue) depth.set(id, getAncestorIds(next, id).length);
  queue.sort((a, b) => (depth.get(a) ?? 0) - (depth.get(b) ?? 0) || (a < b ? -1 : 1));
  // The instances at one depth are brought into step together, against the document as it was before them: they
  // are not inside one another, so none changes what another reads. The tree is indexed once for each depth, not
  // once for each instance, which matters in a file with a thousand instances.
  const draft = new Draft(next);
  let pending = queue;
  const done = new Set<NodeId>();
  for (let wave = 0; pending.length > 0 && wave < 200; wave++) {
    const shallowest = pending.reduce((least, id) => Math.min(least, depth.get(id) ?? 0), Infinity);
    const now = pending.filter((id) => (depth.get(id) ?? 0) === shallowest && !done.has(id));
    const later = pending.filter((id) => (depth.get(id) ?? 0) !== shallowest);
    const changes: Record<NodeId, DesignNode | null> = {};
    const inner: NodeId[] = [];
    const resized: { id: NodeId; width: number; height: number }[] = [];
    for (const id of new Set(now)) {
      done.add(id);
      const out = mirror(next, since, id);
      Object.assign(changes, out.changes);
      inner.push(...out.inner);
      if (out.resized) resized.push({ id, ...out.resized });
    }
    draft.set(changes);
    if (resized.length > 0) draft.set(constrained(draft.doc, resized));
    next = draft.doc;
    // An instance inside an instance that was made or changed is brought into step in its turn, even if it was before.
    const again = new Set(inner);
    for (const id of again) {
      done.delete(id);
      depth.set(id, getAncestorIds(next, id).length);
    }
    pending = [...later.filter((id) => !again.has(id)), ...inner];
  }
  return withComponentCopyAssets(draft.done());
}
