import { factsOf } from '../scene/facts';
import { patchNodes } from '../document/mutate';
import { isFrame, isLayer, type Document, type FrameNode, type InstanceOverrides, type LayerNode, type LayerPatch, type NodeId } from '../document/schema';
import { getAncestorIds, getChildIds, getDescendantIds } from '../scene/tree';
import { instanceOf, isComponent, isInstance, mirrorId, propsOf, setOf } from './instances';
import { libraryOf } from '../ops/libraries';

/**
 * Working with what was changed in an instance one change at a time: which
 * properties of which layers are overridden (with the component's value
 * beside the instance's), resetting a single layer or a single property, and
 * promoting an instance's changes to its main component ("Push changes to
 * main component"). Figma resets per property but shows no list of the
 * overrides; Evora shows the list, with before and after, and resets per row.
 */

type Props = Readonly<Record<string, unknown>>;

/** One overridden property of one layer of an instance. */
export interface OverrideEntry {
  /** The layer of the component it is on (the component's own ID for the instance itself). */
  sourceId: NodeId;
  /** The layer in the instance that shows it (the instance itself for its own look). */
  layerId: NodeId;
  layerName: string;
  key: string;
  /** The instance's value, and the component's. */
  value: unknown;
  mainValue: unknown;
}

/** One component property an instance has set. */
export interface PropOverrideEntry {
  propId: string;
  name: string;
  value: boolean | string;
}

/** Keys that hold nested records rather than a value of their own: listed under the instance inside, not here. */
const NESTED = new Set(['overrides', 'propValues']);

/** The overrides of an instance, one entry per layer and property, in the order of the component's layers. */
export function listOverrides(doc: Document, instanceId: NodeId): { entries: OverrideEntry[]; props: PropOverrideEntry[] } {
  const instance = doc.nodes[instanceId];
  if (!isInstance(instance) || instance.componentId === null) return { entries: [], props: [] };
  const componentId = instance.componentId;
  const order = [componentId, ...getDescendantIds(doc, componentId)];
  const rank = new Map(order.map((id, index) => [id, index]));
  const entries: OverrideEntry[] = [];
  const sourceIds = Object.keys(instance.overrides).sort((a, b) => (rank.get(a) ?? 1e9) - (rank.get(b) ?? 1e9));
  for (const sourceId of sourceIds) {
    const props = instance.overrides[sourceId] as Props;
    const source = doc.nodes[sourceId] as unknown as Record<string, unknown> | undefined;
    const layerId = sourceId === componentId ? instanceId : mirrorId(instanceId, sourceId);
    const shown = doc.nodes[layerId] as LayerNode | undefined;
    for (const key of Object.keys(props).sort()) {
      if (NESTED.has(key)) {
        // What was changed inside an instance inside this one counts, but is reset there.
        const inner = props[key] as Record<string, unknown> | undefined;
        if (!inner || Object.keys(inner).length === 0) continue;
      }
      entries.push({ sourceId, layerId, layerName: shown?.name ?? (source?.name as string | undefined) ?? 'Layer', key, value: props[key], mainValue: source?.[key] });
    }
  }
  const defined = propsOf(doc, componentId);
  const props: PropOverrideEntry[] = [];
  for (const propId in instance.propValues) {
    const prop = defined.find((entry) => entry.id === propId);
    if (prop) props.push({ propId, name: prop.name, value: instance.propValues[propId] as boolean | string });
  }
  return { entries, props };
}

/**
 * The properties of a layer that are overridden in the instance it is part
 * of, or for an instance its own overridden look. Used to mark overridden
 * fields, and to list "Reset <property>" in menus.
 */
export function overriddenKeys(doc: Document, layerId: NodeId): string[] {
  const node = doc.nodes[layerId];
  if (!isLayer(node)) return [];
  const keys = new Set<string>();
  if (isInstance(node) && node.componentId !== null) for (const key in node.overrides[node.componentId] ?? {}) keys.add(key);
  const owner = instanceOf(doc, layerId);
  if (owner && node.sourceId !== null) {
    for (const key in owner.overrides[node.sourceId] ?? {}) if (!NESTED.has(key)) keys.add(key);
    // A property bound to a component property and set on the instance counts too.
    for (const [key, ref] of Object.entries(node.propRefs)) {
      const source = doc.nodes[node.sourceId];
      const bound = isLayer(source) ? source.propRefs[key as keyof typeof source.propRefs] : undefined;
      if (ref && bound && bound in owner.propValues) keys.add(key);
    }
  }
  return [...keys].sort();
}

