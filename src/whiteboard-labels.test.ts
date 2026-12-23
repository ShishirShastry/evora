import { describe, expect, it } from 'vitest';
import {
  addBoardItem,
  addConnector,
  addConnectorLabel,
  applyToPoint,
  BOARD_COLORS,
  boardTextOf,
  connectableAt,
  connectorLabelOf,
  connectorProps,
  copyNodes,
  createComponent,
  createDocument,
  createInstance,
  deleteNodes,
  detachInstances,
  distance,
  duplicateNodes,
  duplicatePage,
  getChildIds,
  getDescendantIds,
  getPages,
  getWorldBounds,
  getWorldMatrix,
  isConnector,
  isConnectorLabel,
  moveNodesBy,
  parseFile,
  pasteNodes,
  patchNode,
  pointAlong,
  rectCenter,
  serializeFile,
  toFile,
  validateDocument,
  type ConnectorLabelNode,
  type ConnectorNode,
  type ConnectorRoute,
  type Document,
  type NodeId,
  type Point,
} from './core';
import { makeClock, type Register } from './collab/protocol';
import { diffForSync, documentFromRegisters, opsFromPatch, RegisterMap, registersFromDocument } from './collab/registers';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { editBoardText } from './engine/input/boardTool';
import { createEditorStore, type EditorStore } from './state/editorStore';

/** What is written on connectors. */

interface Board {
  store: EditorStore;
  page: NodeId;
  a: NodeId;
  b: NodeId;
  wire: NodeId;
  label: NodeId;
  text: NodeId;
}

function board(route: ConnectorRoute = 'ELBOW'): Board {
  const empty = createDocument('Board', 'WHITEBOARD');
  const page = getPages(empty)[0]!.id;
  const store = createEditorStore(empty);
  store.getState().setCanvasSize({ width: 1200, height: 800 });
  store.getState().setViewport({ x: 0, y: 0, zoom: 1 });
  const ids = { a: '', b: '', wire: '', label: '', text: '' };
  store.getState().apply('Set up', (doc) => {
    const a = addBoardItem(doc, page, { type: 'SHAPE', shape: 'RECTANGLE' }, { x: 100, y: 100, width: 100, height: 60 }, BOARD_COLORS[0]!);
    const b = addBoardItem(a.doc, page, { type: 'SHAPE', shape: 'RECTANGLE' }, { x: 600, y: 300, width: 100, height: 60 }, BOARD_COLORS[0]!);
    const wire = addConnector(b.doc, page, { nodeId: a.id, side: 'AUTO' }, { nodeId: b.id, side: 'AUTO' }, connectorProps(route));
    const label = addConnectorLabel(wire.doc, wire.id)!;
    Object.assign(ids, { a: a.id, b: b.id, wire: wire.id, label: label.id, text: label.textId });
    return patchNode(label.doc, label.textId, { characters: 'yes' });
  });
  return { store, page, ...ids };
}

const docOf = (it: { store: EditorStore }): Document => it.store.getState().doc;
const labelAt = (doc: Document, id: NodeId): ConnectorLabelNode => doc.nodes[id] as ConnectorLabelNode;

/** Where on the page a fraction of the way along a connector is. */
const along = (doc: Document, wire: NodeId, at: number): Point => applyToPoint(getWorldMatrix(doc, wire), pointAlong((doc.nodes[wire] as ConnectorNode).network, at));
const offPath = (doc: Document, label: NodeId): number => {
  const { of, at } = labelAt(doc, label).board;
  return distance(rectCenter(getWorldBounds(doc, label)), along(doc, of, at));
};

