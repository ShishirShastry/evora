import { isComponent, isInstance, setOf } from '../components/instances';
import { patchNodes, setTable } from '../document/mutate';
import { isPage, type Document, type LayerNode, type NodeId, type Variable, type VariableValue } from '../document/schema';
import { getDescendantIds, getPageIdOf } from '../scene/tree';
import { mapMotion, mapMotionStyle, motionStyleVariables } from '../prototype/motionTokens';
import { swapInstances } from './components';
import { importLibrary, removeLibrary } from './libraries';
import { isPinnedVersion, libraryPageIdOf, type LibrarySource } from './libraryWorkflows';

/**
 * Swap library (Figma's "Swap library"): every use of one library's
 * components, styles and variables in a file goes over to another library's
 * items of the same name. Names are matched loosely (case, spaces and
 * separators do not count, and close spellings match), and what finds no
 * match is listed for review, where a match can be chosen by hand or the
 * item left as it is.
 */

export type SwapKind = 'component' | 'style' | 'variable' | 'collection';

export interface SwapItem {
  kind: SwapKind;
  /** The item of the library swapped from, by its ID in this document. */
  fromId: string;
  fromName: string;
  /** The item of the library swapped to, by its ID in this document once that library is added; null when none matched. */
  toId: string | null;
  toName: string;
  /** How alike the names are, 0..1 (1: the same once case, spaces and separators are set aside). */
  score: number;
}

export interface SwapPlan {
  matched: SwapItem[];
  unmatched: SwapItem[];
  /** Everything of the target library that can be chosen for an item, by kind. */
  targets: Record<SwapKind, { id: string; name: string }[]>;
}

/** A name with case, spaces and separators set aside: "Button / Primary" and "button-primary" are the same. */
export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/[\s/_\-.,=:]+/g, '');
}

function distance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0] as number;
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const kept = row[j] as number;
      row[j] = Math.min((row[j] as number) + 1, (row[j - 1] as number) + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length] as number;
}

/** How alike two names are, 0..1. */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeName(a);
  const y = normalizeName(b);
  if (x === y) return 1;
  const longest = Math.max(x.length, y.length);
  return longest === 0 ? 1 : 1 - distance(x, y) / longest;
}

interface Entry {
  id: string;
  name: string;
  /** What must be the same for a match: a style's type, a variable's type. */
  group: string;
}

/** A component's name for matching: a variant's set name with its own ("Button/Size=Large"). */
function componentName(doc: Document, id: NodeId): string {
  const node = doc.nodes[id] as LayerNode;
  const set = setOf(doc, id);
  return set ? `${set.name}/${node.name}` : node.name;
}

function entriesOf(doc: Document, libraryId: string): Record<SwapKind, Entry[]> {
  const pageId = libraryPageIdOf(libraryId);
  const out: Record<SwapKind, Entry[]> = { component: [], style: [], variable: [], collection: [] };
  if (isPage(doc.nodes[pageId])) {
    for (const id of getDescendantIds(doc, pageId)) {
      if (!isComponent(doc.nodes[id]) || isPinnedVersion(doc, id) || isPinnedVersion(doc, setOf(doc, id)?.id ?? '')) continue;
      out.component.push({ id, name: componentName(doc, id), group: '' });
    }
  }
  for (const style of Object.values(doc.styles)) if (style.remote === libraryId) out.style.push({ id: style.id, name: style.name, group: style.type });
  for (const variable of Object.values(doc.variables)) if (variable.remote === libraryId) out.variable.push({ id: variable.id, name: variable.name, group: variable.type });
  for (const collection of Object.values(doc.variableCollections)) if (collection.remote === libraryId) out.collection.push({ id: collection.id, name: collection.name, group: '' });
  for (const kind in out) out[kind as SwapKind].sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
  return out;
}

/** What swapping `fromLibraryId` for `to` would do: each item matched, or not. `threshold` is the least likeness that counts as a match. */
export function planLibrarySwap(doc: Document, fromLibraryId: string, to: LibrarySource, threshold = 0.8): SwapPlan {
  const withTarget = importLibrary(doc, to);
  const from = entriesOf(doc, fromLibraryId);
  const into = entriesOf(withTarget, to.id);
  const matched: SwapItem[] = [];
  const unmatched: SwapItem[] = [];
  for (const kind of ['component', 'style', 'variable', 'collection'] as const) {
    for (const entry of from[kind]) {
      let best: Entry | null = null;
      let score = 0;
      for (const candidate of into[kind]) {
        if (candidate.group !== entry.group) continue;
        const s = nameSimilarity(entry.name, candidate.name);
        if (s > score) {
          best = candidate;
          score = s;
        }
      }
      const item: SwapItem = { kind, fromId: entry.id, fromName: entry.name, toId: best && score >= threshold ? best.id : null, toName: best && score >= threshold ? best.name : '', score: best ? score : 0 };
      (item.toId ? matched : unmatched).push(item);
    }
  }
  const targets = { component: [], style: [], variable: [], collection: [] } as Record<SwapKind, { id: string; name: string }[]>;
  for (const kind in into) targets[kind as SwapKind] = into[kind as SwapKind].map(({ id, name }) => ({ id, name }));
  return { matched, unmatched, targets };
}

