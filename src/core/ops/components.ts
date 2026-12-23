import { factsOf } from '../scene/facts';
import { changedIds, familyOf, idsOf, type Family } from '../document/changes';
import { inComponent, isComponent, isInstance, mirrorsIn, propsOf } from '../components/instances';
import { createLayer } from '../document/factory';
import { patchNodes, setNodes } from '../document/mutate';
import { isFrame, isLayer, isPage, type Document, type FrameNode, type LayerNode, type LayerPatch, type NodeId, type NodeMap } from '../document/schema';
import { transformedBounds, unionRects, type Point, type Rect } from '../math/geometry';
import { applyToPoint, invert, multiply } from '../math/matrix';
import { getAncestorIds, getChildIds, getPageIdOf, getWorldMatrix, sortByPaintOrder, topLevelIds } from '../scene/tree';
import { reparentNodes } from './arrange';
import { isSection } from './sections';
import { insertionKeys, topIndex } from './ordering';
import { clean } from './transform';

/**
 * What the user does with components: making one, placing instances of it,
 * and for an instance detaching it, resetting it and showing another
 * component in its place. Keeping instances in step is `syncInstances`,
 * which the editor runs after every change.
 */

/** "Component 3": the next unused name for a component. */
function nextComponentName(doc: Document): string {
  let max = 0;
  for (const id in doc.nodes) {
    const match = /^Component (\d+)$/.exec((doc.nodes[id] as { name: string }).name);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `Component ${max + 1}`;
}

/**
 * Makes a component. A single ordinary frame becomes one as it is; anything
 * else that is selected is put into a new frame, which becomes the
 * component. Nothing inside a component or an instance can become one.
 * Returns the component, or null when nothing could be done. It gets the
 * next free name, or `name`.
 */
export function createComponent(doc: Document, ids: readonly NodeId[], name?: string): { doc: Document; id: NodeId } | null {
  const selected = sortByPaintOrder(doc, topLevelIds(doc, ids)).filter((id) => isLayer(doc.nodes[id]));
  // A section holds layers and is held by none.
  if (selected.length === 0 || selected.some((id) => inComponent(doc, id) || isSection(doc.nodes[id]))) return null;
  // Nor can a component hold another component, or be made round an instance of something that holds it.
  const only = selected.length === 1 ? doc.nodes[selected[0] as NodeId] : undefined;
  if (isFrame(only) && only.kind === 'FRAME') {
    const named = name !== undefined ? { name } : /^Frame \d+$/.test(only.name) ? { name: nextComponentName(doc) } : {};
    return { doc: patchNodes(doc, { [only.id]: { kind: 'COMPONENT', ...named } }), id: only.id };
  }
  const top = doc.nodes[selected[selected.length - 1] as NodeId] as LayerNode;
  const parentId = top.parentId;
  const rects = selected.map((id) => {
    const node = doc.nodes[id] as LayerNode;
    return transformedBounds(multiply(invert(getWorldMatrix(doc, parentId)), getWorldMatrix(doc, id)), node.width, node.height);
  });
  const bounds = unionRects(rects) as Rect;
  const exclude = new Set(selected);
  const below = getChildIds(doc, parentId).slice(0, getChildIds(doc, parentId).indexOf(top.id));
  const { keys, rekeyed } = insertionKeys(doc, parentId, below.filter((id) => !exclude.has(id)).length, 1, exclude);
  const frame = createLayer('FRAME', parentId, keys[0] as string, {
    name: name ?? nextComponentName(doc),
    x: clean(bounds.x),
    y: clean(bounds.y),
    width: clean(bounds.width),
    height: clean(bounds.height),
    fills: [],
    clipsContent: false,
    kind: 'COMPONENT',
  });
  let next = setNodes(patchNodes(doc, rekeyed), { [frame.id]: frame });
  next = reparentNodes(next, selected, frame.id);
  return { doc: next, id: frame.id };
}

/**
 * Makes each layer a component of its own ("Create multiple components" in
 * Figma), named after the layer. Those that cannot be one are left as they
 * are. Returns null when fewer than two of them can.
 */
export function createComponents(doc: Document, ids: readonly NodeId[]): { doc: Document; ids: NodeId[] } | null {
  let next = doc;
  const made: NodeId[] = [];
  for (const id of sortByPaintOrder(doc, topLevelIds(doc, ids))) {
    const out = createComponent(next, [id], next.nodes[id]?.name);
    if (!out) continue;
    next = out.doc;
    made.push(out.id);
  }
  return made.length > 1 ? { doc: next, ids: made } : null;
}

/** Every component of the document, in the order of their names. */
export function listComponents(doc: Document): readonly FrameNode[] {
  const family = familyOf(doc.nodes);
  const last = componentLists.get(family);
  const list = (last && relisted(last, doc.nodes)) ?? listed(doc);
  componentLists.set(family, { nodes: doc.nodes, list });
  return list;
}

/** How many instances show a component. */
export function countInstances(doc: Document, componentId: NodeId): number {
  let count = 0;
  for (const id of factsOf(doc.nodes).usersOf(componentId)) if ((doc.nodes[id] as FrameNode).componentId === componentId) count++;
  return count;
}

/** For each document, its components as last listed. Most edits change none, and sorting ten thousand names takes long. */
const componentLists = new WeakMap<Family, { nodes: NodeMap; list: readonly FrameNode[] }>();

const byName = new Intl.Collator();

function listed(doc: Document): FrameNode[] {
  const out: FrameNode[] = [];
  for (const id of idsOf(doc.nodes)) {
    const node = doc.nodes[id];
    if (isComponent(node)) out.push(node);
  }
  return out.sort((a, b) => byName.compare(a.name, b.name) || (a.id < b.id ? -1 : 1));
}

/** The last list brought to another version: the very same when no component changed. Null when it has to be made again. */
function relisted(last: { nodes: NodeMap; list: readonly FrameNode[] }, nodes: NodeMap): readonly FrameNode[] | null {
  let changed = false;
  for (const id of changedIds(last.nodes, nodes)) {
    const [before, after] = [last.nodes[id], nodes[id]];
    if (!isComponent(before) && !isComponent(after)) continue;
    if (!isComponent(before) || !isComponent(after) || before.name !== after.name) return null;
    changed = true;
  }
  return changed ? last.list.map((component) => nodes[component.id] as FrameNode) : last.list;
}

/**
 * Places an instance of a component: in `parentId`, with its top-left corner
 * at a point of that container, or when no place is given on the component's
 * own page, beside the component. Its layers are made by `syncInstances`.
 */
export function createInstance(doc: Document, componentId: NodeId, place?: { parentId: NodeId; at: Point }): { doc: Document; id: NodeId } | null {
  const component = doc.nodes[componentId];
  if (!isComponent(component)) return null;
  let parentId: NodeId;
  let at: Point;
  if (place) {
    // An instance of a component cannot go inside that component.
    if (place.parentId === componentId || getAncestorIds(doc, place.parentId).includes(componentId)) return null;
    parentId = place.parentId;
    at = place.at;
  } else {
    const pageId = getPageIdOf(doc, componentId);
    if (!pageId || !isPage(doc.nodes[pageId])) return null;
    const corner = applyToPoint(getWorldMatrix(doc, componentId), { x: 0, y: 0 });
    parentId = pageId;
    at = { x: clean(corner.x + component.width + 40), y: clean(corner.y) };
  }
  const { keys, rekeyed } = insertionKeys(doc, parentId, topIndex(doc, parentId), 1);
  const instance = createLayer('FRAME', parentId, keys[0] as string, {
    // An instance of a variant goes by the name of the set.
    name: (isFrame(doc.nodes[component.parentId]) && (doc.nodes[component.parentId] as FrameNode).kind === 'COMPONENT_SET' ? (doc.nodes[component.parentId] as FrameNode) : component).name,
    x: at.x,
    y: at.y,
    width: component.width,
    height: component.height,
    kind: 'INSTANCE',
    componentId,
    layoutSizingHorizontal: component.layoutSizingHorizontal === 'HUG' ? 'HUG' : 'FIXED',
    layoutSizingVertical: component.layoutSizingVertical === 'HUG' ? 'HUG' : 'FIXED',
    fills: component.fills,
  });
  return { doc: setNodes(patchNodes(doc, rekeyed), { [instance.id]: instance }), id: instance.id };
}

/** The layers an instance holds for itself: all under it, not into the instances inside it. */
function ownLayers(doc: Document, instanceId: NodeId): LayerNode[] {
  const out: LayerNode[] = [];
  const walk = (parentId: NodeId): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!isLayer(node)) continue;
      out.push(node);
      if (!isInstance(node)) walk(id);
    }
  };
  walk(instanceId);
  return out;
}

