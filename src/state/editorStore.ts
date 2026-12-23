import { createStore, type StoreApi } from 'zustand/vanilla';
import {
  applyPatch,
  arrangeSlides,
  approximateMeasurer,
  carryPatches,
  diffDocuments,
  getPageIdOf,
  getPages,
  isGradient,
  isLayer,
  markChanged,
  mergeTextContent,
  pageKindOf,
  patchNode,
  refitDocument,
  restoreAtEnd,
  restoreLayout,
  settlePolls,
  settleSlideFields,
  settleSlides,
  type AssetInfo,
  type AnnotationCategory,
  type Document,
  type DocumentPatch,
  type NodeId,
  type PointPart,
  type TextMeasurer,
} from '../core';
import { DEFAULT_VIEWPORT, type Size, type Viewport } from '../engine/viewport';
import type { Theme } from '../persistence/prefs';
import { editPosed } from './motionPose';
import { rebaseHistory, textContentOf } from './remoteHistory';

export type ToolId = 'move' | 'hand' | 'frame' | 'section' | 'slice' | 'rectangle' | 'ellipse' | 'line' | 'polygon' | 'star' | 'text' | 'pen' | 'pencil' | 'scale' | 'brush' | 'shapeBuilder' | 'sticky' | 'boardShape' | 'connector' | 'stamp' | 'arrow' | 'bucket' | 'eraser' | 'cut';

/** Point-level editing of one vector layer: which layer, and which of its points are selected. */
/** A fill or stroke that is being edited on the canvas: which layer's, and which of its paints. */
export interface PaintEdit {
  id: NodeId;
  key: 'fills' | 'strokes';
  index: number;
}

export interface VectorEdit {
  id: NodeId;
  /** Indices into the layer's network. */
  vertices: number[];
  /**
   * Multi-edit: the other vector layers whose points are edited at the same
   * time, with their selected points. `id` is the layer the pen continues.
   * Left out, a call to `setVectorEdit` keeps the layers already being edited
   * (when `id` is one of them) and clears their point selections.
   */
  others?: PointPart[];
}

/** Every layer being point-edited, the main one first, with its selected points. */
export function editParts(edit: VectorEdit | null | undefined): PointPart[] {
  if (!edit) return [];
  return [{ id: edit.id, vertices: edit.vertices }, ...(edit.others ?? [])];
}

/** The number of selected points across every layer being edited. */
export function selectedPointCount(edit: VectorEdit | null | undefined): number {
  return editParts(edit).reduce((sum, part) => sum + part.vertices.length, 0);
}

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';

interface EditorSnapshot {
  selection: NodeId[];
  pageId: NodeId;
  /**
   * The points selected in the vector being edited, so that undo and redo
   * bring them back. Undo records the points selected when it is used as the
   * entry's `after`, and redo its `before`, so each returns to what was left.
   */
  vectorEdit?: VectorEdit | null;
}

export interface HistoryEntry {
  label: string;
  patch: DocumentPatch;
  before: EditorSnapshot;
  after: EditorSnapshot;
  /** Set when someone else's changes were taken out of the step (see remoteHistory.ts): its layers are then laid out again when it is taken. */
  rebased?: true;
}

export const HISTORY_LIMIT = 500;

/** Where the history stood, for `squashHistory`. */
export interface HistoryMark {
  length: number;
  doc: Document;
}

/** Per-user state that is remembered for a file but is not part of the document. */
export interface SessionState {
  pageId: NodeId;
  viewports: Record<NodeId, Viewport>;
  /** Set for a file imported from Figma until layout guides are switched: they are hidden in it at first, as Figma opens files. */
  layoutGridsHidden?: boolean;
}

export interface EditorState {
  // Document state: the design itself.
  doc: Document;

