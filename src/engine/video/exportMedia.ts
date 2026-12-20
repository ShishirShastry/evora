import {
  applyVideoCommand,
  getDescendantIds,
  isGifAsset,
  isLayer,
  videoOf,
  type Document,
  type ImagePaint,
  type MediaCommand,
  type MediaEvent,
  type NodeId,
  type VideoSettings,
} from '../../core';
import type { AssetLoader, DecodedImage, ImageSource } from '../images/imageCache';
import { decodeAnimatedGif, type AnimatedFrames } from '../media/frames';
import { frameIndexAt } from '../media/gif';

/**
 * Videos and animated GIFs for an animation export, frame by frame: where
 * the prototype viewer plays them in real time, here each one is put at
 * the moment of the frame being made (a video is seeked there and its
 * picture copied, a GIF's frame is picked by time), so every export of the
 * same file gives the same frames. It stands in for the image cache when a
 * frame is painted, like `MediaPlayback` does for the viewer.
 */

/** A video file opened for seeking. */
export interface SeekableVideo {
  /** Seconds; Infinity or NaN when unknown. */
  duration: number;
  /** The picture at `seconds`, copied so it stays as it is. Null when there is none. */
  frameAt(seconds: number): Promise<DecodedImage | null>;
  close(): void;
}

export interface ExportMediaOptions {
  images: ImageSource;
  load: AssetLoader;
  /** Opens a video file for seeking; the default uses a hidden `<video>`. */
  openVideo?: (bytes: ArrayBuffer, mimeType: string) => Promise<SeekableVideo | null>;
  decodeGif?: (bytes: ArrayBuffer) => Promise<AnimatedFrames | null>;
}

interface VideoState {
  hash: string;
  settings: VideoSettings;
  playing: boolean;
  muted: boolean;
  /** Seconds into the video at `since`. */
  base: number;
  /** Milliseconds on the export's clock. */
  since: number;
  last: number;
  endedReported: boolean;
  picture: DecodedImage | null;
}

const SEEK_TIMEOUT_MS = 4000;

/** A hidden `<video>` seeked frame by frame and copied into a canvas. */
export async function openBrowserVideo(bytes: ArrayBuffer, mimeType: string): Promise<SeekableVideo | null> {
  if (typeof document === 'undefined') return null;
  const url = URL.createObjectURL(new Blob([bytes], { type: mimeType }));
  const video = document.createElement('video');
  video.muted = true;
  video.preload = 'auto';
  video.playsInline = true;
  const once = (event: string): Promise<boolean> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), SEEK_TIMEOUT_MS);
      video.addEventListener(event, () => {
        clearTimeout(timer);
        resolve(true);
      }, { once: true });
      video.addEventListener('error', () => {
        clearTimeout(timer);
        resolve(false);
      }, { once: true });
    });
  const loaded = once('loadeddata');
  video.src = url;
  if (!(await loaded)) {
    URL.revokeObjectURL(url);
    return null;
  }
  const canvas = document.createElement('canvas');
  let shownAt = -1;
  return {
    get duration() {
      return video.duration;
    },
    async frameAt(seconds) {
      const end = Number.isFinite(video.duration) ? Math.max(0, video.duration - 0.001) : seconds;
      const target = Math.min(end, Math.max(0, seconds));
      if (Math.abs(target - shownAt) > 1e-4 || video.readyState < 2) {
        const seeked = once('seeked');
        video.currentTime = target;
        await seeked;
        shownAt = target;
      }
      if (video.videoWidth <= 0) return null;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext('2d')?.drawImage(video, 0, 0);
      return { image: canvas, width: canvas.width, height: canvas.height, live: true };
    },
    close() {
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    },
  };
}

export class ExportMedia implements ImageSource {
  private readonly videos = new Map<NodeId, VideoState>();
  private readonly gifs = new Map<string, { nodeId: NodeId; hash: string; start: number }>();
  private readonly files = new Map<string, Promise<SeekableVideo | null>>();
  private readonly gifFrames = new Map<string, Promise<AnimatedFrames | null>>();
  private readonly decoded = new Map<string, AnimatedFrames | null>();
  private now = 0;

  constructor(private readonly options: ExportMediaOptions) {}

  get(hash: string): DecodedImage | null {
    return this.options.images.get(hash);
  }

  frame(paint: ImagePaint, nodeId?: NodeId): DecodedImage | null {
    if (paint.video) {
      const state = nodeId !== undefined ? this.videos.get(nodeId) : [...this.videos.values()].find((entry) => entry.hash === paint.video?.hash);
      return state && state.hash === paint.video.hash ? state.picture : null;
    }
    const entry = nodeId !== undefined ? this.gifs.get(`${nodeId}\n${paint.imageHash}`) : [...this.gifs.values()].find((gif) => gif.hash === paint.imageHash);
    const frames = entry ? this.decoded.get(entry.hash) : null;
    if (!entry || !frames) return null;
    const index = frameIndexAt(frames.frames.map((f) => f.delay), this.now - entry.start);
    const frame = frames.frames[index];
    return frame ? { image: frame.image, width: frames.width, height: frames.height, live: true } : null;
  }

