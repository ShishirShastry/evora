import { startOf } from '../document/changes';
import { changedIdsInOrder } from '../document/changes';
import { factsOf } from '../scene/facts';
import { patchNodes, setNodes } from '../document/mutate';
import { createId } from '../ids';
import { reparentNodes } from '../ops/arrange';
import { isFrame, isLayer, type ComponentProp, type DesignNode, type Document, type FrameNode, type NodeId } from '../document/schema';
import { getAncestorIds, getChildIds } from '../scene/tree';
import { instanceOf, isComponent, isInstance, mirrorId, propsOf } from './instances';

/**
 * Slots (Figma's 2025 slots, Evora 1.1). A slot is a frame inside a
 * component bound to a SLOT component property (`propRefs.slot`). In an
 * instance, what is in the slot is the instance's own: a designer adds,
 * removes, reorders and edits any layers there, and they are ordinary layers
 * (`sourceId` null), not overrides.
 *
 * Until it is changed, an instance's slot shows the main component's default
 * content, as mirrors that follow the main. The first structural change to
 * the slot in an instance (a layer added, removed or reordered) turns the
 * slot's content into the instance's own layers and marks the slot as
 * modified: `propValues[slotPropId] === true` on the instance. From then on
 * the main's slot content no longer reaches that instance (`slotSkips`), and
 * what the instance holds survives component updates, variant switches and
 * instance swaps to a component with a slot of the same name
 * (`prepareSlots`, run by `syncInstances` before anything else). Removing the
 * mark (Reset slot, Reset instance, or deleting the property) drops the
 * instance's own content and brings back the default.
 *
 * Nested instances: an instance inside an instance exposes its slots too.
 * Its slot changed in an instance of the outer component is recorded like
 * any change to a nested instance (its `propValues`, kept in the outer
 * instance's `overrides`), and what it holds there sits in its slot frame. A
 * main component whose nested instance holds content of its own in a slot
 * passes that content on: in an instance of the main it is copied (mirrors
 * of the outer instance, `mirrorId(outer, layer)`, `instanceOf` tells them
 * apart), until that instance changes the slot itself, which makes the
 * copies its own and marks the nested instance in its overrides
 * (`overrides[nested].ownedSlots`).
 */

type Props = Record<string, unknown>;

/** The SLOT properties of a component (its own and its set's). */
export function slotPropsOf(doc: Document, componentId: NodeId): ComponentProp[] {
  return propsOf(doc, componentId).filter((prop) => prop.type === 'SLOT');
}

/** Whether a layer is a slot: a frame bound to a slot property (in a component, or its mirror in an instance). */
export function isSlotFrame(node: DesignNode | undefined): node is FrameNode {
  return isFrame(node) && node.kind === 'FRAME' && typeof node.propRefs.slot === 'string';
}

/** The frame of a component that is the slot of a property: the first bound to it, not inside instances. */
export function slotFrameOf(doc: Document, componentId: NodeId, propId: string): FrameNode | null {
  const walk = (parentId: NodeId): FrameNode | null => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!isLayer(node) || node.sourceId !== null) continue;
      if (isSlotFrame(node) && node.propRefs.slot === propId) return node;
      if (isInstance(node)) continue;
      const inner = walk(id);
      if (inner) return inner;
    }
    return null;
  };
  return walk(componentId);
}

/** An instance's slot frame for a property: the mirror of the component's slot frame. */
export function slotMirror(doc: Document, instanceId: NodeId, propId: string): FrameNode | null {
  const instance = doc.nodes[instanceId];
  if (!isInstance(instance) || instance.componentId === null) return null;
  const source = slotFrameOf(doc, instance.componentId, propId);
  if (!source) return null;
  const node = doc.nodes[mirrorId(instanceId, source.id)];
  return isFrame(node) ? node : null;
}