  // Editor state: per user, never part of the document.
  pageId: NodeId;
  selection: NodeId[];
  tool: ToolId;
  viewport: Viewport;
  /** Remembered viewports of the pages that are not currently shown. */
  viewports: Record<NodeId, Viewport>;
  canvasSize: Size;
  hoveredId: NodeId | null;
  /** Containers collapsed in the layers panel. */
  collapsed: Record<NodeId, true>;
  /** Layer whose name is being edited in the layers panel. */
  renamingId: NodeId | null;
  /** Text layer whose characters are being edited in place on the canvas. */
  editingTextId: NodeId | null;
  /**
   * The part of that text that is selected, as positions in its characters;
   * `start` equals `end` for a caret. Null while no text is being edited.
   */
  textSelection: { start: number; end: number } | null;
  /** The vector layer whose points are being edited on the canvas. It is always the whole selection. */
  vectorEdit: VectorEdit | null;
  /** The gradient (or cropped image) of the selected layer whose handles are shown on the canvas. */
  paintEdit: PaintEdit | null;
  /** Whether moving, resizing and drawing snap to nearby layers. A user preference. */
  snapping: boolean;
  /** Whether positions and sizes land on whole pixels while moving, resizing and drawing. A user preference. */
  pixelSnap: boolean;
  /** Whether frames' layout grids are drawn (and snapped to). A user preference. */
  showLayoutGrids: boolean;
  /** Whether this file hides its layout guides whatever the preference says (see `SessionState`). */
  layoutGridsHidden: boolean;
  /** Whether the rulers, and with them the page's guides, are shown. A user preference. */
  showRulers: boolean;
  /** Whether the pixel grid is drawn when zoomed in far enough. A user preference. */
  showPixelGrid: boolean;
  /** Developer Mode: draw the pins of notes on the canvas. */
  showAnnotations: boolean;
  /** Developer Mode: only the notes of these categories are drawn and listed; all when null. */
  annotationCategories: AnnotationCategory[] | null;
  /** Developer Mode: the measure tool (Shift+M) is on: dragging from an edge of a layer to an edge of another keeps a measurement. */
  measuring: boolean;
  /** Developer Mode: the kept measurement that is selected (to edit or delete), by ID. */
  selectedMeasurement: string | null;
  /** Developer Mode: the layer open in the focus view, if any. */
  focusId: NodeId | null;
  /** Developer Mode: a request from the canvas or a shortcut (Shift+T) to start a note on the selected layer; the Inspect panel takes it. */
  annotateRequest: number;
  /** Mask outlines view: masks are outlined on the canvas and can be clicked there. */
  showMaskOutlines?: boolean;
  /**
   * Which tab of the right sidebar is open. With Prototype open, the canvas
   * shows the connections between layers; with Inspect open (Developer
   * Mode) it measures and shows notes, and does not move or resize layers.
   */
  rightTab: 'design' | 'prototype' | 'inspect';
  /** The colours of the application: dark or light. A user preference; a design's own colours do not change with it. */
  theme: Theme;

  // History.
  undoStack: HistoryEntry[];
  redoStack: HistoryEntry[];
  /**
   * Snapshot taken when a continuous interaction started; null when idle.
   * `remote` holds the changes someone else made while it was in progress
   * (collaboration), which every step of the gesture carries (see `applyRemote`).
   */
  gesture: { doc: Document; selection: NodeId[]; vectorEdit?: VectorEdit | null; remote?: DocumentPatch[] } | null;

  // Persistence status, written by the autosaver.
  saveStatus: SaveStatus;
  saveError: string | null;

  // Collaboration (Phase 8).
  /**
   * True while the document may only be looked at here (someone who may
   * view a shared document but not edit it). Every change to the document
   * through the store is then refused; selecting, panning and zooming still work.
   */
  readOnly: boolean;
  /**
   * The document as `applyRemote` last left it. While `doc` is this very
   * object, the latest change came from someone else, so the live engine does
   * not send it back; any other change to `doc` was made here.
   */
  remoteDoc: Document | null;
}

export interface ApplyOptions {
  /** Selection to set together with the change. */
  select?: readonly NodeId[];
  /** Page to show after the change, for example a page the change just created. */
  page?: NodeId;
}

export interface EditorActions {
  /** Runs a pure document operation and records it as one undo step. */
  apply(label: string, fn: (doc: Document) => Document, options?: ApplyOptions): void;
  /** Starts a continuous interaction (drag, resize, rotate, draw). */
  beginGesture(): void;
  /**
   * Replaces the document during a gesture. `fn` receives the snapshot taken
   * by `beginGesture`, so calling it repeatedly never accumulates error.
   */
  updateGesture(fn: (base: Document) => Document, select?: readonly NodeId[]): void;
  /** Ends the gesture and records everything it changed as one undo step. */
  commitGesture(label: string): void;
  /** Ends the gesture and restores the document and selection from before it. */
  cancelGesture(): void;
  /**
   * Folds the undo steps recorded since `mark` (taken with `historyMark`) into
   * one, so a run of committed edits (scrubbing a number field) undoes at once.
   */
  squashHistory(mark: HistoryMark, label: string): void;
  historyMark(): HistoryMark;
  undo(): void;
  redo(): void;

