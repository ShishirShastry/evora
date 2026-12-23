import {
  addLayer,
  boardItemAt,
  boardTextOf,
  isConnector,
  isAspectLocked,
  applyToPoint,
  clean,
  collectSnapRects,
  collectSnapTargets,
  containerAt,
  deeperTargetAt,
  distance,
  duplicateNodes,
  enclosingFrameOrPage,
  getLayer,
  guideSnapTargets,
  countGuides,
  flipNodes,
  frameGuides,
  frameTakesGuides,
  hitFrameGuide,
  hitGuide,
  mirrorInPlace,
  isFrame,
  isInFlow,
  isPage,
  measureDistances,
  placeInFlow,
  flowInsertionLine,
  type InsertionLine,
  releaseSizing,
  setGuide,
  getWorldBounds,
  getWorldMatrix,
  getWorldRotation,
  invert,
  isAncestor,
  isLayer,
  isGroupLike,
  isText,
  isVector,
  addGridTrack,
  dragGridSpan,
  dragGridTrack,
  gridCellOf,
  gridTrackLines,
  moveGridTrack,
  trackIndexAt,
  isGridLayout,
  removeGridTrack,
  type GridTrackDrag,
  lineBox,
  lineEndpoints,
  moveNodesBy,
  nodesInRect,
  deepNodesInRect,
  rescaleNodes,
  rescaleNodesInBounds,
  getChildIds,
  patchNode,
  connect,
  rectCenter,
  resolveLineHeight,
  rectFromPoints,
  reparentNodes,
  resizeBox,
  resizeFlips,
  resizeNodesInBounds,
  rotateNodesAround,
  selectionTargetAt,
  hitTestDeepest,
  addMeasurement,
  measurementById,
  measurementGeometry,
  nearestSide,
  updateMeasurement,
  type MeasurementEnd,
  setLayerBox,
  snapAngle,
  snapPoint,
  snapRect,
  snapSpacing,
  spacingMarks,
  topLevelIds,
  nextLayerName,
  TYPE_LABELS,
  unionRects,
  type DistanceMark,
  type Document,
  type Guide,
  type Handle,
  type LayerPatch,
  type LayerType,
  type NodeId,
  type Point,
  type Rect,
  type SnapAxes,
  type SnapGuide,
  type SnapTargets,
  dropContainer,
  isSection,
  sectionHolder,
  quickAdd,
  evenSpacing,
  setEvenGap,
  swapEvenly,
  takeIntoSection,
  themedText,
} from '../../core';
import type { EditorStore, PaintEdit, ToolId } from '../../state/editorStore';
import { newSectionProps } from '../../state/sections';
import { hitFrameLabel, hitMeasurement, hitStatusChip, type FrameLabel } from '../render/overlay';
import { RULER_SIZE } from '../render/rulers';
import { panBy, screenToWorld, zoomAt } from '../viewport';
import { connectorHandleAt, connectTargetAt } from './connections';
import { arcHandleAt, dragArcHandle, type ArcHandle } from './arcHandles';
import { dragRadiusHandle, radiusHandleAt } from './radiusHandles';
import { dragSpacing, overSpacingFrame, spacingHandleAt, spacingZoneAt, type SpacingOverlay, type SpacingEditRequest, type SpacingZoneKind } from './spacingHandles';
import { dragCrop } from './cropDrag';
import { cropGeometry, cropHandleAt, cropHandleCursor, overCropImage, type CropHit } from './cropHandles';
import { cropPointerDown, dragCropHit } from './cropMode';
import { gridHandleAt, type GridOverlayState } from './gridHandles';
import type { GridDrop } from '../render/gridOverlay';
import { evenAt, middleOf, nearestPlace, type EvenHit, type EvenOverlay } from './evenHandles';
import { quickAddAt, type QuickAddOverlay } from './quickAddButtons';
import { dragGradientHandle, gradientHandleAt, type GradientHandle } from './gradientHandles';
import { getSelectionFrame, handleCursor, hitHandle, pointInSelectionFrame, type SelectionFrame } from './selectionFrame';
import { BoardTool, editConnectorText } from './boardTool';
import { VectorTool, type VectorOverlay } from './vectorTool';
import { grabsRotationOrigin, rotationOriginFor, setRotationOrigin } from './rotationOrigin';

/** A pointer event reduced to what the tools need. Coordinates are CSS pixels relative to the canvas. */
export interface PointerInput {
  x: number;
  y: number;
  /** 0 primary, 1 middle, 2 secondary. */
  button: number;
  shiftKey: boolean;
  altKey: boolean;
  /** Ctrl on Windows and Linux, Command on macOS. */
  ctrlKey: boolean;
  /** Click count: 2 for a double-click. */
  detail: number;
  /** A pen's pressure, 0..1, when the pointer is a pen; absent for a mouse or a finger. */
  pressure?: number;
}

/**
 * Told of every click (a press let go without a drag) the Move tool gets on
 * the canvas, with where it was on the page. Widgets (Phase 9) run their click
 * handlers from here; the click has already done what it does to the selection.
 */
export type CanvasClickListener = (store: EditorStore, world: Point, input: PointerInput) => void;

/** The listeners told of canvas clicks, for every editor. Each checks the store is one it serves. */
export const canvasClickListeners = new Set<CanvasClickListener>();

export interface WheelInput {
  x: number;
  y: number;
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  shiftKey: boolean;
}

const DRAG_THRESHOLD_PX = 3;
const HIT_TOLERANCE_PX = 4;
const ROTATION_SNAP = 15;
/** How close, in screen pixels, an edge must come to a line to snap to it. */
const SNAP_DISTANCE_PX = 6;
const DEFAULT_SHAPE_SIZE = 100;
/** What a click with the Section tool makes. */
const DEFAULT_SECTION_SIZE = { width: 400, height: 300 };
/** How close, in screen pixels, the pointer must be to a ruler guide to grab it. */
const GUIDE_HIT_PX = 4;

const SHAPE_TOOLS: Partial<Record<ToolId, LayerType>> = {
  frame: 'FRAME',
  section: 'FRAME',
  slice: 'SLICE',
  rectangle: 'RECTANGLE',
  ellipse: 'ELLIPSE',
  line: 'LINE',
  arrow: 'LINE',
  polygon: 'POLYGON',
  star: 'STAR',
};

/**
 * Pressing on a selected layer may be the start of a drag, so the selection
 * change it would cause as a click is deferred until the pointer is released
 * without having moved.
 */
type ClickAction =
  | { kind: 'none' }
  /** Reduce a multi-selection to this layer. */
  | { kind: 'collapse'; id: NodeId }
  /** Shift-click on a selected layer removes it from the selection. */
  | { kind: 'deselect'; id: NodeId }
  /** Click on empty space inside the selection box clears the selection. */
  | { kind: 'clear' }
  /**
   * Double-click on a text layer opens it for editing. This waits for the
   * release because the browser moves keyboard focus to the canvas on the
   * press, which would immediately close an editor opened any earlier.
   */
  | { kind: 'edit-text'; id: NodeId }
  | { kind: 'edit-connector'; id: NodeId };

type Mode =
  | { kind: 'idle' }
  | { kind: 'pan'; lastX: number; lastY: number }
  | {
      kind: 'press';
      startScreen: Point;
      startWorld: Point;
      /** What a click without a drag does to the selection. */
      onClick: ClickAction;
    }
  | { kind: 'move'; startWorld: Point; base: Document; ids: NodeId[]; duplicated: boolean }
  | { kind: 'marquee'; startWorld: Point; baseSelection: NodeId[] }
  | { kind: 'resize'; handle: Handle; frame: SelectionFrame; base: Document; ids: NodeId[] }
  | { kind: 'line-end'; id: NodeId; base: Document; fixed: Point }
  | { kind: 'rotate'; pivot: Point; startAngle: number; base: Document; ids: NodeId[] }
  | { kind: 'draw'; type: LayerType; id: NodeId; parentId: NodeId; base: Document; startScreen: Point; startWorld: Point; arrow: boolean; section: boolean }
  /** Text tool: a click places auto-width text, a drag sets the width of a text box. */
  | { kind: 'text'; startScreen: Point; startWorld: Point }
  /** A ruler guide being pulled out of a ruler (`owner` and `index` null) or moved (the page or frame it is in, and its index there). */
  | { kind: 'guide'; axis: Guide['axis']; owner: NodeId | null; index: number | null; base: Document }
  /** The Pen tool or point editing has the pointer; see `VectorTool`. */
  | { kind: 'vector' }
  /** A whiteboard tool, or a dot or connector end of the selection, has the pointer; see `BoardTool`. */
  | { kind: 'board' }
  /** The rotation origin of the selection is being placed (see `rotationOrigin.ts`). */
  | { kind: 'origin' }
  /** A cropped image is being dragged about inside its layer. */
  | { kind: 'crop'; edit: PaintEdit; startWorld: Point; base: Document }
  /** A handle of crop mode (the crop box's, the image's, or a tiled image's tile handle) is being dragged. */
  | { kind: 'crop-handle'; edit: PaintEdit; hit: CropHit; base: Document }
  /** One of the two handles of a gradient is being dragged. */
  | { kind: 'gradient'; edit: PaintEdit; handle: GradientHandle; base: Document }
  /** One of the handles that shape an ellipse's arc is being dragged. */
  | { kind: 'arc'; id: NodeId; handle: ArcHandle; base: Document }
  | { kind: 'radius'; id: NodeId; corner: number; base: Document }
  /** Dragging a padding or gap bar of an Auto Layout frame. */
  | { kind: 'spacing'; id: NodeId; zone: SpacingZoneKind; key: string; startWorld: Point; base: Document }
  /** The bar in a gap of evenly spaced layers is being dragged, changing the gap for all of them. */
  | { kind: 'even-gap'; ids: readonly NodeId[]; hit: Extract<EvenHit, { kind: 'gap' }>; startWorld: Point; base: Document }
  /** One of evenly spaced layers is being dragged by its dot; let go, it trades places with `over`. */
  | { kind: 'even-swap'; ids: readonly NodeId[]; id: NodeId; over: NodeId; startWorld: Point; base: Document; moved: boolean }
  /** The edge between two tracks of a grid is being dragged. */
  | { kind: 'grid-track'; drag: GridTrackDrag; startWorld: Point; base: Document }
  /** An edge of a grid child is being dragged across the tracks, changing its span. */
  | { kind: 'grid-span'; id: NodeId; frameId: NodeId; hx: number; hy: number; base: Document }
  /** A track's pill is being dragged along its axis: the track (and what is in it) moves to `to`. */
  | { kind: 'grid-move'; frameId: NodeId; axis: 'columns' | 'rows'; from: number; to: number; base: Document }
  /** A prototype connection is being dragged from a layer: where the pointer is on the page, and the frame it is over. */
  | { kind: 'connect'; fromId: NodeId; to: Point; targetId: NodeId | null }
  /** The measure tool (Developer Mode, Shift+M): a measurement being dragged from an edge of a layer to an edge of another. */
  | { kind: 'measure'; start: MeasurementEnd; end: MeasurementEnd | null; point: Point }
  /** A kept measurement's line being moved off the middle. */
  | { kind: 'measure-offset'; id: string; axis: 'X' | 'Y'; startWorld: Point; startOffset: number };