  private file(hash: string): Promise<SeekableVideo | null> {
    let file = this.files.get(hash);
    if (!file) {
      const open = this.options.openVideo ?? openBrowserVideo;
      file = this.options
        .load(hash)
        .then((asset) => (asset ? open(asset.bytes, asset.mimeType) : null))
        .catch(() => null);
      this.files.set(hash, file);
    }
    return file;
  }

  private async gif(hash: string): Promise<void> {
    if (this.decoded.has(hash)) return;
    let pending = this.gifFrames.get(hash);
    if (!pending) {
      const decode = this.options.decodeGif ?? decodeAnimatedGif;
      pending = this.options
        .load(hash)
        .then((asset) => (asset ? decode(asset.bytes) : null))
        .catch(() => null);
      this.gifFrames.set(hash, pending);
    }
    this.decoded.set(hash, await pending);
  }

  /** Seconds into a layer's video at `now` (ms): looping round, or held at its end. */
  private secondsOf(state: VideoState, duration: number, now: number): number {
    const raw = state.playing ? state.base + (now - state.since) / 1000 : state.base;
    if (!Number.isFinite(duration) || duration <= 0) return raw;
    return state.settings.loop ? raw % duration : Math.min(raw, duration);
  }

  /**
   * Puts every video and GIF under `rootId` in `doc` at the moment `now`
   * (milliseconds since the export began). A layer seen for the first time
   * starts there: from its beginning, playing if it plays by itself (in a
   * prototype) or always (`playAll`, an export of a frame).
   */
  async prepare(doc: Document, rootId: NodeId, now: number, playAll: boolean): Promise<void> {
    this.now = now;
    const videos = new Map<NodeId, VideoSettings>();
    const gifs = new Map<string, { nodeId: NodeId; hash: string }>();
    for (const id of [rootId, ...getDescendantIds(doc, rootId)]) {
      const node = doc.nodes[id];
      if (!isLayer(node) || !node.visible) continue;
      const video = videoOf(node);
      if (video) videos.set(id, video.video);
      for (const paint of node.fills) if (paint.type === 'IMAGE' && !paint.video && paint.visible && isGifAsset(doc.assets[paint.imageHash])) gifs.set(`${id}\n${paint.imageHash}`, { nodeId: id, hash: paint.imageHash });
    }
    for (const [id, state] of this.videos) if (videos.get(id)?.hash !== state.hash) this.videos.delete(id);
    for (const key of this.gifs.keys()) if (!gifs.has(key)) this.gifs.delete(key);
    for (const [key, gif] of gifs) if (!this.gifs.has(key)) this.gifs.set(key, { ...gif, start: now });
    await Promise.all([...new Set([...gifs.values()].map((gif) => gif.hash))].map((hash) => this.gif(hash)));
    for (const [id, settings] of videos) {
      let state = this.videos.get(id);
      if (!state) {
        state = { hash: settings.hash, settings, playing: playAll || settings.autoplay, muted: settings.muted, base: 0, since: now, last: 0, endedReported: false, picture: null };
        this.videos.set(id, state);
      }
      const file = await this.file(settings.hash);
      if (!file) continue;
      state.picture = await file.frameAt(this.secondsOf(state, file.duration, now));
    }
  }

  /** Carries out a video action of the prototype at `now` (ms). */
  async apply(command: MediaCommand, now: number): Promise<void> {
    const state = this.videos.get(command.nodeId);
    if (!state) return;
    const file = await this.file(state.hash);
    const duration = file?.duration ?? NaN;
    const after = applyVideoCommand({ playing: state.playing, muted: state.muted, time: this.secondsOf(state, duration, now), duration }, command);
    state.playing = after.playing;
    state.muted = after.muted;
    state.base = after.time;
    state.since = now;
    state.last = after.time;
    state.endedReported = false;
  }

  /** What the videos did since the last call (passing a moment, coming to the end), for the prototype's video triggers. */
  async poll(now: number): Promise<{ nodeId: NodeId; event: MediaEvent }[]> {
    const out: { nodeId: NodeId; event: MediaEvent }[] = [];
    for (const [nodeId, state] of this.videos) {
      const file = await this.file(state.hash);
      const duration = file?.duration ?? NaN;
      if (!Number.isFinite(duration) || duration <= 0 || !state.playing) continue;
      const raw = state.base + (now - state.since) / 1000;
      const time = this.secondsOf(state, duration, now);
      if (state.settings.loop && raw >= duration && time < state.last) {
        out.push({ nodeId, event: { type: 'TIME', from: state.last, to: duration } }, { nodeId, event: { type: 'ENDED' } }, { nodeId, event: { type: 'TIME', from: -1, to: time } });
      } else if (time > state.last) out.push({ nodeId, event: { type: 'TIME', from: state.last, to: time } });
      if (!state.settings.loop && time >= duration && !state.endedReported) {
        state.endedReported = true;
        out.push({ nodeId, event: { type: 'ENDED' } });
      }
      state.last = time;
    }
    return out;
  }

  dispose(): void {
    for (const file of this.files.values()) void file.then((video) => video?.close());
    this.files.clear();
    this.videos.clear();
    this.gifs.clear();
  }
}
