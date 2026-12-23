import {
  addLayer,
  addSegment,
  addVertex,
  applyToPoint,
  applyToVector,
  containerAt,
  cornerVertex,
  distance,
  getChildIds,
  getTangent,
  getWorldMatrix,
  movePoints,
  nearestPoint,
  pointsBounds,
  rotateAbout,
  scaleAbout,
  transformPoints,
  handlesOf,
  handleVertex,
  invert,
  isVector,
  mirroringAt,
  nearestSegment,
  networkFromStroke,
  patchNode,
  profileFromPressure,
  rectContainsPoint,
  rectFromPoints,
  setNetwork,
  setTangent,
  shownHandles,
  smoothVertex,
  snapAngle,
  splitSegment,
  vertexDegree,
  type Document,
  type HandleMirroring,
  type HandleRef,
  type Matrix,
  type NodeId,
  type Point,
  type PointPart,
  type Rect,
  type VectorNetwork,
  type VectorNode,
} from '../../core';
import { editParts, selectedPointCount, type EditorStore } from '../../state/editorStore';
import { screenToWorld } from '../viewport';
import type { PointerInput } from './controller';
import { ShapeBuilderTool } from './shapeBuilderTool';
import { ShapeTools } from './shapeTools';
import type { DrawOverlay } from '../render/drawOverlay';
import { brushWeight, currentBrush } from '../../state/drawSettings';
import { pointInPolygon } from './lasso';

const DRAG_THRESHOLD_PX = 3;
/** How close, in screen pixels, the pointer must be to a point or a handle to grab it. */
export const POINT_HIT_PX = 7;
/** How close, in screen pixels, the pointer must be to a curve to act on it. */
export const SEGMENT_HIT_PX = 5;
/** The pencil records a point each time the pointer has moved this far, in screen pixels. */
const PENCIL_STEP_PX = 2;
/** How far, in screen pixels, the smoothed pencil line may stray from what was drawn. */
const PENCIL_TOLERANCE_PX = 2.5;
/** A pencil stroke that ends this close, in screen pixels, to where it began is closed into a shape. */
const PENCIL_CLOSE_PX = 8;
/** How far, in screen pixels, the box round several selected points stands off from them, so its handles do not cover them. */
export const POINT_BOX_PAD_PX = 8;
/** How far beyond a corner of that box, in screen pixels, a drag rotates the points. */
const POINT_BOX_ROTATE_PX = 16;

/** A handle of the box round the selected points: a side or corner to scale by, or the rotation zone outside a corner. */
export type PointBoxHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'rotate';
const BOX_SIDES: Record<Exclude<PointBoxHandle, 'rotate'>, [number, number]> = {
  nw: [-1, -1],
  n: [0, -1],
  ne: [1, -1],
  e: [1, 0],
  se: [1, 1],
  s: [0, 1],
  sw: [-1, 1],
  w: [-1, 0],
};

/** A point of one of the layers being edited. */
interface PointRef {
  id: NodeId;
  index: number;
}

function unionParts(a: readonly PointPart[], b: readonly PointPart[]): PointPart[] {
  const out = new Map<NodeId, Set<number>>();
  for (const part of [...a, ...b]) {
    const set = out.get(part.id) ?? new Set<number>();
    part.vertices.forEach((v) => set.add(v));
    out.set(part.id, set);
  }
  return [...out].map(([id, set]) => ({ id, vertices: [...set] }));
}

const hasPoint = (parts: readonly PointPart[], ref: PointRef) => parts.some((p) => p.id === ref.id && p.vertices.includes(ref.index));
const withoutPoint = (parts: readonly PointPart[], ref: PointRef): PointPart[] =>
  parts.map((p) => (p.id === ref.id ? { id: p.id, vertices: p.vertices.filter((v) => v !== ref.index) } : p));

/** What the vector tools need from the interaction controller that owns them. */
export interface VectorToolHost {
  requestRender(): void;
  setCursor(cursor: string): void;
  /** Shows (or with null hides) the selection rectangle being dragged out, in page space. */
  setMarquee(rect: Rect | null): void;
  /**
   * Puts a page-space point on whole pixels and, when snapping is on, on the
   * lines of the layers in `containerId`. With `show`, the guides it snapped
   * to are drawn until the interaction ends.
   */
  snapPoint(world: Point, doc: Document, containerId: NodeId, exclude: ReadonlySet<NodeId>, show: boolean): Point;
}

/** What the overlay draws for a vector that is being edited or drawn. Positions are in page space. */
export interface VectorOverlay {
  /** The vector whose points are shown, or null while a new path has only its first point. */
  id: NodeId | null;
  selected: readonly number[];
  /** The point under the pointer, when it is one of the main layer's. */
  hoverVertex: number | null;
  /** Multi-edit: the other layers whose points are shown, with their selected points. */
  others?: { id: NodeId; selected: readonly number[] }[];
  /** The point under the pointer, of whichever layer. */
  hover?: PointRef | null;
  /** The page-space box round several selected points, with how far (screen pixels) its handles stand off. */
  box?: { rect: Rect; pad: number; handles: Point[] } | null;
  /** The point a dragged point has snapped to. */
  snap?: Point | null;
  /** The point the pen will continue from. */
  penVertex: number | null;
  /** The first point of a path that has no second point yet. */
  start: Point | null;
  /** The segment the next click of the pen would add. */
  preview: { from: Point; control: Point | null; to: Point } | null;
  /** Draw tools: the shape builder's highlighted regions and the lasso being drawn, in page space. */
  draw?: DrawOverlay;
}

/** Where the pen's next segment starts: an existing point, or a first point that is not in the document yet. */
type PenFrom = { kind: 'vertex'; index: number } | { kind: 'start'; world: Point };

