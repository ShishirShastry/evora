import { authorName, type BoardItem, type BoardShape, type BoardSide, type Connector, type ConnectorRoute } from '../document/boardTypes';
import { createLayer, solidPaint } from '../document/factory';
import { patchNodes, setNodes } from '../document/mutate';
import { isFrame, isPage, isText, type DesignNode, type Document, type FrameNode, type LayerPatch, type LayerType, type NodeId, type RGB, type TextNode } from '../document/schema';
import { createId } from '../ids';
import { rectsIntersect, type Point, type Rect } from '../math/geometry';
import { applyToPoint, invert } from '../math/matrix';
import { addLayer, duplicateNodes } from '../ops/nodes';
import { insertionKeys } from '../ops/ordering';
import { freshKeys } from '../order';
import { moveNodesBy } from '../ops/transform';
import { getAncestorIds, getChildIds, getPageIdOf, getWorldBounds, getWorldMatrix } from '../scene/tree';
import { fractionNear } from '../vector/network';
import { boardOutline, outlineShape } from './shapes';
import { STAMP_LABELS } from './stamps';
import { addConnector, connectorLabelId, isConnector } from './connectors';

/**
 * Sticky notes and shapes with text. Each is a frame that lays out one text
 * in its middle: a sticky note is as tall as its text needs, and a shape
 * holds the outline it shows as a layer that stretches with it.
 */

export type BoardItemNode = FrameNode & { board: BoardItem };

export function isBoardItem(node: DesignNode | undefined): node is BoardItemNode {
  return isFrame(node) && node.board !== undefined;
}

/** What a sticky note or shape is called until something is written on it. */
export function boardItemLabel(item: BoardItem): string {
  switch (item.type) {
    case 'STICKY':
      return 'Sticky note';
    case 'SHAPE':
      return SHAPE_LABELS[item.shape];
    case 'STAMP':
      return STAMP_LABELS[item.stamp];
    case 'LABEL':
      return 'Connector text';
  }
}

export interface BoardColor {
  name: string;
  fill: RGB;
  /** The outline of a shape in this colour. */
  line: RGB;
}

const hexToRgb = (hex: string): RGB => {
  const value = parseInt(hex.slice(1), 16);
  return { r: (value >> 16) / 255, g: ((value >> 8) & 255) / 255, b: (value & 255) / 255 };
};
const color = (name: string, fill: string, line: string): BoardColor => ({ name, fill: hexToRgb(fill), line: hexToRgb(line) });

/** The colours of sticky notes and shapes: all light enough for dark writing. */
export const BOARD_COLORS: readonly BoardColor[] = [
  color('Yellow', '#ffe08a', '#b98a00'),
  color('Orange', '#ffc48f', '#c2600c'),
  color('Red', '#ffb3ab', '#c4382b'),
  color('Pink', '#ffbde0', '#bd3a85'),
  color('Purple', '#d9c5ff', '#7647c9'),
  color('Blue', '#b0dbff', '#1a72bd'),
  color('Teal', '#aeeadf', '#0f8474'),
  color('Green', '#bdebb0', '#3a8a24'),
  color('Gray', '#dcdce0', '#66666f'),
  color('White', '#ffffff', '#2c2c33'),
];

export const BOARD_INK: RGB = hexToRgb('#1e1e23');
export const STICKY_SIZE = 200;
export const SHAPE_SIZE = { width: 180, height: 110 };
export const SHAPE_LABELS: Readonly<Record<BoardShape, string>> = {
  RECTANGLE: 'Rectangle',
  ROUNDED: 'Rounded rectangle',
  ELLIPSE: 'Ellipse',
  DIAMOND: 'Diamond',
  TRIANGLE: 'Triangle',
  TRIANGLE_DOWN: 'Triangle pointing down',
  PARALLELOGRAM: 'Parallelogram',
  TRAPEZOID: 'Trapezoid',
  PENTAGON: 'Pentagon',
  HEXAGON: 'Hexagon',
  OCTAGON: 'Octagon',
  STAR: 'Star',
  PLUS: 'Plus',
  CHEVRON: 'Chevron',
  ARROW_LEFT: 'Left arrow',
  ARROW_RIGHT: 'Right arrow',
  CYLINDER: 'Database',
  DOCUMENT: 'Document',
  FOLDER: 'Folder',
  PROCESS: 'Predefined process',
  MANUAL_INPUT: 'Manual input',
  SHIELD: 'Shield',
  SPEECH: 'Speech bubble',
};

