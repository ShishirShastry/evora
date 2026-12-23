import { DRAW_COMMANDS } from './drawCommands';
import { VECTOR_COMMANDS } from './vectorCommands';
import { openAnimationExport } from './animationExport';
import { commandRestricted, copyRestricted } from './shareRestrictions';
import { openDesignExport, openDesignImport } from './designFormats';
import { canOutlineText, outlineTextSelection } from './outlineText';
import { getBrowserMeasurer } from '../engine/text/measure';
import { currentSlideId, firstShownSlide, newPoll, newSlide, onSlidesPage, targetSlides, toggleSkipSlides } from './slides';
import { prepareExportFonts } from '../engine/export/fontExport';
import {
  croppedPaint,
  parseTokenClip,
  pasteTokens,
  approximateMeasurer,
  removeMeasurement,
  canFrameSelection,
  canResizeToFit,
  canTidyUp,
  addAutoLayout,
  containerAt,
  createComponent,
  createComponents,
  createComponentSet,
  createSetFromLayers,
  createInstance,
  detachInstances,
  detachNested,
  getPageIdOf,
  setSlideNumbers,
  slideOf,
  instanceOf,
  libraryOf,
  inComponent,
  isComponent,
  isSection,
  topLevelIds,
  setOf,
  isInstance,
  resetInstances,
  applyToPoint,
  addPage,
  addSegment,
  alignNodes,
  BOOLEAN_NAMES,
  booleanNodes,
  canBoolean,
  cornerVertex,
  detachVertex,
  getDescendantIds,
  getWorldMatrix,
  textNetwork,
  invert,
  isVector,
  outlineStrokes,
  removeVertices,
  setNetwork,
  smoothVertex,
  canFlatten,
  canOutlineStroke,
  canSplitIntersections,
  splitIntersections,
  clipboardAssets,
  copyNodes,
  parseClipboard,
  serializeClipboard,
  deleteNodes,
  deletePage,
  distributeNodes,
  duplicateNodes,
  duplicatePage,
  flattenNodes,
  flipNodes,
  flowDirection,
  getChildIds,
  getPages,
  getWorldBounds,
  groupNodes,
  isAutoLayout,
  isContainer,
  isFrame,
  isConnector,
  isLayer,
  isPage,
  moveNodesBy,
  pasteNodes,
  patchNodes,
  setTextStyle,
  styleTextRange,
  rectCenter,
  rectsIntersect,
  removeAutoLayout,
  removeAllAutoLayout,
  suggestAutoLayout,
  reorderNodes,
  shiftInFlow,
  ungroupNodes,
  unionRects,
  type AlignMode,
  type BooleanOperation,
  type ClipboardData,
  type Document,
  type DistributeAxis,
  type FlipAxis,
  type LayerPatch,
  type NodeId,
  type PageNode,
  type RangeStylePatch,
  type Rect,
  type ReorderMode,
  hasSelectableChildren,
  selectAllWithSame,
  type SameProperty,
  selectChildren,
  selectParents,
  selectSibling,
  movePoints,
} from '../core';
import { copyProperties, pasteOverSelection, pasteProperties, pasteToReplace, type CopiedProperties } from '../core/ops/pasteSpecial';
import { getSelectionFrame } from '../engine/input/selectionFrame';
import { copyLinkToSelection } from './fileLinks';
import { canWrapInSection, wrapSelectionInSection } from './sections';
import { fitRect, nextZoomStep, visibleRect, zoomAt } from '../engine/viewport';
import { editBoardText } from '../engine/input/boardTool';
import { BOARD_COMMANDS } from './boardCommands';
import { editParts, selectedPointCount, type EditorState, type EditorStore, type ToolId } from './editorStore';
import { canPushSelection, canRestoreSelection, canSelectInstances, canWrapSelectionInSlot, pushSelectionToMain, restoreSelectionComponent, selectAllInstances, wrapSelectionInSlot } from './componentActions';
import { selectAllFrames, selectInverse, selectMatching } from './selectCommands';
import { enhancedContrast, setViewModes, viewModes } from './viewModes';
import { canvasMedia, setCanvasMedia, setPlayAll } from './canvasMedia';
import { openBatchRename } from './batchRename';
import { frameSelection, resizeSelectionToFit, tidyUpSelection } from './layoutShortcuts';
import { nudgeAmounts, openNudgeAmount } from './nudge';
import { openCodeLayer } from './codeLayers';
import { openWebsite } from './website';
import { openLayerSearch } from './layerSearch';
import { readerOn, revealSelection, setReader } from './reader';
import type { VisionSimulation } from '../core';
import { openLanguageDialog } from '../i18n/language';
import { getTimeline, toggleTimeline } from './timeline';
import { isRecording, posedStore } from './motionPose';

/**
 * Editor commands: everything a menu item, a toolbar button or a keyboard
 * shortcut can do. Each is a plain function of the store, so the three entry
 * points always behave identically.
 */

// The application's own clipboard, shared by every open file in this tab. What is copied also goes on the
// system clipboard (see `clipboardText`), which is how it reaches other windows.
let clipboard: ClipboardData | null = null;

export function hasClipboard(): boolean {
  return clipboard !== null;
}

export function clearClipboard(): void {
  clipboard = null;
}

// ------------------------------------------------------------------ editing

export function deleteSelection(store: EditorStore): void {
  const { selection, apply, vectorEdit, selectedMeasurement, rightTab } = store.getState();
  if (selectedMeasurement && rightTab === 'inspect') {
    // In Developer Mode a selected measurement is what Delete takes away.
    apply('Delete measurement', (doc) => removeMeasurement(doc, selectedMeasurement));
    store.getState().setSelectedMeasurement(null);
    return;
  }
  if (vectorEdit) {
    // While a vector's points are being edited, Delete removes the selected points, not the layer.
    if (selectedPointCount(vectorEdit) === 0) return;
    apply('Delete points', (doc) =>
      editParts(vectorEdit).reduce((next, part) => {
        const node = next.nodes[part.id];
        return isVector(node) && part.vertices.length > 0 ? setNetwork(next, part.id, removeVertices(node.network, part.vertices)) : next;
      }, doc),
    );
    store.getState().setVectorEdit({ id: vectorEdit.id, vertices: [] });
    return;
  }
  if (selection.length === 0) return;
  apply('Delete', (doc) => deleteNodes(doc, selection), { select: [] });
}

export function duplicateSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  if (selection.length === 0) return;
  let created: NodeId[] = [];
  apply('Duplicate', (doc) => {
    const out = duplicateNodes(doc, selection);
    created = out.ids;
    // Offset the copies so they do not hide the originals.
    return moveNodesBy(out.doc, created, 10, 10);
  });
  store.getState().setSelection(created);
}

export function copySelection(store: EditorStore): boolean {
  const { doc, selection } = store.getState();
  return copyLayersOf(doc, selection);
}

/** Copies layers of a document, which need not be the open one: an old version's, to paste into the file as it is now. */
export function copyLayersOf(doc: Document, ids: readonly NodeId[]): boolean {
  if (copyRestricted()) return false;
  const payload = copyNodes(doc, ids);
  if (!payload) return false;
  // The images the layers use travel with them, so a paste into another file can show them.
  clipboard = { payload, assets: clipboardAssets(doc, payload) };
  return true;
}

/** Copies the selection and then deletes it. `copied` runs in between, while the layers still exist. */
export function cutSelection(store: EditorStore, copied?: () => void): void {
  if (!copySelection(store)) return;
  copied?.();
  const { selection, apply } = store.getState();
  apply('Cut', (doc) => deleteNodes(doc, selection), { select: [] });
}

/** What was last copied, as text for the system clipboard, with the names of the copied layers as plain text. */
export function clipboardText(): { data: string; names: string } | null {
  if (!clipboard) return null;
  return {
    data: serializeClipboard(clipboard),
    names: clipboard.payload.roots.map((root) => root.nodes[0]?.name ?? '').join('\n'),
  };
}

/**
 * Pastes layers read from the system clipboard, as copied in this window or
 * another one. False when the text is not layers that this version can read.
 */
/**
 * Styles and variable collections copied with "Copy" in the Libraries
 * dialog (a token clip, `tokenTransfer.ts`) pasted with the ordinary paste
 * shortcut: added to the file as its own, one undo step. Null when the text
 * is not a token clip.
 */
export function pasteTokenClipText(store: EditorStore, text: string): { styles: number; collections: number; variables: number } | null {
  const clip = parseTokenClip(text);
  if (!clip) return null;
  let counts = { styles: 0, collections: 0, variables: 0 };
  store.getState().apply('Paste styles and variables', (doc) => {
    const out = pasteTokens(doc, clip);
    counts = { styles: out.styles, collections: out.collections, variables: out.variables };
    return out.doc;
  });
  return counts;
}

export function pasteClipboardText(store: EditorStore, text: string): boolean {
  const data = parseClipboard(text);
  if (!data) return false;
  paste(store, data);
  return true;
}

export function paste(store: EditorStore, data: ClipboardData | null = clipboard): void {
  if (!data) return;
  const payload = data.payload;
  // The images the layers use are made known to this file before the layers arrive.
  store.getState().addAssets(data.assets);
  const state = store.getState();
  const samePage = payload.sourceDocumentId === state.doc.id && payload.sourcePageId === state.pageId;
  // Paste in place when the original spot is on screen; otherwise in the middle of the view.
  const view = visibleRect(state.viewport, state.canvasSize);
  const inPlace = samePage && (state.canvasSize.width === 0 || rectsIntersect(view, { ...payload.center, width: 0, height: 0 }));
  const center = inPlace ? undefined : state.canvasSize.width === 0 ? undefined : rectCenter(view);
  let created: NodeId[] = [];
  state.apply('Paste', (doc) => {
    const out = pasteNodes(doc, payload, { pageId: state.pageId, center: center && roundPoint(center) });
    created = out.ids;
    return out.doc;
  });
  store.getState().setSelection(created);
}

/** Pastes what was copied in place of each selected layer ("Paste to replace"). */
export function pasteReplacing(store: EditorStore, data: ClipboardData | null = clipboard): void {
  const state = store.getState();
  if (!data || state.selection.length === 0) return;
  state.addAssets(data.assets);
  let created: NodeId[] = [];
  store.getState().apply('Paste to replace', (doc) => {
    const out = pasteToReplace(doc, data.payload, state.selection);
    created = out.ids;
    return out.doc;
  });
  store.getState().setSelection(created);
}

/** Pastes what was copied centred over the selection ("Paste over selection"). */
export function pasteOver(store: EditorStore, data: ClipboardData | null = clipboard): void {
  const state = store.getState();
  if (!data) return;
  state.addAssets(data.assets);
  let created: NodeId[] = [];
  store.getState().apply('Paste over selection', (doc) => {
    const out = pasteOverSelection(doc, data.payload, state.selection, state.pageId);
    created = out.ids;
    return out.doc;
  });
  store.getState().setSelection(created);
}

/** The look last copied with "Copy properties". */
let copiedProperties: CopiedProperties | null = null;

export function copySelectionProperties(store: EditorStore): boolean {
  const { doc, selection } = store.getState();
  const first = selection[0] !== undefined ? doc.nodes[selection[0]] : undefined;
  if (!isLayer(first)) return false;
  copiedProperties = copyProperties(first);
  return true;
}

