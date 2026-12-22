import type { DesignNode, NodeId, NodeMap } from './schema';

/**
 * What changed from one version of a document to another, without comparing
 * every layer of the two.
 *
 * Every change to a document makes a new map of its nodes (`setNodes`). Each
 * map remembers the one it was made from and which nodes differ, so what
 * differs between any two versions is found by walking from both to the
 * version they have in common. In a file with 90,000 layers that is a few
 * steps instead of 90,000 comparisons, several times for each edit. Maps with
 * no such history (a file just opened, one built by hand) are compared in
 * full, so the answer is always the same as a full comparison gives.
 *
 * It also remembers work that was found to be done for a version (`settle`),
 * so that a pass over the document that has to hold after every edit only
 * looks at what changed since it last held.
 */
interface Version {
  /** The version this one was made from; null for the first, and where a long history is cut off. */
  parent: Version | null;
  /** How many changes lie between this version and the first. */
  step: number;
  /** The nodes added, replaced or removed. */
  ids: readonly NodeId[];
  /** Those among them whose change can matter to everything inside them: added, removed, moved to another parent, or of another kind or mode. */
  deep: readonly NodeId[];
  /** Where removed nodes were, and where moved ones came from. */
  left: readonly NodeId[];
  /** What was settled when this version was made. */
  settled: Map<string, Settled> | null;
  /** Shared by all versions of one document. */
  family: Family;
}

interface Settled {
  /** The pass was run on this version and led to the one that holds the mark. */
  from: Version;
  /** What the outcome depended on beside the nodes. */
  basis: readonly unknown[];
  /** Nodes the pass changes every time, and another changes back (see `settle`). */
  resting: readonly NodeId[];
}

/** Things kept for all versions of a document together (see `familyOf`). */
export interface Family {
  /** The facts kept about the nodes, brought from version to version (scene/facts.ts). */
  facts?: unknown;
}

const versions = new WeakMap<NodeMap, Version>();

/** A history is cut off once it is this long, so that old versions do not pile up. */
const KEPT = 256;

/**
 * Maps being changed in place (document/draft.ts). They are no version of anything yet, so nothing is remembered about
 * them: a question about one is worked out from the whole of it, each time.
 */
const drafts = new WeakMap<NodeMap, NodeMap>();

export function beginDraft(nodes: NodeMap, start: NodeMap): void {
  drafts.set(nodes, start);
}

/** The map a draft was begun from; for any other map, itself. */
export function startOf(nodes: NodeMap): NodeMap {
  return drafts.get(nodes) ?? nodes;
}

export function endDraft(nodes: NodeMap): void {
  drafts.delete(nodes);
}

function versionOf(nodes: NodeMap): Version {
  let version = versions.get(nodes);
  if (!version) {
    version = { parent: null, step: 0, ids: [], deep: [], left: [], settled: null, family: {} };
    if (!drafts.has(nodes)) versions.set(nodes, version);
  }
  return version;
}

/** Remembers that `next` was made from `prev`. Called by the mutation primitives, once for each new map. */
export function recordChange(prev: NodeMap, next: NodeMap, ids: readonly NodeId[], deep: readonly NodeId[], left: readonly NodeId[]): void {
  const parent = versionOf(prev);
  const version: Version = { parent, step: parent.step + 1, ids, deep, left, settled: null, family: parent.family };
  versions.set(next, version);
  if (version.step % KEPT !== 0) return;
  let last: Version = version;
  for (let i = 0; i < KEPT && last.parent; i++) last = last.parent;
  last.parent = null;
}

/** Whether a change to a node can matter to everything inside it: what is in it takes its modes, and is in an instance, or not, because of it. */
export function changesInside(before: DesignNode, after: DesignNode): boolean {
  return (
    before.parentId !== after.parentId ||
    before.type !== after.type ||
    before.variableModes !== after.variableModes ||
    (before.type === 'FRAME' && after.type === 'FRAME' && (before.kind !== after.kind || before.componentId !== after.componentId))
  );
}

/** What all versions of the document these nodes belong to share. */
export function familyOf(nodes: NodeMap): Family {
  return versionOf(nodes).family;
}

/** The nodes added, changed or removed between two versions, each once, in no particular order. */
export function changedIds(before: NodeMap, after: NodeMap): NodeId[] {
  if (before === after) return [];
  let a = versions.get(before) ?? null;
  let b = versions.get(after) ?? null;
  if (a && b && a.family === b.family) {
    const seen = new Set<NodeId>();
    while (a && b && a !== b) {
      if (a.step >= b.step) {
        for (const id of a.ids) seen.add(id);
        a = a.parent;
      } else {
        for (const id of b.ids) seen.add(id);
        b = b.parent;
      }
    }
    if (a && a === b) {
      const out: NodeId[] = [];
      for (const id of seen) if (before[id] !== after[id]) out.push(id);
      return out;
    }
  }
  const out: NodeId[] = [];
  for (const id of idsOf(after)) if (before[id] !== after[id]) out.push(id);
  for (const id of idsOf(before)) if (!(id in after)) out.push(id);
  return out;
}

