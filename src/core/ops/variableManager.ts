import { patchNodes, setTable } from '../document/mutate';
import { getDescendantIds } from '../scene/tree';
import { duplicateNodes } from './nodes';
import { motionStyleOf } from '../document/motionTypes';
import { motionStyleVariables, motionVariables } from '../prototype/motionTokens';
import { isEasing } from '../tokens/paths';
import { isLayer, type Document, type NodeId, type Style, type StyleType, type Variable, type VariableCollection, type VariableType, type VariableValue } from '../document/schema';
import { createId } from '../ids';
import { typesFor } from '../tokens/paths';
import { modeFor, styleKeyToLayerKey, STYLE_TARGETS } from '../tokens/tokens';
import { addMode, createCollection, createVariable, listVariables, setVariableMode } from './tokens';

/**
 * The variable and style manager: what Figma's variables table does
 * (groups, order, duplicate, default mode, bulk edits, search and filters)
 * and a few things it does not (regex bulk rename, "unused" and "broken
 * alias" filters, styles bound to variables).
 */

const editable = (collection: VariableCollection | undefined): collection is VariableCollection => !!collection && !collection.remote;

function unique(taken: readonly string[], wanted: string): string {
  let name = wanted;
  for (let n = 2; taken.includes(name); n++) name = `${wanted} ${n}`;
  return name;
}

// ---------------------------------------------------------------- modes

/** Duplicates a mode: a new mode right after it, with the same values. */
export function duplicateMode(doc: Document, collectionId: string, modeId: string): { doc: Document; id: string } | null {
  const collection = doc.variableCollections[collectionId];
  const mode = collection?.modes.find((entry) => entry.id === modeId);
  if (!editable(collection) || !mode) return null;
  const out = addMode(doc, collectionId, `${mode.name} copy`, modeId);
  if (!out) return null;
  const index = collection.modes.findIndex((entry) => entry.id === modeId);
  return { doc: moveMode(out.doc, collectionId, out.id, index + 1), id: out.id };
}

/**
 * Moves a mode to a position. The first mode is the default: moving a mode
 * to 0 makes it the default, and every layer left on "Auto" follows it.
 */
export function moveMode(doc: Document, collectionId: string, modeId: string, index: number): Document {
  const collection = doc.variableCollections[collectionId];
  if (!editable(collection)) return doc;
  const from = collection.modes.findIndex((entry) => entry.id === modeId);
  if (from < 0) return doc;
  const modes = collection.modes.filter((entry) => entry.id !== modeId);
  modes.splice(Math.max(0, Math.min(modes.length, index)), 0, collection.modes[from] as { id: string; name: string });
  return setTable(doc, 'variableCollections', { [collectionId]: { ...collection, modes } });
}

/** Makes a mode the collection's default. */
export function setDefaultMode(doc: Document, collectionId: string, modeId: string): Document {
  return moveMode(doc, collectionId, modeId, 0);
}

/** Hides a collection (and its variables) from publishing, or shows it again. */
export function setCollectionHidden(doc: Document, collectionId: string, hidden: boolean): Document {
  const collection = doc.variableCollections[collectionId];
  if (!editable(collection)) return doc;
  const next: VariableCollection = { ...collection };
  if (hidden) next.hiddenFromPublishing = true;
  else delete next.hiddenFromPublishing;
  return setTable(doc, 'variableCollections', { [collectionId]: next });
}

// ---------------------------------------------------------------- variables

/** Duplicates a variable in its collection, with all its values and settings, listed right after it. */
export function duplicateVariable(doc: Document, variableId: string): { doc: Document; id: string } | null {
  const variable = doc.variables[variableId];
  const collection = variable ? doc.variableCollections[variable.collectionId] : undefined;
  if (!variable || variable.remote || !editable(collection)) return null;
  const copy: Variable = {
    ...variable,
    id: createId(),
    name: unique(listVariables(doc, collection.id).map((entry) => entry.name), `${variable.name} copy`),
    valuesByMode: JSON.parse(JSON.stringify(variable.valuesByMode)),
    scopes: [...variable.scopes],
  };
  const order = listVariables(doc, collection.id).map((entry) => entry.id);
  order.splice(order.indexOf(variableId) + 1, 0, copy.id);
  const next = setTable(doc, 'variables', { [copy.id]: copy });
  return { doc: setTable(next, 'variableCollections', { [collection.id]: { ...collection, variableOrder: order } }), id: copy.id };
}

