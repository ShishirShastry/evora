import { applyToPoint, getWorldMatrix, invert, type Document, type NodeId, type Point } from '../../core';
import { applyShapeBuilder, regionAt, shapeBuilderSession, type ShapeBuilderSession } from '../../core/ops/shapeBuilder';
import { mapNetwork } from '../../core/vector/network';
import { flattenRuns } from '../../core/vector/widthProfile';
import type { EditorStore } from '../../state/editorStore';
import { screenToWorld } from '../viewport';
import type { PointerInput } from './controller';

/**
 * The Shape builder tool (Shift+M). With two or more overlapping shapes
 * selected, the region under the pointer is highlighted; a click merges it
 * into one shape, a drag merges every region it crosses, and Alt-click (or
 * Alt-drag) removes them. Each press is one undo step.
 */
export class ShapeBuilderTool {
  private session: { doc: Document; selection: readonly NodeId[]; value: ShapeBuilderSession | null } | null = null;
  private hovered = -1;
  private picked: number[] | null = null;
  private subtract = false;

  constructor(
    private readonly store: EditorStore,
    private readonly requestRender: () => void,
  ) {}

  private get state() {
    return this.store.getState();
  }

  /** The session for the current selection, worked out once per document and selection. */
  current(): ShapeBuilderSession | null {
    const { doc, selection } = this.state;
    if (!this.session || this.session.doc !== doc || this.session.selection !== selection) {
      this.session = { doc, selection, value: shapeBuilderSession(doc, selection) };
      this.hovered = -1;
    }
    return this.session.value;
  }

  get isBusy(): boolean {
    return this.picked !== null;
  }

  private regionUnder(e: PointerInput): number {
    const session = this.current();
    if (!session) return -1;
    const world = screenToWorld(this.state.viewport, e);
    return regionAt(session, applyToPoint(invert(getWorldMatrix(this.state.doc, session.parentId)), world));
  }

  hover(e: PointerInput): void {
    const index = this.regionUnder(e);
    if (index !== this.hovered) {
      this.hovered = index;
      this.requestRender();
    }
  }

  pointerDown(e: PointerInput): void {
    const index = this.regionUnder(e);
    if (index < 0) return;
    this.picked = [index];
    this.subtract = e.altKey;
    this.requestRender();
  }

  pointerMove(e: PointerInput): void {
    if (!this.picked) {
      this.hover(e);
      return;
    }
    const index = this.regionUnder(e);
    if (index >= 0 && !this.picked.includes(index)) {
      this.picked.push(index);
      this.requestRender();
    }
  }

  pointerUp(): void {
    const picked = this.picked;
    this.picked = null;
    const session = this.current();
    if (!picked || !session) return;
    let selected: NodeId[] = [];
    this.state.apply(this.subtract ? 'Shape builder: remove' : 'Shape builder: merge', (doc) => {
      const result = applyShapeBuilder(doc, session, picked, this.subtract);
      selected = result?.ids ?? [];
      return result?.doc ?? doc;
    });
    // The result stays selected, so the next click works on the pieces that are left.
    const left = this.state.selection.filter((id) => this.state.doc.nodes[id]);
    this.state.setSelection([...new Set([...left, ...selected])]);
    this.hovered = -1;
    this.requestRender();
  }

  cancel(): boolean {
    if (!this.picked) return false;
    this.picked = null;
    this.requestRender();
    return true;
  }

  /** The regions to highlight, as page-space polygons: hovered or picked. */
  highlight(): { polygons: Point[][]; subtract: boolean } | null {
    const session = this.current();
    if (!session) return null;
    const indices = this.picked ?? (this.hovered >= 0 ? [this.hovered] : []);
    if (indices.length === 0) return null;
    const m = getWorldMatrix(this.state.doc, session.parentId);
    const polygons: Point[][] = [];
    for (const i of indices) {
      const region = session.regions[i];
      if (!region) continue;
      for (const run of flattenRuns(mapNetwork(region.network, (p) => applyToPoint(m, p)))) polygons.push(run.points);
    }
    return { polygons, subtract: this.picked ? this.subtract : false };
  }
}
