import { describe, expect, it } from 'vitest';
import {
  addBoardItem,
  addConnector,
  BOARD_COLORS,
  boardFillOf,
  boardTextOf,
  bucketTarget,
  connectorPoints,
  connectorProps,
  copyNodes,
  createComponent,
  createDocument,
  createInstance,
  cutLayers,
  deleteNodes,
  detachInstances,
  duplicateNodes,
  duplicatePage,
  eraseAlong,
  facingSide,
  getChildIds,
  getDescendantIds,
  getPages,
  getWorldBounds,
  isBoardItem,
  isConnector,
  moveNodesBy,
  parseFile,
  pasteNodes,
  patchNode,
  routeNetwork,
  selectionTargetAt,
  serializeFile,
  setBoardColor,
  setBoardShape,
  sidePoint,
  STICKY_SIZE,
  toFile,
  validateDocument,
  type BoardSide,
  type ConnectorNode,
  type ConnectorRoute,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
  type Point,
  type Rect,
} from './core';
import { makeClock, type Register } from './collab/protocol';
import { diffForSync, documentFromRegisters, opsFromPatch, RegisterMap, registersFromDocument } from './collab/registers';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { boardCommandForKey } from './state/boardCommands';
import { boardSettings } from './state/boardSettings';
import { getCommand, runCommand, type AppActions, type Command } from './state/commands';
import { createEditorStore, type EditorStore } from './state/editorStore';

const YELLOW = BOARD_COLORS[0]!;
const WHITE = BOARD_COLORS[9]!;

interface Board {
  store: EditorStore;
  page: NodeId;
  a: NodeId;
  b: NodeId;
  wire: NodeId;
}

/** A whiteboard with a sticky note at (100, 100), a shape at (500, 120) and a connector from one to the other. */
function board(route: ConnectorRoute = 'ELBOW'): Board {
  const empty = createDocument('Board', 'WHITEBOARD');
  const page = getPages(empty)[0]!.id;
  const store = createEditorStore(empty);
  store.getState().setCanvasSize({ width: 1200, height: 800 });
  const ids = { a: '', b: '', wire: '' };
  store.getState().apply('Set up', (doc) => {
    const a = addBoardItem(doc, page, { type: 'STICKY' }, { x: 100, y: 100, width: STICKY_SIZE, height: STICKY_SIZE }, YELLOW);
    const b = addBoardItem(a.doc, page, { type: 'SHAPE', shape: 'RECTANGLE' }, { x: 500, y: 120, width: 180, height: 110 }, WHITE);
    const wire = addConnector(b.doc, page, { nodeId: a.id, side: 'AUTO' }, { nodeId: b.id, side: 'AUTO' }, connectorProps(route));
    Object.assign(ids, { a: a.id, b: b.id, wire: wire.id });
    return wire.doc;
  });
  return { store, page, ...ids };
}

const docOf = (it: { store: EditorStore }): Document => it.store.getState().doc;
const wireOf = (doc: Document, id: NodeId): ConnectorNode => doc.nodes[id] as ConnectorNode;
const connectorsOf = (doc: Document): ConnectorNode[] => Object.values(doc.nodes).filter(isConnector);

function expectAt(point: Point | undefined, expected: Point): void {
  expect(point?.x).toBeCloseTo(expected.x, 1);
  expect(point?.y).toBeCloseTo(expected.y, 1);
}

/** Checks that a connector starts and ends on the sides it should. */
function expectJoined(doc: Document, id: NodeId, start: [NodeId, BoardSide], end: [NodeId, BoardSide]): void {
  const points = connectorPoints(doc, id);
  expectAt(points?.[0], sidePoint(doc, ...start));
  expectAt(points?.[1], sidePoint(doc, ...end));
}