/** What a new connector looks like. Its corners, where it has any, are a little round. */
export function connectorProps(route: ConnectorRoute): LayerPatch & { connector: Connector } {
  return {
    name: 'Connector',
    strokes: [solidPaint(BOARD_INK)],
    strokeWeight: 2,
    strokeAlign: 'CENTER',
    strokeJoin: 'ROUND',
    endArrow: 'LINE',
    connector: { start: null, end: null, route },
  };
}

/** The outline layer of a shape. */
function outlineOf(shape: BoardShape, size: { width: number; height: number }): { type: LayerType; props: LayerPatch } {
  switch (shape) {
    case 'ELLIPSE':
      return { type: 'ELLIPSE', props: {} };
    case 'DIAMOND':
      return { type: 'POLYGON', props: { pointCount: 4 } };
    case 'ROUNDED':
      return { type: 'RECTANGLE', props: { cornerRadius: 16 } };
    case 'RECTANGLE':
      return { type: 'RECTANGLE', props: { cornerRadius: 0 } };
    default: {
      const outline = outlineShape(shape);
      return { type: 'VECTOR', props: { network: boardOutline(outline?.path ?? '', size.width, size.height), strokeJoin: 'ROUND' } };
    }
  }
}

/** What has a colour of its own and is written in: a sticky note or a shape. (Stamps are made by `addStamp`, what is written on a connector by `addConnectorLabel`.) */
export type NoteItem = Extract<BoardItem, { type: 'STICKY' | 'SHAPE' }>;
export type NoteNode = FrameNode & { board: NoteItem };

export function isNote(node: DesignNode | undefined): node is NoteNode {
  return isBoardItem(node) && (node.board.type === 'STICKY' || node.board.type === 'SHAPE');
}

/** Room round the text: an ellipse and a diamond have less of it in their corners. */
function paddingOf(item: NoteItem, { width, height }: { width: number; height: number }): LayerPatch {
  const outline = item.type === 'SHAPE' ? outlineShape(item.shape) : null;
  if (outline) {
    const { TOP, RIGHT, BOTTOM, LEFT } = outline.padding;
    return { paddingTop: Math.round(TOP * height) + 6, paddingRight: Math.round(RIGHT * width) + 6, paddingBottom: Math.round(BOTTOM * height) + 6, paddingLeft: Math.round(LEFT * width) + 6 };
  }
  const side = item.type === 'STICKY' ? 20 : item.shape === 'DIAMOND' ? Math.round(width / 4) : item.shape === 'ELLIPSE' ? Math.round(width / 7) : 12;
  const top = item.type === 'STICKY' ? 20 : 8;
  return { paddingLeft: side, paddingRight: side, paddingTop: top, paddingBottom: top };
}

/** Adds a sticky note or a shape over `rect`, given on the page, on top of what is in `parentId`. */
export function addBoardItem(doc: Document, parentId: NodeId, item: NoteItem, rect: Rect, look: BoardColor): { doc: Document; id: NodeId; textId: NodeId } {
  const at = applyToPoint(invert(getWorldMatrix(doc, parentId)), rect);
  const sticky = item.type === 'STICKY';
  const frame = addLayer(doc, 'FRAME', parentId, {
    name: boardItemLabel(item),
    // Who wrote it is put on below, once it has been looked at.
    board: item.type === 'STICKY' ? { type: 'STICKY' } : item,
    x: at.x,
    y: at.y,
    width: rect.width,
    height: rect.height,
    fills: sticky ? [solidPaint(look.fill)] : [],
    clipsContent: false,
    cornerRadius: sticky ? 4 : 0,
    effects: sticky ? [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0 }, opacity: 0.18, offsetX: 0, offsetY: 3, blur: 8, spread: 0, visible: true }] : [],
    layoutMode: 'VERTICAL',
    primaryAxisAlignItems: 'CENTER',
    counterAxisAlignItems: 'CENTER',
    layoutSizingHorizontal: 'FIXED',
    // A note grows with what is written on it, and is never less than its first size.
    layoutSizingVertical: sticky ? 'HUG' : 'FIXED',
    minHeight: sticky ? rect.height : null,
    ...paddingOf(item, rect),
  });
  let next = frame.doc;
  if (item.type === 'SHAPE') {
    const { type, props } = outlineOf(item.shape, rect);
    next = addLayer(next, type, frame.id, outlineProps({ width: rect.width, height: rect.height }, props, look)).doc;
  }
  const text = addLayer(next, 'TEXT', frame.id, {
    name: 'Text',
    characters: '',
    width: Math.max(1, rect.width - 40),
    fontSize: sticky ? 20 : 16,
    fills: [solidPaint(BOARD_INK)],
    textAlign: 'CENTER',
    textAutoResize: 'HEIGHT',
    layoutSizingHorizontal: 'FILL',
  });
  const author = item.type === 'STICKY' ? authorName(item.author) : null;
  return { doc: author ? setAuthor(text.doc, frame.id, author) : text.doc, id: frame.id, textId: text.id };
}

