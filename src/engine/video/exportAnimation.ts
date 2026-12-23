import { approximateMeasurer, safeFileName, type Document, type TextMeasurer } from '../../core';
import type { AssetLoader, ImageSource } from '../images/imageCache';
import { SoundBank } from '../media/sounds';
import { renderScene } from '../render/scene';
import { ExportMedia, type ExportMediaOptions } from './exportMedia';
import { autoFlowScript, frameCount, frameStepper, frameTime, prototypeStepper, type AnimationSource, type FrameState, type FrameStepper } from './frameSources';
import { createGifSink, type GifSink } from './gifClient';
import { gifDelays, type GifOptions } from './gifEncoder';
import { chooseAudioConfig, encodeSound, mixSound, SoundSchedule } from './soundtrack';
import type { AudioTrack } from './track';
import { VideoFileWriter, type VideoFormat, type VideoQuality } from './videoEncoder';

/**
 * Exports an animation as an MP4, WebM or GIF file: each frame is painted by
 * the editor's renderer at its moment on the export's own clock (see
 * `frameSources.ts`), then handed to WebCodecs (video) or to the GIF
 * encoder in a worker. Reports progress and stops when its signal aborts.
 */

export type AnimationFormat = 'MP4' | 'WEBM' | 'GIF';

export const ANIMATION_FORMATS: { id: AnimationFormat; label: string; mimeType: string; extension: string }[] = [
  { id: 'MP4', label: 'MP4', mimeType: 'video/mp4', extension: 'mp4' },
  { id: 'WEBM', label: 'WebM', mimeType: 'video/webm', extension: 'webm' },
  { id: 'GIF', label: 'GIF', mimeType: 'image/gif', extension: 'gif' },
];

export interface AnimationExportOptions {
  source: AnimationSource;
  format: AnimationFormat;
  fps: number;
  /** Milliseconds; default: the source's own length. */
  duration?: number;
  /** Pixels per design unit. */
  scale: number;
  quality?: VideoQuality;
  /** GIF: Floyd–Steinberg dithering. */
  dither?: boolean;
  /** GIF: play for ever (default) or once. */
  loop?: boolean;
  /** Prototypes: a mark where the pointer goes down. */
  showTaps?: boolean;
  /** The file's name without its extension. */
  name: string;
}

export type ExportCanvas = HTMLCanvasElement | OffscreenCanvas;
type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

export interface AnimationEnvironment {
  measurer?: TextMeasurer;
  images: ImageSource;
  load: AssetLoader;
  createCanvas(width: number, height: number): ExportCanvas;
  /** For tests: how videos are opened, how GIFs are decoded. */
  media?: Pick<ExportMediaOptions, 'openVideo' | 'decodeGif'>;
  /** For tests: where GIF frames go. */
  gifSink?: (options: GifOptions) => GifSink;
  /** For tests: where video frames go. */
  videoWriter?: (format: 'MP4' | 'WEBM', width: number, height: number, fps: number, quality: VideoQuality) => Promise<Pick<VideoFileWriter, 'addFrame' | 'finish' | 'close'>>;
}

export interface AnimationProgress {
  frame: number;
  frames: number;
  /** 0 to 1. */
  fraction: number;
  stage: 'PAINTING' | 'FINISHING';
}

export interface ExportedAnimation {
  name: string;
  mimeType: string;
  bytes: Uint8Array;
  width: number;
  height: number;
  frames: number;
  /** The codec the video was encoded with. */
  codec?: string;
  /** What the sound was encoded with, if there is sound. */
  soundCodec?: string;
  /** What could not be written. */
  warnings: string[];
}

export const MAX_ANIMATION_SIDE = 3840;
export const MAX_ANIMATION_MS = 120_000;

export class AnimationExportError extends Error {}