type VectorMode =
  | { kind: 'idle' }
  /** The first point of a new path is down; dragging pulls out its handle. */
  | { kind: 'pen-start'; world: Point }
  /** A point (and usually the segment to it) has been added; dragging shapes the curve into it. */
  | {
      kind: 'pen-add';
      base: Document;
      id: NodeId;
      /** The network with the addition, before any handle is pulled out. */
      network: VectorNetwork;
      vertex: number;
      /** The new segment, or -1 when the press only put a point on an existing segment. */
      segment: number;
      pressWorld: Point;
      startScreen: Point;
      /** The path ends at an existing point. */
      closing: boolean;
      label: string;
    }
  | {
      kind: 'points';
      base: Document;
      parts: PointPart[];
      /** The point under the pointer, which is the one that lands on whole pixels and snaps. */
      grabbed: PointRef | null;
      startWorld: Point;
      startScreen: Point;
      dragging: boolean;
      /** The selection a click without a drag leaves behind. */
      onClick: PointPart[] | null;
    }
  /** Scaling or rotating the selected points by the box round them. */
  | { kind: 'box'; base: Document; parts: PointPart[]; handle: PointBoxHandle; bounds: Rect; startWorld: Point; startScreen: Point; dragging: boolean }
  | { kind: 'handle'; id: NodeId; base: Document; ref: HandleRef; mirroring: HandleMirroring }
  | { kind: 'bend'; id: NodeId; base: Document; vertex: number; startScreen: Point; dragging: boolean }
  | { kind: 'marquee'; startWorld: Point; baseSelection: PointPart[] }
  /** Alt-drag on empty canvas while editing points: a freehand lasso that selects the points inside it. */
  | { kind: 'lasso'; points: Point[]; baseSelection: PointPart[] }
  /** The pencil is down: `points` is the stroke so far, in page space, and `id` the layer it is drawn into. */
  | { kind: 'pencil'; base: Document; id: NodeId; points: Point[]; lastScreen: Point; pressures: number[] };

/** Straight lines through the given points, in order. */
function polyline(points: readonly Point[]): VectorNetwork {
  return {
    vertices: points.map((p) => ({ x: p.x, y: p.y })),
    segments: points.slice(1).map((_, i) => ({ start: i, end: i + 1, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } })),
  };
}

const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
// Subtracting from zero rather than negating keeps -0 out of the document.
const negate = (a: Point): Point => ({ x: 0 - a.x, y: 0 - a.y });

/**
 * The Pen tool and point editing. Like the controller that owns it, it keeps
 * only the interaction in progress; every change goes through the editor
 * store as an undoable step, one per point placed or drag made.
 */
export class VectorTool {
  private mode: VectorMode = { kind: 'idle' };
  private from: PenFrom | null = null;
  /** The handle the pen left sticking out of `from`, as a page-space offset. The next segment starts along it. */
  private tangent: Point | null = null;
  private preview: VectorOverlay['preview'] = null;
  private hoverPoint: PointRef | null = null;
  /** The point the dragged point snapped to, shown until the drag ends. */
  private snapShown: Point | null = null;
  /** The number of undo steps after the pen's last action, to notice an undo. */
  private depth = 0;
  /** The Shape builder tool, which shares this tool's place in the controller. */
  readonly builder: ShapeBuilderTool;
  /** The Paint bucket, the Eraser and the Knife, which share it too. */
  readonly shapes: ShapeTools;

  constructor(
    private readonly store: EditorStore,
    private readonly host: VectorToolHost,
  ) {
    this.builder = new ShapeBuilderTool(store, () => host.requestRender());
    this.shapes = new ShapeTools(store, () => host.requestRender());
  }

  private get state() {
    return this.store.getState();
  }

  get isBusy(): boolean {
    return this.mode.kind !== 'idle' || this.builder.isBusy || this.shapes.isBusy;
  }

  /** True while a drag is changing the document. */
  get isTransforming(): boolean {
    const mode = this.mode;
    return (
      this.shapes.isTransforming ||
      mode.kind === 'pen-add' ||
      mode.kind === 'handle' ||
      mode.kind === 'pencil' ||
      (mode.kind === 'points' && mode.dragging) ||
      (mode.kind === 'box' && mode.dragging) ||
      (mode.kind === 'bend' && mode.dragging)
    );
  }

  /** Whether pointer input currently belongs to this tool rather than to the ordinary selection tool. */
  get wantsPointer(): boolean {
    const { tool, vectorEdit } = this.state;
    return tool === 'pen' || tool === 'pencil' || tool === 'brush' || tool === 'shapeBuilder' || this.shapes.active || (tool === 'move' && vectorEdit !== null);
  }

  /** The vector being edited, if there is one. */
  private editing(doc: Document = this.state.doc): VectorNode | null {
    const edit = this.state.vectorEdit;
    const node = edit ? doc.nodes[edit.id] : undefined;
    return isVector(node) ? node : null;
  }

  /** Every vector layer whose points are being edited, the main one first. */
  private editedLayers(doc: Document = this.state.doc): VectorNode[] {
    return editParts(this.state.vectorEdit).flatMap((part) => {
      const node = doc.nodes[part.id];
      return isVector(node) ? [node] : [];
    });
  }

  /** Selects these points, keeping the set of layers being edited and their order. */
  private select(parts: readonly PointPart[]): void {
    const edit = this.state.vectorEdit;
    if (!edit) return;
    const chosen = new Map(parts.map((p) => [p.id, p.vertices]));
    const [first, ...rest] = editParts(edit).map((p) => p.id) as [NodeId, ...NodeId[]];
    this.state.setVectorEdit({ id: first, vertices: chosen.get(first) ?? [], others: rest.map((id) => ({ id, vertices: chosen.get(id) ?? [] })) });
  }