/** Whether an instance holds its own content in a slot (it was changed there, or, nested, in the main component). */
export function isSlotModified(instance: FrameNode, propId: string): boolean {
  return instance.propValues[propId] === true;
}

/** The slots an outer instance took over in one of its nested instances (by that nested layer's source ID). */
export function ownedSlotsIn(instance: FrameNode, sourceId: NodeId): string[] {
  const list = (instance.overrides[sourceId] as { ownedSlots?: unknown } | undefined)?.ownedSlots;
  return Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string') : [];
}

/**
 * Whether a slot of an instance was changed in that instance (as opposed to
 * showing the main component's content): for a top-level instance, it holds
 * its own content; for a nested one, it does and the component it is in did
 * not give it that content, or the outer instance took that content over.
 */
export function slotModifiedHere(doc: Document, instanceId: NodeId, propId: string): boolean {
  const instance = doc.nodes[instanceId];
  if (!isInstance(instance)) return false;
  if (instance.sourceId === null) return isSlotModified(instance, propId);
  const source = doc.nodes[instance.sourceId];
  const owner = instanceOf(doc, instanceId);
  if (owner && ownedSlotsIn(owner, instance.sourceId).includes(propId)) return true;
  return isSlotModified(instance, propId) && !(isInstance(source) && isSlotModified(source, propId));
}

export interface SlotInfo {
  prop: ComponentProp;
  /** The slot frame in the main component. */
  source: FrameNode;
  /** The slot frame in the instance, when there is one yet. */
  frame: FrameNode | null;
  modified: boolean;
  /** What is in the slot, in order. */
  childIds: NodeId[];
}

/** The slots of an instance, or of a component (then `frame` is the component's own slot frame). */
export function listSlots(doc: Document, id: NodeId): SlotInfo[] {
  const node = doc.nodes[id];
  if (!isFrame(node)) return [];
  const componentId = node.kind === 'INSTANCE' ? node.componentId : node.kind === 'COMPONENT' ? node.id : null;
  if (componentId === null) return [];
  const out: SlotInfo[] = [];
  for (const prop of slotPropsOf(doc, componentId)) {
    const source = slotFrameOf(doc, componentId, prop.id);
    if (!source) continue;
    const frame = node.kind === 'INSTANCE' ? slotMirror(doc, id, prop.id) : source;
    out.push({ prop, source, frame, modified: node.kind === 'INSTANCE' && slotModifiedHere(doc, id, prop.id), childIds: frame ? [...getChildIds(doc, frame.id)] : [] });
  }
  return out;
}

/**
 * The slot a layer is in or is, in an instance (top-level or nested in
 * another): the instance, the slot property and the instance's slot frame.
 * Layers there are the instance's own to edit. Null elsewhere.
 */
export function slotOf(doc: Document, id: NodeId): { instance: FrameNode; propId: string; frame: FrameNode } | null {
  for (const nodeId of [id, ...getAncestorIds(doc, id)]) {
    const node = doc.nodes[nodeId];
    if (!isLayer(node)) return null;
    if (isSlotFrame(node) && node.sourceId !== null) {
      const instance = instanceOf(doc, nodeId);
      if (!instance || instance.componentId === null) return null;
      return { instance, propId: node.propRefs.slot as string, frame: node };
    }
    if (isComponent(node)) return null;
  }
  return null;
}

/** Whether layers can be put into a frame of an instance: it is a slot, or an ordinary frame the instance holds in one. */
export function acceptsSlotContent(doc: Document, id: NodeId): boolean {
  const node = doc.nodes[id];
  if (!isFrame(node) || node.kind === 'INSTANCE') return false;
  if (node.sourceId !== null && typeof node.propRefs.slot !== 'string') return false;
  return slotOf(doc, id) !== null;
}

