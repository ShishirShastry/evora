import { createStore } from 'zustand/vanilla';
import { getDescendantIds, isAnimatedGifAsset, isLayer, videoOf, type DesignNode, type Document, type NodeId, type NodeMap } from '../core';

/**
 * Videos and animated GIFs playing on the editing canvas. Per window and
 * never part of a document (no undo step): whether every video on the page
 * plays ("Play videos on canvas"), whether one plays while the pointer is
 * over it ("Preview videos on hover"), the layer under the pointer, and the
 * layers that were played or paused one by one with the button over a
 * selected layer, which wins over both settings.
 */
export interface CanvasMediaState {
  /** Every video and GIF on the page plays (View → Play videos on canvas). */
  playAll: boolean;
  /** A video or GIF plays while the pointer is over it (View → Preview videos on hover). */
  hoverPreview: boolean;
  /** The video or GIF layer under the pointer, for the preview. */
  hoverId: NodeId | null;
  /** Layers played (true) or paused (false) one by one. */
  overrides: ReadonlyMap<NodeId, boolean>;
}

export const canvasMedia = createStore<CanvasMediaState>()(() => ({
  playAll: false,
  hoverPreview: false,
  hoverId: null,
  overrides: new Map(),
}));

export function setCanvasMedia(patch: Partial<CanvasMediaState>): void {
  canvasMedia.setState(patch);
}

/** Whether a layer shows a video fill or a GIF image fill, which can play. */
export function hasPlayableMedia(doc: Document, node: DesignNode | undefined): boolean {
  if (!isLayer(node)) return false;
  if (videoOf(node)) return true;
  return node.fills.some((paint) => paint.type === 'IMAGE' && paint.visible && !paint.video && isAnimatedGifAsset(doc.assets[paint.imageHash]));
}

const pageMedia = new WeakMap<NodeMap, Map<NodeId, NodeId[]>>();

/** The visible layers of a page with a video or GIF (kept per document version). */
export function mediaLayersOnPage(doc: Document, pageId: NodeId): NodeId[] {
  let byPage = pageMedia.get(doc.nodes);
  if (!byPage) {
    byPage = new Map();
    pageMedia.set(doc.nodes, byPage);
  }
  const known = byPage.get(pageId);
  if (known) return known;
  const out: NodeId[] = [];
  const hidden = new Set<NodeId>();
  for (const id of getDescendantIds(doc, pageId)) {
    const node = doc.nodes[id];
    if (!isLayer(node)) continue;
    if (!node.visible || (node.parentId !== null && hidden.has(node.parentId))) {
      hidden.add(id);
      continue;
    }
    if (hasPlayableMedia(doc, node)) out.push(id);
  }
  byPage.set(pageId, out);
  return out;
}

/** What plays on the canvas now: the layers that play, and those kept paused where they were. */
export interface CanvasPlayback {
  playing: Set<NodeId>;
  kept: Set<NodeId>;
}

/**
 * Which layers of a page play: a layer played or paused by hand does as it
 * was told; otherwise it plays when every video plays, or while the pointer
 * is over it with the preview on. Nothing plays while memory is very short
 * (`paused`) or in outline mode; what was playing is kept where it stopped.
 */
export function canvasPlayback(doc: Document, pageId: NodeId, state: CanvasMediaState, paused = false): CanvasPlayback {
  const playing = new Set<NodeId>();
  const kept = new Set<NodeId>();
  const layers = mediaLayersOnPage(doc, pageId);
  if (layers.length === 0) return { playing, kept };
  for (const id of layers) {
    const override = state.overrides.get(id);
    const plays = override ?? (state.playAll || (state.hoverPreview && state.hoverId === id));
    if (plays && !paused) playing.add(id);
    else if (override !== undefined || plays) kept.add(id);
  }
  return { playing, kept };
}

/** Whether a layer plays on the canvas now (for the button over it). */
export function playsOnCanvas(doc: Document, pageId: NodeId, id: NodeId, state: CanvasMediaState, paused = false): boolean {
  return canvasPlayback(doc, pageId, state, paused).playing.has(id);
}

/** The button over a selected layer: plays it if it is still, pauses it if it plays. */
export function toggleCanvasPlayback(doc: Document, pageId: NodeId, id: NodeId, paused = false): void {
  const state = canvasMedia.getState();
  const overrides = new Map(state.overrides);
  overrides.set(id, !playsOnCanvas(doc, pageId, id, state, paused));
  canvasMedia.setState({ overrides });
}

/** Every layer back to following the settings (when "Play videos on canvas" is switched). */
export function setPlayAll(playAll: boolean): void {
  canvasMedia.setState({ playAll, overrides: new Map() });
}
