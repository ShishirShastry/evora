import { changedIds, familyOf, type Touched } from '../document/changes';
import { isFrame, isLayer, type DesignNode, type Document, type FrameNode, type InstanceOverrides, type NodeId, type NodeMap } from '../document/schema';
import { getChildIds } from './tree';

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

/** What changed, and everything inside a node whose change can matter to what is in it (`Touched.deep`). */
export function withInside(doc: Document, touched: Touched): Set<NodeId> {
  const out = new Set(touched.ids);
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