  /** The point of any edited layer under a page-space position. */
  private pointAt(world: Point, doc: Document = this.state.doc): PointRef | null {
    let best: PointRef | null = null;
    let bestDistance = Infinity;
    for (const node of this.editedLayers(doc)) {
      const matrix = getWorldMatrix(doc, node.id);
      const index = this.vertexAt(node, matrix, world);
      if (index === null) continue;
      const d = distance(applyToPoint(matrix, node.network.vertices[index] as Point), world);
      if (d < bestDistance) {
        best = { id: node.id, index };
        bestDistance = d;
      }
    }
    return best;
  }

  /** The box round the selected points (two or more, and not all in one place), in page space. */
  private pointBox(): Rect | null {
    const state = this.state;
    if (state.tool !== 'move' || selectedPointCount(state.vectorEdit) < 2) return null;
    const rect = pointsBounds(state.doc, editParts(state.vectorEdit));
    const zoom = state.viewport.zoom;
    return rect && (rect.width * zoom >= 4 || rect.height * zoom >= 4) ? rect : null;
  }

  /** Where the handles of the box stand, in page space. */
  private boxHandleSpots(rect: Rect): { handle: Exclude<PointBoxHandle, 'rotate'>; at: Point }[] {
    const pad = this.tolerance(POINT_BOX_PAD_PX);
    const cx = rect.x + rect.width / 2;
    const cy = rect.y + rect.height / 2;
    // A side with no width (points in a line) has nothing to scale: only the handles along the line are offered.
    const zoom = this.state.viewport.zoom;
    const flatX = rect.width * zoom < 4;
    const flatY = rect.height * zoom < 4;
    return (Object.keys(BOX_SIDES) as Exclude<PointBoxHandle, 'rotate'>[]).flatMap((handle) => {
      const [hx, hy] = BOX_SIDES[handle];
      if ((flatX && hx !== 0) || (flatY && hy !== 0)) return [];
      return [{ handle, at: { x: cx + hx * (rect.width / 2 + pad), y: cy + hy * (rect.height / 2 + pad) } }];
    });
  }

  /** The handle of the box round the selected points under a page-space position. */
  private boxHandleAt(world: Point): PointBoxHandle | null {
    const rect = this.pointBox();
    if (!rect) return null;
    const spots = this.boxHandleSpots(rect);
    for (const spot of spots) if (distance(spot.at, world) <= this.tolerance(POINT_HIT_PX)) return spot.handle;
    const pad = this.tolerance(POINT_BOX_PAD_PX);
    const outside = world.x < rect.x - pad || world.x > rect.x + rect.width + pad || world.y < rect.y - pad || world.y > rect.y + rect.height + pad;
    if (!outside) return null;
    for (const spot of spots) {
      if (spot.handle.length === 2 && distance(spot.at, world) <= this.tolerance(POINT_BOX_ROTATE_PX)) return 'rotate';
    }
    return null;
  }

  /** The vector layers a dragged point can snap to the points of: those being edited and the vectors beside them. */
  private snapLayers(doc: Document): NodeId[] {
    const ids = new Set<NodeId>();
    for (const node of this.editedLayers(doc)) {
      ids.add(node.id);
      for (const sibling of getChildIds(doc, node.parentId)) {
        const other = doc.nodes[sibling];
        if (isVector(other) && other.visible !== false) ids.add(sibling);
      }
    }
    return [...ids];
  }

  private toWorld(p: Point): Point {
    return screenToWorld(this.state.viewport, p);
  }

  private tolerance(pixels: number): number {
    return pixels / this.state.viewport.zoom;
  }

  /** Brings the pen's memory in line with the tool, the layer being edited and the history. */
  private sync(): void {
    const state = this.state;
    if (state.tool !== 'pen') {
      this.from = null;
      this.tangent = null;
      this.preview = null;
      this.depth = state.undoStack.length;
      return;
    }
    const node = this.editing();
    if (state.undoStack.length < this.depth) {
      // Something was undone. Carry on from the end of the path as it now is.
      const last = node ? node.network.vertices.length - 1 : -1;
      this.from = node && last >= 0 && vertexDegree(node.network, last) === 1 ? { kind: 'vertex', index: last } : null;
      this.tangent = null;
      this.preview = null;
    } else if (this.from?.kind === 'vertex' && (!node || this.from.index >= node.network.vertices.length)) {
      this.from = null;
      this.tangent = null;
      this.preview = null;
    }
    this.depth = state.undoStack.length;
  }

  private fromWorld(): Point | null {
    if (!this.from) return null;
    if (this.from.kind === 'start') return this.from.world;
    const node = this.editing();
    const vertex = node?.network.vertices[this.from.index];
    return node && vertex ? applyToPoint(getWorldMatrix(this.state.doc, node.id), vertex) : null;
  }

  /** The point of `node` under a page-space position. */
  private vertexAt(node: VectorNode, matrix: Matrix, world: Point): number | null {
    let best: number | null = null;
    let bestDistance = this.tolerance(POINT_HIT_PX);
    for (let index = 0; index < node.network.vertices.length; index++) {
      const d = distance(applyToPoint(matrix, node.network.vertices[index] as Point), world);
      if (d <= bestDistance) {
        best = index;
        bestDistance = d;
      }
    }
    return best;
  }

