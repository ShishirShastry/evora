import { describe, expect, it } from 'vitest';
import {
  createDocument,
  createLayer,
  fitVectorNode,
  getPages,
  getWorldMatrix,
  applyToPoint,
  NetworkBuilder,
  networkGeometry,
  setNodes,
  transformVertices,
  pointsBounds,
  rotateAbout,
  scaleAbout,
  type Document,
  type NodeId,
  type VectorNetwork,
  type VectorNode,
  type Point,
} from './core';
import { freshKeys } from './core/order';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { POINT_BOX_PAD_PX } from './engine/input/vectorTool';
import { getCommand, runCommand, type AppActions, type Command } from './state/commands';
import { createEditorStore, editParts, type EditorStore } from './state/editorStore';

/** Figma's multi-edit: the points of several vector layers edited at once, with a box to scale and rotate them and snapping to points. */

const ptr = (x: number, y: number, mods: Partial<PointerInput> = {}): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1, ...mods });

const square = (size = 100): VectorNetwork => new NetworkBuilder().moveTo(0, 0).lineTo(size, 0).lineTo(size, size).lineTo(0, size).close().build();

function twoVectors(): { doc: Document; a: NodeId; b: NodeId } {
  let doc = createDocument('Multi');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const ids: NodeId[] = [];
  for (const [x, key] of [
    [100, freshKeys(1)[0]],
    [300, freshKeys(1)[0]],
  ] as const) {
    const network = square();
    const bounds = networkGeometry(network).bounds ?? { width: 0, height: 0 };
    const node = createLayer('VECTOR', pageId, key as string, { x, y: 100, width: bounds.width, height: bounds.height, network }) as VectorNode;
    doc = setNodes(doc, { [node.id]: fitVectorNode(node) });
    ids.push(node.id);
  }
  return { doc, a: ids[0] as NodeId, b: ids[1] as NodeId };
}

function editor(doc: Document): { store: EditorStore; controller: InteractionController; app: AppActions } {
  const store = createEditorStore(doc);
  store.getState().setCanvasSize({ width: 800, height: 600 });
  const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
  const app: AppActions = {
    cancelInteraction: () => controller.cancel(),
    openShortcuts: () => undefined,
    saveNow: () => undefined,
    saveAs: () => undefined,
    placeImage: () => undefined,
    goHome: () => undefined,
  };
  return { store, controller, app };
}

function pagePoints(doc: Document, id: NodeId): Point[] {
  const node = doc.nodes[id] as VectorNode;
  const m = getWorldMatrix(doc, id);
  return node.network.vertices.map((v) => {
    const p = applyToPoint(m, v);
    return { x: Math.round(p.x * 1000) / 1000, y: Math.round(p.y * 1000) / 1000 };
  });
}

function startMultiEdit(): ReturnType<typeof editor> & { a: NodeId; b: NodeId } {
  const { doc, a, b } = twoVectors();
  const env = editor(doc);
  env.store.getState().setSelection([a, b]);
  expect(runCommand(getCommand('object.editText') as Command, env)).toBe(true);
  return { ...env, a, b };
}

function drag(controller: InteractionController, from: Point, to: Point, mods: Partial<PointerInput> = {}): void {
  controller.pointerDown(ptr(from.x, from.y, mods));
  controller.pointerMove(ptr((from.x + to.x) / 2, (from.y + to.y) / 2, mods));
  controller.pointerMove(ptr(to.x, to.y, mods));
  controller.pointerUp(ptr(to.x, to.y, mods));
}