  setSelection(ids: readonly NodeId[]): void;
  setTool(tool: ToolId): void;
  setPage(pageId: NodeId): void;
  setViewport(viewport: Viewport): void;
  setCanvasSize(size: Size): void;
  setHovered(id: NodeId | null): void;
  setCollapsed(id: NodeId, collapsed: boolean): void;
  setRenaming(id: NodeId | null): void;
  setEditingText(id: NodeId | null): void;
  /** Records which part of the text being edited is selected. */
  setTextSelection(selection: { start: number; end: number } | null): void;
  /** Starts point editing of a vector layer (which becomes the selection), changes which points are selected, or with null ends it. */
  setVectorEdit(edit: VectorEdit | null): void;
  /** Shows the handles of one of a layer's paints on the canvas (the layer becomes the selection), or with null hides them. */
  setPaintEdit(edit: PaintEdit | null): void;
  setSnapping(snapping: boolean): void;
  setPixelSnap(pixelSnap: boolean): void;
  setShowLayoutGrids(show: boolean): void;
  setShowMaskOutlines(show: boolean): void;
  setShowPixelGrid(show: boolean): void;
  setShowRulers(show: boolean): void;
  setShowAnnotations(show: boolean): void;
  setAnnotationCategories(categories: AnnotationCategory[] | null): void;
  /** Opens Developer Mode on the selection and asks the Inspect panel to start a note (Shift+T). */
  requestAnnotation(): void;
  /** Turns the measure tool on or off; turning it on opens Developer Mode. */
  setMeasuring(on: boolean): void;
  setSelectedMeasurement(id: string | null): void;
  /** Opens a layer in the focus view, or with null closes it. */
  setFocus(id: NodeId | null): void;
  setRightTab(tab: 'design' | 'prototype' | 'inspect'): void;
  setTheme(theme: Theme): void;
  /** Renames the file. Not an undo step, like renaming a file anywhere else. */
  renameDocument(name: string): void;
  /**
   * Records image assets in the document's asset table. Not an undo step:
   * the table only ever grows, and an entry no layer uses costs nothing.
   */
  addAssets(assets: Readonly<Record<string, AssetInfo>>): void;
  /**
   * Sizes every text layer to its content again. For when text measures
   * differently than it did (a font has finished loading). Not an undo step:
   * nothing was edited, the layers are only given the sizes they should have had.
   */
  refitText(ids?: readonly NodeId[]): void;
  setSaveStatus(status: SaveStatus, error?: string | null): void;
  /** Allows or refuses changes to the document (see `readOnly`). Refusing them ends a gesture in progress, putting back what it changed. */
  setReadOnly(readOnly: boolean): void;
  /**
   * Shows a document changed by someone else. It replaces the document as it
   * is, without restoring layout (the change was laid out where it was made),
   * takes what they changed out of the undo and redo steps (each person undoes
   * only their own changes; `ours` says that nobody else changed anything, so
   * the steps stay as they are), keeps the selection and the page to what still exists, and marks
   * the change as remote (see `remoteDoc`). A gesture in progress carries on
   * from the changed document; if the change removed what is selected, the
   * gesture is ended and recorded first.
   */
  applyRemote(next: Document, ours?: boolean): void;
}

export type EditorStore = StoreApi<EditorState & EditorActions>;

/** Keeps only existing layers on the given page, without duplicates. */
export function sanitizeSelection(doc: Document, pageId: NodeId, ids: readonly NodeId[]): NodeId[] {
  const out: NodeId[] = [];
  const seen = new Set<NodeId>();
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (isLayer(doc.nodes[id]) && getPageIdOf(doc, id) === pageId) out.push(id);
  }
  return out;
}

/**
 * Point editing lasts only while its vector exists and is the one selected
 * layer. Points that no longer exist drop out of the point selection.
 */
function keepVectorEdit(doc: Document, selection: readonly NodeId[], edit: VectorEdit | null): VectorEdit | null {
  if (!edit) return null;
  const parts = editParts(edit);
  if (selection.length !== parts.length || !parts.every((part) => selection.includes(part.id))) return null;
  let changed = false;
  const kept: PointPart[] = [];
  for (const part of parts) {
    const node = doc.nodes[part.id];
    if (!node || node.type !== 'VECTOR') return null;
    const count = node.network.vertices.length;
    if (part.vertices.every((vertex) => vertex < count)) kept.push(part);
    else {
      changed = true;
      kept.push({ id: part.id, vertices: part.vertices.filter((vertex) => vertex < count) });
    }
  }
  if (!changed) return edit;
  const [first, ...rest] = kept as [PointPart, ...PointPart[]];
  return edit.others ? { id: first.id, vertices: first.vertices, others: rest } : { id: first.id, vertices: first.vertices };
}

/** A paint is edited on the canvas only while its layer is the one selected layer and the paint is still one that has handles. */
function keepPaintEdit(doc: Document, selection: readonly NodeId[], edit: PaintEdit | null): PaintEdit | null {
  if (!edit || selection.length !== 1 || selection[0] !== edit.id) return null;
  const node = doc.nodes[edit.id];
  const paint = isLayer(node) ? node[edit.key][edit.index] : undefined;
  if (!paint) return null;
  // A gradient's handles, an image's crop (crop mode) or a tiled image's tile handle.
  return isGradient(paint) || (paint.type === 'IMAGE' && (paint.scaleMode === 'CROP' || paint.scaleMode === 'TILE')) ? edit : null;
}