describe('writing on connectors', () => {
  it.each(['ELBOW', 'STRAIGHT', 'CURVED'] as const)('lies on the path and moves with it: %s', (route) => {
    const it = board(route);
    expect(offPath(docOf(it), it.label)).toBeLessThan(0.1);
    const before = getWorldBounds(docOf(it), it.label);
    const start = docOf(it);
    it.store.getState().beginGesture();
    for (const step of [50, 100, 200]) {
      it.store.getState().updateGesture(() => moveNodesBy(start, [it.b], step, step));
      expect(offPath(docOf(it), it.label)).toBeLessThan(0.1);
    }
    it.store.getState().commitGesture('Move');
    expect(getWorldBounds(docOf(it), it.label).x).toBeGreaterThan(before.x + 50);
    it.store.getState().undo();
    expect(getWorldBounds(docOf(it), it.label)).toEqual(before);
    expect(validateDocument(docOf(it))).toEqual([]);
  });

  it('stays in the middle of its place as it is written', () => {
    const it = board();
    const width = labelAt(docOf(it), it.label).width;
    it.store.getState().apply('Type', (doc) => patchNode(doc, it.text, { characters: 'a good deal longer' }));
    expect(labelAt(docOf(it), it.label).width).toBeGreaterThan(width + 40);
    expect(labelAt(docOf(it), it.label).board.at).toBe(0.5);
    expect(offPath(docOf(it), it.label)).toBeLessThan(0.1);
  });

  it('slides along the path when it is dragged, and stays at that part of it', () => {
    const it = board();
    // The path runs level from (200, 130) to (400, 130), down, and level to (600, 330).
    it.store.getState().apply('Move', (doc) => moveNodesBy(doc, [it.label], -120, -100));
    const { at } = labelAt(docOf(it), it.label).board;
    expect(at).toBeGreaterThan(0.05);
    expect(at).toBeLessThan(0.4);
    expect(offPath(docOf(it), it.label)).toBeLessThan(0.1);
    expect(rectCenter(getWorldBounds(docOf(it), it.label)).y).toBeCloseTo(130, 0);
    it.store.getState().apply('Move', (doc) => moveNodesBy(doc, [it.a, it.b, it.wire, it.label], 300, 40));
    expect(labelAt(docOf(it), it.label).board.at).toBe(at);
    expect(offPath(docOf(it), it.label)).toBeLessThan(0.1);
  });

  it('goes and comes back with its connector', () => {
    const it = board();
    it.store.getState().apply('Delete', (doc) => deleteNodes(doc, [it.wire]));
    expect(docOf(it).nodes[it.label]).toBeUndefined();
    expect(docOf(it).nodes[it.text]).toBeUndefined();
    it.store.getState().undo();
    expect(connectorLabelOf(docOf(it), it.wire)).toBe(it.label);
  });

  it('is copied with its connector, and is a plain text when copied alone', () => {
    const it = board();
    const wired = (doc: Document, ids: readonly NodeId[]): void => {
      const wire = ids.find((id) => isConnector(doc.nodes[id]))!;
      const label = ids.find((id) => isConnectorLabel(doc.nodes[id]))!;
      expect(labelAt(doc, label).board.of).toBe(wire);
      expect(boardTextOf(doc, label)?.characters).toBe('yes');
    };
    const twice = duplicateNodes(docOf(it), [it.wire]);
    wired(twice.doc, twice.ids);
    const pasted = pasteNodes(docOf(it), copyNodes(docOf(it), [it.wire])!, { pageId: it.page });
    wired(pasted.doc, pasted.ids);
    const page = duplicatePage(docOf(it), it.page)!;
    wired(page.doc, getChildIds(page.doc, page.id));

    const alone = duplicateNodes(docOf(it), [it.label]);
    expect(alone.doc.nodes[alone.ids[0]!]).not.toHaveProperty('board');
    it.store.getState().apply('Duplicate', () => alone.doc);
    expect(docOf(it).nodes[alone.ids[0]!]).toBeDefined();
  });

  it('keeps to its own connector in a component and its instances', () => {
    const it = board();
    const ids = { made: '' };
    it.store.getState().apply('Component', (doc) => {
      const component = createComponent(doc, [it.a, it.b, it.wire, it.label])!;
      const instance = createInstance(component.doc, component.id, { parentId: it.page, at: { x: 2000, y: 1000 } })!;
      ids.made = instance.id;
      return instance.doc;
    });
    it.store.getState().apply('Detach', (doc) => detachInstances(doc, [ids.made]));
    const inside = getDescendantIds(docOf(it), ids.made);
    const label = inside.find((id) => isConnectorLabel(docOf(it).nodes[id]))!;
    expect(inside).toContain(labelAt(docOf(it), label).board.of);
    expect(offPath(docOf(it), label)).toBeLessThan(0.1);
    expect(offPath(docOf(it), it.label)).toBeLessThan(0.1);
  });

  it('is nothing to join or go round, and is kept in a saved file', () => {
    const it = board();
    const middle = rectCenter(getWorldBounds(docOf(it), it.label));
    expect(connectableAt(docOf(it), it.page, middle, 4, null)).toBeNull();
    const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    const raw = JSON.parse(serializeFile(toFile(docOf(it), meta))) as { document: { nodes: Record<string, Record<string, unknown>> } };
    expect(labelAt(parseFile(raw).file.document, it.label).board).toEqual({ type: 'LABEL', of: it.wire, at: 0.5 });
    raw.document.nodes[it.label]!.board = { type: 'LABEL', of: it.wire, at: 1e9 };
    expect(labelAt(parseFile(raw).file.document, it.label).board.at).toBe(1);
    raw.document.nodes[it.label]!.board = { type: 'LABEL', of: 5 };
    expect(isConnectorLabel(parseFile(raw).file.document.nodes[it.label])).toBe(false);
  });

  it('is begun with a double-click on the line, and once more opened with one', () => {
    const it = board();
    it.store.getState().apply('Delete', (doc) => deleteNodes(doc, [it.label]));
    const controller = new InteractionController(it.store, { requestRender: () => undefined, setCursor: () => undefined });
    const press = (p: Point): void => {
      for (const detail of [1, 2]) {
        const input: PointerInput = { x: p.x, y: p.y, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail };
        controller.pointerDown(input);
        controller.pointerUp(input);
      }
    };
    press({ x: 260, y: 130 });
    const label = connectorLabelOf(docOf(it), it.wire)!;
    expect(it.store.getState().editingTextId).toBe(boardTextOf(docOf(it), label)!.id);
    expect(rectCenter(getWorldBounds(docOf(it), label)).x).toBeCloseTo(260, 0);
    const now = docOf(it);
    it.store.getState().updateGesture(() => patchNode(now, boardTextOf(now, label)!.id, { characters: 'no' }));
    it.store.getState().commitGesture('Create');
    it.store.getState().setEditingText(null);
    press({ x: 260, y: 130 });
    expect(it.store.getState().editingTextId).toBe(boardTextOf(docOf(it), label)!.id);
    expect(Object.values(docOf(it).nodes).filter(isConnectorLabel)).toHaveLength(1);
  });

  describe('by two people at once', () => {
    const together = (start: Document, ada: EditorStore, ben: EditorStore): Document => {
      const sent = (from: EditorStore, clientId: string): Register[] =>
        opsFromPatch(diffForSync(start, from.getState().doc)!, from.getState().doc, { last: makeClock(1000, 0, clientId), clientId }, 1000);
      const map = new RegisterMap();
      map.merge([...registersFromDocument(start, { last: makeClock(0, 0, 'server'), clientId: 'server' }, 1), ...sent(ada, 'ada'), ...sent(ben, 'ben')]);
      const merged = documentFromRegisters(map, { id: start.id, name: start.name });
      expect(validateDocument(merged)).toEqual([]);
      return merged;
    };
    const write = (store: EditorStore, wire: NodeId, characters: string): void => {
      editBoardText(store, wire);
      const { doc, editingTextId } = store.getState();
      store.getState().beginGesture();
      store.getState().updateGesture(() => patchNode(doc, editingTextId!, { characters }));
      store.getState().commitGesture('Write');
    };

    it('is one text when both start one on the same connector', () => {
      const it = board();
      it.store.getState().apply('Delete', (doc) => deleteNodes(doc, [it.label]));
      const start = docOf(it);
      const [ada, ben] = [createEditorStore(start), createEditorStore(start)];
      write(ada, it.wire, 'from Ada');
      write(ben, it.wire, 'from Ben');
      const merged = together(start, ada, ben);
      const labels = Object.values(merged.nodes).filter(isConnectorLabel);
      expect(labels).toHaveLength(1);
      expect(['from Ada', 'from Ben']).toContain(boardTextOf(merged, labels[0]!.id)?.characters);
    });

    it('follows a path one moves while the other writes, and goes when one deletes the connector', () => {
      const it = board();
      const start = docOf(it);
      let [ada, ben] = [createEditorStore(start), createEditorStore(start)];
      ada.getState().apply('Move', (doc) => moveNodesBy(doc, [it.b], 0, 200));
      write(ben, it.wire, 'perhaps, we will see');
      const after = createEditorStore(together(start, ada, ben));
      after.getState().apply('Rename', (doc) => patchNode(doc, it.a, { name: 'Plan' }));
      expect(boardTextOf(after.getState().doc, it.label)?.characters).toBe('perhaps, we will see');
      expect(offPath(after.getState().doc, it.label)).toBeLessThan(0.1);

      it.store.getState().apply('Delete', (doc) => deleteNodes(doc, [it.label]));
      const bare = docOf(it);
      [ada, ben] = [createEditorStore(bare), createEditorStore(bare)];
      ada.getState().apply('Delete', (doc) => deleteNodes(doc, [it.wire]));
      write(ben, it.wire, 'too late');
      const left = createEditorStore(together(bare, ada, ben));
      left.getState().apply('Rename', (doc) => patchNode(doc, it.a, { name: 'Plan' }));
      expect(Object.values(left.getState().doc.nodes).filter(isConnectorLabel)).toEqual([]);
    });
  });
});
