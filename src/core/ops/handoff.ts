import { changedIds } from '../document/changes';
import { instanceOf, isInstance } from '../components/instances';
import { patchNodes } from '../document/mutate';
import {
  isFrame,
  isLayer,
  type Annotation,
  ANNOTATION_CATEGORIES,
  type AnnotationCategory,
  type AnnotationCategoryDef,
  type AnnotationProperty,
  type BuiltInAnnotationCategory,
  type NodePatch,
  type CodeConnect,
  type DesignNode,
  type DevHandoff,
  type DevResource,
  type DevStatus,
  type Document,
  type LayerNode,
  type LayerPatch,
  type NodeId,
} from '../document/schema';
import { repairNode } from '../document/validate';
import { createId } from '../ids';
import { nodesThat, shownInPaintOrder } from '../scene/facts';
import { getAncestorIds, getDescendantIds, getLibraryPages, getPageIdOf, getPages } from '../scene/tree';

/**
 * Handing a design to developers: marking what is ready, leaving notes on
 * layers, attaching links, and saying how a component is known in code.
 */

/** What goes with a status when it is set: a note ("Done with changes: …"), who set it and when. */
export interface DevStatusInfo {
  note?: string;
  by?: string;
  /** ISO time; now when absent. */
  at?: string;
}

/** The fields of a layer that are about its handoff, not its design: editing them never marks a layer changed. */
const HANDOFF_KEYS = new Set(['devStatus', 'devHandoff', 'annotations', 'devResources', 'codeConnect', 'exportSettings']);

/** The layer and everything in it, as JSON of their nodes by ID, without their own handoff records. */
export function handoffSnapshot(doc: Document, id: NodeId): string {
  const nodes: Record<NodeId, DesignNode> = {};
  for (const each of [id, ...getDescendantIds(doc, id)]) {
    const node = doc.nodes[each];
    if (!isLayer(node)) continue;
    const { devHandoff: _record, ...rest } = node;
    nodes[each] = rest as DesignNode;
  }
  return JSON.stringify(nodes);
}

/**
 * Marks layers as ready for development, changed since, as built, or as
 * none of these. Marking a layer ready keeps a snapshot of it (with
 * everything in it), so that what changes later can be compared; the
 * other statuses keep the snapshot taken when it was marked ready.
 */
export function setDevStatus(doc: Document, ids: readonly NodeId[], status: DevStatus, info: DevStatusInfo = {}): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  const at = info.at ?? new Date().toISOString();
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    if (status === 'NONE') {
      patches[id] = { devStatus: status, devHandoff: undefined } as LayerPatch;
      continue;
    }
    const record: DevHandoff = { note: info.note?.trim() ?? '', markedAt: at };
    if (info.by) record.markedBy = info.by;
    const snapshot = status === 'READY' ? handoffSnapshot(doc, id) : node.devHandoff?.snapshot;
    if (snapshot) record.snapshot = snapshot;
    patches[id] = { devStatus: status, devHandoff: record } as LayerPatch;
  }
  return patchNodes(doc, patches);
}

/** Whether a node's design changed between two versions of it: any field that is not about handoff. */
function designChanged(before: DesignNode | undefined, after: DesignNode | undefined): boolean {
  if (!before || !after) return before !== after;
  const a = before as unknown as Record<string, unknown>;
  const b = after as unknown as Record<string, unknown>;
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (HANDOFF_KEYS.has(key) || a[key] === b[key]) continue;
    if (JSON.stringify(a[key]) !== JSON.stringify(b[key])) return true;
  }
  return false;
}

/**
 * After an edit (`previous` → `next`), marks CHANGED every layer that was
 * ready or completed and that was edited, or has something in it that was
 * edited, added or removed. Edits to notes, links and statuses do not count.
 * Returns `next` itself when nothing is marked.
 */