/** The stepper for a source, and its natural length. */
export function stepperFor(doc: Document, source: AnimationSource, measurer: TextMeasurer): FrameStepper {
  if (source.kind === 'FRAME') return frameStepper(doc, source.frameId);
  if (source.kind === 'PROTOTYPE') {
    const script = autoFlowScript(doc, source.startId, measurer, { hold: source.hold });
    return prototypeStepper(doc, source.startId, script.events, script.duration, measurer);
  }
  return prototypeStepper(doc, source.session.startId, source.session.events, source.session.duration, measurer, source.session.viewport);
}

/** The pixel size of the file: the shown area at a scale, even (as video encoders need), within the limit. */
export function outputSize(size: { width: number; height: number }, scale: number, even: boolean): { width: number; height: number } {
  const fit = Math.min(1, MAX_ANIMATION_SIDE / Math.max(size.width * scale, size.height * scale, 1));
  const round = (v: number): number => {
    const n = Math.max(even ? 2 : 1, Math.round(v * scale * fit));
    return even ? n + (n % 2) : n;
  };
  return { width: round(size.width), height: round(size.height) };
}

const toCss = (c: { r: number; g: number; b: number }): string => `rgb(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)})`;

/** Paints one moment on a canvas of the output's size. */
export function paintFrame(ctx: Ctx, state: FrameState, width: number, height: number, env: Pick<AnimationEnvironment, 'createCanvas' | 'measurer'>, images: ImageSource, showTaps: boolean): void {
  const zoom = Math.min(width / Math.max(1e-6, state.bounds.width), height / Math.max(1e-6, state.bounds.height));
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.fillStyle = toCss(state.background);
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
  renderScene(ctx, state.doc, state.pageId, {
    size: { width, height },
    dpr: 1,
    viewport: { x: state.bounds.x, y: state.bounds.y, zoom },
    measurer: env.measurer,
    images,
    background: false,
    roots: state.roots,
    time: state.seconds,
    createCanvas: (w, h) => env.createCanvas(w, h) as HTMLCanvasElement,
  });
  if (showTaps) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    for (const tap of state.taps) {
      const t = Math.min(1, tap.age / 450);
      ctx.beginPath();
      ctx.arc((tap.point.x - state.bounds.x) * zoom, (tap.point.y - state.bounds.y) * zoom, (14 + 10 * t) * zoom, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(40, 40, 40, ${0.35 * (1 - t)})`;
      ctx.fill();
      ctx.lineWidth = 2 * zoom;
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.8 * (1 - t)})`;
      ctx.stroke();
    }
    ctx.restore();
  }
}

function abortError(): Error {
  return typeof DOMException !== 'undefined' ? new DOMException('The export was cancelled.', 'AbortError') : Object.assign(new Error('The export was cancelled.'), { name: 'AbortError' });
}

/** The sound of a video, encoded, and what is to be said of it. A video whose sound cannot be made is made without. */
async function soundOf(schedule: SoundSchedule, duration: number, format: VideoFormat, env: AnimationEnvironment): Promise<{ audio: AudioTrack | null; codec?: string; warnings: string[] }> {
  const clips = schedule.clips(duration);
  if (clips.length === 0) return { audio: null, warnings: [] };
  const warnings: string[] = [];
  if (typeof OfflineAudioContext === 'undefined') {
    warnings.push('The sound on the timeline was left out, as this browser cannot mix sound.');
    return { audio: null, warnings };
  }
  const config = await chooseAudioConfig(format);
  if (!config) {
    warnings.push('The sound on the timeline was left out, as this browser cannot encode sound.');
    return { audio: null, warnings };
  }
  const bank = new SoundBank(env.load);
  const { buffer, missing } = await mixSound(clips, duration, (hash) => bank.load(hash));
  if (missing > 0) warnings.push(missing === 1 ? 'A sound was left out: its file is missing or cannot be played.' : `${missing} sounds were left out: their files are missing or cannot be played.`);
  if (!buffer) return { audio: null, warnings };
  const audio = await encodeSound(buffer, config);
  if (format === 'MP4' && audio.track.codec === 'opus') warnings.push('The sound is Opus, as this browser cannot make AAC: QuickTime and some other players will not play it.');
  return { audio, codec: audio.track.codec, warnings };
}

