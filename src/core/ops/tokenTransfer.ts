import { createId } from '../ids';
import { setTable } from '../document/mutate';
import type { Document, Style, Variable, VariableCollection, VariableValue } from '../document/schema';
import { mapMotionStyle } from '../prototype/motionTokens';
import { repairDocument } from '../document/validate';

/**
 * Copying styles and variable collections from one file to another, with the
 * clipboard (copy in one file, paste in the other) or by choosing them in
 * another file ("Import from file…"). What arrives is the file's own: new IDs,
 * no link to where it came from. A variable standing for one that is not
 * copied takes the value it stood for; a style's binding to a variable that
 * is not copied is dropped (the style keeps its values).
 */

export const TOKEN_CLIP_KIND = 'evora/tokens';

export interface TokenClip {
  kind: typeof TOKEN_CLIP_KIND;
  version: 1;
  styles: Style[];
  collections: VariableCollection[];
  variables: Variable[];
}

export interface TokenChoice {
  styles?: readonly string[];
  /** Whole collections, with all their variables. */
  collections?: readonly string[];
}

/** The value a variable has in a mode, following what it stands for: in the same mode in its own collection, otherwise in the first mode. */
function literal(doc: Document, variable: Variable, modeId: string): VariableValue | undefined {
  let current: Variable | undefined = variable;
  let mode = modeId;
  for (let step = 0; current && step < 30; step++) {
    const value: VariableValue | undefined = current.valuesByMode[mode] ?? Object.values(current.valuesByMode)[0];
    if (!(typeof value === 'object' && value !== null && 'alias' in value)) return value;
    const next: Variable | undefined = doc.variables[value.alias];
    if (!next) return undefined;
    if (next.collectionId !== current.collectionId) mode = doc.variableCollections[next.collectionId]?.modes[0]?.id ?? mode;
    current = next;
  }
  return undefined;
}

/** What to put on the clipboard for the chosen styles and collections. */
export function copyTokens(doc: Document, choice: TokenChoice): TokenClip {
  const styles = (choice.styles ?? []).map((id) => doc.styles[id]).filter((style): style is Style => Boolean(style));
  // An extended collection comes with what it extends (extended.ts), which holds its variables.
  const wanted: string[] = [];
  for (const id of choice.collections ?? []) {
    for (let current: string | undefined = id, step = 0; current && step < 30 && !wanted.includes(current); step++) {
      wanted.push(current);
      current = doc.variableCollections[current]?.extends?.collectionId;
    }
  }
  const collections = wanted.map((id) => doc.variableCollections[id]).filter((c): c is VariableCollection => Boolean(c));
  const chosen = new Set(collections.map((c) => c.id));
  const variables = Object.values(doc.variables).filter((variable) => chosen.has(variable.collectionId));
  const copied = new Set(variables.map((variable) => variable.id));
  const out: Variable[] = variables.map((variable) => {
    const valuesByMode: Record<string, VariableValue> = {};
    for (const mode in variable.valuesByMode) {
      const value = variable.valuesByMode[mode] as VariableValue;
      const isAlias = typeof value === 'object' && value !== null && 'alias' in value;
      valuesByMode[mode] = isAlias && !copied.has(value.alias) ? (literal(doc, variable, mode) ?? value) : value;
    }
    return { ...variable, valuesByMode };
  });
  return { kind: TOKEN_CLIP_KIND, version: 1, styles, collections, variables: out };
}

/** The text put on the system clipboard. */
export function tokenClipText(clip: TokenClip): string {
  return JSON.stringify(clip);
}

/** Reads a clipboard text as styles and variables, checked like a file; null when it is not one. */
export function parseTokenClip(text: string): TokenClip | null {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || (raw as { kind?: unknown }).kind !== TOKEN_CLIP_KIND) return null;
  const given = raw as { styles?: unknown; collections?: unknown; variables?: unknown };
  const table = (list: unknown): Record<string, unknown> => {
    const out: Record<string, unknown> = {};
    if (Array.isArray(list)) for (const entry of list) if (typeof entry === 'object' && entry !== null && typeof (entry as { id?: unknown }).id === 'string') out[(entry as { id: string }).id] = entry;
    return out;
  };
  const clean = repairDocument({ id: 'clip', name: 'clip', nodes: {}, assets: {}, styles: table(given.styles), variables: table(given.variables), variableCollections: table(given.collections) }).doc;
  return { kind: TOKEN_CLIP_KIND, version: 1, styles: Object.values(clean.styles), collections: Object.values(clean.variableCollections), variables: Object.values(clean.variables) };
}

function uniqueName(taken: Set<string>, name: string): string {
  if (!taken.has(name)) return name;
  for (let n = 2; ; n++) if (!taken.has(`${name} ${n}`)) return `${name} ${n}`;
}

/**
 * Adds what was copied to a document as its own. A name already used gets a
 * number ("Brand 2"), or with `skipExisting` the item is left out.
 */
