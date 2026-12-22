import { applyToPoint, codeOf, dragCropBoxHandle, dragCropImageHandle, dragTileHandle, getWorldMatrix, invert, isVector, type Document, type NodeId, type Point } from '../../core';
import { openCodeLayer } from '../../state/codeLayers';
import type { EditorStore, PaintEdit } from '../../state/editorStore';
import { startCropOf } from '../../state/imageCrop';
import type { CropHit } from './cropHandles';

/** The document after a crop-mode handle is dragged to a page point. Shift keeps the image's proportions at a corner. */
export function dragCropHit(base: Document, edit: PaintEdit, hit: CropHit, world: Point, keepRatio: boolean): Document {
  const local = applyToPoint(invert(getWorldMatrix(base, edit.id)), world);
  if (hit.kind === 'tile') return dragTileHandle(base, edit, local);
  if (hit.kind === 'box') return dragCropBoxHandle(base, edit, hit.handle, local);
  return dragCropImageHandle(base, edit, hit.handle, local, keepRatio);
}

/** A double-click on a layer: opens a code layer's code, or enters crop mode when it has an image fill (vectors open their points instead). True when it did. */
export function cropPointerDown(store: EditorStore, id: NodeId): boolean {
  const state = store.getState();
  if (codeOf(state.doc.nodes[id])) {
    openCodeLayer(id);
    return true;
  }
  if (state.readOnly || isVector(state.doc.nodes[id])) return false;
  return startCropOf(store, id);
}