  /**
   * The handle under a page-space position, among those shown: the selected
   * points' own, and those at the far ends of their segments. The nearest wins,
   * and a selected point's own handle wins a tie.
   */
  private handleAt(node: VectorNode, matrix: Matrix, world: Point, selected: readonly number[]): HandleRef | null {
    let best: HandleRef | null = null;
    let bestDistance = this.tolerance(POINT_HIT_PX);
    const own = new Set(selected);
    const shown = shownHandles(node.network, selected);
    // A selected point's own handles are tried first.
    shown.sort((a, b) => Number(own.has(handleVertex(node.network, b))) - Number(own.has(handleVertex(node.network, a))));
    for (const ref of shown) {
      const at = node.network.vertices[handleVertex(node.network, ref)] as Point;
      const d = distance(applyToPoint(matrix, add(at, getTangent(node.network, ref))), world);
      if (d < bestDistance || (best === null && d <= bestDistance)) {
        best = ref;
        bestDistance = d;
      }
    }
    return best;
  }

  private segmentAt(node: VectorNode, matrix: Matrix, world: Point): { segment: number; t: number } | null {
    const found = nearestSegment(node.network, applyToPoint(invert(matrix), world));
    return found && found.distance <= this.tolerance(SEGMENT_HIT_PX) ? found : null;
  }

  /** What the overlay should draw, or null when no vector is being edited or drawn. */
  overlay(): VectorOverlay | null {
    const state = this.state;
    const edit = state.vectorEdit;
    const pen = state.tool === 'pen';
    const lasso = this.mode.kind === 'lasso' ? this.mode.points : null;
    const regions = state.tool === 'shapeBuilder' ? this.builder.highlight() : null;
    const draw = lasso || regions ? { regions: regions?.polygons ?? null, subtract: regions?.subtract ?? false, lasso } : (this.shapes.overlay() ?? undefined);
    if (!edit && !(pen && this.from)) return draw ? { id: null, selected: [], hoverVertex: null, penVertex: null, start: null, preview: null, draw } : null;
    const hover = this.hoverPoint;
    const box = this.pointBox();
    return {
      draw,
      id: edit?.id ?? null,
      selected: edit?.vertices ?? [],
      ...(edit?.others?.length ? { others: edit.others.map((part) => ({ id: part.id, selected: part.vertices })) } : {}),
      hover,
      box: box ? { rect: box, pad: POINT_BOX_PAD_PX, handles: this.boxHandleSpots(box).map((spot) => spot.at) } : null,
      snap: this.snapShown,
      hoverVertex: hover && edit && hover.id === edit.id ? hover.index : null,
      penVertex: pen && this.from?.kind === 'vertex' ? this.from.index : null,
      start: pen && this.from?.kind === 'start' ? this.from.world : null,
      preview: pen ? this.preview : null,
    };
  }

  // ---------------------------------------------------------------- pointer

  pointerDown(e: PointerInput): void {
    this.sync();
    this.state.setHovered(null);
    if (this.state.tool === 'pen') this.penDown(e);
    else if (this.state.tool === 'pencil' || this.state.tool === 'brush') this.pencilDown(e);
    else if (this.state.tool === 'shapeBuilder') this.builder.pointerDown(e);
    else if (this.shapes.active) this.shapes.pointerDown(e);
    else this.editDown(e);
  }

  pointerMove(e: PointerInput): void {
    const mode = this.mode;
    const world = this.toWorld(e);
    if (this.builder.isBusy) {
      this.builder.pointerMove(e);
      return;
    }
    if (this.shapes.isBusy) {
      this.shapes.pointerMove(e);
      return;
    }
    switch (mode.kind) {
      case 'lasso': {
        const last = mode.points[mode.points.length - 1];
        if (last && distance(world, last) < this.tolerance(2)) return;
        mode.points.push(world);
        if (mode.points.length >= 3) this.select(unionParts(mode.baseSelection, this.pointsInside((p) => pointInPolygon(mode.points, p))));
        this.host.requestRender();
        return;
      }
      case 'idle':
        this.hover(e);
        return;
      case 'pen-start':
        this.tangent = distance(world, mode.world) > this.tolerance(DRAG_THRESHOLD_PX) ? sub(world, mode.world) : null;
        this.preview = this.tangent ? { from: mode.world, control: null, to: world } : null;
        this.host.requestRender();
        return;
      case 'pen-add':
        this.penDrag(mode, e);
        return;
      case 'points':
        this.pointsDrag(mode, e);
        return;
      case 'box':
        this.boxDrag(mode, e);
        return;
      case 'handle': {
        const node = mode.base.nodes[mode.id] as VectorNode;
        const local = applyToPoint(invert(getWorldMatrix(mode.base, mode.id)), world);
        const at = node.network.vertices[handleVertex(node.network, mode.ref)] as Point;
        let tangent = sub(local, at);
        if (e.shiftKey) tangent = snapAngle({ x: 0, y: 0 }, tangent, 45);
        // Alt moves this handle on its own, which makes the point a corner.
        const next = setTangent(node.network, mode.ref, tangent, e.altKey ? 'NONE' : mode.mirroring);
        this.state.updateGesture(() => setNetwork(mode.base, mode.id, next));
        return;
      }
      case 'bend':
        this.bendDrag(mode, e);
        return;
      case 'pencil':
        if (distance(e, mode.lastScreen) < PENCIL_STEP_PX) return;
        mode.lastScreen = { x: e.x, y: e.y };
        mode.points.push(world);
        mode.pressures.push(e.pressure ?? 0.5);
        // While it is being drawn the stroke is shown as it is; it is smoothed when the pencil is lifted.
        this.state.updateGesture(() => setNetwork(mode.base, mode.id, polyline(this.strokeLocal(mode))), [mode.id]);
        return;
      case 'marquee': {
        const rect = rectFromPoints(mode.startWorld, world);
        this.host.setMarquee(rect);
        this.select(unionParts(mode.baseSelection, this.pointsInside((p) => rectContainsPoint(rect, p))));
        this.host.requestRender();
        return;
      }
    }
  }

