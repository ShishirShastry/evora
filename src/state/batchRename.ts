import { getChildIds, getPageIdOf, isLayer, patchNodes, type Document, type LayerPatch, type NodeId } from '../core';
import type { EditorStore } from './editorStore';

/**
 * Renaming several layers at once, as in Figma's "Rename layers": an optional
 * find and replace in each name, then a pattern for the new name in which
 *   $&   is the current name (after the replace),
 *   $n   is the layer's number, $nn and $nnn that number padded with zeros,
 *   $N   is how many layers are being renamed,
 *   $$   is a dollar sign.
 * The numbers count from the start number down the layers panel (ascending)
 * or up it (descending).
 */

export interface BatchRenameOptions {
  /** The pattern for the new name; empty keeps the name (after the replace). */
  renameTo: string;
  /** Text to find in each name; empty finds nothing. */
  match: string;
  replace: string;
  /** The match is a regular expression; its replacement can use $1 and so on. */
  regex: boolean;
  matchCase: boolean;
  start: number;
  order: 'ascending' | 'descending';
}

export const DEFAULT_BATCH_RENAME: BatchRenameOptions = { renameTo: '$&', match: '', replace: '', regex: false, matchCase: false, start: 1, order: 'ascending' };

/** Batch rename asks for its dialog with this event. */
export const BATCH_RENAME_EVENT = 'evora:batch-rename';

export function openBatchRename(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(BATCH_RENAME_EVENT));
}

/** Expands $&, $n…, $N and $$ in a pattern. */
export function expandRenamePattern(pattern: string, current: string, number: number, count: number): string {
  return pattern.replace(/\$(\$|&|N|n+)/g, (_token, what: string) => {
    if (what === '$') return '$';
    if (what === '&') return current;
    if (what === 'N') return String(count);
    const digits = String(Math.abs(number)).padStart(what.length, '0');
    return number < 0 ? `-${digits}` : digits;
  });
}

/** The new names for these names, in the same order, or an error when the match is not a valid regular expression. */
export function batchRenameNames(names: readonly string[], options: BatchRenameOptions): { names: string[]; error: string | null } {
  let pattern: RegExp | null = null;
  if (options.match !== '') {
    const source = options.regex ? options.match : options.match.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      pattern = new RegExp(source, `g${options.matchCase ? '' : 'i'}`);
    } catch (error) {
      return { names: [...names], error: error instanceof Error ? error.message : 'Invalid regular expression' };
    }
  }
  const count = names.length;
  const out = names.map((name, index) => {
    let current = name;
    if (pattern) current = options.regex ? current.replace(pattern, options.replace) : current.replace(pattern, () => options.replace);
    const number = options.order === 'ascending' ? options.start + index : options.start + (count - 1 - index);
    const next = options.renameTo === '' ? current : expandRenamePattern(options.renameTo, current, number, count);
    // A name cannot be empty: such a layer keeps its name.
    return next.trim() === '' ? name : next;
  });
  return { names: out, error: null };
}

/** The layers in the order of the layers panel: page order, then top-most first, parents before children. */
export function panelOrder(doc: Document, ids: readonly NodeId[]): NodeId[] {
  const wanted = new Set(ids);
  const order = new Map<NodeId, number>();
  let n = 0;
  const walk = (parentId: NodeId): void => {
    const children = getChildIds(doc, parentId);
    for (let i = children.length - 1; i >= 0; i--) {
      const id = children[i] as NodeId;
      if (wanted.has(id)) order.set(id, n++);
      walk(id);
    }
  };
  const pages = new Set(ids.map((id) => getPageIdOf(doc, id)).filter((id): id is NodeId => id !== null));
  for (const page of pages) walk(page);
  return ids.filter((id) => isLayer(doc.nodes[id])).sort((a, b) => (order.get(a) ?? Infinity) - (order.get(b) ?? Infinity));
}

export interface RenamePreview {
  id: NodeId;
  from: string;
  to: string;
}

export function previewBatchRename(doc: Document, ids: readonly NodeId[], options: BatchRenameOptions): { rows: RenamePreview[]; error: string | null } {
  const ordered = panelOrder(doc, ids);
  const from = ordered.map((id) => (doc.nodes[id] as { name: string }).name);
  const { names, error } = batchRenameNames(from, options);
  return { rows: ordered.map((id, i) => ({ id, from: from[i] as string, to: names[i] as string })), error };
}

/** Renames the layers as one undo step. Returns how many names changed. */
export function batchRename(store: EditorStore, ids: readonly NodeId[], options: BatchRenameOptions): number {
  const state = store.getState();
  const { rows, error } = previewBatchRename(state.doc, ids, options);
  if (error) return 0;
  const patches: Record<NodeId, LayerPatch> = {};
  let changed = 0;
  for (const row of rows) {
    if (row.to === row.from) continue;
    patches[row.id] = { name: row.to };
    changed++;
  }
  if (changed > 0) state.apply('Rename layers', (doc) => patchNodes(doc, patches));
  return changed;
}