export interface ControllerHost {
  /** Called when the overlay (marquee, handles) needs repainting without a store change. */
  requestRender(): void;
  setCursor(cursor: string): void;
  /** Asked to show a field for a new name over a frame's or section's label (double-clicking it). Optional. */
  renameLabel?(label: FrameLabel): void;
  /** Asked to show a field for typing a padding or gap in (double-clicking its bar). Optional. */
  editSpacing?(request: SpacingEditRequest): void;
}

/**
 * Turns pointer, wheel and key input into document changes. It holds only
 * transient interaction state (the drag in progress); everything it changes
 * goes through the editor store, so every interaction is undoable and saved.
 * It has no DOM dependency and can be driven directly from tests.
 */
export class InteractionController {
  private mode: Mode = { kind: 'idle' };
  private spaceDown = false;
  /** Marquee rectangle in page space, read by the overlay renderer. */
  marquee: Rect | null = null;
  /** The padding and gap handles shown, read by the overlay renderer. */
  spacing: SpacingOverlay | null = null;
  /** The bars and dots of evenly spaced layers, read by the overlay renderer. */
  even: EvenOverlay | null = null;
  /** The "+" buttons beside a selected frame, read by the overlay renderer. */
  quickAdd: QuickAddOverlay | null = null;
  /** The track handles of a selected grid, read by the overlay renderer. */
  grid: GridOverlayState | null = null;
  /** The cell of a grid that a dragged layer goes to (or the span a child is resized to), read by the overlay renderer. */
  gridDrop: GridDrop | null = null;
  /** Frame name labels from the last overlay paint, used for hit testing. */
  labels: FrameLabel[] = [];
  /** Smart guides for whatever is snapped right now, read by the overlay renderer. */
  guides: SnapGuide[] = [];
  /**
   * Distances to show with their lengths: the equal gaps the layers being moved sit in, or, while Alt is held,
   * what lies between the selection and the layer under the pointer. Read by the overlay renderer.
   */
  distances: DistanceMark[] = [];
  /** While a layer is dragged about inside an Auto Layout frame: where it goes in the flow, drawn as a line. */
  insertion: InsertionLine | null = null;
  /** Edges carried on to a measured distance that they do not reach, drawn dashed. */
  distanceGuides: SnapGuide[] = [];
  /** The edge the measure tool would start a measurement on, under the pointer. Read by the overlay renderer. */
  measureHover: MeasurementEnd | null = null;
  /** Ctrl (Cmd) is held: snapping to layers, guides and grids waits until it is let go. */
  private snapPaused = false;
  /** The last pointer position of a drag, so that pressing or letting go of Ctrl takes effect without a move. */
  private lastDrag: PointerInput | null = null;
  /** The last pointer position seen while nothing was being dragged, so that pressing Alt can measure from it. */
  private lastHover: PointerInput | null = null;
  /** Snap lines and boxes of the container being worked in, kept for the length of one interaction. */
  private snapCache: { doc: Document; key: string; targets: SnapTargets; rects: Rect[] } | null = null;

  /** The Pen tool and the editing of a vector's points. */
  readonly vector: VectorTool;
  /** Sticky notes, shapes with text and connectors. */
  readonly board: BoardTool;

  constructor(
    private readonly store: EditorStore,
    private readonly host: ControllerHost,
  ) {
    this.board = new BoardTool(store, {
      requestRender: () => host.requestRender(),
      setCursor: (cursor) => host.setCursor(cursor),
      whole: (point) => this.whole(point),
    });
    this.vector = new VectorTool(store, {
      requestRender: () => host.requestRender(),
      setCursor: (cursor) => host.setCursor(cursor),
      setMarquee: (rect) => {
        this.marquee = rect;
      },
      snapPoint: (world, doc, containerId, exclude, show) => {
        const snapped = this.snapWorldPoint(this.whole(world), doc, [containerId], exclude, { x: true, y: true });
        if (!show) this.guides = [];
        return snapped;
      },
    });
  }

  /** True while the selection is being moved, resized, rotated or drawn. */
  get isTransforming(): boolean {
    const kind = this.mode.kind;
    if (kind === 'vector') return this.vector.isTransforming;
    return kind === 'move' || kind === 'resize' || kind === 'rotate' || kind === 'line-end' || kind === 'draw' || kind === 'board' || kind === 'grid-track' || kind === 'grid-span' || kind === 'grid-move';
  }

  /** The prototype connection being dragged, for the overlay to draw: the layer it starts on and where it has got to on the page. */
  get connecting(): { fromId: NodeId; to: Point; targetId: NodeId | null } | null {
    return this.mode.kind === 'connect' ? { fromId: this.mode.fromId, to: this.mode.to, targetId: this.mode.targetId } : null;
  }

  /** The measurement being dragged with the measure tool, for the overlay to draw. */
  get measuring(): { start: MeasurementEnd; end: MeasurementEnd | null; point: Point } | null {
    return this.mode.kind === 'measure' ? { start: this.mode.start, end: this.mode.end, point: this.mode.point } : null;
  }

  /** What the overlay draws for the vector being edited or drawn, if any. */
  vectorOverlay(): VectorOverlay | null {
    const overlay = this.vector.overlay();
    const origin = this.state.tool === 'move' ? rotationOriginFor(this.state.selection) : null;
    if (!origin) return overlay;
    const base = overlay ?? { id: null, selected: [], hoverVertex: null, penVertex: null, start: null, preview: null };
    return { ...base, draw: { regions: base.draw?.regions ?? null, subtract: base.draw?.subtract ?? false, lasso: base.draw?.lasso ?? null, origin } };
  }

  get isBusy(): boolean {
    return this.mode.kind !== 'idle';
  }

  private get state() {
    return this.store.getState();
  }

  /** Whether what is dragged snaps to things now: the preference, unless Ctrl holds it off. */
  private get snaps(): boolean {
    return this.state.snapping && !this.snapPaused;
  }

  private toWorld(p: Point): Point {
    return screenToWorld(this.state.viewport, p);
  }

  /** A point put on whole pixels, when snapping to the pixel grid is on; otherwise just tidied to a thousandth. */
  private whole(p: Point): Point {
    return this.state.pixelSnap ? { x: Math.round(p.x), y: Math.round(p.y) } : { x: clean(p.x), y: clean(p.y) };
  }

  /**
   * The lines available for snapping in one or more containers, leaving out
   * the layers being transformed. Cached per interaction, since the layers
   * that are not moving do not change while it lasts.
   */
  private snapSources(doc: Document, containerIds: readonly NodeId[], exclude: ReadonlySet<NodeId>): { targets: SnapTargets; rects: Rect[] } {
    const key = containerIds.join(',');
    if (this.snapCache && this.snapCache.doc === doc && this.snapCache.key === key) return this.snapCache;
    const targets: SnapTargets = { xs: [], ys: [] };
    // The boxes of the same layers, for spacing a moving layer evenly among them.
    const rects: Rect[] = [];
    for (const id of new Set(containerIds)) {
      const part = collectSnapTargets(doc, id, exclude, { layoutGrids: this.state.showLayoutGrids });
      targets.xs.push(...part.xs);
      targets.ys.push(...part.ys);
      rects.push(...collectSnapRects(doc, id, exclude));
    }
    // The page's ruler guides, and those of the frames being worked in, while the rulers are shown.
    if (this.state.showRulers) {
      const guides = guideSnapTargets(this.pageGuides(doc));
      targets.xs.push(...guides.xs);
      targets.ys.push(...guides.ys);
      const containers = new Set(containerIds);
      for (const guide of frameGuides(doc, this.state.pageId)) {
        if (!containers.has(guide.ownerId)) continue;
        (guide.axis === 'X' ? targets.xs : targets.ys).push({ value: guide.position, from: guide.from, to: guide.to });
      }
    }
    this.snapCache = { doc, key, targets, rects };
    return this.snapCache;
  }

  private snapTargets(doc: Document, containerIds: readonly NodeId[], exclude: ReadonlySet<NodeId>): SnapTargets {
    return this.snapSources(doc, containerIds, exclude).targets;
  }

  /** Snaps a page-space point to nearby lines, if snapping is on, and shows the guides. */
  private snapWorldPoint(point: Point, doc: Document, containerIds: readonly NodeId[], exclude: ReadonlySet<NodeId>, axes: SnapAxes): Point {
    this.guides = [];
    if (!this.snaps || (!axes.x && !axes.y)) return point;
    const snapped = snapPoint(point, this.snapTargets(doc, containerIds, exclude), SNAP_DISTANCE_PX / this.state.viewport.zoom, axes);
    this.guides = snapped.guides;
    return snapped.point;
  }

  private pageGuides(doc: Document): readonly Guide[] {
    const page = doc.nodes[this.state.pageId];
    return isPage(page) ? page.guides : [];
  }

  /** Which ruler a canvas point is on: 'Y' for the top ruler (it makes horizontal guides), 'X' for the left one. */
  private rulerAt(p: Point): Guide['axis'] | 'corner' | null {
    if (!this.state.showRulers) return null;
    const top = p.y < RULER_SIZE;
    const left = p.x < RULER_SIZE;
    if (top && left) return 'corner';
    return top ? 'Y' : left ? 'X' : null;
  }

  /**
   * The ruler guide under a page-space point, while guides are shown: which page or frame it belongs to and its
   * index there. A frame's guides are drawn over the page's, so they are found first.
   */
  private guideAt(world: Point): { owner: NodeId; index: number; axis: Guide['axis'] } | null {
    if (!this.state.showRulers) return null;
    const state = this.state;
    const tolerance = GUIDE_HIT_PX / state.viewport.zoom;
    const placed = hitFrameGuide(frameGuides(state.doc, state.pageId), world, tolerance);
    if (placed) return { owner: placed.ownerId, index: placed.index, axis: placed.axis };
    const index = hitGuide(this.pageGuides(state.doc), world, tolerance);
    const guide = index === null ? undefined : this.pageGuides(state.doc)[index];
    return guide && index !== null ? { owner: state.pageId, index, axis: guide.axis } : null;
  }

