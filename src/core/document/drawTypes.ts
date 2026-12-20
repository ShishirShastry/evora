/**
 * Optional fields for the illustration tools (Evora 1.1, "Draw"): brushes,
 * text on a path and repeats. Kept out of schema.ts, which only refers to
 * them. All are optional and absent by default; see `validateDraw.ts`.
 */
import type { NodeId } from './schema';

/** A brush on a vector's stroke (see `core/vector/brushes.ts`). */
export interface StrokeBrush {
  /** Which built-in brush. */
  id: string;
  /** Scatter: stamp size as a multiple of the stroke weight (default per brush). */
  size?: number;
  /** Scatter: gap between stamps as a multiple of the stamp size (default per brush). */
  spacing?: number;
  /** Scatter: extra rotation of each stamp, in degrees. */
  angle?: number;
  /** Scatter: 0..1, how much size, place and angle vary from stamp to stamp. */
  jitter?: number;
  /** Scatter: false keeps stamps upright instead of turning with the path. */
  rotate?: boolean;
  /** Seed for the jitter (default 1). */
  seed?: number;
}

/** Text set along a vector layer's path (see `core/text/textOnPath.ts`). */
export interface TextPathSettings {
  /** The vector layer whose path the text follows. It stays an ordinary, editable vector. */
  pathId: NodeId;
  /** Where the text starts, as a fraction 0..1 of the path's length (default 0). */
  offset?: number;
  /** Which side of the path the text sits on (default ABOVE). BELOW runs it along the path the other way. */
  side?: 'ABOVE' | 'BELOW';
  /** How the text is placed along the path from `offset` (default START). */
  align?: 'START' | 'CENTER' | 'END';
  /** Extra distance of the baseline from the path, in units (default 0). */
  baselineShift?: number;
}

/** A live repeat of a layer: copies drawn in a row or around a centre (see `core/ops/repeat.ts`). */
export interface RepeatSettings {
  kind: 'LINEAR' | 'RADIAL';
  /** How many copies there are in all, the layer itself included (2..500). */
  count: number;
  /** LINEAR: the step from one copy to the next, in the parent's units. */
  dx?: number;
  dy?: number;
  /** LINEAR: extra rotation of each copy over the last, in degrees. RADIAL: the total sweep (default 360). */
  angle?: number;
  /** RADIAL: the centre, relative to the layer's box centre, in the parent's units (default 0, -height). */
  cx?: number;
  cy?: number;
  /** RADIAL: copies turn to face the centre (default true). */
  rotateCopies?: boolean;
}