describe('the path of a connector', () => {
  const box = (x: number, y: number, width = 100, height = 60): Rect => ({ x, y, width, height });
  const at = (rect: Rect, side: BoardSide): Point => ({
    x: side === 'LEFT' ? rect.x : side === 'RIGHT' ? rect.x + rect.width : rect.x + rect.width / 2,
    y: side === 'TOP' ? rect.y : side === 'BOTTOM' ? rect.y + rect.height : rect.y + rect.height / 2,
  });
  const SIDES: BoardSide[] = ['TOP', 'RIGHT', 'BOTTOM', 'LEFT'];

  it('is one straight line between layers side by side', () => {
    const [p, q] = [box(0, 0), box(300, 0)];
    const path = routeNetwork('ELBOW', { point: at(p, 'RIGHT'), side: 'RIGHT', box: p }, { point: at(q, 'LEFT'), side: 'LEFT', box: q });
    expect(path.vertices).toEqual([{ x: 100, y: 30 }, { x: 300, y: 30 }]);
  });

  it('turns halfway between layers that are not level', () => {
    const [p, q] = [box(0, 0), box(300, 200)];
    const path = routeNetwork('ELBOW', { point: at(p, 'RIGHT'), side: 'RIGHT', box: p }, { point: at(q, 'LEFT'), side: 'LEFT', box: q });
    expect(path.vertices).toEqual([{ x: 100, y: 30 }, { x: 200, y: 30 }, { x: 200, y: 230 }, { x: 300, y: 230 }]);
  });

  it('runs level and upright, and round both layers, whatever sides it joins', () => {
    const p = box(0, 0);
    for (const q of [box(300, 0), box(300, 200), box(-300, 150), box(20, 200), box(10, -250), box(200, 80)]) {
      for (const from of SIDES) {
        for (const to of SIDES) {
          const { vertices } = routeNetwork('ELBOW', { point: at(p, from), side: from, box: p }, { point: at(q, to), side: to, box: q });
          expect(vertices[0]).toEqual(at(p, from));
          expect(vertices.at(-1)).toEqual(at(q, to));
          for (let i = 1; i < vertices.length; i++) {
            const [u, v] = [vertices[i - 1]!, vertices[i]!];
            expect(Math.min(Math.abs(u.x - v.x), Math.abs(u.y - v.y)), `${from} to ${to}`).toBeLessThan(0.01);
            for (const layer of [p, q]) {
              const through =
                Math.max(u.x, v.x) > layer.x + 1 && Math.min(u.x, v.x) < layer.x + layer.width - 1 && Math.max(u.y, v.y) > layer.y + 1 && Math.min(u.y, v.y) < layer.y + layer.height - 1;
              expect(through, `${from} to ${to} of ${JSON.stringify(q)}`).toBe(false);
            }
          }
        }
      }
    }
  });

  it('leaves by the side that faces the other layer', () => {
    const p = box(0, 0);
    expect(facingSide(p, box(300, 20))).toBe('RIGHT');
    expect(facingSide(p, box(-300, 20))).toBe('LEFT');
    expect(facingSide(p, box(20, 300))).toBe('BOTTOM');
    expect(facingSide(p, box(20, -300))).toBe('TOP');
  });
});