/** Room under the writing for the author's name. */
const AUTHOR_ROOM = 20;

/** The layer of a sticky note with its author's name: the text that does not take part in the note's layout. */
function authorLayer(doc: Document, id: NodeId): TextNode | null {
  for (const childId of getChildIds(doc, id)) {
    const child = doc.nodes[childId];
    if (isText(child) && child.layoutPositioning === 'ABSOLUTE') return child;
  }
  return null;
}

/** Says on a sticky note who wrote it, or, with null, says nothing of it. What is not a name to show (`authorName`) is not kept. */
export function setAuthor(doc: Document, id: NodeId, name: string | null): Document {
  const node = doc.nodes[id];
  if (!isBoardItem(node) || node.board.type !== 'STICKY') return doc;
  const author = authorName(name);
  const old = authorLayer(doc, id);
  const plain = paddingOf({ type: 'STICKY' }, node).paddingBottom ?? 0;
  if (!author) return patchNodes(old ? setNodes(doc, { [old.id]: null }) : doc, { [id]: { board: { type: 'STICKY' }, paddingBottom: plain } });
  let next = patchNodes(doc, { [id]: { board: { type: 'STICKY', author }, paddingBottom: plain + AUTHOR_ROOM } });
  if (old) return patchNodes(next, { [old.id]: { characters: author, styleRanges: [], visible: true } });
  next = addLayer(next, 'TEXT', id, {
    name: 'Author',
    characters: author,
    x: 20,
    y: node.height - 12 - 16,
    width: Math.max(1, node.width - 40),
    height: 16,
    fontSize: 12,
    opacity: 0.65,
    fills: [solidPaint(BOARD_INK)],
    textAutoResize: 'NONE',
    textTruncation: 'ENDING',
    maxLines: 1,
    layoutPositioning: 'ABSOLUTE',
    constraints: { horizontal: 'STRETCH', vertical: 'MAX' },
  }).doc;
  return next;
}

/** Shows or hides the author's name on sticky notes. The name is kept, to be shown again. */
export function showAuthors(doc: Document, ids: readonly NodeId[], shown: boolean): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!isBoardItem(node) || node.board.type !== 'STICKY' || !node.board.author || !node.board.authorHidden === shown) continue;
    const layer = authorLayer(doc, id);
    const { author } = node.board;
    patches[id] = { board: { type: 'STICKY', author, ...(shown ? {} : { authorHidden: true as const }) }, paddingBottom: Math.max(0, node.paddingBottom + (shown ? AUTHOR_ROOM : -AUTHOR_ROOM)) };
    if (layer) patches[layer.id] = { visible: shown };
  }
  return patchNodes(doc, patches);
}

function outlineProps(size: { width: number; height: number }, props: LayerPatch, look: BoardColor): LayerPatch {
  return {
    name: 'Shape',
    x: 0,
    y: 0,
    width: size.width,
    height: size.height,
    fills: [solidPaint(look.fill)],
    strokes: [solidPaint(look.line)],
    strokeWeight: 2,
    layoutPositioning: 'ABSOLUTE',
    constraints: { horizontal: 'STRETCH', vertical: 'STRETCH' },
    ...props,
  };
}