export function pasteSelectionProperties(store: EditorStore, only?: readonly string[]): void {
  const { selection } = store.getState();
  if (!copiedProperties || selection.length === 0) return;
  const properties = copiedProperties;
  store.getState().apply('Paste properties', (doc) => pasteProperties(doc, selection, properties, only));
}

export const hasCopiedProperties = (): boolean => copiedProperties !== null;
function roundPoint(p: { x: number; y: number }): { x: number; y: number } {
  return { x: Math.round(p.x), y: Math.round(p.y) };
}

/** Selects every unlocked, visible layer at the level the user is working on. */
export function selectAll(store: EditorStore): void {
  const { doc, pageId, selection, setSelection, vectorEdit, setVectorEdit } = store.getState();
  const edited = vectorEdit ? doc.nodes[vectorEdit.id] : undefined;
  if (vectorEdit && isVector(edited)) {
    // While vectors' points are being edited, "all" means all of their points.
    const all = (id: NodeId) => {
      const node = doc.nodes[id];
      return isVector(node) ? node.network.vertices.map((_, index) => index) : [];
    };
    setVectorEdit({
      id: vectorEdit.id,
      vertices: all(vectorEdit.id),
      others: (vectorEdit.others ?? []).map((part) => ({ id: part.id, vertices: all(part.id) })),
    });
    return;
  }
  const first = selection[0] !== undefined ? doc.nodes[selection[0]] : undefined;
  const parentId = isLayer(first) ? first.parentId : pageId;
  setSelection(
    getChildIds(doc, parentId).filter((id) => {
      const node = doc.nodes[id];
      return isLayer(node) && node.visible && !node.locked;
    }),
  );
}

/** Turns the selected shapes into one editable vector layer. */
export function flattenSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  const created: NodeId[] = [];
  apply('Flatten', (doc) => {
    const out = flattenNodes(doc, selection);
    if (!out) return doc;
    created.push(out.id);
    return out.doc;
  });
  if (created.length > 0) store.getState().setSelection(created);
}

/** Turns the strokes of the selected layers into filled shapes. */
export function outlineStrokeSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  const made: NodeId[] = [];
  apply('Outline stroke', (doc) => {
    const out = outlineStrokes(doc, selection);
    if (!out) return doc;
    made.push(...out.ids);
    return out.doc;
  });
  if (made.length > 0) store.getState().setSelection(made);
}

/**
 * Puts a shared point wherever the selected vectors' segments cross, as one
 * undo step. While points are being edited, only the paths of the selected
 * points are split (all of the layer's when none is selected), and the new
 * points at the crossings become the selected points.
 */
export function splitIntersectionsSelection(store: EditorStore): void {
  const { selection, apply, vectorEdit } = store.getState();
  const made: number[] = [];
  apply('Split at intersections', (doc) => {
    const out = splitIntersections(doc, vectorEdit ? [vectorEdit.id] : selection, vectorEdit?.vertices);
    if (!out) return doc;
    if (vectorEdit) made.push(...(out.crossings[vectorEdit.id] ?? []));
    return out.doc;
  });
  if (vectorEdit && made.length > 0) store.getState().setVectorEdit({ id: vectorEdit.id, vertices: made });
}

/**
 * Combines the selected shapes in a boolean group. Text takes part with its
 * letters: the fonts it needs are loaded first, and text whose font can't be
 * read is left as it is, which `notify` is told.
 */
export function booleanSelection(store: EditorStore, operation: BooleanOperation, notify?: (message: string) => void): void {
  const { doc, selection } = store.getState();
  const texts = selection.flatMap((id) => [id, ...getDescendantIds(doc, id)]).filter((id) => doc.nodes[id]?.type === 'TEXT');
  const combine = (): void => {
    const created: NodeId[] = [];
    const { selection: now, apply } = store.getState();
    apply(BOOLEAN_NAMES[operation], (current) => {
      const out = booleanNodes(current, now, operation);
      if (!out) return current;
      created.push(out.id);
      return out.doc;
    });
    if (created.length > 0) store.getState().setSelection(created);
    const nodes = texts.map((id) => doc.nodes[id]);
    if (nodes.some((node) => node?.type === 'TEXT' && !textNetwork(node))) notify?.('Text was left out, because its font could not be read.');
  };
  if (texts.length === 0) combine();
  else void prepareExportFonts(doc, texts).then(combine);
}

function booleanCommand(operation: BooleanOperation, label: string, code: string): Command {
  return {
    id: `object.${operation.toLowerCase()}`,
    label,
    group: 'Object',
    shortcut: `Ctrl+Alt+${code.replace('Key', '')}`,
    keys: [{ code, ctrl: true, alt: true }],
    enabled: (state) => canBoolean(state.doc, state.selection),
    run: ({ store, app }) => booleanSelection(store, operation, (message) => app.notify?.(message, true)),
  };
}

/** Shapes whose points can be edited directly: Enter converts them to a vector on the spot (Figma: no Flatten needed). */
const POINT_EDITABLE_SHAPES = new Set(['POLYGON', 'STAR', 'RECTANGLE', 'ELLIPSE', 'LINE']);

/**
 * The selected layers whose points could be edited, when every selected layer
 * is an unlocked vector or plain shape: one layer, or several for multi-edit.
 */
function editableVectors(state: EditorState): NodeId[] | null {
  if (state.selection.length === 0) return null;
  for (const id of state.selection) {
    const node = state.doc.nodes[id];
    if (!isLayer(node) || node.locked || isConnector(node) || !(isVector(node) || POINT_EDITABLE_SHAPES.has(node.type))) return null;
  }
  return [...state.selection];
}

/** A shape converted only to edit its points: left again without an edit, the conversion is undone. */
let convertedForEdit: { id: NodeId; doc: unknown } | null = null;

/** Starts editing the points of the selected vector, or finishes editing them. */
export function toggleVectorEdit(store: EditorStore): void {
  const state = store.getState();
  if (state.vectorEdit) {
    const untouched = convertedForEdit !== null && convertedForEdit.id === state.vectorEdit.id && convertedForEdit.doc === state.doc;
    convertedForEdit = null;
    state.setVectorEdit(null);
    if (untouched) store.getState().undo();
    if (store.getState().tool === 'pen') store.getState().setTool('move');
    return;
  }
  const ids = editableVectors(state);
  if (!ids) return;
  const shapes = ids.filter((id) => !isVector(state.doc.nodes[id]));
  if (shapes.length > 0) {
    // Each shape is converted on its own, so it keeps its place and its ID.
    state.apply('Edit points', (doc) => shapes.reduce((next, id) => flattenNodes(next, [id])?.doc ?? next, doc), { select: ids });
    if (!ids.every((id) => isVector(store.getState().doc.nodes[id]))) return;
    if (ids.length === 1) convertedForEdit = { id: ids[0] as NodeId, doc: store.getState().doc };
  }
  const [first, ...rest] = ids as [NodeId, ...NodeId[]];
  store.getState().setVectorEdit({ id: first, vertices: [], others: rest.map((id) => ({ id, vertices: [] })) });
}

/** Connects the two selected points with a straight segment, which is how two open ends are joined. */
export function joinPoints(store: EditorStore): void {
  const { vectorEdit, apply } = store.getState();
  if (!vectorEdit || vectorEdit.vertices.length !== 2) return;
  const [a, b] = vectorEdit.vertices as [number, number];
  apply('Join points', (doc) => {
    const node = doc.nodes[vectorEdit.id];
    return isVector(node) ? setNetwork(doc, vectorEdit.id, addSegment(node.network, a, b).network) : doc;
  });
}

/** Makes the selected points smooth (handles in line through the point) or corners (no handles). */
export function setPointType(store: EditorStore, type: 'SMOOTH' | 'CORNER'): void {
  const { vectorEdit, apply } = store.getState();
  if (!vectorEdit || selectedPointCount(vectorEdit) === 0) return;
  apply(type === 'SMOOTH' ? 'Smooth points' : 'Corner points', (doc) =>
    editParts(vectorEdit).reduce((next, part) => {
      const node = next.nodes[part.id];
      if (!isVector(node) || part.vertices.length === 0) return next;
      let network = node.network;
      for (const vertex of part.vertices) network = type === 'SMOOTH' ? smoothVertex(network, vertex) : cornerVertex(network, vertex);
      return setNetwork(next, part.id, network);
    }, doc),
  );
}

/** Cuts the path open at each selected point, so that the segments that met there can be pulled apart. */
export function cutAtPoints(store: EditorStore): void {
  const { vectorEdit, apply } = store.getState();
  if (!vectorEdit || vectorEdit.vertices.length === 0) return;
  const added: number[] = [];
  apply('Cut path', (doc) => {
    const node = doc.nodes[vectorEdit.id];
    if (!isVector(node)) return doc;
    let network = node.network;
    for (const vertex of vectorEdit.vertices) {
      const cut = detachVertex(network, vertex);
      network = cut.network;
      added.push(...cut.added);
    }
    return setNetwork(doc, vectorEdit.id, network);
  });
  // The new ends are selected, ready to be dragged away from the points they were cut from.
  if (added.length > 0) store.getState().setVectorEdit({ id: vectorEdit.id, vertices: added });
}

export function nudgeSelection(store: EditorStore, dx: number, dy: number): void {
  const { selection, apply, vectorEdit } = store.getState();
  if (vectorEdit && selectedPointCount(vectorEdit) > 0) {
    // While points are selected, the arrow keys move them rather than the layer, in every layer being edited.
    apply('Move points', (doc) => movePoints(doc, editParts(vectorEdit), dx, dy));
    return;
  }
  if (selection.length === 0) return;
  // Layers that a frame lays out cannot be moved a pixel; the arrow keys along its direction change their place in it.
  const { doc } = store.getState();
  const direction = flowDirection(doc, selection[0] as NodeId);
  if (direction) {
    const step = direction === 'HORIZONTAL' ? dx : dy;
    if (step === 0) return;
    apply('Reorder', (d) => shiftInFlow(d, selection, step > 0 ? 1 : -1) ?? moveNodesBy(d, selection, dx, dy));
    return;
  }
  apply('Move', (doc) => moveNodesBy(doc, selection, dx, dy));
}

export function reorderSelection(store: EditorStore, mode: ReorderMode): void {
  const { selection, apply } = store.getState();
  if (selection.length === 0) return;
  const labels: Record<ReorderMode, string> = {
    front: 'Bring to front',
    back: 'Send to back',
    forward: 'Bring forward',
    backward: 'Send backward',
  };
  apply(labels[mode], (doc) => reorderNodes(doc, selection, mode));
}

function toggleFlag(store: EditorStore, ids: readonly NodeId[], key: 'visible' | 'locked', label: [string, string]): void {
  const { doc, apply } = store.getState();
  const layers = ids.map((id) => doc.nodes[id]).filter(isLayer);
  if (layers.length === 0) return;
  // If any layer has the flag off, turn it on for all; otherwise turn it off.
  const value = layers.some((layer) => !layer[key]);
  const patches: Record<NodeId, LayerPatch> = {};
  for (const layer of layers) patches[layer.id] = { [key]: value };
  apply(value ? label[0] : label[1], (d) => patchNodes(d, patches));
}

export function toggleVisible(store: EditorStore, ids: readonly NodeId[] = store.getState().selection): void {
  toggleFlag(store, ids, 'visible', ['Show', 'Hide']);
}

export function toggleLocked(store: EditorStore, ids: readonly NodeId[] = store.getState().selection): void {
  toggleFlag(store, ids, 'locked', ['Lock', 'Unlock']);
}

