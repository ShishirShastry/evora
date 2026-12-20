import {
  applyToPoint,
  canPushToMain,
  canRestoreComponent,
  canWrapInSlot,
  componentCopyNeeded,
  deletedComponentCopyNeeded,
  restoreComponent,
  restoreDeletedComponent,
  wrapInNewSlot,
  containerAt,
  createInstance,
  detachNested,
  getAncestorIds,
  getPageIdOf,
  getWorldMatrix,
  instanceOf,
  instancesOf,
  invert,
  isComponent,
  isInstance,
  pushOverridesToMain,
  selectionTargetAt,
  swapInstances,
  type NodeId,
} from '../core';
import { loadComponentCopy } from './componentCopies';
import type { EditorState, EditorStore } from './editorStore';

/**
 * Component actions the commands, the context menu, the Components list and
 * the canvas share: placing or swapping by dropping, selecting all
 * instances, pushing to the main component and detaching nested instances.
 */

/** The instance a command acts on: the selected instance, or the one the selected layer is in. */
export function targetInstance(state: EditorState): NodeId | null {
  const only = state.selection.length === 1 ? state.doc.nodes[state.selection[0] as NodeId] : undefined;
  if (isInstance(only)) return only.id;
  return only ? (instanceOf(state.doc, only.id)?.id ?? null) : null;
}

/** The component whose instances "Select all instances" selects: a selected component or set, or the component of a selected instance. */
export function instancesTarget(state: EditorState): NodeId | null {
  const only = state.selection.length === 1 ? state.doc.nodes[state.selection[0] as NodeId] : undefined;
  if (!only || only.type !== 'FRAME') return null;
  if (only.kind === 'COMPONENT' || only.kind === 'COMPONENT_SET') return only.id;
  if (only.kind === 'INSTANCE') return only.componentId;
  return null;
}

export function canSelectInstances(state: EditorState): boolean {
  const target = instancesTarget(state);
  return target !== null && instancesOf(state.doc, target).length > 0;
}

/** Selects every instance of the component (across pages: those on the current page, or else the first page that has some). */
export function selectAllInstances(store: EditorStore): void {
  const state = store.getState();
  const target = instancesTarget(state);
  if (!target) return;
  const all = instancesOf(state.doc, target);
  const here = all.filter((id) => getPageIdOf(state.doc, id) === state.pageId);
  const pick = here.length > 0 ? here : all.filter((id) => getPageIdOf(state.doc, id) === getPageIdOf(state.doc, all[0] as NodeId));
  if (pick.length === 0) return;
  const pageId = getPageIdOf(state.doc, pick[0] as NodeId);
  if (pageId && pageId !== state.pageId) state.setPage(pageId);
  store.getState().setSelection(pick);
}

export function canPushSelection(state: EditorState): boolean {
  const id = targetInstance(state);
  return id !== null && canPushToMain(state.doc, id);
}

export function pushSelectionToMain(store: EditorStore): void {
  const state = store.getState();
  const id = targetInstance(state);
  if (id && canPushToMain(state.doc, id)) state.apply('Push changes to main component', (doc) => pushOverridesToMain(doc, id));
}

/** Detaches a nested instance (Figma detaches the outer ones first). */
export function detachNestedSelection(store: EditorStore): void {
  const state = store.getState();
  const ids = state.selection.filter((id) => {
    const node = state.doc.nodes[id];
    return isInstance(node) && node.sourceId !== null;
  });
  if (ids.length > 0) state.apply('Detach instance', (doc) => ids.reduce((next, id) => detachNested(next, id), doc));
}

/**
 * Places an instance where a component is dropped on the canvas (inside the
 * frame there, Auto Layout frames included), or with `swap` swaps the
 * instance under the pointer for it. Returns the instance placed or swapped.
 */
