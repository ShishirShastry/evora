import { describe, expect, it } from 'vitest';
import {
  approximateMeasurer,
  boardTextOf,
  connectorLabelOf,
  connectorPoints,
  getChildIds,
  getPages,
  getWorldBounds,
  isConnector,
  isLayer,
  pageKindOf,
  readFig,
  serializeFile,
  sha256Hex,
  toFile,
  parseFile,
  writeZip,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type KiwiObject,
  type LayerNode,
  type TextNode,
} from './core';
import { base, canvasOf, g, item, joined, said } from './fig-jam-shape';
import { diskFileKind } from './persistence/desktopContract';
import { looksLikeFig } from './persistence/fig';
import { IMPORT_ACCEPT, opensAsFile } from './persistence/importDesign';

/**
 * FigJam boards. There is no file made by FigJam to try here: these are built
 * with the type, field and value names of the schema in Figma's design files,
 * so they show that the names are read, and not that FigJam uses them so.
 */

const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};

const read = async (changes: KiwiObject[]) => readFig(canvasOf([...base(), ...changes]), 'Board', env);
const layers = (doc: Document): LayerNode[] => Object.values(doc.nodes).filter(isLayer);
const kinds = (doc: Document, type: string): FrameNode[] => layers(doc).filter((node): node is FrameNode => node.type === 'FRAME' && node.board?.type === type);
const writing = (doc: Document, node: LayerNode): TextNode => boardTextOf(doc, node.id) as TextNode;

