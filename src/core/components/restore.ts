import { createPage } from '../document/factory';
import { setNodes } from '../document/mutate';
import { isFrame, isLayer, isPage, type DesignNode, type Document, type FrameNode, type InstanceOverrides, type NodeId } from '../document/schema';
import { DELETED_MAIN_LIMIT, repairDocument } from '../document/validate';
import { insertionKeys } from '../ops/ordering';
import { getChildIds, getDescendantIds, getPageIdOf, getWorldBounds } from '../scene/tree';
import { componentCopyText, keepComponentCopy } from './componentCopies';
import { isComponent, mirrorId } from './instances';

/**
 * "Restore component" (Figma's): when a main component is deleted, its
 * instances become ordinary frames (instances.ts), each keeping, in its
 * plugin data under `evora:deletedMain`, a copy of the component as it was
 * and what the instance had changed in it. Restoring puts the component back
 * where it was (on the frame's page, beside it, when that place is gone) and
 * makes every frame that was an instance of it an instance again, with its
 * overrides and property values. No schema change: plugin data is optional.
 */

export const DELETED_MAIN_KEY = 'evora:deletedMain';


export interface DeletedMain {
  componentId: NodeId;
  name: string;
  /** The component and everything in it, as it was. Empty while a copy kept as an asset has not been read back (`asset`). */
  nodes: DesignNode[];
  overrides: InstanceOverrides;
  propValues: Record<string, boolean | string>;
  /** For a copy larger than plugin data holds: the asset (componentCopies.ts) its layers are kept in. */
  asset?: string;
}

const HASH = /^[0-9a-f]{64}$/;

/** A copy's layers from its JSON; null when it is not a list of nodes. */
export function parseComponentCopy(text: string | undefined): DesignNode[] | null {
  if (text === undefined) return null;
  try {
    const nodes = JSON.parse(text) as unknown;
    return Array.isArray(nodes) && nodes.length > 0 ? (nodes as DesignNode[]) : null;
  } catch {
    return null;
  }
}

/**
 * What an instance whose component was just deleted keeps (for its
 * `pluginData`), read from the document before the deletion. Null when the
 * component was not there before, or came from a library (that is removed
 * or updated, not restored).
 */
export function deletedMainData(since: Document, instance: FrameNode): Record<string, string> | null {
  const componentId = instance.componentId;
  const component = componentId === null ? undefined : since.nodes[componentId];
  if (!isComponent(component)) return null;
  const pageId = getPageIdOf(since, component.id);
  const page = pageId ? since.nodes[pageId] : undefined;
  if (isPage(page) && page.library) return null;
  const nodes = [component, ...getDescendantIds(since, component.id).map((id) => since.nodes[id]).filter((node): node is DesignNode => isLayer(node))];
  const snapshot = JSON.stringify(nodes);
  const overrides = JSON.stringify(instance.overrides);
  const propValues = JSON.stringify(instance.propValues);
  const rest = overrides.length + propValues.length + component.name.length + component.id.length + 200;
  if (rest > DELETED_MAIN_LIMIT) return null;
  // A copy too large for plugin data is kept as a compressed asset of the document instead.
  const kept: Record<string, string> = snapshot.length + rest > DELETED_MAIN_LIMIT ? { asset: keepComponentCopy(snapshot, component.name) } : { nodes: snapshot };
  return {
    componentId: component.id,
    name: component.name,
    ...kept,
    overrides,
    propValues,
  };
}

/** What a frame that was an instance of a deleted component keeps of it; null for any other layer. */
export function deletedMainOf(doc: Document, id: NodeId): DeletedMain | null {
  const node = doc.nodes[id];
  if (!isFrame(node) || node.kind !== 'FRAME') return null;
  const data = node.pluginData?.[DELETED_MAIN_KEY];
  if (!data || typeof data.componentId !== 'string') return null;
  const asset = typeof data.asset === 'string' && HASH.test(data.asset) ? data.asset : undefined;
  if (typeof data.nodes !== 'string' && !asset) return null;
  try {
    // A copy kept as an asset has its layers once it has been read back (componentCopyText).
    const nodes = typeof data.nodes === 'string' ? parseComponentCopy(data.nodes) : (parseComponentCopy(componentCopyText(asset as string)) ?? []);
    if (nodes === null) return null;
    const overrides = JSON.parse(data.overrides ?? '{}') as unknown;
    const propValues = JSON.parse(data.propValues ?? '{}') as unknown;
    return {
      componentId: data.componentId,
      name: typeof data.name === 'string' ? data.name : 'Component',
      ...(asset ? { asset } : {}),
      nodes,
      overrides: typeof overrides === 'object' && overrides !== null && !Array.isArray(overrides) ? (overrides as InstanceOverrides) : {},
      propValues: typeof propValues === 'object' && propValues !== null && !Array.isArray(propValues) ? (propValues as Record<string, boolean | string>) : {},
    };
  } catch {
    return null;
  }
}

/** Whether "Restore component" can act on a layer: a frame that was an instance of a component that is still gone. */
export function canRestoreComponent(doc: Document, id: NodeId): boolean {
  const info = deletedMainOf(doc, id);
  return info !== null && doc.nodes[info.componentId] === undefined;
}

/** The asset a frame's copy of its deleted component must be read back from before it can be restored; null when nothing is to be read. */
export function componentCopyNeeded(doc: Document, id: NodeId): string | null {
  const info = deletedMainOf(doc, id);
  return info?.asset && info.nodes.length === 0 ? info.asset : null;
}

