import { approximateMeasurer, getWorldBounds, hasSound, isLayer, motionTime, partKeyTimes, poseDocument, type Document, type FrameNode, type Matrix, type Motion, type NodeId } from '../../core';
import { ExportError, prepareSvgExport, type ExportedFile, type ExportEnvironment } from './export';
import { exportSvg } from './svg';
import { exportShaper, svgFontFaces } from './fontExport';
import { buildVectorScene, type VectorGroup, type VectorItem } from './vector';

/**
 * A frame's Motion timeline as one SVG file that plays by itself, with CSS
 * animations inside it. The frame is turned into a vector scene at each
 * moment and the scenes are laid over each other: a layer that only moves,
 * turns or fades is written once with an animated transform and opacity, and
 * what changes shape or colour is written once for each look, shown in turn.
 */

export interface AnimatedSvgOptions {
  frameId: NodeId;
  /** Milliseconds. */
  duration: number;
  /** Moments a second at which the timeline is looked at. */
  fps: number;
  /** Plays for ever, or once, holding its end. */
  loop: boolean;
  scale: number;
  /** The file's name without its extension. */
  name: string;
}

/** The most moments one file is made from: a longer animation is looked at less often. */
export const MAX_SVG_SAMPLES = 900;

interface Sample {
  /** Milliseconds from the file's start. */
  at: number;
  /** The moment of the timeline shown. */
  time: number;
}

/** When to look at the timeline: evenly, and at each keyframe. Where it goes round again, both its end and its start are looked at. */
export function sampleTimes(motion: Motion, duration: number, fps: number, more: readonly number[] = []): Sample[] {
  const step = Math.max(1000 / Math.max(1, fps), duration / MAX_SVG_SAMPLES);
  const own = Math.max(1, motion.duration);
  const times = new Set<number>([0, duration]);
  // To a millionth, so that a moment reached in two ways is there once.
  const add = (time: number): void => {
    const at = Math.round(time * 1e6) / 1e6;
    if (at < duration) times.add(at);
  };
  for (let i = 1; i * step < duration; i++) add(i * step);
  const rounds = motion.loop ? Math.ceil(duration / own) : 1;
  const keys = [...new Set(motion.tracks.flatMap((track) => track.keyframes.map((frame) => frame.time)).concat(more))];
  if (rounds * keys.length <= MAX_SVG_SAMPLES) for (let round = 0; round < rounds; round++) for (const key of keys) add(round * own + key);
  const out: Sample[] = [];
  for (const at of [...times].sort((a, b) => a - b)) {
    const wraps = motion.loop && at > 0 && Math.abs(at / own - Math.round(at / own)) < 1e-6;
    if (wraps) out.push({ at: at === duration ? at : at - Math.min(0.01, at / 2), time: own });
    if (!wraps || at !== duration) out.push({ at, time: wraps ? 0 : motionTime(motion, at) });
  }
  return out;
}

const num = (value: number, digits = 4): string => {
  const rounded = Number(value.toFixed(digits));
  return Object.is(rounded, -0) ? '0' : String(rounded);
};

/** What an item looks like, whatever its place: text keeps its layer, whose place does not change how it is drawn. */
function look(item: VectorItem): string {
  return JSON.stringify(item, (key, value: unknown) => (key === 'node' && value !== null && typeof value === 'object' ? { ...value, x: 0, y: 0, rotation: 0, opacity: 1 } : value));
}

/** What has to be the same at every moment for a group to be written once. */
const frameOf = (group: VectorGroup): string => look({ ...group, matrix: [1, 0, 0, 1, 0, 0], opacity: 1, blur: 0, items: group.items.map((item) => ({ kind: item.kind, layerId: item.kind === 'group' ? item.layerId : null })) as unknown as VectorItem[] });

