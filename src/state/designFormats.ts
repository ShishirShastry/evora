import { isLayer, type NodeId, type TextMeasurer } from '../core';
import { BOARD_GAP, boardPositions, placeDesign, type ImportedDesign } from '../core/formats';
import type { Point } from '../core';
import { visibleRect } from '../engine/viewport';
import { settleDesignLayout } from '../persistence/formats';
import type { EditorStore } from './editorStore';

/**
 * Other apps' files in the editor: File ▸ Import from other apps… and Export
 * to other apps… (the dialogs are in `ui/editor/DesignFormatsDialog.tsx`,
 * opened by these events), and putting an imported design on the open page.
 */

export const DESIGN_IMPORT_EVENT = 'evora:import-design';
export const DESIGN_EXPORT_EVENT = 'evora:export-design';

export function openDesignImport(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DESIGN_IMPORT_EVENT));
}

export function openDesignExport(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(DESIGN_EXPORT_EVENT));
}

/** How much room a design's boards take when put down in rows. */
function designSize(design: ImportedDesign): { width: number; height: number } {
  let width = 0;
  let height = 0;
  for (const page of design.pages) {
    const positions = boardPositions(page.boards);
    let bottom = 0;
    page.boards.forEach((board, i) => {
      const at = positions[i] as Point;
      width = Math.max(width, at.x + board.width);
      bottom = Math.max(bottom, at.y + board.height);
    });
    height += bottom + BOARD_GAP * 2;
  }
  return { width, height: Math.max(0, height - BOARD_GAP * 2) };
}

/**
 * Puts an imported design on the current page: its boards as frames, the
 * first one's corner at `at` (page space) or the whole centred in the view.
 * The pictures' bytes must already be stored. One undo step; the frames are
 * selected and returned.
 */
export function placeDesignOnPage(store: EditorStore, design: ImportedDesign, name: string, measurer?: TextMeasurer, at?: Point): NodeId[] {
  const state = store.getState();
  const view = visibleRect(state.viewport, state.canvasSize);
  const hasView = state.canvasSize.width > 0 && state.canvasSize.height > 0;
  const size = designSize(design);
  const centre = hasView ? { x: view.x + view.width / 2, y: view.y + view.height / 2 } : { x: 0, y: 0 };
  const corner = at ?? { x: Math.round(centre.x - size.width / 2), y: Math.round(centre.y - size.height / 2) };
  let ids: NodeId[] = [];
  store.getState().apply(`Import ${design.format}`, (doc) => {
    const placed = placeDesign(doc, state.pageId, design, name, corner);
    ids = placed.ids;
    return settleDesignLayout(doc, placed.doc, measurer);
  });
  ids = ids.filter((id) => isLayer(store.getState().doc.nodes[id]));
  if (ids.length > 0) store.getState().setSelection(ids);
  return ids;
}