/**
 * Swaps the library: adds `to` (or takes its latest version), then points
 * every instance, style reference, variable binding, alias and chosen mode
 * that used `fromLibraryId` at the matched item. `choices` changes a match by
 * hand (an item's `fromId` to a `toId`, or null to leave it as it is). With
 * `removeOld`, the old library is taken out afterwards (what was not swapped
 * keeps its look, as when a library is removed). One document change: one
 * undo step in the editor.
 */
export function applyLibrarySwap(doc: Document, fromLibraryId: string, to: LibrarySource, choices: Readonly<Record<string, string | null>> = {}, options: { removeOld?: boolean } = {}): Document {
  const plan = planLibrarySwap(doc, fromLibraryId, to);
  const map = new Map<string, string>();
  for (const item of [...plan.matched, ...plan.unmatched]) {
    const chosen = item.fromId in choices ? choices[item.fromId] : item.toId;
    if (chosen) map.set(item.fromId, chosen);
  }
  let next = importLibrary(doc, to);
  const oldPage = libraryPageIdOf(fromLibraryId);
  const outside = (id: NodeId): boolean => {
    const pageId = getPageIdOf(next, id);
    const page = pageId === null ? undefined : next.nodes[pageId];
    return !(isPage(page) && page.library) && pageId !== oldPage;
  };

  // Instances: each one the designer placed (not those inside other instances, which follow their component).
  const byTarget = new Map<string, NodeId[]>();
  for (const id in next.nodes) {
    const node = next.nodes[id];
    if (!isInstance(node) || node.componentId === null || node.sourceId !== null || !outside(id)) continue;
    const target = map.get(node.componentId);
    if (target) byTarget.set(target, [...(byTarget.get(target) ?? []), id]);
  }
  for (const [target, ids] of byTarget) next = swapInstances(next, ids, target);

  // Collections' modes go by name, or by place when no name matches.
  const modeMap = new Map<string, string>();
  for (const [fromId, toId] of map) {
    const a = next.variableCollections[fromId];
    const b = next.variableCollections[toId];
    if (!a || !b) continue;
    a.modes.forEach((mode, index) => {
      const same = b.modes.find((entry) => normalizeName(entry.name) === normalizeName(mode.name)) ?? b.modes[index] ?? b.modes[0];
      if (same) modeMap.set(mode.id, same.id);
    });
  }
  const swapRecord = (record: Readonly<Record<string, string>>): Record<string, string> | null => {
    let changed = false;
    const out: Record<string, string> = {};
    for (const key in record) {
      const value = record[key] as string;
      const swapped = map.get(value);
      if (swapped) changed = true;
      out[key] = swapped ?? value;
    }
    return changed ? out : null;
  };
  const patches: Record<NodeId, Record<string, unknown>> = {};
  for (const id in next.nodes) {
    if (!outside(id)) continue;
    const node = next.nodes[id] as LayerNode;
    const patch: Record<string, unknown> = {};
    if ('styleRefs' in node && node.styleRefs) {
      const refs = swapRecord(node.styleRefs as Record<string, string>);
      if (refs) patch.styleRefs = refs;
    }
    if ('boundVariables' in node && node.boundVariables) {
      const bound = swapRecord(node.boundVariables);
      if (bound) patch.boundVariables = bound;
    }
    if ('motion' in node && node.motion) {
      const motion = mapMotion(node.motion, (from) => map.get(from) ?? from);
      if (JSON.stringify(motion) !== JSON.stringify(node.motion)) patch.motion = motion;
    }
    const modes = node.variableModes;
    if (modes && Object.keys(modes).some((key) => map.has(key))) {
      const out: Record<string, string> = {};
      for (const key in modes) {
        const target = map.get(key);
        if (target) out[target] = modeMap.get(modes[key] as string) ?? (modes[key] as string);
        else out[key] = modes[key] as string;
      }
      patch.variableModes = out;
    }
    if (Object.keys(patch).length > 0) patches[id] = patch;
  }
  next = patchNodes(next, patches as never);

  // The file's own styles bound to the old variables, and its own variables standing for them.
  const styles: Record<string, Document['styles'][string]> = {};
  for (const style of Object.values(next.styles)) {
    if (style.remote !== null) continue;
    if (style.motion && motionStyleVariables(style.motion).some((id) => map.has(id))) styles[style.id] = { ...style, motion: mapMotionStyle(style.motion, (from) => map.get(from) ?? from) };
    if (!style.boundVariables) continue;
    const bound = swapRecord(style.boundVariables);
    if (bound) styles[style.id] = { ...style, boundVariables: bound };
  }
  next = setTable(next, 'styles', styles);
  const variables: Record<string, Variable> = {};
  for (const variable of Object.values(next.variables)) {
    if (variable.remote !== null) continue;
    let changed = false;
    const values: Record<string, VariableValue> = {};
    for (const mode in variable.valuesByMode) {
      const value = variable.valuesByMode[mode] as VariableValue;
      const alias = typeof value === 'object' && value !== null && 'alias' in value ? map.get(value.alias) : undefined;
      if (alias) changed = true;
      values[mode] = alias ? { alias } : value;
    }
    if (changed) variables[variable.id] = { ...variable, valuesByMode: values };
  }
  next = setTable(next, 'variables', variables);
  return options.removeOld ? removeLibrary(next, fromLibraryId) : next;
}
