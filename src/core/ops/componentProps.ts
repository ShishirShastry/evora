import { isComponent, setOf } from '../components/instances';
import { patchNodes } from '../document/mutate';
import { isFrame, isLayer, type ComponentProp, type Document, type FrameNode, type LayerPatch, type NodeId } from '../document/schema';
import { getDescendantIds } from '../scene/tree';
import { libraryOf } from './libraries';

/**
 * More about component properties: a default value, a description, the
 * components preferred for an instance swap (by ID or by a name pattern such
 * as "Icons/*", so that new icons qualify without editing the list, which
 * Figma cannot do), and the order properties are shown in.
 */

function update(doc: Document, ownerId: NodeId, propId: string, change: (prop: ComponentProp) => ComponentProp): Document {
  const owner = doc.nodes[ownerId];
  if (!isFrame(owner) || !owner.componentProps.some((prop) => prop.id === propId)) return doc;
  return patchNodes(doc, { [ownerId]: { componentProps: owner.componentProps.map((prop) => (prop.id === propId ? change(prop) : prop)) } });
}

const KEY = { BOOLEAN: 'visible', TEXT: 'characters', INSTANCE_SWAP: 'componentId' } as const;

/**
 * Sets a property's default: what instances that have not set it show. It is
 * stored on the property and written to the layers bound to it in the
 * component (and in every variant of a set), which is what instances show.
 */
export function setPropDefault(doc: Document, ownerId: NodeId, propId: string, value: boolean | string): Document {
  const owner = doc.nodes[ownerId];
  const prop = isFrame(owner) ? owner.componentProps.find((entry) => entry.id === propId) : undefined;
  if (!prop || prop.type === 'SLOT' || (prop.type === 'BOOLEAN' ? typeof value !== 'boolean' : typeof value !== 'string')) return doc;
  if (prop.type === 'INSTANCE_SWAP' && !isComponent(doc.nodes[value as string])) return doc;
  let next = update(doc, ownerId, propId, (entry) => ({ ...entry, defaultValue: value }));
  const key = KEY[prop.type];
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of getDescendantIds(doc, ownerId)) {
    const node = doc.nodes[id];
    if (isLayer(node) && node.sourceId === null && node.propRefs[key] === propId) patches[id] = { [key]: value } as LayerPatch;
  }
  next = patchNodes(next, patches);
  return next;
}

export function setPropDescription(doc: Document, ownerId: NodeId, propId: string, description: string): Document {
  const text = description.trim();
  return update(doc, ownerId, propId, (prop) => {
    const { description: _old, ...rest } = prop;
    return text ? { ...rest, description: text } : rest;
  });
}

/** Sets the preferred components of an instance swap property: IDs, or name patterns with `*`. */
export function setPropPreferred(doc: Document, ownerId: NodeId, propId: string, preferred: readonly string[]): Document {
  const list = [...new Set(preferred.map((entry) => entry.trim()).filter(Boolean))];
  return update(doc, ownerId, propId, (prop) => {
    if (prop.type !== 'INSTANCE_SWAP' && prop.type !== 'SLOT') return prop;
    const { preferred: _old, ...rest } = prop;
    return list.length > 0 ? { ...rest, preferred: list } : rest;
  });
}

/** Moves a property to another place in its owner's list: instances show them in that order. */
export function moveComponentProp(doc: Document, ownerId: NodeId, propId: string, toIndex: number): Document {
  const owner = doc.nodes[ownerId];
  if (!isFrame(owner)) return doc;
  const from = owner.componentProps.findIndex((prop) => prop.id === propId);
  if (from < 0) return doc;
  const list = [...owner.componentProps];
  const [moved] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, toIndex)), 0, moved as ComponentProp);
  if (list.every((prop, index) => prop === owner.componentProps[index])) return doc;
  return patchNodes(doc, { [ownerId]: { componentProps: list } });
}

/** The full name a component is found by: its library, its set and its own name, with slashes. */
export function componentPath(doc: Document, componentId: NodeId): string {
  const component = doc.nodes[componentId] as FrameNode | undefined;
  if (!component) return '';
  const set = setOf(doc, componentId);
  const name = set ? `${set.name}/${component.name}` : component.name;
  const library = libraryOf(doc, componentId);
  return library ? `${library.name}/${name}` : name;
}

function matchesPattern(pattern: string, path: string): boolean {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp(`^${escaped}$`, 'i').test(path) || new RegExp(`(^|/)${escaped}$`, 'i').test(path);
}

/** Whether a component is among a property's preferred values, by ID or by a name pattern. */
export function isPreferred(doc: Document, prop: ComponentProp, componentId: NodeId): boolean {
  if (!prop.preferred || prop.preferred.length === 0) return false;
  const path = componentPath(doc, componentId);
  const set = setOf(doc, componentId);
  return prop.preferred.some((entry) => entry === componentId || (set !== null && entry === set.id) || (entry.includes('*') || entry.includes('/') ? matchesPattern(entry, path) : false));
}
