import { isComponent } from '../components/instances';
import { patchNodes } from '../document/mutate';
import { isFrame, type Document, type FrameNode, type LayerPatch, type NodeId } from '../document/schema';
import { variantOptions, variantsOf } from './variants';

/**
 * More about variants: reading properties out of names when components are
 * combined, finding variants that clash, the default variant, true/false
 * properties, reordering and renaming values across a set, and laying a set
 * out as a property matrix with labels (which Figma users build by hand).
 */

const SET_PADDING = 20;
const GAP = 20;

/** "Size=Small, State=Hover" read as properties. Null for a name that is not written that way. */
export function parseVariantName(name: string): Record<string, string> | null {
  const parts = name.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const out: Record<string, string> = {};
  for (const part of parts) {
    const eq = part.indexOf('=');
    if (eq <= 0 || eq === part.length - 1) return null;
    out[part.slice(0, eq).trim()] = part.slice(eq + 1).trim();
  }
  return out;
}

/**
 * The set name and the variant properties for components being combined, by
 * their names, as Figma reads them: "Prop=Value, Prop2=Value2" names give
 * their properties; slash names ("Button/Primary/Small") give the shared
 * start as the set's name and a property for each part after it. Anything
 * else is "Property 1" = the name, as before. Values that would clash are
 * made unique.
 */
export function inferVariantProps(names: readonly string[]): { setName: string | null; props: Record<string, string>[] } {
  const parsed = names.map(parseVariantName);
  if (names.length > 0 && parsed.every((entry) => entry !== null)) {
    // Every variant has every property: one that is missing is given "Default".
    const keys: string[] = [];
    for (const entry of parsed) for (const key in entry) if (!keys.includes(key)) keys.push(key);
    return { setName: null, props: unique(parsed.map((entry) => Object.fromEntries(keys.map((key) => [key, (entry as Record<string, string>)[key] ?? 'Default'])))) };
  }
  const split = names.map((name) => name.split('/').map((part) => part.trim()).filter(Boolean));
  if (names.length > 1 && split.every((parts) => parts.length > 1)) {
    let common = 0;
    const shortest = Math.min(...split.map((parts) => parts.length));
    while (common < shortest - 1 && split.every((parts) => parts[common] === split[0]?.[common])) common++;
    if (common > 0) {
      const rest = split.map((parts) => parts.slice(common));
      const count = Math.max(...rest.map((parts) => parts.length));
      const props = rest.map((parts) => {
        const out: Record<string, string> = {};
        for (let i = 0; i < count; i++) out[`Property ${i + 1}`] = parts[i] ?? 'Default';
        return out;
      });
      return { setName: (split[0] as string[]).slice(0, common).join('/'), props: unique(props) };
    }
  }
  return { setName: null, props: unique(names.map((name) => ({ 'Property 1': names.length === 1 ? 'Default' : name }))) };
}

/** Makes every combination of values unique, by numbering the first property of a repeat. */
function unique(list: Record<string, string>[]): Record<string, string>[] {
  const seen = new Set<string>();
  return list.map((props, index) => {
    let next = props;
    const first = Object.keys(props)[0];
    while (seen.has(JSON.stringify(next)) && first) next = { ...next, [first]: `${next[first]} ${index + 1}` };
    seen.add(JSON.stringify(next));
    return next;
  });
}

/** A clash in a set: variants with the same values for every property, or missing a property. */
export interface VariantConflict {
  kind: 'duplicate' | 'missing';
  ids: NodeId[];
  /** For a duplicate, the values they share; for a missing property, its name. */
  label: string;
}

/** The clashes in a set, which Figma warns about: two variants that cannot be told apart, or one without a value for a property. */
export function variantConflicts(doc: Document, setId: NodeId): VariantConflict[] {
  const options = variantOptions(doc, setId);
  const groups = new Map<string, NodeId[]>();
  const out: VariantConflict[] = [];
  for (const variant of variantsOf(doc, setId)) {
    const missing = options.filter((option) => !(option.name in variant.variantProps));
    for (const option of missing) out.push({ kind: 'missing', ids: [variant.id], label: option.name });
    const key = options.map((option) => `${option.name}=${variant.variantProps[option.name] ?? ''}`).join(', ');
    groups.set(key, [...(groups.get(key) ?? []), variant.id]);
  }
  for (const [key, ids] of groups) if (ids.length > 1) out.push({ kind: 'duplicate', ids, label: key });
  return out;
}

/** Fixes every clash in one step: a missing property gets "Default", and each repeat after the first a unique value of its first property. */
export function resolveVariantConflicts(doc: Document, setId: NodeId): Document {
  const options = variantOptions(doc, setId);
  const first = options[0]?.name;
  if (!first) return doc;
  const patches: Record<NodeId, LayerPatch> = {};
  const seen = new Set<string>();
  const taken = new Set(options[0]?.values ?? []);
  for (const variant of variantsOf(doc, setId)) {
    const props: Record<string, string> = {};
    for (const option of options) props[option.name] = variant.variantProps[option.name] ?? 'Default';
    let key = JSON.stringify(props);
    if (seen.has(key)) {
      let n = 2;
      while (taken.has(`${props[first]} ${n}`)) n++;
      props[first] = `${props[first]} ${n}`;
      taken.add(props[first] as string);
      key = JSON.stringify(props);
    }
    seen.add(key);
    if (JSON.stringify(props) !== JSON.stringify(variant.variantProps)) patches[variant.id] = { variantProps: props, name: nameOf(props) };
  }
  return patchNodes(doc, patches);
}

