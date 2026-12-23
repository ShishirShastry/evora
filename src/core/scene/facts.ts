import { changedIds, familyOf, idsOf, type Family, type Touched } from '../document/changes';
import { isFrame, isLayer, type DesignNode, type Document, type FrameNode, type InstanceOverrides, type NodeId, type NodeMap } from '../document/schema';
import { compareSiblings, getAncestorIds, getChildIds } from './tree';

const isInstance = (node: DesignNode | undefined): node is FrameNode => isFrame(node) && node.kind === 'INSTANCE';

/**
 * What the passes that run after every edit ask about a whole document: is
 * there any instance, any slot, any grid, which instances show a component.
 * It is counted once when a document is first looked at and then carried from
 * version to version by what changed (changes.ts), so an edit in a file with
 * 90,000 layers does not walk them to find out.
 *
 * One set of facts is kept for each document and brought to whichever version
 * is asked about, so it holds only until the next question about another.
 */
export class DocumentFacts {
  /** The version the facts are true of. */
  private nodes: NodeMap = {};
  /** How many nodes there are. */
  size = 0;
  /** How many layers are instances or mirror a component's layer. */
  mirrors = 0;
  /** How many frames have a slot property. */
  slots = 0;
  /** How many frames lay their children out in a grid. */
  grids = 0;
  /** The frames that count their strokes in their layout. */
  readonly strokeFrames = new Set<NodeId>();
  /** The instances that show no component, or one that is not in the document. */
  readonly detached = new Set<NodeId>();
  /** For each ID an instance refers to (its component, what its properties and overrides swap in), the instances that do. */
  private readonly users = new Map<string, Set<NodeId>>();

  /** The instances that refer to a node: as their component, in a property's value or in an override, at any depth. */
  usersOf(id: NodeId): Iterable<NodeId> {
    return this.users.get(id) ?? [];
  }

  bringTo(nodes: NodeMap): void {
    if (this.nodes === nodes) return;
    const before = this.nodes;
    const ids = changedIds(before, nodes);
    for (const id of ids) {
      this.count(id, before[id], -1);
      this.count(id, nodes[id], 1);
    }
    this.nodes = nodes;
    for (const id of ids) {
      this.checkDetached(id);
      if ((before[id] === undefined) !== (nodes[id] === undefined)) for (const user of this.usersOf(id)) this.checkDetached(user);
    }
  }

  /** `bringTo` for facts that know nothing yet, pausing now and then. They answer nothing until it is done. */
  *readAll(nodes: NodeMap): Generator<void, void> {
    let read = 0;
    for (const id of idsOf(nodes)) {
      this.count(id, nodes[id], 1);
      if (++read % STEP === 0) yield;
    }
    this.nodes = nodes;
    for (const id of idsOf(nodes)) {
      this.checkDetached(id);
      if (++read % STEP === 0) yield;
    }
  }

  private checkDetached(id: NodeId): void {
    const node = this.nodes[id];
    if (isInstance(node) && (node.componentId === null || !this.nodes[node.componentId])) this.detached.add(id);
    else this.detached.delete(id);
  }

  private count(id: NodeId, node: DesignNode | undefined, by: 1 | -1): void {
    if (node) this.size += by;
    if (!isLayer(node)) return;
    if (node.sourceId !== null || isInstance(node)) this.mirrors += by;
    if (!isFrame(node)) return;
    if (node.componentProps.some((prop) => prop.type === 'SLOT')) this.slots += by;
    if (node.layoutMode === 'GRID') this.grids += by;
    if (node.strokesIncludedInLayout) {
      if (by === 1) this.strokeFrames.add(id);
      else this.strokeFrames.delete(id);
    }
    if (!isInstance(node)) return;
    for (const target of referencesOf(node)) {
      let set = this.users.get(target);
      if (by === 1) {
        if (!set) this.users.set(target, (set = new Set()));
        set.add(id);
      } else if (set) {
        set.delete(id);
        if (set.size === 0) this.users.delete(target);
      }
    }
  }
}

/** How deep overrides inside overrides are followed. */
const DEEPEST = 12;

/** Everything an instance refers to that may be a component: any text among its values may be the ID of one. */
export function referencesOf(instance: FrameNode): Set<string> {
  const out = new Set<string>();
  const add = (value: unknown): void => {
    if (typeof value === 'string') out.add(value);
  };
  add(instance.componentId);
  for (const key in instance.propValues) add(instance.propValues[key]);
  const within = (overrides: InstanceOverrides | undefined, level: number): void => {
    if (!overrides || level > DEEPEST) return;
    for (const key in overrides) {
      const props = overrides[key] as Record<string, unknown>;
      add(props.componentId);
      const values = (props.propValues as Record<string, unknown> | undefined) ?? {};
      for (const prop in values) add(values[prop]);
      within(props.overrides as InstanceOverrides | undefined, level + 1);
    }
  };
  within(instance.overrides, 0);
  return out;
}