/** The indices of the values needed to draw the rest by straight lines between them, within a tolerance for each number. */
function corners(values: readonly (readonly number[])[], at: readonly number[], tolerance: readonly number[]): number[] {
  const kept = [0];
  let from = 0;
  for (let to = 2; to < values.length; to++) {
    const a = values[from] as readonly number[];
    const b = values[to] as readonly number[];
    const span = (at[to] as number) - (at[from] as number);
    let straight = true;
    for (let i = from + 1; i < to && straight; i++) {
      const p = span <= 0 ? 1 : ((at[i] as number) - (at[from] as number)) / span;
      straight = (values[i] as readonly number[]).every((value, k) => Math.abs((a[k] as number) + ((b[k] as number) - (a[k] as number)) * p - value) <= (tolerance[k] as number));
    }
    if (!straight) {
      from = to - 1;
      kept.push(from);
    }
  }
  if (values.length > 1) kept.push(values.length - 1);
  return kept;
}

/** Lays the scenes of the moments over each other. Returns one scene, whose moving parts have classes, and the CSS that moves them. */
export function mergeScenes(scenes: readonly VectorGroup[], at: readonly number[], duration: number, loop: boolean): { scene: VectorGroup; css: string } {
  const rules: string[] = [];
  let count = 0;
  const percent = (time: number): string => `${num((time / duration) * 100)}%`;
  const rule = (stops: string, timing: 'linear' | 'step-end'): string => {
    const name = `m${++count}`;
    rules.push(`@keyframes ${name}{${stops}}.${name}{animation:${name} ${num(duration)}ms ${timing} ${loop ? 'infinite' : '1 both'}}`);
    return name;
  };

  /** Each look an item has, one after another, each shown while it lasts. */
  const inTurn = (items: readonly VectorItem[]): VectorItem[] => {
    const looks = new Map<string, { item: VectorItem; shown: boolean[] }>();
    items.forEach((item, index) => {
      // A group in turn is written with its own place, so that is part of how it looks.
      const key = look(item);
      const entry = looks.get(key) ?? { item, shown: items.map(() => false) };
      entry.shown[index] = true;
      looks.set(key, entry);
    });
    if (looks.size === 1) return [items[0] as VectorItem];
    return [...looks.values()].map(({ item, shown }): VectorItem => {
      const stops = shown.map((on, index) => (index === 0 || on !== shown[index - 1] ? `${percent(at[index] as number)}{visibility:${on ? 'visible' : 'hidden'}}` : '')).join('');
      return { kind: 'group', layerId: null, name: '', matrix: [1, 0, 0, 1, 0, 0], opacity: 1, blend: 'NORMAL', effects: [], clip: null, mask: null, items: [item], className: rule(stops, 'step-end') };
    });
  };

  const merge = (items: readonly VectorItem[]): VectorItem[] => {
    const groups = items.filter((item): item is VectorGroup => item.kind === 'group');
    if (groups.length < items.length) return inTurn(items);
    const first = groups[0] as VectorGroup;
    const same = frameOf(first);
    if (!groups.every((group) => frameOf(group) === same)) return inTurn(items);
    const out: VectorGroup = { ...first, items: first.items.flatMap((_, index) => merge(groups.map((group) => group.items[index] as VectorItem))) };
    const stopsOf = (values: number[][], tolerance: number[], write: (value: number[]) => string): string =>
      corners(values, at, tolerance)
        .map((index) => `${percent(at[index] as number)}{${write(values[index] as number[])}}`)
        .join('');
    let result = out;
    const wrap = (className: string): void => {
      // One animation to a group: another one goes on a group round it.
      result = { kind: 'group', layerId: null, name: '', matrix: [1, 0, 0, 1, 0, 0], opacity: 1, blend: 'NORMAL', effects: [], clip: null, mask: null, items: [result], className };
    };
    const matrices = groups.map((group) => [...group.matrix]);
    const moves = matrices.some((matrix) => matrix.some((value, k) => Math.abs(value - (first.matrix[k] as number)) > 1e-6));
    const fades = groups.some((group) => Math.abs(group.opacity - first.opacity) > 1e-6);
    if (fades) out.className = rule(stopsOf(groups.map((group) => [group.opacity <= HIDDEN ? 0 : group.opacity]), [0.002], ([opacity]) => `opacity:${num(opacity as number)}`), 'linear');
    // Its blur is under its place, so that it does not turn or grow what is blurred.
    const blurs = groups.some((group) => (group.blur ?? 0) > 0);
    if (blurs) {
      const name = rule(stopsOf(groups.map((group) => [group.blur ?? 0]), [0.02], ([radius]) => `filter:blur(${num(radius as number, 3)}px)`), 'linear');
      if (out.className) out.items = [{ kind: 'group', layerId: null, name: '', matrix: IDENTITY, opacity: 1, blend: 'NORMAL', effects: [], clip: null, mask: null, items: out.items, className: name }];
      else out.className = name;
    }
    if (moves) {
      const name = rule(stopsOf(matrices, [2e-4, 2e-4, 2e-4, 2e-4, 0.02, 0.02], (matrix) => `transform:matrix(${matrix.map((value, k) => num(value, k < 4 ? 6 : 3)).join(',')})`), 'linear');
      if (out.className) {
        // The place goes round the opacity. What is mixed with what is beneath it goes with the outer group.
        out.matrix = IDENTITY;
        const { blend } = out;
        out.blend = 'NORMAL';
        wrap(name);
        result.blend = blend;
      } else out.className = name;
    }
    return [result];
  };

  const [scene] = merge(scenes) as [VectorGroup];
  return { scene, css: rules.join('') };
}