describe('multi-edit of vector points', () => {
  it('Enter with several vectors selected edits all their points', () => {
    const { store, a, b } = startMultiEdit();
    const edit = store.getState().vectorEdit;
    expect(edit?.id).toBe(a);
    expect(edit?.others).toEqual([{ id: b, vertices: [] }]);
    expect([...store.getState().selection].sort()).toEqual([a, b].sort());
  });

  it('a marquee across both layers selects points in each', () => {
    const { store, controller, a, b } = startMultiEdit();
    // Round the right-hand side of the first square and the left-hand side of the second.
    drag(controller, { x: 180, y: 80 }, { x: 320, y: 220 });
    const parts = editParts(store.getState().vectorEdit);
    expect(parts.find((p) => p.id === a)?.vertices.sort()).toEqual([1, 2]);
    expect(parts.find((p) => p.id === b)?.vertices.sort()).toEqual([0, 3]);
  });

  it('a lasso (Alt-drag) selects across layers too', () => {
    const { store, controller, a, b } = startMultiEdit();
    controller.pointerDown(ptr(180, 80, { altKey: true }));
    for (const [x, y] of [
      [320, 80],
      [320, 120],
      [180, 120],
      [180, 81],
    ])
      controller.pointerMove(ptr(x as number, y as number, { altKey: true }));
    controller.pointerUp(ptr(180, 81, { altKey: true }));
    const parts = editParts(store.getState().vectorEdit);
    expect(parts.find((p) => p.id === a)?.vertices).toEqual([1]);
    expect(parts.find((p) => p.id === b)?.vertices).toEqual([0]);
  });

  it('Shift-clicking a point of the other layer adds it, and dragging moves both as one undo step', () => {
    const { store, controller, a, b } = startMultiEdit();
    controller.pointerDown(ptr(200, 100));
    controller.pointerUp(ptr(200, 100));
    controller.pointerDown(ptr(300, 200, { shiftKey: true }));
    controller.pointerUp(ptr(300, 200, { shiftKey: true }));
    expect(editParts(store.getState().vectorEdit)).toEqual([
      { id: a, vertices: [1] },
      { id: b, vertices: [3] },
    ]);
    const before = store.getState().doc;
    drag(controller, { x: 200, y: 100 }, { x: 210, y: 95 });
    const doc = store.getState().doc;
    expect(pagePoints(doc, a)[1]).toEqual({ x: 210, y: 95 });
    expect(pagePoints(doc, b)[3]).toEqual({ x: 310, y: 195 });
    expect(pagePoints(doc, a)[0]).toEqual({ x: 100, y: 100 });
    expect(store.getState().undoStack.map((e) => e.label)).toEqual(['Move points']);
    store.getState().undo();
    expect(pagePoints(store.getState().doc, a)).toEqual(pagePoints(before, a));
    expect(pagePoints(store.getState().doc, b)).toEqual(pagePoints(before, b));
  });

  it('arrow keys, Delete and Select all act on every edited layer', () => {
    const { store, app, a, b } = startMultiEdit();
    runCommand(getCommand('edit.selectAll') as Command, { store, app });
    expect(editParts(store.getState().vectorEdit).map((p) => p.vertices.length)).toEqual([4, 4]);
    store.getState().setVectorEdit({ id: a, vertices: [0], others: [{ id: b, vertices: [0] }] });
    runCommand(getCommand('edit.nudgeRight') as Command, { store, app });
    expect(pagePoints(store.getState().doc, a)[0]).toEqual({ x: 101, y: 100 });
    expect(pagePoints(store.getState().doc, b)[0]).toEqual({ x: 301, y: 100 });
    runCommand(getCommand('edit.delete') as Command, { store, app });
    const doc = store.getState().doc;
    expect((doc.nodes[a] as VectorNode).network.vertices).toHaveLength(3);
    expect((doc.nodes[b] as VectorNode).network.vertices).toHaveLength(3);
    expect(store.getState().vectorEdit?.others?.[0]?.id).toBe(b);
  });

  it('scales the selected points of both layers by the box round them', () => {
    const { store, controller, a, b } = startMultiEdit();
    runCommand(getCommand('edit.selectAll') as Command, { store, app: undefined as unknown as AppActions });
    expect(store.getState().vectorEdit?.others).toEqual([{ id: b, vertices: [0, 1, 2, 3] }]);
    expect(pointsBounds(store.getState().doc, editParts(store.getState().vectorEdit))).toEqual({ x: 100, y: 100, width: 300, height: 100 });
    // The bottom-right handle stands off the corner by the box's padding; dragging it 300 right doubles the width.
    const handle = { x: 400 + POINT_BOX_PAD_PX, y: 200 + POINT_BOX_PAD_PX };
    drag(controller, handle, { x: handle.x + 300, y: handle.y });
    const doc = store.getState().doc;
    expect(pagePoints(doc, a)[1]).toEqual({ x: 300, y: 100 });
    expect(pagePoints(doc, b)[2]).toEqual({ x: 700, y: 200 });
    expect(store.getState().undoStack.at(-1)?.label).toBe('Scale points');
  });

  it('rotates the selected points about the centre of the box', () => {
    const { store, controller, a, b } = startMultiEdit();
    store.getState().setVectorEdit({ id: a, vertices: [0, 1, 2, 3], others: [{ id: b, vertices: [] }] });
    // Outside the top-right corner: the rotation zone. A quarter turn clockwise about (150, 150).
    const start = { x: 200 + POINT_BOX_PAD_PX + 6, y: 100 - POINT_BOX_PAD_PX - 6 };
    const centre = { x: 150, y: 150 };
    const v = { x: start.x - centre.x, y: start.y - centre.y };
    const end = { x: centre.x - v.y, y: centre.y + v.x };
    controller.pointerDown(ptr(start.x, start.y));
    controller.pointerMove(ptr(start.x + 10, start.y + 10));
    controller.pointerMove(ptr(end.x, end.y));
    controller.pointerUp(ptr(end.x, end.y));
    const points = pagePoints(store.getState().doc, a);
    // The top-left corner goes to the top-right.
    expect(points[0]?.x).toBeCloseTo(200, 3);
    expect(points[0]?.y).toBeCloseTo(100, 3);
    expect(store.getState().undoStack.at(-1)?.label).toBe('Rotate points');
  });

  it('a dragged point snaps onto another point', () => {
    const { store, controller, a, b } = startMultiEdit();
    controller.pointerDown(ptr(200, 100));
    controller.pointerUp(ptr(200, 100));
    // Within a few pixels of the second square's top-left point.
    drag(controller, { x: 200, y: 100 }, { x: 297.4, y: 102.6 });
    expect(pagePoints(store.getState().doc, a)[1]).toEqual({ x: 300, y: 100 });
    expect(pagePoints(store.getState().doc, b)[0]).toEqual({ x: 300, y: 100 });
  });

  it('leaving point editing ends the multi-edit', () => {
    const { store, app } = startMultiEdit();
    runCommand(getCommand('object.editText') as Command, { store, app });
    expect(store.getState().vectorEdit).toBeNull();
  });
});

describe('point transforms', () => {
  it('turn the handles of the moved points with them', () => {
    const network: VectorNetwork = {
      vertices: [
        { x: 0, y: 0 },
        { x: 10, y: 0 },
      ],
      segments: [{ start: 0, end: 1, tangentStart: { x: 5, y: 0 }, tangentEnd: { x: -5, y: 0 } }],
    };
    const rotated = transformVertices(network, [1], rotateAbout({ x: 10, y: 0 }, 90));
    expect(rotated.vertices[1]).toEqual({ x: 10, y: 0 });
    expect(rotated.segments[0]?.tangentEnd.x).toBeCloseTo(0, 9);
    expect(rotated.segments[0]?.tangentEnd.y).toBeCloseTo(-5, 9);
    expect(rotated.segments[0]?.tangentStart).toEqual({ x: 5, y: 0 });
    const scaled = transformVertices(network, [0, 1], scaleAbout({ x: 0, y: 0 }, 2, 1));
    expect(scaled.vertices[1]).toEqual({ x: 20, y: 0 });
    expect(scaled.segments[0]?.tangentStart).toEqual({ x: 10, y: 0 });
  });
});