  private beginGuide(axis: Guide['axis'], owner: NodeId | null, index: number | null): void {
    const state = this.state;
    state.beginGesture();
    state.setHovered(null);
    this.mode = { kind: 'guide', axis, owner, index, base: state.doc };
    this.host.setCursor(axis === 'X' ? 'col-resize' : 'row-resize');
  }

  /**
   * Follows the pointer with the guide. Over a frame that can show guides it is that frame's guide, in the
   * frame's own space; anywhere else it is the page's. Over its own ruler it is removed, so dragging it
   * back there deletes it.
   */
  private updateGuide(mode: Extract<Mode, { kind: 'guide' }>, e: PointerInput): void {
    const world = this.toWorld(e);
    const overRuler = mode.axis === 'X' ? e.x < RULER_SIZE : e.y < RULER_SIZE;
    const pageId = this.state.pageId;
    this.state.updateGesture(() => {
      const base = mode.base;
      const without = mode.owner !== null && mode.index !== null ? setGuide(base, mode.owner, mode.index, null) : base;
      if (overRuler) return without;
      const under = containerAt(base, pageId, world, new Set());
      const owner = under !== pageId && frameTakesGuides(base, under) ? under : pageId;
      const origin = owner === pageId ? { x: 0, y: 0 } : getWorldBounds(base, owner);
      const guide: Guide = { axis: mode.axis, position: Math.round(mode.axis === 'X' ? world.x - origin.x : world.y - origin.y) };
      // Moved within the page or frame it is in, it keeps its place in the list; taken to another, it is added there.
      if (mode.owner === owner && mode.index !== null) return setGuide(base, owner, mode.index, guide);
      return setGuide(without, owner, null, guide);
    });
  }

  private endSnapping(): void {
    this.guides = [];
    this.insertion = null;
    this.gridDrop = null;
    this.snapCache = null;
    this.clearDistances();
  }

  /** Puts away the distances being shown. */
  private clearDistances(): void {
    if (this.distances.length === 0 && this.distanceGuides.length === 0) return;
    this.distances = [];
    this.distanceGuides = [];
    this.host.requestRender();
  }

  /**
   * Shows the distances from the selection to another layer: the one under the pointer or, over the selection
   * itself or over nothing, the frame the selection is in.
   */
  private measureTo(target: NodeId | null): void {
    const state = this.state;
    const ids = topLevelIds(state.doc, state.selection).filter((id) => isLayer(state.doc.nodes[id]));
    const from = unionRects(ids.map((id) => getWorldBounds(state.doc, id)));
    if (!from) return;
    let other = target !== null && !state.selection.includes(target) ? target : null;
    if (other === null) {
      const parentId = state.doc.nodes[ids[0] as NodeId]?.parentId;
      if (parentId && isFrame(state.doc.nodes[parentId])) other = parentId;
    }
    if (other === null) return;
    const measured = measureDistances(from, getWorldBounds(state.doc, other));
    this.distances = measured.marks;
    this.distanceGuides = measured.guides;
    if (measured.marks.length > 0) this.host.requestRender();
  }

  /** Converts a page-space point into the coordinate space of `parentId`. */
  private toParent(doc: Document, parentId: NodeId, world: Point): Point {
    return applyToPoint(invert(getWorldMatrix(doc, parentId)), world);
  }

  // ---------------------------------------------------------------- pointer

  pointerDown(e: PointerInput): void {
    this.snapPaused = e.ctrlKey;
    this.lastDrag = null;
    if (this.mode.kind !== 'idle') return;
    this.clearDistances();
    const { tool } = this.state;
    if (e.button === 1 || (e.button === 0 && (this.spaceDown || tool === 'hand'))) {
      this.mode = { kind: 'pan', lastX: e.x, lastY: e.y };
      this.host.setCursor('grabbing');
      return;
    }
    if (e.button !== 0) return;
    // The rulers are not canvas: pressing one with the move tool pulls out a guide, and does nothing otherwise.
    const ruler = this.rulerAt(e);
    if (ruler) {
      if (tool === 'move' && ruler !== 'corner') this.beginGuide(ruler, null, null);
      return;
    }
    if (this.board.takes(e)) {
      this.board.pointerDown(e);
      if (this.board.isBusy) this.mode = { kind: 'board' };
      this.host.requestRender();
      return;
    }
    if (tool === 'move' && grabsRotationOrigin(this.state.selection, this.toWorld(e), 6 / this.state.viewport.zoom, e)) {
      this.mode = { kind: 'origin' };
      setRotationOrigin(this.state.selection, this.toWorld(e));
      this.host.requestRender();
      return;
    }
    if (this.vector.wantsPointer) {
      this.vector.pointerDown(e);
      if (this.vector.isBusy) this.mode = { kind: 'vector' };
      this.host.requestRender();
      return;
    }
    const shape = SHAPE_TOOLS[tool];
    if (shape) this.beginDraw(shape, e, tool === 'arrow', tool === 'section');
    else if (tool === 'text') {
      const world = this.toWorld(e);
      this.state.setHovered(null);
      this.mode = { kind: 'text', startScreen: { x: e.x, y: e.y }, startWorld: this.whole(world) };
    } else this.beginSelect(e);
  }

  pointerMove(e: PointerInput): void {
    this.snapPaused = e.ctrlKey;
    this.lastDrag = this.mode.kind === 'idle' ? null : e;
    const mode = this.mode;
    const world = this.toWorld(e);
    switch (mode.kind) {
      case 'idle':
        this.lastHover = e;
        this.updateHover(e);
        return;
      case 'pan':
        this.store.getState().setViewport(panBy(this.state.viewport, e.x - mode.lastX, e.y - mode.lastY));
        mode.lastX = e.x;
        mode.lastY = e.y;
        return;
      case 'press':
        if (distance(e, mode.startScreen) > DRAG_THRESHOLD_PX) this.beginMove(mode.startWorld, e);
        return;
      case 'move':
        this.updateMove(mode, world, e);
        return;
      case 'marquee': {
        const rect = rectFromPoints(mode.startWorld, world);
        this.marquee = rect;
        // Ctrl (Cmd) while dragging a marquee selects nested layers, as in Figma.
        const inside = (e.ctrlKey ? deepNodesInRect : nodesInRect)(this.state.doc, this.state.pageId, rect);
        const merged = [...mode.baseSelection, ...inside.filter((id) => !mode.baseSelection.includes(id))];
        this.state.setSelection(merged);
        this.host.requestRender();
        return;
      }
      case 'resize':
        this.updateResize(mode, world, e);
        return;
      case 'line-end':
        this.updateLineEnd(mode, world, e);
        return;
      case 'rotate':
        this.updateRotate(mode, world, e);
        return;
      case 'draw':
        this.updateDraw(mode, e);
        return;
      case 'guide':
        this.updateGuide(mode, e);
        return;
      case 'vector':
        this.vector.pointerMove(e);
        return;
      case 'board':
        this.board.pointerMove(e);
        return;
      case 'origin':
        setRotationOrigin(this.state.selection, world);
        this.host.requestRender();
        return;
      case 'gradient':
        this.state.updateGesture(() => dragGradientHandle(mode.base, mode.edit, mode.handle, world, e.shiftKey));
        return;
      case 'crop':
        this.state.updateGesture(() => dragCrop(mode.base, mode.edit, mode.startWorld, world));
        return;
      case 'crop-handle':
        this.state.updateGesture(() => dragCropHit(mode.base, mode.edit, mode.hit, world, e.shiftKey));
        return;
      case 'spacing': {
        const patch = dragSpacing(mode.base, mode.id, mode.zone, mode.startWorld, world, { all: e.shiftKey, opposite: e.altKey });
        if (patch) this.state.updateGesture(() => patchNode(mode.base, mode.id, patch));
        return;
      }
      case 'even-gap': {
        const { axis, index } = mode.hit;
        const spacing = evenSpacing(mode.base, mode.ids);
        const gap = spacing && (axis === 'x' ? spacing.gapX : spacing.gapY);
        if (gap == null) return;
        const moved = axis === 'x' ? world.x - mode.startWorld.x : world.y - mode.startWorld.y;
        // The gaps before it grow too, so the bar goes further than its own gap does: this keeps it under the pointer.
        const next = Math.max(0, gap + moved / (index + 0.5));
        this.state.updateGesture(() => setEvenGap(mode.base, mode.ids, axis, this.state.pixelSnap ? Math.round(next) : clean(next)));
        return;
      }
      case 'even-swap': {
        const spacing = evenSpacing(mode.base, mode.ids);
        if (!spacing) return;
        const box = getWorldBounds(mode.base, mode.id);
        const dx = world.x - mode.startWorld.x;
        const dy = world.y - mode.startWorld.y;
        if (!mode.moved && Math.hypot(dx, dy) * this.state.viewport.zoom <= DRAG_THRESHOLD_PX) return;
        mode.moved = true;
        const middle = middleOf(box);
        mode.over = nearestPlace(spacing, { x: middle.x + dx, y: middle.y + dy }) ?? mode.id;
        this.state.updateGesture(() => {
          // The others stand as they will; the layer itself stays with the pointer.
          const doc = swapEvenly(mode.base, mode.ids, mode.id, mode.over);
          const now = getWorldBounds(doc, mode.id);
          return moveNodesBy(doc, [mode.id], box.x + dx - now.x, box.y + dy - now.y);
        });
        return;
      }
      case 'grid-track': {
        const inverse = invert(getWorldMatrix(mode.base, mode.drag.frameId));
        const a = applyToPoint(inverse, mode.startWorld);
        const b = applyToPoint(inverse, world);
        const delta = mode.drag.axis === 'columns' ? b.x - a.x : b.y - a.y;
        this.state.updateGesture(() => dragGridTrack(mode.base, mode.drag, delta, e.shiftKey ? 10 : 1));
        this.host.requestRender();
        break;
      }
      case 'grid-move': {
        const frameNode = mode.base.nodes[mode.frameId];
        if (!isGridLayout(frameNode)) break;
        const local = applyToPoint(invert(getWorldMatrix(mode.base, mode.frameId)), world);
        const lines = gridTrackLines(mode.base, frameNode);
        const to = trackIndexAt(mode.axis === 'columns' ? lines.columns : lines.rows, mode.axis === 'columns' ? local.x : local.y);
        if (to !== mode.to) {
          this.mode = { ...mode, to };
          this.state.updateGesture(() => moveGridTrack(mode.base, mode.frameId, mode.axis, mode.from, to));
          this.setGridOverlay({ id: mode.frameId, hot: { kind: 'pill', axis: mode.axis, index: to }, active: true });
        }
        break;
      }
      case 'grid-span': {
        this.state.updateGesture(() => dragGridSpan(mode.base, mode.id, mode.hx, mode.hy, world));
        const cell = gridCellOf(this.state.doc, mode.id);
        this.gridDrop = cell ? { frameId: mode.frameId, ...cell } : null;
        this.host.requestRender();
        break;
      }
      case 'radius': {
        const patch = dragRadiusHandle(mode.base, mode.id, mode.corner, world, e.altKey);
        if (patch) this.state.updateGesture(() => patchNode(mode.base, mode.id, patch));
        return;
      }
      case 'arc': {
        const patch = dragArcHandle(mode.base, mode.id, mode.handle, world, e.shiftKey);
        if (patch) this.state.updateGesture(() => patchNode(mode.base, mode.id, patch));
        return;
      }
      case 'measure': {
        mode.point = world;
        const state = this.state;
        const target = hitTestDeepest(state.doc, state.pageId, world, HIT_TOLERANCE_PX / state.viewport.zoom);
        const axis = mode.start.side === 'LEFT' || mode.start.side === 'RIGHT' ? 'X' : 'Y';
        const end: MeasurementEnd | null = target ? { nodeId: target, side: nearestSide(state.doc, target, world, axis) } : null;
        mode.end = end && !(end.nodeId === mode.start.nodeId && end.side === mode.start.side) ? end : null;
        this.host.requestRender();
        return;
      }
      case 'measure-offset': {
        const offset = mode.startOffset + (mode.axis === 'X' ? world.y - mode.startWorld.y : world.x - mode.startWorld.x);
        this.state.updateGesture((base) => updateMeasurement(base, mode.id, { offset: Math.round(offset) }));
        return;
      }
      case 'connect':
        mode.to = world;
        mode.targetId = connectTargetAt(this.state.doc, this.state.pageId, mode.fromId, world);
        this.state.setHovered(mode.targetId);
        this.host.requestRender();
        return;
      case 'text':
        // Show the box being dragged out.
        this.marquee = distance(e, mode.startScreen) > DRAG_THRESHOLD_PX ? rectFromPoints(mode.startWorld, world) : null;
        this.host.requestRender();
        return;
    }
  }

