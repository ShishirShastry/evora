import type { BoardStamp } from '../document/boardTypes';
import { createLayer, solidPaint } from '../document/factory';
import { setNodes } from '../document/mutate';
import type { Document, NodeId, RGB, VectorNode } from '../document/schema';
import { networkFromSubpaths, parsePathData } from '../import/pathData';
import type { Point } from '../math/geometry';
import { applyToPoint, invert } from '../math/matrix';
import { addLayer } from '../ops/nodes';
import { freshKeys } from '../order';
import { getWorldMatrix } from '../scene/tree';
import { fitVectorNode } from '../vector/fit';

/**
 * Stamps: small marks put on a whiteboard with one click. Each is a frame of
 * a few vector layers, drawn for Evora in a box of 48 by 48, so it is sharp
 * at any size and needs no font and no picture.
 */

export const STAMP_SIZE = 48;

/** One path of a stamp: filled, or drawn with a line of the given width. */
export interface StampPart {
  path: string;
  color: string;
  line?: number;
}

const INK = '#2b2b33';
/** The disc every stamp sits on, with a white rim that sets it off from what is under it. */
const disc = (color: string): StampPart[] => [
  { path: 'M24 1C36.7 1 47 11.3 47 24C47 36.7 36.7 47 24 47C11.3 47 1 36.7 1 24C1 11.3 11.3 1 24 1Z', color: '#ffffff' },
  { path: 'M24 4C35 4 44 13 44 24C44 35 35 44 24 44C13 44 4 35 4 24C4 13 13 4 24 4Z', color },
];
const eye = (x: number, y: number, rx = 2.4, ry = 3): StampPart => ({
  path: `M${x - rx} ${y}A${rx} ${ry} 0 0 1 ${x + rx} ${y}A${rx} ${ry} 0 0 1 ${x - rx} ${y}Z`,
  color: INK,
});
const THUMB = 'M20 21.5L25 11.5C28 11.5 29.5 13.5 29 16.5L28.2 20.5H34C36 20.5 37.3 22.2 36.8 24.1L34.6 32.6C34.2 34.1 33 35 31.4 35H20ZM12.5 21.5H17.5V35H12.5Z';
const upsideDown = (path: string): string => {
  let axis = 0;
  let command = '';
  return path.replace(/[A-Z]|[\d.]+/g, (token) => {
    if (/[A-Z]/.test(token)) {
      command = token;
      axis = command === 'V' ? 1 : 0;
      return token;
    }
    const y = command === 'V' || (command !== 'H' && axis % 2 === 1);
    axis++;
    return y ? String(Math.round((46.5 - Number(token)) * 100) / 100) : token;
  });
};