export function renameNode(store: EditorStore, id: NodeId, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  store.getState().apply('Rename', (doc) => patchNodes(doc, { [id]: { name: trimmed } }));
}

/** Applies the same property patch to several layers as one undo step. */
export function updateLayers(store: EditorStore, label: string, ids: readonly NodeId[], patch: LayerPatch): void {
  store.getState().apply(label, (doc) => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const id of ids) if (doc.nodes[id]?.type !== 'TEXT') patches[id] = patch;
    // A text layer given a font, a size, fills and so on has them for all of its text, styled parts included.
    return setTextStyle(patchNodes(doc, patches), ids, patch);
  });
}

/**
 * Gives text a font, a size, a weight and so on. While part of the text that
 * is being edited is selected, only that part gets it; otherwise the layers
 * do, as a whole. One undo step either way.
 */
export function styleText(store: EditorStore, label: string, ids: readonly NodeId[], patch: RangeStylePatch): void {
  const state = store.getState();
  const editing = state.editingTextId;
  const selected = state.textSelection;
  if (editing !== null && selected && selected.end > selected.start && ids.length === 1 && ids[0] === editing) {
    state.apply(label, (doc) => styleTextRange(doc, editing, selected.start, selected.end, patch));
    return;
  }
  // A colour for a whole layer is its fill, which has its own controls. A link or a nesting level
  // belongs to characters, so for a whole layer it goes on all of its text.
  const { color: _color, hyperlink, indentLevel, ...rest } = patch;
  void _color;
  const whole: LayerPatch = {};
  for (const [key, value] of Object.entries(rest)) (whole as Record<string, unknown>)[key] = value === null && key !== 'lineHeight' ? undefined : value;
  const ranged: RangeStylePatch = {};
  if (hyperlink !== undefined) ranged.hyperlink = hyperlink;
  if (indentLevel !== undefined) ranged.indentLevel = indentLevel;
  if (Object.keys(whole).length === 0 && Object.keys(ranged).length === 0) return;
  state.apply(label, (doc) => {
    let next = doc;
    if (Object.keys(whole).length > 0) {
      const patches: Record<NodeId, LayerPatch> = {};
      for (const id of ids) if (next.nodes[id]?.type !== 'TEXT') patches[id] = whole;
      next = setTextStyle(patchNodes(next, patches), ids, whole);
    }
    if (Object.keys(ranged).length > 0) {
      for (const id of ids) {
        const node = next.nodes[id];
        if (node?.type === 'TEXT') next = styleTextRange(next, id, 0, node.characters.length, ranged);
      }
    }
    return next;
  });
}

/**
 * Changes the paragraphs of text: those the caret or selection is in while a
 * text is being edited, otherwise all of each layer's text. One undo step.
 */
export function editParagraphs(store: EditorStore, label: string, ids: readonly NodeId[], change: (doc: Document, id: NodeId, start: number, end: number) => Document): void {
  const state = store.getState();
  const editing = state.editingTextId;
  const selected = state.textSelection;
  state.apply(label, (doc) => {
    let next = doc;
    for (const id of ids) {
      const node = next.nodes[id];
      if (node?.type !== 'TEXT') continue;
      if (id === editing && selected) next = change(next, id, selected.start, selected.end);
      else next = change(next, id, 0, node.characters.length);
    }
    return next;
  });
}

/** The event that opens the find and replace bar. */
export const FIND_EVENT = 'evora:find-text';

// ------------------------------------------------------------------ arrange

export function groupSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  if (selection.length === 0) return;
  let created: NodeId | null = null;
  apply('Group', (doc) => {
    const out = groupNodes(doc, selection);
    if (!out) return doc;
    created = out.id;
    return out.doc;
  });
  if (created) store.getState().setSelection([created]);
}

/**
 * "Add Auto Layout". A selected frame starts laying out its children; any
 * other selection is put into a new frame that lays it out. Either way the
 * frame ends up selected.
 */
export function addAutoLayoutSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  if (selection.length === 0) return;
  let frame: NodeId | null = null;
  apply('Add Auto Layout', (doc) => {
    const out = addAutoLayout(doc, selection);
    if (!out) return doc;
    frame = out.id;
    return out.doc;
  });
  if (frame) store.getState().setSelection([frame]);
}

/** Switches Auto Layout off for the selected frames; their children stay where they are. */
export function removeAutoLayoutSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  apply('Remove Auto Layout', (doc) => removeAutoLayout(doc, selection));
}

/**
 * "Suggest Auto Layout": the selected frames, and every plain frame inside
 * them whose children sit in a clean row or column, are given Auto Layout,
 * innermost first, moving nothing by more than a pixel. One undo step.
 */
export function suggestAutoLayoutSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  apply('Suggest Auto Layout', (doc) => suggestAutoLayout(doc, selection).doc);
}

/** "Remove all Auto Layout": off for the selected frames and every frame inside them; nothing moves. */
export function removeAllAutoLayoutSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  apply('Remove all Auto Layout', (doc) => removeAllAutoLayout(doc, selection));
}

/** Whether the selection is a single frame that lays out its children (a second "Add" would wrap it in another). */
export function hasAutoLayout(state: EditorState): boolean {
  return state.selection.some((id) => isAutoLayout(state.doc.nodes[id]));
}

/** "Create component": the selected frame becomes a component, or the selection is put into one. */
export function createComponentSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  let made: NodeId | null = null;
  apply('Create component', (doc) => {
    const out = createComponent(doc, selection);
    if (!out) return doc;
    made = out.id;
    return out.doc;
  });
  if (made) store.getState().setSelection([made]);
}

/** "Create multiple components": each selected layer becomes a component of its own. */
export function createComponentsSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  let made: NodeId[] = [];
  apply('Create multiple components', (doc) => {
    const out = createComponents(doc, selection);
    made = out?.ids ?? [];
    return out?.doc ?? doc;
  });
  if (made.length > 0) store.getState().setSelection(made);
}

/** "Create component set": the selected layers become components, and those the variants of a new set. */
export function createSetSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  let made: NodeId | null = null;
  apply('Create component set', (doc) => {
    const out = createSetFromLayers(doc, selection);
    made = out?.id ?? null;
    return out?.doc ?? doc;
  });
  if (made) store.getState().setSelection([made]);
}

/** The selected layers that could each become a component; empty when fewer than two could. */
function severalToMake(state: EditorState): NodeId[] {
  const ids = topLevelIds(state.doc, state.selection).filter((id) => isLayer(state.doc.nodes[id]) && !inComponent(state.doc, id) && !isSection(state.doc.nodes[id]));
  return ids.length > 1 ? ids : [];
}

/** Whether the selection can become a component set: layers beside each other of which some are not components yet ("Combine as variants" is for those that all are). */
function canCreateSet(state: EditorState): boolean {
  const ids = topLevelIds(state.doc, state.selection);
  const parentId = state.doc.nodes[ids[0] as NodeId]?.parentId;
  const makes = new Set(ids.filter((id) => isLayer(state.doc.nodes[id]) && !inComponent(state.doc, id) && !isSection(state.doc.nodes[id])));
  return ids.length > 1 && makes.size > 0 && ids.every((id) => state.doc.nodes[id]?.parentId === parentId && (makes.has(id) || (isComponent(state.doc.nodes[id]) && setOf(state.doc, id) === null)));
}

/** "Combine as variants": the selected components become the variants of a new component set. */
export function createComponentSetSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  let made: NodeId | null = null;
  apply('Combine as variants', (doc) => {
    const out = createComponentSet(doc, selection);
    if (!out) return doc;
    made = out.id;
    return out.doc;
  });
  if (made) store.getState().setSelection([made]);
}

/** Whether the selection can become a component: nothing in it is one already, or is inside one or inside an instance. */
export function canCreateComponent(state: EditorState): boolean {
  return state.selection.length > 0 && createComponent(state.doc, state.selection) !== null;
}

/**
 * Places an instance of a component in the middle of the view (inside the
 * frame that is there, if any), and selects it.
 */
export function insertInstance(store: EditorStore, componentId: NodeId): void {
  const state = store.getState();
  const component = state.doc.nodes[componentId];
  if (!isComponent(component)) return;
  const view = visibleRect(state.viewport, state.canvasSize);
  const middle = state.canvasSize.width === 0 ? null : rectCenter(view);
  let made: NodeId | null = null;
  state.apply('Insert instance', (doc) => {
    let place: { parentId: NodeId; at: { x: number; y: number } } | undefined;
    // On another page, or with nothing to see, it goes beside its component.
    if (middle && getPageIdOf(doc, componentId) !== null) {
      const parentId = containerAt(doc, state.pageId, middle, new Set([componentId]));
      const local = applyToPoint(invert(getWorldMatrix(doc, parentId === state.pageId ? null : parentId)), middle);
      place = { parentId, at: { x: Math.round(local.x - component.width / 2), y: Math.round(local.y - component.height / 2) } };
    }
    const out = createInstance(doc, componentId, place) ?? createInstance(doc, componentId);
    if (!out) return doc;
    made = out.id;
    return out.doc;
  });
  if (made) store.getState().setSelection([made]);
}

/** The single selected component, if that is what is selected. */
function selectedComponent(state: EditorState): NodeId | null {
  const only = state.selection.length === 1 ? state.doc.nodes[state.selection[0] as NodeId] : undefined;
  return isComponent(only) ? only.id : null;
}

/** "Create instance": an instance of the selected component, beside it. */
export function createInstanceOfSelection(store: EditorStore): void {
  const state = store.getState();
  const componentId = selectedComponent(state);
  if (!componentId) return;
  let made: NodeId | null = null;
  state.apply('Create instance', (doc) => {
    const out = createInstance(doc, componentId);
    if (!out) return doc;
    made = out.id;
    return out.doc;
  });
  if (made) store.getState().setSelection([made]);
}

/** The instances among the selected layers that are not themselves inside an instance. */
function selectedInstances(state: EditorState): NodeId[] {
  return state.selection.filter((id) => {
    const node = state.doc.nodes[id];
    return isInstance(node) && node.sourceId === null;
  });
}

export function detachSelection(store: EditorStore): void {
  const state = store.getState();
  const ids = selectedInstances(state);
  // An instance inside another is detached too: the outer ones first (Figma's way).
  const nested = state.selection.filter((id) => isInstance(state.doc.nodes[id]) && !ids.includes(id));
  if (ids.length > 0 || nested.length > 0) state.apply('Detach instance', (doc) => nested.reduce((next, id) => detachNested(next, id), detachInstances(doc, ids)));
}

export function resetSelection(store: EditorStore): void {
  const state = store.getState();
  const ids = state.selection.filter((id) => isInstance(state.doc.nodes[id]));
  if (ids.length > 0) state.apply('Reset instance', (doc) => resetInstances(doc, ids));
}

/** Shows and selects the component of the selected instance (or of the instance the selected layer is in). */
export function goToMainComponent(store: EditorStore): void {
  const state = store.getState();
  const only = state.selection.length === 1 ? state.doc.nodes[state.selection[0] as NodeId] : undefined;
  const instance = isInstance(only) ? only : only ? instanceOf(state.doc, only.id) : null;
  const componentId = instance?.componentId;
  // A component from a library is in the library's file, not on a page of this one.
  if (!componentId || libraryOf(state.doc, componentId)) return;
  const pageId = getPageIdOf(state.doc, componentId);
  if (pageId) state.setPage(pageId);
  store.getState().setSelection([componentId]);
}