/**
 * Detaches instances: each becomes an ordinary frame holding ordinary
 * layers, exactly as it looks now, and no longer follows its component.
 * Instances inside it stay instances of their own components.
 */
export function detachInstances(doc: Document, ids: readonly NodeId[]): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) {
    const node = doc.nodes[id];
    // An instance inside another is that one's to detach.
    if (!isInstance(node) || node.sourceId !== null) continue;
    patches[id] = { kind: 'FRAME', componentId: null, overrides: {} };
    // With what it holds in the slots of the instances inside it (slots.ts).
    for (const layer of [...ownLayers(doc, id), ...mirrorsIn(doc, id)]) patches[layer.id] = { sourceId: null };
  }
  return patchNodes(doc, patches);
}

/** Takes away everything that was changed in instances, and what their properties were set to: they are their components again, at the size they have. */
export function resetInstances(doc: Document, ids: readonly NodeId[]): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) {
    const node = doc.nodes[id];
    if (isInstance(node) && (Object.keys(node.overrides).length > 0 || Object.keys(node.propValues).length > 0)) patches[id] = { overrides: {}, propValues: {} };
  }
  return patchNodes(doc, patches);
}

/** A layer's place in its component, as the names from the component down to it. */
function namePath(doc: Document, rootId: NodeId, id: NodeId): string {
  const names: string[] = [];
  let current: NodeId | null = id;
  while (current !== null && current !== rootId) {
    const node: LayerNode | undefined = doc.nodes[current] as LayerNode | undefined;
    if (!node) break;
    names.unshift(`${node.type}:${node.name}`);
    current = node.parentId;
  }
  return names.join('/');
}