const STAMPS: Readonly<Record<BoardStamp, readonly StampPart[]>> = {
  THUMBS_UP: [...disc('#2f7de1'), { path: THUMB, color: '#ffffff' }],
  THUMBS_DOWN: [...disc('#7a7a86'), { path: upsideDown(THUMB), color: '#ffffff' }],
  HEART: [...disc('#ffd3e2'), { path: 'M24 35.5C17 30.5 12 26 12 20.5C12 16.8 14.8 14 18.2 14C20.7 14 22.9 15.3 24 17.4C25.1 15.3 27.3 14 29.8 14C33.2 14 36 16.8 36 20.5C36 26 31 30.5 24 35.5Z', color: '#e0315f' }],
  STAR: [...disc('#4b3fa7'), { path: 'M24 11L27.8 19L36.5 20.1L30.1 26.1L31.7 34.8L24 30.6L16.3 34.8L17.9 26.1L11.5 20.1L20.2 19Z', color: '#ffd23f' }],
  CHECK: [...disc('#23a05a'), { path: 'M14.5 24.8L21 31.2L33.5 17.8', color: '#ffffff', line: 5 }],
  CROSS: [...disc('#e04a3a'), { path: 'M16.5 16.5L31.5 31.5M31.5 16.5L16.5 31.5', color: '#ffffff', line: 5 }],
  QUESTION: [...disc('#8b4fd6'), { path: 'M18 19.2C18 15.6 20.6 13.4 24 13.4C27.4 13.4 30 15.6 30 18.8C30 23 24.2 23.4 24.2 28', color: '#ffffff', line: 4.4 }, { path: 'M21.4 34A2.7 2.7 0 0 1 26.8 34A2.7 2.7 0 0 1 21.4 34Z', color: '#ffffff' }],
  ATTENTION: [...disc('#f08a24'), { path: 'M24 13.6V26.4', color: '#ffffff', line: 5 }, { path: 'M21.2 33.6A2.8 2.8 0 0 1 26.8 33.6A2.8 2.8 0 0 1 21.2 33.6Z', color: '#ffffff' }],
  PLUS_ONE: [...disc('#0f9a8c'), { path: 'M12.5 24H23.5M18 18.5V29.5M28 19.2L32.5 16V32', color: '#ffffff', line: 4 }],
  SMILE: [...disc('#ffcf40'), eye(17.5, 20), eye(30.5, 20), { path: 'M15 27.5C17 32 20.2 34 24 34C27.8 34 31 32 33 27.5', color: INK, line: 2.8 }],
  LAUGH: [...disc('#ffcf40'), { path: 'M13.5 21L17.5 17.5L21.5 21M26.5 21L30.5 17.5L34.5 21', color: INK, line: 2.8 }, { path: 'M14.5 25.5H33.5C33.5 32 29.6 36 24 36C18.4 36 14.5 32 14.5 25.5Z', color: INK }, { path: 'M18.4 33C20 31.4 22 30.8 24 30.8C26 30.8 28 31.4 29.6 33C28 35 26.1 36 24 36C21.9 36 20 35 18.4 33Z', color: '#f0605a' }],
  SURPRISE: [...disc('#ffcf40'), eye(17.5, 19.5), eye(30.5, 19.5), eye(24, 30.5, 3.8, 4.8)],
  FIRE: [...disc('#ffe3c2'), { path: 'M25.5 9.5C26.5 15 34 18.5 34 26.8C34 33 29.6 37.5 24 37.5C18.4 37.5 14 33.2 14 27.2C14 23.4 15.8 20.6 18 18.6C18.2 20.8 19 22.2 20.6 23C20.2 17.6 21.6 12.8 25.5 9.5Z', color: '#ef5a29' }, { path: 'M24.4 23.5C25.4 26.2 28.8 27.6 28.8 31.4C28.8 34.4 26.8 36.4 24 36.4C21.2 36.4 19.2 34.4 19.2 31.6C19.2 28.2 23 27 24.4 23.5Z', color: '#ffc53d' }],
  IDEA: [...disc('#34507a'), { path: 'M24 10.5C29.6 10.5 33.5 14.5 33.5 19.6C33.5 24.6 29.4 26 28.8 30H19.2C18.6 26 14.5 24.6 14.5 19.6C14.5 14.5 18.4 10.5 24 10.5Z', color: '#ffd94f' }, { path: 'M20 33.4H28M21.8 37H26.2', color: '#ffffff', line: 2.6 }],
};

export const STAMP_LABELS: Readonly<Record<BoardStamp, string>> = {
  THUMBS_UP: 'Thumbs up',
  THUMBS_DOWN: 'Thumbs down',
  HEART: 'Heart',
  STAR: 'Gold star',
  CHECK: 'Done',
  CROSS: 'Cross',
  QUESTION: 'Question',
  ATTENTION: 'Attention',
  PLUS_ONE: 'Plus one',
  SMILE: 'Smile',
  LAUGH: 'Laugh',
  SURPRISE: 'Surprise',
  FIRE: 'Fire',
  IDEA: 'Idea',
};

export const stampParts = (stamp: BoardStamp): readonly StampPart[] => STAMPS[stamp];

const rgb = (hex: string): RGB => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255 });

/** Puts a stamp on a page (or into a frame) with its middle at a point of the page. */
export function addStamp(doc: Document, parentId: NodeId, stamp: BoardStamp, center: Point): { doc: Document; id: NodeId } {
  const at = applyToPoint(invert(getWorldMatrix(doc, parentId)), { x: center.x - STAMP_SIZE / 2, y: center.y - STAMP_SIZE / 2 });
  const frame = addLayer(doc, 'FRAME', parentId, {
    name: STAMP_LABELS[stamp],
    board: { type: 'STAMP', stamp },
    ...at,
    width: STAMP_SIZE,
    height: STAMP_SIZE,
    fills: [],
    clipsContent: false,
  });
  const parts = STAMPS[stamp];
  const keys = freshKeys(parts.length);
  const layers: Record<NodeId, VectorNode> = {};
  parts.forEach(({ path, color, line }, i) => {
    const paint = [solidPaint(rgb(color))];
    const drawn = createLayer('VECTOR', frame.id, keys[i] as string, {
      name: 'Mark',
      network: networkFromSubpaths(parsePathData(path)),
      fills: line ? [] : paint,
      strokes: line ? paint : [],
      ...(line ? { strokeWeight: line, strokeAlign: 'CENTER', strokeCap: 'ROUND', strokeJoin: 'ROUND' } : {}),
      // Drawn bigger or smaller with the stamp.
      constraints: { horizontal: 'SCALE', vertical: 'SCALE' },
    }) as VectorNode;
    const fitted = fitVectorNode({ ...drawn, x: 0, y: 0, width: 0, height: 0 });
    layers[fitted.id] = fitted;
  });
  return { doc: setNodes(frame.doc, layers), id: frame.id };
}
