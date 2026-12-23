/**
 * What whiteboards add to layers. None of it needs a new kind of layer: a
 * sticky note and a shape with text are frames, and a connector is a vector,
 * so they are painted, exported, shared and undone as those are. These fields
 * say what they are for.
 */

/** The outline of a shape with text. */
export const BOARD_SHAPES = [
  'RECTANGLE',
  'ROUNDED',
  'ELLIPSE',
  'DIAMOND',
  'TRIANGLE',
  'TRIANGLE_DOWN',
  'PARALLELOGRAM',
  'TRAPEZOID',
  'PENTAGON',
  'HEXAGON',
  'OCTAGON',
  'STAR',
  'PLUS',
  'CHEVRON',
  'ARROW_LEFT',
  'ARROW_RIGHT',
  'CYLINDER',
  'DOCUMENT',
  'FOLDER',
  'PROCESS',
  'MANUAL_INPUT',
  'SHIELD',
  'SPEECH',
] as const;
export type BoardShape = (typeof BOARD_SHAPES)[number];

/** The marks that can be stamped on a board (drawn in board/stamps.ts). */
export const BOARD_STAMPS = ['THUMBS_UP', 'THUMBS_DOWN', 'HEART', 'STAR', 'CHECK', 'CROSS', 'QUESTION', 'ATTENTION', 'PLUS_ONE', 'SMILE', 'LAUGH', 'SURPRISE', 'FIRE', 'IDEA'] as const;
export type BoardStamp = (typeof BOARD_STAMPS)[number];

/** On a frame: that it is a sticky note, or a shape with text in it. It is picked, moved and written in as one thing. */
export type BoardItem =
  /** `author` is the name shown to others of who wrote it, and never an e-mail address; `authorHidden` that the note does not show it. */
  | { type: 'STICKY'; author?: string; authorHidden?: true }
  | { type: 'SHAPE'; shape: BoardShape }
  | { type: 'STAMP'; stamp: BoardStamp }
  /** What is written on a connector: `at` is how far along its path, from 0 to 1. */
  | { type: 'LABEL'; of: string; at: number };

export type BoardSide = 'TOP' | 'RIGHT' | 'BOTTOM' | 'LEFT';
export const BOARD_SIDES: readonly BoardSide[] = ['TOP', 'RIGHT', 'BOTTOM', 'LEFT'];

/** Where one end of a connector is fastened. AUTO is whichever side faces the other end. */
export interface ConnectorEnd {
  nodeId: string;
  side: BoardSide | 'AUTO';
}

export type ConnectorRoute = 'ELBOW' | 'STRAIGHT' | 'CURVED';
export const CONNECTOR_ROUTES: readonly ConnectorRoute[] = ['ELBOW', 'STRAIGHT', 'CURVED'];

/**
 * On a vector: that it is a connector. Its path is worked out from its ends
 * after every change. An end that is null is loose, and stays where the
 * path's first or last point is.
 */
export interface Connector {
  start: ConnectorEnd | null;
  end: ConnectorEnd | null;
  route: ConnectorRoute;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const has = <T extends string>(list: readonly T[], value: unknown): value is T => (list as readonly unknown[]).includes(value);

/** The longest name a sticky note keeps. */
const MAX_AUTHOR = 60;

/** A name to put on a sticky note: on one line and not too long, or null when there is none, or when it holds an e-mail address, which is nobody else's business. */
export function authorName(name: unknown): string | null {
  if (typeof name !== 'string' || /[^\s@]@[^\s@]/.test(name)) return null;
  // Spaces, line breaks and characters that show nothing or turn the writing round, all as one space.
  const clean = name.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim();
  return [...clean].slice(0, MAX_AUTHOR).join('').trim() || null;
}

/** Reads a frame's `board` from untrusted data. */
export function boardItemOf(value: unknown): BoardItem | null {
  if (!isObject(value)) return null;
  if (value.type === 'STICKY') {
    const author = authorName(value.author);
    return { type: 'STICKY', ...(author ? { author } : {}), ...(author && value.authorHidden === true ? { authorHidden: true } : {}) };
  }
  if (value.type === 'SHAPE') return { type: 'SHAPE', shape: has(BOARD_SHAPES, value.shape) ? value.shape : 'RECTANGLE' };
  if (value.type === 'STAMP') return { type: 'STAMP', stamp: has(BOARD_STAMPS, value.stamp) ? value.stamp : 'STAR' };
  if (value.type === 'LABEL' && typeof value.of === 'string' && value.of) {
    return { type: 'LABEL', of: value.of, at: typeof value.at === 'number' && Number.isFinite(value.at) ? Math.min(1, Math.max(0, value.at)) : 0.5 };
  }
  return null;
}

function connectorEndOf(value: unknown): ConnectorEnd | null {
  if (!isObject(value) || typeof value.nodeId !== 'string' || !value.nodeId) return null;
  return { nodeId: value.nodeId, side: has(BOARD_SIDES, value.side) ? value.side : 'AUTO' };
}

/** Reads a vector's `connector` from untrusted data. */
export function connectorOf(value: unknown): Connector | null {
  if (!isObject(value)) return null;
  return { start: connectorEndOf(value.start), end: connectorEndOf(value.end), route: has(CONNECTOR_ROUTES, value.route) ? value.route : 'ELBOW' };
}
