import { bytesToBase64, base64ToBytes, getNode, newExportSetting, parseFileText, type Document, type NodeId } from '../../core';
import { exportArea, exportOne } from '../../engine/export/export';
import type { ImageCache } from '../../engine/images/imageCache';
import type { McpRequest } from '../../persistence/desktopContract';
import { exportFileText } from '../../persistence/files';
import type { DocumentStorage } from '../../persistence/storage';
import type { EditorStore } from '../../state/editorStore';
import { exportEnvironment } from '../editor/exporting';

/**
 * What the editor answers to Evora's MCP server (an AI agent working on the
 * open design, through electron/mcpBridge.ts): the design as file text, a
 * change to it applied as one undoable step, and pictures of it drawn by the
 * app's own export engine (so GPU effects look exactly as on the canvas).
 *
 * An agent reads the design, changes it and sends it back with the revision
 * it read; if the person changed the design meanwhile, the call fails with
 * McpConflict and the agent does it again on the new design.
 */

class McpConflict extends Error {
  constructor() {
    super('The design changed in Evora while the agent worked on it.');
    this.name = 'McpConflict';
  }
}

export interface McpContext {
  store: EditorStore;
  storage: DocumentStorage;
  images: ImageCache;
  /** The file's metadata as stored. */
  meta: () => { createdAt: string; updatedAt: string };
}

const revisions = new WeakMap<Document, number>();
let nextRevision = 1;

function revisionOf(doc: Document): number {
  let revision = revisions.get(doc);
  if (revision === undefined) {
    revision = nextRevision++;
    revisions.set(doc, revision);
  }
  return revision;
}

export function createMcpHandler(context: McpContext): (request: McpRequest) => Promise<unknown> {
  const { store, storage, images } = context;

  const settledDoc = (): Document => {
    const state = store.getState();
    // Text being typed becomes part of the design first.
    if (state.editingTextId !== null) state.commitGesture('Edit text');
    return store.getState().doc;
  };

  return async ({ method, params }) => {
    switch (method) {
      case 'status': {
        const state = store.getState();
        return { editor: true, fileId: state.doc.id, name: state.doc.name, pageId: state.pageId, selection: [...state.selection] };
      }
      case 'getDocument': {
        const doc = settledDoc();
        const state = store.getState();
        const text = await exportFileText(storage, doc, context.meta());
        return { editor: true, fileId: doc.id, name: doc.name, pageId: state.pageId, selection: [...state.selection], text, revision: revisionOf(doc) };
      }
      case 'commit': {
        const before = settledDoc();
        if (revisionOf(before) !== params.revision) throw new McpConflict();
        const { file } = parseFileText(String(params.text));
        // Images the agent brought in are stored first, so the canvas can draw them.
        const assets = (params.assets ?? {}) as Record<string, string>;
        for (const [hash, base64] of Object.entries(assets)) {
          const info = file.document.assets[hash];
          const bytes = base64ToBytes(base64);
          if (!info || !bytes) continue;
          const copy = new Uint8Array(bytes.byteLength);
          copy.set(bytes);
          await storage.saveAsset(hash, { mimeType: info.mimeType, bytes: copy.buffer });
        }
        // The same file: only its content comes from the agent.
        const next: Document = { ...file.document, id: before.id };
        if (store.getState().doc !== before) throw new McpConflict();
        const select = Array.isArray(params.select) ? (params.select as NodeId[]).filter((id) => next.nodes[id]) : undefined;
        const page = typeof params.page === 'string' && next.nodes[params.page] ? (params.page as NodeId) : undefined;
        store.getState().apply(typeof params.label === 'string' ? params.label : 'AI edit', () => next, { select, page });
        return { revision: revisionOf(store.getState().doc) };
      }
      case 'render': {
        const doc = settledDoc();
        const id = String(params.id);
        if (!getNode(doc, id)) throw new Error(`There is no layer or page with the id "${id}".`);
        const area = exportArea(doc, id);
        const side = Math.max(area?.bounds.width ?? 1, area?.bounds.height ?? 1, 1);
        const scale = typeof params.scale === 'number' && params.scale > 0 ? params.scale : Math.min(2, 1600 / side);
        const { file } = await exportOne(
          doc,
          { nodeId: id, fileName: 'render.png', setting: newExportSetting({ format: 'PNG', constraint: { type: 'SCALE', value: scale } }) },
          exportEnvironment(storage, images),
        );
        return { png: bytesToBase64(file.bytes), width: file.width, height: file.height };
      }
      default:
        throw new Error(`The editor has no "${method}" for agents.`);
    }
  };
}
