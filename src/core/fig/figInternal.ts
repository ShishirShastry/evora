import type { LibraryRef } from '../document/schema';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * What Figma keeps out of sight in its files, as seen in files made by
 * Figma (see HANDOFF ".fig checked against files made by Figma"):
 *
 * - Shared styles, variables and collections from a library are referred to
 *   by `assetRef { key, version }` rather than by GUID, and their nodes
 *   carry that `key`. `linkAssetRefs` adds the GUID wherever the file has
 *   the node, so the rest of the reader needs one kind of reference.
 * - Deleted styles, variables and collections stay in the file with
 *   `isSoftDeleted`; deleted components move to the hidden page
 *   ("Internal Only Canvas") with `ancestorPathBeforeDeletion`, next to the
 *   components of libraries (`sourceLibraryKey`) that instances use.
 */

const obj = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});
const guidKey = (guid: KiwiValue | undefined): string => `${obj(guid).sessionID ?? 0}:${obj(guid).localID ?? 0}`;

/** Fields that hold nothing that refers to an asset: not walked. */
const NOT_WALKED = new Set(['guid', 'parentIndex', 'transform', 'size', 'textData', 'vectorData', 'fillGeometry', 'strokeGeometry', 'derivedTextData', 'derivedSymbolData', 'editInfo', 'pluginData', 'sharedPluginData']);

/**
 * Gives every `{ assetRef: { key } }` reference whose asset is in the file the
 * GUID of that asset's node, in place. Returns how many were linked.
 */
export function linkAssetRefs(changes: readonly KiwiObject[]): number {
  const byKey = new Map<string, KiwiValue>();
  for (const change of changes) if (typeof change.key === 'string' && change.key !== '' && change.guid) byKey.set(change.key, change.guid);
  if (byKey.size === 0) return 0;
  let linked = 0;
  const walk = (value: KiwiValue, depth: number): void => {
    if (depth > 24 || !value || typeof value !== 'object' || value instanceof Uint8Array) return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    const ref = value.assetRef;
    if (ref && !value.guid) {
      const key = obj(ref).key;
      const guid = typeof key === 'string' ? byKey.get(key) : undefined;
      if (guid) {
        value.guid = guid;
        linked++;
      }
    }
    for (const name in value) if (!NOT_WALKED.has(name)) walk(value[name] as KiwiValue, depth + 1);
  };
  for (const change of changes) for (const name in change) if (!NOT_WALKED.has(name)) walk(change[name] as KiwiValue, 0);
  return linked;
}

/** A style, variable or collection Figma keeps only so a deletion can be undone. */
export function isSoftDeleted(change: KiwiObject): boolean {
  return change.isSoftDeleted === true;
}

/** The library page made for what Figma keeps on its hidden page. */
export const FIG_LIBRARY: LibraryRef = { id: 'figma-hidden-components', name: 'Components kept by Figma', version: 1 };

/** The components an instance shows or swaps in: every GUID in its symbol data and property values that names one. */
function symbolsOf(instance: KiwiObject, isSymbol: (key: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (value: KiwiValue | undefined, depth: number): void => {
    if (depth > 16 || !value || typeof value !== 'object' || value instanceof Uint8Array) return;
    if (Array.isArray(value)) {
      for (const item of value) walk(item, depth + 1);
      return;
    }
    if (typeof value.sessionID === 'number' && typeof value.localID === 'number') {
      const key = guidKey(value);
      if (isSymbol(key)) out.push(key);
      return;
    }
    for (const name in value) walk(value[name] as KiwiValue, depth + 1);
  };
  walk(instance.symbolData, 0);
  walk(instance.componentPropAssignments, 0);
  return out;
}

/**
 * What to bring over from Figma's hidden page: the components there that the
 * file's pages show (through their instances, the instances in those
 * components, and the components swapped into them), whether of a library or
 * deleted ones Figma keeps for instances still on the canvas. Others there
 * are left out: a library's whole kit can be tens of thousands of layers.
 * `roots` are the hidden page's children to bring over (components, and
 * sets of variants); `variants` gives, for each set, only its variants used.
 */
export function keptComponents(changes: readonly KiwiObject[], children: ReadonlyMap<string, readonly KiwiObject[]>, hiddenKey: string): { roots: KiwiObject[]; variants: Map<string, KiwiObject[]> } {
  const byKey = new Map<string, KiwiObject>();
  for (const change of changes) byKey.set(guidKey(change.guid), change);
  const parentOf = (change: KiwiObject): string => guidKey(obj(change.parentIndex).guid);
  const isSymbol = (key: string): boolean => byKey.get(key)?.type === 'SYMBOL';
  // From what is on the file's own pages, down through instances to their components, and down those.
  const needed = new Set<string>();
  const seen = new Set<string>();
  const stack: KiwiObject[] = [];
  for (const change of changes) if (change.type === 'CANVAS' && change.internalOnly !== true) stack.push(...(children.get(guidKey(change.guid)) ?? []));
  while (stack.length > 0) {
    const change = stack.pop() as KiwiObject;
    const key = guidKey(change.guid);
    if (seen.has(key)) continue;
    seen.add(key);
    if (change.type === 'INSTANCE') {
      for (const symbol of symbolsOf(change, isSymbol)) {
        needed.add(symbol);
        stack.push(byKey.get(symbol) as KiwiObject);
      }
    }
    stack.push(...(children.get(key) ?? []));
  }
  const roots: KiwiObject[] = [];
  const variants = new Map<string, KiwiObject[]>();
  for (const root of children.get(hiddenKey) ?? []) {
    const key = guidKey(root.guid);
    if (root.styleType) continue;
    if (root.type === 'SYMBOL' && needed.has(key)) roots.push(root);
    if (root.type === 'FRAME' && root.isStateGroup === true) {
      const used = (children.get(key) ?? []).filter((child) => child.type === 'SYMBOL' && needed.has(guidKey(child.guid)));
      if (used.length === 0) continue;
      roots.push(root);
      variants.set(key, used);
    }
  }
  // A component inside something else on the hidden page (rare) is brought over on its own.
  for (const key of needed) {
    const symbol = byKey.get(key) as KiwiObject;
    const parent = byKey.get(parentOf(symbol));
    if (!parent || parentOf(symbol) === hiddenKey || (parent.type === 'FRAME' && parent.isStateGroup === true && parentOf(parent) === hiddenKey)) continue;
    let top: KiwiObject | undefined = parent;
    for (let step = 0; top && step < 64 && parentOf(top) !== hiddenKey; step++) top = byKey.get(parentOf(top));
    if (top && parentOf(top) === hiddenKey && !roots.includes(top) && !roots.includes(symbol)) roots.push(symbol);
  }
  return { roots, variants };
}