  pointerUp(e: PointerInput): void {
    this.snapPaused = e.ctrlKey;
    this.lastDrag = null;
    const mode = this.mode;
    this.mode = { kind: 'idle' };
    this.endSnapping();
    const state = this.state;
    switch (mode.kind) {
      case 'idle':
        return;
      case 'pan':
        break;
      case 'press': {
        const action = mode.onClick;
        if (action.kind === 'collapse') state.setSelection([action.id]);
        else if (action.kind === 'deselect') state.setSelection(state.selection.filter((id) => id !== action.id));
        else if (action.kind === 'clear') state.setSelection([]);
        else if (action.kind === 'edit-text') state.setEditingText(action.id);
        else if (action.kind === 'edit-connector') editConnectorText(this.store, action.id, mode.startWorld);
        if (action.kind !== 'edit-text' && action.kind !== 'edit-connector') for (const listener of canvasClickListeners) listener(this.store, this.toWorld(e), e);
        break;
      }
      case 'move':
        state.commitGesture(mode.duplicated ? 'Duplicate' : 'Move');
        break;
      case 'marquee':
        this.marquee = null;
        break;
      case 'resize': {
        // A section made larger takes in the layers that are now wholly in it, as one just drawn does.
        const section = mode.frame.single;
        if (section && isSection(state.doc.nodes[section]) && state.tool !== 'scale') state.updateGesture(() => takeIntoSection(state.doc, section));
        state.commitGesture('Resize');
        break;
      }
      case 'line-end':
        state.commitGesture('Resize');
        break;
      case 'rotate':
        state.commitGesture('Rotate');
        break;
      case 'draw':
        this.finishDraw(mode, e);
        break;
      case 'guide': {
        const removed = countGuides(state.doc) < countGuides(mode.base);
        state.commitGesture(mode.index === null ? 'Add guide' : removed ? 'Remove guide' : 'Move guide');
        break;
      }
      case 'text':
        this.marquee = null;
        this.createText(mode, e);
        break;
      case 'vector':
        this.vector.pointerUp();
        break;
      case 'board':
        this.board.pointerUp(e);
        break;
      case 'origin':
        break;
      case 'arc':
        state.commitGesture('Change arc');
        break;
      case 'radius':
        state.commitGesture('Change corner radius');
        break;
      case 'grid-track':
        state.commitGesture(mode.drag.axis === 'columns' ? 'Resize column' : 'Resize row');
        this.setGridOverlay(null);
        break;
      case 'grid-move':
        if (mode.to !== mode.from) state.commitGesture(mode.axis === 'columns' ? 'Move column' : 'Move row');
        else state.cancelGesture();
        this.setGridOverlay(null);
        break;
      case 'grid-span':
        state.commitGesture('Change span');
        this.gridDrop = null;
        this.host.requestRender();
        break;
      case 'even-gap':
        state.commitGesture('Change gap');
        break;
      case 'even-swap':
        if (mode.moved) state.updateGesture(() => swapEvenly(mode.base, mode.ids, mode.id, mode.over));
        if (mode.moved && mode.over !== mode.id) state.commitGesture('Swap places');
        else state.cancelGesture();
        // A click on a dot picks that layer alone, as a click on the layer does.
        if (!mode.moved) state.setSelection([mode.id]);
        break;
      case 'spacing':
        state.commitGesture(mode.zone.kind === 'padding' ? 'Change padding' : 'Change gap');
        this.setSpacingOverlay(null);
        this.updateHover(e);
        break;
      case 'connect': {
        // Dropped on a frame: a click on the layer goes there. Dropped anywhere else: nothing.
        const { fromId, targetId } = mode;
        if (targetId !== null) state.apply('Connect', (doc) => connect(doc, fromId, targetId)?.doc ?? doc);
        break;
      }
      case 'measure': {
        const { start, end } = mode;
        if (end) {
          let made: string | null = null;
          state.apply('Add measurement', (doc) => {
            const out = addMeasurement(doc, start, end);
            made = out?.id ?? null;
            return out?.doc ?? doc;
          });
          if (made) state.setSelectedMeasurement(made);
        }
        break;
      }
      case 'measure-offset':
        state.commitGesture('Move measurement');
        break;
      case 'gradient':
        state.commitGesture('Change gradient');
        break;
      case 'crop':
        state.commitGesture('Crop image');
        break;
      case 'crop-handle':
        state.commitGesture(mode.hit.kind === 'tile' ? 'Change tile size' : 'Crop image');
        break;
    }
    // Finishing a draw computes its final box, which may snap once more; nothing stays snapped afterwards.
    this.endSnapping();
    this.updateHover(e);
    this.host.requestRender();
  }

  /** Abandons the interaction in progress and restores the document. Returns true if there was one. */
  cancel(): boolean {
    const mode = this.mode;
    // With nothing being dragged, this ends the path the pen is in the middle of.
    if (mode.kind === 'idle') return this.vector.cancel();
    this.mode = { kind: 'idle' };
    this.marquee = null;
    this.endSnapping();
    if (mode.kind === 'vector') {
      this.vector.cancel();
      this.host.requestRender();
      return true;
    }
    if (mode.kind === 'board') {
      this.board.cancel();
      this.host.setCursor(this.idleCursor());
      this.host.requestRender();
      return true;
    }
    if (mode.kind === 'connect' || mode.kind === 'measure') {
      this.state.setHovered(null);
      this.host.requestRender();
      return true;
    }
    this.state.cancelGesture();
    if (mode.kind === 'grid-track' || mode.kind === 'grid-move') this.grid = null;
    if (mode.kind === 'draw' || mode.kind === 'text') this.state.setTool('move');
    this.host.setCursor(this.idleCursor());
    this.host.requestRender();
    return true;
  }

  /** The pointer left the canvas. */
  pointerLeave(): void {
    if (this.mode.kind !== 'idle') return;
    this.lastHover = null;
    this.clearDistances();
    this.setSpacingOverlay(null);
    this.setGridOverlay(null);
    this.setQuickAdd(null);
    this.setEven(null);
    this.state.setHovered(null);
    this.vector.pointerLeave();
    this.board.leave();
  }

  // ------------------------------------------------------------------ wheel

  wheel(e: WheelInput): void {
    const state = this.state;
    if (e.ctrlKey) {
      // Ctrl + wheel, and trackpad pinch (which browsers report as ctrl + wheel).
      const factor = Math.exp(-e.deltaY * 0.0045);
      state.setViewport(zoomAt(state.viewport, { x: e.x, y: e.y }, state.viewport.zoom * factor));
      return;
    }
    const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX;
    const dy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY;
    state.setViewport(panBy(state.viewport, -dx, -dy));
  }

  // ------------------------------------------------------------------- keys

  /** Holding Space turns the pointer into the hand tool temporarily. */
  setSpaceDown(down: boolean): void {
    if (this.spaceDown === down) return;
    this.spaceDown = down;
    if (this.mode.kind === 'idle') this.host.setCursor(this.idleCursor());
  }

  /**
   * Holding Alt measures from the selection to whatever the pointer is over. It takes effect when the key goes
   * down or comes up, without the pointer having to move.
   */
  setAltDown(down: boolean): void {
    if (this.mode.kind !== 'idle' || !this.lastHover || this.lastHover.altKey === down) return;
    this.lastHover = { ...this.lastHover, altKey: down };
    this.updateHover(this.lastHover);
  }

  /** Ctrl (Cmd) pressed or let go in the middle of moving, resizing or drawing: snapping stops or starts at once. */
  setCtrlDown(down: boolean): void {
    const kind = this.mode.kind;
    if (!this.lastDrag || this.lastDrag.ctrlKey === down || (kind !== 'move' && kind !== 'resize' && kind !== 'draw')) return;
    this.pointerMove({ ...this.lastDrag, ctrlKey: down });
  }