function nameOf(values: Readonly<Record<string, string>>): string {
  const parts = Object.keys(values).map((name) => `${name}=${values[name]}`);
  return parts.length > 0 ? parts.join(', ') : 'Variant';
}

/** The default variant of a set, as in Figma: the one at the top left. It is the one inserted when the set is inserted. */
export function defaultVariant(doc: Document, setId: NodeId): FrameNode | null {
  let best: FrameNode | null = null;
  for (const variant of variantsOf(doc, setId)) {
    if (!best || variant.y < best.y - 0.5 || (Math.abs(variant.y - best.y) <= 0.5 && variant.x < best.x)) best = variant;
  }
  return best;
}

/** Makes a variant the default by trading places with the current default (so the rule "top left is the default" holds). */
export function setDefaultVariant(doc: Document, setId: NodeId, variantId: NodeId): Document {
  const current = defaultVariant(doc, setId);
  const chosen = doc.nodes[variantId];
  if (!current || !isComponent(chosen) || chosen.parentId !== setId || current.id === variantId) return doc;
  return patchNodes(doc, { [variantId]: { x: current.x, y: current.y }, [current.id]: { x: chosen.x, y: chosen.y } });
}

const TRUE = new Set(['true', 'yes', 'on']);
const FALSE = new Set(['false', 'no', 'off']);

/** Whether a variant property is a true/false one, shown as a toggle on instances, as Figma does. */
export function isBooleanVariant(values: readonly string[]): boolean {
  if (values.length === 0 || values.length > 2) return false;
  const lower = values.map((value) => value.toLowerCase());
  return lower.some((value) => TRUE.has(value)) && lower.every((value) => TRUE.has(value) || FALSE.has(value));
}

/** The value that means on (or off) among a true/false property's values. */
export function booleanVariantValue(values: readonly string[], on: boolean): string {
  const set = on ? TRUE : FALSE;
  return values.find((value) => set.has(value.toLowerCase())) ?? (on ? 'True' : 'False');
}

/** Moves a variant property to another place among the set's properties (the order instances show them in). */
export function reorderVariantProperty(doc: Document, setId: NodeId, name: string, toIndex: number): Document {
  const names = variantOptions(doc, setId).map((option) => option.name);
  const from = names.indexOf(name);
  if (from < 0) return doc;
  names.splice(from, 1);
  names.splice(Math.max(0, Math.min(names.length, toIndex)), 0, name);
  const patches: Record<NodeId, LayerPatch> = {};
  for (const variant of variantsOf(doc, setId)) {
    const props: Record<string, string> = {};
    for (const key of names) if (key in variant.variantProps) props[key] = variant.variantProps[key] as string;
    if (JSON.stringify(props) !== JSON.stringify(variant.variantProps)) patches[variant.id] = { variantProps: props, name: nameOf(props) };
  }
  return patchNodes(doc, patches);
}

/** Renames a value of a variant property in every variant that has it (Figma renames per variant only). */
export function renameVariantValue(doc: Document, setId: NodeId, name: string, from: string, to: string): Document {
  const value = to.trim();
  if (value === '' || value === from) return doc;
  const patches: Record<NodeId, LayerPatch> = {};
  for (const variant of variantsOf(doc, setId)) {
    if (variant.variantProps[name] !== from) continue;
    const props = { ...variant.variantProps, [name]: value };
    patches[variant.id] = { variantProps: props, name: nameOf(props) };
  }
  return patchNodes(doc, patches);
}

/**
 * Lays a set's variants out as a matrix: a row for each value of the first
 * property, a column for each combination of the others, in a grid sized to
 * the largest variant. The set grows or shrinks to fit.
 */
export function arrangeVariants(doc: Document, setId: NodeId): Document {
  const set = doc.nodes[setId];
  const variants = variantsOf(doc, setId);
  if (!isFrame(set) || variants.length === 0) return doc;
  const options = variantOptions(doc, setId);
  const rowOf = (variant: FrameNode): number => Math.max(0, options[0]?.values.indexOf(variant.variantProps[options[0].name] ?? '') ?? 0);
  const columnKeys: string[] = [];
  const columnOf = (variant: FrameNode): number => {
    const key = options.slice(1).map((option) => variant.variantProps[option.name] ?? '').join('\u0000');
    if (!columnKeys.includes(key)) columnKeys.push(key);
    return columnKeys.indexOf(key);
  };
  const cellWidth = Math.max(...variants.map((variant) => variant.width));
  const cellHeight = Math.max(...variants.map((variant) => variant.height));
  const used = new Set<string>();
  const patches: Record<NodeId, LayerPatch> = {};
  let maxRow = 0;
  let maxColumn = 0;
  for (const variant of variants) {
    let row = rowOf(variant);
    const column = columnOf(variant);
    // Two variants in one cell (a clash) go one under the other.
    while (used.has(`${row}:${column}`)) row++;
    used.add(`${row}:${column}`);
    maxRow = Math.max(maxRow, row);
    maxColumn = Math.max(maxColumn, column);
    patches[variant.id] = { x: SET_PADDING + column * (cellWidth + GAP), y: SET_PADDING + row * (cellHeight + GAP), rotation: 0 };
  }
  patches[setId] = { width: 2 * SET_PADDING + (maxColumn + 1) * cellWidth + maxColumn * GAP, height: 2 * SET_PADDING + (maxRow + 1) * cellHeight + maxRow * GAP };
  return patchNodes(doc, patches);
}