/** Whether a frame can be made a slot: an ordinary frame inside a component, not the component itself, not inside an instance or another slot. */
export function canMakeSlot(doc: Document, frameId: NodeId): boolean {
  const node = doc.nodes[frameId];
  if (!isFrame(node) || node.kind !== 'FRAME' || node.sourceId !== null || isSlotFrame(node)) return false;
  for (const id of getAncestorIds(doc, frameId)) {
    const ancestor = doc.nodes[id];
    if (!isFrame(ancestor)) continue;
    if (ancestor.kind === 'COMPONENT') return true;
    if (ancestor.kind === 'INSTANCE' || typeof ancestor.propRefs.slot === 'string') return false;
  }
  return false;
}

/** The component or set a slot property of a layer goes on. */
function slotOwner(doc: Document, frameId: NodeId): FrameNode | null {
  for (const id of getAncestorIds(doc, frameId)) {
    const node = doc.nodes[id];
    if (isFrame(node) && node.kind === 'COMPONENT') {
      const parent = doc.nodes[node.parentId];
      return isFrame(parent) && parent.kind === 'COMPONENT_SET' ? parent : node;
    }
  }
  return null;
}

export interface SlotOptions {
  name?: string;
  description?: string;
  /** Components offered first when adding to the slot: IDs, or name patterns ("Icons/*"). */
  preferred?: readonly string[];
}

/**
 * Makes a frame inside a main component a slot: a SLOT property is defined
 * on the component (on its set, for a variant, so every variant's slot of
 * that name is the same slot) and the frame is bound to it. In a set, a slot
 * property of the same name is reused. Returns the property's ID.
 */
export function makeSlot(doc: Document, frameId: NodeId, options: SlotOptions = {}): { doc: Document; id: string } | null {
  if (!canMakeSlot(doc, frameId)) return null;
  const owner = slotOwner(doc, frameId);
  if (!owner) return null;
  const frame = doc.nodes[frameId] as FrameNode;
  const wanted = options.name?.trim() || frame.name || 'Slot';
  const existing = owner.componentProps.find((prop) => prop.type === 'SLOT' && prop.name === wanted);
  let propId: string;
  let componentProps = owner.componentProps;
  if (existing && owner.kind === 'COMPONENT_SET') propId = existing.id;
  else {
    const taken = new Set(owner.componentProps.map((prop) => prop.name));
    let name = wanted;
    for (let n = 2; taken.has(name); n++) name = `${wanted} ${n}`;
    const prop: ComponentProp = { id: createId(), name, type: 'SLOT' };
    if (options.description?.trim()) prop.description = options.description.trim();
    const preferred = [...new Set((options.preferred ?? []).map((entry) => entry.trim()).filter(Boolean))];
    if (preferred.length > 0) prop.preferred = preferred;
    componentProps = [...componentProps, prop];
    propId = prop.id;
  }
  return { doc: patchNodes(doc, { [owner.id]: { componentProps }, [frameId]: { propRefs: { ...frame.propRefs, slot: propId } } }), id: propId };
}

/** Takes the slot off a frame of a component; the property stays while another frame of a variant uses it. */
export function unmakeSlot(doc: Document, frameId: NodeId): Document {
  const node = doc.nodes[frameId];
  if (!isSlotFrame(node) || node.sourceId !== null) return doc;
  const { slot: propId, ...propRefs } = node.propRefs;
  let next = patchNodes(doc, { [frameId]: { propRefs } });
  const owner = slotOwner(doc, frameId);
  if (owner && propId) {
    const stillUsed = Object.values(next.nodes).some((other) => isSlotFrame(other) && other.sourceId === null && other.propRefs.slot === propId);
    if (!stillUsed) next = removeSlotProp(next, owner.id, propId);
  }
  return next;
}

