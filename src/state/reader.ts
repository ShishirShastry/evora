import { createStore } from 'zustand/vanilla';
import { getPageIdOf, getWorldBounds, isLayer, type Document, type NodeId } from '../core';
import { loadPreferences, savePreferences, type ReaderPreference } from '../persistence/prefs';
import { visibleRect, type Size, type Viewport } from '../engine/viewport';
import type { EditorStore } from './editorStore';

/**
 * Screen reader support: whether the canvas, prototypes and slide shows are
 * mirrored as elements that assistive technology can read, and whether what
 * happens is said. Per device, for every file. A browser does not tell a page
 * that a screen reader is running, so there it is chosen; the desktop app is
 * told by the system, and turns it on by itself until someone chooses.
 *
 * While it is off, nothing of it is in the page.
 */
export interface ReaderState {
  choice: ReaderPreference;
  /** The desktop app says that assistive technology is running. */
  detected: boolean;
}

export const reader = createStore<ReaderState>()(() => ({ choice: loadPreferences().screenReader, detected: false }));

export function readerOn(state: ReaderState = reader.getState()): boolean {
  return state.choice === 'ON' || (state.choice === 'AUTO' && state.detected);
}

export function setReader(on: boolean): void {
  const choice = on ? 'ON' : 'OFF';
  reader.setState({ choice });
  savePreferences({ screenReader: choice });
}

export function setReaderDetected(detected: boolean): void {
  reader.setState({ detected });
}

/** Space kept round a layer that is brought into view, in screen pixels. */
const MARGIN = 40;

/**
 * The view moved, at the same zoom, by as little as shows the layers: null
 * when they are in view already. Of layers larger than the view, the top left
 * is shown, unless part of them fills it.
 */
export function viewShowing(doc: Document, pageId: NodeId, ids: readonly NodeId[], viewport: Viewport, size: Size): Viewport | null {
  const first = ids.find((id) => isLayer(doc.nodes[id]) && getPageIdOf(doc, id) === pageId);
  if (first === undefined || size.width === 0) return null;
  const box = getWorldBounds(doc, first);
  const view = visibleRect(viewport, size);
  const margin = MARGIN / viewport.zoom;
  const along = (start: number, length: number, from: number, room: number): number => {
    const end = start + length;
    if (length + margin * 2 > room) return end > from + room / 4 && start < from + (room * 3) / 4 ? from : start - margin;
    if (start < from) return start - margin;
    if (end > from + room) return end + margin - room;
    return from;
  };
  const x = along(box.x, box.width, view.x, view.width);
  const y = along(box.y, box.height, view.y, view.height);
  return x === view.x && y === view.y ? null : { x, y, zoom: viewport.zoom };
}

/** Moves the view so that what has just been reached by keyboard is on the screen. */
export function revealSelection(store: EditorStore): void {
  const state = store.getState();
  const next = viewShowing(state.doc, state.pageId, state.selection, state.viewport, state.canvasSize);
  if (next) state.setViewport(next);
}