/** What is left of the point editing and paint editing in progress after the document or the selection changed. */
function keepEdits(doc: Document, selection: readonly NodeId[], state: Pick<EditorState, 'vectorEdit' | 'paintEdit'>): Pick<EditorState, 'vectorEdit' | 'paintEdit'> {
  return { vectorEdit: keepVectorEdit(doc, selection, state.vectorEdit), paintEdit: keepPaintEdit(doc, selection, state.paintEdit) };
}

function sameIds(a: readonly NodeId[], b: readonly NodeId[]): boolean {
  return a.length === b.length && a.every((id, i) => id === b[i]);
}

function resolvePage(doc: Document, preferred: NodeId | undefined, fallback?: NodeId): NodeId {
  // A page that holds a library's components is not one to show.
  const shown = (id: NodeId | undefined): id is NodeId => {
    const node = id === undefined ? undefined : doc.nodes[id];
    return node?.type === 'PAGE' && !node.library;
  };
  if (shown(preferred)) return preferred;
  if (shown(fallback)) return fallback;
  const first = getPages(doc)[0];
  if (!first) throw new Error('The document has no pages');
  return first.id;
}

export interface EditorOptions {
  /**
   * Measures text so that text layers can be sized to their content. The
   * browser passes a canvas-based measurer; without one a fixed approximation
   * is used, which is what tests rely on.
   */
  measurer?: TextMeasurer;
  /** Initial value of the snapping preference. On unless told otherwise. */
  snapping?: boolean;
  /** Initial value of the "snap to pixel grid" preference. On unless told otherwise. */
  pixelSnap?: boolean;
  /** Initial value of the "show layout grids" preference. On unless told otherwise. */
  showLayoutGrids?: boolean;
  /** Initial value of the "show rulers" preference. Off unless told otherwise. */
  showRulers?: boolean;
  /** Initial value of the "show pixel grid" preference. On unless told otherwise. */
  showPixelGrid?: boolean;
  /** Initial value of the theme preference. Dark unless told otherwise. */
  theme?: Theme;
}

