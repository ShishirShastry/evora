import { patchNodes } from '../document/mutate';
import { isFrame, isLayer, type ComponentProp, type Document, type FrameNode, type LayerNode, type NodeId } from '../document/schema';
import { wrapInFrame } from '../ops/autoLayout';
import { isPreferred } from '../ops/componentProps';
import { getAncestorIds, topLevelIds } from '../scene/tree';
import { isInstance } from './instances';
import { documentHasSlots, listSlots, makeSlot, type SlotOptions } from './slots';

/**
 * Slot settings (Figma's `SlotSettings`): a minimum and maximum number of
 * layers, and "Only allow preferred instances". As in Figma they guide and
 * do not block: a slot that breaks them is reported (`limitViolations`), the
 * Properties panel marks it and the editor warns when an edit breaks one.
 * "Only allow preferred instances" also narrows what the slot's add menu and
 * picker offer to the preferred components. "Wrap in new slot" is here too.
 */

export type SlotLimitViolation = 'BELOW_MIN' | 'ABOVE_MAX' | 'HAS_NON_PREFERRED';

export interface SlotSettings {
  /** At least this many layers; null for no minimum. */
  minChildren?: number | null;
  /** At most this many layers; null for no maximum. */
  maxChildren?: number | null;
  allowPreferredValuesOnly?: boolean;
}

/** Whether a slot property sets any limit. */
export function hasSlotLimits(prop: ComponentProp): boolean {
  return prop.type === 'SLOT' && (prop.minChildren !== undefined || prop.maxChildren !== undefined || prop.allowPreferredValuesOnly === true);
}

const count = (value: number | null | undefined): number | undefined => (typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.min(1000, Math.round(value))) : undefined);

/** Sets a slot property's settings; a value left out stays, null takes a limit away. The minimum is kept at or under the maximum. */
export function setSlotSettings(doc: Document, ownerId: NodeId, propId: string, settings: SlotSettings): Document {
  const owner = doc.nodes[ownerId];
  if (!isFrame(owner)) return doc;
  const prop = owner.componentProps.find((entry) => entry.id === propId);
  if (!prop || prop.type !== 'SLOT') return doc;
  const next: ComponentProp = { ...prop };
  if ('minChildren' in settings) {
    const value = count(settings.minChildren);
    if (value === undefined) delete next.minChildren;
    else next.minChildren = value;
  }
  if ('maxChildren' in settings) {
    const value = count(settings.maxChildren);
    if (value === undefined) delete next.maxChildren;
    else next.maxChildren = value;
  }
  if (next.minChildren !== undefined && next.maxChildren !== undefined && next.minChildren > next.maxChildren) {
    // The one just set wins; the other is moved to meet it.
    if ('maxChildren' in settings && !('minChildren' in settings)) next.minChildren = next.maxChildren;
    else next.maxChildren = next.minChildren;
  }
  if ('allowPreferredValuesOnly' in settings) {
    if (settings.allowPreferredValuesOnly) next.allowPreferredValuesOnly = true;
    else delete next.allowPreferredValuesOnly;
  }
  if (JSON.stringify(next) === JSON.stringify(prop)) return doc;
  return patchNodes(doc, { [ownerId]: { componentProps: owner.componentProps.map((entry) => (entry.id === propId ? next : entry)) } });
}

/** Whether a layer may go into a slot with "Only allow preferred instances": an instance of a preferred component. */
export function isPreferredContent(doc: Document, prop: ComponentProp, id: NodeId): boolean {
  const node = doc.nodes[id];
  return isInstance(node) && node.componentId !== null && isPreferred(doc, prop, node.componentId);
}

/** The limits a slot of an instance (or of a main component) breaks now (Figma's `limitViolations`). */
export function slotLimitViolations(doc: Document, id: NodeId, propId: string): SlotLimitViolation[] {
  const slot = listSlots(doc, id).find((entry) => entry.prop.id === propId);
  if (!slot || !hasSlotLimits(slot.prop)) return [];
  const out: SlotLimitViolation[] = [];
  const layers = slot.childIds.length;
  if (slot.prop.minChildren !== undefined && layers < slot.prop.minChildren) out.push('BELOW_MIN');
  if (slot.prop.maxChildren !== undefined && layers > slot.prop.maxChildren) out.push('ABOVE_MAX');
  if (slot.prop.allowPreferredValuesOnly && slot.childIds.some((childId) => !isPreferredContent(doc, slot.prop, childId))) out.push('HAS_NON_PREFERRED');
  return out;
}

