import { MAX_SPLIT_DELAY, MOTION_MAX_DURATION, type Motion, type MotionProperty, type MotionTrack, type TextSplit, type TextSplitBy, type TextSplitOrder } from '../document/motionTypes';
import type { DesignNode, Document, NodeId, TextNode } from '../document/schema';
import { multiply, type Matrix } from '../math/matrix';
import { lettersAlone } from '../text/cursive';
import { layoutText, type TextLayout, type TextMeasurer, type TextRun } from '../text/layout';
import type { PathLayout } from '../text/textOnPath';
import { currentValue, sampleTrack } from './motion';

/**
 * Text that is animated by letter, word or line. A timeline can say of a text
 * layer (`Motion.splits`) that its parts do the layer's animation one after
 * another: each part has the layer's own tracks, a delay later than the part
 * before it. What moves by part is where it is, its turn, size, opacity and
 * blur; colour, corners and size of the box stay the whole layer's.
 *
 * A layer at a moment of its animation (`motionOverrides`, `poseDocument`)
 * carries how its parts move under a symbol (`TEXT_POSE`), which copies of
 * the layer keep and files never see. Whatever draws the text asks
 * `posedText` for the parts, which are cut out of the laid out text, so lines,
 * kerning and the forms of joined letters are those of the still text.
 */

/** What of a text layer is animated part by part. */
export const SPLIT_PROPERTIES: readonly MotionProperty[] = ['x', 'y', 'rotation', 'scale', 'opacity', 'blur'];
export const isSplitProperty = (property: MotionProperty): boolean => SPLIT_PROPERTIES.includes(property);

// ------------------------------------------------------------------- parts

/** A stretch of a run that belongs to one part. */
export interface TextPiece {
  /** What is drawn: as the run it is from, with its own text, place and width. */
  run: TextRun;
  /** The run it is cut from, where in it it is, and the line that is on. */
  source: TextRun;
  from: number;
  to: number;
  line: number;
  baseline: number;
  /** The part it belongs to. */
  part: number;
}

export interface TextPart {
  pieces: TextPiece[];
  /** What it turns and grows about: the middle of its letters and of its line. */
  center: { x: number; y: number };
  width: number;
  height: number;
  /** Its text, without the space after it. */
  text: string;
  /** The line it is on (the first, for one on several). */
  line: number;
  /** Whether it is a list's bullet or number. */
  marker: boolean;
}

export interface TextParts {
  /** In the order they are read. */
  parts: TextPart[];
  /** Every piece, line by line and in the order each line's runs are in. */
  pieces: TextPiece[];
}

/** Signs that join a consonant to the next one (Devanagari, Bengali, Gurmukhi, Gujarati, Oriya, Telugu, Kannada, Malayalam, Myanmar, Khmer). */
const JOINS_CONSONANT = /[\u094d\u09cd\u0a4d\u0acd\u0b4d\u0c4d\u0ccd\u0d4d\u1039\u17d2]\u200d?$/u;
/** Scripts besides Arabic whose letters are written joined up. */
const WRITTEN_JOINED = /^[\p{Script=Syriac}\p{Script=Nko}\p{Script=Mongolian}\p{Script=Mandaic}\p{Script=Adlam}\p{Script=Hanifi_Rohingya}\p{Script=Phags_Pa}\p{Script=Manichaean}\p{Script=Sogdian}\p{Script=Psalter_Pahlavi}]/u;
/** Scripts written without spaces between words. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;

/**
 * The letters of a text as a person sees them, for moving one at a time.
 * Letters that are joined in writing (Arabic) are one piece, as they would
 * come apart; so are conjuncts that this platform's segmenter still cuts.
 */
export function visibleLetters(text: string): string[] {
  const out: string[] = [];
  let joins = false;
  for (const { letter, joined } of lettersAlone(text)) {
    const last = out[out.length - 1];
    if (last !== undefined && (joins || (JOINS_CONSONANT.test(last) && /^\p{L}/u.test(letter)) || (WRITTEN_JOINED.test(last) && WRITTEN_JOINED.test(letter)))) out[out.length - 1] = last + letter;
    else out.push(letter);
    joins = joined;
  }
  return out;
}

interface WordSegmenter {
  segment(text: string): Iterable<{ segment: string; isWordLike?: boolean }>;
}
const segmenters = new Map<string, WordSegmenter | null>();