describe('FigJam boards', () => {
  it('opens as a whiteboard, by the file’s header or what the page says, bare or in an archive', async () => {
    const pageOf = async (bytes: Uint8Array) => pageKindOf(getPages((await readFig(bytes, 'B', env)).doc)[0]);
    expect(await pageOf(canvasOf(base()))).toBe('WHITEBOARD');
    expect(await pageOf(canvasOf(base({ pageType: 'WHITEBOARD' }), 'fig-kiwi'))).toBe('WHITEBOARD');
    expect(await pageOf(canvasOf(base({ pageType: 'DESIGN' })))).toBe('DESIGN');
    expect(await pageOf(canvasOf(base(), 'fig-kiwi'))).toBe('DESIGN');
    expect(await pageOf(writeZip([{ name: 'canvas.fig', bytes: canvasOf(base()) }]))).toBe('WHITEBOARD');
  });

  it('is taken wherever files are opened', () => {
    expect(IMPORT_ACCEPT.split(',')).toContain('.jam');
    expect(opensAsFile('Board.jam')).toBe(true);
    expect(looksLikeFig('Board.JAM', new Uint8Array(0))).toBe(true);
    expect(looksLikeFig('board', canvasOf(base()))).toBe(true);
    expect(diskFileKind('Board.jam')).toBe('fig');
  });

  it('makes sticky notes that are written in as those made here', async () => {
    const { doc, notConverted } = await read(joined());
    const [note] = kinds(doc, 'STICKY') as [FrameNode];
    expect(kinds(doc, 'STICKY')).toHaveLength(1);
    expect(note).toMatchObject({ x: 0, y: 0, width: 240, height: 240, layoutMode: 'VERTICAL', layoutSizingVertical: 'HUG', board: { type: 'STICKY' } });
    expect(note.fills[0]).toMatchObject({ color: { g: expect.closeTo(0.8, 3) } });
    expect(writing(doc, note)).toMatchObject({ characters: 'Idea', fontSize: 24 });
    expect(notConverted).toEqual([]);
  });

  it('makes shapes with their outline, colours and text, light on a dark shape', async () => {
    const { doc } = await read(joined());
    const [shape] = kinds(doc, 'SHAPE') as [FrameNode];
    expect(shape).toMatchObject({ x: 600, y: 40, width: 200, height: 120, fills: [], board: { type: 'SHAPE', shape: 'CYLINDER' } });
    const outline = getChildIds(doc, shape.id).map((id) => doc.nodes[id] as LayerNode).find((node) => node.type !== 'TEXT') as LayerNode;
    expect(outline).toMatchObject({ type: 'VECTOR', width: 200, height: 120, strokeWeight: 4 });
    expect(outline.fills[0]).toMatchObject({ color: { b: expect.closeTo(0.4, 3) } });
    expect(writing(doc, shape).fills[0]).toMatchObject({ color: { r: 1, g: 1, b: 1 } });
  });

  it('shows shapes there are none of here as the nearest, and says so', async () => {
    const { doc, notConverted } = await read([item(1, 'SHAPE_WITH_TEXT', 0, 0, 100, 100, { shapeWithTextType: 'ENG_QUEUE' }), item(2, 'SHAPE_WITH_TEXT', 200, 0, 100, 100, { shapeWithTextType: 'NEW_SHAPE' })]);
    expect(kinds(doc, 'SHAPE').map((node) => node.board)).toEqual(expect.arrayContaining([{ type: 'SHAPE', shape: 'CYLINDER' }, { type: 'SHAPE', shape: 'RECTANGLE' }]));
    expect(notConverted.join()).toContain('ENG_QUEUE');
    expect(notConverted.join()).toContain('NEW_SHAPE');
  });

  it('fastens connectors to what they join, with their text on them', async () => {
    const { doc } = await read(joined());
    const connector = layers(doc).find(isConnector)!;
    const [note] = kinds(doc, 'STICKY') as [FrameNode];
    const [shape] = kinds(doc, 'SHAPE') as [FrameNode];
    expect(connector.connector).toEqual({ start: { nodeId: note.id, side: 'RIGHT' }, end: { nodeId: shape.id, side: 'AUTO' }, route: 'ELBOW' });
    expect(connector).toMatchObject({ startArrow: 'NONE', endArrow: 'LINE' });
    const [from, to] = connectorPoints(doc, connector.id)!;
    expect(from).toEqual({ x: 240, y: 120 });
    expect(to).toEqual({ x: 600, y: 100 });
    const label = doc.nodes[connectorLabelOf(doc, connector.id)!] as LayerNode;
    expect(writing(doc, label).characters).toBe('goes to');
    const box = getWorldBounds(doc, label.id);
    expect(box.x + box.width / 2).toBeCloseTo(420, 0);
    // On top of everything beside it.
    expect(getChildIds(doc, label.parentId).at(-1)).toBe(label.id);
  });

  it('leaves an end without a layer where it is, given in the parent or in the connector’s own box', async () => {
    for (const [start, end] of [[{ x: 1000, y: 500 }, { x: 1200, y: 600 }], [{ x: 0, y: 0 }, { x: 200, y: 100 }]]) {
      const { doc } = await read([item(1, 'CONNECTOR', 1000, 500, 200, 100, { connectorStart: { position: start! }, connectorEnd: { position: end! }, connectorLineStyle: 'STRAIGHT' })]);
      const connector = layers(doc).find(isConnector)!;
      expect(connectorPoints(doc, connector.id)).toEqual([{ x: 1000, y: 500 }, { x: 1200, y: 600 }]);
      expect(connector.connector).toEqual({ start: null, end: null, route: 'STRAIGHT' });
    }
  });

  it('puts what is off the middle of a connector on its half', async () => {
    const changes = joined();
    Object.assign(changes[2]!, { connectorTextMidpoint: { section: 'MIDDLE_TO_START', offset: 0.5 } });
    const { doc } = await read(changes);
    expect(kinds(doc, 'LABEL')[0]!.board).toMatchObject({ at: 0.25 });
  });

  it('holds up against damaged and hostile values', async () => {
    const loop = [
      item(1, 'CONNECTOR', 0, 0, 100, 100, { connectorStart: { endpointNodeID: g(1) }, connectorEnd: { endpointNodeID: g(2) } }),
      item(2, 'CONNECTOR', 0, 0, NaN, 100, { connectorStart: { endpointNodeID: g(1), position: { x: NaN, y: Infinity } }, connectorEnd: { endpointNodeID: g(99) }, ...said('x'), connectorTextMidpoint: { section: 'MIDDLE_TO_END', offset: 1e30 } }),
      item(3, 'STICKY', NaN, 0, -5, 0, said('')),
      item(4, 'SHAPE_WITH_TEXT', 0, 0, 0, 0, {}),
      item(5, 'CONNECTOR', 0, 0, 1, 1, { parentIndex: { guid: g(3), position: 'a' }, connectorStart: { endpointNodeID: g(3) } }),
    ];
    const { doc } = await read(loop);
    for (const node of layers(doc)) for (const value of [node.x, node.y, node.width, node.height]) expect(Number.isFinite(value)).toBe(true);
    const connectors = layers(doc).filter(isConnector);
    expect(connectors).toHaveLength(3);
    expect(connectors.slice(0, 2).every((node) => !node.connector.start && !node.connector.end)).toBe(true);
    expect(kinds(doc, 'LABEL')[0]!.board).toMatchObject({ at: 0.5 });
  });

  it('is kept by Evora’s own files', async () => {
    const { doc } = await read(joined());
    const now = '2026-01-01T00:00:00.000Z';
    const again = parseFile(JSON.parse(serializeFile(toFile(doc, { createdAt: now, updatedAt: now })))).file.document;
    expect(again.nodes).toEqual(doc.nodes);
  });

  it('opens a board of thousands of notes and connectors without the time growing with the square', async () => {
    const board = (count: number): KiwiObject[] => {
      const out: KiwiObject[] = [];
      for (let i = 0; i < count; i++) out.push(item(i + 1, 'STICKY', (i % 50) * 400, Math.floor(i / 50) * 400, 240, 240, said(`Note ${i}`)));
      for (let i = 1; i < count; i++) out.push(item(count + i, 'CONNECTOR', 0, 0, 1, 1, { connectorStart: { endpointNodeID: g(i) }, connectorEnd: { endpointNodeID: g(i + 1) }, ...said('then') }));
      return out;
    };
    const time = async (count: number): Promise<number> => {
      const changes = board(count);
      const from = performance.now();
      const { doc } = await read(changes);
      expect(kinds(doc, 'LABEL')).toHaveLength(count - 1);
      return performance.now() - from;
    };
    await time(100);
    const small = await time(500);
    const large = await time(2000);
    console.info(`FigJam: 500 notes ${Math.round(small)} ms, 2000 notes ${Math.round(large)} ms`);
    expect(large).toBeLessThan(Math.max(2000, small * 10));
  }, 60_000);
});