describe('connectors in a document', () => {
  it.each(['ELBOW', 'STRAIGHT', 'CURVED'] as const)('follows the layers it joins: %s', (route) => {
    const it = board(route);
    expectJoined(docOf(it), it.wire, [it.a, 'RIGHT'], [it.b, 'LEFT']);
    it.store.getState().apply('Move', (doc) => moveNodesBy(doc, [it.b], 40, 300));
    expectJoined(docOf(it), it.wire, [it.a, 'RIGHT'], [it.b, 'LEFT']);
    it.store.getState().apply('Move', (doc) => moveNodesBy(doc, [it.b], -450, 200));
    expectJoined(docOf(it), it.wire, [it.a, 'BOTTOM'], [it.b, 'TOP']);
    expect(validateDocument(docOf(it))).toEqual([]);
  });

  it('comes to rest: an edit elsewhere leaves it the very same', () => {
    const it = board();
    const before = wireOf(docOf(it), it.wire);
    it.store.getState().apply('Rename', (doc) => patchNode(doc, it.a, { name: 'Other' }));
    expect(wireOf(docOf(it), it.wire)).toBe(before);
  });

  it('stays where it was, loose, when a layer it joins is deleted, and is joined again by undo', () => {
    const it = board();
    const before = connectorPoints(docOf(it), it.wire)!;
    it.store.getState().apply('Delete', (doc) => deleteNodes(doc, [it.b]));
    const loose = wireOf(docOf(it), it.wire);
    expect(loose.connector.start?.nodeId).toBe(it.a);
    expect(loose.connector.end).toBeNull();
    expectAt(connectorPoints(docOf(it), it.wire)![1], before[1]);
    it.store.getState().undo();
    expect(wireOf(docOf(it), it.wire).connector.end?.nodeId).toBe(it.b);
    it.store.getState().apply('Move', (doc) => moveNodesBy(doc, [it.b], 0, 90));
    expectJoined(docOf(it), it.wire, [it.a, 'RIGHT'], [it.b, 'LEFT']);
  });

  it('joins the copies when it is copied with its layers, and is loose when copied alone', () => {
    const it = board();
    const together = duplicateNodes(docOf(it), [it.a, it.b, it.wire]);
    const copy = together.ids.map((id) => together.doc.nodes[id]).find(isConnector)!;
    expect(together.ids).toContain(copy.connector.start?.nodeId);
    expect(together.ids).toContain(copy.connector.end?.nodeId);
    const alone = duplicateNodes(docOf(it), [it.wire]);
    expect(wireOf(alone.doc, alone.ids[0]!).connector).toMatchObject({ start: null, end: null });

    const pasted = pasteNodes(docOf(it), copyNodes(docOf(it), [it.a, it.b, it.wire])!, { pageId: it.page });
    const wire = pasted.ids.map((id) => pasted.doc.nodes[id]).find(isConnector)!;
    expect(pasted.ids).toContain(wire.connector.start?.nodeId);

    const page = duplicatePage(docOf(it), it.page)!;
    const onPage = getChildIds(page.doc, page.id);
    const copied = onPage.map((id) => page.doc.nodes[id]).find(isConnector)!;
    expect(onPage).toContain(copied.connector.end?.nodeId);
  });

  it('joins the layers beside it in a component’s instance that is detached', () => {
    const it = board();
    const ids = { made: '' };
    it.store.getState().apply('Component', (doc) => {
      const component = createComponent(doc, [it.a, it.b, it.wire])!;
      const instance = createInstance(component.doc, component.id, { parentId: it.page, at: { x: 2000, y: 1000 } })!;
      ids.made = instance.id;
      return instance.doc;
    });
    it.store.getState().apply('Detach', (doc) => detachInstances(doc, [ids.made]));
    const inside = getDescendantIds(docOf(it), ids.made);
    const wire = inside.map((id) => docOf(it).nodes[id]).find(isConnector)!;
    expect(inside).toContain(wire.connector.start?.nodeId);
    expect(inside).toContain(wire.connector.end?.nodeId);
    expectJoined(docOf(it), wire.id, [wire.connector.start!.nodeId, 'RIGHT'], [wire.connector.end!.nodeId, 'LEFT']);
  });

  it('is left alone by the knife, the eraser and the paint bucket', () => {
    const it = board();
    const [from, to] = connectorPoints(docOf(it), it.wire)!;
    const middle = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
    const above = { x: middle.x, y: 20 };
    const below = { x: middle.x, y: 600 };
    expect(cutLayers(docOf(it), it.page, [it.wire], above, below)).toBeNull();
    expect(eraseAlong(docOf(it), it.page, [it.wire], [above, below], 20)).toBeNull();
    expect(bucketTarget(docOf(it), it.page, [it.wire], middle)).toBeNull();
  });

  it('is kept in a saved file, and what is damaged is dropped', () => {
    const it = board('CURVED');
    const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    const text = serializeFile(toFile(docOf(it), meta));
    const back = parseFile(JSON.parse(text)).file.document;
    expect(wireOf(back, it.wire).connector).toEqual(wireOf(docOf(it), it.wire).connector);
    expect((back.nodes[it.a] as FrameNode).board).toEqual({ type: 'STICKY' });
    const raw = JSON.parse(text) as { document: { nodes: Record<string, Record<string, unknown>> } };
    raw.document.nodes[it.wire]!.connector = 'x';
    raw.document.nodes[it.a]!.board = { type: 'HOLOGRAM' };
    const repaired = parseFile(raw).file.document;
    expect(isConnector(repaired.nodes[it.wire])).toBe(false);
    expect(isBoardItem(repaired.nodes[it.a])).toBe(false);
    expect(validateDocument(repaired)).toEqual([]);
  });
});