/** The facts about a version of a document. Ask what is needed at once: they are brought to another version when that is asked about. */
export function factsOf(nodes: NodeMap): DocumentFacts {
  const family = familyOf(nodes);
  const facts = (family.facts ??= new DocumentFacts()) as DocumentFacts;
  facts.bringTo(nodes);
  return facts;
}

/** How many nodes are looked at between two pauses of what is done ahead of the first edit (layout/ahead.ts). */
const STEP = 1000;

/** Works out the facts about a document that nobody asked about yet, pausing now and then. */
export function* factsAhead(nodes: NodeMap): Generator<void, void> {
  const family = familyOf(nodes);
  if (family.facts) return;
  const facts = new DocumentFacts();
  yield* facts.readAll(nodes);
  family.facts ??= facts;
}

/** What changed or was still to be changed, and everything inside a node whose change can matter to what is in it (`Touched.deep`). */
export function withInside(doc: Document, touched: Touched): Set<NodeId> {
  const out = new Set([...touched.ids, ...touched.owed]);
  const walked = new Set<NodeId>();
  const stack = [...touched.deep];
  while (stack.length > 0) {
    const id = stack.pop() as NodeId;
    if (walked.has(id)) continue;
    walked.add(id);
    out.add(id);
    for (const childId of getChildIds(doc, id)) stack.push(childId);
  }
  return out;
}

/** A question for `nodesThat`: the name its answer is kept under, and the test. */
export type NodeTest = readonly [name: string, test: (node: DesignNode) => boolean];

/** Finds what `nodesThat` will be asked for, pausing now and then. */
export function* nodesThatAhead(nodes: NodeMap, tests: readonly NodeTest[]): Generator<void, void> {
  const family = familyOf(nodes);
  const wanted = tests.filter(([name]) => !found.get(family)?.has(name)).map(([name, test]) => ({ name, test, ids: new Set<NodeId>() }));
  if (wanted.length === 0) return;
  let read = 0;
  for (const id of idsOf(nodes)) {
    for (const { test, ids } of wanted) if (test(nodes[id] as DesignNode)) ids.add(id);
    if (++read % STEP === 0) yield;
  }
  let kept = found.get(family);
  if (!kept) found.set(family, (kept = new Map()));
  for (const { name, ids } of wanted) if (!kept.has(name)) kept.set(name, { nodes, ids });
}

/** For each document, sets of layers that have something in common, by its name, each as of the version it was last asked about. */
const found = new WeakMap<Family, Map<string, { nodes: NodeMap; ids: Set<NodeId> }>>();

/**
 * The nodes a test holds for, in no particular order. `name` says which test
 * it is: the set is kept under it and brought from version to version by what
 * changed. The test may look at nothing but the node. The set holds until the
 * next question under that name.
 */
export function nodesThat(nodes: NodeMap, name: string, test: (node: DesignNode) => boolean): ReadonlySet<NodeId> {
  const family = familyOf(nodes);
  let kept = found.get(family);
  if (!kept) found.set(family, (kept = new Map()));
  let entry = kept.get(name);
  if (!entry) {
    entry = { nodes, ids: new Set(idsOf(nodes).filter((id) => test(nodes[id] as DesignNode))) };
    kept.set(name, entry);
  } else if (entry.nodes !== nodes) {
    for (const id of changedIds(entry.nodes, nodes)) {
      const node = nodes[id];
      if (node && test(node)) entry.ids.add(id);
      else entry.ids.delete(id);
    }
    entry.nodes = nodes;
  }
  return entry.ids;
}

/**
 * Those of some layers that are on a page and shown (each layer they are in
 * as well), in the order they are painted in, a layer before what is in it.
 */
export function shownInPaintOrder(doc: Document, pageId: NodeId, ids: Iterable<NodeId>, hidden = false): NodeId[] {
  const paths: DesignNode[][] = [];
  for (const id of ids) {
    const path = [id, ...getAncestorIds(doc, id)].map((each) => doc.nodes[each]);
    if (path[path.length - 1]?.id !== pageId || path.length < 2) continue;
    const nodes = path.filter((node): node is DesignNode => node !== undefined).reverse();
    if (hidden || nodes.every((node) => !isLayer(node) || node.visible)) paths.push(nodes);
  }
  paths.sort((a, b) => {
    for (let i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return compareSiblings(a[i] as DesignNode, b[i] as DesignNode);
    return a.length - b.length;
  });
  return paths.map((path) => (path[path.length - 1] as DesignNode).id);
}