/** How near the middle of a connector writing is put right in the middle. */
const MIDDLE = 0.12;

/** Something to write on a connector, with nothing in it yet: at a point of the page, or in the middle of its path. */
export function addConnectorLabel(doc: Document, connectorId: NodeId, near?: Point): { doc: Document; id: NodeId; textId: NodeId } | null {
  const connector = doc.nodes[connectorId];
  const pageId = getPageIdOf(doc, connectorId);
  const page = doc.nodes[pageId ?? ''];
  if (!isConnector(connector) || !isPage(page)) return null;
  const clicked = near ? fractionNear(connector.network, applyToPoint(invert(getWorldMatrix(doc, connectorId)), near)) : 0.5;
  const at = Math.abs(clicked - 0.5) < MIDDLE ? 0.5 : clicked;
  const first = connectorLabelId(connectorId);
  const id = doc.nodes[first] ? createId() : first;
  const textId = `${id}-text`;
  // Over the connector and everything it was put over.
  const siblings = getChildIds(doc, connector.parentId);
  const { keys, rekeyed } = insertionKeys(doc, connector.parentId, siblings.length, 1);
  const frame = createLayer('FRAME', connector.parentId, keys[0] as string, {
    name: 'Connector text',
    board: { type: 'LABEL', of: connectorId, at },
    // Of the page's colour, so that the line does not run through the writing.
    fills: [solidPaint({ ...page.backgroundColor })],
    clipsContent: false,
    cornerRadius: 4,
    layoutMode: 'VERTICAL',
    primaryAxisAlignItems: 'CENTER',
    counterAxisAlignItems: 'CENTER',
    layoutSizingHorizontal: 'HUG',
    layoutSizingVertical: 'HUG',
    paddingLeft: 6,
    paddingRight: 6,
    paddingTop: 2,
    paddingBottom: 2,
  });
  const text = createLayer('TEXT', id, freshKeys(1)[0] as string, {
    name: 'Text',
    characters: '',
    fontSize: 14,
    fills: [solidPaint(BOARD_INK)],
    textAlign: 'CENTER',
    textAutoResize: 'WIDTH_AND_HEIGHT',
  });
  const made = setNodes(patchNodes(doc, rekeyed), { [id]: { ...frame, id }, [textId]: { ...text, id: textId } });
  return { doc: made, id, textId };
}

/** The text of a sticky note, a shape or a connector's writing. */
export function boardTextOf(doc: Document, id: NodeId): TextNode | null {
  for (const childId of getChildIds(doc, id)) {
    const child = doc.nodes[childId];
    if (isText(child) && child.layoutPositioning !== 'ABSOLUTE') return child;
  }
  return null;
}

/** The sticky note or shape a layer is, or is in. */
export function boardItemAt(doc: Document, id: NodeId): NodeId | null {
  return [id, ...getAncestorIds(doc, id)].find((each) => isBoardItem(doc.nodes[each])) ?? null;
}

/** The layer that shows a shape's outline: the first in it that is not its text. */
function outlineId(doc: Document, id: NodeId): NodeId | null {
  return getChildIds(doc, id).find((childId) => !isText(doc.nodes[childId])) ?? null;
}

/** The fill of a sticky note or shape, for showing which colour is chosen. */
export function boardFillOf(doc: Document, id: NodeId): RGB | null {
  const node = doc.nodes[id];
  if (!isNote(node)) return null;
  const from = node.board.type === 'STICKY' ? node : doc.nodes[outlineId(doc, id) ?? ''];
  const paint = from && from.type !== 'PAGE' ? from.fills.find((fill) => fill.visible) : undefined;
  return paint?.type === 'SOLID' ? paint.color : null;
}

export function setBoardColor(doc: Document, ids: readonly NodeId[], look: BoardColor): Document {
  const patches: Record<NodeId, LayerPatch> = {};
  for (const id of ids) {
    const node = doc.nodes[id];
    if (!isNote(node)) continue;
    if (node.board.type === 'STICKY') patches[id] = { fills: [solidPaint(look.fill)] };
    else {
      const outline = outlineId(doc, id);
      if (outline) patches[outline] = { fills: [solidPaint(look.fill)], strokes: [solidPaint(look.line)] };
    }
  }
  return patchNodes(doc, patches);
}