  pointerUp(): void {
    const mode = this.mode;
    this.mode = { kind: 'idle' };
    const state = this.state;
    if (this.builder.isBusy) {
      this.builder.pointerUp();
      return;
    }
    if (this.shapes.isBusy) {
      this.shapes.pointerUp();
      return;
    }
    switch (mode.kind) {
      case 'idle':
        return;
      case 'lasso':
        break;
      case 'pen-start':
        break;
      case 'pen-add':
        state.commitGesture(mode.label);
        this.from = mode.closing ? null : { kind: 'vertex', index: mode.vertex };
        if (mode.closing) this.tangent = null;
        this.store.getState().setVectorEdit({ id: mode.id, vertices: [mode.vertex] });
        break;
      case 'points':
        this.snapShown = null;
        if (mode.dragging) state.commitGesture('Move points');
        else if (mode.onClick) this.select(mode.onClick);
        break;
      case 'box':
        if (mode.dragging) state.commitGesture(mode.handle === 'rotate' ? 'Rotate points' : 'Scale points');
        break;
      case 'handle':
        state.commitGesture('Edit curve');
        break;
      case 'bend':
        if (mode.dragging) state.commitGesture('Edit curve');
        else {
          // A click turns a smooth point into a corner and a corner into a smooth point.
          state.apply('Change point type', (doc) => {
            const node = doc.nodes[mode.id];
            if (!isVector(node)) return doc;
            const curved = handlesOf(node.network, mode.vertex).some((ref) => {
              const tangent = getTangent(node.network, ref);
              return tangent.x !== 0 || tangent.y !== 0;
            });
            return setNetwork(doc, mode.id, curved ? cornerVertex(node.network, mode.vertex) : smoothVertex(node.network, mode.vertex));
          });
        }
        break;
      case 'marquee':
        this.host.setMarquee(null);
        break;
      case 'pencil': {
        const zoom = state.viewport.zoom;
        const network = networkFromStroke(this.strokeLocal(mode), PENCIL_TOLERANCE_PX / zoom, PENCIL_CLOSE_PX / zoom);
        // A press without a stroke draws nothing.
        if (network.segments.length === 0) state.cancelGesture();
        else {
          // A pen's pressure becomes the stroke's width along it (a mouse's does not change, and leaves it even).
          const profile = network.segments.length > 0 ? profileFromPressure(this.strokeLocal(mode), mode.pressures) : null;
          const brush = state.tool === 'brush';
          state.updateGesture(() => {
            let drawn = setNetwork(mode.base, mode.id, network);
            if (profile) drawn = patchNode(drawn, mode.id, { strokeWidthProfile: profile });
            // The Brush tool draws a pencil line with the chosen brush on its stroke; the path stays editable.
            if (brush) drawn = patchNode(drawn, mode.id, { strokeBrush: { ...currentBrush() }, strokeWeight: brushWeight() });
            return drawn;
          }, [mode.id]);
          state.commitGesture(brush ? 'Draw with brush' : 'Draw with pencil');
        }
        break;
      }
    }
    this.depth = this.store.getState().undoStack.length;
    this.host.requestRender();
  }

  /**
   * Abandons the drag in progress, or failing that ends the path the pen is
   * in the middle of. Returns false when there was neither.
   */
  cancel(): boolean {
    const mode = this.mode;
    if (this.builder.cancel() || this.shapes.cancel()) return true;
    if (mode.kind !== 'idle') {
      this.mode = { kind: 'idle' };
      this.snapShown = null;
      this.host.setMarquee(null);
      this.state.cancelGesture();
      if (mode.kind === 'pen-start') {
        this.from = null;
        this.tangent = null;
      }
      this.preview = null;
      this.host.requestRender();
      return true;
    }
    if (this.state.tool === 'pen' && this.from) {
      this.from = null;
      this.tangent = null;
      this.preview = null;
      this.host.requestRender();
      return true;
    }
    return false;
  }

  /** The pointer left the canvas. */
  pointerLeave(): void {
    if (this.shapes.active && !this.shapes.isBusy) this.shapes.leave();
    if (this.mode.kind !== 'idle') return;
    if (this.preview || this.hoverPoint !== null) {
      this.preview = null;
      this.hoverPoint = null;
      this.host.requestRender();
    }
  }

  /** Follows the pointer while nothing is pressed: which point is under it, and where the pen's next segment would go. */
  hover(e: PointerInput): void {
    if (this.shapes.active) {
      this.host.setCursor('crosshair');
      this.shapes.hover(e);
      return;
    }
    if (this.state.tool === 'shapeBuilder') {
      this.builder.hover(e);
      return;
    }
    this.sync();
    const state = this.state;
    const world = this.toWorld(e);
    const node = this.editing();
    const point = this.pointAt(world);
    const hit = node && point?.id === node.id ? point.index : null;
    const pen = state.tool === 'pen';
    let preview: VectorOverlay['preview'] = null;
    const from = pen ? this.fromWorld() : null;
    if (from) {
      const vertex = node && hit !== null ? node.network.vertices[hit] : undefined;
      const to = node && vertex ? applyToPoint(getWorldMatrix(state.doc, node.id), vertex) : this.target(world, e, from, false);
      preview = { from, control: this.tangent ? add(from, this.tangent) : null, to };
    }
    const boxHandle = state.tool === 'move' && !point ? this.boxHandleAt(world) : null;
    const boxCursor: Record<PointBoxHandle, string> = {
      nw: 'nwse-resize',
      se: 'nwse-resize',
      ne: 'nesw-resize',
      sw: 'nesw-resize',
      n: 'ns-resize',
      s: 'ns-resize',
      e: 'ew-resize',
      w: 'ew-resize',
      rotate: 'alias',
    };
    this.host.setCursor(boxHandle ? boxCursor[boxHandle] : state.tool === 'move' ? 'default' : 'crosshair');
    const same = (a: PointRef | null, b: PointRef | null) => a === b || (a !== null && b !== null && a.id === b.id && a.index === b.index);
    const changed = !same(point, this.hoverPoint) || preview !== null || this.preview !== null;
    this.hoverPoint = point;
    this.preview = preview;
    if (changed) this.host.requestRender();
  }

