import { describe, expect, it } from 'vitest';
import {
  addBoardItem,
  addConnector,
  addLayer,
  BOARD_COLORS,
  connectorProps,
  createDocument,
  cubicAt,
  distance,
  getPages,
  getWorldBounds,
  getWorldMatrix,
  applyToPoint,
  isConnector,
  mapNetwork,
  moveNodesBy,
  patchNode,
  routeNetwork,
  segmentCubic,
  type ConnectorNode,
  type ConnectorRoute,
  type Document,
  type NodeId,
  type Point,
  type Rect,
  type VectorNetwork,
} from './core';
import { makeClock, type Register } from './collab/protocol';
import { diffForSync, documentFromRegisters, opsFromPatch, RegisterMap, registersFromDocument } from './collab/registers';
import { createEditorStore, type EditorStore } from './state/editorStore';

/** Connectors that go round the layers between the two they join. */

const box = (x: number, y: number, width = 100, height = 60): Rect => ({ x, y, width, height });
const right = (rect: Rect) => ({ point: { x: rect.x + rect.width, y: rect.y + rect.height / 2 }, side: 'RIGHT' as const, box: rect });
const left = (rect: Rect) => ({ point: { x: rect.x, y: rect.y + rect.height / 2 }, side: 'LEFT' as const, box: rect });

const pointsAlong = (network: VectorNetwork): Point[] => network.segments.flatMap((_, index) => Array.from({ length: 101 }, (__, i) => cubicAt(segmentCubic(network, index), i / 100)));
const goesThrough = (network: VectorNetwork, rect: Rect): boolean =>
  pointsAlong(network).some((p) => p.x > rect.x + 0.5 && p.x < rect.x + rect.width - 0.5 && p.y > rect.y + 0.5 && p.y < rect.y + rect.height - 0.5);

/** The same numbers in the same order every time. */
function dice(seed: number): () => number {
  let state = seed;
  return () => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return state / 0x7fffffff;
  };
}

describe('a path round other layers', () => {
  const [from, to] = [box(0, 0), box(600, 0)];

  it.each(['ELBOW', 'CURVED'] as const)('goes round one that is in between: %s', (route) => {
    const between = box(300, -40, 100, 160);
    const path = routeNetwork(route, right(from), left(to), [between]);
    expect(goesThrough(path, between)).toBe(false);
    expect(path.vertices[0]).toEqual(right(from).point);
    expect(path.vertices.at(-1)).toEqual(left(to).point);
    // The short way: the layer reaches 70 above the line and 90 below it.
    expect(Math.min(...path.vertices.map((p) => p.y))).toBeCloseTo(-56, 5);
    expect(Math.max(...path.vertices.map((p) => p.y))).toBeLessThanOrEqual(30);
  });

  it('is what it was without them when none is in the way', () => {
    const plain = routeNetwork('ELBOW', right(from), left(box(600, 300)));
    expect(routeNetwork('ELBOW', right(from), left(box(600, 300)), [box(100, 200), box(500, -100)])).toEqual(plain);
  });

  it('stays straight when it is a straight one', () => {
    expect(routeNetwork('STRAIGHT', right(from), left(to), [box(300, 0)]).vertices).toHaveLength(2);
  });

  it('goes over a layer that lies behind both, and through a wall it cannot get round', () => {
    const plain = routeNetwork('ELBOW', right(from), left(to));
    expect(routeNetwork('ELBOW', right(from), left(to), [box(-100, -100, 900, 400)])).toEqual(plain);
    // Shut in on all sides: it still arrives.
    const walls = [box(-60, -60, 220, 20), box(-60, 100, 220, 20), box(-60, -60, 20, 180), box(140, -60, 20, 180)];
    const path = routeNetwork('ELBOW', right(from), left(to), walls);
    expect(path.vertices.at(-1)).toEqual(left(to).point);
  });

  it('is the same whatever order the layers come in, and clear of them all on a full board', () => {
    const roll = dice(7);
    let gone = 0;
    for (let board = 0; board < 60; board++) {
      // Layers on a loose grid with room between them.
      const cells: Rect[] = [];
      for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) cells.push(box(i * 200 + roll() * 50, j * 140 + roll() * 30, 90 + roll() * 20, 50 + roll() * 20));
      const a = cells.splice(Math.floor(roll() * cells.length), 1)[0]!;
      const b = cells.splice(Math.floor(roll() * cells.length), 1)[0]!;
      const route: ConnectorRoute = board % 2 ? 'ELBOW' : 'CURVED';
      const path = routeNetwork(route, right(a), left(b), cells);
      const shuffled = [...cells].map((rect) => ({ rect, key: roll() })).sort((p, q) => p.key - q.key).map(({ rect }) => rect);
      expect(routeNetwork(route, right(a), left(b), shuffled)).toEqual(path);
      // A plain curve may bend back over the layers it joins, as it always did.
      for (const rect of route === 'ELBOW' ? [...cells, a, b] : cells) expect(goesThrough(path, rect), `board ${board}`).toBe(false);
      if (path.vertices.length > 4) gone++;
    }
    expect(gone).toBeGreaterThan(10);
  });

  it('changes little by little as a layer it joins is dragged', () => {
    const between = [box(250, -40, 80, 160), box(400, 60, 80, 160)];
    let jumps = 0;
    let before = routeNetwork('ELBOW', right(from), left(box(600, -200)), between).vertices;
    for (let y = -199; y <= 400; y++) {
      const now = routeNetwork('ELBOW', right(from), left(box(600, y)), between).vertices;
      if (now.length !== before.length || now.some((p, i) => distance(p, before[i]!) > 3)) jumps++;
      before = now;
    }
    // It goes another way round a few times over 600 steps, and does not go to and fro.
    expect(jumps).toBeLessThanOrEqual(8);
  });
});