/** Moves variables of one collection to a position in its list (by the index among the others). */
export function moveVariables(doc: Document, collectionId: string, ids: readonly string[], index: number): Document {
  const collection = doc.variableCollections[collectionId];
  if (!editable(collection)) return doc;
  const order = listVariables(doc, collectionId).map((entry) => entry.id);
  const moving = order.filter((id) => ids.includes(id));
  if (moving.length === 0) return doc;
  const rest = order.filter((id) => !ids.includes(id));
  rest.splice(Math.max(0, Math.min(rest.length, index)), 0, ...moving);
  return setTable(doc, 'variableCollections', { [collectionId]: { ...collection, variableOrder: rest } });
}

/** The groups of a collection: every "/"-separated prefix of its variables' names, e.g. "color", "color/brand". */
export function variableGroups(doc: Document, collectionId: string): string[] {
  const out = new Set<string>();
  for (const variable of listVariables(doc, collectionId)) {
    const parts = variable.name.split('/');
    for (let i = 1; i < parts.length; i++) out.add(parts.slice(0, i).join('/'));
  }
  return [...out].sort();
}

function renameMany(doc: Document, rename: (variable: Variable) => string | null, ids?: readonly string[]): Document {
  const changed: Record<string, Variable> = {};
  for (const variable of Object.values(doc.variables)) {
    if (variable.remote || (ids && !ids.includes(variable.id))) continue;
    const name = rename(variable);
    if (name !== null && name.trim() && name !== variable.name) changed[variable.id] = { ...variable, name: name.trim() };
  }
  return Object.keys(changed).length ? setTable(doc, 'variables', changed) : doc;
}

/** Renames a group: every variable in it (and in groups inside it) changes its prefix. An empty name ungroups. */
export function renameGroup(doc: Document, collectionId: string, group: string, name: string): Document {
  const prefix = `${group}/`;
  const to = name.trim().replace(/\/+$/, '');
  return renameMany(doc, (variable) => (variable.collectionId === collectionId && variable.name.startsWith(prefix) ? (to ? `${to}/` : '') + variable.name.slice(prefix.length) : null));
}

/** Puts variables in a group (a prefix of their names), keeping the last part of each name. */
export function groupVariables(doc: Document, ids: readonly string[], group: string): Document {
  const to = group.trim().replace(/\/+$/, '');
  return renameMany(doc, (variable) => `${to ? `${to}/` : ''}${variable.name.split('/').pop()}`, ids);
}

/** Find and replace in the names of variables (all, or those given), with a regular expression or plain text. */
export function bulkRenameVariables(doc: Document, find: string, replace: string, options: { regex?: boolean; ids?: readonly string[] } = {}): Document {
  if (!find) return doc;
  let pattern: RegExp;
  try {
    pattern = options.regex ? new RegExp(find, 'g') : new RegExp(find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
  } catch {
    return doc;
  }
  return renameMany(doc, (variable) => variable.name.replace(pattern, replace), options.ids);
}

/** Sets something on many variables at once: scopes, description or whether they are published. */
export function bulkUpdateVariables(doc: Document, ids: readonly string[], change: Partial<Pick<Variable, 'scopes' | 'description' | 'hiddenFromPublishing'>>): Document {
  const changed: Record<string, Variable> = {};
  for (const id of ids) {
    const variable = doc.variables[id];
    if (!variable || variable.remote) continue;
    const next: Variable = { ...variable, ...change };
    if (next.hiddenFromPublishing === false) delete next.hiddenFromPublishing;
    changed[id] = next;
  }
  return Object.keys(changed).length ? setTable(doc, 'variables', changed) : doc;
}

/** How many layers (and styles) use each variable, directly or through a variable that stands for it. */
export function variableUsage(doc: Document): Record<string, { layers: NodeId[]; styles: string[]; aliases: string[] }> {
  const out: Record<string, { layers: NodeId[]; styles: string[]; aliases: string[] }> = {};
  const entry = (id: string) => (out[id] ??= { layers: [], styles: [], aliases: [] });
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    for (const variableId of new Set([...Object.values(node.boundVariables), ...(node.type === 'FRAME' ? motionVariables(node.motion) : [])])) entry(variableId).layers.push(id);
  }
  for (const style of Object.values(doc.styles)) for (const variableId of new Set([...Object.values(style.boundVariables ?? {}), ...motionStyleVariables(style.motion)])) entry(variableId).styles.push(style.id);
  for (const variable of Object.values(doc.variables)) {
    for (const value of Object.values(variable.valuesByMode)) {
      if (typeof value === 'object' && value !== null && 'alias' in value && !entry(value.alias).aliases.includes(variable.id)) entry(value.alias).aliases.push(variable.id);
    }
  }
  return out;
}