  /** Where a press at `world` puts a new point: on whole pixels, snapped to nearby layers, or with Shift at a multiple of 45° from the last point. */
  private target(world: Point, e: PointerInput, from: Point | null, show: boolean): Point {
    const state = this.state;
    if (e.shiftKey && from) {
      const p = snapAngle(from, world, 45);
      return { x: Math.round(p.x * 100) / 100, y: Math.round(p.y * 100) / 100 };
    }
    const node = this.editing();
    const container = node ? node.parentId : containerAt(state.doc, state.pageId, world);
    return this.host.snapPoint(world, state.doc, container, new Set(node ? [node.id] : []), show);
  }

  // -------------------------------------------------------------------- pen

  private penDown(e: PointerInput): void {
    const state = this.state;
    const world = this.toWorld(e);
    const node = this.editing();
    const startScreen = { x: e.x, y: e.y };
    this.preview = null;

    if (node) {
      const matrix = getWorldMatrix(state.doc, node.id);
      const hit = this.vertexAt(node, matrix, world);
      if (hit !== null) {
        if (!this.from) {
          // Pick the path up at this point.
          this.from = { kind: 'vertex', index: hit };
          this.tangent = null;
          state.setVectorEdit({ id: node.id, vertices: [hit] });
          this.host.requestRender();
          return;
        }
        if (this.from.kind === 'vertex' && this.from.index === hit) {
          // Clicking the point the pen is at takes back the handle left sticking out of it.
          this.tangent = null;
          this.host.requestRender();
          return;
        }
        // Run the path into an existing point: this is what closes a shape.
        const built = this.extend(state.doc, node.id, { kind: 'vertex', index: hit });
        if (built) this.beginAdd({ ...built, closing: true, label: 'Close path', pressWorld: applyToPoint(matrix, node.network.vertices[hit] as Point), startScreen });
        return;
      }
      const onSegment = this.segmentAt(node, matrix, world);
      if (onSegment) {
        // A point on a segment. If a path is in progress it runs into that point and ends there.
        const split = splitSegment(node.network, onSegment.segment, onSegment.t);
        const at = applyToPoint(matrix, split.network.vertices[split.vertex] as Point);
        let network = split.network;
        let segment = -1;
        if (this.from) {
          const built = this.extend(setNetwork(state.doc, node.id, network), node.id, { kind: 'vertex', index: split.vertex });
          if (built) {
            network = built.network;
            segment = built.segment;
          }
        }
        this.beginAdd({ base: state.doc, id: node.id, network, vertex: split.vertex, segment, closing: true, label: 'Add point', pressWorld: at, startScreen });
        return;
      }
    }

    const point = this.target(world, e, this.fromWorld(), true);
    if (!this.from) {
      // The first point of a path. Nothing is added to the document until there is a second.
      this.from = { kind: 'start', world: point };
      this.tangent = null;
      this.mode = { kind: 'pen-start', world: point };
      state.setVectorEdit(node ? { id: node.id, vertices: [] } : null);
      this.host.requestRender();
      return;
    }
    const from = this.fromWorld();
    if (from && distance(from, point) < 1e-6) return;

    let doc = state.doc;
    let id = node?.id ?? null;
    if (id === null) {
      // A new layer, in the frame the path started over.
      const created = addLayer(doc, 'VECTOR', containerAt(doc, state.pageId, from ?? point));
      doc = created.doc;
      id = created.id;
    }
    const built = this.extend(doc, id, { kind: 'point', world: point });
    if (built) this.beginAdd({ ...built, closing: false, label: node ? 'Add point' : 'Create vector', pressWorld: point, startScreen });
  }

  /**
   * Adds a segment from where the pen is to `to` (an existing point, or a new
   * one at a page position) in the vector `id` of `doc`.
   */
  private extend(
    doc: Document,
    id: NodeId,
    to: { kind: 'vertex'; index: number } | { kind: 'point'; world: Point },
  ): { base: Document; id: NodeId; network: VectorNetwork; vertex: number; segment: number } | null {
    const node = doc.nodes[id];
    if (!isVector(node) || !this.from) return null;
    const toLocal = invert(getWorldMatrix(doc, id));
    let network = node.network;
    let start: number;
    if (this.from.kind === 'vertex') start = this.from.index;
    else {
      const added = addVertex(network, applyToPoint(toLocal, this.from.world));
      network = added.network;
      start = added.index;
    }
    let end: number;
    if (to.kind === 'vertex') end = to.index;
    else {
      const added = addVertex(network, applyToPoint(toLocal, to.world));
      network = added.network;
      end = added.index;
    }
    const tangentStart = this.tangent ? applyToVector(toLocal, this.tangent) : { x: 0, y: 0 };
    const joined = addSegment(network, start, end, tangentStart);
    if (joined.index < 0) return null;
    return { base: doc, id, network: joined.network, vertex: end, segment: joined.index };
  }

  private beginAdd(add: Omit<Extract<VectorMode, { kind: 'pen-add' }>, 'kind'>): void {
    const state = this.state;
    state.beginGesture();
    this.mode = { kind: 'pen-add', ...add };
    this.tangent = null;
    state.updateGesture(() => setNetwork(add.base, add.id, add.network), [add.id]);
  }