/**
 * "Use as mask". One layer: it becomes a mask for the layers above it in
 * its parent, or stops being one. Several layers: they are grouped, and the
 * bottom-most becomes the mask of the others, so the mask reaches no
 * further than the group.
 */
export function maskSelection(store: EditorStore): void {
  const { selection, apply, doc } = store.getState();
  const layers = selection.map((id) => doc.nodes[id]).filter(isLayer);
  const only = layers[0];
  if (!only) return;
  if (layers.length === 1) {
    apply(only.isMask ? 'Remove mask' : 'Use as mask', (d) => patchNodes(d, { [only.id]: { isMask: !only.isMask } }));
    return;
  }
  const created: NodeId[] = [];
  apply('Use as mask', (d) => {
    const out = groupNodes(d, selection);
    if (!out) return d;
    const bottom = getChildIds(out.doc, out.id)[0];
    if (!bottom) return d;
    created.push(out.id);
    return patchNodes(out.doc, { [bottom]: { isMask: true }, [out.id]: { name: 'Mask group' } });
  });
  if (created.length > 0) store.getState().setSelection(created);
}

export function ungroupSelection(store: EditorStore): void {
  const { selection, apply } = store.getState();
  let released: NodeId[] = [];
  apply('Ungroup', (doc) => {
    const out = ungroupNodes(doc, selection);
    released = out.ids;
    return out.doc;
  });
  if (released.length > 0) store.getState().setSelection(released);
}

const ALIGN_LABELS: Record<AlignMode, string> = {
  left: 'Align left',
  centerX: 'Align horizontal centres',
  right: 'Align right',
  top: 'Align top',
  centerY: 'Align vertical centres',
  bottom: 'Align bottom',
};

export function alignSelection(store: EditorStore, mode: AlignMode): void {
  const { selection, apply } = store.getState();
  apply(ALIGN_LABELS[mode], (doc) => alignNodes(doc, selection, mode));
}

export function distributeSelection(store: EditorStore, axis: DistributeAxis): void {
  const { selection, apply } = store.getState();
  apply(axis === 'horizontal' ? 'Distribute horizontal spacing' : 'Distribute vertical spacing', (doc) =>
    distributeNodes(doc, selection, axis),
  );
}

export function flipSelection(store: EditorStore, axis: FlipAxis): void {
  const { selection, apply } = store.getState();
  apply(axis === 'horizontal' ? 'Flip horizontal' : 'Flip vertical', (doc) => flipNodes(doc, selection, axis));
}

/** Aligning needs something to align to: other selected layers, or the frame a single layer is in. */
export function canAlign(state: EditorState): boolean {
  if (state.selection.length > 1) return true;
  const only = state.selection[0] !== undefined ? state.doc.nodes[state.selection[0]] : undefined;
  return isLayer(only) && isFrame(state.doc.nodes[only.parentId]);
}

export function canUngroup(state: EditorState): boolean {
  return state.selection.some((id) => {
    const node = state.doc.nodes[id];
    return isLayer(node) && isContainer(node) && getChildIds(state.doc, id).length > 0;
  });
}

// -------------------------------------------------------------------- pages

export function createPage(store: EditorStore): void {
  const state = store.getState();
  let created: NodeId | null = null;
  state.apply(
    'Add page',
    (doc) => {
      const out = addPage(doc, undefined, state.pageId);
      created = out.id;
      return out.doc;
    },
    { select: [] },
  );
  if (created) store.getState().setPage(created);
}

export function removePage(store: EditorStore, pageId: NodeId): void {
  const state = store.getState();
  if (getPages(state.doc).length <= 1) return;
  state.apply('Delete page', (doc) => deletePage(doc, pageId), { select: [] });
}

export function copyPage(store: EditorStore, pageId: NodeId): void {
  let created: NodeId | null = null;
  store.getState().apply(
    'Duplicate page',
    (doc) => {
      const out = duplicatePage(doc, pageId);
      if (!out) return doc;
      created = out.id;
      return out.doc;
    },
    { select: [] },
  );
  if (created) store.getState().setPage(created);
}

// --------------------------------------------------------------------- view

function canvasCenter(state: EditorState): { x: number; y: number } {
  return { x: state.canvasSize.width / 2, y: state.canvasSize.height / 2 };
}

export function setZoom(store: EditorStore, zoom: number): void {
  const state = store.getState();
  state.setViewport(zoomAt(state.viewport, canvasCenter(state), zoom));
}

export function zoomIn(store: EditorStore): void {
  setZoom(store, nextZoomStep(store.getState().viewport.zoom, 1));
}

export function zoomOut(store: EditorStore): void {
  setZoom(store, nextZoomStep(store.getState().viewport.zoom, -1));
}

/** Bounds of everything visible on the current page, or null for an empty page. */
export function pageContentBounds(state: EditorState): Rect | null {
  const rects: Rect[] = [];
  for (const id of getChildIds(state.doc, state.pageId)) {
    const node = state.doc.nodes[id];
    if (isLayer(node) && node.visible) rects.push(getWorldBounds(state.doc, id));
  }
  return unionRects(rects);
}

export function zoomToFit(store: EditorStore): void {
  const state = store.getState();
  if (state.canvasSize.width === 0) return;
  const bounds = pageContentBounds(state);
  if (!bounds) {
    state.setViewport({ x: -state.canvasSize.width / 2, y: -state.canvasSize.height / 2, zoom: 1 });
    return;
  }
  state.setViewport(fitRect(bounds, state.canvasSize, 64, 1));
}

export function zoomToSelection(store: EditorStore): void {
  const state = store.getState();
  if (state.canvasSize.width === 0) return;
  const frame = getSelectionFrame(state.doc, state.selection);
  if (!frame) {
    zoomToFit(store);
    return;
  }
  state.setViewport(fitRect(frame.bounds, state.canvasSize, 96, 16));
}

// ---------------------------------------------------------- command registry

/** Callbacks into the application shell for commands that are not document edits. */
export interface AppActions {
  /** Cancels a drag in progress. Returns true if there was one. */
  cancelInteraction(): boolean;
  openShortcuts(): void;
  /** Opens the dialog for publishing this file and for the libraries it uses. */
  openLibraries?(): void;
  /** Opens a library tool of 1.1: copying styles and variables, extended collections, or updating the selected instance only. */
  openLibraryTool?(tool: 'tokens' | 'extended' | 'updateInstance'): void;
  /** Opens the dialog that exports everything in the file that has export settings. */
  openExport?(): void;
  /** Saves the slides page as a PDF, a page for each slide. */
  exportSlides?(): void;
  /** Saves the slides page as a PowerPoint file. */
  exportPowerPoint?(): void;
  /** Copies the selection to the system clipboard as a picture, as SVG text or as CSS. */
  copyAs?(kind: 'PNG' | 'SVG' | 'CSS'): void;
  /** Copies a link that opens this file with the selected layers selected. */
  copyLink?(): void;
  /** Mutes or unmutes this person in the file's audio call; nothing outside one. */
  toggleCallMute?(): void;
  /** Plays the prototype of the page, from a frame or from where it starts. */
  present?(startId?: NodeId): void;
  /**
   * Copies a link that opens the prototype for others, from a frame or from
   * where it starts. Only a shared file has one: for a file on this device it
   * opens the Share dialog, saying why, instead.
   */
  copyPrototypeLink?(startId?: NodeId): void;
  /** Writes the file to local storage immediately. */
  saveNow(): void;
  /** Saves a `.evora` copy to disk. */
  saveAs(): void;
  /** Lets the user choose image files and places them on the canvas. */
  placeImage(): void;
  /** Lets the user choose a design file (Sketch, Figma, PDF, Evora) and opens it as a new file. */
  importFile?(): void;
  /** Saves a copy of the file as a Sketch file. */
  saveSketch?(): void;
  goHome(): void;
  /**
   * Puts what was just copied on the system clipboard as well, where the
   * surroundings have one. Without it, copying still works inside the application.
   */
  copyToSystemClipboard?(): void;
  /** Opens the Share dialog: people, roles and the link of a shared file, or sharing a file from this device. Free for everyone. */
  share?(): void;
  /** Picks up or puts down the Comment tool (a click on the canvas then places a comment). */
  commentTool?(): void;
  /** Opens the searchable component picker: to insert an instance (Shift+I) or to swap the selected instances. */
  openComponentPicker?(mode: 'insert' | 'swap'): void;
  /** Opens the searchable Actions menu: every command, plugin, component and page. */
  openActions?(): void;
  /** Replaces the selection with a picture of it (an image-filled rectangle). */
  rasterize?(): void;
  /** Makes a layer the file's thumbnail in the file browser (null: the first page again). */
  setThumbnail?(nodeId: string | null): void;
  /** Shows the user a short notice (a toast); `error` marks one that reports a problem. */
  notify?(message: string, error?: boolean): void;
}

export interface CommandEnv {
  store: EditorStore;
  app: AppActions;
}