/** Removes a slot property, with every instance's own content for it (back to the default, which then is plain layers). */
function removeSlotProp(doc: Document, ownerId: NodeId, propId: string): Document {
  const owner = doc.nodes[ownerId] as FrameNode;
  const patches: Record<NodeId, Props> = { [ownerId]: { componentProps: owner.componentProps.filter((prop) => prop.id !== propId) } };
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (isInstance(node) && propId in node.propValues) {
      const propValues = { ...node.propValues };
      delete propValues[propId];
      patches[id] = { propValues };
    }
  }
  return patchNodes(doc, patches as Record<NodeId, never>);
}

/**
 * What a component's frame holds, as an instance of it mirrors it: every
 * layer down to but not into the instances there, and what those instances
 * hold as their own in their slots. With `ownedOnly`, only the layers that
 * are no mirrors (and what is in them).
 */
export function contentOf(doc: Document, parentId: NodeId, ownedOnly: boolean, into: Set<NodeId>): void {
  for (const id of getChildIds(doc, parentId)) {
    const node = doc.nodes[id];
    if (!isLayer(node) || (ownedOnly && node.sourceId !== null)) continue;
    into.add(id);
    if (!isInstance(node)) contentOf(doc, id, false, into);
    else for (const frameId of instanceSlotFrames(doc, id)) contentOf(doc, frameId, true, into);
  }
}

/** The slot frames an instance has (its mirrors of its component's slot frames). */
export function instanceSlotFrames(doc: Document, instanceId: NodeId): NodeId[] {
  const instance = doc.nodes[instanceId];
  if (!isInstance(instance) || instance.componentId === null || !isComponent(doc.nodes[instance.componentId])) return [];
  const out: NodeId[] = [];
  for (const frame of slotSources(doc, instance.componentId).values()) {
    const id = mirrorId(instanceId, frame.id);
    if (doc.nodes[id]) out.push(id);
  }
  return out;
}

/** Removes what is a slot frame's own (no mirrors), with everything in it. */
function dropOwned(doc: Document, frameId: NodeId, into: Record<NodeId, DesignNode | null>): void {
  for (const childId of getChildIds(doc, frameId)) {
    const child = doc.nodes[childId];
    if (!isLayer(child) || child.sourceId !== null) continue;
    const all: NodeId[] = [childId];
    ownedUnder(doc, childId, all);
    for (const id of all) into[id] = null;
  }
}

/**
 * An outer instance takes over what a nested instance's slot holds from the
 * main component: the copies become its own layers there, and the nested
 * instance is marked in its overrides so that the main's content no longer
 * reaches it.
 */
function takeOver(nodes: Record<NodeId, DesignNode | null>, doc: Document, owner: FrameNode, nestedSourceId: NodeId, frameId: NodeId, propId: string): void {
  const sources = ownCopies(nodes, doc, owner.id, frameId);
  const current = (nodes[owner.id] ?? owner) as FrameNode;
  const overrides: Record<NodeId, Props> = { ...current.overrides };
  for (const sourceId of sources) delete overrides[sourceId];
  overrides[nestedSourceId] = { ...(overrides[nestedSourceId] ?? {}), ownedSlots: [...new Set([...ownedSlotsIn(current, nestedSourceId), propId])] };
  nodes[owner.id] = { ...current, overrides } as FrameNode;
}

/** Whether an outer instance holds a nested instance's slot as its own: it took it over, or set it modified where the main did not. */
function ownsNestedSlot(doc: Document, owner: FrameNode, nestedSourceId: NodeId, propId: string): boolean {
  if (ownedSlotsIn(owner, nestedSourceId).includes(propId)) return true;
  const source = doc.nodes[nestedSourceId];
  const values = (owner.overrides[nestedSourceId] as { propValues?: Record<string, unknown> } | undefined)?.propValues;
  return values?.[propId] === true && !(isInstance(source) && isSlotModified(source, propId));
}

/**
 * Makes an instance's mirrors under a frame plain layers (IDs kept), with
 * its copies in the slots of instances among them; what is inside an
 * instance there otherwise stays that instance's. Returns their sources.
 */
