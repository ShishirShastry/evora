import { addTemplate, getChildIds, getWorldBounds, unionRects, type BoardTemplate } from '../core';
import { zoomToSelection } from './commands';
import type { EditorStore } from './editorStore';

/** The room between what is on a board and a template put beside it. */
const BESIDE = 200;

/**
 * Puts a template on the whiteboard that is shown, as one step to undo, and
 * shows it: in the middle of an empty board, or to the right of what is
 * there already, so that nothing is covered.
 */
export function putTemplate(store: EditorStore, template: BoardTemplate): void {
  const { doc, pageId, readOnly, apply } = store.getState();
  if (readOnly) return;
  const there = unionRects(getChildIds(doc, pageId).map((id) => getWorldBounds(doc, id)));
  const at = there ? { x: Math.round(there.x + there.width + BESIDE), y: Math.round(there.y) } : { x: 0, y: 0 };
  let ids: string[] = [];
  apply('Add template', (now) => {
    const made = addTemplate(now, pageId, template, at);
    ids = made.ids;
    return made.doc;
  });
  store.getState().setTool('move');
  store.getState().setSelection(ids);
  zoomToSelection(store);
  store.getState().setSelection([]);
}