export interface KeyBinding {
  /** `KeyboardEvent.code`, for example "KeyD", "Digit1", "BracketRight". */
  code: string;
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export type CommandGroup = 'Tools' | 'File' | 'Edit' | 'View' | 'Object' | 'Arrange' | 'Slides' | 'Help';

export interface Command {
  id: string;
  label: string;
  group: CommandGroup;
  /** How the shortcut is shown in menus and in the shortcut reference. */
  shortcut?: string;
  keys?: KeyBinding[];
  enabled?: (state: EditorState) => boolean;
  /** For commands that switch something on and off: whether it is on. Shown as a tick in menus. */
  checked?: (state: EditorState) => boolean;
  run: (env: CommandEnv) => void;
  /** What its keys do, when that is not what choosing it does. */
  runByKey?: (env: CommandEnv) => void;
}

const hasSelection = (state: EditorState): boolean => state.selection.length > 0;

function alignCommand(mode: AlignMode, code: string): Command {
  return {
    id: `arrange.align.${mode}`,
    label: ALIGN_LABELS[mode],
    group: 'Arrange',
    shortcut: `Alt+${code.replace('Key', '')}`,
    keys: [{ code, alt: true }],
    enabled: canAlign,
    run: ({ store }) => alignSelection(store, mode),
  };
}

function toolCommand(tool: ToolId, label: string, code?: string): Command {
  return {
    id: `tool.${tool}`,
    label,
    group: 'Tools',
    shortcut: code ? code.replace('Key', '') : undefined,
    keys: code ? [{ code }] : undefined,
    run: ({ store, app }) => {
      app.cancelInteraction();
      store.getState().setTool(tool);
    },
  };
}

/** An arrow key: `dx` and `dy` give the direction, and the distance is the nudge amount set on this device. */
function nudgeCommand(id: string, label: string, code: string, dx: number, dy: number, big: boolean): Command {
  const arrow = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓' }[code] ?? code;
  return {
    id,
    label,
    group: 'Edit',
    shortcut: big ? `Shift+${arrow}` : arrow,
    keys: [{ code, shift: big }],
    enabled: hasSelection,
    run: ({ store }) => {
      const amount = nudgeAmounts.getState()[big ? 'big' : 'small'];
      nudgeSelection(store, dx * amount, dy * amount);
    },
  };
}

const SIMULATION_LABELS: Record<VisionSimulation, string> = {
  NONE: 'Normal vision',
  PROTANOPIA: 'Simulate protanopia (no red)',
  DEUTERANOPIA: 'Simulate deuteranopia (no green)',
  TRITANOPIA: 'Simulate tritanopia (no blue)',
  ACHROMATOPSIA: 'Simulate achromatopsia (no colour)',
};

/** Shows the canvas as someone with a colour-vision deficiency sees it; the design itself does not change. */
function simulationCommand(kind: VisionSimulation): Command {
  return {
    id: `view.simulate.${kind.toLowerCase()}`,
    label: SIMULATION_LABELS[kind],
    group: 'View',
    checked: () => viewModes.getState().simulation === kind,
    run: () => setViewModes({ simulation: kind }),
  };
}

const SAME_LABELS: Record<SameProperty, string> = {
  fill: 'Select all with same fill',
  stroke: 'Select all with same stroke',
  effect: 'Select all with same effect',
  font: 'Select all with same font',
  type: 'Select all with same layer type',
  instance: 'Select all with same instance',
  style: 'Select all with same style or variable',
};

export const COMMANDS: readonly Command[] = [
  toolCommand('move', 'Move', 'KeyV'),
  toolCommand('scale', 'Scale', 'KeyK'),
  toolCommand('hand', 'Hand', 'KeyH'),
  toolCommand('frame', 'Frame', 'KeyF'),
  {
    ...toolCommand('section', 'Section'),
    shortcut: 'Shift+S',
    keys: [{ code: 'KeyS', shift: true }],
    // With layers selected that a section can go round, the keys wrap them; otherwise they pick up the tool.
    runByKey: ({ store, app }) => {
      const state = store.getState();
      if (canWrapInSection(state.doc, state.selection)) void wrapSelectionInSection(store);
      else {
        app.cancelInteraction();
        store.getState().setTool('section');
      }
    },
  },
  toolCommand('slice', 'Slice', 'KeyS'),
  toolCommand('rectangle', 'Rectangle', 'KeyR'),
  toolCommand('ellipse', 'Ellipse', 'KeyO'),
  toolCommand('line', 'Line', 'KeyL'),
  toolCommand('polygon', 'Polygon'),
  toolCommand('star', 'Star'),
  toolCommand('text', 'Text', 'KeyT'),
  toolCommand('pen', 'Pen', 'KeyP'),
  {
    id: 'tool.pencil',
    label: 'Pencil',
    group: 'Tools',
    shortcut: 'Shift+P',
    keys: [{ code: 'KeyP', shift: true }],
    run: ({ store, app }) => {
      app.cancelInteraction();
      store.getState().setTool('pencil');
    },
  },
  {
    id: 'tool.comment',
    label: 'Comment',
    group: 'Tools',
    shortcut: 'C',
    keys: [{ code: 'KeyC' }],
    run: ({ app }) => {
      app.cancelInteraction();
      app.commentTool?.();
    },
  },

  {
    id: 'file.save',
    label: 'Save now',
    group: 'File',
    shortcut: 'Ctrl+S',
    keys: [{ code: 'KeyS', ctrl: true }],
    run: ({ app }) => app.saveNow(),
  },
  {
    id: 'file.saveAs',
    label: 'Save a copy to disk…',
    group: 'File',
    shortcut: 'Ctrl+Shift+S',
    keys: [{ code: 'KeyS', ctrl: true, shift: true }],
    run: ({ app }) => app.saveAs(),
  },
  {
    id: 'file.placeImage',
    label: 'Place image or video…',
    group: 'File',
    shortcut: 'Ctrl+Shift+K',
    keys: [{ code: 'KeyK', ctrl: true, shift: true }],
    run: ({ app }) => app.placeImage(),
  },
  { id: 'file.codeLayer', label: 'Add code layer…', group: 'File', enabled: (state) => !state.readOnly, run: () => openCodeLayer(null) },
  { id: 'file.import', label: 'Import file…', group: 'File', run: ({ app }) => app.importFile?.() },
  { id: 'file.saveSketch', label: 'Save a copy as .sketch…', group: 'File', run: ({ app }) => app.saveSketch?.() },
  { id: 'file.home', label: 'Back to files', group: 'File', run: ({ app }) => app.goHome() },
  { id: 'file.backHome', label: 'Back to home', group: 'File', run: ({ app }) => app.goHome() },
  { id: 'file.share', label: 'Share…', group: 'File', run: ({ app }) => app.share?.() },
  { id: 'file.libraries', label: 'Libraries…', group: 'File', run: ({ app }) => app.openLibraries?.() },
  { id: 'file.tokens', label: 'Copy styles and variables…', group: 'File', run: ({ app }) => app.openLibraryTool?.('tokens') },
  { id: 'file.extendedCollections', label: 'Extended collections…', group: 'File', run: ({ app }) => app.openLibraryTool?.('extended') },
  { id: 'file.export', label: 'Export…', group: 'File', shortcut: 'Ctrl+Shift+E', keys: [{ code: 'KeyE', ctrl: true, shift: true }], run: ({ app }) => app.openExport?.() },
  { id: 'file.website', label: 'Publish as website…', group: 'File', run: () => openWebsite() },
  { id: 'file.exportAnimation', label: 'Export animation…', group: 'File', run: () => openAnimationExport() },
  // Photoshop, After Effects (Lottie), Framer, Pencil: src/state/designFormats.ts and ui/editor/DesignFormatsDialog.tsx.
  { id: 'file.importDesign', label: 'Import from Photoshop, After Effects, Framer, Pencil…', group: 'File', run: () => openDesignImport() },
  { id: 'file.exportDesign', label: 'Export to Photoshop, After Effects, Framer, Pencil…', group: 'File', run: () => openDesignExport() },

  {
    id: 'edit.undo',
    label: 'Undo',
    group: 'Edit',
    shortcut: 'Ctrl+Z',
    keys: [{ code: 'KeyZ', ctrl: true }],
    enabled: (state) => state.undoStack.length > 0 || state.gesture !== null,
    run: ({ store }) => store.getState().undo(),
  },
  {
    id: 'edit.redo',
    label: 'Redo',
    group: 'Edit',
    shortcut: 'Ctrl+Shift+Z',
    keys: [
      { code: 'KeyZ', ctrl: true, shift: true },
      { code: 'KeyY', ctrl: true },
    ],
    enabled: (state) => state.redoStack.length > 0,
    run: ({ store }) => store.getState().redo(),
  },
  {
    id: 'edit.cut',
    label: 'Cut',
    group: 'Edit',
    shortcut: 'Ctrl+X',
    keys: [{ code: 'KeyX', ctrl: true }],
    enabled: hasSelection,
    run: ({ store, app }) => cutSelection(store, () => app.copyToSystemClipboard?.()),
  },
  {
    id: 'edit.copy',
    label: 'Copy',
    group: 'Edit',
    shortcut: 'Ctrl+C',
    keys: [{ code: 'KeyC', ctrl: true }],
    enabled: hasSelection,
    run: ({ store, app }) => {
      if (copySelection(store)) app.copyToSystemClipboard?.();
    },
  },
  {
    id: 'file.setThumbnail',
    label: 'Set as thumbnail',
    group: 'File',
    enabled: (state) => state.selection.length === 1,
    run: ({ store, app }) => app.setThumbnail?.(store.getState().selection[0] ?? null),
  },
  {
    id: 'file.resetThumbnail',
    label: 'Use first page as thumbnail',
    group: 'File',
    run: ({ app }) => app.setThumbnail?.(null),
  },
  {
    id: 'edit.copyLink',
    label: 'Copy link to selection',
    group: 'Edit',
    shortcut: 'Ctrl+L',
    keys: [{ code: 'KeyL', ctrl: true }],
    run: ({ store }) => void copyLinkToSelection(store),
  },
  { id: 'edit.copyAsPng', label: 'Copy as PNG', group: 'Edit', shortcut: 'Ctrl+Shift+C', keys: [{ code: 'KeyC', ctrl: true, shift: true }], enabled: hasSelection, run: ({ app }) => app.copyAs?.('PNG') },
  { id: 'edit.copyAsSvg', label: 'Copy as SVG', group: 'Edit', enabled: hasSelection, run: ({ app }) => app.copyAs?.('SVG') },
  { id: 'edit.copyAsCss', label: 'Copy as CSS', group: 'Edit', enabled: hasSelection, run: ({ app }) => app.copyAs?.('CSS') },
  { id: 'edit.copyProperties', label: 'Copy properties', group: 'Edit', shortcut: 'Ctrl+Alt+C', keys: [{ code: 'KeyC', ctrl: true, alt: true }], enabled: (state) => state.selection.length === 1, run: ({ store }) => void copySelectionProperties(store) },
  { id: 'edit.pasteProperties', label: 'Paste properties', group: 'Edit', shortcut: 'Ctrl+Alt+Shift+V', keys: [{ code: 'KeyV', ctrl: true, alt: true, shift: true }], enabled: (state) => hasSelection(state) && hasCopiedProperties(), run: ({ store }) => pasteSelectionProperties(store) },
  { id: 'edit.pasteToReplace', label: 'Paste to replace', group: 'Edit', shortcut: 'Ctrl+Shift+R', keys: [{ code: 'KeyR', ctrl: true, shift: true }], enabled: (state) => hasSelection(state) && hasClipboard(), run: ({ store }) => pasteReplacing(store) },
  { id: 'edit.pasteOverSelection', label: 'Paste over selection', group: 'Edit', shortcut: 'Ctrl+Shift+V', keys: [{ code: 'KeyV', ctrl: true, shift: true }], enabled: () => hasClipboard(), run: ({ store }) => pasteOver(store) },
  {
    id: 'edit.paste',
    label: 'Paste',
    group: 'Edit',
    shortcut: 'Ctrl+V',
    keys: [{ code: 'KeyV', ctrl: true }],
    enabled: () => hasClipboard(),
    run: ({ store }) => paste(store),
  },
  {
    id: 'edit.duplicate',
    label: 'Duplicate',
    group: 'Edit',
    shortcut: 'Ctrl+D',
    keys: [{ code: 'KeyD', ctrl: true }],
    enabled: hasSelection,
    run: ({ store }) => duplicateSelection(store),
  },
  {
    id: 'edit.delete',
    label: 'Delete',
    group: 'Edit',
    shortcut: 'Delete',
    keys: [{ code: 'Delete' }, { code: 'Backspace' }],
    enabled: (state) => hasSelection(state) || (state.rightTab === 'inspect' && state.selectedMeasurement !== null),
    run: ({ store }) => deleteSelection(store),
  },
  {
    id: 'edit.selectAll',
    label: 'Select all',
    group: 'Edit',
    shortcut: 'Ctrl+A',
    keys: [{ code: 'KeyA', ctrl: true }],
    run: ({ store }) => selectAll(store),
  },
  {
    id: 'edit.selectInverse',
    label: 'Select inverse',
    group: 'Edit',
    shortcut: 'Ctrl+Shift+A',
    keys: [{ code: 'KeyA', ctrl: true, shift: true }],
    run: ({ store }) => selectInverse(store),
  },
  {
    id: 'edit.selectMatching',
    label: 'Select matching layers',
    group: 'Edit',
    shortcut: 'Ctrl+Alt+A',
    keys: [{ code: 'KeyA', ctrl: true, alt: true }],
    enabled: hasSelection,
    run: ({ store }) => selectMatching(store, 'ALL'),
  },
  { id: 'edit.selectAllFrames', label: 'Select all frames', group: 'Edit', run: ({ store }) => selectAllFrames(store) },
  ...(Object.keys(SAME_LABELS) as SameProperty[]).map(
    (property): Command => ({
      id: `edit.selectSame.${property}`,
      label: SAME_LABELS[property],
      group: 'Edit',
      enabled: hasSelection,
      run: ({ store }) => {
        const state = store.getState();
        state.setSelection(selectAllWithSame(state.doc, state.pageId, state.selection, property));
      },
    }),
  ),
  {
    id: 'edit.deselect',
    label: 'Deselect / cancel',
    group: 'Edit',
    shortcut: 'Esc',
    keys: [{ code: 'Escape' }],
    run: ({ store, app }) => {
      if (app.cancelInteraction()) return;
      const state = store.getState();
      // Text that is being edited while the keyboard is elsewhere (in the properties panel) is finished first.
      if (state.editingTextId !== null) state.setEditingText(null);
      else if (state.tool !== 'move') state.setTool('move');
      else if (state.paintEdit) state.setPaintEdit(null);
      // Out of point editing one step at a time: first the points, then the editing itself.
      else if (state.vectorEdit) state.setVectorEdit(state.vectorEdit.vertices.length > 0 ? { id: state.vectorEdit.id, vertices: [] } : null);
      // In Developer Mode: a selected measurement first, then the measure tool.
      else if (state.selectedMeasurement) state.setSelectedMeasurement(null);
      else if (state.measuring) state.setMeasuring(false);
      else state.setSelection([]);
    },
  },
  nudgeCommand('edit.nudgeLeft', 'Nudge left', 'ArrowLeft', -1, 0, false),
  nudgeCommand('edit.nudgeRight', 'Nudge right', 'ArrowRight', 1, 0, false),
  nudgeCommand('edit.nudgeUp', 'Nudge up', 'ArrowUp', 0, -1, false),
  nudgeCommand('edit.nudgeDown', 'Nudge down', 'ArrowDown', 0, 1, false),
  nudgeCommand('edit.bigNudgeLeft', 'Big nudge left', 'ArrowLeft', -1, 0, true),
  nudgeCommand('edit.bigNudgeRight', 'Big nudge right', 'ArrowRight', 1, 0, true),
  nudgeCommand('edit.bigNudgeUp', 'Big nudge up', 'ArrowUp', 0, -1, true),
  nudgeCommand('edit.bigNudgeDown', 'Big nudge down', 'ArrowDown', 0, 1, true),
  { id: 'edit.nudgeAmount', label: 'Nudge amount…', group: 'Edit', run: () => openNudgeAmount() },

  {
    id: 'view.zoomIn',
    label: 'Zoom in',
    group: 'View',
    shortcut: 'Ctrl++',
    keys: [
      { code: 'Equal', ctrl: true },
      { code: 'Equal' },
      { code: 'NumpadAdd', ctrl: true },
      { code: 'NumpadAdd' },
    ],
    run: ({ store }) => zoomIn(store),
  },
  {
    id: 'view.zoomOut',
    label: 'Zoom out',
    group: 'View',
    shortcut: 'Ctrl+-',
    keys: [
      { code: 'Minus', ctrl: true },
      { code: 'Minus' },
      { code: 'NumpadSubtract', ctrl: true },
      { code: 'NumpadSubtract' },
    ],
    run: ({ store }) => zoomOut(store),
  },
  {
    id: 'view.zoomFit',
    label: 'Zoom to fit',
    group: 'View',
    shortcut: 'Shift+1',
    keys: [{ code: 'Digit1', shift: true }],
    run: ({ store }) => zoomToFit(store),
  },
  {
    id: 'view.zoomSelection',
    label: 'Zoom to selection',
    group: 'View',
    shortcut: 'Shift+2',
    keys: [{ code: 'Digit2', shift: true }],
    enabled: hasSelection,
    run: ({ store }) => zoomToSelection(store),
  },
  {
    id: 'view.zoom100',
    label: 'Zoom to 100%',
    group: 'View',
    shortcut: 'Shift+0',
    keys: [
      { code: 'Digit0', shift: true },
      { code: 'Digit0', ctrl: true },
    ],
    run: ({ store }) => setZoom(store, 1),
  },

  {
    id: 'view.snapping',
    label: 'Snap to objects',
    group: 'View',
    shortcut: "Ctrl+Shift+'",
    keys: [{ code: 'Quote', ctrl: true, shift: true }],
    checked: (state) => state.snapping,
    run: ({ store }) => store.getState().setSnapping(!store.getState().snapping),
  },
  {
    id: 'view.pixelSnap',
    label: 'Snap to pixel grid',
    group: 'View',
    shortcut: "Ctrl+Alt+'",
    keys: [{ code: 'Quote', ctrl: true, alt: true }],
    checked: (state) => state.pixelSnap,
    run: ({ store }) => store.getState().setPixelSnap(!store.getState().pixelSnap),
  },

  {
    id: 'view.maskOutlines',
    label: 'Mask outlines',
    group: 'View',
    checked: (state) => state.showMaskOutlines === true,
    run: ({ store }) => store.getState().setShowMaskOutlines(!store.getState().showMaskOutlines),
  },
  // Slides (core/slides/slides.ts): in the menus while a slides page is open.
  { id: 'slides.new', label: 'New slide', group: 'Slides', enabled: (s) => onSlidesPage(s) && !s.readOnly, run: ({ store }) => newSlide(store) },
  { id: 'slides.poll', label: 'Add a poll', group: 'Slides', enabled: (s) => onSlidesPage(s) && !s.readOnly, run: ({ store }) => newPoll(store) },
  {
    id: 'slides.skip',
    label: 'Skip in slide show',
    group: 'Slides',
    enabled: (s) => currentSlideId(s) !== null && !s.readOnly,
    checked: (s) => {
      const ids = targetSlides(s);
      return ids.length > 0 && ids.every((id) => slideOf(s.doc, id)?.slideSkipped === true);
    },
    run: ({ store }) => toggleSkipSlides(store),
  },
  {
    id: 'slides.numbers',
    label: 'Slide numbers',
    group: 'Slides',
    enabled: (s) => onSlidesPage(s) && !s.readOnly,
    checked: (s) => isPage(s.doc.nodes[s.pageId]) && (s.doc.nodes[s.pageId] as PageNode).slideNumbers === true,
    run: ({ store }) => {
      const { doc, pageId, apply } = store.getState();
      const page = doc.nodes[pageId];
      if (isPage(page)) apply('Slide numbers', (d) => setSlideNumbers(d, pageId, !page.slideNumbers));
    },
  },
  { id: 'slides.present', label: 'Present from the beginning', group: 'Slides', enabled: (s) => firstShownSlide(s) !== null, run: ({ store, app }) => app.present?.(firstShownSlide(store.getState()) ?? undefined) },
  { id: 'slides.exportPdf', label: 'Export slides as PDF', group: 'Slides', enabled: (s) => firstShownSlide(s) !== null, run: ({ app }) => app.exportSlides?.() },
  { id: 'slides.exportPptx', label: 'Save as PowerPoint', group: 'Slides', enabled: (s) => firstShownSlide(s) !== null, run: ({ app }) => app.exportPowerPoint?.() },
  {
    id: 'view.present',
    label: 'Present prototype',
    group: 'View',
    shortcut: 'Ctrl+Alt+Enter',
    keys: [{ code: 'Enter', ctrl: true, alt: true }],
    run: ({ app }) => app.present?.(),
  },
  {
    id: 'view.callMute',
    label: 'Mute or unmute yourself in a call',
    group: 'View',
    shortcut: 'Ctrl+Shift+M',
    keys: [{ code: 'KeyM', ctrl: true, shift: true }],
    run: ({ app }) => app.toggleCallMute?.(),
  },
  {
    id: 'view.copyPrototypeLink',
    label: 'Copy prototype link',
    group: 'View',
    run: ({ app }) => app.copyPrototypeLink?.(),
  },
  {
    id: 'view.prototypeTab',
    label: 'Prototype panel',
    group: 'View',
    shortcut: 'Shift+E',
    keys: [{ code: 'KeyE', shift: true }],
    checked: (state) => state.rightTab === 'prototype',
    run: ({ store }) => store.getState().setRightTab(store.getState().rightTab === 'prototype' ? 'design' : 'prototype'),
  },
  {
    id: 'view.inspectTab',
    label: 'Developer mode (Inspect)',
    group: 'View',
    shortcut: 'Shift+D',
    keys: [{ code: 'KeyD', shift: true }],
    checked: (state) => state.rightTab === 'inspect',
    run: ({ store }) => store.getState().setRightTab(store.getState().rightTab === 'inspect' ? 'design' : 'inspect'),
  },
  {
    id: 'view.annotate',
    label: 'Annotate selection',
    group: 'View',
    shortcut: 'Shift+T',
    keys: [{ code: 'KeyT', shift: true }],
    enabled: hasSelection,
    run: ({ store }) => store.getState().requestAnnotation(),
  },
  {
    id: 'view.measure',
    label: 'Measure (keep measurements)',
    group: 'View',
    // The key is the shape builder's, which hands it to this in Developer Mode (see drawCommands.ts).
    shortcut: 'Shift+M in Developer Mode',
    checked: (state) => state.measuring,
    run: ({ store }) => store.getState().setMeasuring(!store.getState().measuring),
  },
  {
    id: 'view.focus',
    label: 'Open in focus view',
    group: 'View',
    enabled: (state) => state.selection.length === 1,
    run: ({ store }) => {
      const state = store.getState();
      state.setRightTab('inspect');
      state.setFocus(state.selection[0] ?? null);
    },
  },
  {
    id: 'view.annotations',
    label: 'Show annotations',
    group: 'View',
    checked: (state) => state.showAnnotations,
    run: ({ store }) => store.getState().setShowAnnotations(!store.getState().showAnnotations),
  },
  {
    id: 'view.timeline',
    label: 'Timeline',
    group: 'View',
    checked: () => getTimeline().open,
    run: () => toggleTimeline(),
  },
  {
    id: 'view.rulers',
    label: 'Rulers and guides',
    group: 'View',
    shortcut: 'Shift+R',
    keys: [{ code: 'KeyR', shift: true }],
    checked: (state) => state.showRulers,
    run: ({ store }) => store.getState().setShowRulers(!store.getState().showRulers),
  },
  {
    id: 'view.pixelGrid',
    label: 'Show pixel grid',
    group: 'View',
    shortcut: "Shift+'",
    keys: [{ code: 'Quote', shift: true }],
    checked: (state) => state.showPixelGrid,
    run: ({ store }) => store.getState().setShowPixelGrid(!store.getState().showPixelGrid),
  },
  {
    id: 'view.layoutGrids',
    label: 'Show layout grids',
    group: 'View',
    shortcut: 'Shift+G',
    keys: [{ code: 'KeyG', shift: true }],
    checked: (state) => state.showLayoutGrids,
    run: ({ store }) => store.getState().setShowLayoutGrids(!store.getState().showLayoutGrids),
  },
  {
    id: 'view.lightTheme',
    label: 'Light theme',
    group: 'View',
    checked: (state) => state.theme === 'light',
    run: ({ store }) => store.getState().setTheme(store.getState().theme === 'light' ? 'dark' : 'light'),
  },
  {
    id: 'view.followSystemTheme',
    label: 'Follow system theme',
    group: 'View',
    checked: () => viewModes.getState().followSystemTheme,
    run: () => setViewModes({ followSystemTheme: !viewModes.getState().followSystemTheme }),
  },
  {
    id: 'view.enhancedContrast',
    label: 'Enhanced contrast',
    group: 'View',
    checked: () => enhancedContrast(),
    run: () => setViewModes({ contrast: enhancedContrast() ? 'STANDARD' : 'MORE' }),
  },
  {
    // The canvas as elements a screen reader can read, and what happens said (src/ui/reader).
    id: 'view.screenReader',
    label: 'Screen reader support',
    group: 'View',
    shortcut: 'Ctrl+Alt+Z',
    keys: [{ code: 'KeyZ', ctrl: true, alt: true }],
    checked: () => readerOn(),
    run: () => setReader(!readerOn()),
  },
  { id: 'view.language', label: 'Language…', group: 'View', run: () => openLanguageDialog() },
  {
    id: 'view.hideUI',
    label: 'Show / hide UI',
    group: 'View',
    shortcut: 'Ctrl+\\',
    keys: [{ code: 'Backslash', ctrl: true }],
    checked: () => viewModes.getState().hideUI,
    run: () => setViewModes({ hideUI: !viewModes.getState().hideUI }),
  },
  {
    id: 'view.outline',
    label: 'Outline mode',
    group: 'View',
    shortcut: 'Ctrl+Shift+Y',
    keys: [{ code: 'KeyY', ctrl: true, shift: true }],
    checked: () => viewModes.getState().outline,
    run: () => setViewModes({ outline: !viewModes.getState().outline }),
  },
  {
    id: 'view.playVideos',
    label: 'Play videos on canvas',
    group: 'View',
    checked: () => canvasMedia.getState().playAll,
    run: () => setPlayAll(!canvasMedia.getState().playAll),
  },
  {
    id: 'view.previewVideosOnHover',
    label: 'Preview videos on hover',
    group: 'View',
    checked: () => canvasMedia.getState().hoverPreview,
    run: () => setCanvasMedia({ hoverPreview: !canvasMedia.getState().hoverPreview }),
  },
  simulationCommand('NONE'),
  simulationCommand('PROTANOPIA'),
  simulationCommand('DEUTERANOPIA'),
  simulationCommand('TRITANOPIA'),
  simulationCommand('ACHROMATOPSIA'),

  {
    id: 'object.front',
    label: 'Bring to front',
    group: 'Object',
    shortcut: ']',
    keys: [{ code: 'BracketRight' }],
    enabled: hasSelection,
    run: ({ store }) => reorderSelection(store, 'front'),
  },
  {
    id: 'object.forward',
    label: 'Bring forward',
    group: 'Object',
    shortcut: 'Ctrl+]',
    keys: [{ code: 'BracketRight', ctrl: true }],
    enabled: hasSelection,
    run: ({ store }) => reorderSelection(store, 'forward'),
  },
  {
    id: 'object.backward',
    label: 'Send backward',
    group: 'Object',
    shortcut: 'Ctrl+[',
    keys: [{ code: 'BracketLeft', ctrl: true }],
    enabled: hasSelection,
    run: ({ store }) => reorderSelection(store, 'backward'),
  },
  {
    id: 'object.back',
    label: 'Send to back',
    group: 'Object',
    shortcut: '[',
    keys: [{ code: 'BracketLeft' }],
    enabled: hasSelection,
    run: ({ store }) => reorderSelection(store, 'back'),
  },
  {
    id: 'object.group',
    label: 'Group selection',
    group: 'Object',
    shortcut: 'Ctrl+G',
    keys: [{ code: 'KeyG', ctrl: true }],
    enabled: hasSelection,
    run: ({ store }) => groupSelection(store),
  },
  {
    id: 'object.ungroup',
    label: 'Ungroup',
    group: 'Object',
    shortcut: 'Ctrl+Shift+G',
    keys: [{ code: 'KeyG', ctrl: true, shift: true }],
    enabled: canUngroup,
    run: ({ store }) => ungroupSelection(store),
  },
  {
    id: 'object.frameSelection',
    label: 'Frame selection',
    group: 'Object',
    shortcut: 'Ctrl+Alt+G',
    keys: [{ code: 'KeyG', ctrl: true, alt: true }],
    enabled: (state) => canFrameSelection(state.doc, state.selection),
    run: ({ store }) => frameSelection(store),
  },
  {
    id: 'object.resizeToFit',
    label: 'Resize to fit',
    group: 'Object',
    shortcut: 'Ctrl+Alt+Shift+R',
    keys: [{ code: 'KeyR', ctrl: true, alt: true, shift: true }],
    enabled: (state) => canResizeToFit(state.doc, state.selection),
    run: ({ store }) => resizeSelectionToFit(store),
  },
  {
    id: 'object.wrapInSection',
    label: 'Wrap in section',
    group: 'Object',
    // The keys themselves are the Section tool's, which wraps when it can.
    shortcut: 'Shift+S',
    enabled: (state) => canWrapInSection(state.doc, state.selection),
    run: ({ store }) => void wrapSelectionInSection(store),
  },
  {
    id: 'object.createComponent',
    label: 'Create component',
    group: 'Object',
    shortcut: 'Ctrl+Alt+K',
    keys: [{ code: 'KeyK', ctrl: true, alt: true }],
    enabled: canCreateComponent,
    run: ({ store }) => createComponentSelection(store),
  },
  {
    id: 'object.createComponents',
    label: 'Create multiple components',
    group: 'Object',
    enabled: (state) => severalToMake(state).length > 0,
    run: ({ store }) => createComponentsSelection(store),
  },
  {
    id: 'object.createSet',
    label: 'Create component set',
    group: 'Object',
    enabled: canCreateSet,
    run: ({ store }) => createSetSelection(store),
  },
  {
    id: 'object.createComponentSet',
    label: 'Combine as variants',
    group: 'Object',
    enabled: (state) => state.selection.length > 0 && createComponentSet(state.doc, state.selection) !== null,
    run: ({ store }) => createComponentSetSelection(store),
  },
  {
    id: 'object.createInstance',
    label: 'Create instance',
    group: 'Object',
    enabled: (state) => selectedComponent(state) !== null,
    run: ({ store }) => createInstanceOfSelection(store),
  },
  {
    id: 'object.goToMain',
    label: 'Go to component',
    group: 'Object',
    shortcut: 'Ctrl+Alt+Shift+K',
    keys: [{ code: 'KeyK', ctrl: true, alt: true, shift: true }],
    enabled: (state) => {
      const only = state.selection.length === 1 ? state.doc.nodes[state.selection[0] as NodeId] : undefined;
      const instance = isInstance(only) ? only : only !== undefined ? instanceOf(state.doc, only.id) : null;
      return instance !== null && instance.componentId !== null && libraryOf(state.doc, instance.componentId) === null;
    },
    run: ({ store }) => goToMainComponent(store),
  },
  {
    id: 'object.resetInstance',
    label: 'Reset instance',
    group: 'Object',
    enabled: (state) =>
      state.selection.some((id) => {
        const node = state.doc.nodes[id];
        return isInstance(node) && (Object.keys(node.overrides).length > 0 || Object.keys(node.propValues).length > 0);
      }),
    run: ({ store }) => resetSelection(store),
  },
  {
    id: 'object.updateInstanceOnly',
    label: 'Update instance only',
    group: 'Object',
    enabled: (state) => state.selection.length === 1 && isLibraryInstance(state.doc, state.selection[0] as NodeId),
    run: ({ app }) => app.openLibraryTool?.('updateInstance'),
  },
  {
    id: 'object.detachInstance',
    label: 'Detach instance',
    group: 'Object',
    shortcut: 'Ctrl+Alt+B',
    keys: [{ code: 'KeyB', ctrl: true, alt: true }],
    enabled: (state) => state.selection.some((id) => isInstance(state.doc.nodes[id])),
    run: ({ store }) => detachSelection(store),
  },
  {
    id: 'object.pushToMain',
    label: 'Push changes to main component',
    group: 'Object',
    enabled: canPushSelection,
    run: ({ store }) => pushSelectionToMain(store),
  },
  {
    id: 'object.selectInstances',
    label: 'Select all instances',
    group: 'Object',
    enabled: canSelectInstances,
    run: ({ store }) => selectAllInstances(store),
  },
  {
    id: 'object.restoreComponent',
    label: 'Restore component',
    group: 'Object',
    enabled: canRestoreSelection,
    run: ({ store }) => void restoreSelectionComponent(store),
  },
  {
    id: 'object.wrapInSlot',
    label: 'Wrap in new slot',
    group: 'Object',
    enabled: canWrapSelectionInSlot,
    run: ({ store }) => void wrapSelectionInSlot(store),
  },
  {
    id: 'object.swapInstance',
    label: 'Swap instance…',
    group: 'Object',
    enabled: (state) => state.selection.length > 0 && state.selection.every((id) => isInstance(state.doc.nodes[id])),
    run: ({ app }) => app.openComponentPicker?.('swap'),
  },
  {
    id: 'object.quickInsert',
    label: 'Insert component…',
    group: 'Object',
    shortcut: 'Shift+I',
    keys: [{ code: 'KeyI', shift: true }],
    enabled: (state) => Object.values(state.doc.nodes).some((node) => isComponent(node)),
    run: ({ app }) => app.openComponentPicker?.('insert'),
  },
  {
    id: 'object.autoLayout',
    label: 'Add Auto Layout',
    group: 'Object',
    shortcut: 'Shift+A',
    keys: [{ code: 'KeyA', shift: true }],
    enabled: hasSelection,
    run: ({ store }) => addAutoLayoutSelection(store),
  },
  {
    id: 'object.removeAutoLayout',
    label: 'Remove Auto Layout',
    group: 'Object',
    shortcut: 'Alt+Shift+A',
    keys: [{ code: 'KeyA', shift: true, alt: true }],
    enabled: hasAutoLayout,
    run: ({ store }) => removeAutoLayoutSelection(store),
  },
  {
    id: 'object.suggestAutoLayout',
    label: 'Suggest Auto Layout',
    group: 'Object',
    shortcut: 'Ctrl+Alt+Shift+A',
    keys: [{ code: 'KeyA', ctrl: true, shift: true, alt: true }],
    enabled: hasSelection,
    run: ({ store }) => suggestAutoLayoutSelection(store),
  },
  {
    id: 'object.removeAllAutoLayout',
    label: 'Remove all Auto Layout',
    group: 'Object',
    enabled: hasSelection,
    run: ({ store }) => removeAllAutoLayoutSelection(store),
  },
  {
    id: 'object.flatten',
    label: 'Flatten to vector',
    group: 'Object',
    shortcut: 'Ctrl+E',
    keys: [{ code: 'KeyE', ctrl: true }],
    enabled: (state) => canFlatten(state.doc, state.selection),
    run: ({ store }) => flattenSelection(store),
  },
  {
    id: 'object.outlineStroke',
    label: 'Outline stroke',
    group: 'Object',
    shortcut: 'Ctrl+Shift+O',
    keys: [{ code: 'KeyO', ctrl: true, shift: true }],
    enabled: (state) => canOutlineStroke(state.doc, state.selection),
    run: ({ store }) => outlineStrokeSelection(store),
  },
  {
    id: 'object.outlineText',
    label: 'Outline text',
    group: 'Object',
    enabled: (state) => canOutlineText(state.doc, state.selection),
    // Layers whose font cannot be read stay text; a notice names them and says why.
    run: ({ store, app }) => void outlineTextSelection(store, getBrowserMeasurer() ?? approximateMeasurer, (message) => app.notify?.(message, true)),
  },
  {
    id: 'object.mask',
    label: 'Use as mask',
    group: 'Object',
    shortcut: 'Ctrl+Alt+M',
    keys: [{ code: 'KeyM', ctrl: true, alt: true }],
    enabled: hasSelection,
    checked: (state) => {
      const only = state.selection.length === 1 ? state.doc.nodes[state.selection[0] as NodeId] : undefined;
      return isLayer(only) && only.isMask;
    },
    run: ({ store }) => maskSelection(store),
  },
  booleanCommand('UNION', 'Union selection', 'KeyU'),
  booleanCommand('SUBTRACT', 'Subtract selection', 'KeyS'),
  booleanCommand('INTERSECT', 'Intersect selection', 'KeyI'),
  booleanCommand('EXCLUDE', 'Exclude selection', 'KeyX'),
  {
    id: 'object.flipHorizontal',
    label: 'Flip horizontal',
    group: 'Object',
    shortcut: 'Shift+H',
    keys: [{ code: 'KeyH', shift: true }],
    enabled: hasSelection,
    run: ({ store }) => flipSelection(store, 'horizontal'),
  },
  {
    id: 'object.flipVertical',
    label: 'Flip vertical',
    group: 'Object',
    shortcut: 'Shift+V',
    keys: [{ code: 'KeyV', shift: true }],
    enabled: hasSelection,
    run: ({ store }) => flipSelection(store, 'vertical'),
  },
  {
    // Enter edits whatever is selected: the characters of a text layer, or the points of a vector.
    id: 'object.editText',
    label: 'Edit text or points',
    group: 'Object',
    shortcut: 'Enter',
    keys: [{ code: 'Enter' }, { code: 'NumpadEnter' }],
    enabled: (state) =>
      croppedPaint(state.doc, state.paintEdit) !== null ||
      (state.selection.length === 1 && (state.doc.nodes[state.selection[0] as NodeId]?.type === 'TEXT' || isConnector(state.doc.nodes[state.selection[0] as NodeId]))) ||
      state.vectorEdit !== null ||
      editableVectors(state) !== null ||
      hasSelectableChildren(state.doc, state.selection),
    run: ({ store }) => {
      const state = store.getState();
      // In crop mode Enter applies the crop.
      if (croppedPaint(state.doc, state.paintEdit) !== null) return state.setPaintEdit(null);
      const only = state.selection.length === 1 ? state.doc.nodes[state.selection[0] as NodeId] : undefined;
      if (only?.type === 'TEXT') state.setEditingText(only.id);
      else if (only && editBoardText(store, only.id)) return;
      else if (state.vectorEdit === null && editableVectors(state) === null) state.setSelection(selectChildren(state.doc, state.selection));
      else toggleVectorEdit(store);
    },
  },
  {
    id: 'edit.selectParent',
    label: 'Select parent',
    group: 'Edit',
    shortcut: 'Shift+Enter',
    keys: [{ code: 'Enter', shift: true }, { code: 'NumpadEnter', shift: true }],
    enabled: (state) => state.vectorEdit === null && state.selection.some((id) => isLayer(state.doc.nodes[state.doc.nodes[id]?.parentId as NodeId])),
    run: ({ store }) => {
      const state = store.getState();
      state.setSelection(selectParents(state.doc, state.selection));
      revealSelection(store);
    },
  },
  {
    id: 'edit.selectNextSibling',
    label: 'Select next layer',
    group: 'Edit',
    shortcut: 'Tab',
    keys: [{ code: 'Tab' }],
    enabled: (state) => state.vectorEdit === null && hasSelection(state),
    run: ({ store }) => {
      const state = store.getState();
      state.setSelection(selectSibling(state.doc, state.selection, 1));
      revealSelection(store);
    },
  },
  {
    id: 'edit.selectPreviousSibling',
    label: 'Select previous layer',
    group: 'Edit',
    shortcut: 'Shift+Tab',
    keys: [{ code: 'Tab', shift: true }],
    enabled: (state) => state.vectorEdit === null && hasSelection(state),
    run: ({ store }) => {
      const state = store.getState();
      state.setSelection(selectSibling(state.doc, state.selection, -1));
      revealSelection(store);
    },
  },
  {
    // The same as Enter on a vector, for the menu and the properties panel, where it shows whether it is on.
    id: 'object.editVector',
    label: 'Edit points',
    group: 'Object',
    enabled: (state) => state.vectorEdit !== null || editableVectors(state) !== null,
    checked: (state) => state.vectorEdit !== null,
    run: ({ store }) => toggleVectorEdit(store),
  },
  {
    id: 'vector.join',
    label: 'Join points',
    group: 'Object',
    shortcut: 'Ctrl+J',
    keys: [{ code: 'KeyJ', ctrl: true }],
    enabled: (state) => state.vectorEdit?.vertices.length === 2,
    run: ({ store }) => joinPoints(store),
  },
  {
    id: 'vector.cut',
    label: 'Cut path at points',
    group: 'Object',
    enabled: (state) => (state.vectorEdit?.vertices.length ?? 0) > 0,
    run: ({ store }) => cutAtPoints(store),
  },
  {
    id: 'object.splitIntersections',
    label: 'Split at intersections',
    group: 'Object',
    enabled: (state) => (state.vectorEdit ? canSplitIntersections(state.doc, [state.vectorEdit.id]) : canSplitIntersections(state.doc, state.selection)),
    run: ({ store }) => splitIntersectionsSelection(store),
  },
  {
    id: 'vector.smooth',
    label: 'Smooth points',
    group: 'Object',
    enabled: (state) => selectedPointCount(state.vectorEdit) > 0,
    run: ({ store }) => setPointType(store, 'SMOOTH'),
  },
  {
    id: 'vector.corner',
    label: 'Corner points',
    group: 'Object',
    enabled: (state) => selectedPointCount(state.vectorEdit) > 0,
    run: ({ store }) => setPointType(store, 'CORNER'),
  },
  {
    id: 'object.rasterize',
    label: 'Rasterize selection',
    group: 'Object',
    enabled: hasSelection,
    run: ({ app }) => app.rasterize?.(),
  },
  {
    id: 'object.rename',
    label: 'Rename',
    group: 'Object',
    // As in Figma: one layer is renamed in place; several open the batch rename dialog.
    shortcut: 'Ctrl+R',
    keys: [{ code: 'KeyR', ctrl: true }, { code: 'KeyR', ctrl: true, alt: true }],
    enabled: hasSelection,
    run: ({ store }) => {
      const { selection, setRenaming } = store.getState();
      if (selection.length === 1) setRenaming(selection[0] as NodeId);
      else if (selection.length > 1) openBatchRename();
    },
  },
  {
    id: 'object.toggleVisible',
    label: 'Show / hide',
    group: 'Object',
    shortcut: 'Ctrl+Shift+H',
    keys: [{ code: 'KeyH', ctrl: true, shift: true }],
    enabled: hasSelection,
    run: ({ store }) => toggleVisible(store),
  },
  {
    id: 'object.toggleLocked',
    label: 'Lock / unlock',
    group: 'Object',
    shortcut: 'Ctrl+Shift+L',
    keys: [{ code: 'KeyL', ctrl: true, shift: true }],
    enabled: hasSelection,
    run: ({ store }) => toggleLocked(store),
  },

  alignCommand('left', 'KeyA'),
  alignCommand('centerX', 'KeyH'),
  alignCommand('right', 'KeyD'),
  alignCommand('top', 'KeyW'),
  alignCommand('centerY', 'KeyV'),
  alignCommand('bottom', 'KeyS'),
  {
    id: 'arrange.distribute.horizontal',
    label: 'Distribute horizontal spacing',
    group: 'Arrange',
    shortcut: 'Ctrl+Alt+H',
    keys: [{ code: 'KeyH', ctrl: true, alt: true }],
    enabled: (state) => state.selection.length >= 3,
    run: ({ store }) => distributeSelection(store, 'horizontal'),
  },
  {
    id: 'arrange.distribute.vertical',
    label: 'Distribute vertical spacing',
    group: 'Arrange',
    shortcut: 'Ctrl+Alt+V',
    keys: [{ code: 'KeyV', ctrl: true, alt: true }],
    enabled: (state) => state.selection.length >= 3,
    run: ({ store }) => distributeSelection(store, 'vertical'),
  },
  {
    id: 'arrange.tidyUp',
    label: 'Tidy up',
    group: 'Arrange',
    shortcut: 'Ctrl+Alt+Shift+T',
    keys: [{ code: 'KeyT', ctrl: true, alt: true, shift: true }],
    enabled: (state) => canTidyUp(state.doc, state.selection),
    run: ({ store }) => tidyUpSelection(store),
  },

  {
    id: 'edit.find',
    label: 'Find and replace text',
    group: 'Edit',
    shortcut: 'Ctrl+F',
    keys: [{ code: 'KeyF', ctrl: true }],
    // The find bar lives with the canvas; it listens for this.
    run: () => {
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(FIND_EVENT));
    },
  },
  {
    id: 'edit.findLayers',
    label: 'Find layers',
    group: 'Edit',
    // Ctrl+F is find and replace of text on the canvas; the layers panel's search has its own key.
    shortcut: 'Ctrl+Alt+F',
    keys: [{ code: 'KeyF', ctrl: true, alt: true }],
    run: () => openLayerSearch(),
  },
  {
    id: 'help.actions',
    label: 'Actions…',
    group: 'Help',
    shortcut: 'Ctrl+K',
    keys: [{ code: 'KeyK', ctrl: true }],
    run: ({ app }) => app.openActions?.(),
  },
  {
    id: 'help.shortcuts',
    label: 'Keyboard shortcuts',
    group: 'Help',
    shortcut: 'Ctrl+/',
    keys: [{ code: 'Slash', ctrl: true }],
    run: ({ app }) => app.openShortcuts(),
  },
  ...DRAW_COMMANDS,
  ...BOARD_COMMANDS,
  ...VECTOR_COMMANDS,
];