describe('sticky notes and shapes with text', () => {
  it('grows with what is written on it, and the connector follows', () => {
    const it = board();
    const text = boardTextOf(docOf(it), it.a)!.id;
    expect((docOf(it).nodes[it.a] as LayerNode).height).toBe(STICKY_SIZE);
    it.store.getState().apply('Type', (doc) => patchNode(doc, text, { characters: 'word '.repeat(120) }));
    expect((docOf(it).nodes[it.a] as LayerNode).height).toBeGreaterThan(STICKY_SIZE * 1.5);
    expectJoined(docOf(it), it.wire, [it.a, 'RIGHT'], [it.b, 'LEFT']);
  });

  it('changes colour and shape, keeping the text', () => {
    const it = board();
    const blue = BOARD_COLORS[5]!;
    it.store.getState().apply('Color', (doc) => setBoardColor(doc, [it.a, it.b], blue));
    expect(boardFillOf(docOf(it), it.a)).toEqual(blue.fill);
    expect(boardFillOf(docOf(it), it.b)).toEqual(blue.fill);
    it.store.getState().apply('Shape', (doc) => setBoardShape(doc, [it.a, it.b], 'DIAMOND'));
    expect((docOf(it).nodes[it.b] as FrameNode).board).toEqual({ type: 'SHAPE', shape: 'DIAMOND' });
    expect((docOf(it).nodes[it.a] as FrameNode).board).toEqual({ type: 'STICKY' });
    expect(boardFillOf(docOf(it), it.b)).toEqual(blue.fill);
    expect(getChildIds(docOf(it), it.b).map((id) => docOf(it).nodes[id]!.type)).toEqual(['POLYGON', 'TEXT']);
    expect((docOf(it).nodes[it.b] as LayerNode).name).toBe('Diamond');
  });

  it('is picked as one thing', () => {
    const it = board();
    const box = getWorldBounds(docOf(it), it.b);
    const middle = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    expect(selectionTargetAt(docOf(it), it.page, middle, [], { tolerance: 2 })).toBe(it.b);
    expect(selectionTargetAt(docOf(it), it.page, middle, [it.b], { tolerance: 2 })).toBe(it.b);
  });
});