function wordSegmenter(language: string): WordSegmenter | null {
  let known = segmenters.get(language);
  if (known === undefined) {
    known = null;
    if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
      const Segmenter = (Intl as unknown as { Segmenter: new (locale?: string, options?: object) => WordSegmenter }).Segmenter;
      try {
        known = new Segmenter(language || undefined, { granularity: 'word' });
      } catch {
        known = new Segmenter(undefined, { granularity: 'word' });
      }
    }
    segmenters.set(language, known);
  }
  return known;
}

/** The words of a text and the spaces between them. Punctuation goes with the word it is written against. */
export function visibleWords(text: string, language = ''): string[] {
  const out: string[] = [];
  for (const [chunk] of text.matchAll(/\s+|\S+/g)) {
    const segmenter = NO_SPACES.test(chunk) ? wordSegmenter(language) : null;
    if (!segmenter) {
      out.push(chunk);
      continue;
    }
    let current = '';
    let hasWord = false;
    for (const { segment, isWordLike } of segmenter.segment(chunk)) {
      // An opening bracket or quote goes with what follows it, other signs with what is before them.
      const opens = !isWordLike && /^[\p{Ps}\p{Pi}]/u.test(segment);
      if (current !== '' && hasWord && (isWordLike || opens)) {
        out.push(current);
        current = '';
        hasWord = false;
      }
      current += segment;
      if (isWordLike) hasWord = true;
    }
    if (current !== '') out.push(current);
  }
  return out;
}

/** A stretch of a run as a run of its own, where the whole run has it: with the kerning to the letters around it. */
export function cutRun(run: TextRun, from: number, to: number, measurer: TextMeasurer): TextRun {
  if (from <= 0 && to >= run.text.length) return run;
  const text = run.text.slice(from, to);
  const width = measurer.width(text, run.style);
  const until = measurer.width(run.text.slice(0, to), run.style);
  const x = run.direction === 'rtl' ? run.x + measurer.width(run.text, run.style) - until : run.x + until - width;
  return { ...run, text, x: from <= 0 && run.direction !== 'rtl' ? run.x : x, width };
}

const partsCache = new WeakMap<TextLayout, Map<TextSplitBy, TextParts>>();

/** The letters, words or lines of a laid out text. Spaces belong to the part before them, so that a line under them goes on. */
export function textParts(layout: TextLayout, by: TextSplitBy, measurer: TextMeasurer, language = ''): TextParts {
  let known = partsCache.get(layout);
  if (!known) partsCache.set(layout, (known = new Map()));
  const cached = known.get(by);
  if (cached) return cached;

  const parts: TextPart[] = [];
  const pieces: TextPiece[] = [];
  const begin = (line: number, marker = false): number => {
    parts.push({ pieces: [], center: { x: 0, y: 0 }, width: 0, height: 0, text: '', line, marker });
    return parts.length - 1;
  };
  const add = (part: number, source: TextRun, from: number, to: number, line: number): void => {
    const last = pieces[pieces.length - 1];
    // Spaces that follow on from the piece before are drawn with it.
    if (last && last.part === part && last.source === source && last.to === from) {
      last.to = to;
      last.run = cutRun(source, last.from, to, measurer);
      return;
    }
    const piece: TextPiece = { run: cutRun(source, from, to, measurer), source, from, to, line, baseline: layout.lines[line]?.baseline ?? 0, part };
    pieces.push(piece);
    (parts[part] as TextPart).pieces.push(piece);
  };

  layout.lines.forEach((line, index) => {
    let part = -1;
    if (line.marker && line.marker.text !== '') {
      const own = begin(index, true);
      add(own, line.marker, 0, line.marker.text.length, index);
      if (by === 'LINE') part = own;
    }
    const units = by === 'LINE' ? [line.text] : by === 'WORD' ? visibleWords(line.text, language) : line.runs.flatMap((run) => visibleLetters(run.text));
    // Where each run starts in the line's text.
    const starts: number[] = [];
    let length = 0;
    for (const run of line.runs) {
      starts.push(length);
      length += run.text.length;
    }
    let at = 0;
    /** Spaces a line starts with wait for the part after them. */
    let waiting = 0;
    for (const unit of units) {
      const end = at + unit.length;
      if (unit === '') continue;
      if (unit.trim() === '' && part < 0) {
        at = end;
        continue;
      }
      if (unit.trim() !== '' && !(by === 'LINE' && part >= 0)) part = begin(index);
      line.runs.forEach((run, i) => {
        const start = starts[i] as number;
        const from = Math.max(waiting, start);
        const to = Math.min(end, start + run.text.length);
        if (to > from) add(part, run, from - start, to - start, index);
      });
      at = end;
      waiting = end;
    }
  });

  for (const part of parts) {
    part.text = part.pieces.map((piece) => piece.run.text).join('').trim();
    const line = layout.lines[part.line] as TextLayout['lines'][number];
    let left = Infinity;
    let right = -Infinity;
    for (const { run } of part.pieces) {
      const shown = run.text.trimEnd();
      if (shown === '') continue;
      const width = shown === run.text ? run.width : measurer.width(shown, run.style);
      const x = run.direction === 'rtl' ? run.x + run.width - width : run.x;
      left = Math.min(left, x);
      right = Math.max(right, x + width);
    }
    if (left > right) left = right = line.x;
    part.center = { x: (left + right) / 2, y: line.top + line.height / 2 };
    part.width = right - left;
    part.height = line.height;
  }
  const out = { parts, pieces };
  known.set(by, out);
  return out;
}

