import { carryIndexes } from '../scene/spatial';
import { shareStructure, updateStructure } from '../scene/tree';
import { carryOrder, changesInside, copyNodes, overLayers, recordChange, wholeOf } from './changes';
import type { DesignNode, Document, NodeId, NodePatch } from './schema';

/**
 * The two primitives every document change goes through. Both return a new
 * document that shares all untouched nodes with the old one, or the same
 * document when nothing actually changed.
 */

/** Adds, replaces (`node`) or removes (`null`) whole nodes. */
export function setNodes(doc: Document, changes: Readonly<Record<NodeId, DesignNode | null>>): Document {
  // Nothing is copied unless something changes: copying a large document's map is what costs, and many calls change nothing.
  let any = false;
  let removes = false;
  for (const id in changes) {
    const value = changes[id] as DesignNode | null;
    if (value === null ? doc.nodes[id] !== undefined : value !== doc.nodes[id]) {
      any = true;
      if (value === null) removes = true;
    }
  }
  if (!any) return doc;
  let changed = false;
  let structural = false;
  const added: NodeId[] = [];
  const removed: NodeId[] = [];
  const touched: NodeId[] = [];
  const deep: NodeId[] = [];
  const left: NodeId[] = [];
  const next: Record<NodeId, DesignNode> = copyNodes(doc.nodes, removes);
  for (const id in changes) {
    const value = changes[id] as DesignNode | null;
    const prev = doc.nodes[id];
    if (value === null) {
      if (prev) {
        delete next[id];
        changed = true;
        structural = true;
        removed.push(id);
        touched.push(id);
        deep.push(id);
        if (prev.parentId !== null) left.push(prev.parentId);
      }
      continue;
    }
    if (value === prev) continue;
    if (!prev || prev.parentId !== value.parentId || prev.order !== value.order) structural = true;
    if (!prev) added.push(id);
    if (!prev || changesInside(prev, value)) deep.push(id);
    if (prev && prev.parentId !== null && prev.parentId !== value.parentId) left.push(prev.parentId);
    next[id] = value;
    touched.push(id);
    changed = true;
  }
  if (!changed) return doc;
  recordChange(doc.nodes, next, touched, deep, left);
  carryOrder(doc.nodes, next, added, removed);
  if (structural) updateStructure(doc.nodes, next, touched);
  else {
    shareStructure(doc.nodes, next);
    carryIndexes(doc.nodes, next, touched);
  }
  return { ...doc, nodes: next };
}

/**
 * Runs a pass that takes a document through many versions, of which only the last is kept: those between are laid over
 * the document it began with instead of copying the map of all nodes each time (see `overLayers`).
 */
export function throughVersions(pass: () => Document): Document {
  const doc = overLayers(pass);
  const nodes = wholeOf(doc.nodes);
  if (nodes === doc.nodes) return doc;
  shareStructure(doc.nodes, nodes);
  carryIndexes(doc.nodes, nodes, []);
  return { ...doc, nodes };
}

/** Merges property patches into existing nodes. Unknown IDs are ignored. */
export function patchNodes(doc: Document, patches: Readonly<Record<NodeId, NodePatch>>): Document {
  return setNodes(doc, patched(doc, patches));
}

/** The nodes that patches make different, as they are with them. */
export function patched(doc: Document, patches: Readonly<Record<NodeId, NodePatch>>): Record<NodeId, DesignNode> {
  const changes: Record<NodeId, DesignNode> = {};
  for (const id in patches) {
    const node = doc.nodes[id];
    if (!node) continue;
    const patch = patches[id] as Record<string, unknown>;
    const current = node as unknown as Record<string, unknown>;
    let differs = false;
    for (const key in patch) {
      if (!Object.is(current[key], patch[key])) {
        differs = true;
        break;
      }
    }
    if (differs) changes[id] = { ...node, ...patch } as DesignNode;
  }
  return changes;
}

type TableName = 'styles' | 'variables' | 'variableCollections';

/**
 * Adds, replaces (an entry) or removes (`null`) entries of one of the
 * document's tables of styles, variables or variable collections. Returns
 * the same document when nothing changed.
 */
export function setTable<K extends TableName>(doc: Document, table: K, changes: Readonly<Record<string, Document[K][string] | null>>): Document {
  const next: Record<string, Document[K][string]> = { ...(doc[table] as Record<string, Document[K][string]>) };
  let changed = false;
  for (const id in changes) {
    const value = changes[id] as Document[K][string] | null;
    if (value === null) {
      if (id in next) {
        delete next[id];
        changed = true;
      }
    } else if (JSON.stringify(next[id]) !== JSON.stringify(value)) {
      next[id] = value;
      changed = true;
    }
  }
  return changed ? { ...doc, [table]: next } : doc;
}

export function patchNode(doc: Document, id: NodeId, patch: NodePatch): Document {
  return patchNodes(doc, { [id]: patch });
}
