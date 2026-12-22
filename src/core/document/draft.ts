import { carryIndexes } from '../scene/spatial';
import { amendStructure, shareStructure } from '../scene/tree';
import { beginDraft, carryOrder, changesInside, copyNodes, endDraft, forgetOrder, isLayered, recordChange } from './changes';
import { patched } from './mutate';
import type { DesignNode, Document, NodeId, NodePatch } from './schema';

/**
 * A document being changed many times over by one pass. `setNodes` copies the
 * map of all nodes each time, which in a file with 200,000 layers takes longer
 * than the change; here it is copied once, for the first change, and then
 * changed in place. So `doc` is for the pass alone: what it reads now is gone
 * after the next `set`, and questions that are answered from version to version
 * (changedIds, factsOf, nodesThat) take long on it. `done` gives the document to hand on, the very
 * one it began with when nothing is different in the end.
 */
export class Draft {
  /** The document as it is now. */
  doc: Document;
  private nodes: Record<NodeId, DesignNode> | null = null;
  private readonly touched = new Set<NodeId>();
  /** The nodes that are in the map at its end because of this draft, and those that left the place they had. */
  private readonly added = new Set<NodeId>();
  private readonly removed = new Set<NodeId>();

  constructor(private readonly start: Document) {
    this.doc = start;
  }

  /** Adds, replaces (`node`) or removes (`null`) whole nodes. */
  set(changes: Readonly<Record<NodeId, DesignNode | null>>): void {
    const before = new Map<NodeId, DesignNode | undefined>();
    let structural = false;
    for (const id in changes) {
      const value = changes[id] as DesignNode | null;
      const prev = this.doc.nodes[id];
      if (value === null ? prev === undefined : value === prev) continue;
      if (!this.nodes) {
        const copy = copyNodes(this.start.nodes);
        shareStructure(this.start.nodes, copy);
        beginDraft(copy, this.start.nodes);
        this.nodes = copy;
        this.doc = { ...this.start, nodes: copy };
      }
      before.set(id, prev);
      this.touched.add(id);
      if (value === null) {
        if (isLayered(this.nodes)) this.nodes = this.whole(this.nodes);
        delete this.nodes[id];
        if (!this.added.delete(id)) this.removed.add(id);
      } else {
        this.nodes[id] = value;
        if (!prev) this.added.add(id);
      }
      if (!prev || !value || prev.parentId !== value.parentId || prev.order !== value.order) structural = true;
    }
    if (!this.nodes || !structural) return;
    forgetOrder(this.nodes);
    amendStructure(this.start.nodes, this.nodes, before);
  }

  /** The same nodes in a map that can be deleted from. */
  private whole(nodes: Record<NodeId, DesignNode>): Record<NodeId, DesignNode> {
    const copy = copyNodes(nodes, true);
    shareStructure(nodes, copy);
    endDraft(nodes);
    beginDraft(copy, this.start.nodes);
    this.doc = { ...this.doc, nodes: copy };
    return copy;
  }

  /** Merges property patches into existing nodes, as `patchNodes` does. Returns the ids of those that changed. */
  patch(patches: Readonly<Record<NodeId, NodePatch>>): NodeId[] {
    const changes = patched(this.doc, patches);
    this.set(changes);
    return Object.keys(changes);
  }

  done(): Document {
    if (!this.nodes) return this.start;
    const ids: NodeId[] = [];
    const deep: NodeId[] = [];
    const left: NodeId[] = [];
    for (const id of this.touched) {
      const prev = this.start.nodes[id];
      const value = this.nodes[id];
      if (prev === value) continue;
      ids.push(id);
      if (!prev || !value || changesInside(prev, value)) deep.push(id);
      if (prev && prev.parentId !== null && prev.parentId !== value?.parentId) left.push(prev.parentId);
    }
    if (ids.length === 0) return this.start;
    endDraft(this.nodes);
    recordChange(this.start.nodes, this.nodes, ids, deep, left);
    carryOrder(this.start.nodes, this.nodes, [...this.added], [...this.removed]);
    carryIndexes(this.start.nodes, this.nodes, ids);
    return this.doc;
  }
}
