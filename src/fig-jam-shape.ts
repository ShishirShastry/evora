import { deflateRawSync } from 'node:zlib';
import { compileSchema, encodeBinarySchema, FIG_SCHEMA, parseSchemaText, type KiwiObject } from './core';

/** Builds FigJam boards for tests, with the names of the schema in Figma's design files. Not a file FigJam made. */

const BOARD_FIELDS = `
enum ShapeWithTextType { SQUARE = 0; ELLIPSE = 1; DIAMOND = 2; ENG_DATABASE = 8; ENG_QUEUE = 9; HEXAGON = 18; NEW_SHAPE = 90; }
enum ConnectorMagnet { NONE = 0; AUTO = 1; TOP = 2; LEFT = 3; BOTTOM = 4; RIGHT = 5; CENTER = 6; }
enum ConnectorLineStyle { ELBOWED = 0; STRAIGHT = 1; CURVED = 2; }
enum ConnectorTextSection { MIDDLE_TO_START = 0; MIDDLE_TO_END = 1; }
enum BoardEditorType { DESIGN = 0; WHITEBOARD = 1; }
message ConnectorEndpoint { GUID endpointNodeID = 1; Vector position = 2; ConnectorMagnet magnet = 3; }
message ConnectorTextMidpoint { ConnectorTextSection section = 1; float offset = 2; }
`;
const schema = parseSchemaText(
  FIG_SCHEMA.replace(
    'message NodeChange {',
    'message NodeChange { ShapeWithTextType shapeWithTextType = 9001; ConnectorEndpoint connectorStart = 9002; ConnectorEndpoint connectorEnd = 9003; ConnectorLineStyle connectorLineStyle = 9004; StrokeCap connectorStartCap = 9005; StrokeCap connectorEndCap = 9006; ConnectorTextMidpoint connectorTextMidpoint = 9007; BoardEditorType pageType = 9008;',
  ) + BOARD_FIELDS,
);

export function canvasOf(nodeChanges: KiwiObject[], header = 'fig-jam.'): Uint8Array {
  const parts = [encodeBinarySchema(schema), compileSchema(schema).encode('Message', { type: 'NODE_CHANGES', nodeChanges, blobs: [] })].map((bytes) => new Uint8Array(deflateRawSync(bytes)));
  const canvas = new Uint8Array(12 + parts.reduce((sum, part) => sum + 4 + part.length, 0));
  const view = new DataView(canvas.buffer);
  canvas.set(new TextEncoder().encode(header));
  view.setUint32(8, 101, true);
  let at = 12;
  for (const part of parts) {
    view.setUint32(at, part.length, true);
    canvas.set(part, at + 4);
    at += 4 + part.length;
  }
  return canvas;
}

export const g = (localID: number): KiwiObject => ({ sessionID: 1, localID });
export const base = (page: KiwiObject = {}): KiwiObject[] => [
  { guid: { sessionID: 0, localID: 0 }, type: 'DOCUMENT', name: 'Document' },
  { guid: { sessionID: 0, localID: 1 }, type: 'CANVAS', name: 'Board', parentIndex: { guid: { sessionID: 0, localID: 0 }, position: 'a' }, ...page },
];
let next = 0;
export const item = (id: number, type: string, x: number, y: number, width: number, height: number, more: KiwiObject = {}): KiwiObject => ({
  guid: g(id),
  type,
  parentIndex: { guid: { sessionID: 0, localID: 1 }, position: `b${String(next++).padStart(6, '0')}` },
  size: { x: width, y: height },
  transform: { m00: 1, m01: 0, m02: x, m10: 0, m11: 1, m12: y },
  ...more,
});
export const solid = (r: number, gr: number, b: number): KiwiObject[] => [{ type: 'SOLID', color: { r, g: gr, b, a: 1 }, opacity: 1, visible: true }];
export const said = (characters: string): KiwiObject => ({ textData: { characters }, fontSize: 24 });

/** A note and a shape with a connector from one to the other, written on. */
export const joined = (): KiwiObject[] => [
  item(1, 'STICKY', 0, 0, 240, 240, { ...said('Idea'), fillPaints: solid(1, 0.8, 0.9) }),
  item(2, 'SHAPE_WITH_TEXT', 600, 40, 200, 120, { ...said('Store'), shapeWithTextType: 'ENG_DATABASE', fillPaints: solid(0.1, 0.1, 0.4), strokePaints: solid(1, 0, 0), strokeWeight: 4 }),
  item(3, 'CONNECTOR', 240, 100, 360, 1, { ...said('goes to'), connectorStart: { endpointNodeID: g(1), magnet: 'RIGHT' }, connectorEnd: { endpointNodeID: g(2), magnet: 'AUTO' }, connectorLineStyle: 'ELBOWED', connectorEndCap: 'ARROW_LINES' }),
];