function ownCopies(nodes: Record<NodeId, DesignNode | null>, doc: Document, instanceId: NodeId, frameId: NodeId): NodeId[] {
  const sources: NodeId[] = [];
  const walk = (parentId: NodeId): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = (nodes[id] ?? doc.nodes[id]) as DesignNode | undefined;
      if (!isLayer(node)) continue;
      if (node.sourceId !== null) {
        if (mirrorId(instanceId, node.sourceId) !== id && instanceOf(doc, id)?.id !== instanceId) continue;
        sources.push(node.sourceId);
        nodes[id] = { ...node, sourceId: null } as DesignNode;
      }
      if (!isInstance(node)) walk(id);
      else for (const slotFrameId of instanceSlotFrames(doc, id)) walk(slotFrameId);
    }
  };
  walk(frameId);
  return sources;
}

/** Every layer under a node that the instance owns (not a mirror), outermost first. */
function ownedUnder(doc: Document, parentId: NodeId, into: NodeId[]): void {
  for (const id of getChildIds(doc, parentId)) {
    into.push(id);
    ownedUnder(doc, id, into);
  }
}

/**
 * Makes what is in an instance's slot the instance's own: mirrors there lose
 * their `sourceId` (their IDs stay, so the selection does too), what the
 * instance had overridden on them is now simply theirs, and the slot is
 * marked modified.
 */
function materialize(nodes: Record<NodeId, DesignNode>, doc: Document, instanceId: NodeId, frameId: NodeId, propId: string): void {
  const sources = ownCopies(nodes, doc, instanceId, frameId);
  const instance = (nodes[instanceId] ?? doc.nodes[instanceId]) as FrameNode;
  const overrides = { ...instance.overrides };
  for (const sourceId of sources) delete overrides[sourceId];
  nodes[instanceId] = { ...instance, overrides, propValues: { ...instance.propValues, [propId]: true } };
}

/** The slot frames of a component, by property ID. */
function slotSources(doc: Document, componentId: NodeId): Map<string, FrameNode> {
  const out = new Map<string, FrameNode>();
  for (const prop of slotPropsOf(doc, componentId)) {
    const frame = slotFrameOf(doc, componentId, prop.id);
    if (frame) out.set(prop.id, frame);
  }
  return out;
}

/** By the document's nodes, and not keeping them: a closed file must be let go. */
const slotsSeen = new WeakMap<Document['nodes'], boolean>();
/** Whether a document has any slot property at all (most do not; then slots cost nothing). */
export function documentHasSlots(doc: Document): boolean {
  // While instances are brought into step their layers come and go, but those with slots are copies of a component's.
  const nodes = startOf(doc.nodes);
  let any = slotsSeen.get(nodes);
  if (any === undefined) slotsSeen.set(nodes, (any = factsOf(nodes).slots > 0));
  return any;
}

/**
 * Run by `syncInstances` before anything else, with the document before the
 * edit (`since`). It
 * - moves an instance's own slot content to the slot of the same name when
 *   the instance now shows another component (variant switch, swap);
 * - drops an instance's own slot content when its slot is no longer marked
 *   modified (reset), so that the default comes back;
 * - when `capture`, turns a slot whose layers were added, removed or
 *   reordered by the edit into the instance's own content.
 */
