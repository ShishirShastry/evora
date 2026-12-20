import { isComponent, isInstance, mirrorId, setOf } from '../components/instances';
import { setNodes, setTable } from '../document/mutate';
import { isPage, type DesignNode, type Document, type LayerNode, type NodeId, type Publication } from '../document/schema';
import { repairDocument } from '../document/validate';
import { getChildIds, getDescendantIds } from '../scene/tree';
import { swapInstances } from './components';
import { importLibrary, libraryUpdateItems } from './libraries';

/**
 * Library workflows of version 1.1 (Figma's "Accept updates from libraries"):
 * the Updates list item by item (components, styles, variables and
 * collections, each with what it was and what it becomes), taking some of
 * them or all, and updating one instance only to a component's new version.
 */

export interface LibrarySource {
  id: string;
  name: string;
  publication: Publication;
}

export type LibraryItemKind = 'component' | 'style' | 'variable' | 'collection';

export interface LibraryItemChange {
  kind: LibraryItemKind;
  /** Its ID in the library. */
  id: string;
  /** Its ID in this document. */
  localId: string;
  name: string;
  change: 'added' | 'modified' | 'removed';
  /** What the document holds now (null when it is new), and what it would hold (null when it goes). */
  before: unknown;
  after: unknown;
}

const TABLES = { style: 'styles', variable: 'variables', collection: 'variableCollections' } as const;

/** The page that holds a library in a document that uses it. */
export function libraryPageIdOf(libraryId: string): NodeId {
  return mirrorId(libraryId, 'library');
}

const PIN = 'evora:library';

/** Every change an update to `source` would bring, per item, components first, then by kind and name. */
export function libraryUpdateDetails(doc: Document, source: LibrarySource): LibraryItemChange[] {
  // Already at this version: nothing to take (a library page laid out here may differ from what was published by layout alone).
  const held = doc.nodes[libraryPageIdOf(source.id)];
  if (isPage(held) && held.library && held.library.version === source.publication.version && held.library.publishedAt === source.publication.publishedAt) return [];
  const updated = importLibrary(doc, source);
  const out: LibraryItemChange[] = [];
  for (const item of libraryUpdateItems(doc, source)) {
    if (item.change === 'removed' && isPinnedVersion(doc, item.id)) continue;
    const localId = item.change === 'removed' ? item.id : mirrorId(source.id, item.id);
    out.push({ kind: 'component', id: item.id, localId, name: item.name, change: item.change, before: doc.nodes[localId] ?? null, after: updated.nodes[localId] ?? null });
  }
  for (const kind of ['style', 'variable', 'collection'] as const) {
    const table = TABLES[kind];
    const back = new Map(Object.keys(source.publication[table]).map((id) => [mirrorId(source.id, id), id]));
    const rows: LibraryItemChange[] = [];
    const ids = new Set<string>();
    for (const id in doc[table]) if ((doc[table][id] as { remote: string | null }).remote === source.id) ids.add(id);
    for (const id in updated[table]) if ((updated[table][id] as { remote: string | null }).remote === source.id) ids.add(id);
    for (const localId of ids) {
      const before = doc[table][localId] ?? null;
      const after = updated[table][localId] ?? null;
      if (JSON.stringify(before) === JSON.stringify(after)) continue;
      const name = ((after ?? before) as { name: string }).name;
      rows.push({ kind, id: back.get(localId) ?? localId, localId, name, change: before === null ? 'added' : after === null ? 'removed' : 'modified', before, after });
    }
    out.push(...rows.sort((a, b) => a.name.localeCompare(b.name)));
  }
  return out;
}

/**
 * Takes the update of a library, all of it (`chosen` absent, or naming every
 * change) or the chosen items only, by `localId`. Taking only some leaves the
 * file at the version it had, so the rest is still offered. A variable taken
 * brings its collection; a collection brings its variables. Instances updated
 * one by one (`updateInstanceOnly`) go back to the component when all is taken.
 */
