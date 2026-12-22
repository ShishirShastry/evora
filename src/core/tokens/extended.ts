import { createId } from '../ids';
import { setTable } from '../document/mutate';
import { isEasing } from './paths';
import type { Document, Variable, VariableCollection, VariableValue } from '../document/schema';

/**
 * Extended collections (Figma's multi-brand theming, free in Evora): a
 * collection that extends another one, often a library's, and overrides some
 * of its values per mode. Layers stay bound to the parent's variables; a
 * frame that chooses one of the extension's modes (under the parent
 * collection's ID) sees the overridden values, and the parent's own values
 * for the rest, so the parent's updates still come through.
 */

/** The collection an extension extends, followed to the first one that extends nothing. */
export function baseCollectionOf(doc: Document, collectionId: string): string {
  let current = collectionId;
  const seen = new Set<string>();
  for (let step = 0; step < 30 && !seen.has(current); step++) {
    seen.add(current);
    const parent = doc.variableCollections[current]?.extends?.collectionId;
    if (!parent || !doc.variableCollections[parent]) return current;
    current = parent;
  }
  return current;
}

/** The extension a mode belongs to, if it is a mode of an extended collection. */
export function extensionOfMode(doc: Document, modeId: string): VariableCollection | null {
  for (const id in doc.variableCollections) {
    const collection = doc.variableCollections[id] as VariableCollection;
    if (collection.extends && collection.modes.some((mode) => mode.id === modeId)) return collection;
  }
  return null;
}

/** Whether a mode can be chosen for a collection: one of its own, or of an extension of it (at any depth). */
export function modeFitsCollection(doc: Document, collectionId: string, modeId: string): boolean {
  const collection = doc.variableCollections[collectionId];
  if (collection?.modes.some((mode) => mode.id === modeId)) return true;
  const extension = extensionOfMode(doc, modeId);
  return extension !== null && extension.id !== collectionId && baseCollectionOf(doc, extension.id) === baseCollectionOf(doc, collectionId);
}

/**
 * A variable's value in a mode: its own, or, for a mode of an extended
 * collection, the value the extension overrides, else the value in the mode
 * of the collection it extends that the mode stands for.
 */
export function variableValueIn(doc: Document, variable: Variable, modeId: string): VariableValue | undefined {
  let mode = modeId;
  for (let step = 0; step < 30; step++) {
    const own = variable.valuesByMode[mode];
    if (own !== undefined) return own;
    const extension = extensionOfMode(doc, mode);
    if (!extension?.extends) return undefined;
    const value = extension.overrides?.[variable.id]?.[mode];
    if (value !== undefined && fits(variable, value)) return value;
    const parentMode = extension.extends.modes[mode];
    if (!parentMode) return undefined;
    mode = parentMode;
  }
  return undefined;
}

function fits(variable: Variable, value: VariableValue): boolean {
  if (typeof value === 'object' && value !== null && 'alias' in value) return true;
  if (variable.type === 'COLOR') return typeof value === 'object' && value !== null && 'r' in value;
  if (variable.type === 'FLOAT') return typeof value === 'number';
  if (variable.type === 'STRING') return typeof value === 'string';
  if (variable.type === 'TIMING') return typeof value === 'number' && value >= 0;
  if (variable.type === 'EASING') return isEasing(value);
  return typeof value === 'boolean';
}

/** The extensions of a collection, directly. */
export function extensionsOf(doc: Document, collectionId: string): VariableCollection[] {
  return Object.values(doc.variableCollections)
    .filter((collection) => collection.extends?.collectionId === collectionId)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The variables an extension has: those of the collection it is based on. */
export function extendedVariables(doc: Document, extensionId: string): Variable[] {
  const base = baseCollectionOf(doc, extensionId);
  return Object.values(doc.variables)
    .filter((variable) => variable.collectionId === base)
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** Makes an extended collection of a collection (the file's own or a library's): one mode for each of the parent's, named the same, overriding nothing yet. */
export function createExtendedCollection(doc: Document, parentId: string, name?: string): { doc: Document; id: string } | null {
  const parent = doc.variableCollections[parentId];
  if (!parent) return null;
  const taken = new Set(Object.values(doc.variableCollections).map((c) => c.name));
  let chosen = name?.trim() || `${parent.name} (extended)`;
  for (let n = 2; taken.has(chosen); n++) chosen = `${name?.trim() || `${parent.name} (extended)`} ${n}`;
  const modes = parent.modes.map((mode) => ({ id: createId(), name: mode.name }));
  const map: Record<string, string> = {};
  modes.forEach((mode, index) => (map[mode.id] = (parent.modes[index] as { id: string }).id));
  const collection: VariableCollection = { id: createId(), name: chosen, modes, remote: null, extends: { collectionId: parentId, modes: map } };
  return { doc: setTable(doc, 'variableCollections', { [collection.id]: collection }), id: collection.id };
}

/** Overrides a variable's value in a mode of an extension, or with null goes back to the parent's value. */
export function setExtendedValue(doc: Document, extensionId: string, variableId: string, modeId: string, value: VariableValue | null): Document {
  const extension = doc.variableCollections[extensionId];
  const variable = doc.variables[variableId];
  if (!extension?.extends || extension.remote || !variable || !extension.modes.some((mode) => mode.id === modeId)) return doc;
  if (variable.collectionId !== baseCollectionOf(doc, extensionId)) return doc;
  if (value !== null && !fits(variable, value)) return doc;
  const overrides = { ...extension.overrides };
  const byMode = { ...overrides[variableId] };
  if (value === null) delete byMode[modeId];
  else byMode[modeId] = value;
  if (Object.keys(byMode).length > 0) overrides[variableId] = byMode;
  else delete overrides[variableId];
  const next: VariableCollection = { ...extension };
  if (Object.keys(overrides).length > 0) next.overrides = overrides;
  else delete next.overrides;
  return setTable(doc, 'variableCollections', { [extensionId]: next });
}

/**
 * Brings an extension's modes in step with its parent after the parent
 * changed (a library update that added or removed a mode): a mode for each
 * new one, and modes that stand for none any more are dropped.
 */
export function syncExtendedModes(doc: Document, extensionId: string): Document {
  const extension = doc.variableCollections[extensionId];
  const parent = extension?.extends ? doc.variableCollections[extension.extends.collectionId] : undefined;
  if (!extension?.extends || !parent || extension.remote) return doc;
  const parentModes = new Set(parent.modes.map((mode) => mode.id));
  const map: Record<string, string> = {};
  const modes = extension.modes.filter((mode) => {
    const target = extension.extends?.modes[mode.id];
    if (!target || !parentModes.has(target)) return false;
    map[mode.id] = target;
    return true;
  });
  const covered = new Set(Object.values(map));
  for (const mode of parent.modes) {
    if (covered.has(mode.id)) continue;
    const id = createId();
    modes.push({ id, name: mode.name });
    map[id] = mode.id;
  }
  if (modes.length === 0) return doc;
  const same = modes.length === extension.modes.length && modes.every((mode, i) => mode.id === extension.modes[i]?.id);
  if (same) return doc;
  return setTable(doc, 'variableCollections', { [extensionId]: { ...extension, modes, extends: { collectionId: parent.id, modes: map } } });
}