  /** The cursor for the active tool when nothing more specific applies. */
  idleCursor(): string {
    if (this.spaceDown || this.state.tool === 'hand') return 'grab';
    if (this.state.tool === 'text') return 'text';
    if (this.state.tool === 'pen' || this.state.tool === 'pencil' || this.state.tool === 'brush' || this.state.tool === 'shapeBuilder' || this.vector.shapes.active) return 'crosshair';
    if (this.state.tool === 'sticky' || this.state.tool === 'boardShape' || this.state.tool === 'connector' || this.state.tool === 'stamp') return 'crosshair';
    return SHAPE_TOOLS[this.state.tool] ? 'crosshair' : 'default';
  }

  // -------------------------------------------------------------- selecting

  /** The layer a right-click at this point refers to, selecting it if it is not already selected. */
  contextTarget(e: PointerInput): NodeId | null {
    const state = this.state;
    const world = this.toWorld(e);
    const target =
      hitFrameLabel(this.labels, e) ??
      selectionTargetAt(state.doc, state.pageId, world, state.selection, {
        tolerance: HIT_TOLERANCE_PX / state.viewport.zoom,
      });
    if (target && !state.selection.includes(target)) state.setSelection([target]);
    else if (!target) {
      const frame = getSelectionFrame(state.doc, state.selection);
      if (!frame || !pointInSelectionFrame(frame, world)) state.setSelection([]);
    }
    return target;
  }

  private updateHover(e: PointerInput): void {
    const state = this.state;
    this.clearDistances();
    // The measure tool: the edge of the layer under the pointer nearest to it is where a measurement would start.
    const hoverEdge = this.measureHover;
    this.measureHover = null;
    if (state.rightTab === 'inspect' && state.measuring && !this.spaceDown) {
      const world = this.toWorld(e);
      const overKept = hitMeasurement(state.doc, state.pageId, state.viewport, e);
      const target = overKept ? null : hitTestDeepest(state.doc, state.pageId, world, HIT_TOLERANCE_PX / state.viewport.zoom);
      this.measureHover = target ? { nodeId: target, side: nearestSide(state.doc, target, world) } : null;
      state.setHovered(target);
      this.host.setCursor(overKept ? 'move' : 'crosshair');
      if (hoverEdge?.nodeId !== this.measureHover?.nodeId || hoverEdge?.side !== this.measureHover?.side) this.host.requestRender();
      return;
    }
    if (hoverEdge) this.host.requestRender();
    if (!this.spaceDown && this.board.hover(e)) {
      this.setQuickAdd(null);
      this.setEven(null);
      this.setSpacingOverlay(null);
      return;
    }
    if (!this.spaceDown && this.vector.wantsPointer) {
      this.setQuickAdd(null);
      this.setEven(null);
      state.setHovered(null);
      this.vector.hover(e);
      return;
    }
    if (this.spaceDown || (state.tool !== 'move' && state.tool !== 'scale')) {
      this.setSpacingOverlay(null);
      this.setGridOverlay(null);
      this.setQuickAdd(null);
      this.setEven(null);
      state.setHovered(null);
      this.host.setCursor(this.idleCursor());
      return;
    }
    this.updateQuickAddHover(e);
    this.updateEvenHover(e);
    // The padding and gap handles of a selected Auto Layout frame, shown while the pointer is over it.
    const spacingBar = this.updateSpacingHover(e);
    // The pills, "+" and "×" buttons and track edges of a selected grid.
    const gridHit = this.updateGridHover(e);
    if (gridHit && gridHit.kind !== 'edge') {
      state.setHovered(null);
      this.host.setCursor(gridHit.kind === 'band' ? 'default' : gridHit.kind === 'pill' ? 'grab' : 'pointer');
      return;
    }
    // Crop mode's handles.
    const cropHit = cropHandleAt(state.doc, state.paintEdit, state.viewport, e);
    if (cropHit) {
      state.setHovered(null);
      this.host.setCursor(cropHandleCursor(cropHit, cropGeometry(state.doc, state.paintEdit, state.viewport)));
      return;
    }
    if (
      gradientHandleAt(state.doc, state.paintEdit, state.viewport, e) ||
      arcHandleAt(state.doc, state.selection, state.viewport, e) ||
      radiusHandleAt(state.doc, state.selection, state.viewport, e)
    ) {
      state.setHovered(null);
      this.host.setCursor('pointer');
      return;
    }
    if (state.rightTab === 'prototype' && connectorHandleAt(state.doc, state.selection, state.viewport, e) !== null) {
      state.setHovered(null);
      this.host.setCursor('crosshair');
      return;
    }
    const frame = getSelectionFrame(state.doc, state.selection);
    const handle = frame ? hitHandle(frame, state.viewport, e) : null;
    if (frame && handle) {
      state.setHovered(null);
      this.host.setCursor(handleCursor(handle, frame));
      return;
    }
    if (spacingBar) {
      state.setHovered(null);
      this.host.setCursor(spacingBar.zone.horizontal ? 'ns-resize' : 'ew-resize');
      return;
    }
    if (this.even?.hot && !e.shiftKey && !e.altKey && !e.ctrlKey) {
      state.setHovered(null);
      this.host.setCursor(this.even.hot.kind === 'dot' ? 'grab' : this.even.hot.axis === 'x' ? 'ew-resize' : 'ns-resize');
      return;
    }
    if (this.quickAdd?.hot) {
      state.setHovered(null);
      this.host.setCursor('pointer');
      return;
    }
    if (gridHit?.kind === 'edge') {
      state.setHovered(null);
      this.host.setCursor(gridHit.axis === 'columns' ? 'col-resize' : 'row-resize');
      return;
    }
    const world = this.toWorld(e);
    // A cropped image that is being positioned can be dragged wherever no handle is.
    if (overCropImage(state.doc, state.paintEdit, world)) {
      state.setHovered(null);
      this.host.setCursor('grab');
      return;
    }
    if (this.rulerAt(e)) {
      state.setHovered(null);
      this.host.setCursor('default');
      return;
    }
    const overGuide = this.guideAt(world);
    if (overGuide) {
      state.setHovered(null);
      this.host.setCursor(overGuide.axis === 'X' ? 'col-resize' : 'row-resize');
      return;
    }
    const target =
      hitFrameLabel(this.labels, e) ??
      selectionTargetAt(state.doc, state.pageId, world, state.selection, {
        tolerance: HIT_TOLERANCE_PX / state.viewport.zoom,
        deep: e.ctrlKey,
      });
    state.setHovered(target);
    this.host.setCursor('default');
    // With Alt held, the distances from the selection to what the pointer is over.
    // And without it in Developer Mode, which is for measuring.
    if (e.altKey || state.rightTab === 'inspect') this.measureTo(target);
  }

  private setSpacingOverlay(next: SpacingOverlay | null): void {
    const now = this.spacing;
    if (now === next || (now && next && now.id === next.id && now.hot === next.hot && now.active === next.active)) return;
    this.spacing = next;
    this.host.requestRender();
  }

  /** Whether a copy of a layer is a variant: the layer is a component set, or a component in one. */
  private addsVariant(id: NodeId): boolean {
    const node = this.state.doc.nodes[id];
    const parent = isLayer(node) ? this.state.doc.nodes[node.parentId] : undefined;
    return (isFrame(node) && node.kind === 'COMPONENT_SET') || (isFrame(parent) && parent.kind === 'COMPONENT_SET');
  }

  private setEven(next: EvenOverlay | null): void {
    const now = this.even;
    const name = (hit: EvenHit | null): string => (hit === null ? '' : hit.kind === 'gap' ? hit.key : hit.id);
    if (now === next || (now && next && now.active === next.active && name(now.hot) === name(next.hot))) return;
    this.even = next;
    this.host.requestRender();
  }

  /** Shows the bars and dots of evenly spaced layers while the pointer is over them. */
  private updateEvenHover(e: PointerInput): void {
    const { doc, selection, viewport, tool, paintEdit, readOnly, rightTab } = this.state;
    const off = tool !== 'move' || paintEdit !== null || readOnly || rightTab === 'inspect' || this.rulerAt(e) !== null;
    this.setEven(off ? null : evenAt(doc, selection, viewport, e));
  }

  private setQuickAdd(next: QuickAddOverlay | null): void {
    const now = this.quickAdd;
    if (now === next || (now && next && now.id === next.id && now.hot === next.hot)) return;
    this.quickAdd = next;
    this.host.requestRender();
  }

  /** Shows the "+" buttons while the pointer is near a selected frame. Prototype connections start where they would be, and Inspect changes nothing. */
  private updateQuickAddHover(e: PointerInput): void {
    const { doc, pageId, selection, viewport, tool, paintEdit, readOnly, rightTab } = this.state;
    const off = tool !== 'move' || paintEdit !== null || readOnly || rightTab === 'inspect' || rightTab === 'prototype' || this.rulerAt(e) !== null;
    this.setQuickAdd(off ? null : quickAddAt(doc, pageId, selection, viewport, e));
  }

  private setGridOverlay(next: GridOverlayState | null): void {
    const now = this.grid;
    const same = (a: GridOverlayState['hot'], b: GridOverlayState['hot']): boolean => JSON.stringify(a) === JSON.stringify(b);
    if (now === next || (now && next && now.id === next.id && now.active === next.active && same(now.hot, next.hot))) return;
    this.grid = next;
    this.host.requestRender();
  }

  /** Follows the pointer over a selected grid's track handles; returns what it is over, if anything. */
  private updateGridHover(e: PointerInput): GridOverlayState['hot'] {
    const state = this.state;
    if (state.paintEdit || state.rightTab === 'inspect') {
      this.setGridOverlay(null);
      return null;
    }
    const found = gridHandleAt(state.doc, state.selection, state.viewport, e);
    this.setGridOverlay(found ? { id: found.id, hot: found.hit, active: false } : null);
    return found?.hit ?? null;
  }

  /** Shows the padding and gap handles while the pointer is over a selected Auto Layout frame; returns the bar under it, if any. */
  private updateSpacingHover(e: PointerInput): ReturnType<typeof spacingHandleAt> {
    const state = this.state;
    if (state.paintEdit || state.rightTab === 'inspect') {
      this.setSpacingOverlay(null);
      return null;
    }
    const id = overSpacingFrame(state.doc, state.selection, state.viewport, e);
    if (!id) {
      this.setSpacingOverlay(null);
      return null;
    }
    const bar = spacingHandleAt(state.doc, state.selection, state.viewport, e);
    const zone = bar ?? spacingZoneAt(state.doc, state.selection, state.viewport, e);
    this.setSpacingOverlay({ id, hot: zone?.zone.key ?? null, active: false });
    return bar;
  }