export function prepareSlots(since: Document, doc: Document, capture: boolean): Document {
  if (!documentHasSlots(doc) && !documentHasSlots(since)) return doc;
  const nodes: Record<NodeId, DesignNode | null> = {};
  const read = (id: NodeId): DesignNode | undefined => (id in nodes ? (nodes[id] ?? undefined) : doc.nodes[id]);

  const changed = changedIdsInOrder(since.nodes, doc.nodes);
  for (const id of changed) {
    const instance = doc.nodes[id];
    const before = since.nodes[id];
    if (!isInstance(instance) || !isInstance(before) || instance.componentId === null) continue;
    // A nested instance's slot the outer one held as its own, and no longer does (reset): what it held there goes.
    for (const sourceId in before.overrides) {
      const nested = doc.nodes[sourceId];
      if (!isInstance(nested) || nested.componentId === null) continue;
      for (const prop of slotPropsOf(doc, nested.componentId)) {
        if (!ownsNestedSlot(since, before, sourceId, prop.id) || ownsNestedSlot(doc, instance, sourceId, prop.id)) continue;
        const frame = slotMirror(doc, mirrorId(id, sourceId), prop.id);
        if (frame) dropOwned(doc, frame.id, nodes);
      }
    }
    const oldComponent = before.componentId;
    // Another component: own content goes to the slot of the same name.
    if (oldComponent !== null && oldComponent !== instance.componentId && isComponent(doc.nodes[oldComponent])) {
      const oldSlots = slotSources(doc, oldComponent);
      const oldProps = slotPropsOf(doc, oldComponent);
      const newSlots = slotSources(doc, instance.componentId);
      const propValues = { ...instance.propValues };
      let changed = false;
      for (const prop of slotPropsOf(doc, instance.componentId)) {
        if (propValues[prop.id] !== true) continue;
        const was = oldProps.find((entry) => entry.id === prop.id) ?? oldProps.find((entry) => entry.name === prop.name);
        const from = was ? oldSlots.get(was.id) : undefined;
        const to = newSlots.get(prop.id);
        if (!from || !to) {
          delete propValues[prop.id];
          changed = true;
          continue;
        }
        const fromId = mirrorId(id, from.id);
        const toId = mirrorId(id, to.id);
        for (const childId of getChildIds(doc, fromId)) {
          const child = doc.nodes[childId];
          if (isLayer(child) && child.sourceId === null) nodes[childId] = { ...child, parentId: toId } as DesignNode;
        }
      }
      if (changed) nodes[id] = { ...instance, propValues };
      continue;
    }
    // A slot no longer marked modified: what the instance had there goes, and the default comes back.
    for (const prop of slotPropsOf(since, instance.componentId)) {
      if (before.propValues[prop.id] !== true || instance.propValues[prop.id] === true) continue;
      const source = slotFrameOf(since, instance.componentId, prop.id);
      if (!source) continue;
      // What the instance held there goes, with the mirrors of instances among it.
      dropOwned(doc, mirrorId(id, source.id), nodes);
    }
  }

  if (capture) {
    // The slot frames whose children the edit changed.
    const parents = new Set<NodeId>();
    for (const id of changed) {
      const node = doc.nodes[id];
      const before = since.nodes[id];
      if (isLayer(node)) parents.add(node.parentId);
      if (isLayer(before)) parents.add(before.parentId);
    }
    for (const frameId of parents) {
      const frame = read(frameId);
      if (!isSlotFrame(frame) || frame.sourceId === null || !isSlotFrame(since.nodes[frameId])) continue;
      const instance = instanceOf(doc, frameId);
      if (!instance || instance.componentId === null) continue;
      const propId = frame.propRefs.slot as string;
      const current = read(instance.id) as FrameNode;
      if (!slotPropsOf(doc, instance.componentId).some((prop) => prop.id === propId)) continue;
      const was = getChildIds(since, frameId);
      const now = getChildIds(doc, frameId);
      if (was.length === now.length && was.every((childId, index) => childId === now[index])) continue;
      if (!isSlotModified(current, propId)) {
        // A slot that was modified before this edit and is not now was reset: its default comes back.
        const was0 = since.nodes[instance.id];
        if (isInstance(was0) && isSlotModified(was0, propId)) continue;
        const working: Record<NodeId, DesignNode> = {};
        materialize(working, doc, instance.id, frameId, propId);
        Object.assign(nodes, working);
        continue;
      }
      // A nested instance showing what the main component gave its slot: the outer instance takes that content over.
      if (instance.sourceId === null) continue;
      const source = doc.nodes[instance.sourceId];
      const owner = instanceOf(doc, instance.id);
      if (!owner || !isInstance(source) || !isSlotModified(source, propId)) continue;
      const ownerNow = read(owner.id) as FrameNode;
      if (ownedSlotsIn(ownerNow, source.id).includes(propId)) continue;
      const ownerBefore = since.nodes[owner.id];
      if (isInstance(ownerBefore) && ownedSlotsIn(ownerBefore, source.id).includes(propId)) continue;
      takeOver(nodes, doc, ownerNow, source.id, frameId, propId);
    }
  }
  return Object.keys(nodes).length > 0 ? setNodes(doc, nodes) : doc;
}

