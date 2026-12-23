import { codeOf, componentPath, getAncestorIds, getChildIds, isConnector, isInstance, isLayer, isPage, slideOf, type Document, type LayerNode, type NodeId } from '../../core';
import { phrase } from '../../i18n/phrase';
import { translateMessage } from '../../i18n/translate';
import type { EditorState, HistoryEntry } from '../../state/editorStore';

/** What a screen reader is told about layers and about what happens to them. Pure, so that it can be tested without a page. */

const KIND_NAMES: Record<LayerNode['type'], string> = {
  FRAME: phrase('frame'),
  GROUP: phrase('group'),
  RECTANGLE: phrase('rectangle'),
  ELLIPSE: phrase('ellipse'),
  LINE: phrase('line'),
  POLYGON: phrase('polygon'),
  STAR: phrase('star'),
  TEXT: phrase('text'),
  VECTOR: phrase('vector'),
  BOOLEAN_OPERATION: phrase('boolean group'),
  SLICE: phrase('slice'),
};

const STATE_NAMES = { locked: phrase('locked'), hidden: phrase('hidden'), mask: phrase('used as a mask') };

/** The longest piece of text read with a layer; the rest is found by editing it. */
const TEXT_MAX = 300;
/** Siblings either side of the focused layer, and layers in it, that are in the page. */
export const NEAR = 6;

export function kindOf(doc: Document, node: LayerNode): string {
  if (codeOf(node)) return phrase('code layer');
  if (isConnector(node)) return phrase('connector');
  if (slideOf(doc, node.id)?.id === node.id) return phrase('slide');
  if (node.type === 'FRAME') {
    if (node.kind === 'COMPONENT') return phrase('component');
    if (node.kind === 'COMPONENT_SET') return phrase('component set');
    if (node.kind === 'SECTION') return phrase('section');
    if (isInstance(node)) {
      return node.componentId && doc.nodes[node.componentId] ? phrase(`instance of ${componentPath(doc, node.componentId)}`) : phrase('instance');
    }
    return KIND_NAMES.FRAME;
  }
  if ('fills' in node && node.fills.some((paint) => paint.visible !== false && paint.type === 'IMAGE')) return phrase('image');
  return KIND_NAMES[node.type];
}