/** Gives shapes another outline, keeping their size, colours and text. */
export function setBoardShape(doc: Document, ids: readonly NodeId[], shape: BoardShape): Document {
  let next = doc;
  for (const id of ids) {
    const node = next.nodes[id];
    if (!isBoardItem(node) || node.board.type !== 'SHAPE' || node.board.shape === shape) continue;
    const old = next.nodes[outlineId(next, id) ?? ''];
    const item: NoteItem = { type: 'SHAPE', shape };
    // Still called after its old shape: called after the new one.
    const renamed = node.name === SHAPE_LABELS[node.board.shape] ? { name: SHAPE_LABELS[shape] } : {};
    next = patchNodes(next, { [id]: { board: item, ...paddingOf(item, node), ...renamed } });
    if (!old || old.type === 'PAGE') continue;
    const { type, props } = outlineOf(shape, node);
    const made = createLayer(type, id, old.order, {
      ...outlineProps(node, props, BOARD_COLORS[0] as BoardColor),
      name: old.name,
      fills: old.fills,
      strokes: old.strokes,
      strokeWeight: old.strokeWeight,
      strokeAlign: old.strokeAlign,
      dashPattern: old.dashPattern,
      effects: old.effects,
      opacity: old.opacity,
    });
    next = setNodes(next, { [old.id]: null, [made.id]: made });
  }
  return next;
}

/** The room between a sticky note or shape and the next one made from it. */
export const NEXT_GAP = 80;

/** Another sticky note or shape like this one, with nothing written in it, on a side of it and joined to it. */
export function addNextItem(doc: Document, pageId: NodeId, id: NodeId, side: BoardSide, route: ConnectorRoute, author: string | null = null): { doc: Document; id: NodeId; textId: NodeId } | null {
  const node = doc.nodes[id];
  if (!isNote(node)) return null;
  const copied = duplicateNodes(doc, [id]);
  const madeId = copied.ids[0];
  const text = madeId ? boardTextOf(copied.doc, madeId) : null;
  if (!madeId || !text) return null;
  const box = getWorldBounds(doc, id);
  // A note that has grown with its text is followed by one of the size notes start at.
  const height = node.layoutSizingVertical === 'HUG' ? Math.min(box.height, node.minHeight ?? box.height) : box.height;
  const dx = side === 'RIGHT' ? box.width + NEXT_GAP : side === 'LEFT' ? -box.width - NEXT_GAP : 0;
  const dy = side === 'BOTTOM' ? box.height + NEXT_GAP : side === 'TOP' ? -height - NEXT_GAP : 0;
  // Beside the ones already made on that side, not over them.
  const taken = getChildIds(doc, node.parentId).filter((each) => each !== id && !isConnector(doc.nodes[each])).map((each) => getWorldBounds(doc, each));
  let aside = 0;
  const across = side === 'LEFT' || side === 'RIGHT';
  for (let tries = 0; tries < 50; tries++) {
    const place = { x: box.x + dx + (across ? 0 : aside), y: box.y + dy + (across ? aside : 0), width: box.width, height };
    if (!taken.some((other) => rectsIntersect(place, other))) break;
    aside += (across ? height : box.width) + NEXT_GAP / 2;
  }
  let next = patchNodes(copied.doc, { [madeId]: { height: node.height - box.height + height, reactions: [], annotations: [], name: boardItemLabel(node.board) }, [text.id]: { characters: '', styleRanges: [] } });
  next = moveNodesBy(next, [madeId], dx + (across ? 0 : aside), dy + (across ? aside : 0));
  // It is whoever makes it who writes on it.
  next = setAuthor(next, madeId, author);
  const opposite = { TOP: 'BOTTOM', BOTTOM: 'TOP', LEFT: 'RIGHT', RIGHT: 'LEFT' } as const;
  return { doc: addConnector(next, pageId, { nodeId: id, side }, { nodeId: madeId, side: opposite[side] }, connectorProps(route)).doc, id: madeId, textId: text.id };
}