export interface VariableFilter {
  /** Text found in the name, description, group, or a value (hex for colours). */
  query?: string;
  type?: VariableType;
  collectionId?: string;
  /** Only those nothing uses. */
  unused?: boolean;
  /** Only those with a value that stands for a variable that is gone or of another type. */
  brokenAlias?: boolean;
  /** Only those used by these layers. */
  usedOn?: readonly NodeId[];
}

const hex = (c: { r: number; g: number; b: number }): string =>
  '#' + [c.r, c.g, c.b].map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

/** Searches and filters variables, as the variables table does. */
export function filterVariables(doc: Document, filter: VariableFilter): Variable[] {
  const usage = filter.unused ? variableUsage(doc) : null;
  const query = filter.query?.trim().toLowerCase() ?? '';
  return listVariables(doc, filter.collectionId).filter((variable) => {
    if (filter.type && variable.type !== filter.type) return false;
    if (usage) {
      const used = usage[variable.id];
      if (used && (used.layers.length || used.styles.length || used.aliases.length)) return false;
    }
    if (filter.brokenAlias) {
      const broken = Object.values(variable.valuesByMode).some((value) => typeof value === 'object' && value !== null && 'alias' in value && doc.variables[value.alias]?.type !== variable.type);
      if (!broken) return false;
    }
    if (filter.usedOn) {
      const on = filter.usedOn.some((id) => {
        const node = doc.nodes[id];
        return isLayer(node) && (Object.values(node.boundVariables).includes(variable.id) || (node.type === 'FRAME' && motionVariables(node.motion).includes(variable.id)));
      });
      if (!on) return false;
    }
    if (!query) return true;
    const values = Object.values(variable.valuesByMode).map((value) =>
      typeof value === 'object' && value !== null ? ('alias' in value ? (doc.variables[value.alias]?.name ?? '') : isEasing(value) ? value.easing.replace(/_/g, ' ') : hex(value)) : String(value),
    );
    return [variable.name, variable.description, ...values].some((text) => text.toLowerCase().includes(query));
  });
}

/** Makes a copy of a collection with all its modes and variables; aliases inside it point at the copies. */
export function duplicateCollection(doc: Document, collectionId: string): { doc: Document; id: string } | null {
  const collection = doc.variableCollections[collectionId];
  if (!collection) return null;
  const made = createCollection(doc, `${collection.name} copy`);
  const modeIds = Object.fromEntries(collection.modes.map((mode) => [mode.id, createId()]));
  const variables = listVariables(doc, collectionId);
  const ids = Object.fromEntries(variables.map((variable) => [variable.id, createId()]));
  const copy: VariableCollection = { ...(made.doc.variableCollections[made.id] as VariableCollection), modes: collection.modes.map((mode) => ({ id: modeIds[mode.id] as string, name: mode.name })), remote: null };
  if (collection.variableOrder) copy.variableOrder = collection.variableOrder.map((id) => ids[id] ?? id);
  const table: Record<string, Variable> = {};
  for (const variable of variables) {
    const valuesByMode: Record<string, Variable['valuesByMode'][string]> = {};
    for (const mode of collection.modes) {
      const value = variable.valuesByMode[mode.id];
      if (value === undefined) continue;
      valuesByMode[modeIds[mode.id] as string] = typeof value === 'object' && value !== null && 'alias' in value ? { alias: ids[value.alias] ?? value.alias } : value;
    }
    table[ids[variable.id] as string] = { ...variable, id: ids[variable.id] as string, collectionId: made.id, valuesByMode, remote: null };
  }
  return { doc: setTable(setTable(made.doc, 'variableCollections', { [made.id]: copy }), 'variables', table), id: made.id };
}