/**
 * The layers of a component an instance does not mirror: the content of the
 * slots the instance holds its own content in. Null when there are none.
 */
export function slotSkips(doc: Document, componentId: NodeId, instance: FrameNode): Set<NodeId> | null {
  if (!documentHasSlots(doc)) return null;
  let any = false;
  for (const key in instance.propValues) if (instance.propValues[key] === true) any = true;
  const taken: NodeId[] = [];
  for (const key in instance.overrides) if (ownedSlotsIn(instance, key).length > 0) taken.push(key);
  if (!any && taken.length === 0) return null;
  const skip = new Set<NodeId>();
  if (any) {
    for (const [propId, frame] of slotSources(doc, componentId)) if (isSlotModified(instance, propId)) contentOf(doc, frame.id, false, skip);
  }
  // What nested instances of the component hold in slots this instance took over.
  for (const sourceId of taken) {
    for (const propId of ownedSlotsIn(instance, sourceId)) {
      const frame = slotMirror(doc, sourceId, propId);
      if (frame) contentOf(doc, frame.id, true, skip);
    }
  }
  return skip.size > 0 ? skip : null;
}

/** Reset slot: the instance's own content in the slot goes and the main component's default comes back (at the next sync). */
export function resetSlot(doc: Document, instanceId: NodeId, propId: string): Document {
  const instance = doc.nodes[instanceId];
  if (!isInstance(instance)) return doc;
  // A nested instance: back to what the component it is in gives it, which the outer instance records.
  const owner = instance.sourceId !== null ? instanceOf(doc, instanceId) : null;
  const source = instance.sourceId !== null ? doc.nodes[instance.sourceId] : undefined;
  if (owner && isInstance(source)) {
    if (!slotModifiedHere(doc, instanceId, propId)) return doc;
    const inherited = source.propValues[propId];
    const override: Props = { ...(owner.overrides[source.id] ?? {}) };
    const ownedSlots = ownedSlotsIn(owner, source.id).filter((entry) => entry !== propId);
    if (ownedSlots.length > 0) override.ownedSlots = ownedSlots;
    else delete override.ownedSlots;
    const reset = (values: Record<string, boolean | string>): Record<string, boolean | string> => {
      const out = { ...values };
      if (inherited === undefined) delete out[propId];
      else out[propId] = inherited;
      return out;
    };
    if (override.propValues) override.propValues = reset(override.propValues as Record<string, boolean | string>);
    const overrides: Record<NodeId, Props> = { ...owner.overrides };
    if (Object.keys(override).length > 0) overrides[source.id] = override;
    else delete overrides[source.id];
    const changes: Record<NodeId, DesignNode | null> = { [owner.id]: { ...owner, overrides } as FrameNode, [instanceId]: { ...instance, propValues: reset(instance.propValues) } };
    const frame = slotMirror(doc, instanceId, propId);
    if (frame) dropOwned(doc, frame.id, changes);
    return setNodes(doc, changes);
  }
  if (!(propId in instance.propValues)) return doc;
  const propValues = { ...instance.propValues };
  delete propValues[propId];
  const frame = slotMirror(doc, instanceId, propId);
  const changes: Record<NodeId, DesignNode | null> = { [instanceId]: { ...instance, propValues } };
  // A modified slot holds only the instance's own layers (and what is in instances among them): all go.
  if (frame && isSlotModified(instance, propId)) {
    const owned: NodeId[] = [];
    ownedUnder(doc, frame.id, owned);
    for (const id of owned) changes[id] = null;
  }
  return setNodes(doc, changes);
}