export function pasteTokens(doc: Document, clip: TokenClip, options: { skipExisting?: boolean } = {}): { doc: Document; styles: number; collections: number; variables: number } {
  const ids = new Map<string, string>();
  for (const entry of [...clip.styles, ...clip.collections, ...clip.variables]) ids.set(entry.id, createId());
  const styleNames = new Set(Object.values(doc.styles).map((style) => `${style.type}\u0000${style.name}`));
  const collectionNames = new Set(Object.values(doc.variableCollections).map((c) => c.name));
  const collections: Record<string, VariableCollection> = {};
  const modeIds = new Map<string, string>();
  const skipped = new Set<string>();
  for (const collection of clip.collections) {
    if (options.skipExisting && collectionNames.has(collection.name)) {
      skipped.add(collection.id);
      continue;
    }
    const name = uniqueName(collectionNames, collection.name);
    collectionNames.add(name);
    const modes = collection.modes.map((mode) => {
      const id = createId();
      modeIds.set(mode.id, id);
      return { id, name: mode.name };
    });
    const id = ids.get(collection.id) as string;
    const { remote: _remote, extends: _extends, overrides: _overrides, ...rest } = collection;
    collections[id] = { ...rest, id, name, modes, remote: null, ...(collection.variableOrder ? { variableOrder: collection.variableOrder.map((v) => ids.get(v) ?? v) } : {}) };
  }
  // An extended collection stays one where what it extends came along: its modes and overrides point at the new IDs.
  for (const collection of clip.collections) {
    const id = ids.get(collection.id) as string;
    const made = collections[id];
    const parent = collection.extends ? ids.get(collection.extends.collectionId) : undefined;
    if (!made || !collection.extends || !parent || !collections[parent]) continue;
    const modes: Record<string, string> = {};
    for (const mode in collection.extends.modes) {
      const own = modeIds.get(mode);
      const target = modeIds.get(collection.extends.modes[mode] as string);
      if (own && target) modes[own] = target;
    }
    const overrides: Record<string, Record<string, VariableValue>> = {};
    for (const variableId in collection.overrides ?? {}) {
      const byMode: Record<string, VariableValue> = {};
      for (const mode in collection.overrides?.[variableId]) {
        const value = collection.overrides[variableId]?.[mode] as VariableValue;
        const isAlias = typeof value === 'object' && value !== null && 'alias' in value;
        if (isAlias && !ids.has(value.alias)) continue;
        if (modeIds.has(mode)) byMode[modeIds.get(mode) as string] = isAlias ? { alias: ids.get(value.alias) as string } : value;
      }
      if (ids.has(variableId) && Object.keys(byMode).length > 0) overrides[ids.get(variableId) as string] = byMode;
    }
    collections[id] = { ...made, extends: { collectionId: parent, modes }, ...(Object.keys(overrides).length > 0 ? { overrides } : {}) };
  }
  const variables: Record<string, Variable> = {};
  for (const variable of clip.variables) {
    if (skipped.has(variable.collectionId) || !ids.has(variable.collectionId)) continue;
    const id = ids.get(variable.id) as string;
    const valuesByMode: Record<string, VariableValue> = {};
    for (const mode in variable.valuesByMode) {
      const value = variable.valuesByMode[mode] as VariableValue;
      const isAlias = typeof value === 'object' && value !== null && 'alias' in value;
      valuesByMode[modeIds.get(mode) ?? mode] = isAlias ? { alias: ids.get(value.alias) ?? value.alias } : value;
    }
    variables[id] = { ...variable, id, collectionId: ids.get(variable.collectionId) as string, valuesByMode, remote: null };
  }
  const styles: Record<string, Style> = {};
  for (const style of clip.styles) {
    const key = `${style.type}\u0000${style.name}`;
    if (options.skipExisting && styleNames.has(key)) continue;
    const name = uniqueName(new Set([...styleNames].filter((k) => k.startsWith(`${style.type}\u0000`)).map((k) => k.slice(style.type.length + 1))), style.name);
    styleNames.add(`${style.type}\u0000${name}`);
    const id = ids.get(style.id) as string;
    let boundVariables: Record<string, string> | undefined;
    for (const path in style.boundVariables ?? {}) {
      const target = ids.get((style.boundVariables as Record<string, string>)[path] as string);
      if (target && variables[target]) (boundVariables ??= {})[path] = target;
    }
    const { boundVariables: _bound, ...rest } = style;
    styles[id] = { ...rest, id, name, remote: null, ...(boundVariables ? { boundVariables } : {}), ...(style.motion ? { motion: mapMotionStyle(style.motion, (from) => (variables[ids.get(from) ?? ''] ? ids.get(from) : undefined)) } : {}) };
  }
  let next = setTable(doc, 'variableCollections', collections);
  next = setTable(next, 'variables', variables);
  next = setTable(next, 'styles', styles);
  return { doc: next, styles: Object.keys(styles).length, collections: Object.keys(collections).length, variables: Object.keys(variables).length };
}

/** "Import from file…": the chosen styles and collections of another document, added to this one. */
export function importTokensFromDocument(doc: Document, other: Document, choice: TokenChoice): Document {
  return pasteTokens(doc, copyTokens(other, choice)).doc;
}
