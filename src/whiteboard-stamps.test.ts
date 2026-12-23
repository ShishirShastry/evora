import { describe, expect, it } from 'vitest';
import {
  addBoardItem,
  addConnector,
  addStamp,
  BOARD_COLORS,
  BOARD_STAMPS,
  connectableAt,
  connectorProps,
  createDocument,
  duplicateNodes,
  getChildIds,
  getPages,
  getWorldBounds,
  isBoardItem,
  isVector,
  parseFile,
  serializeFile,
  setLayerBox,
  STAMP_SIZE,
  toFile,
  validateDocument,
  type Document,
  type FrameNode,
} from './core';
import { makeClock, type Register } from './collab/protocol';
import { diffForSync, documentFromRegisters, opsFromPatch, RegisterMap, registersFromDocument } from './collab/registers';
import { InteractionController, type PointerInput } from './engine/input/controller';
import { boardCommandForKey } from './state/boardCommands';
import { boardSettings } from './state/boardSettings';
import { createEditorStore } from './state/editorStore';

const empty = (): Document => createDocument('Board', 'WHITEBOARD');
const pageOf = (doc: Document): string => getPages(doc)[0]!.id;
const stampsOf = (doc: Document): FrameNode[] => Object.values(doc.nodes).filter((node): node is FrameNode => isBoardItem(node) && node.board.type === 'STAMP');

describe('stamps', () => {
  it.each(BOARD_STAMPS)('draws %s inside its box, bigger when it is made bigger', (stamp) => {
    const start = empty();
    const store = createEditorStore(start);
    let id = '';
    store.getState().apply('Stamp', (doc) => {
      const made = addStamp(doc, pageOf(doc), stamp, { x: 300, y: 200 });
      id = made.id;
      return made.doc;
    });
    const within = (doc: Document): void => {
      const box = getWorldBounds(doc, id);
      const parts = getChildIds(doc, id);
      expect(parts.length).toBeGreaterThan(2);
      for (const part of parts) {
        const at = getWorldBounds(doc, part);
        expect(Math.min(at.width, at.height)).toBeGreaterThanOrEqual(0);
        expect(at.x).toBeGreaterThanOrEqual(box.x);
        expect(at.y).toBeGreaterThanOrEqual(box.y);
        expect(at.x + at.width).toBeLessThanOrEqual(box.x + box.width);
        expect(at.y + at.height).toBeLessThanOrEqual(box.y + box.height);
      }
    };
    const doc = store.getState().doc;
    expect(getWorldBounds(doc, id)).toEqual({ x: 300 - STAMP_SIZE / 2, y: 200 - STAMP_SIZE / 2, width: STAMP_SIZE, height: STAMP_SIZE });
    within(doc);
    store.getState().apply('Resize', (now) => setLayerBox(now, id, { width: 96, height: 96 }));
    const bigger = store.getState().doc;
    within(bigger);
    expect(getWorldBounds(bigger, getChildIds(bigger, id)[0]!).width).toBeCloseTo(92, 0);
    expect(validateDocument(bigger)).toEqual([]);
    const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    const raw = JSON.parse(serializeFile(toFile(bigger, meta))) as { document: { nodes: Record<string, Record<string, unknown>> } };
    expect((parseFile(raw).file.document.nodes[id] as FrameNode).board).toEqual({ type: 'STAMP', stamp });
    raw.document.nodes[id]!.board = { type: 'STAMP', stamp: '<b>' };
    expect((parseFile(raw).file.document.nodes[id] as FrameNode).board).toEqual({ type: 'STAMP', stamp: 'STAR' });
  });

  it('is put down with a click each, one undo step each', () => {
    const store = createEditorStore(empty());
    store.getState().setCanvasSize({ width: 1200, height: 800 });
    store.getState().setViewport({ x: 0, y: 0, zoom: 1 });
    const controller = new InteractionController(store, { requestRender: () => undefined, setCursor: () => undefined });
    expect(boardCommandForKey({ code: 'KeyE', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }, store.getState())?.id).toBe('tool.stamp');
    store.getState().setTool('stamp');
    boardSettings.setState({ stamp: 'HEART' });
    for (const x of [100, 300, 500]) {
      const at: PointerInput = { x, y: 200, button: 0, shiftKey: false, altKey: false, ctrlKey: false, detail: 1 };
      controller.pointerDown(at);
      controller.pointerUp(at);
    }
    expect(stampsOf(store.getState().doc).map((node) => (node.board as { stamp: string }).stamp)).toEqual(['HEART', 'HEART', 'HEART']);
    expect(store.getState().tool).toBe('stamp');
    store.getState().undo();
    expect(stampsOf(store.getState().doc)).toHaveLength(2);
    boardSettings.setState({ stamp: 'THUMBS_UP' });
  });

  it('is no thing to connectors, which run under it and are not fastened to it', () => {
    const store = createEditorStore(empty());
    store.getState().apply('Set up', (doc) => {
      const page = pageOf(doc);
      const a = addBoardItem(doc, page, { type: 'SHAPE', shape: 'RECTANGLE' }, { x: 0, y: 0, width: 100, height: 60 }, BOARD_COLORS[0]!);
      const b = addBoardItem(a.doc, page, { type: 'SHAPE', shape: 'RECTANGLE' }, { x: 600, y: 0, width: 100, height: 60 }, BOARD_COLORS[0]!);
      const wire = addConnector(b.doc, page, { nodeId: a.id, side: 'AUTO' }, { nodeId: b.id, side: 'AUTO' }, connectorProps('ELBOW'));
      return addStamp(wire.doc, page, 'FIRE', { x: 300, y: 30 }).doc;
    });
    const doc = store.getState().doc;
    const wire = Object.values(doc.nodes).filter(isVector).find((node) => node.connector)!;
    expect(wire.network.vertices).toHaveLength(2);
    expect(connectableAt(doc, pageOf(doc), { x: 300, y: 30 }, 4, null)).toBeNull();
    expect(connectableAt(doc, pageOf(doc), { x: 50, y: 30 }, 4, null)).not.toBeNull();
  });

  it('is kept from everyone who stamps the same place at once, and copied whole', () => {
    const start = empty();
    const people = ['ada', 'ben', 'cy'].map((name) => {
      const store = createEditorStore(start);
      store.getState().apply('Stamp', (doc) => addStamp(doc, pageOf(doc), 'PLUS_ONE', { x: 0, y: 0 }).doc);
      return opsFromPatch(diffForSync(start, store.getState().doc)!, store.getState().doc, { last: makeClock(1000, 0, name), clientId: name }, 1000);
    });
    const map = new RegisterMap();
    map.merge([...registersFromDocument(start, { last: makeClock(0, 0, 'server'), clientId: 'server' }, 1), ...people.flat()] as Register[]);
    const merged = documentFromRegisters(map, { id: start.id, name: start.name });
    expect(validateDocument(merged)).toEqual([]);
    expect(stampsOf(merged)).toHaveLength(3);
    const [first] = stampsOf(merged);
    const copy = duplicateNodes(merged, [first!.id]);
    expect(getChildIds(copy.doc, copy.ids[0]!)).toHaveLength(getChildIds(merged, first!.id).length);
  });
});