export function applyLibraryUpdate(doc: Document, source: LibrarySource, chosen?: readonly string[]): Document {
  if (!chosen) return importLibrary(unpinInstances(doc, source.id), source);
  const details = libraryUpdateDetails(doc, source);
  if (details.every((item) => chosen.includes(item.localId))) return importLibrary(unpinInstances(doc, source.id), source);
  const picked = details.filter((item) => chosen.includes(item.localId));
  const updated = importLibrary(doc, source);
  let next = doc;
  const components = picked.filter((item) => item.kind === 'component').map((item) => item.id);
  if (components.length > 0) next = importLibrary(next, source, components);
  const rows: { styles: Record<string, unknown>; variables: Record<string, unknown>; variableCollections: Record<string, unknown> } = { styles: {}, variables: {}, variableCollections: {} };
  for (const item of picked) {
    if (item.kind === 'component') continue;
    rows[TABLES[item.kind]][item.localId] = item.after;
    if (item.kind === 'variable') {
      const collectionId = ((item.after ?? item.before) as { collectionId: string }).collectionId;
      if (!next.variableCollections[collectionId] || updated.variableCollections[collectionId]) rows.variableCollections[collectionId] = updated.variableCollections[collectionId] ?? null;
    }
    if (item.kind === 'collection') {
      for (const id in updated.variables) if (updated.variables[id]?.collectionId === item.localId) rows.variables[id] = updated.variables[id];
      for (const id in next.variables) if (next.variables[id]?.collectionId === item.localId && !updated.variables[id]) rows.variables[id] = null;
    }
  }
  next = setTable(next, 'variableCollections', rows.variableCollections as Record<string, Document['variableCollections'][string] | null>);
  next = setTable(next, 'variables', rows.variables as Record<string, Document['variables'][string] | null>);
  return setTable(next, 'styles', rows.styles as Record<string, Document['styles'][string] | null>);
}

/** The component an instance shows, and the root (the component or its set) of the library it is in. */
function rootOfComponent(doc: Document, componentId: NodeId): NodeId {
  return setOf(doc, componentId)?.id ?? componentId;
}

/**
 * Figma's "Update instance only" (right-click an instance whose component has
 * an update): this instance shows the component's new version, the others
 * stay as they are until the whole update is taken. The new version is kept
 * beside the old on the library's page, marked as pinned.
 */
export function updateInstanceOnly(doc: Document, source: LibrarySource, instanceId: NodeId): Document {
  const instance = doc.nodes[instanceId];
  if (!isInstance(instance) || instance.componentId === null) return doc;
  const componentId = instance.componentId;
  const pageId = libraryPageIdOf(source.id);
  const page = doc.nodes[pageId];
  if (!isPage(page)) return doc;
  const localRoot = rootOfComponent(doc, componentId);
  const libraryRoot = source.publication.roots.find((id) => mirrorId(source.id, id) === localRoot);
  if (libraryRoot === undefined) return doc;
  const version = source.publication.version;
  const pinnedId = (id: string): string => mirrorId(source.id, `${id}@v${version}`);
  // Already pinned to this version: nothing more to take.
  const pinnedRoot = pinnedId(libraryRoot);
  if (doc.nodes[pinnedRoot]) return swapTo(doc, instanceId, componentId, source, pinnedId);
  const under = new Set<string>();
  for (const id in source.publication.nodes) {
    let current: string = id;
    for (let step = 0; step < 1000; step++) {
      if (current === libraryRoot) {
        under.add(id);
        break;
      }
      const parent = source.publication.nodes[current]?.parentId;
      if (!parent) break;
      current = parent;
    }
  }
  if (under.size === 0) return doc;
  const ids = new Map<string, string>();
  for (const part of [source.publication.nodes, source.publication.styles, source.publication.variables, source.publication.variableCollections]) {
    for (const id in part) ids.set(id, under.has(id) ? pinnedId(id) : mirrorId(source.id, id));
  }
  const NOT_IDS = new Set(['characters', 'name', 'description', 'fontFamily']);
  const remap = (value: unknown): unknown => {
    if (typeof value === 'string') return ids.get(value) ?? value;
    if (Array.isArray(value)) return value.map(remap);
    if (typeof value !== 'object' || value === null) return value;
    const out: Record<string, unknown> = {};
    for (const key in value) {
      const entry = (value as Record<string, unknown>)[key];
      out[ids.get(key) ?? key] = NOT_IDS.has(key) ? entry : remap(entry);
    }
    return out;
  };
  const raw: Record<string, unknown> = { [pageId]: page };
  for (const id of under) {
    const node = remap(source.publication.nodes[id]) as Record<string, unknown>;
    if (id === libraryRoot) {
      node.parentId = pageId;
      node.pluginData = { ...(node.pluginData as object | undefined), [PIN]: { pinnedFrom: localRoot, version: String(version) } };
    }
    raw[node.id as string] = node;
  }
  // Checked as a file is: what the library offers is taken on no trust. The rest of the page is kept as it is.
  const clean = repairDocument({ id: doc.id, name: doc.name, nodes: raw, assets: doc.assets, styles: doc.styles, variables: doc.variables, variableCollections: doc.variableCollections }).doc;
  const changes: Record<NodeId, DesignNode> = {};
  for (const id of [pinnedRoot, ...getDescendantIds(clean, pinnedRoot)]) if (clean.nodes[id]) changes[id] = clean.nodes[id] as DesignNode;
  return swapTo(setNodes(doc, changes), instanceId, componentId, source, pinnedId);
}