  private beginSelect(e: PointerInput): void {
    const state = this.state;
    const world = this.toWorld(e);
    const tolerance = HIT_TOLERANCE_PX / state.viewport.zoom;
    const frame = getSelectionFrame(state.doc, state.selection);

    // In Developer Mode the canvas is for looking: a click selects the layer under it, however deep, and nothing is dragged.
    if (state.rightTab === 'inspect') {
      // A kept measurement is selected, and its line can be dragged off the middle.
      const kept = hitMeasurement(state.doc, state.pageId, state.viewport, e);
      const found = kept ? measurementById(state.doc, kept) : null;
      const measurement = found ? measurementGeometry(state.doc, found) : null;
      if (kept && measurement) {
        state.setSelectedMeasurement(kept);
        state.beginGesture();
        this.mode = { kind: 'measure-offset', id: kept, axis: measurement.axis, startWorld: world, startOffset: measurement.measurement.offset };
        return;
      }
      state.setSelectedMeasurement(null);
      // With the measure tool: a drag from the nearest edge of the layer under the pointer.
      if (state.measuring) {
        const target = hitTestDeepest(state.doc, state.pageId, world, tolerance);
        if (target) this.mode = { kind: 'measure', start: { nodeId: target, side: nearestSide(state.doc, target, world) }, end: null, point: world };
        return;
      }
      // A status tag selects the layer it is on; a frame's label selects the frame.
      const target = hitStatusChip(state.doc, state.pageId, state.viewport, e) ?? hitFrameLabel(this.labels, e) ?? hitTestDeepest(state.doc, state.pageId, world, tolerance);
      state.setSelection(target ? [target] : []);
      return;
    }

    // With the Prototype tab open: the handle a connection is dragged from.
    if (state.rightTab === 'prototype') {
      const fromId = connectorHandleAt(state.doc, state.selection, state.viewport, e);
      if (fromId !== null) {
        this.mode = { kind: 'connect', fromId, to: world, targetId: null };
        this.host.setCursor('crosshair');
        return;
      }
    }

    // Crop mode: its handles, before anything else's.
    const cropHit = state.paintEdit ? cropHandleAt(state.doc, state.paintEdit, state.viewport, e) : null;
    if (cropHit && state.paintEdit) {
      state.beginGesture();
      state.setHovered(null);
      this.mode = { kind: 'crop-handle', edit: state.paintEdit, hit: cropHit, base: state.doc };
      return;
    }

    // The handles of a gradient that is being edited on the canvas.
    const gradient = gradientHandleAt(state.doc, state.paintEdit, state.viewport, e);
    if (gradient && state.paintEdit) {
      state.beginGesture();
      state.setHovered(null);
      this.mode = { kind: 'gradient', edit: state.paintEdit, handle: gradient, base: state.doc };
      return;
    }

    // The handles that shape a selected ellipse's arc.
    const arc = arcHandleAt(state.doc, state.selection, state.viewport, e);
    if (arc) {
      state.beginGesture();
      state.setHovered(null);
      this.mode = { kind: 'arc', id: arc.id, handle: arc.handle, base: state.doc };
      return;
    }

    // The "+" and "×" buttons of a selected grid's tracks.
    const gridHit = state.paintEdit ? null : gridHandleAt(state.doc, state.selection, state.viewport, e);
    if (gridHit && (gridHit.hit.kind === 'add' || gridHit.hit.kind === 'remove')) {
      const { id, hit } = gridHit;
      const noun = hit.axis === 'columns' ? 'column' : 'row';
      state.setHovered(null);
      if (hit.kind === 'add') state.apply(`Add ${noun}`, (doc) => addGridTrack(doc, [id], hit.axis, hit.index));
      else state.apply(`Remove ${noun}`, (doc) => removeGridTrack(doc, [id], hit.axis, hit.index));
      this.grid = null;
      this.updateGridHover(e);
      this.host.requestRender();
      return;
    }

    // A track's pill: dragging it along its axis moves the track and what is in it.
    if (gridHit && gridHit.hit.kind === 'pill') {
      state.beginGesture();
      state.setHovered(null);
      this.mode = { kind: 'grid-move', frameId: gridHit.id, axis: gridHit.hit.axis, from: gridHit.hit.index, to: gridHit.hit.index, base: state.doc };
      this.setGridOverlay({ id: gridHit.id, hot: gridHit.hit, active: true });
      this.host.setCursor('grabbing');
      return;
    }

    // 1. A transform handle of the current selection.
    const handle = frame ? hitHandle(frame, state.viewport, e) : null;
    if (frame && handle) {
      const ids = topLevelIds(state.doc, state.selection);
      state.beginGesture();
      state.setHovered(null);
      // An edge of a grid child dragged across the tracks changes its span (Ctrl: an ordinary resize).
      const spanned = handle.kind === 'resize' && frame.single && !e.ctrlKey && state.tool === 'move' ? state.doc.nodes[frame.single] : undefined;
      if (handle.kind === 'resize' && isLayer(spanned) && spanned.rotation === 0 && isInFlow(state.doc, spanned) && isGridLayout(state.doc.nodes[spanned.parentId])) {
        this.mode = { kind: 'grid-span', id: spanned.id, frameId: spanned.parentId, hx: handle.handle.hx, hy: handle.handle.hy, base: state.doc };
        const cell = gridCellOf(state.doc, spanned.id);
        this.gridDrop = cell ? { frameId: spanned.parentId, ...cell } : null;
        return;
      }
      if (handle.kind === 'resize') {
        this.mode = { kind: 'resize', handle: handle.handle, frame, base: state.doc, ids };
      } else if (handle.kind === 'rotate') {
        const pivot =
          rotationOriginFor(state.selection) ??
          (frame.single ? { x: (frame.corners[0].x + frame.corners[2].x) / 2, y: (frame.corners[0].y + frame.corners[2].y) / 2 } : rectCenter(frame.bounds));
        this.mode = {
          kind: 'rotate',
          pivot,
          startAngle: (Math.atan2(world.y - pivot.y, world.x - pivot.x) * 180) / Math.PI,
          base: state.doc,
          ids,
        };
      } else if (frame.single) {
        const node = getLayer(state.doc, frame.single);
        if (node) {
          const ends = lineEndpoints(node);
          this.mode = { kind: 'line-end', id: frame.single, base: state.doc, fixed: ends[handle.end === 0 ? 1 : 0] };
        }
      }
      return;
    }

    // The corner radius handles of a selected rectangle, polygon or star (Alt: one corner only).
    const radius = radiusHandleAt(state.doc, state.selection, state.viewport, e);
    if (radius) {
      state.beginGesture();
      state.setHovered(null);
      this.mode = { kind: 'radius', id: radius.id, corner: radius.corner, base: state.doc };
      return;
    }

    // A padding or gap bar of a selected Auto Layout frame: drag to change it, double-click to type it in.
    const spacingBar = state.paintEdit ? null : spacingHandleAt(state.doc, state.selection, state.viewport, e);
    if (spacingBar) {
      state.setHovered(null);
      if (e.detail >= 2 && this.host.editSpacing) {
        this.host.editSpacing({ id: spacingBar.id, zone: spacingBar.zone.zone, value: spacingBar.zone.value, screen: { x: e.x, y: e.y } });
        return;
      }
      state.beginGesture();
      this.mode = { kind: 'spacing', id: spacingBar.id, zone: spacingBar.zone.zone, key: spacingBar.zone.key, startWorld: world, base: state.doc };
      this.setSpacingOverlay({ id: spacingBar.id, hot: spacingBar.zone.key, active: true });
      return;
    }

    // The bars between evenly spaced layers and the dots on them. With a key held a layer is pressed as usual (Alt copies, Shift and Ctrl select).
    if (!e.shiftKey && !e.altKey && !e.ctrlKey && e.detail < 2) {
      this.updateEvenHover(e);
      const hit = this.even?.hot;
      if (hit) {
        state.beginGesture();
        state.setHovered(null);
        this.mode =
          hit.kind === 'gap'
            ? { kind: 'even-gap', ids: state.selection, hit, startWorld: world, base: state.doc }
            : { kind: 'even-swap', ids: state.selection, id: hit.id, over: hit.id, startWorld: world, base: state.doc, moved: false };
        this.setEven({ hot: hit, active: true });
        return;
      }
    }

    // A "+" beside a selected frame: a copy of it, or a variant, on that side.
    this.updateQuickAddHover(e);
    if (this.quickAdd?.hot) {
      const { id, hot } = this.quickAdd;
      let made: NodeId | null = null;
      state.apply(this.addsVariant(id) ? 'Add variant' : 'Duplicate', (doc) => {
        const out = quickAdd(doc, id, hot);
        made = out?.id ?? null;
        return out?.doc ?? doc;
      });
      if (made) state.setSelection([made]);
      this.updateHover(e);
      this.host.requestRender();
      return;
    }

    // An edge between two tracks of a selected grid: dragging resizes them.
    if (gridHit && gridHit.hit.kind === 'edge') {
      const frameNode = state.doc.nodes[gridHit.id];
      if (isGridLayout(frameNode)) {
        const lines = gridTrackLines(state.doc, frameNode);
        const axis = gridHit.hit.axis;
        const sizes = (axis === 'columns' ? lines.columns : lines.rows).map(([a, b]) => b - a);
        state.beginGesture();
        state.setHovered(null);
        this.mode = { kind: 'grid-track', drag: { frameId: gridHit.id, axis, index: gridHit.hit.index, sizes }, startWorld: world, base: state.doc };
        this.setGridOverlay({ id: gridHit.id, hot: gridHit.hit, active: true });
        return;
      }
    }

    // A cropped image that is being positioned: dragging on its layer moves the image inside it.
    if (state.paintEdit && overCropImage(state.doc, state.paintEdit, world)) {
      state.beginGesture();
      state.setHovered(null);
      this.mode = { kind: 'crop', edit: state.paintEdit, startWorld: world, base: state.doc };
      this.host.setCursor('grabbing');
      return;
    }

    // A ruler guide: dragging moves it, and dragging it onto its ruler removes it.
    const guide = this.guideAt(world);
    if (guide) {
      this.beginGuide(guide.axis, guide.owner, guide.index);
      return;
    }

    // 2. A layer (through a frame's name label, or directly).
    const label = hitFrameLabel(this.labels, e);
    if (label && e.detail >= 2 && this.host.renameLabel && !state.readOnly) {
      const shown = this.labels.find((candidate) => candidate.id === label);
      state.setSelection([label]);
      if (shown) this.host.renameLabel(shown);
      return;
    }
    let target =
      label ?? selectionTargetAt(state.doc, state.pageId, world, state.selection, { tolerance, deep: e.ctrlKey, masks: state.showMaskOutlines === true });
    if (!label && e.detail >= 2) {
      const deeper = deeperTargetAt(state.doc, state.pageId, world, state.selection, tolerance);
      // Double-clicking a sticky note or a shape with text writes in it.
      const item = deeper ? boardItemAt(state.doc, deeper) : null;
      const written = item ? boardTextOf(state.doc, item) : null;
      if (item && written) {
        state.setSelection([item]);
        this.mode = { kind: 'press', startScreen: { x: e.x, y: e.y }, startWorld: world, onClick: { kind: 'edit-text', id: written.id } };
        return;
      }
      // Double-clicking a connector writes on it, once the button is up: the text field would lose the keyboard to the press.
      if (deeper && isConnector(state.doc.nodes[deeper])) {
        state.setSelection([deeper]);
        this.mode = { kind: 'press', startScreen: { x: e.x, y: e.y }, startWorld: world, onClick: { kind: 'edit-connector', id: deeper } };
        return;
      }
      // Double-clicking a vector that a single click already reaches opens it for editing its points.
      if (deeper && isVector(state.doc.nodes[deeper]) && !isConnector(state.doc.nodes[deeper]) && (deeper === target || state.selection.includes(deeper))) {
        state.setVectorEdit({ id: deeper, vertices: [] });
        this.host.requestRender();
        return;
      }
      // Double-clicking a layer with an image fill that a single click already reaches crops the image (crop mode).
      if (deeper && (deeper === target || state.selection.includes(deeper)) && cropPointerDown(this.store, deeper)) {
        this.host.requestRender();
        return;
      }
      // Double-clicking a text layer that a single click already reaches edits its text.
      if (deeper && isText(state.doc.nodes[deeper]) && (deeper === target || state.selection.includes(deeper))) {
        state.setSelection([deeper]);
        this.mode = {
          kind: 'press',
          startScreen: { x: e.x, y: e.y },
          startWorld: world,
          onClick: { kind: 'edit-text', id: deeper },
        };
        return;
      }
      target = deeper ?? target;
    }
    // Ctrl-drag over the background of a frame draws a marquee for nested layers rather than picking the frame.
    if (target && e.ctrlKey && !label && isFrame(state.doc.nodes[target]) && getChildIds(state.doc, target).length > 0 && !state.selection.includes(target)) {
      target = null;
    }

    if (target) {
      const already = state.selection.includes(target);
      let onClick: ClickAction = { kind: 'none' };
      if (!already) state.setSelection(e.shiftKey ? [...state.selection, target] : [target]);
      else if (e.shiftKey) onClick = { kind: 'deselect', id: target };
      else if (state.selection.length > 1) onClick = { kind: 'collapse', id: target };
      this.mode = { kind: 'press', startScreen: { x: e.x, y: e.y }, startWorld: world, onClick };
      return;
    }

    // 3. Empty space inside the selection box drags the selection.
    if (frame && !e.shiftKey && pointInSelectionFrame(frame, world)) {
      this.mode = { kind: 'press', startScreen: { x: e.x, y: e.y }, startWorld: world, onClick: { kind: 'clear' } };
      return;
    }

    // 4. Empty canvas: marquee.
    if (!e.shiftKey) state.setSelection([]);
    this.mode = { kind: 'marquee', startWorld: world, baseSelection: e.shiftKey ? [...state.selection] : [] };
  }

