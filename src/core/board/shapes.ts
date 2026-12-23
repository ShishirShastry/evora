import type { BoardShape, BoardSide } from '../document/boardTypes';
import type { VectorNetwork } from '../document/schema';
import { networkFromSubpaths, parsePathData, transformSubpaths } from '../import/pathData';
import { networkBounds, networkGeometry } from '../vector/network';

/**
 * The outlines of shapes with text that no other layer has: drawn for Evora,
 * as paths in a box of 100 by 100 that is stretched to the shape's size.
 * Every outline runs clockwise, and so does a line inside one (a cylinder's
 * rim), so that all of it is filled.
 */

export interface ShapeOutline {
  path: string;
  /** The room between the box and the text, on each side, as a part of the box's width or height. */
  padding: Readonly<Record<BoardSide, number>>;
}

const room = (TOP: number, RIGHT: number, BOTTOM: number, LEFT: number): ShapeOutline['padding'] => ({ TOP, RIGHT, BOTTOM, LEFT });

function starPath(): string {
  const points = Array.from({ length: 10 }, (_, i) => {
    const radius = i % 2 === 0 ? 1 : 0.48;
    const angle = (i * Math.PI) / 5;
    return `${(radius * Math.sin(angle)).toFixed(4)} ${(-radius * Math.cos(angle)).toFixed(4)}`;
  });
  return `M${points.join('L')}Z`;
}

const OUTLINES: Readonly<Partial<Record<BoardShape, ShapeOutline>>> = {
  PARALLELOGRAM: { path: 'M20 0H100L80 100H0Z', padding: room(0, 0.13, 0, 0.13) },
  TRAPEZOID: { path: 'M18 0H82L100 100H0Z', padding: room(0, 0.18, 0, 0.18) },
  TRIANGLE: { path: 'M50 0L100 100H0Z', padding: room(0.42, 0.24, 0, 0.24) },
  TRIANGLE_DOWN: { path: 'M0 0H100L50 100Z', padding: room(0, 0.24, 0.42, 0.24) },
  PENTAGON: { path: 'M50 0L100 38L81 100H19L0 38Z', padding: room(0.2, 0.16, 0, 0.16) },
  HEXAGON: { path: 'M20 0H80L100 50L80 100H20L0 50Z', padding: room(0, 0.16, 0, 0.16) },
  OCTAGON: { path: 'M29 0H71L100 29V71L71 100H29L0 71V29Z', padding: room(0.08, 0.1, 0.08, 0.1) },
  PLUS: { path: 'M33 0H67V33H100V67H67V100H33V67H0V33H33Z', padding: room(0.33, 0.04, 0.33, 0.04) },
  STAR: { path: starPath(), padding: room(0.3, 0.26, 0.22, 0.26) },
  CHEVRON: { path: 'M0 0H78L100 50L78 100H0L22 50Z', padding: room(0, 0.2, 0, 0.24) },
  ARROW_RIGHT: { path: 'M0 25H65V0L100 50L65 100V75H0Z', padding: room(0.25, 0.16, 0.25, 0.04) },
  ARROW_LEFT: { path: 'M100 25V75H35V100L0 50L35 0V25Z', padding: room(0.25, 0.04, 0.25, 0.16) },
  CYLINDER: { path: 'M0 14C0 6 22 0 50 0C78 0 100 6 100 14V86C100 94 78 100 50 100C22 100 0 94 0 86ZM100 14C100 22 78 28 50 28C22 28 0 22 0 14', padding: room(0.28, 0.05, 0.06, 0.05) },
  DOCUMENT: { path: 'M0 0H100V88C84 74 67 74 50 88C33 102 16 102 0 88Z', padding: room(0, 0.05, 0.16, 0.05) },
  FOLDER: { path: 'M4 0H34L44 14H96C98 14 100 16 100 19V95C100 98 98 100 96 100H4C2 100 0 98 0 95V5C0 2 2 0 4 0Z', padding: room(0.16, 0.05, 0.02, 0.05) },
  PROCESS: { path: 'M0 0H100V100H0ZM10 0V100M90 0V100', padding: room(0, 0.13, 0, 0.13) },
  MANUAL_INPUT: { path: 'M0 26L100 0V100H0Z', padding: room(0.24, 0.05, 0.02, 0.05) },
  SHIELD: { path: 'M50 0C66 10 82 14 100 14V50C100 74 82 92 50 100C18 92 0 74 0 50V14C18 14 34 10 50 0Z', padding: room(0.1, 0.1, 0.14, 0.1) },
  SPEECH: { path: 'M7 0H93C97 0 100 4 100 10V70C100 76 97 80 93 80H42L20 100V80H7C3 80 0 76 0 70V10C0 4 3 0 7 0Z', padding: room(0, 0.05, 0.2, 0.05) },
};

export const outlineShape = (shape: BoardShape): ShapeOutline | null => OUTLINES[shape] ?? null;

const networks = new Map<string, VectorNetwork>();

/** An outline as the network of a vector as big as it is to be. */
export function boardOutline(path: string, width: number, height: number): VectorNetwork {
  let unit = networks.get(path);
  if (!unit) {
    const drawn = parsePathData(path);
    const box = networkBounds(networkFromSubpaths(drawn));
    // Filling its box exactly, whatever the curves come to.
    const [sx, sy] = [1 / (box?.width || 1), 1 / (box?.height || 1)];
    networks.set(path, (unit = networkFromSubpaths(transformSubpaths(drawn, [sx, 0, 0, sy, -(box?.x ?? 0) * sx, -(box?.y ?? 0) * sy]))));
  }
  return {
    vertices: unit.vertices.map((vertex) => ({ ...vertex, x: vertex.x * width, y: vertex.y * height })),
    segments: unit.segments.map((segment) => ({
      ...segment,
      tangentStart: { x: segment.tangentStart.x * width, y: segment.tangentStart.y * height },
      tangentEnd: { x: segment.tangentEnd.x * width, y: segment.tangentEnd.y * height },
    })),
  };
}

const insets = new Map<BoardShape, Readonly<Record<BoardSide, number>>>();

/**
 * How far inside its box a shape's outline is at the middle of a side, as a
 * part of the box's width or height: a connector is fastened to the outline,
 * not to the air beside it.
 */
export function sideInset(shape: BoardShape, side: BoardSide): number {
  const outline = OUTLINES[shape];
  if (!outline) return 0;
  let found = insets.get(shape);
  if (!found) {
    const xs: number[] = [];
    const ys: number[] = [];
    for (const line of networkGeometry(boardOutline(outline.path, 1, 1)).polylines) {
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        if (!a || !b) continue;
        // Where the outline meets the lines through the middle of the box, level and upright.
        if (a.y !== b.y && Math.min(a.y, b.y) <= 0.5 && Math.max(a.y, b.y) >= 0.5) xs.push(a.x + ((b.x - a.x) * (0.5 - a.y)) / (b.y - a.y));
        if (a.x !== b.x && Math.min(a.x, b.x) <= 0.5 && Math.max(a.x, b.x) >= 0.5) ys.push(a.y + ((b.y - a.y) * (0.5 - a.x)) / (b.x - a.x));
      }
    }
    const clean = (value: number): number => (Number.isFinite(value) && value > 0.005 ? Math.round(value * 1000) / 1000 : 0);
    found = { LEFT: clean(Math.min(...xs)), RIGHT: clean(1 - Math.max(...xs)), TOP: clean(Math.min(...ys)), BOTTOM: clean(1 - Math.max(...ys)) };
    insets.set(shape, found);
  }
  return found[side];
}