// ------------------------------------------------------------------- order

/** For each of `count` parts, how many delays it waits. From the middle, two parts start at once. */
export function splitRanks(count: number, order: TextSplitOrder): number[] {
  const ranks = Array.from({ length: count }, (_, i) => i);
  if (order === 'BACKWARD') return ranks.reverse();
  if (order === 'CENTER') return ranks.map((i) => Math.floor(Math.abs(i - (count - 1) / 2)));
  if (order === 'RANDOM') {
    // Shuffled by a generator that always starts the same (mulberry32), so every play and export agrees.
    let state = (0x9e3779b9 ^ count) >>> 0;
    const random = (): number => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let i = count - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [ranks[i], ranks[j]] = [ranks[j] as number, ranks[i] as number];
    }
  }
  return ranks;
}

/** The tracks of a split text that its parts follow. */
export const splitTracks = (motion: Motion, nodeId: NodeId): MotionTrack[] => motion.tracks.filter((track) => track.nodeId === nodeId && isSplitProperty(track.property) && track.keyframes.length > 0);

/** When a text's own animation ends. */
const lastKeyframe = (tracks: readonly MotionTrack[]): number => tracks.reduce((most, track) => Math.max(most, track.keyframes[track.keyframes.length - 1]?.time ?? 0), 0);

/**
 * Milliseconds between the parts as they are played: the delay that was set,
 * or less where the last part would otherwise not be done when the timeline
 * ends. So every part ends where the layer is designed to end.
 */
export function splitDelay(motion: Pick<Motion, 'duration'>, split: Pick<TextSplit, 'delay'>, tracks: readonly MotionTrack[], last: number): number {
  if (last <= 0) return 0;
  return Math.min(split.delay, Math.max(0, motion.duration - lastKeyframe(tracks)) / last);
}

// -------------------------------------------------------------------- pose

/** How a part is at a moment, against where it is designed. Offsets are in the space the layer is in. */
export interface PartValues {
  x: number;
  y: number;
  rotation: number;
  scale: number;
  opacity: number;
  blur: number;
}

/** How the parts of a text move, and the moment shown. */
export interface TextPose {
  /** The layer as designed. */
  base: TextNode;
  split: TextSplit;
  duration: number;
  tracks: MotionTrack[];
  time: number;
}

/** Copied along with a layer (`{ ...node }`) but not written to JSON. */
export const TEXT_POSE = Symbol('evora.textPose');
type Posed = { [TEXT_POSE]?: TextPose };

export const textPoseOf = (node: DesignNode): TextPose | undefined => (node as Posed)[TEXT_POSE];

export const withTextPose = <T extends DesignNode>(node: T, pose: TextPose): T => ({ ...node, [TEXT_POSE]: pose });

/** A layer without how its parts move, for one that goes into a document. */
export function withoutTextPose<T extends DesignNode>(node: T): T {
  if (!textPoseOf(node)) return node;
  const out = { ...node } as T & Posed;
  delete out[TEXT_POSE];
  return out;
}

/** The split of a text on a timeline, when it has anything to do there. */
export function splitOf(motion: Motion, node: DesignNode | undefined): { split: TextSplit; tracks: MotionTrack[] } | null {
  if (!motion.splits || node?.type !== 'TEXT') return null;
  const split = motion.splits.find((entry) => entry.nodeId === node.id);
  if (!split) return null;
  const tracks = splitTracks(motion, node.id);
  return tracks.length > 0 ? { split, tracks } : null;
}

