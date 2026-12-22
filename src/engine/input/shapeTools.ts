import { applyToPoint, bucketTarget, cutLayers, cutLayersAt, distance, eraseAlong, fillTarget, getWorldMatrix, snapAngle, solidPaint, type BucketTarget, type Document, type NodeId, type Point } from '../../core';
import type { CutResult } from '../../core/ops/cutting';
import type { EditorStore } from '../../state/editorStore';
import { vectorToolSettings } from '../../state/vectorToolSettings';
import { screenToWorld } from '../viewport';
import { rgbToCss } from '../render/paint';
import type { DrawOverlay } from '../render/drawOverlay';
import type { PointerInput } from './controller';

/** How near to a line, in screen pixels, a press with the Knife cuts it. */
const CUT_REACH_PX = 8;
/** A drag shorter than this, in screen pixels, is a press. */
const DRAG_PX = 3;

type Drag =
  | { kind: 'idle' }
  /** The Paint bucket: every area the pointer comes over is filled, as one step. */
  | { kind: 'fill'; remove: boolean; changed: boolean }
  /** The Eraser: the way it went, in page space. What it covers is rubbed out when it is let go. */
  | { kind: 'erase'; path: Point[] }
  /** The Knife: the line it cuts along, in page space. */
  | { kind: 'cut'; from: Point; to: Point; start: Point; moved: boolean };

/** The tools that change shapes that are there already: the Paint bucket, the Eraser and the Knife. */
export class ShapeTools {
  private drag: Drag = { kind: 'idle' };
  private pointer: Point | null = null;
  private target: { doc: Document; value: BucketTarget | null } | null = null;

  constructor(
    private readonly store: EditorStore,
    private readonly requestRender: () => void,
  ) {}

  private get state() {
    return this.store.getState();
  }

  /** Whether the tool in hand is one of these. */
  get active(): boolean {
    const { tool } = this.state;
    return tool === 'bucket' || tool === 'eraser' || tool === 'cut';
  }

  get isBusy(): boolean {
    return this.drag.kind !== 'idle';
  }

  /** True while a drag is changing the document. */
  get isTransforming(): boolean {
    return this.drag.kind === 'fill';
  }

  private world(e: Point): Point {
    return screenToWorld(this.state.viewport, e);
  }

  private under(world: Point): BucketTarget | null {
    const { doc, pageId, selection } = this.state;
    return bucketTarget(doc, pageId, selection, world);
  }

  hover(e: PointerInput): void {
    this.pointer = this.world(e);
    if (this.state.tool === 'bucket') this.target = { doc: this.state.doc, value: this.under(this.pointer) };
    this.requestRender();
  }

  leave(): void {
    this.pointer = null;
    this.target = null;
    this.requestRender();
  }

  pointerDown(e: PointerInput): void {
    const world = this.world(e);
    this.pointer = world;
    if (this.state.readOnly) return;
    switch (this.state.tool) {
      case 'bucket':
        this.drag = { kind: 'fill', remove: e.altKey, changed: false };
        this.state.beginGesture();
        this.fill(world);
        break;
      case 'eraser':
        this.drag = { kind: 'erase', path: [world] };
        break;
      case 'cut':
        this.drag = { kind: 'cut', from: world, to: world, start: { x: e.x, y: e.y }, moved: false };
        break;
    }
    this.requestRender();
  }

  pointerMove(e: PointerInput): void {
    const world = this.world(e);
    this.pointer = world;
    const { drag } = this;
    if (drag.kind === 'fill') this.fill(world);
    else if (drag.kind === 'erase') {
      const last = drag.path[drag.path.length - 1] as Point;
      if (distance(last, world) * this.state.viewport.zoom >= 1) drag.path.push(world);
    } else if (drag.kind === 'cut') {
      if (distance(drag.start, e) > DRAG_PX) drag.moved = true;
      drag.to = e.shiftKey ? snapAngle(drag.from, world, 45) : world;
    }
    this.requestRender();
  }

  pointerUp(): void {
    const { drag } = this;
    this.drag = { kind: 'idle' };
    const { pageId, viewport } = this.state;
    if (drag.kind === 'fill') {
      if (drag.changed) this.state.commitGesture(drag.remove ? 'Remove fill' : 'Paint bucket');
      else this.state.cancelGesture();
      if (this.pointer) this.target = { doc: this.state.doc, value: this.under(this.pointer) };
    } else if (drag.kind === 'erase') {
      this.change('Erase', (doc, selection) => eraseAlong(doc, pageId, selection, drag.path, vectorToolSettings().eraserWidth));
    } else if (drag.kind === 'cut') {
      this.change('Cut', (doc, selection) => (drag.moved ? cutLayers(doc, pageId, selection, drag.from, drag.to) : cutLayersAt(doc, pageId, selection, drag.from, CUT_REACH_PX / viewport.zoom)));
    }
    this.requestRender();
  }

  /** Abandons the drag in progress. Returns whether there was one. */
  cancel(): boolean {
    if (this.drag.kind === 'idle') return false;
    if (this.drag.kind === 'fill') this.state.cancelGesture();
    this.drag = { kind: 'idle' };
    this.requestRender();
    return true;
  }

  private fill(world: Point): void {
    const { drag } = this;
    if (drag.kind !== 'fill') return;
    const { doc } = this.state;
    const target = this.under(world);
    this.target = { doc, value: target };
    if (!target) return;
    const next = fillTarget(doc, target, drag.remove ? null : solidPaint(vectorToolSettings().bucketColor));
    if (next === doc) return;
    drag.changed = true;
    this.state.updateGesture(() => next);
  }

  /** Makes one undo step of what a tool does. Pieces of what was selected are selected in its place. */
  private change(label: string, make: (doc: Document, selection: readonly NodeId[]) => CutResult | null): void {
    const { doc, selection } = this.state;
    const result = make(doc, selection);
    if (!result) return;
    const chosen = selection.some((id) => result.ids.includes(id) || !result.doc.nodes[id]);
    const select = chosen ? [...new Set([...selection.filter((id) => result.doc.nodes[id]), ...result.ids])] : [...selection];
    this.state.apply(label, () => result.doc, { select });
  }

  /** What the canvas shows for the tool in hand, or null. */
  overlay(): DrawOverlay | null {
    const base: DrawOverlay = { regions: null, subtract: false, lasso: null };
    const { tool, doc } = this.state;
    const { drag } = this;
    if (tool === 'bucket') {
      const found = this.target?.doc === doc || drag.kind === 'fill' ? this.target?.value : null;
      if (!found || !doc.nodes[found.id]) return null;
      const matrix = getWorldMatrix(doc, found.id);
      return { ...base, area: { polygons: found.polygons.map((polygon) => polygon.map((p) => applyToPoint(matrix, p))), color: rgbToCss(vectorToolSettings().bucketColor, 0.45) } };
    }
    if (tool === 'eraser') {
      if (!this.pointer) return null;
      return { ...base, eraser: { path: drag.kind === 'erase' ? drag.path : [], at: this.pointer, width: vectorToolSettings().eraserWidth } };
    }
    if (tool === 'cut' && drag.kind === 'cut' && drag.moved) return { ...base, cut: { from: drag.from, to: drag.to } };
    return null;
  }
}