export function markChanged(previous: Document, next: Document): Document {
  if (previous === next || previous.nodes === next.nodes) return next;
  const touched = new Set<NodeId>();
  const consider = (id: NodeId, before: DesignNode | undefined, after: DesignNode | undefined): void => {
    if (before === after || !designChanged(before, after)) return;
    // A layer added or removed changes what it is in; one moved changes both places.
    const doc = after ? next : previous;
    for (const each of [id, ...getAncestorIds(doc, id)]) touched.add(each);
    if (before && after && before.parentId !== after.parentId) for (const each of getAncestorIds(previous, id)) touched.add(each);
  };
  for (const id of changedIds(previous.nodes, next.nodes)) consider(id, previous.nodes[id], next.nodes[id]);
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of touched) {
    const node = next.nodes[id];
    if (isLayer(node) && (node.devStatus === 'READY' || node.devStatus === 'COMPLETED') && (previous.nodes[id] as LayerNode | undefined)?.devStatus === node.devStatus) patches[id] = { devStatus: 'CHANGED' } as LayerPatch;
  }
  return Object.keys(patches).length > 0 ? patchNodes(next, patches) : next;
}

/** How the list of marked layers is ordered. */
export type DevStatusSort = 'NAME' | 'PAGE' | 'RECENT';

/** The layers of a document that are marked for development, page by page, by name; filtered to some statuses and sorted as asked. */
export function devStatusList(doc: Document, options: { statuses?: readonly DevStatus[]; sort?: DevStatusSort } = {}): { pageId: NodeId; layer: LayerNode }[] {
  const out: { pageId: NodeId; layer: LayerNode }[] = [];
  const wanted = options.statuses ? new Set(options.statuses) : null;
  // Drawn over the canvas on every frame: only the marked layers are looked at, never the whole file.
  const byPage = new Map<NodeId, LayerNode[]>();
  for (const id of nodesThat(doc.nodes, 'marked for development', (node) => isLayer(node) && node.devStatus !== 'NONE')) {
    const node = doc.nodes[id];
    const pageId = getPageIdOf(doc, id);
    if (!isLayer(node) || pageId === null || (wanted && !wanted.has(node.devStatus))) continue;
    const found = byPage.get(pageId);
    if (found) found.push(node);
    else byPage.set(pageId, [node]);
  }
  for (const page of byPage.size === 0 ? [] : getPages(doc)) {
    const found = byPage.get(page.id) ?? [];
    found.sort((a, b) => a.name.localeCompare(b.name) || (a.id < b.id ? -1 : 1));
    for (const layer of found) out.push({ pageId: page.id, layer });
  }
  if (options.sort === 'NAME') out.sort((a, b) => a.layer.name.localeCompare(b.layer.name) || (a.layer.id < b.layer.id ? -1 : 1));
  if (options.sort === 'RECENT') out.sort((a, b) => (b.layer.devHandoff?.markedAt ?? '').localeCompare(a.layer.devHandoff?.markedAt ?? ''));
  return out;
}

/** How many layers have each status. */
export function devStatusCounts(doc: Document): Record<DevStatus, number> {
  const counts: Record<DevStatus, number> = { NONE: 0, READY: 0, CHANGED: 0, COMPLETED: 0 };
  for (const { layer } of devStatusList(doc)) counts[layer.devStatus]++;
  return counts;
}

/** One property of one layer that differs since the layer was marked ready. */
export interface PropertyChange {
  id: NodeId;
  name: string;
  kind: 'added' | 'removed' | 'changed';
  /** Each changed property with its value then and now, as short text. */
  props: { prop: string; before: string; after: string }[];
}

const shortValue = (value: unknown): string => {
  if (value === undefined) return '—';
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.length > 120 ? `${text.slice(0, 117)}…` : text;
};

/**
 * The document as it was when a layer was marked ready: its snapshot put
 * back in place of the layer and everything in it now. Null when the layer
 * has no snapshot (it was never marked ready, or the file is older).
 */
export function handoffBaseline(doc: Document, id: NodeId): Document | null {
  const node = doc.nodes[id];
  const snapshot = isLayer(node) ? node.devHandoff?.snapshot : undefined;
  if (!snapshot) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(snapshot);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const nodes: Record<NodeId, DesignNode> = { ...doc.nodes };
  for (const each of [id, ...getDescendantIds(doc, id)]) delete nodes[each];
  for (const [each, raw] of Object.entries(parsed as Record<string, unknown>)) {
    const repaired = repairNode(each, raw);
    if (repaired && repaired.type !== 'PAGE') nodes[each] = repaired;
  }
  return { ...doc, nodes };
}