export function getCommand(id: string): Command | undefined {
  return COMMANDS.find((command) => command.id === id);
}

export interface KeyLike {
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** The command bound to a key event, if any. Modifiers must match exactly. */
export function commandForKey(event: KeyLike): Command | undefined {
  const ctrl = event.ctrlKey || event.metaKey;
  for (const command of COMMANDS) {
    for (const key of command.keys ?? []) {
      if (
        key.code === event.code &&
        (key.ctrl ?? false) === ctrl &&
        (key.shift ?? false) === event.shiftKey &&
        (key.alt ?? false) === event.altKey
      ) {
        return command.runByKey ? { ...command, run: command.runByKey } : command;
      }
    }
  }
  return undefined;
}

/** Runs a command if it is currently enabled. Returns whether it ran. */
export function runCommand(command: Command, env: CommandEnv): boolean {
  if (command.enabled && !command.enabled(env.store.getState())) return false;
  // A shared file whose viewers may not copy, export or use Dev Mode (src/state/shareRestrictions.ts).
  if (commandRestricted(command.id)) return false;
  // While the Timeline records keyframes, commands work on the layers as they are shown at the playhead.
  command.run(isRecording() ? { ...env, store: posedStore(env.store) } : env);
  return true;
}

/** Whether a layer is an instance of a component from a library (for "Update instance only"). */
function isLibraryInstance(doc: Document, id: NodeId): boolean {
  const node = doc.nodes[id];
  return isInstance(node) && node.componentId !== null && libraryOf(doc, node.componentId) !== null;
}