/** Makes the file. Throws an AbortError when `signal` aborts. */
export async function exportAnimation(doc: Document, options: AnimationExportOptions, env: AnimationEnvironment, control: { signal?: AbortSignal; onProgress?: (progress: AnimationProgress) => void } = {}): Promise<ExportedAnimation> {
  const { signal, onProgress } = control;
  const measurer = env.measurer ?? approximateMeasurer;
  const fps = Math.max(1, Math.min(options.format === 'GIF' ? 50 : 60, Math.round(options.fps)));
  const stepper = stepperFor(doc, options.source, measurer);
  const duration = Math.min(MAX_ANIMATION_MS, Math.max(1, options.duration ?? stepper.duration));
  const frames = frameCount(duration, fps);
  const { width, height } = outputSize(stepper.size, options.scale, options.format !== 'GIF');
  const format = ANIMATION_FORMATS.find((entry) => entry.id === options.format) ?? (ANIMATION_FORMATS[0] as (typeof ANIMATION_FORMATS)[number]);
  const media = new ExportMedia({ images: env.images, load: env.load, ...env.media });
  const canvas = env.createCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: options.format === 'GIF' }) as Ctx | null;
  if (!ctx) throw new AnimationExportError('This browser could not make a picture to draw on.');
  const delays = gifDelays(frames, fps);
  const schedule = new SoundSchedule();
  const warnings: string[] = [];
  let soundCodec: string | undefined;
  let gif: GifSink | null = null;
  let video: Pick<VideoFileWriter, 'addFrame' | 'finish' | 'close'> | null = null;
  let codec: string | undefined;
  try {
    if (options.format === 'GIF') gif = (env.gifSink ?? createGifSink)({ width, height, loop: options.loop === false ? null : 0, dither: options.dither ?? false });
    else {
      video = await (env.videoWriter ?? VideoFileWriter.create)(options.format, width, height, fps, options.quality ?? 'NORMAL');
      codec = (video as { codec?: string }).codec;
    }
    for (let index = 0; index < frames; index++) {
      if (signal?.aborted) throw abortError();
      const time = frameTime(index, fps);
      const state = stepper.step(time);
      schedule.at(time, stepper.sounds());
      for (const command of state.commands) await media.apply(command, time);
      await media.prepare(state.doc, state.mediaRoot, time, state.playAll);
      if (stepper.mediaEvent) for (const { nodeId, event } of await media.poll(time)) stepper.mediaEvent(nodeId, event);
      paintFrame(ctx, state, width, height, { createCanvas: env.createCanvas, measurer }, media, options.showTaps !== false);
      if (gif) await gif.addFrame(ctx.getImageData(0, 0, width, height).data, delays[index] as number);
      else if (video) await video.addFrame(canvas as HTMLCanvasElement, index);
      onProgress?.({ frame: index + 1, frames, fraction: ((index + 1) / frames) * 0.95, stage: 'PAINTING' });
    }
    if (signal?.aborted) throw abortError();
    onProgress?.({ frame: frames, frames, fraction: 0.96, stage: 'FINISHING' });
    let bytes: Uint8Array;
    if (gif) {
      if (schedule.clips(duration).length > 0) warnings.push('The sound on the timeline was left out (GIF files have none).');
      bytes = await gif.finish();
    } else {
      // As long as the pictures, which are whole frames.
      const sound = await soundOf(schedule, (frames * 1000) / fps, options.format as VideoFormat, env);
      warnings.push(...sound.warnings);
      soundCodec = sound.codec;
      if (signal?.aborted) throw abortError();
      bytes = await (video as NonNullable<typeof video>).finish(sound.audio);
    }
    if (signal?.aborted) throw abortError();
    onProgress?.({ frame: frames, frames, fraction: 1, stage: 'FINISHING' });
    return { name: `${safeFileName(options.name) || 'animation'}.${format.extension}`, mimeType: format.mimeType, bytes, width, height, frames, codec, ...(soundCodec ? { soundCodec } : {}), warnings };
  } catch (error) {
    gif?.cancel();
    video?.close();
    throw error;
  } finally {
    media.dispose();
  }
}