/** What changed in a layer (and everything in it) since it was marked ready: layer by layer, property by property, old value and new. */
export function handoffChanges(doc: Document, id: NodeId): { before: Document; changes: PropertyChange[] } | null {
  const before = handoffBaseline(doc, id);
  if (!before) return null;
  const ids = new Set<NodeId>([id, ...getDescendantIds(before, id), ...getDescendantIds(doc, id)]);
  const changes: PropertyChange[] = [];
  for (const each of ids) {
    const was = before.nodes[each];
    const is = doc.nodes[each];
    if (!was && is) changes.push({ id: each, name: is.name, kind: 'added', props: [] });
    else if (was && !is) changes.push({ id: each, name: was.name, kind: 'removed', props: [] });
    else if (was && is && designChanged(was, is)) {
      const a = was as unknown as Record<string, unknown>;
      const b = is as unknown as Record<string, unknown>;
      const props: PropertyChange['props'] = [];
      for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
        if (HANDOFF_KEYS.has(key) || JSON.stringify(a[key]) === JSON.stringify(b[key])) continue;
        props.push({ prop: key, before: shortValue(a[key]), after: shortValue(b[key]) });
      }
      changes.push({ id: each, name: is.name, kind: 'changed', props });
    }
  }
  changes.sort((x, y) => (x.id === id ? -1 : y.id === id ? 1 : x.name.localeCompare(y.name)));
  return { before, changes };
}

/** A line-by-line diff of two texts, as a unified diff writes it: "  same", "- old", "+ new". */
export function diffLines(before: string, after: string): string[] {
  const a = before === '' ? [] : before.split('\n');
  const b = after === '' ? [] : after.split('\n');
  // The longest common subsequence, by dynamic programming; code snippets are short.
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (table[i + 1]![j]! >= table[i]![j + 1]!) out.push(`- ${a[i++]}`);
    else out.push(`+ ${b[j++]}`);
  }
  while (i < a.length) out.push(`- ${a[i++]}`);
  while (j < b.length) out.push(`+ ${b[j++]}`);
  return out;
}

/** What a note is besides its text: its category and the properties pinned to it. */
export interface AnnotationExtras {
  category?: AnnotationCategory | null;
  properties?: readonly AnnotationProperty[];
}

function withExtras(annotation: Annotation, extras: AnnotationExtras): Annotation {
  const out: Annotation = { ...annotation };
  if (extras.category !== undefined) {
    if (extras.category === null) delete out.category;
    else out.category = extras.category;
  }
  if (extras.properties !== undefined) {
    if (extras.properties.length === 0) delete out.properties;
    else out.properties = [...new Set(extras.properties)];
  }
  return out;
}

/** Leaves a note on a layer, with a category and pinned properties if given. */
export function addAnnotation(doc: Document, layerId: NodeId, text: string, extras: AnnotationExtras = {}): { doc: Document; id: string } | null {
  const node = doc.nodes[layerId];
  if (!isLayer(node)) return null;
  const annotation = withExtras({ id: createId(), text }, extras);
  return { doc: patchNodes(doc, { [layerId]: { annotations: [...node.annotations, annotation] } }), id: annotation.id };
}

/** Changes a note's text (a string) or its category and pinned properties. */
export function updateAnnotation(doc: Document, layerId: NodeId, annotationId: string, change: string | (AnnotationExtras & { text?: string })): Document {
  const node = doc.nodes[layerId];
  if (!isLayer(node) || !node.annotations.some((annotation) => annotation.id === annotationId)) return doc;
  const edit = typeof change === 'string' ? { text: change } : change;
  return patchNodes(doc, {
    [layerId]: { annotations: node.annotations.map((annotation) => (annotation.id === annotationId ? withExtras(edit.text === undefined ? annotation : { ...annotation, text: edit.text }, edit) : annotation)) },
  });
}

/**
 * The notes and links a layer shows: its own, then those of the component
 * it is an instance of (or, for a layer inside an instance, of the layer it
 * mirrors), which every instance inherits as in Figma.
 */
