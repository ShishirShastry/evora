import { getChildIds, getPages, isComponent, isInstance, isLayer, type Document, type LayerNode, type NodeId } from '../core';
import type { EditorStore } from './editorStore';
import { zoomToSelection } from './commands';

/**
 * Searching the layers of a file by name, as in Figma's "Find and filter
 * layers": in this page or in all pages, filtered by kind of layer, and
 * optionally over the text inside text layers too.
 */

/** The kinds a search can be filtered by. A layer can be of more than one: an instance is a frame too. */
export type LayerKind = 'FRAME' | 'GROUP' | 'COMPONENT' | 'INSTANCE' | 'TEXT' | 'IMAGE' | 'VECTOR' | 'SHAPE' | 'BOOLEAN';

export const LAYER_KINDS: readonly { kind: LayerKind; label: string }[] = [
  { kind: 'FRAME', label: 'Frame' },
  { kind: 'GROUP', label: 'Group' },
  { kind: 'COMPONENT', label: 'Component' },
  { kind: 'INSTANCE', label: 'Instance' },
  { kind: 'TEXT', label: 'Text' },
  { kind: 'IMAGE', label: 'Image' },
  { kind: 'VECTOR', label: 'Vector' },
  { kind: 'SHAPE', label: 'Shape' },
  { kind: 'BOOLEAN', label: 'Boolean' },
];

/** The event that opens and focuses the search field of the layers panel. */
export const LAYER_SEARCH_EVENT = 'evora:find-layers';

export function layerKinds(node: LayerNode): LayerKind[] {
  const kinds: LayerKind[] = [];
  switch (node.type) {
    case 'FRAME':
      kinds.push(isComponent(node) ? 'COMPONENT' : isInstance(node) ? 'INSTANCE' : 'FRAME');
      break;
    case 'GROUP':
      kinds.push('GROUP');
      break;
    case 'TEXT':
      kinds.push('TEXT');
      break;
    case 'VECTOR':
    case 'LINE':
      kinds.push('VECTOR');
      break;
    case 'BOOLEAN_OPERATION':
      kinds.push('BOOLEAN');
      break;
    default:
      kinds.push('SHAPE');
  }
  const fills = (node as { fills?: readonly { type: string }[] }).fills;
  if (Array.isArray(fills) && fills.some((paint) => paint.type === 'IMAGE')) kinds.push('IMAGE');
  return kinds;
}

export interface LayerSearchOptions {
  /** This page only, or every page of the file. */
  scope: 'PAGE' | 'FILE';
  /** The page searched when the scope is a page. */
  pageId: NodeId;
  /** Only layers of these kinds; every kind when empty or absent. */
  kinds?: readonly LayerKind[];
  matchCase?: boolean;
  /** Also find text layers whose text contains the query. */
  textContent?: boolean;
}

export interface LayerSearchResult {
  id: NodeId;
  name: string;
  pageId: NodeId;
  pageName: string;
  /** The names of the layers it sits in, outermost first. */
  path: string[];
  kinds: LayerKind[];
  /** Where the query was found: in the name, in the text, or nowhere because only a filter was used. */
  matchedIn: 'name' | 'text' | 'filter';
}

/**
 * The layers that match, in the order of the layers panel: page by page, top
 * of each page first, parents before their children. An empty query with a
 * kind filter lists every layer of those kinds; an empty query without one
 * finds nothing.
 */
export function searchLayers(doc: Document, query: string, options: LayerSearchOptions): LayerSearchResult[] {
  const kinds = options.kinds && options.kinds.length > 0 ? new Set(options.kinds) : null;
  const needle = options.matchCase ? query : query.toLowerCase();
  if (needle === '' && !kinds) return [];
  const has = (text: string): boolean => (options.matchCase ? text : text.toLowerCase()).includes(needle);
  const pages = options.scope === 'FILE' ? getPages(doc) : getPages(doc).filter((page) => page.id === options.pageId);
  if (options.scope === 'PAGE' && pages.length === 0 && doc.nodes[options.pageId]) pages.push(doc.nodes[options.pageId] as (typeof pages)[number]);
  const out: LayerSearchResult[] = [];
  for (const page of pages) {
    /** The names of the layers being walked in: copied for what is found only, since most of a large file is not. */
    const path: string[] = [];
    const walk = (parentId: NodeId): void => {
      const children = getChildIds(doc, parentId);
      for (let i = children.length - 1; i >= 0; i--) {
        const node = doc.nodes[children[i] as NodeId];
        if (!isLayer(node)) continue;
        let matchedIn: LayerSearchResult['matchedIn'] | null = null;
        if (needle === '') matchedIn = 'filter';
        else if (has(node.name)) matchedIn = 'name';
        else if (options.textContent && node.type === 'TEXT' && has(node.characters)) matchedIn = 'text';
        if (matchedIn) {
          const nodeKinds = layerKinds(node);
          if (!kinds || nodeKinds.some((kind) => kinds.has(kind))) out.push({ id: node.id, name: node.name, pageId: page.id, pageName: page.name, path: [...path], kinds: nodeKinds, matchedIn });
        }
        path.push(node.name);
        walk(node.id);
        path.pop();
      }
    };
    walk(page.id);
  }
  return out;
}

/** Selects search results and zooms to them. Results on another page take the editor to that page (the first result's). */
export function selectResults(store: EditorStore, results: readonly LayerSearchResult[]): void {
  const first = results[0];
  if (!first) return;
  const onPage = results.filter((result) => result.pageId === first.pageId).map((result) => result.id);
  const state = store.getState();
  if (state.pageId !== first.pageId) state.setPage(first.pageId);
  store.getState().setSelection(onPage);
  zoomToSelection(store);
}

export function openLayerSearch(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(LAYER_SEARCH_EVENT));
}