interface Board {
  store: EditorStore;
  page: NodeId;
  a: NodeId;
  b: NodeId;
  other: NodeId;
  wire: NodeId;
}

/** Two shapes side by side with a connector, and a third out of the way below. */
function board(): Board {
  const empty = createDocument('Board', 'WHITEBOARD');
  const page = getPages(empty)[0]!.id;
  const store = createEditorStore(empty);
  const ids = { a: '', b: '', other: '', wire: '' };
  store.getState().apply('Set up', (doc) => {
    const shape = (on: Document, rect: Rect) => addBoardItem(on, page, { type: 'SHAPE', shape: 'RECTANGLE' }, rect, BOARD_COLORS[0]!);
    const a = shape(doc, box(0, 0));
    const b = shape(a.doc, box(600, 0));
    const other = shape(b.doc, box(300, 300, 100, 100));
    const wire = addConnector(other.doc, page, { nodeId: a.id, side: 'AUTO' }, { nodeId: b.id, side: 'AUTO' }, connectorProps('ELBOW'));
    Object.assign(ids, { a: a.id, b: b.id, other: other.id, wire: wire.id });
    return wire.doc;
  });
  return { store, page, ...ids };
}

const docOf = (it: { store: EditorStore }): Document => it.store.getState().doc;
const wireOf = (doc: Document, id: NodeId): ConnectorNode => doc.nodes[id] as ConnectorNode;
const onPage = (doc: Document, id: NodeId): VectorNetwork => mapNetwork(wireOf(doc, id).network, (p) => applyToPoint(getWorldMatrix(doc, id), p));
const clear = (doc: Document, wire: NodeId, other: NodeId): boolean => !goesThrough(onPage(doc, wire), getWorldBounds(doc, other));