/** The instance a reset of a layer goes to, and that layer's ID in its component. */
function ownerOf(doc: Document, layerId: NodeId): { owner: FrameNode; sourceId: NodeId } | null {
  const node = doc.nodes[layerId];
  if (isInstance(node) && node.componentId !== null && node.sourceId === null) return { owner: node, sourceId: node.componentId };
  const owner = instanceOf(doc, layerId);
  if (!owner || !isLayer(node) || node.sourceId === null) return null;
  return { owner, sourceId: node.sourceId };
}

/**
 * Resets what was changed on one layer of an instance: every property, or
 * only those named in `keys`. The layer may be the instance itself (its own
 * look) or any layer in it. Where a property of the layer is bound to a
 * component property, the instance's value for that property is reset too.
 * The editor's sync then shows the component's values again.
 */
export function resetOverrides(doc: Document, layerId: NodeId, keys?: readonly string[]): Document {
  const found = ownerOf(doc, layerId);
  if (!found) return doc;
  const { owner, sourceId } = found;
  const patch: LayerPatch = {};
  const props = owner.overrides[sourceId];
  if (props) {
    const kept: Record<string, unknown> = {};
    for (const key in props) if (keys && !keys.includes(key)) kept[key] = props[key];
    const overrides: Record<NodeId, Props> = { ...owner.overrides };
    if (Object.keys(kept).length > 0) overrides[sourceId] = kept;
    else delete overrides[sourceId];
    patch.overrides = overrides as InstanceOverrides;
  }
  const source = doc.nodes[sourceId];
  if (isLayer(source)) {
    const propValues = { ...owner.propValues };
    let changed = false;
    for (const [key, ref] of Object.entries(source.propRefs)) {
      if (!ref || (keys && !keys.includes(key)) || !(ref in propValues)) continue;
      delete propValues[ref];
      changed = true;
    }
    if (changed) patch.propValues = propValues;
  }
  return Object.keys(patch).length > 0 ? patchNodes(doc, { [owner.id]: patch }) : doc;
}

/** Resets one component property's value on instances: they show the component's default again. */
export function resetPropValue(doc: Document, instanceIds: readonly NodeId[], propId: string): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of instanceIds) {
    const node = doc.nodes[id];
    if (!isInstance(node) || !(propId in node.propValues)) continue;
    const propValues = { ...node.propValues };
    delete propValues[propId];
    patches[id] = { propValues };
  }
  return patchNodes(doc, patches);
}

/** What a component property decides on a bound layer. */
const BOUND_KEY: Record<string, 'visible' | 'characters' | 'componentId'> = { BOOLEAN: 'visible', TEXT: 'characters', INSTANCE_SWAP: 'componentId' };

/** Whether "Push changes to main component" can be offered for an instance: a top-level instance of a local component, with changes. */
export function canPushToMain(doc: Document, instanceId: NodeId): boolean {
  const node = doc.nodes[instanceId];
  if (!isInstance(node) || node.componentId === null || node.sourceId !== null) return false;
  if (!isComponent(doc.nodes[node.componentId]) || libraryOf(doc, node.componentId)) return false;
  return Object.keys(node.overrides).length > 0 || Object.keys(node.propValues).length > 0;
}

/**
 * Pushes an instance's changes to its main component, as one step: each
 * overridden property is written to the component's layer it was on (its
 * own look to the component itself), the values it set for component
 * properties become what the bound layers have in the component (their
 * defaults), and the instance's overrides are cleared, since it is now what
 * its component is. Every other instance follows, keeping its own changes.
 * With `sourceIds`, only the overrides of those layers are pushed (Evora's
 * "push selected overrides only"); the rest stay on the instance.
 */
