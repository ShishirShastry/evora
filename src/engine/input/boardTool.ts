import {
  addBoardItem,
  addConnector,
  addConnectorLabel,
  addNextItem,
  addStamp,
  BOARD_COLORS,
  BOARD_SIDES,
  boardTextOf,
  connectableAt,
  connectorEnds,
  connectorLabelOf,
  connectorPoints,
  connectorProps,
  containerAt,
  distance,
  getWorldBounds,
  isBoardItem,
  isConnector,
  isLayer,
  isNote,
  pageKindById,
  placeConnector,
  rectFromPoints,
  SHAPE_SIZE,
  sidePoint,
  STICKY_SIZE,
  type BoardSide,
  type Document,
  type EndSpec,
  type NodeId,
  type NoteItem,
  type Point,
} from '../../core';
import { boardSettings } from '../../state/boardSettings';
import type { EditorStore } from '../../state/editorStore';
import { screenToWorld, worldToScreen, type Viewport } from '../viewport';
import type { PointerInput } from './controller';

/** How far outside a layer's edge the dots connectors are pulled from sit, in screen pixels. */
const DOT_OFFSET = 18;
const DOT_REACH = 9;
/** A layer smaller than this on the screen has no dots: they would hide it. */
const DOT_MIN_SIZE = 36;
/** How close to the middle of a side a connector is dropped to be fastened to that very side. */
const SIDE_REACH = 14;
const END_REACH = 8;
const DRAG_THRESHOLD = 3;
const HIT_TOLERANCE = 6;

export interface ConnectDot {
  side: BoardSide;
  screen: Point;
}

/** What the overlay draws for the whiteboard tools. */
export interface BoardOverlay {
  dots: { points: ConnectDot[]; hot: BoardSide | null } | null;
  /** The places on the layer under a connector's end that it can be fastened to, on the screen. */
  sides: { points: ConnectDot[]; hot: BoardSide | null } | null;
}

type Mode =
  | { kind: 'item'; item: NoteItem; start: PointerInput }
  | { kind: 'stamp' }
  | { kind: 'dot'; id: NodeId; side: BoardSide; start: PointerInput }
  | { kind: 'connect'; id: NodeId; base: Document; fixed: EndSpec; moving: 'start' | 'end'; label: string };

export interface BoardToolHost {
  requestRender(): void;
  setCursor(cursor: string): void;
  /** Puts a page-space point on whole pixels, when that is on. */
  whole(point: Point): Point;
}