// ---------------------------------------------------------------- styles

/** Duplicates a style (as a style of this document, even when it came from a library). */
export function duplicateStyle(doc: Document, styleId: string): { doc: Document; id: string } | null {
  const style = doc.styles[styleId];
  if (!style) return null;
  const copy: Style = { ...JSON.parse(JSON.stringify(style)), id: createId(), name: unique(Object.values(doc.styles).map((entry) => entry.name), `${style.name} copy`), remote: null };
  return { doc: setTable(doc, 'styles', { [copy.id]: copy }), id: copy.id };
}

/** Makes a style from scratch, without a layer to take it from. */
export function createBlankStyle(doc: Document, type: StyleType, name?: string): { doc: Document; id: string } {
  const style: Style = {
    id: createId(),
    name: unique(Object.values(doc.styles).map((entry) => entry.name), name ?? `${type === 'PAINT' ? 'Colour' : type[0] + type.slice(1).toLowerCase()} style`),
    description: '',
    type,
    paints: type === 'PAINT' ? [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true }] : [],
    text: { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: null, letterSpacing: 0, textDecoration: 'NONE', textCase: 'ORIGINAL' },
    effects: [],
    grids: [],
    ...(type === 'MOTION' ? { motion: motionStyleOf(null) } : {}),
    remote: null,
  };
  return { doc: setTable(doc, 'styles', { [style.id]: style }), id: style.id };
}

/** The ways a reference of each style type can use a style path, to check a binding fits. */
const REF_OF: Record<Exclude<StyleType, 'MOTION'>, keyof typeof STYLE_TARGETS> = { PAINT: 'fills', TEXT: 'text', EFFECT: 'effects', GRID: 'grids' };

/**
 * Binds a part of a style to a variable ("paints.0", "paints.0.stops.1",
 * "effects.0.color", "text.fontSize", "grids.0.count"), or with null unbinds
 * it. Each layer that uses the style then gets the variable's value in its
 * own mode, so a colour style is light in a light frame and dark in a dark one.
 */
export function bindStyleVariable(doc: Document, styleId: string, path: string, variableId: string | null): Document {
  const style = doc.styles[styleId];
  if (!style || style.remote) return doc;
  const bound: Record<string, string> = { ...(style.boundVariables ?? {}) };
  if (variableId === null) delete bound[path];
  else {
    // An animation style has its variables in its keyframes.
    if (style.type === 'MOTION') return doc;
    const key = styleKeyToLayerKey(path, REF_OF[style.type]);
    const variable = doc.variables[variableId];
    if (!key || !variable || !typesFor(key).includes(variable.type)) return doc;
    bound[path] = variableId;
  }
  const next: Style = { ...style, boundVariables: bound };
  if (Object.keys(bound).length === 0) delete next.boundVariables;
  return setTable(doc, 'styles', { [styleId]: next });
}

/** Hides a style from publishing, or shows it again. */
export function setStyleHidden(doc: Document, styleId: string, hidden: boolean): Document {
  const style = doc.styles[styleId];
  if (!style || style.remote) return doc;
  const next: Style = { ...style };
  if (hidden) next.hiddenFromPublishing = true;
  else delete next.hiddenFromPublishing;
  return setTable(doc, 'styles', { [styleId]: next });
}

// ---------------------------------------------------------------- canvas helpers

/**
 * Previews a frame in every mode of a collection side by side: a copy of the
 * frame for each other mode, set to that mode, in a row to its right. Figma
 * has no such view. Returns the copies.
 */