  /** Dragging after placing a point pulls a handle out of it: the curve arrives against the drag and the next one leaves along it. */
  private penDrag(mode: Extract<VectorMode, { kind: 'pen-add' }>, e: PointerInput): void {
    const world = this.toWorld(e);
    const dragged = distance(e, mode.startScreen) > DRAG_THRESHOLD_PX;
    let pull = dragged ? sub(world, mode.pressWorld) : null;
    if (pull && e.shiftKey) pull = snapAngle({ x: 0, y: 0 }, pull, 45);
    let network = mode.network;
    if (pull && mode.segment >= 0) {
      const local = applyToVector(invert(getWorldMatrix(mode.base, mode.id)), pull);
      network = setTangent(network, { segment: mode.segment, end: 'end' }, negate(local));
    }
    this.tangent = pull;
    this.preview = pull ? { from: mode.pressWorld, control: null, to: add(mode.pressWorld, pull) } : null;
    this.state.updateGesture(() => setNetwork(mode.base, mode.id, network), [mode.id]);
    this.host.requestRender();
  }

  // ----------------------------------------------------------------- pencil

  /** Starts a stroke. Every stroke is a layer of its own, in the frame it starts over, with round ends and corners like a pencil line. */
  private pencilDown(e: PointerInput): void {
    const state = this.state;
    const world = this.toWorld(e);
    state.beginGesture();
    const created = addLayer(state.doc, 'VECTOR', containerAt(state.doc, state.pageId, world), { strokeCap: 'ROUND', strokeJoin: 'ROUND' });
    this.mode = { kind: 'pencil', base: created.doc, id: created.id, points: [world], lastScreen: { x: e.x, y: e.y }, pressures: [e.pressure ?? 0.5] };
  }

  /** The stroke so far in the coordinates of the layer it is drawn into. */
  private strokeLocal(mode: Extract<VectorMode, { kind: 'pencil' }>): Point[] {
    const toLocal = invert(getWorldMatrix(mode.base, mode.id));
    return mode.points.map((p) => applyToPoint(toLocal, p));
  }

  // ---------------------------------------------------------- editing points

  /** The selected points of every edited layer inside a page-space test. */
  private pointsInside(test: (p: Point) => boolean): PointPart[] {
    const doc = this.state.doc;
    return this.editedLayers(doc).map((node) => {
      const matrix = getWorldMatrix(doc, node.id);
      const vertices: number[] = [];
      node.network.vertices.forEach((vertex, index) => {
        if (test(applyToPoint(matrix, vertex))) vertices.push(index);
      });
      return { id: node.id, vertices };
    });
  }

  private editDown(e: PointerInput): void {
    const state = this.state;
    const edit = state.vectorEdit;
    const layers = this.editedLayers();
    if (!edit || layers.length === 0) return;
    const parts = editParts(edit);
    const world = this.toWorld(e);
    const startScreen = { x: e.x, y: e.y };

    for (const node of layers) {
      const handle = this.handleAt(node, getWorldMatrix(state.doc, node.id), world, parts.find((p) => p.id === node.id)?.vertices ?? []);
      if (handle) {
        state.beginGesture();
        this.mode = { kind: 'handle', id: node.id, base: state.doc, ref: handle, mirroring: mirroringAt(node.network, handleVertex(node.network, handle)) };
        return;
      }
    }

    const hit = this.pointAt(world);
    if (!hit) {
      const boxHandle = this.boxHandleAt(world);
      const bounds = boxHandle ? this.pointBox() : null;
      if (boxHandle && bounds) {
        this.mode = { kind: 'box', base: state.doc, parts, handle: boxHandle, bounds, startWorld: world, startScreen, dragging: false };
        return;
      }
    }
    if (hit !== null) {
      if (e.ctrlKey) {
        // Ctrl-drag pulls handles out of a point; Ctrl-click switches it between corner and smooth.
        this.select([{ id: hit.id, vertices: [hit.index] }]);
        this.mode = { kind: 'bend', id: hit.id, base: state.doc, vertex: hit.index, startScreen, dragging: false };
        return;
      }
      const only = [{ id: hit.id, vertices: [hit.index] }];
      const already = hasPoint(parts, hit);
      let onClick: PointPart[] | null = null;
      if (!already) this.select(e.shiftKey ? unionParts(parts, only) : only);
      else if (e.shiftKey) onClick = withoutPoint(parts, hit);
      else if (selectedPointCount(edit) > 1) onClick = only;
      this.mode = {
        kind: 'points',
        base: state.doc,
        parts: editParts(this.state.vectorEdit),
        grabbed: hit,
        startWorld: world,
        startScreen,
        dragging: false,
        onClick,
      };
      return;
    }

    let onSegment: { node: VectorNode; segment: number; t: number } | null = null;
    for (const node of layers) {
      const found = this.segmentAt(node, getWorldMatrix(state.doc, node.id), world);
      if (found) {
        onSegment = { node, segment: found.segment, t: found.t };
        break;
      }
    }
    if (onSegment && e.detail >= 2) {
      // Double-clicking a segment puts a point on it.
      const { node } = onSegment;
      const split = splitSegment(node.network, onSegment.segment, onSegment.t);
      state.apply('Add point', (doc) => setNetwork(doc, node.id, split.network));
      this.select([{ id: node.id, vertices: [split.vertex] }]);
      return;
    }
    if (onSegment) {
      // A segment is moved by its two ends.
      const segment = onSegment.node.network.segments[onSegment.segment];
      const ends = [{ id: onSegment.node.id, vertices: segment ? [...new Set([segment.start, segment.end])] : [] }];
      this.select(e.shiftKey ? unionParts(parts, ends) : ends);
      this.mode = { kind: 'points', base: state.doc, parts: editParts(this.state.vectorEdit), grabbed: null, startWorld: world, startScreen, dragging: false, onClick: null };
      return;
    }

    if (e.detail >= 2) {
      // Double-clicking away from the path finishes editing it.
      state.setVectorEdit(null);
      return;
    }
    if (!e.shiftKey) this.select([]);
    const baseSelection = e.shiftKey ? parts : [];
    if (e.altKey) {
      // Alt-drag draws a lasso instead of a box.
      this.mode = { kind: 'lasso', points: [world], baseSelection };
      return;
    }
    this.mode = { kind: 'marquee', startWorld: world, baseSelection };
  }