function withoutMark(node: FrameNode): FrameNode {
  const pluginData = { ...node.pluginData };
  delete pluginData[DELETED_MAIN_KEY];
  const out: FrameNode = { ...node };
  if (Object.keys(pluginData).length > 0) out.pluginData = pluginData;
  else delete out.pluginData;
  return out;
}

/**
 * Restores the deleted main component of a frame that was its instance, and
 * makes every frame that was an instance of it one again. Returns the new
 * document and the component's ID, or null when there is nothing to restore.
 */
export function restoreComponent(doc: Document, frameId: NodeId): { doc: Document; id: NodeId } | null {
  const info = deletedMainOf(doc, frameId);
  if (!info || info.nodes.length === 0 || doc.nodes[info.componentId] !== undefined) return null;
  const pageId = getPageIdOf(doc, frameId);
  if (!pageId) return null;
  return restoreDeleted(doc, info, { frameId, pageId });
}

/**
 * Puts a deleted component back (its old parent, else beside `frameId` on
 * `pageId`, else at its old place on `pageId`) and makes every frame that was
 * an instance of it one again. Used by `restoreComponent` and by the deleted
 * components list (deletedComponents.ts).
 */
export function restoreDeleted(doc: Document, info: DeletedMain, anchor: { frameId?: NodeId; pageId: NodeId }): { doc: Document; id: NodeId } | null {
  const frameId = anchor.frameId;
  if (info.nodes.length === 0 || doc.nodes[info.componentId] !== undefined) return null;
  const rootRaw = info.nodes.find((node) => node && (node as { id?: unknown }).id === info.componentId) as (DesignNode & { parentId: NodeId; x: number; y: number }) | undefined;
  if (!rootRaw) return null;

  // Where it goes: its old parent if that is still there, else the frame's page, beside the frame.
  const oldParent = doc.nodes[rootRaw.parentId];
  const pageId = anchor.pageId;
  const parentId = oldParent && (isPage(oldParent) || isFrame(oldParent)) ? rootRaw.parentId : pageId;
  if (!parentId || !doc.nodes[parentId]) return null;
  const { keys } = insertionKeys(doc, parentId, getChildIds(doc, parentId).length, 1);
  const at = parentId === rootRaw.parentId || !frameId || !doc.nodes[frameId] ? { x: rootRaw.x, y: rootRaw.y } : (() => {
    const box = getWorldBounds(doc, frameId);
    return { x: box.x + box.width + 40, y: box.y };
  })();

  // Checked like a file that is opened: what was kept in a file is taken on no more trust than the file.
  const scratchPage = { ...createPage('Restore', 'a0'), id: '__restore_page__' };
  const raw: Record<string, unknown> = { [scratchPage.id]: scratchPage };
  for (const node of info.nodes) {
    const id = (node as { id?: unknown }).id;
    if (typeof id !== 'string' || doc.nodes[id]) continue;
    raw[id] = id === info.componentId ? { ...node, parentId: scratchPage.id, order: keys[0], x: at.x, y: at.y } : node;
  }
  const clean = repairDocument({ id: doc.id, name: doc.name, nodes: raw, assets: doc.assets, styles: doc.styles, variables: doc.variables, variableCollections: doc.variableCollections }).doc;
  const root = clean.nodes[info.componentId];
  if (!isComponent(root)) return null;
  const changes: Record<NodeId, DesignNode> = {};
  for (const id of [info.componentId, ...getDescendantIds(clean, info.componentId)]) {
    const node = clean.nodes[id] as DesignNode;
    changes[id] = id === info.componentId ? ({ ...node, parentId } as DesignNode) : node;
  }
  const sources = Object.keys(changes).filter((id) => id !== info.componentId);

  // Every frame that was an instance of it is one again.
  for (const id in doc.nodes) {
    const former = deletedMainOf(doc, id);
    if (!former || former.componentId !== info.componentId) continue;
    const node = doc.nodes[id] as FrameNode;
    changes[id] = { ...withoutMark(node), kind: 'INSTANCE', componentId: info.componentId, overrides: former.overrides, propValues: former.propValues };
    const inside = new Set(getDescendantIds(doc, id));
    for (const sourceId of sources) {
      const mirror = mirrorId(id, sourceId);
      const layer = doc.nodes[mirror];
      if (isLayer(layer) && inside.has(mirror) && layer.sourceId === null) changes[mirror] = { ...layer, sourceId } as DesignNode;
    }
  }
  const frame = frameId ? doc.nodes[frameId] : undefined;
  if (frameId && isFrame(frame) && !changes[frameId]) changes[frameId] = { ...withoutMark(frame), kind: 'INSTANCE', componentId: info.componentId, overrides: info.overrides, propValues: info.propValues };
  // It is no longer a deleted component: its entry in the deleted components list goes.
  for (const id in doc.nodes) {
    const page = doc.nodes[id];
    if (isPage(page) && page.deletedComponents?.some((entry) => entry.id === info.componentId)) {
      const rest = page.deletedComponents.filter((entry) => entry.id !== info.componentId);
      const next = { ...page };
      if (rest.length > 0) next.deletedComponents = rest;
      else delete next.deletedComponents;
      changes[id] = next;
    }
  }
  return { doc: setNodes(doc, changes), id: info.componentId };
}
