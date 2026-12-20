import { beginCrop, croppedPaint, imageFillTarget, type CropTarget, type Document, type NodeId } from '../core';
import type { EditorStore } from './editorStore';

/**
 * Crop mode in the editor: the paint edit of an image paint. Entering it
 * turns an image that fills or fits its box into the crop that shows the
 * same (one history step, "Crop image"); a tiled image keeps tiling and shows
 * its tile handle. Enter or Escape leaves it, keeping what was done.
 */

/** Starts cropping an image paint (from the panel's Crop button). False when it is no image. */
export function startCrop(store: EditorStore, target: CropTarget): boolean {
  const state = store.getState();
  if (state.readOnly || !croppedPaint(state.doc, target)) return false;
  const converted = beginCrop(state.doc, target);
  if (converted !== state.doc) state.apply('Crop image', (doc: Document) => beginCrop(doc, target));
  store.getState().setPaintEdit(target);
  return store.getState().paintEdit !== null;
}

/** Starts cropping a layer's top-most image fill (double-click). False when it has none. */
export function startCropOf(store: EditorStore, id: NodeId): boolean {
  const target = imageFillTarget(store.getState().doc, id);
  return target ? startCrop(store, target) : false;
}

/** Whether the paint being edited on the canvas is an image (crop mode or tile handles). */
export function isCropping(store: EditorStore): boolean {
  const state = store.getState();
  return croppedPaint(state.doc, state.paintEdit) !== null;
}

/** Leaves crop mode, keeping the crop (Enter). */
export function applyCrop(store: EditorStore): void {
  store.getState().setPaintEdit(null);
}