  // ----------------------------------------------------------------- moving

  private beginMove(startWorld: Point, e: PointerInput): void {
    const state = this.state;
    const ids = topLevelIds(state.doc, state.selection).filter((id) => {
      const node = state.doc.nodes[id];
      // A layer inside an instance is where its component has it: it is not dragged about.
      return isLayer(node) && !node.locked && node.sourceId === null;
    });
    if (ids.length === 0) {
      this.mode = { kind: 'idle' };
      return;
    }
    state.beginGesture();
    state.setHovered(null);
    if (e.altKey) {
      // Alt-drag leaves the originals in place and drags copies.
      const copy = duplicateNodes(state.doc, ids);
      this.mode = { kind: 'move', startWorld, base: copy.doc, ids: copy.ids, duplicated: true };
    } else {
      this.mode = { kind: 'move', startWorld, base: state.doc, ids, duplicated: false };
    }
    this.host.setCursor('default');
    this.updateMove(this.mode as Extract<Mode, { kind: 'move' }>, this.toWorld(e), e);
  }

  private updateMove(mode: Extract<Mode, { kind: 'move' }>, world: Point, e: PointerInput): void {
    let dx = world.x - mode.startWorld.x;
    let dy = world.y - mode.startWorld.y;
    if (e.shiftKey) {
      if (Math.abs(dx) >= Math.abs(dy)) dy = 0;
      else dx = 0;
    }
    const pageId = this.state.pageId;

    // Snap the moving bounds to the layers around them. An axis locked by Shift is left alone.
    this.guides = [];
    this.distances = [];
    this.distanceGuides = [];
    const bounds = this.snaps ? unionRects(mode.ids.map((id) => getWorldBounds(mode.base, id))) : null;
    let neighbours: Rect[] = [];
    if (bounds) {
      const exclude = new Set(mode.ids);
      const first = mode.base.nodes[mode.ids[0] as NodeId];
      // Offer the frame under the pointer and, for a layer inside a group, its fellow group members.
      const containers = [containerAt(mode.base, pageId, world, exclude)];
      if (first?.parentId && isGroupLike(mode.base.nodes[first.parentId])) containers.push(first.parentId);
      const sources = this.snapSources(mode.base, containers, exclude);
      neighbours = sources.rects;
      const moved = { x: bounds.x + dx, y: bounds.y + dy, width: bounds.width, height: bounds.height };
      const threshold = SNAP_DISTANCE_PX / this.state.viewport.zoom;
      const axes = { x: !(e.shiftKey && dx === 0), y: !(e.shiftKey && dy === 0) };
      const snap = snapRect(moved, sources.targets, threshold, axes);
      // Even spacing with the neighbours is offered as well. On each axis the nearer of the two wins, and a line wins a tie.
      const spaced = snapSpacing(moved, neighbours, threshold, axes, this.state.pixelSnap);
      const onLine = (axis: 'x' | 'y'): boolean => snap.guides.some((guide) => guide.axis === axis);
      const spaceX = spaced.dx !== null && (!onLine('x') || Math.abs(spaced.dx) < Math.abs(snap.dx) - 1e-9);
      const spaceY = spaced.dy !== null && (!onLine('y') || Math.abs(spaced.dy) < Math.abs(snap.dy) - 1e-9);
      dx += spaceX ? (spaced.dx as number) : snap.dx;
      dy += spaceY ? (spaced.dy as number) : snap.dy;
      this.guides = snap.guides.filter((guide) => !(guide.axis === 'x' ? spaceX : spaceY));
    }

    this.state.updateGesture(() => {
      let doc = moveNodesBy(mode.base, mode.ids, dx, dy, this.state.pixelSnap);
      // Dropping onto a frame puts the layers inside it; dragging out takes them out.
      // A layer inside a group stays in its group while it remains over the same frame.
      let container = containerAt(doc, pageId, world, new Set(mode.ids));
      // A layer that a frame lays out stays in that frame while the pointer is over it, also where it passes
      // over a neighbour that is a frame itself: there the drag changes its place, it does not put it inside.
      const first = getLayer(mode.base, mode.ids[0] as NodeId);
      if (first && isInFlow(mode.base, first) && isAncestor(doc, first.parentId, container)) container = first.parentId;
      const going = new Map<NodeId, NodeId[]>();
      for (const id of mode.ids) {
        const parentId = doc.nodes[id]?.parentId;
        const into = dropContainer(doc, id, container);
        if (parentId == null || enclosingFrameOrPage(doc, parentId) === into) continue;
        const list = going.get(into);
        if (list) list.push(id);
        else going.set(into, [id]);
      }
      for (const [into, ids] of going) doc = reparentNodes(doc, ids, into);
      // In a frame that lays out its children a layer cannot be put anywhere: the drag gives it a place among them.
      return placeInFlow(doc, mode.ids, world);
    }, mode.ids);

    // A layer that a frame places is not snapped to anything: where it goes is the layout's business.
    this.insertion = flowInsertionLine(this.state.doc, mode.ids);
    // In a grid, the cell the layer goes to is shown instead.
    const moved = getLayer(this.state.doc, mode.ids[0] as NodeId);
    const cell = moved && isInFlow(this.state.doc, moved) && isGridLayout(this.state.doc.nodes[moved.parentId]) ? gridCellOf(this.state.doc, moved.id) : null;
    this.gridDrop = moved && cell ? { frameId: moved.parentId, ...cell } : null;
    if (mode.ids.some((id) => isInFlow(this.state.doc, getLayer(this.state.doc, id)))) {
      this.guides = [];
      return;
    }

    // The equal gaps the layers have come to rest in are shown with their sizes, however they got there.
    if (bounds) {
      const now = unionRects(mode.ids.map((id) => getWorldBounds(this.state.doc, id)));
      if (now) this.distances = spacingMarks(now, neighbours);
    }
  }

  // --------------------------------------------------------------- resizing