export function createEditorStore(doc: Document, session?: Partial<SessionState>, options: EditorOptions = {}): EditorStore {
  const initialPage = resolvePage(doc, session?.pageId);
  const viewports = { ...(session?.viewports ?? {}) };
  const measurer = options.measurer ?? approximateMeasurer;
  /** Restores what follows from content: text sizes, vector boxes, group bounds and every Auto Layout frame. */
  // After layout, a layer that was handed to developers and has been edited since is marked as changed.
  const normalize = (previous: Document, next: Document, underWay = false): Document => markChanged(previous, restoreLayout(previous, next, measurer, false, underWay));
  /** As `normalize`, for a finished edit: the slides of a slides page also lie where the deck's order puts them. */
  const settle = (previous: Document, next: Document): Document => arrangeSlides(normalize(previous, settlePolls(settleSlideFields(previous, next))));

  return createStore<EditorState & EditorActions>()((set, get) => {
    /** Switches page (if needed) and selection after a history step or page change. */
    const withPage = (state: EditorState, doc: Document, pageId: NodeId, selection: readonly NodeId[]) => {
      const nextPage = resolvePage(doc, pageId, state.pageId);
      const nextSelection = sanitizeSelection(doc, nextPage, selection);
      if (nextPage === state.pageId) {
        return { pageId: nextPage, selection: nextSelection, ...keepEdits(doc, nextSelection, state) };
      }
      return {
        pageId: nextPage,
        selection: nextSelection,
        vectorEdit: null,
        paintEdit: null,
        viewports: { ...state.viewports, [state.pageId]: state.viewport },
        viewport: state.viewports[nextPage] ?? DEFAULT_VIEWPORT,
        hoveredId: null,
      };
    };

    /**
     * After an undo or redo, the points of the vector still being edited are
     * the ones recorded with the step, when they are of that same vector.
     */
    const restorePoints = <V extends { selection: NodeId[]; vectorEdit: VectorEdit | null }>(doc: Document, view: V, recorded: VectorEdit | null | undefined): V => {
      const current = view.vectorEdit;
      if (!current || !recorded || recorded.id !== current.id) return view;
      return { ...view, vectorEdit: keepVectorEdit(doc, view.selection, recorded) ?? current };
    };

    const push = (state: EditorState, entry: HistoryEntry) => {
      const undoStack = [...state.undoStack, entry];
      if (undoStack.length > HISTORY_LIMIT) undoStack.splice(0, undoStack.length - HISTORY_LIMIT);
      return { undoStack, redoStack: [] as HistoryEntry[] };
    };

    return {
      doc,
      pageId: initialPage,
      selection: [],
      tool: 'move',
      viewport: viewports[initialPage] ?? DEFAULT_VIEWPORT,
      viewports,
      canvasSize: { width: 0, height: 0 },
      hoveredId: null,
      collapsed: {},
      renamingId: null,
      editingTextId: null,
      textSelection: null,
      vectorEdit: null,
      paintEdit: null,
      snapping: options.snapping ?? true,
      pixelSnap: options.pixelSnap ?? true,
      showLayoutGrids: session?.layoutGridsHidden === true ? false : (options.showLayoutGrids ?? true),
      layoutGridsHidden: session?.layoutGridsHidden === true,
      showRulers: options.showRulers ?? false,
      showPixelGrid: options.showPixelGrid ?? true,
      showAnnotations: true,
      annotationCategories: null,
      measuring: false,
      selectedMeasurement: null,
      focusId: null,
      annotateRequest: 0,
      rightTab: 'design',
      theme: options.theme === 'light' ? 'light' : 'dark',
      undoStack: [],
      redoStack: [],
      gesture: null,
      saveStatus: 'saved',
      saveError: null,
      readOnly: false,
      remoteDoc: null,

      apply(label, fn, options) {
        if (get().readOnly) return;
        if (get().gesture) get().commitGesture('Edit');
        const state = get();
        const next = settle(state.doc, editPosed(state.doc, state.selection, fn));
        const patch = diffDocuments(state.doc, next);
        if (!patch) {
          const selection = sanitizeSelection(state.doc, state.pageId, options?.select ?? state.selection);
          if (!sameIds(selection, state.selection)) set({ selection, ...keepEdits(state.doc, selection, state) });
          return;
        }
        // The change may have removed the current page, or asked to show another one.
        const view = withPage(state, next, options?.page ?? state.pageId, options?.select ?? state.selection);
        set({
          doc: next,
          hoveredId: state.hoveredId !== null && next.nodes[state.hoveredId] ? state.hoveredId : null,
          ...view,
          ...push(state, {
            label,
            patch,
            before: { selection: state.selection, pageId: state.pageId, vectorEdit: state.vectorEdit },
            after: { selection: view.selection, pageId: view.pageId, vectorEdit: view.vectorEdit },
          }),
        });
      },

      beginGesture() {
        const state = get();
        if (state.gesture || state.readOnly) return;
        set({ gesture: { doc: state.doc, selection: state.selection, vectorEdit: state.vectorEdit } });
      },

      updateGesture(fn, select) {
        const state = get();
        if (!state.gesture) return;
        // Tools often work a step out from the document as the gesture found it: what others changed since is carried into it.
        const worked = editPosed(state.gesture.doc, state.selection, fn);
        const next = normalize(state.gesture.doc, state.gesture.remote ? carryPatches(worked, state.gesture.remote, state.editingTextId) : worked, true);
        const selection = select ? sanitizeSelection(next, state.pageId, select) : sanitizeSelection(next, state.pageId, state.selection);
        if (next === state.doc && sameIds(selection, state.selection)) return;
        set({ doc: next, selection, ...keepEdits(next, selection, state) });
      },

      commitGesture(label) {
        const state = get();
        if (!state.gesture) return;
        // A slide dragged on the canvas takes the place in the deck it was dropped at.
        const settled = settleSlides(state.gesture.doc, restoreAtEnd(state.gesture.doc, state.doc));
        const fields = settlePolls(settleSlideFields(state.gesture.doc, settled));
        const next = fields === settled ? settled : arrangeSlides(normalize(settled, fields));
        const patch = diffDocuments(state.gesture.doc, next);
        if (!patch) {
          set({ gesture: null, doc: next });
          return;
        }
        set({
          gesture: null,
          doc: next,
          ...push(state, {
            label,
            patch,
            before: { selection: state.gesture.selection, pageId: state.pageId, vectorEdit: state.gesture.vectorEdit ?? null },
            after: { selection: state.selection, pageId: state.pageId, vectorEdit: state.vectorEdit },
          }),
        });
      },

      historyMark() {
        const state = get();
        return { length: state.undoStack.length, doc: state.doc };
      },

      squashHistory(mark, label) {
        const state = get();
        const added = state.undoStack.slice(mark.length);
        if (added.length < 2 || state.undoStack.length > HISTORY_LIMIT - 1) return;
        const patch = diffDocuments(mark.doc, state.doc);
        const first = added[0] as HistoryEntry;
        const last = added[added.length - 1] as HistoryEntry;
        const kept = state.undoStack.slice(0, mark.length);
        set({ undoStack: patch ? [...kept, { label, patch, before: first.before, after: last.after }] : kept });
      },

      cancelGesture() {
        const state = get();
        if (!state.gesture) return;
        const selection = sanitizeSelection(state.gesture.doc, state.pageId, state.gesture.selection);
        set({
          doc: state.gesture.doc,
          selection,
          ...keepEdits(state.gesture.doc, selection, state),
          gesture: null,
        });
      },

      undo() {
        if (get().readOnly) return;
        if (get().gesture) get().cancelGesture();
        const state = get();
        const entry = state.undoStack[state.undoStack.length - 1];
        if (!entry) return;
        const undone = applyPatch(state.doc, entry.patch, 'backward');
        const next = entry.rebased ? normalize(state.doc, undone) : undone;
        // Redo returns to the points selected now.
        const kept: HistoryEntry = { ...entry, after: { ...entry.after, vectorEdit: state.vectorEdit } };
        set({
          doc: next,
          undoStack: state.undoStack.slice(0, -1),
          redoStack: [...state.redoStack, kept],
          renamingId: null,
          editingTextId: null,
          ...restorePoints(next, withPage(state, next, entry.before.pageId, entry.before.selection), entry.before.vectorEdit),
        });
      },

      redo() {
        if (get().gesture || get().readOnly) return;
        const state = get();
        const entry = state.redoStack[state.redoStack.length - 1];
        if (!entry) return;
        const redone = applyPatch(state.doc, entry.patch, 'forward');
        const next = entry.rebased ? normalize(state.doc, redone) : redone;
        // A later undo returns to the points selected now.
        const kept: HistoryEntry = { ...entry, before: { ...entry.before, vectorEdit: state.vectorEdit } };
        set({
          doc: next,
          redoStack: state.redoStack.slice(0, -1),
          undoStack: [...state.undoStack, kept],
          renamingId: null,
          editingTextId: null,
          ...restorePoints(next, withPage(state, next, entry.after.pageId, entry.after.selection), entry.after.vectorEdit),
        });
      },

      setSelection(ids) {
        const state = get();
        const selection = sanitizeSelection(state.doc, state.pageId, ids);
        if (!sameIds(selection, state.selection)) set({ selection, ...keepEdits(state.doc, selection, state) });
      },

      setTool(tool) {
        if (get().tool === tool) return;
        // Picking up a drawing tool other than the pen ends point editing.
        const keepsEditing = tool === 'move' || tool === 'scale' || tool === 'hand' || tool === 'pen';
        const keepsPaint = tool === 'move' || tool === 'scale' || tool === 'hand';
        set({ tool, vectorEdit: keepsEditing ? get().vectorEdit : null, paintEdit: keepsPaint ? get().paintEdit : null });
      },

      setPage(pageId) {
        const state = get();
        const target = state.doc.nodes[pageId];
        if (pageId === state.pageId || target?.type !== 'PAGE' || target.library) return;
        if (state.gesture) get().cancelGesture();
        // The whiteboard's tools stay with whiteboards.
        const tool = get().tool;
        const boardOnly = tool === 'sticky' || tool === 'boardShape' || tool === 'connector' || tool === 'stamp';
        set({ renamingId: null, ...(boardOnly && pageKindOf(target) !== 'WHITEBOARD' ? { tool: 'move' as const } : {}), ...withPage(get(), get().doc, pageId, []) });
      },

      setViewport(viewport) {
        const current = get().viewport;
        if (current.x === viewport.x && current.y === viewport.y && current.zoom === viewport.zoom) return;
        set({ viewport });
      },

      setCanvasSize(size) {
        const current = get().canvasSize;
        if (current.width !== size.width || current.height !== size.height) set({ canvasSize: size });
      },

      setHovered(id) {
        if (get().hoveredId !== id) set({ hoveredId: id });
      },

      setCollapsed(id, collapsed) {
        const next = { ...get().collapsed };
        if (collapsed) next[id] = true;
        else delete next[id];
        set({ collapsed: next });
      },

      setRenaming(id) {
        if (get().renamingId !== id) set({ renamingId: id });
      },

      setSnapping(snapping) {
        if (get().snapping !== snapping) set({ snapping });
      },

      setPixelSnap(pixelSnap) {
        if (get().pixelSnap !== pixelSnap) set({ pixelSnap });
      },

      setShowMaskOutlines(show) {
        if ((get().showMaskOutlines ?? false) !== show) set({ showMaskOutlines: show });
      },

      setShowLayoutGrids(show) {
        if (get().showLayoutGrids !== show) set({ showLayoutGrids: show, layoutGridsHidden: false });
      },

      setShowPixelGrid(show) {
        if (get().showPixelGrid !== show) set({ showPixelGrid: show });
      },

      setShowRulers(show) {
        if (get().showRulers !== show) set({ showRulers: show });
      },

      setShowAnnotations(show) {
        if (get().showAnnotations !== show) set({ showAnnotations: show });
      },

      setAnnotationCategories(categories) {
        // An empty list shows no category; null shows them all.
        set({ annotationCategories: categories ? [...categories] : null });
      },

      setMeasuring(on) {
        if (on) get().setRightTab('inspect');
        if (get().measuring !== on) set({ measuring: on });
      },

      setSelectedMeasurement(id) {
        if (get().selectedMeasurement !== id) set({ selectedMeasurement: id });
      },

      setFocus(id) {
        if (id !== null && !isLayer(get().doc.nodes[id])) return;
        if (get().focusId !== id) set({ focusId: id });
      },

      requestAnnotation() {
        get().setRightTab('inspect');
        set({ showAnnotations: true, annotateRequest: get().annotateRequest + 1 });
      },

      setRightTab(tab) {
        if (get().rightTab === tab) return;
        // Looking, not drawing: a drawing tool is put down on the way into Developer Mode.
        if (tab === 'inspect' && get().tool !== 'move' && get().tool !== 'hand') get().setTool('move');
        // The measure tool and a selected measurement belong to Developer Mode.
        set(tab === 'inspect' ? { rightTab: tab } : { rightTab: tab, measuring: false, selectedMeasurement: null });
      },

      setTheme(theme) {
        if (get().theme !== theme) set({ theme });
      },

      setEditingText(id) {
        const state = get();
        const valid = id !== null && state.doc.nodes[id]?.type === 'TEXT' ? id : null;
        if (state.editingTextId !== valid) {
          set({
            editingTextId: valid,
            textSelection: null,
            hoveredId: null,
            vectorEdit: valid === null ? state.vectorEdit : null,
            paintEdit: valid === null ? state.paintEdit : null,
          });
        }
      },

      setTextSelection(selection) {
        const state = get();
        const next =
          selection && state.editingTextId !== null
            ? { start: Math.max(0, Math.min(selection.start, selection.end)), end: Math.max(0, selection.start, selection.end) }
            : null;
        const current = state.textSelection;
        if (current === next || (current && next && current.start === next.start && current.end === next.end)) return;
        set({ textSelection: next });
      },

      setVectorEdit(edit) {
        const state = get();
        if (edit === null) {
          if (state.vectorEdit !== null) set({ vectorEdit: null });
          return;
        }
        const clean = (part: PointPart): PointPart | null => {
          const node = state.doc.nodes[part.id];
          if (!node || node.type !== 'VECTOR' || getPageIdOf(state.doc, part.id) !== state.pageId) return null;
          const count = node.network.vertices.length;
          return { id: part.id, vertices: [...new Set(part.vertices)].filter((vertex) => Number.isInteger(vertex) && vertex >= 0 && vertex < count) };
        };
        const main = clean(edit);
        if (!main) return;
        const current = state.vectorEdit;
        // Without `others`, a layer already in a multi-edit keeps the others in it, with nothing selected in them.
        let others: PointPart[] | undefined = edit.others;
        if (others === undefined && current?.others?.length && editParts(current).some((part) => part.id === edit.id)) {
          others = editParts(current)
            .filter((part) => part.id !== edit.id)
            .map((part) => ({ id: part.id, vertices: [] }));
        }
        const seen = new Set<NodeId>([main.id]);
        const kept = (others ?? []).flatMap((part) => {
          if (seen.has(part.id)) return [];
          seen.add(part.id);
          const cleaned = clean(part);
          return cleaned ? [cleaned] : [];
        });
        const next: VectorEdit = kept.length > 0 ? { ...main, others: kept } : main;
        const ids = editParts(next).map((part) => part.id);
        const selected = state.selection.length === ids.length && ids.every((id) => state.selection.includes(id));
        const sameParts = (a: PointPart[], b: PointPart[]) =>
          a.length === b.length && a.every((part, i) => part.id === b[i]?.id && sameIds(part.vertices.map(String), (b[i] as PointPart).vertices.map(String)));
        if (current && selected && sameParts(editParts(current), editParts(next))) return;
        set({
          vectorEdit: next,
          selection: selected ? state.selection : ids,
          hoveredId: null,
          editingTextId: null,
          paintEdit: null,
        });
      },

      setPaintEdit(edit) {
        const state = get();
        if (edit === null) {
          if (state.paintEdit !== null) set({ paintEdit: null });
          return;
        }
        if (getPageIdOf(state.doc, edit.id) !== state.pageId) return;
        const selection = sameIds(state.selection, [edit.id]) ? state.selection : [edit.id];
        const kept = keepPaintEdit(state.doc, selection, edit);
        if (!kept) return;
        const current = state.paintEdit;
        if (current && current.id === kept.id && current.key === kept.key && current.index === kept.index && selection === state.selection) return;
        set({ paintEdit: { id: kept.id, key: kept.key, index: kept.index }, selection, hoveredId: null, editingTextId: null, vectorEdit: null });
      },

      renameDocument(name) {
        const trimmed = name.trim();
        const state = get();
        if (!trimmed || trimmed === state.doc.name || state.readOnly) return;
        set({ doc: { ...state.doc, name: trimmed } });
      },

      addAssets(assets) {
        const state = get();
        if (state.readOnly) return;
        const fresh: Record<string, AssetInfo> = {};
        for (const hash in assets) if (!state.doc.assets[hash]) fresh[hash] = assets[hash] as AssetInfo;
        if (Object.keys(fresh).length === 0) return;
        const withAssets = (doc: Document): Document => ({ ...doc, assets: { ...doc.assets, ...fresh } });
        // Keep an open gesture's snapshot in step, so cancelling it does not forget the assets.
        set({ doc: withAssets(state.doc), gesture: state.gesture ? { ...state.gesture, doc: withAssets(state.gesture.doc) } : null });
      },

      refitText(ids) {
        const state = get();
        const refit = (doc: Document): Document => markChanged(doc, refitDocument(doc, measurer, ids));
        const next = refit(state.doc);
        if (next === state.doc) return;
        // Keep an open gesture's snapshot in step, so that the refit is not undone with the gesture, nor recorded as part of it.
        set({ doc: next, gesture: state.gesture ? { ...state.gesture, doc: refit(state.gesture.doc) } : null });
      },

      setSaveStatus(status, error = null) {
        const state = get();
        if (state.saveStatus !== status || state.saveError !== error) set({ saveStatus: status, saveError: error });
      },

      setReadOnly(readOnly) {
        if (get().readOnly === readOnly) return;
        if (readOnly && get().gesture) get().cancelGesture();
        set({ readOnly, ...(readOnly ? { renamingId: null, editingTextId: null, textSelection: null, vectorEdit: null, paintEdit: null } : {}) });
      },

      applyRemote(next, ours = false) {
        if (next === get().doc) return;
        // A gesture whose layers someone else has just removed cannot carry on: what it did so far is kept as one step.
        const before = get();
        if (before.gesture && before.selection.some((id) => !next.nodes[id])) get().commitGesture('Edit');
        const state = get();
        let gesture = state.gesture;
        const remote = diffDocuments(state.doc, next);
        if (gesture) {
          // The gesture is worked out from its snapshot each time, so the snapshot takes the change as well.
          // Steps worked out from the old snapshot (most tools keep their own) carry the change too, so it is not undone by the next one.
          if (remote) gesture = { ...gesture, doc: { ...snapshotWith(gesture.doc, state.doc, next, remote), name: next.name, assets: next.assets }, remote: [...(gesture.remote ?? []), remote] };
        }
        const view = withPage(state, next, state.pageId, state.selection);
        const keeps = (id: NodeId | null, type?: string): NodeId | null => (id !== null && next.nodes[id] && (!type || next.nodes[id]?.type === type) ? id : null);
        const editingTextId = keeps(state.editingTextId, 'TEXT');
        set({
          doc: next,
          remoteDoc: next,
          gesture,
          ...(remote && !ours
            ? { undoStack: rebaseHistory(state.undoStack, remote, state.doc, next, 'after') as HistoryEntry[], redoStack: rebaseHistory(state.redoStack, remote, state.doc, next, 'before') as HistoryEntry[] }
            : {}),
          hoveredId: keeps(state.hoveredId),
          renamingId: keeps(state.renamingId),
          editingTextId,
          textSelection: editingTextId === null ? null : state.textSelection,
          ...view,
        });
      },
    };
  });
}

/** A gesture's snapshot with someone else's change in it. What the gesture itself has done to a text is not part of that change. */
function snapshotWith(snapshot: Document, before: Document, after: Document, remote: DocumentPatch): Document {
  let doc = applyPatch(snapshot, remote, 'forward');
  for (const id in remote.nodes) {
    const props = remote.nodes[id]?.after;
    if (!props || !('characters' in props || 'styleRanges' in props)) continue;
    const [held, was, is] = [textContentOf(snapshot, id), textContentOf(before, id), textContentOf(after, id)];
    if (held && was && is) doc = patchNode(doc, id, mergeTextContent(was, held, is));
  }
  return doc;
}

export function getSession(state: EditorState): SessionState {
  return { pageId: state.pageId, viewports: { ...state.viewports, [state.pageId]: state.viewport }, ...(state.layoutGridsHidden ? { layoutGridsHidden: true } : {}) };
}