describe('the whiteboard tools', () => {
  const ptr = (x: number, y: number, more: Partial<PointerInput> = {}): PointerInput => ({ x, y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1, ...more });

  function tools(it: Board) {
    const controller = new InteractionController(it.store, { requestRender: () => undefined, setCursor: () => undefined });
    const app: AppActions = {
      cancelInteraction: () => controller.cancel(),
      openShortcuts: () => undefined,
      saveNow: () => undefined,
      saveAs: () => undefined,
      placeImage: () => undefined,
      goHome: () => undefined,
    };
    it.store.getState().setViewport({ x: 0, y: 0, zoom: 1 });
    const drag = (from: Point, to: Point): void => {
      controller.pointerDown(ptr(from.x, from.y));
      controller.pointerMove(ptr((from.x + to.x) / 2, (from.y + to.y) / 2));
      controller.pointerMove(ptr(to.x, to.y));
      controller.pointerUp(ptr(to.x, to.y));
    };
    const click = (p: Point): void => {
      controller.pointerMove(ptr(p.x, p.y));
      controller.pointerDown(ptr(p.x, p.y));
      controller.pointerUp(ptr(p.x, p.y));
    };
    const key = (code: string): Command | undefined => boardCommandForKey({ code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }, it.store.getState());
    return { controller, app, drag, click, key };
  }

  it('has keys of its own on a whiteboard only', () => {
    const it = board();
    const { key, app } = tools(it);
    expect(key('KeyS')?.id).toBe('tool.sticky');
    expect(key('KeyX')?.id).toBe('tool.connector');
    expect(key('KeyV')).toBeUndefined();
    runCommand(key('KeyO')!, { store: it.store, app });
    expect(it.store.getState().tool).toBe('boardShape');
    expect(boardSettings.getState().shape).toBe('ELLIPSE');
    boardSettings.setState({ shape: 'RECTANGLE' });
    const design = createEditorStore(createDocument('Design'));
    expect(boardCommandForKey({ code: 'KeyS', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }, design.getState())).toBeUndefined();
    expect(getCommand('tool.sticky')?.enabled?.(design.getState())).toBe(false);
  });

  it('makes a sticky note with a click, ready to be written on', () => {
    const it = board();
    const { click } = tools(it);
    it.store.getState().setTool('sticky');
    click({ x: 400, y: 600 });
    const state = it.store.getState();
    const [made] = state.selection;
    expect(getWorldBounds(state.doc, made!)).toMatchObject({ x: 300, y: 500, width: 200, height: 200 });
    expect(state.editingTextId).toBe(boardTextOf(state.doc, made!)!.id);
    expect(state.tool).toBe('move');
  });

  it('draws a shape as big as it is dragged', () => {
    const it = board();
    const { drag } = tools(it);
    it.store.getState().setTool('boardShape');
    drag({ x: 300, y: 500 }, { x: 560, y: 640 });
    const state = it.store.getState();
    expect(getWorldBounds(state.doc, state.selection[0]!)).toMatchObject({ x: 300, y: 500, width: 260, height: 140 });
  });

  it('joins two layers by a drag from one to the other, and leaves an end loose on empty canvas', () => {
    const it = board();
    const { drag } = tools(it);
    it.store.getState().apply('Delete', (doc) => deleteNodes(doc, [it.wire]));
    it.store.getState().setTool('connector');
    drag({ x: 160, y: 160 }, { x: 560, y: 175 });
    let [wire] = connectorsOf(docOf(it));
    expect(wire?.connector).toMatchObject({ start: { nodeId: it.a, side: 'AUTO' }, end: { nodeId: it.b, side: 'AUTO' } });
    expect(it.store.getState().tool).toBe('move');
    it.store.getState().undo();
    expect(connectorsOf(docOf(it))).toEqual([]);

    it.store.getState().setTool('connector');
    drag({ x: 160, y: 160 }, { x: 160, y: 600 });
    [wire] = connectorsOf(docOf(it));
    expect(wire?.connector.end).toBeNull();
    expectAt(connectorPoints(docOf(it), wire!.id)![1], { x: 160, y: 600 });
    // A click alone makes none.
    it.store.getState().setTool('connector');
    drag({ x: 900, y: 600 }, { x: 900, y: 600 });
    expect(connectorsOf(docOf(it))).toHaveLength(1);
  });

  it('pulls a connector out of a dot, and makes the next note with a click on one', () => {
    const it = board();
    const { drag, click } = tools(it);
    it.store.getState().setSelection([it.a]);
    // The dot under the note.
    drag({ x: 200, y: 318 }, { x: 590, y: 229 });
    const made = connectorsOf(docOf(it)).find((each) => each.id !== it.wire)!;
    expect(made.connector).toMatchObject({ start: { nodeId: it.a, side: 'BOTTOM' }, end: { nodeId: it.b, side: 'BOTTOM' } });

    it.store.getState().setSelection([it.a]);
    click({ x: 200, y: 318 });
    const state = it.store.getState();
    const next = state.selection[0]!;
    expect((state.doc.nodes[next] as FrameNode).board).toEqual({ type: 'STICKY' });
    expect(getWorldBounds(state.doc, next)).toMatchObject({ x: 100, y: 380 });
    expect(state.editingTextId).toBe(boardTextOf(state.doc, next)!.id);
    expect(connectorsOf(state.doc).some((each) => each.connector.start?.nodeId === it.a && each.connector.end?.nodeId === next)).toBe(true);
  });

  it('puts a second next note beside the first, not on it', () => {
    const it = board();
    const { click } = tools(it);
    it.store.getState().setSelection([it.a]);
    click({ x: 200, y: 318 });
    it.store.getState().setEditingText(null);
    it.store.getState().commitGesture('Create');
    it.store.getState().setSelection([it.a]);
    click({ x: 200, y: 318 });
    expect(getWorldBounds(docOf(it), it.store.getState().selection[0]!)).toMatchObject({ x: 340, y: 380 });
  });

  it('moves an end of a selected connector to another layer', () => {
    const it = board();
    const { drag } = tools(it);
    let third = '';
    it.store.getState().apply('Third', (doc) => {
      const made = addBoardItem(doc, it.page, { type: 'STICKY' }, { x: 500, y: 450, width: 200, height: 200 }, YELLOW);
      third = made.id;
      return made.doc;
    });
    it.store.getState().setSelection([it.wire]);
    const end = connectorPoints(docOf(it), it.wire)![1];
    drag(end, { x: 540, y: 500 });
    expect(wireOf(docOf(it), it.wire).connector.end).toEqual({ nodeId: third, side: 'AUTO' });
  });

  it('gives up a connector being drawn on Escape', () => {
    const it = board();
    const { controller } = tools(it);
    const before = docOf(it);
    it.store.getState().setTool('connector');
    controller.pointerDown(ptr(160, 160));
    controller.pointerMove(ptr(400, 500));
    expect(controller.cancel()).toBe(true);
    expect(docOf(it)).toBe(before);
    expect(it.store.getState().gesture).toBeNull();
  });

  it('writes in a note on a double-click', () => {
    const it = board();
    const { controller } = tools(it);
    controller.pointerDown(ptr(590, 175, { detail: 2 }));
    controller.pointerUp(ptr(590, 175, { detail: 2 }));
    expect(it.store.getState().editingTextId).toBe(boardTextOf(docOf(it), it.b)!.id);
  });

  it('puts its tools down on a page that is no whiteboard', () => {
    const it = board();
    const design = createDocument('D');
    const page = getPages(design)[0]!;
    it.store.getState().apply('Page', (doc) => ({ ...doc, nodes: { ...doc.nodes, [page.id]: { ...page, order: 'z' } } }));
    it.store.getState().setTool('sticky');
    it.store.getState().setPage(page.id);
    expect(it.store.getState().tool).toBe('move');
  });
});