describe('connectors on a board with other layers', () => {
  it('goes round a layer moved in between, and back when it is gone', () => {
    const it = board();
    const before = onPage(docOf(it), it.wire);
    it.store.getState().apply('Move', (doc) => moveNodesBy(doc, [it.other], 0, -310));
    expect(clear(docOf(it), it.wire, it.other)).toBe(true);
    expect(wireOf(docOf(it), it.wire).network.vertices.length).toBeGreaterThan(2);
    it.store.getState().apply('Hide', (doc) => patchNode(doc, it.other, { visible: false }));
    expect(onPage(docOf(it), it.wire)).toEqual(before);
  });

  it('lies still while something is dragged over it, and goes round it when it is dropped, in one step', () => {
    const it = board();
    const before = wireOf(docOf(it), it.wire);
    const start = docOf(it);
    it.store.getState().beginGesture();
    for (const dy of [-100, -200, -310]) {
      it.store.getState().updateGesture(() => moveNodesBy(start, [it.other], 0, dy));
      expect(wireOf(docOf(it), it.wire)).toBe(before);
    }
    it.store.getState().commitGesture('Move');
    expect(clear(docOf(it), it.wire, it.other)).toBe(true);
    it.store.getState().undo();
    expect(wireOf(docOf(it), it.wire)).toEqual(before);
    expect(getWorldBounds(docOf(it), it.other).y).toBe(300);
  });

  it('goes round others at once while a layer it joins is dragged', () => {
    const it = board();
    const start = docOf(it);
    it.store.getState().beginGesture();
    it.store.getState().updateGesture(() => moveNodesBy(start, [it.a, it.b], 0, 320));
    expect(clear(docOf(it), it.wire, it.other)).toBe(true);
    it.store.getState().commitGesture('Move');
    expect(clear(docOf(it), it.wire, it.other)).toBe(true);
  });

  it('does not go round lines drawn by hand, nor a section, only what is in it', () => {
    const it = board();
    const straight = onPage(docOf(it), it.wire);
    let inside = '';
    it.store.getState().apply('Section', (doc) => {
      const section = addLayer(doc, 'FRAME', it.page, { kind: 'SECTION', x: 200, y: -200, width: 300, height: 400 });
      const made = addLayer(section.doc, 'RECTANGLE', section.id, { x: 100, y: 330, width: 50, height: 50 });
      inside = made.id;
      return addLayer(made.doc, 'LINE', it.page, { x: 200, y: 0, width: 100, height: 0, rotation: 45 }).doc;
    });
    expect(onPage(docOf(it), it.wire)).toEqual(straight);
    it.store.getState().apply('Move', (doc) => patchNode(doc, inside, { y: 210 }));
    expect(clear(docOf(it), it.wire, inside)).toBe(true);
    expect(onPage(docOf(it), it.wire)).not.toEqual(straight);
  });

  it('comes to one path for two people who each move something at the same moment', () => {
    const it = board();
    const start = docOf(it);
    const [ada, ben] = [createEditorStore(start), createEditorStore(start)];
    ada.getState().apply('Move', (doc) => moveNodesBy(doc, [it.other], 0, -310));
    ben.getState().apply('Move', (doc) => moveNodesBy(doc, [it.b], 0, 40));
    const sent = (from: EditorStore, clientId: string): Register[] =>
      opsFromPatch(diffForSync(start, from.getState().doc)!, from.getState().doc, { last: makeClock(1000, 0, clientId), clientId }, 1000);
    const base = registersFromDocument(start, { last: makeClock(0, 0, 'server'), clientId: 'server' }, 1);
    const merged = [
      [...sent(ada, 'ada'), ...sent(ben, 'ben')],
      [...sent(ben, 'ben'), ...sent(ada, 'ada')],
    ].map((changes) => {
      const map = new RegisterMap();
      map.merge([...base, ...changes]);
      return documentFromRegisters(map, { id: start.id, name: start.name });
    });
    expect(merged[0]!.nodes[it.wire]).toEqual(merged[1]!.nodes[it.wire]);
    // The next change, whoever makes it and wherever, brings both to the same path, clear of the layer Ada moved.
    const [one, two] = merged.map((doc) => createEditorStore(doc)) as [EditorStore, EditorStore];
    one.getState().apply('Rename', (doc) => patchNode(doc, it.a, { name: 'Plan' }));
    two.getState().apply('Rename', (doc) => patchNode(doc, it.other, { name: 'Other' }));
    expect(onPage(one.getState().doc, it.wire)).toEqual(onPage(two.getState().doc, it.wire));
    expect(clear(one.getState().doc, it.wire, it.other)).toBe(true);
  });

  it('is quick on a board with hundreds of layers and connectors', () => {
    const empty = createDocument('Board', 'WHITEBOARD');
    const page = getPages(empty)[0]!.id;
    const store = createEditorStore(empty);
    const items: NodeId[] = [];
    const roll = dice(3);
    store.getState().apply('Set up', (doc) => {
      let next = doc;
      for (let i = 0; i < 600; i++) {
        const made = addBoardItem(next, page, { type: 'SHAPE', shape: 'RECTANGLE' }, box((i % 30) * 220, Math.floor(i / 30) * 160, 120, 80), BOARD_COLORS[0]!);
        next = made.doc;
        items.push(made.id);
      }
      for (let i = 0; i < 300; i++) {
        const from = Math.floor(roll() * 600);
        const to = Math.min(599, from + 1 + Math.floor(roll() * 4) + 30 * Math.floor(roll() * 4));
        if (to !== from) next = addConnector(next, page, { nodeId: items[from]!, side: 'AUTO' }, { nodeId: items[to]!, side: 'AUTO' }, connectorProps('ELBOW')).doc;
      }
      return next;
    });
    const busiest = items[300]!;
    const start = store.getState().doc;
    const wires = Object.values(start.nodes).filter(isConnector).length;
    store.getState().beginGesture();
    let begun = performance.now();
    for (let step = 1; step <= 50; step++) store.getState().updateGesture(() => moveNodesBy(start, [busiest], step * 7, step * 3));
    const drag = (performance.now() - begun) / 50;
    begun = performance.now();
    store.getState().commitGesture('Move');
    const drop = performance.now() - begun;
    begun = performance.now();
    store.getState().apply('Rename', (doc) => patchNode(doc, busiest, { name: 'x' }));
    const edit = performance.now() - begun;
    if (process.env.EVORA_TIMES) process.stderr.write(JSON.stringify({ wires, drag, drop, edit }) + '\n');
    // Far above what they take, for a busy machine: a step of a drag about 4 ms, the drop 50 ms.
    expect(drag).toBeLessThan(60);
    expect(drop).toBeLessThan(1500);
    expect(edit).toBeLessThan(500);
  });
});