/** The IDs of a map in the order in which walking it meets them, kept because listing a large map's keys takes long. */
const orders = new WeakMap<NodeMap, readonly NodeId[]>();
/** For such a list, the place of each ID in it. */
const places = new WeakMap<readonly NodeId[], ReadonlyMap<NodeId, number>>();

/** Every node's ID, in the order in which `for (const id in nodes)` meets them. */
export function idsOf(nodes: NodeMap): readonly NodeId[] {
  let known = orders.get(nodes);
  if (!known) {
    known = Object.keys(nodes);
    orders.set(nodes, known);
  }
  return known;
}

/** From this many nodes, a map is copied faster by its known list of IDs than by spreading it. */
const LARGE = 1000;

/** A copy of a map to change, with the nodes in the same order. */
export function copyNodes(nodes: NodeMap): Record<NodeId, DesignNode> {
  const ids = idsOf(nodes);
  if (ids.length < LARGE) return { ...nodes };
  const copy: Record<NodeId, DesignNode> = {};
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i] as NodeId;
    copy[id] = nodes[id] as DesignNode;
  }
  return copy;
}

/** An object puts keys like these before all others, whenever they were added. */
const NUMBER_LIKE = /^\d+$/;

/** Carries the list of IDs over a change that added and removed these nodes. Called by the mutation primitives. */
export function carryOrder(prev: NodeMap, next: NodeMap, added: readonly NodeId[], removed: readonly NodeId[]): void {
  const known = orders.get(prev);
  if (!known) return;
  if (added.length === 0 && removed.length === 0) {
    orders.set(next, known);
    return;
  }
  if (added.some((id) => NUMBER_LIKE.test(id))) return;
  const gone = new Set(removed);
  orders.set(next, [...(gone.size > 0 ? known.filter((id) => !gone.has(id)) : known), ...added]);
}

/** Forgets the list of a map that was changed in place (document/draft.ts). */
export function forgetOrder(nodes: NodeMap): void {
  orders.delete(nodes);
}

function placesOf(nodes: NodeMap): ReadonlyMap<NodeId, number> {
  const ids = idsOf(nodes);
  let known = places.get(ids);
  if (!known) {
    known = new Map(ids.map((id, place) => [id, place]));
    places.set(ids, known);
  }
  return known;
}

/** Nodes of a map in the order in which walking it meets them. */
export function inOrderOf(nodes: NodeMap, ids: NodeId[]): NodeId[] {
  if (ids.length < 2) return ids;
  const at = placesOf(nodes);
  return ids.sort((x, y) => (at.get(x) as number) - (at.get(y) as number));
}

/**
 * `changedIds` in the order a full comparison meets them: the nodes of
 * `after` in their order, then the removed ones in the order of `before`.
 * For passes whose outcome depends on which change is looked at first.
 */
export function changedIdsInOrder(before: NodeMap, after: NodeMap): NodeId[] {
  const ids = changedIds(before, after);
  if (ids.length < 2) return ids;
  const kept = ids.filter((id) => id in after);
  const gone = ids.filter((id) => !(id in after));
  return [...inOrderOf(after, kept), ...inOrderOf(before, gone)];
}

/** What changed since a pass last held (`since`). The same node can be in a list more than once. */
export interface Touched {
  ids: NodeId[];
  deep: NodeId[];
  left: NodeId[];
  /** The nodes that were said to be at rest when the pass was settled. */
  resting: readonly NodeId[];
}

/**
 * Remembers that a pass was run on `from` and gave `to` (the same nodes when
 * it had nothing to do): on any later version it has nothing to do either for
 * a layer when nothing the outcome for that layer depends on changed after
 * `from`. `basis` is what else the outcome depended on.
 *
 * `resting` are nodes for which that is not so: the pass would change them,
 * and what follows it would change them back. The pass may leave them alone
 * for as long as nothing round them changes, and has to look at them when
 * something does.
 */
export function settle(pass: string, from: NodeMap, to: NodeMap, basis: readonly unknown[] = [], resting: readonly NodeId[] = []): void {
  const at = versionOf(from);
  const version = versionOf(to);
  if (at.family !== version.family) return;
  (version.settled ??= new Map()).set(pass, { from: at, basis, resting });
}

/** Everything that changed since a pass was last settled on the same basis, or null when it has to look at the whole document. */
export function touchedSince(pass: string, nodes: NodeMap, basis: readonly unknown[] = []): Touched | null {
  const touched: Touched = { ids: [], deep: [], left: [], resting: [] };
  let end: Version | null = null;
  for (let version: Version | null = versions.get(nodes) ?? null; version; version = version.parent) {
    if (version === end) return touched;
    if (!end) {
      const mark: Settled | undefined = version.settled?.get(pass);
      if (mark && mark.basis.length === basis.length && mark.basis.every((value, i) => value === basis[i])) {
        end = mark.from;
        touched.resting = mark.resting;
        if (version === end) return touched;
      }
    }
    for (const id of version.ids) touched.ids.push(id);
    for (const id of version.deep) touched.deep.push(id);
    for (const id of version.left) touched.left.push(id);
  }
  return null;
}