const plain = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** A layer in one line: its name, what it is, its text, its state and what is attached to it. */
export function describeLayer(doc: Document, node: LayerNode, comments = 0): string {
  const parts = [plain(node.name), kindOf(doc, node)];
  if (node.type === 'TEXT') {
    const text = plain(node.characters.slice(0, TEXT_MAX * 2));
    if (text !== '' && text !== plain(node.name)) parts.push(text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX)}…` : text);
  }
  if (node.locked) parts.push(STATE_NAMES.locked);
  if (!node.visible) parts.push(STATE_NAMES.hidden);
  if (node.isMask) parts.push(STATE_NAMES.mask);
  const notes = node.annotations.map((note) => plain(note.text)).filter(Boolean);
  if (notes.length > 0) parts.push(`${notes.length} annotation${notes.length === 1 ? '' : 's'}: ${notes.join('; ').slice(0, TEXT_MAX)}`);
  if (comments > 0) parts.push(`${comments} comment${comments === 1 ? '' : 's'}`);
  return parts.join(', ');
}

export interface MirrorItem {
  id: NodeId;
  label: string;
  level: number;
  /** Its place among its siblings, as the layers panel lists them (the top-most first), and how many there are. */
  position: number;
  count: number;
  selected: boolean;
  /** For what holds layers: whether some of them follow. */
  expanded?: boolean;
}

/**
 * The part of the page's tree near one layer: what it is in, the siblings
 * next to it, and the first layers in it. The size does not depend on the
 * size of the page: places and counts say what is not there.
 */
export function mirrorItems(doc: Document, pageId: NodeId, focusId: NodeId, selection: readonly NodeId[], comments?: ReadonlyMap<NodeId, number>): MirrorItem[] {
  const page = doc.nodes[pageId];
  if (!isPage(page)) return [];
  const path = focusId === pageId ? [pageId] : [...getAncestorIds(doc, focusId)].reverse();
  if (focusId !== pageId) path.push(focusId);
  if (path[0] !== pageId) return [];
  const out: MirrorItem[] = [];
  const item = (id: NodeId, level: number, position: number, count: number, open: boolean): void => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return;
    const holds = getChildIds(doc, id).length > 0;
    out.push({ id, label: describeLayer(doc, node, comments?.get(id) ?? 0), level, position, count, selected: selection.includes(id), ...(holds ? { expanded: open } : {}) });
  };
  const inside = getChildIds(doc, pageId).length;
  out.push({ id: pageId, label: `${plain(page.name)}, page, ${inside} layer${inside === 1 ? '' : 's'}`, level: 1, position: 1, count: 1, selected: false, ...(inside > 0 ? { expanded: true } : {}) });
  /** Children `from` to `to` of a parent, counted from the top-most. */
  const list = (parentId: NodeId, level: number, from: number, to: number): void => {
    const ids = getChildIds(doc, parentId);
    for (let place = Math.max(0, from); place < Math.min(ids.length, to); place++) item(ids[ids.length - 1 - place] as NodeId, level, place + 1, ids.length, false);
  };
  const after: (() => void)[] = [];
  for (let depth = 1; depth < path.length; depth++) {
    const ids = getChildIds(doc, path[depth - 1] as NodeId);
    const id = path[depth] as NodeId;
    const place = ids.length - 1 - ids.lastIndexOf(id);
    const last = depth === path.length - 1;
    if (last) list(path[depth - 1] as NodeId, depth + 1, place - NEAR, place);
    item(id, depth + 1, place + 1, ids.length, true);
    if (last) after.push(() => list(path[depth - 1] as NodeId, depth + 1, place + 1, place + 1 + NEAR));
  }
  list(focusId, path.length + 1, 0, NEAR);
  for (const add of after) add();
  return out;
}

/** What has the focus now: the layer it was on while that is selected (or nothing is), else the first one selected, else what the lost one was in. */
export function focusFor(doc: Document, pageId: NodeId, selection: readonly NodeId[], last: { id: NodeId; parents: readonly NodeId[] } | null): NodeId {
  if (last && selection.includes(last.id)) return last.id;
  if (selection[0] !== undefined) return selection[0];
  if (last) {
    const onPage = (id: NodeId): boolean => id === pageId || (isLayer(doc.nodes[id]) && getAncestorIds(doc, id).includes(pageId));
    const kept = [last.id, ...last.parents].find(onPage);
    if (kept !== undefined) return kept;
  }
  return pageId;
}

// ------------------------------------------------------------------ what happened

const round = (value: number): number => Math.round(value * 100) / 100;

/** What a step made of the layers, in a few words. */
export function describeStep(entry: HistoryEntry, before: Document, after: Document): string {
  const label = translateMessage(entry.label);
  const ids = entry.after.selection;
  const gone = entry.before.selection.filter((id) => before.nodes[id] && !after.nodes[id]);
  // A group that was taken apart is gone too, but what was in it is not.
  const kept = gone.some((id) => getChildIds(before, id).some((child) => after.nodes[child]));
  if (gone.length > 0 && !kept && ids.every((id) => before.nodes[id])) return gone.length === 1 ? phrase(`Deleted ${before.nodes[gone[0] as NodeId]?.name ?? ''}`) : phrase(`Deleted ${gone.length} layers`);
  const node = after.nodes[ids[0] ?? ''];
  if (!isLayer(node)) return label;
  const was = before.nodes[node.id];
  const what = ids.length === 1 ? plain(node.name) : `${ids.length} layers`;
  if (!isLayer(was)) return `${label}: ${what}`;
  // Put into something new, or out of something that is gone, its numbers change though it stays where it was: the step has the better words.
  if (was.parentId !== node.parentId && (!before.nodes[node.parentId] || !after.nodes[was.parentId])) return `${label}: ${what}`;
  const sized = round(was.width) !== round(node.width) || round(was.height) !== round(node.height);
  const moved = round(was.x) !== round(node.x) || round(was.y) !== round(node.y);
  if (round(was.rotation) !== round(node.rotation)) return phrase(`Rotated ${what} to ${round(node.rotation)} degrees`);
  if (sized) return ids.length === 1 ? phrase(`Resized ${what} to ${round(node.width)} by ${round(node.height)}`) : phrase(`Resized ${what}`);
  if (moved) return ids.length === 1 ? phrase(`Moved ${what} to x ${round(node.x)}, y ${round(node.y)}`) : phrase(`Moved ${what}`);
  return `${label}: ${what}`;
}

/** What a change of the editor's state is to be said as, by subject; a later one on the same subject takes its place. */
export function describeChange(state: EditorState, previous: EditorState, toolName: (tool: string) => string): Partial<Record<'step' | 'selection' | 'tool' | 'zoom' | 'page', string>> {
  const out: ReturnType<typeof describeChange> = {};
  if (state.undoStack !== previous.undoStack || state.redoStack !== previous.redoStack) {
    const top = state.undoStack[state.undoStack.length - 1];
    const undone = state.redoStack[state.redoStack.length - 1];
    if (state.redoStack.length > previous.redoStack.length && undone) out.step = phrase(`Undid: ${translateMessage(undone.label)}`);
    else if (top && previous.redoStack[previous.redoStack.length - 1]?.patch === top.patch) out.step = phrase(`Redid: ${translateMessage(top.label)}`);
    else if (top && top !== previous.undoStack[previous.undoStack.length - 1] && state.undoStack.length >= previous.undoStack.length) out.step = describeStep(top, previous.gesture?.doc ?? previous.doc, state.doc);
  }
  if (state.pageId !== previous.pageId) out.page = phrase(`Page ${state.doc.nodes[state.pageId]?.name ?? ''}`);
  // An edit makes the list anew with the same layers in it.
  if (state.selection !== previous.selection && (state.selection.length !== previous.selection.length || state.selection.some((id, index) => id !== previous.selection[index]))) {
    const only = state.doc.nodes[state.selection[0] ?? ''];
    if (state.selection.length === 0) out.selection = 'Nothing selected';
    else if (state.selection.length > 1) out.selection = `${state.selection.length} layers selected`;
    else if (isLayer(only)) out.selection = phrase(`Selected ${describeLayer(state.doc, only)}`);
  }
  if (state.tool !== previous.tool) out.tool = `${toolName(state.tool)} tool`;
  if (state.viewport.zoom !== previous.viewport.zoom) out.zoom = phrase(`Zoom ${Math.round(state.viewport.zoom * 100)}%`);
  return out;
}
