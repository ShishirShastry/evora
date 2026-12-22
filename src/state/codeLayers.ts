import { createStore } from 'zustand/vanilla';
import { addLayer, codeOf, containerAt, imagePaint, patchNodes, placeInFlow, placementInParent, type AssetInfo, type Document, type LayerCode, type LayerPatch, type NodeId, type Paint } from '../core';
import { visibleRect } from '../engine/viewport';
import type { EditorStore } from './editorStore';

/**
 * Code layers in the editor: which ones the person has started, and saving
 * their code. Starting one is per window and never part of a document: code
 * that came with a file does not run until someone presses Run, and code
 * that changes while it runs (someone else edited it) stops.
 */

/** What a new code layer starts with. */
export const NEW_CODE: LayerCode = {
  html: '<button id="count">Clicked 0 times</button>',
  css: 'body {\n  display: grid;\n  place-items: center;\n  height: 100vh;\n}\n\nbutton {\n  padding: 12px 20px;\n  border: 0;\n  border-radius: 8px;\n  background: #0d99ff;\n  color: white;\n  font: 600 16px system-ui;\n}',
  js: "const button = document.querySelector('#count');\nlet clicks = 0;\nbutton.addEventListener('click', () => {\n  clicks += 1;\n  button.textContent = `Clicked ${clicks} times`;\n});",
};

/** The layers that run, each with the code that was started. */
export const codeRuns = createStore<{ running: ReadonlyMap<NodeId, LayerCode> }>()(() => ({ running: new Map() }));

/** At most this many run at once. */
export const MOST_RUNNING = 12;

export function startCode(doc: Document, id: NodeId): void {
  const code = codeOf(doc.nodes[id]);
  if (!code) return;
  const running = new Map(codeRuns.getState().running);
  running.delete(id);
  running.set(id, code);
  // The one started longest ago makes room.
  for (const oldest of running.keys()) {
    if (running.size <= MOST_RUNNING) break;
    running.delete(oldest);
  }
  codeRuns.setState({ running });
}

export function stopCode(id?: NodeId): void {
  const { running } = codeRuns.getState();
  if (id === undefined ? running.size === 0 : !running.has(id)) return;
  const next = new Map(id === undefined ? [] : running);
  if (id !== undefined) next.delete(id);
  codeRuns.setState({ running: next });
}

/** The code layer window opens on this event: for a layer, or with no layer for a new one. */
export const CODE_LAYER_EVENT = 'evora:code-layer';

export function openCodeLayer(id: NodeId | null): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(CODE_LAYER_EVENT, { detail: id }));
}

export interface CodePicture {
  hash: string;
  info: AssetInfo;
}

/** A layer's fills with the picture of its code in place of the one before (the first image). */
function withPicture(fills: readonly Paint[], hash: string): Paint[] {
  const at = fills.findIndex((paint) => paint.type === 'IMAGE');
  const old = fills[at];
  if (!old) return [...fills, imagePaint(hash)];
  return fills.map((paint, index) => (index === at ? { ...imagePaint(hash), opacity: old.opacity, visible: old.visible, ...(old.blendMode ? { blendMode: old.blendMode } : {}) } : paint));
}

/** Keeps a layer's code and the picture of it, in one undo step. False when the layer is no longer there. */
export function saveCode(store: EditorStore, id: NodeId, code: LayerCode, picture: CodePicture | null): boolean {
  if (picture) store.getState().addAssets({ [picture.hash]: picture.info });
  if (!codeOf(store.getState().doc.nodes[id])) return false;
  store.getState().apply('Edit code', (doc) => {
    const node = doc.nodes[id];
    if (node?.type !== 'RECTANGLE') return doc;
    return patchNodes(doc, { [id]: { code, ...(picture ? { fills: withPicture(node.fills, picture.hash) } : {}) } as LayerPatch });
  });
  return true;
}

/** Puts a new code layer in the middle of the view, in a frame when it lands on one. */
export function addCodeLayer(store: EditorStore, code: LayerCode, size: { width: number; height: number }, picture: CodePicture | null): NodeId | null {
  const state = store.getState();
  if (picture) state.addAssets({ [picture.hash]: picture.info });
  const view = visibleRect(state.viewport, state.canvasSize);
  const middle = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
  let id: NodeId | null = null;
  store.getState().apply('Add code layer', (doc) => {
    const parentId = containerAt(doc, state.pageId, middle);
    const placed = placementInParent(doc, parentId, middle, size.width, size.height, 0);
    const out = addLayer(doc, 'RECTANGLE', parentId, { name: 'Code', x: Math.round(placed.x), y: Math.round(placed.y), rotation: placed.rotation, ...size, code, ...(picture ? { fills: [imagePaint(picture.hash)] } : {}) });
    id = out.id;
    return placeInFlow(out.doc, [out.id], middle);
  });
  if (id !== null) store.getState().setSelection([id]);
  return id;
}