export function pushOverridesToMain(doc: Document, instanceId: NodeId, sourceIds?: readonly NodeId[]): Document {
  if (!canPushToMain(doc, instanceId)) return doc;
  const instance = doc.nodes[instanceId] as FrameNode;
  const componentId = instance.componentId as NodeId;
  const patches: Record<NodeId, LayerPatch> = {};
  const remaining: Record<NodeId, Props> = {};
  for (const sourceId in instance.overrides) {
    const props = instance.overrides[sourceId] as Props;
    const source = doc.nodes[sourceId];
    if ((sourceIds && !sourceIds.includes(sourceId)) || !isLayer(source)) {
      remaining[sourceId] = props;
      continue;
    }
    const patch: Record<string, unknown> = {};
    for (const key in props) {
      if (key === 'codeProps' && source?.type === 'RECTANGLE') {
        // Only the props that differ are kept.
        patch.codeProps = { ...source.codeProps, ...(props[key] as Props) };
        continue;
      }
      if (key === 'overrides' && isFrame(source)) {
        const merged: Record<NodeId, Props> = { ...source.overrides };
        const extra = props[key] as InstanceOverrides;
        for (const id in extra) merged[id] = { ...(merged[id] ?? {}), ...extra[id] };
        patch.overrides = merged;
      } else if (key === 'propValues' && isFrame(source)) patch.propValues = { ...source.propValues, ...(props[key] as Props) };
      else patch[key] = props[key];
    }
    patches[sourceId] = { ...patches[sourceId], ...(patch as LayerPatch) };
  }
  let propValues = instance.propValues;
  if (!sourceIds) {
    const defined = propsOf(doc, componentId);
    const owners = new Map<string, FrameNode>();
    const set = setOf(doc, componentId);
    for (const prop of set?.componentProps ?? []) owners.set(prop.id, set as FrameNode);
    for (const prop of (doc.nodes[componentId] as FrameNode).componentProps) owners.set(prop.id, doc.nodes[componentId] as FrameNode);
    for (const propId in instance.propValues) {
      const prop = defined.find((entry) => entry.id === propId);
      if (!prop) continue;
      const value = instance.propValues[propId] as boolean | string;
      const key = BOUND_KEY[prop.type] as 'visible' | 'characters' | 'componentId';
      for (const id of getDescendantIds(doc, componentId)) {
        const node = doc.nodes[id];
        if (isLayer(node) && node.sourceId === null && node.propRefs[key] === propId) patches[id] = { ...patches[id], [key]: value } as LayerPatch;
      }
      // The property's stored default follows, where it has one.
      const owner = owners.get(propId);
      if (owner && 'defaultValue' in prop) {
        const list = (patches[owner.id]?.componentProps ?? owner.componentProps).map((entry) => (entry.id === propId ? { ...entry, defaultValue: value } : entry));
        patches[owner.id] = { ...patches[owner.id], componentProps: list };
      }
    }
    propValues = {};
  }
  patches[instanceId] = { overrides: remaining, propValues };
  return patchNodes(doc, patches);
}

/** Every instance of a component (or of any variant of a component set) in the document, wherever it is. */
export function instancesOf(doc: Document, componentOrSetId: NodeId): NodeId[] {
  const target = doc.nodes[componentOrSetId];
  const wanted = new Set<NodeId>([componentOrSetId]);
  if (isFrame(target) && target.kind === 'COMPONENT_SET') for (const id of getChildIds(doc, componentOrSetId)) wanted.add(id);
  const out: NodeId[] = [];
  const facts = factsOf(doc.nodes);
  for (const componentId of wanted) {
    for (const id of facts.usersOf(componentId)) {
      const node = doc.nodes[id];
      if (isInstance(node) && node.componentId === componentId && !libraryOf(doc, id)) out.push(id);
    }
  }
  return out.sort();
}

/**
 * Detaches an instance that is inside another instance: Figma detaches the
 * outer ones first, then this one. Each outer instance becomes an ordinary
 * frame; instances beside the target stay instances.
 */
export function detachNested(doc: Document, layerId: NodeId): Document {
  const node = doc.nodes[layerId];
  if (!isInstance(node)) return doc;
  const chain = [...getAncestorIds(doc, layerId)].reverse().filter((id) => isInstance(doc.nodes[id]));
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of [...chain, layerId]) {
    const instance = doc.nodes[id] as FrameNode;
    patches[id] = { kind: 'FRAME', componentId: null, overrides: {}, propValues: {}, sourceId: null };
    const walk = (parentId: NodeId): void => {
      for (const childId of getChildIds(doc, parentId)) {
        const child = doc.nodes[childId];
        if (!isLayer(child)) continue;
        if (!patches[childId]) patches[childId] = { sourceId: null };
        if (!isInstance(child)) walk(childId);
      }
    };
    walk(instance.id);
  }
  // The nested instances beside the target stay instances, now each of its own; the target is detached.
  return patchNodes(doc, patches);
}