export interface SlotViolation {
  instanceId: NodeId;
  propId: string;
  slotName: string;
  violation: SlotLimitViolation;
}

/** Every limit broken by a slot of an instance in the document. */
export function documentSlotViolations(doc: Document): SlotViolation[] {
  if (!documentHasSlots(doc)) return [];
  const limited = new Set<NodeId>();
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (isFrame(node) && node.componentProps.some(hasSlotLimits)) limited.add(id);
  }
  if (limited.size === 0) return [];
  const out: SlotViolation[] = [];
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!isInstance(node) || node.componentId === null) continue;
    const component = doc.nodes[node.componentId];
    if (!isLayer(component) || !(limited.has(component.id) || limited.has(component.parentId))) continue;
    for (const slot of listSlots(doc, id)) {
      for (const violation of slotLimitViolations(doc, id, slot.prop.id)) out.push({ instanceId: id, propId: slot.prop.id, slotName: slot.prop.name, violation });
    }
  }
  return out;
}

/** The limits an edit broke: broken after it, and not before. */
export function newSlotViolations(before: Document, after: Document): SlotViolation[] {
  if (before.nodes === after.nodes) return [];
  const was = new Set(documentSlotViolations(before).map((entry) => `${entry.instanceId}\u0000${entry.propId}\u0000${entry.violation}`));
  return documentSlotViolations(after).filter((entry) => !was.has(`${entry.instanceId}\u0000${entry.propId}\u0000${entry.violation}`));
}

/** What the editor says about a limit an edit broke. */
export function slotViolationMessage(doc: Document, entry: SlotViolation): string {
  const prop = listSlots(doc, entry.instanceId).find((slot) => slot.prop.id === entry.propId)?.prop;
  if (entry.violation === 'BELOW_MIN') return `The slot “${entry.slotName}” should hold at least ${prop?.minChildren ?? 0} layers`;
  if (entry.violation === 'ABOVE_MAX') return `The slot “${entry.slotName}” should hold at most ${prop?.maxChildren ?? 0} layers`;
  return `The slot “${entry.slotName}” should hold only preferred instances`;
}

/** The component a layer is inside, for a slot: the nearest one above it, with no instance or slot in between. */
function componentAbove(doc: Document, id: NodeId): FrameNode | null {
  for (const ancestorId of getAncestorIds(doc, id)) {
    const ancestor = doc.nodes[ancestorId];
    if (!isFrame(ancestor)) continue;
    if (ancestor.kind === 'COMPONENT') return ancestor;
    if (ancestor.kind === 'INSTANCE' || typeof ancestor.propRefs.slot === 'string') return null;
  }
  return null;
}

/**
 * Whether layers can be wrapped in a new slot: layers (not the component
 * itself) of one parent inside a main component, none of them a mirror, and
 * not inside an instance or a slot.
 */
export function canWrapInSlot(doc: Document, ids: readonly NodeId[]): boolean {
  const members = topLevelIds(doc, ids).filter((id) => isLayer(doc.nodes[id]));
  if (members.length === 0) return false;
  const first = doc.nodes[members[0] as NodeId] as LayerNode;
  return members.every((id) => {
    const node = doc.nodes[id] as LayerNode;
    return node.parentId === first.parentId && node.sourceId === null && !(isFrame(node) && (node.kind === 'COMPONENT' || node.kind === 'COMPONENT_SET'));
  }) && componentAbove(doc, members[0] as NodeId) !== null;
}

/**
 * "Wrap in new slot": puts layers of a main component into a new frame in
 * their place (with Auto Layout in the direction they run, hugging them, no
 * fill) and makes it a slot. Returns the frame and the slot property's ID.
 */
export function wrapInNewSlot(doc: Document, ids: readonly NodeId[], options: SlotOptions = {}): { doc: Document; id: NodeId; propId: string } | null {
  if (!canWrapInSlot(doc, ids)) return null;
  // A frame in their place that lays them out the way they run and hugs them (as Add Auto Layout makes one).
  const wrapped = wrapInFrame(doc, ids);
  if (!wrapped) return null;
  const frame = wrapped.doc.nodes[wrapped.id] as FrameNode;
  const next = patchNodes(wrapped.doc, { [frame.id]: { name: options.name?.trim() || 'Slot' } });
  const made = makeSlot(next, frame.id, { ...options, name: options.name?.trim() || 'Slot' });
  if (!made) return null;
  return { doc: made.doc, id: frame.id, propId: made.id };
}
