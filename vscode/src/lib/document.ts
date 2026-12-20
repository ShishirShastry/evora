/**
 * Evora documents in the extension: a shared file from the developer API (a
 * tree of nodes) made back into the app's own `Document`, a `.evora` file on
 * disk read as the app reads it, and the layer tree the Files view shows.
 * The code is Evora's own (`src/core`), bundled into the extension.
 */
import { CURRENT_SCHEMA_VERSION, FILE_FORMAT, getChildIds, getPages, isLayer, parseFile, parseFileText, type Document, type NodeId } from '../../../src/core';
import { freshKeys } from '../../../src/core/order';
import type { ApiFile, ApiNode } from './client';

/** A shared file from `GET /api/v1/files/:key` as a Document: parents and layer order put back, then checked and repaired like a file being opened. */
export function documentFromApi(key: string, file: ApiFile): Document {
  const nodes: Record<string, Record<string, unknown>> = {};
  const visit = (list: readonly ApiNode[], parentId: string | null): void => {
    const keys = freshKeys(list.length);
    list.forEach((node, index) => {
      const { children, childCount: _count, ...fields } = node;
      void _count;
      nodes[node.id] = { ...fields, parentId, order: keys[index] };
      if (Array.isArray(children)) visit(children, node.id);
    });
  };
  visit(file.document.children ?? [], null);
  const document = {
    id: key,
    name: file.name,
    nodes,
    assets: file.assets ?? {},
    styles: file.styles ?? {},
    variables: file.variables ?? {},
    variableCollections: file.variableCollections ?? {},
    publication: file.publication ?? null,
  };
  const meta = { createdAt: file.lastModified, updatedAt: file.lastModified };
  return parseFile({ format: FILE_FORMAT, schemaVersion: CURRENT_SCHEMA_VERSION, meta, document }).file.document;
}

/** The document of a `.evora` file's text. */
export function documentFromFileText(text: string): Document {
  return parseFileText(text).file.document;
}

/** A row of the Files view: a page or a layer, with whether it has layers in it. */
export interface TreeRow {
  id: NodeId;
  name: string;
  type: string;
  hasChildren: boolean;
}

/** The pages of a document, or the layers in a page or layer, in the order the layers panel shows them (top first). */
export function childRows(doc: Document, parentId: NodeId | null): TreeRow[] {
  if (parentId === null) return getPages(doc).map((page) => ({ id: page.id, name: page.name, type: 'PAGE', hasChildren: getChildIds(doc, page.id).length > 0 }));
  return [...getChildIds(doc, parentId)]
    .reverse()
    .map((id) => doc.nodes[id])
    .filter(isLayer)
    .map((node) => ({ id: node.id, name: node.name, type: node.type, hasChildren: getChildIds(doc, node.id).length > 0 }));
}

/** Layers whose name contains the text (case ignored), for "Find a layer": at most `limit`. */
export function findLayers(doc: Document, text: string, limit = 200): { id: NodeId; name: string; type: string; path: string }[] {
  const needle = text.trim().toLowerCase();
  const out: { id: NodeId; name: string; type: string; path: string }[] = [];
  const walk = (parentId: NodeId, path: string): void => {
    for (const id of getChildIds(doc, parentId)) {
      if (out.length >= limit) return;
      const node = doc.nodes[id];
      if (!isLayer(node)) continue;
      if (!needle || node.name.toLowerCase().includes(needle)) out.push({ id, name: node.name, type: node.type, path });
      walk(id, path ? `${path} › ${node.name}` : node.name);
    }
  };
  for (const page of getPages(doc)) walk(page.id, page.name);
  return out;
}
