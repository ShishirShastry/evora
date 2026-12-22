import { changedIdsInOrder } from '../document/changes';
import { setNodes } from '../document/mutate';
import { isLayer, isPage, type DeletedComponentRecord, type DesignNode, type Document, type NodeId, type PageNode } from '../document/schema';
import { DELETED_COMPONENTS_MAX, DELETED_MAIN_LIMIT } from '../document/validate';
import { getAncestorIds, getDescendantIds, getPageIdOf, getPages } from '../scene/tree';
import { componentCopyText, keepComponentCopy } from './componentCopies';
import { isComponent } from './instances';
import { DELETED_MAIN_KEY, parseComponentCopy, restoreDeleted } from './restore';

/**
 * The deleted components list: every main component deleted in an edit is
 * kept on its page (`PageNode.deletedComponents`, newest first), so that
 * "Restore component" can bring it back even when every instance of it was
 * deleted too. A copy larger than `INLINE_COPY_LIMIT`, or one that would
 * take the page past its budget, is kept as a compressed asset
 * (componentCopies.ts). Restoring it (`restoreDeletedComponent`) does what
 * restoring from a former instance does: the component goes back to its old
 * parent (or its page), and frames that were its instances are instances again.
 */

/** A copy up to this size is kept on the page as text; a larger one as an asset. */
export const INLINE_COPY_LIMIT = 200_000;

/** An entry of the list, with the page it is on. */
export interface DeletedComponentEntry extends DeletedComponentRecord {
  pageId: NodeId;
}

/**
 * Records the main components an edit deleted (from `since` to `doc`) in the
 * list of their page (or the first page, when theirs went too). Components
 * inside a deleted component come back with it and are not listed on their
 * own; components on a library's page are not listed (the library has them).
 */
export function recordDeletedComponents(since: Document, doc: Document, now = new Date()): Document {
  const gone: NodeId[] = [];
  for (const id of changedIdsInOrder(since.nodes, doc.nodes)) if (doc.nodes[id] === undefined && isComponent(since.nodes[id])) gone.push(id);
  if (gone.length === 0) return doc;
  const goneSet = new Set(gone);
  const lists = new Map<NodeId, DeletedComponentRecord[]>();
  for (const id of gone) {
    if (getAncestorIds(since, id).some((ancestor) => goneSet.has(ancestor))) continue;
    const pageId = getPageIdOf(since, id);
    const page = pageId ? since.nodes[pageId] : undefined;
    if (isPage(page) && page.library) continue;
    const target = pageId && isPage(doc.nodes[pageId]) ? pageId : getPages(doc)[0]?.id;
    if (!target) continue;
    const component = since.nodes[id] as DesignNode;
    const nodes = [component, ...getDescendantIds(since, id).map((child) => since.nodes[child]).filter((node): node is DesignNode => isLayer(node))];
    const text = JSON.stringify(nodes);
    const entry: DeletedComponentRecord = { id, name: component.name, deletedAt: now.toISOString(), ...(text.length > INLINE_COPY_LIMIT ? { asset: keepComponentCopy(text, component.name) } : { nodes: text }) };
    const list = lists.get(target) ?? [...((doc.nodes[target] as PageNode).deletedComponents ?? [])];
    lists.set(target, [entry, ...list.filter((item) => item.id !== id)]);
  }
  if (lists.size === 0) return doc;
  const changes: Record<NodeId, DesignNode> = {};
  for (const [pageId, list] of lists) {
    // The newest first, as many as are kept; older copies past the page's budget become assets.
    let size = 0;
    const kept = list.slice(0, DELETED_COMPONENTS_MAX).map((entry) => {
      if (!entry.nodes) return entry;
      if (size + entry.nodes.length <= DELETED_MAIN_LIMIT) {
        size += entry.nodes.length;
        return entry;
      }
      const { nodes, ...rest } = entry;
      return { ...rest, asset: keepComponentCopy(nodes, entry.name) };
    });
    changes[pageId] = { ...(doc.nodes[pageId] as PageNode), deletedComponents: kept };
  }
  return setNodes(doc, changes);
}

/** The deleted components that are still gone, newest first, with their pages. */
export function listDeletedComponents(doc: Document): DeletedComponentEntry[] {
  const out: DeletedComponentEntry[] = [];
  for (const page of getPages(doc)) {
    if (!isPage(page)) continue;
    for (const entry of page.deletedComponents ?? []) if (doc.nodes[entry.id] === undefined) out.push({ ...entry, pageId: page.id });
  }
  return out.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : a.deletedAt > b.deletedAt ? -1 : 0));
}

/** The entry of a deleted component in the list, while it is still gone. */
export function deletedComponentEntry(doc: Document, componentId: NodeId): DeletedComponentEntry | null {
  return listDeletedComponents(doc).find((entry) => entry.id === componentId) ?? null;
}

/** The asset a listed component's copy must be read back from before it can be restored; null when nothing is to be read. */
export function deletedComponentCopyNeeded(doc: Document, componentId: NodeId): string | null {
  const entry = deletedComponentEntry(doc, componentId);
  return entry?.asset && componentCopyText(entry.asset) === undefined ? entry.asset : null;
}

/** How many frames in the document were instances of a deleted component (and keep a copy of it). */
export function formerInstanceCount(doc: Document, componentId: NodeId): number {
  let count = 0;
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (isLayer(node) && node.pluginData?.[DELETED_MAIN_KEY]?.componentId === componentId) count++;
  }
  return count;
}

/** Restores a component from the deleted components list; null when it is not listed, is back already, or its copy has not been read back. */
export function restoreDeletedComponent(doc: Document, componentId: NodeId): { doc: Document; id: NodeId } | null {
  const entry = deletedComponentEntry(doc, componentId);
  if (!entry) return null;
  const nodes = parseComponentCopy(entry.nodes ?? (entry.asset ? componentCopyText(entry.asset) : undefined));
  if (!nodes) return null;
  return restoreDeleted(doc, { componentId, name: entry.name, nodes, overrides: {}, propValues: {} }, { pageId: entry.pageId });
}
