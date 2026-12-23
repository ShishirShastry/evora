import { describe, expect, it } from 'vitest';
import {
  addBoardItem,
  addConnector,
  BOARD_COLORS,
  BOARD_SHAPES,
  BOARD_SIDES,
  boardFillOf,
  boardTextOf,
  connectorProps,
  createDocument,
  distanceToNetwork,
  getChildIds,
  getPages,
  getWorldBounds,
  isVector,
  networkGeometry,
  parseFile,
  patchNode,
  pointInNetworkFill,

  serializeFile,
  setBoardShape,
  setLayerBox,
  sidePoint,
  toFile,
  validateDocument,
  type BoardShape,
  type ConnectorNode,
  type Document,
  type FrameNode,
  type NodeId,
  type VectorNode,
} from './core';
import { BOARD_COMMANDS } from './state/boardCommands';
import { createEditorStore } from './state/editorStore';

/** Shapes with text: every outline there is. */

function shaped(shape: BoardShape): { store: ReturnType<typeof createEditorStore>; page: NodeId; id: NodeId } {
  const empty = createDocument('Board', 'WHITEBOARD');
  const page = getPages(empty)[0]!.id;
  const store = createEditorStore(empty);
  let id = '';
  store.getState().apply('Add', (doc) => {
    const made = addBoardItem(doc, page, { type: 'SHAPE', shape }, { x: 100, y: 100, width: 240, height: 120 }, BOARD_COLORS[5]!);
    id = made.id;
    return patchNode(made.doc, made.textId, { characters: 'Two words' });
  });
  return { store, page, id };
}
const outlineOf = (doc: Document, id: NodeId): VectorNode | null => {
  const node = doc.nodes[getChildIds(doc, id)[0]!];
  return isVector(node) ? node : null;
};

describe.each(BOARD_SHAPES)('a shape with text: %s', (shape) => {
  it('fills its box, holds its text, and is joined at its outline', () => {
    const { store, page, id } = shaped(shape);
    const doc = store.getState().doc;
    expect(validateDocument(doc)).toEqual([]);
    expect(boardFillOf(doc, id)).toEqual(BOARD_COLORS[5]!.fill);
    expect(getWorldBounds(doc, id)).toEqual({ x: 100, y: 100, width: 240, height: 120 });
    const outline = outlineOf(doc, id);
    if (outline) {
      expect(getWorldBounds(doc, outline.id).x).toBeCloseTo(100, 1);
      expect(getWorldBounds(doc, outline.id).height).toBeCloseTo(120, 1);
      expect(networkGeometry(outline.network).closed || ['CYLINDER', 'PROCESS'].includes(shape)).toBe(true);
      // The middle and the four corners of the text are on the shape.
      const text = getWorldBounds(doc, boardTextOf(doc, id)!.id);
      for (const [x, y] of [[0.5, 0.5], [0.2, 0.1], [0.8, 0.1], [0.2, 0.9], [0.8, 0.9]] as const) {
        expect(pointInNetworkFill(outline.network, { x: text.x + text.width * x - 100, y: text.y + text.height * y - 100 }, outline.windingRule), `${x} ${y}`).toBe(true);
      }
      for (const side of BOARD_SIDES) {
        const at = sidePoint(doc, id, side);
        expect(distanceToNetwork(outline.network, { x: at.x - 100, y: at.y - 100 }), side).toBeLessThan(0.6);
      }
    }
    store.getState().apply('Join', (now) => {
      const other = addBoardItem(now, page, { type: 'STICKY' }, { x: 700, y: 400, width: 200, height: 200 }, BOARD_COLORS[0]!);
      return addConnector(other.doc, page, { nodeId: id, side: 'RIGHT' }, { nodeId: other.id, side: 'TOP' }, connectorProps('ELBOW')).doc;
    });
    // Out of the outline level, to the edge of the box and on: never back through the shape.
    const wire = Object.values(store.getState().doc.nodes).find((node): node is ConnectorNode => isVector(node) && node.connector !== undefined)!;
    expect(wire.x).toBeCloseTo(sidePoint(doc, id, 'RIGHT').x, 1);
    expect(wire.network.vertices).toHaveLength(3);
  });

  it('is stretched, changed into another and back, and kept in a file', () => {
    const { store, id } = shaped(shape);
    store.getState().apply('Resize', (doc) => setLayerBox(doc, id, { width: 400, height: 90 }));
    const outline = outlineOf(store.getState().doc, id);
    if (outline) expect(networkGeometry(outline.network).bounds).toMatchObject({ width: expect.closeTo(400, 0), height: expect.closeTo(90, 0) });
    const other: BoardShape = shape === 'STAR' ? 'CYLINDER' : 'STAR';
    store.getState().apply('Shape', (doc) => setBoardShape(doc, [id], other));
    store.getState().apply('Shape', (doc) => setBoardShape(doc, [id], shape));
    const doc = store.getState().doc;
    expect(boardFillOf(doc, id)).toEqual(BOARD_COLORS[5]!.fill);
    expect(boardTextOf(doc, id)?.characters).toBe('Two words');
    const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
    const back = parseFile(JSON.parse(serializeFile(toFile(doc, meta)))).file.document;
    expect((back.nodes[id] as FrameNode).board).toEqual({ type: 'SHAPE', shape });
    expect(BOARD_COMMANDS.some((command) => command.id === `tool.boardShape.${shape.toLowerCase()}`)).toBe(true);
  });
});