/** The dots round a selected layer of a whiteboard, or null when it has none. */
export function connectDots(doc: Document, pageId: NodeId, selection: readonly NodeId[], viewport: Viewport): { id: NodeId; points: ConnectDot[] } | null {
  const id = selection.length === 1 ? (selection[0] as NodeId) : null;
  const node = id ? doc.nodes[id] : undefined;
  if (!id || !isLayer(node) || node.locked || isConnector(node) || (isBoardItem(node) && !isNote(node)) || pageKindById(doc, pageId) !== 'WHITEBOARD') return null;
  if (Math.min(node.width, node.height) * viewport.zoom < DOT_MIN_SIZE) return null;
  const box = getWorldBounds(doc, id);
  const center = worldToScreen(viewport, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  const points = BOARD_SIDES.map((side) => {
    const at = worldToScreen(viewport, sidePoint(doc, id, side));
    const length = distance(center, at) || 1;
    return { side, screen: { x: at.x + ((at.x - center.x) / length) * DOT_OFFSET, y: at.y + ((at.y - center.y) / length) * DOT_OFFSET } };
  });
  return { id, points };
}

/**
 * The whiteboard's own tools: sticky notes, shapes with text, stamps, and connectors,
 * with the dots round a selected layer that connectors are pulled from. The
 * interaction controller hands it the pointer when it `takes` it, and like the
 * controller it changes the document only through the store.
 */
export class BoardTool {
  private mode: Mode | null = null;
  private hotDot: BoardSide | null = null;
  /** The layer a connector would be fastened to where the pointer is. */
  private target: { id: NodeId; side: BoardSide | null } | null = null;

  constructor(
    private readonly store: EditorStore,
    private readonly host: BoardToolHost,
  ) {}

  private get state() {
    return this.store.getState();
  }

  get isBusy(): boolean {
    return this.mode !== null;
  }

  private get drawing(): boolean {
    const { tool } = this.state;
    return tool === 'sticky' || tool === 'boardShape' || tool === 'connector' || tool === 'stamp';
  }

  private toWorld(p: Point): Point {
    return screenToWorld(this.state.viewport, p);
  }

  private dotAt(e: PointerInput): { id: NodeId; side: BoardSide } | null {
    const { doc, pageId, selection, viewport, tool, rightTab, readOnly } = this.state;
    if (tool !== 'move' || rightTab !== 'design' || readOnly) return null;
    const dots = connectDots(doc, pageId, selection, viewport);
    const dot = dots?.points.find((each) => distance(each.screen, e) <= DOT_REACH);
    return dots && dot ? { id: dots.id, side: dot.side } : null;
  }

  /** The end of the selected connector under the pointer. */
  private endAt(e: PointerInput): { id: NodeId; moving: 'start' | 'end' } | null {
    const { doc, selection, viewport, tool, rightTab, readOnly } = this.state;
    const id = selection.length === 1 ? (selection[0] as NodeId) : null;
    if (!id || tool !== 'move' || rightTab === 'inspect' || readOnly) return null;
    const node = doc.nodes[id];
    if (!isConnector(node) || node.locked || node.sourceId !== null) return null;
    const points = connectorPoints(doc, id);
    if (!points) return null;
    const [start, end] = points.map((p) => distance(worldToScreen(viewport, p), e)) as [number, number];
    if (Math.min(start, end) > END_REACH) return null;
    return { id, moving: start < end ? 'start' : 'end' };
  }

  /** Whether a press here is for a whiteboard tool. */
  takes(e: PointerInput): boolean {
    return this.drawing || this.dotAt(e) !== null || this.endAt(e) !== null;
  }

  pointerDown(e: PointerInput): void {
    const state = this.state;
    if (state.readOnly) return;
    state.setHovered(null);
    if (state.tool === 'sticky') {
      this.mode = { kind: 'item', item: { type: 'STICKY' }, start: e };
      return;
    }
    if (state.tool === 'stamp') {
      this.mode = { kind: 'stamp' };
      return;
    }
    if (state.tool === 'boardShape') {
      this.mode = { kind: 'item', item: { type: 'SHAPE', shape: boardSettings.getState().shape }, start: e };
      return;
    }
    if (state.tool === 'connector') {
      this.aim(this.toWorld(e), null);
      this.beginConnector(this.endHere(this.toWorld(e)));
      return;
    }
    const dot = this.dotAt(e);
    if (dot) {
      this.mode = { kind: 'dot', ...dot, start: e };
      return;
    }
    const grabbed = this.endAt(e);
    const ends = grabbed ? connectorEnds(state.doc, grabbed.id) : null;
    if (!grabbed || !ends) return;
    state.beginGesture();
    this.mode = { kind: 'connect', id: grabbed.id, base: state.doc, fixed: grabbed.moving === 'start' ? ends[1] : ends[0], moving: grabbed.moving, label: 'Move connector' };
  }

  /** Looks for a layer to fasten to at a point. */
  private aim(world: Point, connectorId: NodeId | null): void {
    const { doc, pageId, viewport } = this.state;
    const id = connectableAt(doc, pageId, world, HIT_TOLERANCE / viewport.zoom, connectorId);
    let side: BoardSide | null = null;
    if (id) {
      let nearest = SIDE_REACH / viewport.zoom;
      for (const each of BOARD_SIDES) {
        const away = distance(sidePoint(doc, id, each), world);
        if (away <= nearest) {
          nearest = away;
          side = each;
        }
      }
    }
    this.target = id ? { id, side } : null;
    this.state.setHovered(id);
  }

  /** The end a connector gets where `aim` last looked: the layer there, or the point itself. */
  private endHere(world: Point): EndSpec {
    return this.target ? { nodeId: this.target.id, side: this.target.side ?? 'AUTO' } : this.host.whole(world);
  }

  private beginConnector(from: EndSpec): void {
    const state = this.state;
    state.beginGesture();
    // Connectors lie on the page itself, over whatever they join.
    const at = 'nodeId' in from ? sidePoint(state.doc, from.nodeId, from.side === 'AUTO' ? 'RIGHT' : from.side) : from;
    const made = addConnector(state.doc, state.pageId, from, at, connectorProps(boardSettings.getState().route));
    this.mode = { kind: 'connect', id: made.id, base: made.doc, fixed: from, moving: 'end', label: 'Create connector' };
  }

  pointerMove(e: PointerInput): void {
    const mode = this.mode;
    if (!mode) return;
    if (mode.kind === 'dot') {
      if (distance(e, mode.start) <= DRAG_THRESHOLD) return;
      this.beginConnector({ nodeId: mode.id, side: mode.side });
      this.pointerMove(e);
      return;
    }
    if (mode.kind === 'connect') {
      const world = this.toWorld(e);
      this.aim(world, mode.id);
      // Dropped back on the layer it starts from it would have nowhere to go: there the end is loose.
      if (this.target && 'nodeId' in mode.fixed && this.target.id === mode.fixed.nodeId) {
        this.target = null;
        this.state.setHovered(null);
      }
      const end = this.endHere(world);
      const [from, to] = mode.moving === 'end' ? [mode.fixed, end] : [end, mode.fixed];
      this.state.updateGesture(() => placeConnector(mode.base, mode.id, from, to), [mode.id]);
    }
    this.host.requestRender();
  }

  pointerUp(e: PointerInput): void {
    const mode = this.mode;
    this.mode = null;
    this.target = null;
    if (!mode) return;
    const state = this.state;
    if (mode.kind === 'stamp') {
      this.stamp(e);
      return;
    }
    if (mode.kind === 'item') {
      this.createItem(mode, e);
    } else if (mode.kind === 'dot') {
      this.createNext(mode.id, mode.side);
    } else {
      const ends = connectorEnds(state.doc, mode.id);
      const points = ends ? connectorPoints(state.doc, mode.id) : null;
      // A press without a drag makes no connector.
      if (!points || distance(points[0], points[1]) * state.viewport.zoom < DRAG_THRESHOLD) state.cancelGesture();
      else state.commitGesture(mode.label);
      state.setTool('move');
    }
    state.setHovered(null);
    this.host.setCursor('default');
    this.host.requestRender();
  }

  /** Makes a sticky note or shape where the pointer was pressed, or as big as was dragged, and starts writing in it. */
  private createItem(mode: Extract<Mode, { kind: 'item' }>, e: PointerInput): void {
    const { item, start } = mode;
    const from = this.host.whole(this.toWorld(start));
    const dragged = rectFromPoints(from, this.host.whole(this.toWorld(e)));
    const size = item.type === 'STICKY' ? { width: STICKY_SIZE, height: STICKY_SIZE } : SHAPE_SIZE;
    // A note is always its own size; a shape is as big as it is drawn.
    const asDrawn = item.type === 'SHAPE' && distance(e, start) > DRAG_THRESHOLD && dragged.width >= 20 && dragged.height >= 20;
    const rect = asDrawn ? dragged : { x: from.x - size.width / 2, y: from.y - size.height / 2, ...size };
    const { stickyColor, shapeColor, author } = boardSettings.getState();
    const look = BOARD_COLORS[item.type === 'STICKY' ? stickyColor : shapeColor] ?? BOARD_COLORS[0]!;
    const state = this.state;
    const made = addBoardItem(state.doc, containerAt(state.doc, state.pageId, from), item.type === 'STICKY' && author ? { type: 'STICKY', author } : item, rect, look);
    this.write(made.doc, made.id, made.textId);
  }

  /** Puts a stamp down. The tool stays in the hand for the next one, and nothing is selected, so that Escape or V is all that is needed after. */
  private stamp(e: PointerInput): void {
    const state = this.state;
    const at = this.toWorld(e);
    state.apply('Add stamp', (doc) => addStamp(doc, containerAt(doc, state.pageId, at), boardSettings.getState().stamp, this.host.whole(at)).doc, { select: [] });
    this.host.requestRender();
  }

  /** A click on a dot: another of the same, on that side, joined to this one. */
  private createNext(id: NodeId, side: BoardSide): void {
    const state = this.state;
    const made = addNextItem(state.doc, state.pageId, id, side, boardSettings.getState().route, boardSettings.getState().author);
    if (made) this.write(made.doc, made.id, made.textId);
  }

  /** Shows a new item and opens its text; the gesture stays open until the writing ends, so both are one step to undo. */
  private write(doc: Document, id: NodeId, textId: NodeId): void {
    const state = this.state;
    state.beginGesture();
    state.updateGesture(() => doc, [id]);
    state.setTool('move');
    this.store.getState().setEditingText(textId);
  }

  /** Abandons what is being drawn. */
  cancel(): void {
    const mode = this.mode;
    this.mode = null;
    this.target = null;
    if (mode?.kind === 'connect') this.state.cancelGesture();
    this.state.setHovered(null);
    if (this.drawing) this.state.setTool('move');
  }

  /** Follows the pointer while nothing is pressed. Returns whether it is over something of a whiteboard tool. */
  hover(e: PointerInput): boolean {
    const dot = this.dotAt(e);
    if (this.hotDot !== (dot?.side ?? null)) {
      this.hotDot = dot?.side ?? null;
      this.host.requestRender();
    }
    if (this.state.tool === 'connector') {
      const before = this.target;
      this.aim(this.toWorld(e), null);
      if (before?.id !== this.target?.id || before?.side !== this.target?.side) this.host.requestRender();
      this.host.setCursor('crosshair');
      return true;
    }
    if (this.target) this.target = null;
    if (this.drawing) {
      this.state.setHovered(null);
      this.host.setCursor('crosshair');
      return true;
    }
    if (dot || this.endAt(e)) {
      this.state.setHovered(null);
      this.host.setCursor(dot ? 'pointer' : 'crosshair');
      return true;
    }
    return false;
  }

  /** The pointer left the canvas. */
  leave(): void {
    this.hotDot = null;
    if (!this.mode) this.target = null;
  }

  overlay(): BoardOverlay | null {
    const { doc, pageId, selection, viewport, tool, rightTab, readOnly, editingTextId } = this.state;
    const dots = tool === 'move' && rightTab === 'design' && !readOnly && editingTextId === null && this.mode === null ? connectDots(doc, pageId, selection, viewport) : null;
    const target = this.target && doc.nodes[this.target.id] ? this.target : null;
    if (!dots && !target) return null;
    return {
      dots: dots ? { points: dots.points, hot: this.hotDot } : null,
      sides: target ? { points: BOARD_SIDES.map((side) => ({ side, screen: worldToScreen(viewport, sidePoint(doc, target.id, side)) })), hot: target.side } : null,
    };
  }
}

/** Starts writing on a connector: in what is on it already, or in something new, near a point of the page or in the middle. */
export function editConnectorText(store: EditorStore, id: NodeId, near?: Point): boolean {
  const state = store.getState();
  const node = state.doc.nodes[id];
  if (!isConnector(node) || state.readOnly || node.locked || node.sourceId !== null) return false;
  const label = connectorLabelOf(state.doc, id);
  if (label) return editBoardText(store, label);
  const made = addConnectorLabel(state.doc, id, near);
  if (!made) return false;
  // The gesture stays open until the writing ends, so that making it and writing are one step to undo.
  state.beginGesture();
  state.updateGesture(() => made.doc, [made.id]);
  store.getState().setEditingText(made.textId);
  return true;
}

/** Starts writing in a sticky note or shape, or on a connector. Returns false for any other layer. */
export function editBoardText(store: EditorStore, id: NodeId): boolean {
  const state = store.getState();
  if (isConnector(state.doc.nodes[id])) return editConnectorText(store, id);
  const text = isBoardItem(state.doc.nodes[id]) ? boardTextOf(state.doc, id) : null;
  if (!text || state.readOnly) return false;
  state.setSelection([id]);
  store.getState().setEditingText(text.id);
  return true;
}