export function previewAllModes(doc: Document, frameId: NodeId, collectionId: string, gap = 40): { doc: Document; ids: NodeId[] } {
  const frame = doc.nodes[frameId];
  const collection = doc.variableCollections[collectionId];
  if (!isLayer(frame) || !collection) return { doc, ids: [] };
  const current = modeFor(doc, frameId, collectionId);
  let next = doc;
  const ids: NodeId[] = [];
  let x = frame.x + frame.width + gap;
  for (const mode of collection.modes) {
    if (mode.id === current) continue;
    const made = duplicateNodes(next, [frameId]);
    const copy = made.ids[0];
    if (!copy) continue;
    next = patchNodes(made.doc, { [copy]: { x, name: `${frame.name} – ${mode.name}` } });
    next = setVariableMode(next, copy, collectionId, mode.id);
    ids.push(copy);
    x += frame.width + gap;
  }
  return { doc: next, ids };
}

const hexOf = (c: { r: number; g: number; b: number }): string => hex(c).slice(1);

/**
 * Turns the raw values of the selected layers (and what is in them) into
 * variables and binds them: solid fill and stroke colours, corner radii,
 * Auto Layout gaps and paddings. Equal values share one variable, so this
 * is also a quick audit of how many colours and spacings a design uses.
 * Figma has nothing like it.
 */
export function tokenizeSelection(doc: Document, ids: readonly NodeId[], collectionName = 'Scanned'): { doc: Document; collectionId: string; created: number; bound: number } {
  const made = createCollection(doc, collectionName);
  let next = made.doc;
  const collectionId = made.id;
  const byValue = new Map<string, string>();
  let created = 0;
  let bound = 0;
  const all = new Set<NodeId>();
  for (const id of ids) {
    all.add(id);
    for (const child of getDescendantIds(doc, id)) all.add(child);
  }
  const variableFor = (type: VariableType, name: string, value: VariableValue, key: string, scopes: string[]): string | null => {
    const existing = byValue.get(key);
    if (existing) return existing;
    const out = createVariable(next, collectionId, type, name, value);
    if (!out) return null;
    next = scopes.length ? setTable(out.doc, 'variables', { [out.id]: { ...(out.doc.variables[out.id] as Variable), scopes } }) : out.doc;
    byValue.set(key, out.id);
    created++;
    return out.id;
  };
  for (const id of all) {
    const node = next.nodes[id];
    if (!isLayer(node)) continue;
    const bindings: Record<string, string> = {};
    for (const prop of ['fills', 'strokes'] as const) {
      node[prop].forEach((paint, index) => {
        const key = `${prop}.${index}`;
        if (paint.type !== 'SOLID' || node.boundVariables[key] || node.styleRefs[prop]) return;
        const v = variableFor('COLOR', `color/${hexOf(paint.color)}`, { ...paint.color }, `c:${hexOf(paint.color)}`, []);
        if (v) bindings[key] = v;
      });
    }
    const numbers: [string, string, string][] = [];
    if ((node.type === 'FRAME' || node.type === 'RECTANGLE') && node.cornerRadius > 0) numbers.push(['cornerRadius', 'radius', 'CORNER_RADIUS']);
    if (node.type === 'FRAME' && node.layoutMode !== 'NONE') {
      numbers.push(['itemSpacing', 'space', 'GAP']);
      for (const side of ['Left', 'Right', 'Top', 'Bottom']) numbers.push([`padding${side}`, 'space', 'GAP']);
    }
    for (const [key, group, scope] of numbers) {
      const value = (node as unknown as Record<string, number>)[key] as number;
      if (node.boundVariables[key] || !(value > 0)) continue;
      const v = variableFor('FLOAT', `${group}/${Math.round(value * 100) / 100}`, value, `${group}:${value}`, [scope]);
      if (v) bindings[key] = v;
    }
    if (Object.keys(bindings).length) {
      next = patchNodes(next, { [id]: { boundVariables: { ...node.boundVariables, ...bindings } } });
      bound += Object.keys(bindings).length;
    }
  }
  if (created === 0) return { doc, collectionId: '', created: 0, bound: 0 };
  return { doc: next, collectionId, created, bound };
}