describe('a whiteboard shared by several people', () => {
  it('ends up the same for both when one moves a layer while the other joins it', () => {
    const it = board();
    const start = docOf(it);
    const ada = createEditorStore(start);
    const ben = createEditorStore(start);
    ada.getState().apply('Move', (doc) => moveNodesBy(doc, [it.b], 0, 300));
    ben.getState().apply('Join', (doc) => addConnector(doc, it.page, { nodeId: it.b, side: 'BOTTOM' }, { nodeId: it.a, side: 'BOTTOM' }, connectorProps('STRAIGHT')).doc);
    // What each did, as it is sent, reaches both in the same shared copy.
    const sent = (from: EditorStore, clientId: string): Register[] =>
      opsFromPatch(diffForSync(start, from.getState().doc)!, from.getState().doc, { last: makeClock(1000, 0, clientId), clientId }, 1000);
    const shared = new RegisterMap();
    shared.merge([...registersFromDocument(start, { last: makeClock(0, 0, 'server'), clientId: 'server' }, 1), ...sent(ada, 'ada'), ...sent(ben, 'ben')]);
    const merged = documentFromRegisters(shared, { id: start.id, name: start.name });
    expect(validateDocument(merged)).toEqual([]);
    expect(getWorldBounds(merged, it.b).y).toBe(420);
    const added = connectorsOf(merged).find((each) => each.id !== it.wire)!;
    expect(added.connector.start?.nodeId).toBe(it.b);

    // Ben's connector was drawn before the move arrived: the next change, by anyone, draws it to where the layer is now.
    const after = createEditorStore(merged);
    after.getState().apply('Rename', (doc) => patchNode(doc, it.a, { name: 'Plan' }));
    expectJoined(after.getState().doc, added.id, [it.b, 'BOTTOM'], [it.a, 'BOTTOM']);
    expectJoined(after.getState().doc, it.wire, [it.a, 'RIGHT'], [it.b, 'LEFT']);
  });
});