export function inheritedHandoff(doc: Document, id: NodeId): { annotations: Annotation[]; devResources: DevResource[]; from: string | null } {
  const node = doc.nodes[id];
  if (!isLayer(node)) return { annotations: [], devResources: [], from: null };
  const sourceId = isInstance(node) ? node.componentId : instanceOf(doc, id) ? node.sourceId : null;
  const source = sourceId ? doc.nodes[sourceId] : undefined;
  if (!isLayer(source) || source.id === id) return { annotations: [], devResources: [], from: null };
  return { annotations: source.annotations, devResources: source.devResources, from: source.name };
}

export function removeAnnotation(doc: Document, layerId: NodeId, annotationId: string): Document {
  const node = doc.nodes[layerId];
  if (!isLayer(node) || !node.annotations.some((annotation) => annotation.id === annotationId)) return doc;
  return patchNodes(doc, { [layerId]: { annotations: node.annotations.filter((annotation) => annotation.id !== annotationId) } });
}

/** A note with the layer it is on and its number on the page: notes are numbered from 1 in the order the layers are painted. */
export interface PlacedAnnotation {
  number: number;
  layerId: NodeId;
  annotation: Annotation;
}

/** Every note on a page, numbered; only those of some categories when asked (a note with none counts as Development). */
export function annotationsOn(doc: Document, pageId: NodeId, categories?: readonly AnnotationCategory[]): PlacedAnnotation[] {
  const out: PlacedAnnotation[] = [];
  const wanted = categories ? new Set(categories) : null;
  const annotated = nodesThat(doc.nodes, 'annotated', (node) => isLayer(node) && node.annotations.length > 0);
  // In the order of the page, a layer before what is in it; hidden ones count too.
  for (const id of annotated.size === 0 ? [] : shownInPaintOrder(doc, pageId, annotated, true)) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    for (const annotation of node.annotations) if (!wanted || wanted.has(annotation.category ?? 'DEVELOPMENT')) out.push({ number: out.length + 1, layerId: id, annotation });
  }
  return out;
}

/** The colour each built-in category of note is drawn in. */
export const ANNOTATION_COLORS: Record<BuiltInAnnotationCategory, string> = { DEVELOPMENT: '#2563eb', INTERACTION: '#9333ea', ACCESSIBILITY: '#16a34a', CONTENT: '#ea580c' };
export const ANNOTATION_LABELS: Record<BuiltInAnnotationCategory, string> = { DEVELOPMENT: 'Development', INTERACTION: 'Interaction', ACCESSIBILITY: 'Accessibility', CONTENT: 'Content' };
/** The colour of a note with no category (or one whose category was taken away). */
export const UNCATEGORIZED_COLOR = '#f59e0b';

/** The four categories a file starts with. */
export function defaultAnnotationCategories(): AnnotationCategoryDef[] {
  return ANNOTATION_CATEGORIES.map((id) => ({ id, label: ANNOTATION_LABELS[id], color: ANNOTATION_COLORS[id] }));
}

/**
 * The file's annotation categories, in their order: those kept with the
 * pages (the first page that has the list), or the four built in when the
 * file never changed them.
 */
export function annotationCategoryList(doc: Document): AnnotationCategoryDef[] {
  for (const page of getPages(doc)) if (page.annotationCategories) return page.annotationCategories;
  return defaultAnnotationCategories();
}

/** A category of the file by its ID, or null when there is none of that ID (it was deleted, or the note has none). */
export function annotationCategoryOf(doc: Document, id: string | undefined): AnnotationCategoryDef | null {
  if (!id) return null;
  return annotationCategoryList(doc).find((category) => category.id === id) ?? null;
}

/** The colour a note is drawn in: its category's, or amber for one with none. */
export function annotationColor(doc: Document, annotation: Annotation): string {
  return annotationCategoryOf(doc, annotation.category)?.color ?? UNCATEGORIZED_COLOR;
}

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

/** Keeps the list on every page, so that whichever page is first, and any page that is copied or synced alone, has it. */
function setCategoryList(doc: Document, list: readonly AnnotationCategoryDef[]): Document {
  const patches: Record<NodeId, NodePatch> = {};
  for (const page of getPages(doc)) patches[page.id] = { annotationCategories: list.map((category) => ({ ...category })) };
  return patchNodes(doc, patches);
}