  private updateResize(mode: Extract<Mode, { kind: 'resize' }>, world: Point, e: PointerInput): void {
    const { frame, base, handle } = mode;
    const single = frame.single ? getLayer(base, frame.single) : undefined;
    // The dragged edges snap to neighbouring layers, unless the box is rotated or proportions are locked.
    const firstParent = base.nodes[mode.ids[0] as NodeId]?.parentId;
    // Layers with their proportions locked resize as though Shift were held.
    const locked = mode.ids.every((id) => isAspectLocked(getLayer(base, id)));
    if (locked) e = { ...e, shiftKey: true };
    if (firstParent && frame.rotation === 0 && !e.shiftKey && !e.altKey) {
      world = this.snapWorldPoint(world, base, [firstParent], new Set(mode.ids), { x: handle.hx !== 0, y: handle.hy !== 0 });
    } else this.guides = [];
    // The Scale tool (K) resizes proportionally and scales everything inside: strokes, effects, text, children.
    const scaling = this.state.tool === 'scale';
    if (single && scaling) {
      const pointer = this.toParent(base, single.parentId, world);
      const box = resizeBox(single, handle, pointer, { keepAspect: true, fromCenter: e.altKey, snap: false });
      const factor = single.width > 0 ? (box.width ?? single.width) / single.width : single.height > 0 ? (box.height ?? single.height) / single.height : 1;
      this.state.updateGesture(() => patchNode(rescaleNodes(base, [single.id], factor), single.id, { x: box.x, y: box.y }));
      return;
    }
    if (single) {
      const pointer = this.toParent(base, single.parentId, world);
      const options = {
        keepAspect: e.shiftKey,
        fromCenter: e.altKey,
        snap: this.state.pixelSnap && getWorldRotation(base, single.id) === 0,
      };
      const box = resizeBox(single, handle, pointer, options);
      // Dragged past the edge that stays fixed, the box lies on the other side of it: what is in it is mirrored to match.
      const crossed = resizeFlips(single, handle, pointer, options);
      // Dragging a text layer's handle stops its size following its content in that direction.
      const textMode =
        single.type === 'TEXT'
          ? { textAutoResize: handle.hy !== 0 || single.textAutoResize === 'NONE' ? ('NONE' as const) : ('HEIGHT' as const) }
          : null;
      this.state.updateGesture(() => {
        // Ctrl keeps the children of a frame where they are, whatever their constraints (as in Figma).
        let resized = setLayerBox(base, single.id, box, { ignoreConstraints: e.ctrlKey });
        if (crossed.x) resized = mirrorInPlace(resized, [single.id], 'horizontal');
        if (crossed.y) resized = mirrorInPlace(resized, [single.id], 'vertical');
        // A size dragged out by hand stands: the layer no longer hugs or fills in the directions that were dragged.
        resized = releaseSizing(resized, [single.id], { horizontal: box.width !== single.width, vertical: box.height !== single.height });
        return textMode ? patchNode(resized, single.id, textMode) : resized;
      });
      return;
    }
    const from = frame.bounds;
    if (scaling) {
      const to = resizeBox({ ...from, rotation: 0 }, handle, world, { keepAspect: true, fromCenter: e.altKey, snap: false });
      this.state.updateGesture(() => rescaleNodesInBounds(base, mode.ids, from, { x: to.x ?? from.x, y: to.y ?? from.y, width: to.width ?? from.width, height: to.height ?? from.height }));
      return;
    }
    const options = { keepAspect: e.shiftKey, fromCenter: e.altKey, snap: this.state.pixelSnap };
    const to = resizeBox({ ...from, rotation: 0 }, handle, world, options);
    const crossed = resizeFlips({ ...from, rotation: 0 }, handle, world, options);
    const pixelSnap = this.state.pixelSnap;
    this.state.updateGesture(() => {
      // Several layers dragged past the fixed edge change sides among themselves as well as being mirrored.
      let resized = resizeNodesInBounds(base, mode.ids, from, to, pixelSnap);
      if (crossed.x) resized = flipNodes(resized, mode.ids, 'horizontal');
      if (crossed.y) resized = flipNodes(resized, mode.ids, 'vertical');
      return releaseSizing(resized, mode.ids, { horizontal: to.width !== from.width, vertical: to.height !== from.height });
    });
  }

  private updateLineEnd(mode: Extract<Mode, { kind: 'line-end' }>, world: Point, e: PointerInput): void {
    const node = getLayer(mode.base, mode.id);
    if (!node) return;
    let pointer = this.toParent(mode.base, node.parentId, world);
    if (e.shiftKey) pointer = snapAngle(mode.fixed, pointer, ROTATION_SNAP);
    else if (this.state.pixelSnap && getWorldRotation(mode.base, node.parentId) === 0) pointer = { x: Math.round(pointer.x), y: Math.round(pointer.y) };
    const [start] = lineEndpoints(node);
    // Keep the line's direction: the fixed end stays the end it was.
    const fixedIsStart = distance(start, mode.fixed) < 1e-6;
    const box = fixedIsStart ? lineBox(mode.fixed, pointer) : lineBox(pointer, mode.fixed);
    this.state.updateGesture(() => patchNode(mode.base, mode.id, box));
  }

  // --------------------------------------------------------------- rotating

  private updateRotate(mode: Extract<Mode, { kind: 'rotate' }>, world: Point, e: PointerInput): void {
    const angle = (Math.atan2(world.y - mode.pivot.y, world.x - mode.pivot.x) * 180) / Math.PI;
    let delta = angle - mode.startAngle;
    if (e.shiftKey) delta = Math.round(delta / ROTATION_SNAP) * ROTATION_SNAP;
    else delta = Math.round(delta);
    this.state.updateGesture(() => rotateNodesAround(mode.base, mode.ids, mode.pivot, delta));
  }

  // ---------------------------------------------------------------- drawing

  private beginDraw(type: LayerType, e: PointerInput, arrow = false, section = false): void {
    const state = this.state;
    const world = this.toWorld(e);
    const startWorld = this.whole(world);
    const under = containerAt(state.doc, state.pageId, startWorld);
    // A section is never in a frame: drawn over one, it goes on the page or in the section the frame is in.
    const parentId = section ? sectionHolder(state.doc, under) : under;
    const origin = this.toParent(state.doc, parentId, startWorld);
    state.beginGesture();
    state.setHovered(null);
    const added = addLayer(state.doc, type, parentId, {
      x: origin.x,
      y: origin.y,
      width: 0,
      height: 0,
      // An arrow is a line with a head at the end it is dragged to.
      ...(arrow ? { name: nextLayerName(state.doc, 'LINE', 'Arrow'), endArrow: 'LINE' as const } : {}),
      ...(section ? newSectionProps(state.doc) : {}),
      // A section goes behind what is there, so that what it is drawn round stays in view.
    }, section ? 0 : undefined);
    // Drawn into a frame that lays out its children, the shape takes the place in the row or column it is drawn over.
    const created = { id: added.id, doc: placeInFlow(added.doc, [added.id], startWorld) };
    this.mode = {
      kind: 'draw',
      type,
      id: created.id,
      parentId,
      base: created.doc,
      startScreen: { x: e.x, y: e.y },
      startWorld,
      arrow,
      section,
    };
    state.updateGesture(() => created.doc, [created.id]);
  }

  /**
   * Creates a text layer and starts editing it. The gesture is left open: the
   * in-place editor commits it (as "Create text") or cancels it if nothing
   * was typed, so an abandoned text layer leaves no trace in the history.
   */
  private createText(mode: Extract<Mode, { kind: 'text' }>, e: PointerInput): void {
    const state = this.state;
    const world = this.toWorld(e);
    const dragged = distance(e, mode.startScreen) > DRAG_THRESHOLD_PX;
    const parentId = containerAt(state.doc, state.pageId, mode.startWorld);
    const a = this.toParent(state.doc, parentId, mode.startWorld);
    state.beginGesture();
    let props: LayerPatch;
    if (dragged) {
      const b = this.toParent(state.doc, parentId, this.whole(world));
      const box = rectFromPoints(a, b);
      props = { x: box.x, y: box.y, width: Math.max(10, box.width), textAutoResize: 'HEIGHT' };
    } else {
      // Put the first line's middle where the user clicked.
      const lineHeight = resolveLineHeight({ lineHeight: null, fontSize: 16 });
      props = { x: a.x, y: state.pixelSnap ? Math.round(a.y - lineHeight / 2) : clean(a.y - lineHeight / 2) };
    }
    const added = addLayer(state.doc, 'TEXT', parentId, { ...themedText(state.doc, parentId), ...props });
    const created = { id: added.id, doc: placeInFlow(added.doc, [added.id], mode.startWorld) };
    state.updateGesture(() => created.doc, [created.id]);
    state.setTool('move');
    this.store.getState().setEditingText(created.id);
    this.host.setCursor('default');
  }

  private drawBox(mode: Extract<Mode, { kind: 'draw' }>, e: PointerInput): LayerPatch {
    const constrained = e.shiftKey || e.altKey;
    const world = constrained
      ? this.toWorld(e)
      : this.snapWorldPoint(this.toWorld(e), mode.base, [mode.parentId], new Set([mode.id]), { x: true, y: true });
    if (constrained) this.guides = [];
    const a = this.toParent(mode.base, mode.parentId, mode.startWorld);
    let b = this.toParent(mode.base, mode.parentId, this.whole(world));

    if (mode.type === 'LINE') {
      if (e.shiftKey) b = snapAngle(a, b, 45);
      // An arrow drawn with Alt held has a head at both ends.
      return { ...lineBox(a, b), ...(mode.arrow ? { startArrow: e.altKey ? ('LINE' as const) : ('NONE' as const) } : {}) };
    }
    if (e.shiftKey) {
      const side = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      b = { x: a.x + (b.x >= a.x ? side : -side), y: a.y + (b.y >= a.y ? side : -side) };
    }
    const start = e.altKey ? { x: a.x - (b.x - a.x), y: a.y - (b.y - a.y) } : a;
    return rectFromPoints(start, b);
  }

  private updateDraw(mode: Extract<Mode, { kind: 'draw' }>, e: PointerInput): void {
    const box = this.drawBox(mode, e);
    this.state.updateGesture(() => patchNode(mode.base, mode.id, box), [mode.id]);
  }

  private finishDraw(mode: Extract<Mode, { kind: 'draw' }>, e: PointerInput): void {
    const state = this.state;
    const dragged = distance(e, mode.startScreen) > DRAG_THRESHOLD_PX;
    let box: LayerPatch;
    if (dragged) {
      box = this.drawBox(mode, e);
      if (mode.type !== 'LINE') {
        box = { ...box, width: Math.max(1, box.width ?? 0), height: Math.max(1, box.height ?? 0) };
      }
    } else {
      // A click without a drag creates the shape at its default size.
      const origin = this.toParent(mode.base, mode.parentId, mode.startWorld);
      box =
        mode.type === 'LINE'
          ? lineBox(origin, { x: origin.x + DEFAULT_SHAPE_SIZE, y: origin.y })
          : { x: origin.x, y: origin.y, ...(mode.section ? DEFAULT_SECTION_SIZE : { width: DEFAULT_SHAPE_SIZE, height: DEFAULT_SHAPE_SIZE }) };
    }
    state.updateGesture(() => {
      const drawn = patchNode(mode.base, mode.id, box);
      return mode.section ? takeIntoSection(drawn, mode.id) : drawn;
    }, [mode.id]);
    state.commitGesture(`Create ${mode.section ? 'section' : mode.arrow ? 'arrow' : TYPE_LABELS[mode.type].toLowerCase()}`);
    state.setTool('move');
    this.host.setCursor('default');
  }
}