function swapTo(doc: Document, instanceId: NodeId, componentId: NodeId, source: LibrarySource, pinnedId: (id: string) => string): Document {
  const libraryId = Object.keys(source.publication.nodes).find((id) => mirrorId(source.id, id) === componentId);
  const target = libraryId === undefined ? undefined : pinnedId(libraryId);
  if (target === undefined || !isComponent(doc.nodes[target])) return doc;
  return swapInstances(doc, [instanceId], target);
}

/** Whether a component or set on a library's page is a newer version pinned for some instances only. */
export function isPinnedVersion(doc: Document, id: NodeId): boolean {
  const node = doc.nodes[id] as (LayerNode & { pluginData?: Record<string, Record<string, string>> }) | undefined;
  return Boolean(node?.pluginData?.[PIN]?.pinnedFrom);
}

/** The instances updated one by one in a library, which a full update brings back to the component: their IDs. */
export function pinnedInstances(doc: Document, libraryId: string): NodeId[] {
  const pageId = libraryPageIdOf(libraryId);
  if (!isPage(doc.nodes[pageId])) return [];
  const pinned = new Set<NodeId>();
  for (const root of getChildIds(doc, pageId)) if (isPinnedVersion(doc, root)) for (const id of [root, ...getDescendantIds(doc, root)]) pinned.add(id);
  const out: NodeId[] = [];
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (isInstance(node) && node.componentId !== null && pinned.has(node.componentId) && !pinned.has(id)) out.push(id);
  }
  return out.sort();
}

/** Puts instances updated one by one back on the component they came from, and drops the pinned copies. */
export function unpinInstances(doc: Document, libraryId: string): Document {
  const pageId = libraryPageIdOf(libraryId);
  if (!isPage(doc.nodes[pageId])) return doc;
  const roots = getChildIds(doc, pageId).filter((id) => isPinnedVersion(doc, id));
  if (roots.length === 0) return doc;
  let next = doc;
  for (const root of roots) {
    const from = ((doc.nodes[root] as { pluginData?: Record<string, Record<string, string>> }).pluginData?.[PIN]?.pinnedFrom ?? '') as NodeId;
    // The variant of the same name in the set it came from, or the component itself.
    const byName = new Map<string, NodeId>();
    for (const id of [from, ...(doc.nodes[from] ? getDescendantIds(doc, from) : [])]) if (isComponent(doc.nodes[id])) byName.set((doc.nodes[id] as LayerNode).name, id);
    const inRoot = new Set([root, ...getDescendantIds(doc, root)]);
    for (const id in next.nodes) {
      const node = next.nodes[id];
      if (!isInstance(node) || node.componentId === null || !inRoot.has(node.componentId) || inRoot.has(id)) continue;
      const target = byName.get((doc.nodes[node.componentId] as LayerNode).name) ?? (isComponent(doc.nodes[from]) ? from : undefined);
      if (target) next = swapInstances(next, [id], target);
    }
    const drop: Record<NodeId, null> = {};
    for (const id of inRoot) drop[id] = null;
    next = setNodes(next, drop);
  }
  return next;
}