const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** A layer faded out completely is left out of a scene; this much of it keeps it in. */
const HIDDEN = 1e-6;

function keepFaded(doc: Document, posed: Document): Document {
  if (posed === doc) return doc;
  const nodes = { ...posed.nodes };
  for (const id in nodes) {
    const node = nodes[id];
    if (node !== doc.nodes[id] && isLayer(node) && node.opacity <= 0) nodes[id] = { ...node, opacity: HIDDEN };
  }
  return { ...posed, nodes };
}

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Makes the file. Throws an `ExportError` when the frame has no animation, and an AbortError when `signal` aborts. */
export async function exportAnimatedSvg(doc: Document, options: AnimatedSvgOptions, env: ExportEnvironment, control: { signal?: AbortSignal; onProgress?: (done: number, of: number) => void } = {}): Promise<{ file: ExportedFile; warnings: string[]; samples: number }> {
  const frame = doc.nodes[options.frameId];
  const motion = isLayer(frame) ? (frame as FrameNode).motion : undefined;
  if (!motion || motion.tracks.length === 0) throw new ExportError(`“${frame?.name ?? 'This'}” has no animation on its timeline.`);
  const bounds = getWorldBounds(doc, options.frameId);
  if (bounds.width <= 0 || bounds.height <= 0) throw new ExportError(`“${frame?.name ?? 'This'}” has nothing in it to export.`);
  const duration = Math.max(1, options.duration);
  const warnings = new Set<string>();
  if (hasSound(motion)) warnings.add('The sound on the timeline was left out (SVG files have none).');
  const { doc: ready, images } = await prepareSvgExport(doc, options.frameId, options.scale, env, warnings);
  const samples = sampleTimes(motion, duration, options.fps, partKeyTimes(doc, motion, env.measurer ?? approximateMeasurer));
  const scenes: VectorGroup[] = [];
  for (const [index, sample] of samples.entries()) {
    if (control.signal?.aborted) throw new DOMException('The export was cancelled.', 'AbortError');
    scenes.push(buildVectorScene(keepFaded(ready, poseDocument(ready, options.frameId, sample.time)), [options.frameId], { measurer: env.measurer, origin: bounds }));
    if (index % 10 === 9) {
      control.onProgress?.(index + 1, samples.length);
      await pause();
    }
  }
  const { scene, css } = mergeScenes(scenes, samples.map((sample) => sample.at), duration, options.loop);
  // Text as outlines: a computer without the font would show another one, with the letters elsewhere than on the canvas.
  const out = exportSvg(scene, { width: bounds.width, height: bounds.height, scale: options.scale, images, css, textMode: 'OUTLINE', shape: exportShaper, fontFaces: svgFontFaces });
  for (const warning of out.warnings) warnings.add(warning);
  return {
    file: { name: `${options.name}.svg`, mimeType: 'image/svg+xml', bytes: new TextEncoder().encode(out.svg), width: bounds.width * options.scale, height: bounds.height * options.scale },
    warnings: [...warnings],
    samples: samples.length,
  };
}