/** A part's values `time` milliseconds into its own animation. */
export function partValuesAt(base: TextNode, tracks: readonly MotionTrack[], time: number): PartValues {
  const out: PartValues = { x: 0, y: 0, rotation: 0, scale: 1, opacity: 1, blur: 0 };
  for (const track of tracks) {
    const value = sampleTrack(track, time);
    if (typeof value !== 'number') continue;
    if (track.property === 'x' || track.property === 'y' || track.property === 'rotation') out[track.property] = value - (currentValue(base, track.property) as number);
    else if (track.property === 'scale' || track.property === 'blur') out[track.property] = Math.max(0, value);
    else if (track.property === 'opacity') out.opacity = Math.min(1, Math.max(0, value));
  }
  return out;
}

/** Turned and mirrored as the layer's own space is: where the layer's text is drawn in, inside its mirroring. */
export function localOffset(node: Pick<TextNode, 'rotation'> & { flipX?: boolean; flipY?: boolean }, x: number, y: number): { x: number; y: number } {
  const r = (-node.rotation * Math.PI) / 180;
  const cos = Math.cos(r);
  const sin = Math.sin(r);
  const out = r === 0 ? { x, y } : { x: x * cos - y * sin, y: x * sin + y * cos };
  return { x: node.flipX ? -out.x : out.x, y: node.flipY ? -out.y : out.y };
}

export interface PosedPart {
  part: TextPart;
  /** Its place against the still text's, in the layer's own space (inside its mirroring). */
  matrix: Matrix;
  opacity: number;
  /** The radius, before the matrix makes it larger or smaller. */
  blur: number;
  /** Whether it is as designed. */
  still: boolean;
}

export interface PosedText {
  parts: PosedPart[];
  pieces: TextPiece[];
}

/** The parts of a text at the moment of its animation it is shown at; null for a text that is not animated by part. `layout` is that of the layer itself. */
export function posedText(node: TextNode, layout: TextLayout, measurer: TextMeasurer, onPath: PathLayout | null = null): PosedText | null {
  const pose = textPoseOf(node);
  if (!pose) return null;
  const { parts, pieces } = textParts(layout, pose.split.by, measurer, node.language);
  const ranks = splitRanks(parts.length, pose.split.order);
  const delay = splitDelay(pose, pose.split, pose.tracks, ranks.reduce((most, rank) => Math.max(most, rank), 0));
  const known = new Map<number, PartValues>();
  const turned = Boolean(node.flipX) !== Boolean(node.flipY) ? -1 : 1;
  return {
    pieces,
    parts: parts.map((part, index) => {
      const rank = ranks[index] as number;
      let values = known.get(rank);
      if (!values) known.set(rank, (values = partValuesAt(pose.base, pose.tracks, pose.time - rank * delay)));
      const offset = localOffset(node, values.x, values.y);
      const still = values.x === 0 && values.y === 0 && values.rotation === 0 && values.scale === 1;
      const { x, y } = centerOf(part, layout, onPath);
      const r = (values.rotation * turned * Math.PI) / 180;
      const [a, b] = [Math.cos(r) * values.scale, Math.sin(r) * values.scale];
      return {
        part,
        matrix: still ? [1, 0, 0, 1, 0, 0] : [a, b, -b, a, x + offset.x - a * x + b * y, y + offset.y - b * x - a * y],
        opacity: values.opacity,
        blur: values.blur,
        still: still && values.opacity === 1 && values.blur === 0,
      };
    }),
  };
}

/** What a part turns and grows about; on a path, where the path has it. */
function centerOf(part: TextPart, layout: TextLayout, onPath: PathLayout | null): { x: number; y: number } {
  if (!onPath) return part.center;
  const baseline = layout.lines[part.line]?.baseline ?? 0;
  const place = onPath.place(part.center.x, 0, baseline);
  if (!place) return part.center;
  const up = part.center.y - baseline;
  return { x: place.x - Math.sin(place.angle) * up, y: place.y + Math.cos(place.angle) * up };
}

/** A matrix of a layer's own space as one outside its mirroring. */
export function outsideFlip(node: TextNode, matrix: Matrix): Matrix {
  if (!node.flipX && !node.flipY) return matrix;
  const flip: Matrix = [node.flipX ? -1 : 1, 0, 0, node.flipY ? -1 : 1, node.flipX ? node.width : 0, node.flipY ? node.height : 0];
  return multiply(multiply(flip, matrix), flip);
}