/** Delete contents: the slot in the instance is emptied, and is the instance's own (empty) content. */
export function clearSlot(doc: Document, instanceId: NodeId, propId: string): Document {
  const instance = doc.nodes[instanceId];
  const frame = slotMirror(doc, instanceId, propId);
  if (!isInstance(instance) || !frame) return doc;
  const changes: Record<NodeId, DesignNode | null> = {};
  const owned: NodeId[] = [];
  ownedUnder(doc, frame.id, owned);
  for (const id of owned) changes[id] = null;
  if (!isSlotModified(instance, propId)) {
    const working: Record<NodeId, DesignNode> = {};
    materialize(working, doc, instanceId, frame.id, propId);
    changes[instanceId] = working[instanceId] as DesignNode;
  } else if (instance.sourceId !== null) {
    // Nested, showing what the main component gave it: the outer instance takes the slot over, empty.
    const owner = instanceOf(doc, instanceId);
    const source = doc.nodes[instance.sourceId];
    if (owner && isInstance(source) && isSlotModified(source, propId) && !ownedSlotsIn(owner, source.id).includes(propId)) {
      const working: Record<NodeId, DesignNode | null> = {};
      takeOver(working, doc, owner, source.id, frame.id, propId);
      changes[owner.id] = working[owner.id] as DesignNode;
    }
  }
  return setNodes(doc, changes);
}

/** The slots of an instance that differ from the main's default, for the Properties panel's "[Modified]" mark. */
export function modifiedSlots(doc: Document, instanceId: NodeId): string[] {
  return listSlots(doc, instanceId)
    .filter((slot) => slot.modified)
    .map((slot) => slot.prop.id);
}

/** Moves layers into an instance's slot (on top, keeping where they are on the canvas), the way dragging them there does. */
export function moveIntoSlot(doc: Document, ids: readonly NodeId[], instanceId: NodeId, propId: string): Document {
  const frame = slotMirror(doc, instanceId, propId);
  if (!frame) return doc;
  const moving = ids.filter((id) => {
    const node = doc.nodes[id];
    return isLayer(node) && node.sourceId === null && id !== instanceId && !getAncestorIds(doc, instanceId).includes(id);
  });
  return moving.length > 0 ? reparentNodes(doc, moving, frame.id) : doc;
}

/** What a slot of an instance (or of a component) holds, in words, for Inspect: the names of its layers. */
export function slotSummary(doc: Document, id: NodeId, propId: string): string {
  const slot = listSlots(doc, id).find((entry) => entry.prop.id === propId);
  if (!slot) return '';
  const names = slot.childIds.map((childId) => (doc.nodes[childId] as { name?: string } | undefined)?.name ?? '').filter(Boolean);
  return `${names.length > 0 ? names.join(', ') : 'Empty'}${slot.modified ? ' (modified)' : ''}`;
}

/** What a slot holds as code, for a Code Connect snippet's `{Slot}`: each layer's own snippet where it has one, else its name as a comment. */
export function slotCode(doc: Document, id: NodeId, propId: string, codeOf: (layerId: NodeId) => string | null): string {
  const slot = listSlots(doc, id).find((entry) => entry.prop.id === propId);
  if (!slot) return '';
  return slot.childIds
    .map((childId) => {
      const code = codeOf(childId);
      if (code !== null) return code.split('\n').filter((line) => !/^import\s/.test(line)).join('\n').trim();
      return `{/* ${(doc.nodes[childId] as { name?: string } | undefined)?.name ?? 'Layer'} */}`;
    })
    .join('\n');
}