export function dropComponent(store: EditorStore, componentId: NodeId, at: { x: number; y: number }, swap = false): NodeId | null {
  const state = store.getState();
  const component = state.doc.nodes[componentId];
  if (!isComponent(component)) return null;
  if (swap) {
    let hit = selectionTargetAt(state.doc, state.pageId, at, []);
    // The outermost instance there, unless it is inside the component dropped.
    while (hit && !isInstance(state.doc.nodes[hit])) hit = state.doc.nodes[hit]?.parentId ?? null;
    if (hit && isInstance(state.doc.nodes[hit]) && !getAncestorIds(state.doc, hit).includes(componentId)) {
      const id = hit;
      state.apply('Swap instance', (doc) => swapInstances(doc, [id], componentId));
      store.getState().setSelection([id]);
      return id;
    }
  }
  let made: NodeId | null = null;
  state.apply('Insert instance', (doc) => {
    const parentId = containerAt(doc, state.pageId, at, new Set([componentId]));
    const local = applyToPoint(invert(getWorldMatrix(doc, parentId === state.pageId ? null : parentId)), at);
    const out = createInstance(doc, componentId, { parentId, at: { x: Math.round(local.x - component.width / 2), y: Math.round(local.y - component.height / 2) } }) ?? createInstance(doc, componentId);
    if (!out) return doc;
    made = out.id;
    return out.doc;
  });
  if (made) store.getState().setSelection([made]);
  return made;
}

/** The MIME type a component is dragged with, from the Components list or the picker to the canvas. */
export const COMPONENT_DRAG_TYPE = 'application/x-evora-component';

/** "Restore component": for a single selected frame that was an instance of a main component that was deleted. */
export function canRestoreSelection(state: EditorState): boolean {
  return state.selection.length === 1 && canRestoreComponent(state.doc, state.selection[0] as NodeId);
}

/** Restores the deleted main component of the selected frame (one undo step); every former instance is one again. */
export function restoreSelectionComponent(store: EditorStore): NodeId | null {
  const state = store.getState();
  const id = state.selection[0];
  if (state.selection.length !== 1 || id === undefined) return null;
  // A large copy kept as an asset is read back first; the component is then restored.
  const needed = componentCopyNeeded(state.doc, id);
  if (needed) {
    void loadComponentCopy(needed).then((ok) => {
      if (ok && componentCopyNeeded(store.getState().doc, id) === null) restoreSelectionComponent(store);
    });
    return null;
  }
  let made: NodeId | null = null;
  state.apply('Restore component', (doc) => {
    const out = restoreComponent(doc, id);
    made = out?.id ?? null;
    return out?.doc ?? doc;
  });
  return made;
}

/**
 * Restores a component from the deleted components list (one undo step),
 * reading its copy back first when it was kept as an asset, and selects it.
 * Every frame that was an instance of it is one again.
 */
export async function restoreListedComponent(store: EditorStore, componentId: NodeId): Promise<NodeId | null> {
  const needed = deletedComponentCopyNeeded(store.getState().doc, componentId);
  if (needed && !(await loadComponentCopy(needed))) return null;
  let made: NodeId | null = null;
  store.getState().apply('Restore component', (doc) => {
    const out = restoreDeletedComponent(doc, componentId);
    made = out?.id ?? null;
    return out?.doc ?? doc;
  });
  if (made) {
    const pageId = getPageIdOf(store.getState().doc, made);
    if (pageId && pageId !== store.getState().pageId) store.getState().setPage(pageId);
    store.getState().setSelection([made]);
  }
  return made;
}

/** "Wrap in new slot": the selected layers of a main component, in a new slot in their place (selected). */
export function canWrapSelectionInSlot(state: EditorState): boolean {
  return canWrapInSlot(state.doc, state.selection);
}

export function wrapSelectionInSlot(store: EditorStore): NodeId | null {
  const state = store.getState();
  let made: NodeId | null = null;
  state.apply('Wrap in new slot', (doc) => {
    const out = wrapInNewSlot(doc, state.selection);
    made = out?.id ?? null;
    return out?.doc ?? doc;
  });
  if (made) store.getState().setSelection([made]);
  return made;
}