/** Overrides a variant switch keeps whatever the two variants have: what a designer typed or named. */
const KEPT_ON_VARIANT_SWITCH = new Set(['characters', 'name', 'styleRanges', 'overrides', 'propValues', 'componentId']);

export interface SwapOptions {
  /**
   * Figma's rule for a variant switch: an override is kept only where the
   * overridden property had the same value in both variants (so a fill set
   * on a Default state is not carried onto a Hover state that has its own).
   * Texts, names and nested instance choices are always kept.
   */
  variantRule?: boolean;
  /** Filled with the number of overrides dropped, so the interface can say so (Figma drops them silently). */
  report?: { dropped: number };
}

/**
 * Shows another component in instances. What was changed in an instance is
 * kept wherever the new component has a layer of the same kind and name in
 * the same place; the rest has nothing to apply to and is dropped. Values
 * for component properties are carried over to a property of the same name
 * and type on the new component.
 */
export function swapInstances(doc: Document, ids: readonly NodeId[], componentId: NodeId, options: SwapOptions = {}): Document {
  const target = doc.nodes[componentId];
  if (!isComponent(target)) return doc;
  const targets = new Map<string, NodeId>();
  const walk = (parentId: NodeId): void => {
    for (const id of getChildIds(doc, parentId)) {
      const path = namePath(doc, componentId, id);
      if (!targets.has(path)) targets.set(path, id);
      if (!isInstance(doc.nodes[id])) walk(id);
    }
  };
  walk(componentId);
  const newProps = propsOf(doc, componentId);
  const patches: Record<NodeId, LayerPatch> = {};
  let dropped = 0;
  const keep = (props: Readonly<Record<string, unknown>>, from: NodeId, to: NodeId): Record<string, unknown> => {
    if (!options.variantRule) return { ...props };
    const was = doc.nodes[from] as unknown as Record<string, unknown> | undefined;
    const now = doc.nodes[to] as unknown as Record<string, unknown> | undefined;
    const out: Record<string, unknown> = {};
    for (const key in props) {
      if (KEPT_ON_VARIANT_SWITCH.has(key) || !was || !now || JSON.stringify(was[key]) === JSON.stringify(now[key])) out[key] = props[key];
      else dropped++;
    }
    return out;
  };
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!isInstance(node) || node.componentId === componentId || node.componentId === null) continue;
    if (id === componentId || getAncestorIds(doc, id).includes(componentId)) continue;
    const overrides: Record<NodeId, Readonly<Record<string, unknown>>> = {};
    for (const sourceId in node.overrides) {
      const props = node.overrides[sourceId] as Readonly<Record<string, unknown>>;
      if (sourceId === node.componentId) {
        const kept = keep(props, node.componentId, componentId);
        if (Object.keys(kept).length > 0) overrides[componentId] = kept;
      } else {
        const match = targets.get(namePath(doc, node.componentId, sourceId));
        if (match) {
          const kept = keep(props, sourceId, match);
          if (Object.keys(kept).length > 0) overrides[match] = kept;
        } else if (options.variantRule) dropped += Object.keys(props).length;
      }
    }
    // Property values go to the property of the same name and type, where the new component has one.
    const oldProps = propsOf(doc, node.componentId);
    const propValues: Record<string, boolean | string> = {};
    for (const propId in node.propValues) {
      const value = node.propValues[propId] as boolean | string;
      if (newProps.some((prop) => prop.id === propId)) propValues[propId] = value;
      else {
        const was = oldProps.find((prop) => prop.id === propId);
        const same = was ? newProps.find((prop) => prop.name === was.name && prop.type === was.type) : undefined;
        if (same) propValues[same.id] = value;
      }
    }
    // An instance that was the size of its component is the size of the new one; a size of its own it keeps. One it
    // had from hugging the old content is not its own.
    const old = doc.nodes[node.componentId];
    const size: LayerPatch = {};
    const hugged = isFrame(old) && old.layoutMode !== 'NONE';
    if (isFrame(old) && (node.width === old.width || (hugged && node.layoutSizingHorizontal === 'HUG'))) size.width = target.width;
    if (isFrame(old) && (node.height === old.height || (hugged && node.layoutSizingVertical === 'HUG'))) size.height = target.height;
    patches[id] = { componentId, overrides, propValues, ...size };
  }
  if (options.report) options.report.dropped += dropped;
  return patchNodes(doc, patches);
}