/** Makes an annotation category with a name and a colour (#rrggbb). Returns null for an empty name or a colour that is not one. */
export function addAnnotationCategory(doc: Document, label: string, color: string): { doc: Document; id: string } | null {
  const name = label.trim();
  if (!name || !HEX_COLOR.test(color)) return null;
  const id = createId();
  return { doc: setCategoryList(doc, [...annotationCategoryList(doc), { id, label: name.slice(0, 100), color: color.toLowerCase() }]), id };
}

/** Renames or recolours a category (built in or made). */
export function updateAnnotationCategory(doc: Document, id: string, change: { label?: string; color?: string }): Document {
  const list = annotationCategoryList(doc);
  const at = list.findIndex((category) => category.id === id);
  if (at < 0) return doc;
  const current = list[at] as AnnotationCategoryDef;
  const label = change.label !== undefined && change.label.trim() ? change.label.trim().slice(0, 100) : current.label;
  const color = change.color !== undefined && HEX_COLOR.test(change.color) ? change.color.toLowerCase() : current.color;
  if (label === current.label && color === current.color) return doc;
  return setCategoryList(doc, list.map((category, index) => (index === at ? { ...category, label, color } : category)));
}

/** Deletes a category: the notes that had it keep their text and have no category. */
export function removeAnnotationCategory(doc: Document, id: string): Document {
  const list = annotationCategoryList(doc);
  if (!list.some((category) => category.id === id)) return doc;
  let next = setCategoryList(doc, list.filter((category) => category.id !== id));
  const patches: Record<NodeId, LayerPatch> = {};
  for (const nodeId in next.nodes) {
    const node = next.nodes[nodeId];
    if (!isLayer(node) || !node.annotations.some((annotation) => annotation.category === id)) continue;
    patches[nodeId] = {
      annotations: node.annotations.map((annotation) => {
        if (annotation.category !== id) return annotation;
        const { category: _gone, ...rest } = annotation;
        return rest;
      }),
    };
  }
  next = patchNodes(next, patches);
  return next;
}

/** Moves a category to another place in the list (the order menus and filters show them in). */
export function moveAnnotationCategory(doc: Document, id: string, to: number): Document {
  const list = [...annotationCategoryList(doc)];
  const at = list.findIndex((category) => category.id === id);
  if (at < 0) return doc;
  const [moved] = list.splice(at, 1);
  list.splice(Math.max(0, Math.min(list.length, to)), 0, moved as AnnotationCategoryDef);
  return setCategoryList(doc, list);
}

/** A web address that is safe to follow from the application: http, https or mailto, and nothing that runs. */
export function safeUrl(url: string): string | null {
  const trimmed = url.trim();
  return /^(https?:\/\/|mailto:)[^\s]+$/i.test(trimmed) ? trimmed : null;
}

/** Attaches a link to a layer. The address must be one that is safe to follow. */
export function addDevResource(doc: Document, layerId: NodeId, name: string, url: string): { doc: Document; id: string } | null {
  const node = doc.nodes[layerId];
  const address = safeUrl(url);
  if (!isLayer(node) || address === null) return null;
  const resource: DevResource = { id: createId(), name: name.trim() || address, url: address };
  return { doc: patchNodes(doc, { [layerId]: { devResources: [...node.devResources, resource] } }), id: resource.id };
}

export function removeDevResource(doc: Document, layerId: NodeId, resourceId: string): Document {
  const node = doc.nodes[layerId];
  if (!isLayer(node) || !node.devResources.some((resource) => resource.id === resourceId)) return doc;
  return patchNodes(doc, { [layerId]: { devResources: node.devResources.filter((resource) => resource.id !== resourceId) } });
}

/** Says how a component (or a set, for all its variants) is known in code, or with null takes that away. */
export function setCodeConnect(doc: Document, componentId: NodeId, connect: CodeConnect | null): Document {
  const node = doc.nodes[componentId];
  if (!isFrame(node) || (node.kind !== 'COMPONENT' && node.kind !== 'COMPONENT_SET')) return doc;
  // What came from a library is described in the library.
  if (getLibraryPages(doc).some((page) => getDescendantIds(doc, page.id).includes(componentId))) return doc;
  const cleaned = connect && (connect.component.trim() || connect.snippet.trim()) ? { component: connect.component.trim(), source: connect.source.trim(), snippet: connect.snippet } : null;
  return patchNodes(doc, { [componentId]: { codeConnect: cleaned } });
}