/** How far the parts of a text can be painted from where the still text is, in its own units, at any moment. */
export function textPoseReach(node: DesignNode): number {
  const pose = textPoseOf(node);
  if (!pose || node.type !== 'TEXT') return 0;
  let reach = 0;
  const own = (track: MotionTrack): number => (track.property === 'x' || track.property === 'y' ? (currentValue(pose.base, track.property) as number) : 0);
  const size = Math.hypot(node.width, node.height);
  for (const track of pose.tracks) {
    const values = track.keyframes.map((frame) => (typeof frame.value === 'number' ? frame.value : 0));
    // A spring or a curve can go past the values it is between, by at most about their distance.
    const over = Math.max(...values) - Math.min(...values);
    if (track.property === 'x' || track.property === 'y') reach += Math.max(...values.map((value) => Math.abs(value - own(track)))) + over;
    else if (track.property === 'scale') reach += Math.max(0, Math.max(...values) + over - 1) * size;
    else if (track.property === 'rotation') reach += size;
    else if (track.property === 'blur') reach += (Math.max(...values) + over) * 3;
  }
  return reach;
}

// ----------------------------------------------------------------- editing

/** A timeline where a text is animated by its parts, or with null as a whole. */
export function setTextSplit(motion: Motion, nodeId: NodeId, split: Omit<TextSplit, 'nodeId'> | null): Motion {
  const { splits, ...rest } = motion;
  const others = (splits ?? []).filter((entry) => entry.nodeId !== nodeId);
  const next = split ? [...others, { nodeId, by: split.by, order: split.order, delay: Math.min(MAX_SPLIT_DELAY, Math.max(0, split.delay)) }] : others;
  return { ...rest, ...(next.length > 0 ? { splits: next } : {}) };
}

/** A timeline long enough for the last part of a split text to finish; `last` is how many delays that waits. */
export function makeRoomForSplit(motion: Motion, nodeId: NodeId, last: number): Motion {
  const split = motion.splits?.find((entry) => entry.nodeId === nodeId);
  const tracks = splitTracks(motion, nodeId);
  if (!split || tracks.length === 0) return motion;
  const needed = Math.min(MOTION_MAX_DURATION, Math.ceil(lastKeyframe(tracks) + last * split.delay));
  if (needed <= motion.duration) return motion;
  // Longer than the variable it followed says.
  const { durationVariable: _variable, ...rest } = motion;
  return { ...rest, duration: needed };
}

/** How many delays the last part of a text waits. */
export function lastRank(layout: TextLayout, split: Pick<TextSplit, 'by' | 'order'>, measurer: TextMeasurer, language = ''): number {
  return splitRanks(textParts(layout, split.by, measurer, language).parts.length, split.order).reduce((most, rank) => Math.max(most, rank), 0);
}

/** The moments of a timeline at which the parts of its texts have a keyframe, besides those of the layers themselves. */
export function partKeyTimes(doc: Document, motion: Motion, measurer: TextMeasurer): number[] {
  const times = new Set<number>();
  for (const { nodeId } of motion.splits ?? []) {
    const node = doc.nodes[nodeId];
    const found = splitOf(motion, node);
    if (!found || node?.type !== 'TEXT') continue;
    const ranks = splitRanks(textParts(layoutText(node, measurer), found.split.by, measurer, node.language).parts.length, found.split.order);
    const delay = splitDelay(motion, found.split, found.tracks, ranks.reduce((most, rank) => Math.max(most, rank), 0));
    for (const rank of new Set(ranks)) for (const track of found.tracks) for (const frame of track.keyframes) times.add(frame.time + rank * delay);
  }
  return [...times];
}

/** A part of a text for code: its text with the space after it, and how many delays it waits. */
export interface CodePart {
  text: string;
  rank: number;
}

/** The parts of a text that is animated by part, line by line, for code; null for a text that is not. `step` is the milliseconds between them. */
export function splitCode(doc: Document, motion: Motion, node: DesignNode, measurer: TextMeasurer): { split: TextSplit; step: number; lines: CodePart[][] } | null {
  const found = splitOf(motion, node);
  if (!found || node.type !== 'TEXT' || !doc.nodes[node.id]) return null;
  const { split, tracks } = found;
  const layout = layoutText(node, measurer);
  const { parts } = textParts(layout, split.by, measurer, node.language);
  const ranks = splitRanks(parts.length, split.order);
  const lines: CodePart[][] = layout.lines.map(() => []);
  parts.forEach((part, index) => lines[part.line]?.push({ text: part.pieces.map((piece) => piece.run.text).join(''), rank: ranks[index] as number }));
  return { split, step: splitDelay(motion, split, tracks, ranks.reduce((most, rank) => Math.max(most, rank), 0)), lines };
}

/** A track as the part that waits `wait` milliseconds plays it, over a timeline of `duration`. */
export function delayedTrack(track: MotionTrack, wait: number, duration: number): MotionTrack {
  return { ...track, keyframes: track.keyframes.map((frame) => ({ ...frame, time: Math.min(duration, frame.time + wait) })) };
}