  private pointsDrag(mode: Extract<VectorMode, { kind: 'points' }>, e: PointerInput): void {
    const state = this.state;
    if (!mode.dragging) {
      if (distance(e, mode.startScreen) <= DRAG_THRESHOLD_PX || mode.parts.every((p) => p.vertices.length === 0)) return;
      state.beginGesture();
      mode.dragging = true;
    }
    const world = this.toWorld(e);
    let delta = sub(world, mode.startWorld);
    if (e.shiftKey) delta = Math.abs(delta.x) >= Math.abs(delta.y) ? { x: delta.x, y: 0 } : { x: 0, y: delta.y };
    const grabbedNode = mode.grabbed ? mode.base.nodes[mode.grabbed.id] : undefined;
    const grabbed = mode.grabbed && isVector(grabbedNode) ? grabbedNode.network.vertices[mode.grabbed.index] : undefined;
    this.snapShown = null;
    if (grabbed && isVector(grabbedNode) && !e.shiftKey) {
      // The point under the pointer is the one that lands on whole pixels and snaps: to another point first, else to other layers.
      const before = applyToPoint(getWorldMatrix(mode.base, grabbedNode.id), grabbed);
      const target = add(before, delta);
      const onPoint = state.snapping && !e.ctrlKey ? nearestPoint(mode.base, this.snapLayers(mode.base), mode.parts, target, this.tolerance(POINT_HIT_PX)) : null;
      if (onPoint) {
        this.snapShown = onPoint;
        delta = sub(onPoint, before);
      } else {
        const ids = new Set(mode.parts.map((p) => p.id));
        const after = this.host.snapPoint(target, mode.base, grabbedNode.parentId, ids, true);
        delta = sub(after, before);
      }
    } else if (state.pixelSnap) delta = { x: Math.round(delta.x), y: Math.round(delta.y) };
    state.updateGesture(() => movePoints(mode.base, mode.parts, delta.x, delta.y));
  }

  /** Scales the selected points by a side or corner of the box round them, or rotates them about its centre. */
  private boxDrag(mode: Extract<VectorMode, { kind: 'box' }>, e: PointerInput): void {
    const state = this.state;
    if (!mode.dragging) {
      if (distance(e, mode.startScreen) <= DRAG_THRESHOLD_PX) return;
      state.beginGesture();
      mode.dragging = true;
    }
    const world = this.toWorld(e);
    const b = mode.bounds;
    const centre = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
    let matrix: Matrix;
    if (mode.handle === 'rotate') {
      let angle = ((Math.atan2(world.y - centre.y, world.x - centre.x) - Math.atan2(mode.startWorld.y - centre.y, mode.startWorld.x - centre.x)) * 180) / Math.PI;
      if (e.shiftKey) angle = Math.round(angle / 15) * 15;
      matrix = rotateAbout(centre, angle);
    } else {
      const [hx, hy] = BOX_SIDES[mode.handle];
      const delta = sub(world, mode.startWorld);
      const factor = (side: number, start: number, size: number, centreAt: number, moved: number): { scale: number; anchor: number } => {
        if (side === 0 || size <= 1e-9) return { scale: 1, anchor: centreAt };
        const edge = side > 0 ? start + size : start;
        const anchor = e.altKey ? centreAt : side > 0 ? start : start + size;
        return { scale: (edge + moved - anchor) / (edge - anchor), anchor };
      };
      const fx = factor(hx, b.x, b.width, centre.x, delta.x);
      const fy = factor(hy, b.y, b.height, centre.y, delta.y);
      let sx = fx.scale;
      let sy = fy.scale;
      if (e.shiftKey) {
        // Shift keeps the proportions: a side scales both ways, a corner by the larger of its two.
        const s = hx !== 0 && hy !== 0 ? Math.max(Math.abs(sx), Math.abs(sy)) : Math.abs(hx !== 0 ? sx : sy);
        sx = hx !== 0 ? Math.sign(sx || 1) * s : s;
        sy = hy !== 0 ? Math.sign(sy || 1) * s : s;
      }
      matrix = scaleAbout({ x: fx.anchor, y: fy.anchor }, sx, sy);
    }
    state.updateGesture(() => transformPoints(mode.base, mode.parts, matrix));
  }

  private bendDrag(mode: Extract<VectorMode, { kind: 'bend' }>, e: PointerInput): void {
    const state = this.state;
    if (!mode.dragging) {
      if (distance(e, mode.startScreen) <= DRAG_THRESHOLD_PX) return;
      state.beginGesture();
      mode.dragging = true;
    }
    const node = mode.base.nodes[mode.id] as VectorNode;
    const handles = handlesOf(node.network, mode.vertex);
    const last = handles[handles.length - 1];
    const at = node.network.vertices[mode.vertex];
    if (!last || !at) return;
    let pull = sub(applyToPoint(invert(getWorldMatrix(mode.base, mode.id)), this.toWorld(e)), at);
    if (e.shiftKey) pull = snapAngle({ x: 0, y: 0 }, pull, 45);
    // The drag is the direction the path leaves in. An end point has only the handle it arrives by, which points the other way.
    const next = handles.length === 1 ? setTangent(node.network, last, negate(pull)) : setTangent(node.network, last, pull, 'ANGLE_AND_LENGTH');
    state.updateGesture(() => setNetwork(mode.base, mode.id, next));
  }
}
