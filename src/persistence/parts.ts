import { changedIds, idsOf, sha256Hex, type DesignNode, type Document, type NodeId, type NodeMap } from '../core';

/**
 * Large documents are kept in parts. A browser refuses to store a value of
 * more than about 127 MB, which a file with 200,000 layers is well over, and
 * writing all of such a file after each edit takes seconds. The layers are
 * cut into runs of a few thousand, in the order they have in the document,
 * so that putting the parts together gives the same document; an edit then
 * writes only the parts with a layer that changed.
 *
 * In the store, the document itself has its own key and no layers, and its
 * parts are beside it under `[key, 0]`, `[key, 1]` and so on.
 */

/** From this many nodes on, a document is kept in parts. */
export const LARGE_DOCUMENT = 20_000;
/** How many nodes are put in a part. A part that new layers go to may grow to twice that. */
export const PART_NODES = 4000;

export const isLargeDocument = (doc: Document): boolean => idsOf(doc.nodes).length >= LARGE_DOCUMENT;

export const partKey = (key: string, index: number): IDBValidKey => [key, index];

/** The keys of all parts of a document. */
export const partKeys = (key: string): IDBKeyRange => IDBKeyRange.bound([key], [key, []]);

/** Which nodes are in which part. Never changed once made: `movedTo` makes the next one. */
export interface Partition {
  /** The nodes as they were stored. */
  nodes: NodeMap;
  members: readonly ReadonlySet<NodeId>[];
  partOf: ReadonlyMap<NodeId, number>;
}

function partitionOf(nodes: NodeMap, members: readonly ReadonlySet<NodeId>[]): Partition {
  const partOf = new Map<NodeId, number>();
  members.forEach((ids, index) => {
    for (const id of ids) partOf.set(id, index);
  });
  return { nodes, members, partOf };
}

/** A document's nodes cut into parts from scratch. */
export function partition(nodes: NodeMap, size = PART_NODES): Partition {
  const ids = idsOf(nodes);
  const members: Set<NodeId>[] = [];
  for (let at = 0; at < ids.length; at += size) members.push(new Set(ids.slice(at, at + size)));
  return partitionOf(nodes, members);
}

/** The parts read back from a store, as one map and with where each node was. */
export function joined(parts: readonly NodeMap[]): Partition {
  const nodes: Record<NodeId, DesignNode> = {};
  for (const part of parts) for (const id in part) nodes[id] = part[id] as DesignNode;
  return partitionOf(nodes, parts.map((part) => new Set(Object.keys(part))));
}

/** The nodes of one part. */
export function nodesOfPart({ nodes, members }: Partition, index: number): NodeMap {
  const out: Record<NodeId, DesignNode> = {};
  for (const id of members[index] ?? []) out[id] = nodes[id] as DesignNode;
  return out;
}

/** The parts of a later version of the same document, and which of them have to be written again. */
export function movedTo(held: Partition, nodes: NodeMap, size = PART_NODES): { next: Partition; dirty: number[] } {
  const members = [...held.members];
  /** Where each node is: a copy only once one is added or removed, since it is as large as the document. */
  let partOf = held.partOf;
  let own: Map<NodeId, number> | null = null;
  const partsChanged = (): Map<NodeId, number> => (partOf = own ??= new Map(held.partOf)) as Map<NodeId, number>;
  const dirty = new Set<number>();
  /** A part's nodes, to change: a copy the first time. */
  const open = new Map<number, Set<NodeId>>();
  const opened = (index: number): Set<NodeId> => {
    let ids = open.get(index);
    if (!ids) {
      ids = new Set(members[index]);
      open.set(index, ids);
      members[index] = ids;
    }
    return ids;
  };
  const added = new Set<NodeId>();
  for (const id of changedIds(held.nodes, nodes)) {
    const index = partOf.get(id);
    if (index !== undefined) dirty.add(index);
    if (id in nodes) {
      if (index === undefined) added.add(id);
    } else if (index !== undefined) {
      opened(index).delete(id);
      partsChanged().delete(id);
    }
  }
  if (added.size > 0) {
    // New nodes are at the end of the document, in this order.
    const ids = idsOf(nodes);
    const fresh = ids.slice(-added.size).every((id) => added.has(id)) ? ids.slice(-added.size) : ids.filter((id) => added.has(id));
    for (const id of fresh) {
      let last = members.length - 1;
      if (last < 0 || (members[last] as ReadonlySet<NodeId>).size >= size * 2) {
        members.push(new Set());
        last++;
        open.set(last, members[last] as Set<NodeId>);
      }
      opened(last).add(id);
      partsChanged().set(id, last);
      dirty.add(last);
    }
  }
  return { next: { nodes, members, partOf }, dirty: [...dirty].sort((a, b) => a - b) };
}

/** A document packed for the version history: much smaller, and each part with a sum to compare it by. */
export interface PackedDocument {
  /** The document without its layers. */
  rest: Document;
  sums: string[];
  parts: Uint8Array<ArrayBuffer>[];
}

async function through(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

/** Packs a document a part at a time, so that the page can answer in between. Null when it is `abandoned` meanwhile. */
export async function pack(doc: Document, abandoned: () => boolean = () => false): Promise<PackedDocument | null> {
  const cut = partition(doc.nodes);
  const packed: PackedDocument = { rest: { ...doc, nodes: {} }, sums: [], parts: [] };
  for (let i = 0; i < cut.members.length; i++) {
    if (abandoned()) return null;
    const bytes = new TextEncoder().encode(JSON.stringify(nodesOfPart(cut, i)));
    packed.sums.push(await sha256Hex(bytes));
    packed.parts.push(await through(bytes, new CompressionStream('gzip')));
  }
  return packed;
}

export async function unpack(rest: Document, parts: readonly Uint8Array<ArrayBuffer>[]): Promise<Document> {
  const nodes: Record<NodeId, DesignNode> = {};
  for (const part of parts) Object.assign(nodes, JSON.parse(new TextDecoder().decode(await through(part, new DecompressionStream('gzip')))) as NodeMap);
  return { ...rest, nodes };
}
