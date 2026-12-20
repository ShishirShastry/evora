import {
  applyVideoCommand,
  getDescendantIds,
  getWorldBounds,
  isGifAsset,
  isLayer,
  STAGE_ID,
  videoOf,
  type Document,
  type ImagePaint,
  type MediaCommand,
  type MediaEvent,
  type NodeId,
  type Rect,
  type VideoSettings,
} from '../../core';
import type { AssetLoader, DecodedImage, ImageSource } from '../images/imageCache';
import { frameIndexAt } from './gif';
import { decodeAnimatedGif, type AnimatedFrames } from './frames';

/**
 * Plays the video fills and animated GIFs of a prototype. It stands in for
 * the image cache when the prototype is painted: a video paint shows the
 * video's current frame once it has one (its poster frame until then), a
 * GIF its frame for the moment. The viewer calls `sync` with each stage it
 * paints, so videos start when their screen is shown and stop when it
 * goes; carries out the player's video actions with `apply`; and hands what
 * `poll` reports back to the player for the video triggers.
 */

/** As much of an HTMLVideoElement as is used here, so tests can give their own. */
export interface VideoElementLike {
  src: string;
  currentTime: number;
  duration: number;
  muted: boolean;
  loop: boolean;
  paused: boolean;
  ended: boolean;
  videoWidth: number;
  videoHeight: number;
  readyState: number;
  playsInline?: boolean;
  play(): Promise<void> | void;
  pause(): void;
  removeAttribute?(name: string): void;
  load?(): void;
}

export interface MediaPlaybackOptions {
  /** Where still images (and posters) come from. */
  images: ImageSource;
  /** Reads an asset's bytes (the video files and GIFs). */
  load: AssetLoader;
  createVideo?: () => VideoElementLike;
  createUrl?: (bytes: ArrayBuffer, mimeType: string) => string;
  revokeUrl?: (url: string) => void;
  decodeGif?: (bytes: ArrayBuffer) => Promise<AnimatedFrames | null>;
  /** The clock, in milliseconds. */
  now?: () => number;
}

interface VideoEntry {
  element: VideoElementLike | null;
  url: string | null;
  settings: VideoSettings;
  /** The time when last polled, for knowing what was passed. */
  last: number;
  /** An action moved the time: what lies between is not "hit". */
  jumped: boolean;
  wasEnded: boolean;
  /** Wanted state while the file is still loading. */
  pending: { playing: boolean; muted: boolean; time: number };
  disposed: boolean;
}

interface GifEntry {
  frames: AnimatedFrames | null;
  start: number;
}

/** What the controls over a video show. */
export interface VideoControlState {
  nodeId: NodeId;
  /** On the stage, in stage pixels. */
  bounds: Rect;
  playing: boolean;
  muted: boolean;
  time: number;
  duration: number;
}

const HAVE_CURRENT_DATA = 2;

export class MediaPlayback implements ImageSource {
  private readonly videos = new Map<string, VideoEntry>();
  private readonly gifs = new Map<string, GifEntry>();
  /** The stage last synced, and which video hash each node on it shows. */
  private stage: Document | null = null;
  private shown = new Map<NodeId, string>();
  private gifHashes = new Set<string>();
  private readonly now: () => number;
  /** When a video last changed while not playing (loaded, jumped): its new frame needs painting for a moment after. */
  private changedAt = -Infinity;

  constructor(private readonly options: MediaPlaybackOptions) {
    this.now = options.now ?? (() => performance.now());
  }

  get(hash: string): DecodedImage | null {
    return this.options.images.get(hash);
  }

  frame(paint: ImagePaint): DecodedImage | null {
    if (paint.video) {
      const element = this.videos.get(paint.video.hash)?.element;
      if (!element || element.readyState < HAVE_CURRENT_DATA || element.videoWidth <= 0) return null;
      return { image: element as unknown as CanvasImageSource, width: element.videoWidth, height: element.videoHeight, live: true };
    }
    const gif = this.gifs.get(paint.imageHash);
    if (!gif?.frames) return null;
    const index = frameIndexAt(
      gif.frames.frames.map((frame) => frame.delay),
      this.now() - gif.start,
    );
    const frame = gif.frames.frames[index];
    return frame ? { image: frame.image, width: gif.frames.width, height: gif.frames.height, live: true } : null;
  }

  /** Whether something is moving, so the viewer paints every frame. */
  animating(): boolean {
    for (const entry of this.videos.values()) if (entry.element && !entry.element.paused) return true;
    for (const gif of this.gifs.values()) if (gif.frames) return true;
    return this.now() - this.changedAt < 500;
  }

  /**
   * Takes in what the stage shows now: videos that came on screen start
   * (if they play by themselves), those that left stop; GIFs start from
   * their first frame. Cheap when the stage has not changed.
   */
  sync(stage: Document): void {
    if (stage === this.stage) return;
    this.stage = stage;
    const shown = new Map<NodeId, string>();
    const settings = new Map<string, VideoSettings>();
    const gifs = new Set<string>();
    for (const id of getDescendantIds(stage, STAGE_ID)) {
      const node = stage.nodes[id];
      if (!isLayer(node) || !node.visible) continue;
      const video = videoOf(node);
      if (video) {
        shown.set(id, video.video.hash);
        if (!settings.has(video.video.hash)) settings.set(video.video.hash, video.video);
      }
      for (const paint of node.fills) if (paint.type === 'IMAGE' && !paint.video && paint.visible && isGifAsset(stage.assets[paint.imageHash])) gifs.add(paint.imageHash);
    }
    this.shown = shown;
    for (const [hash, entry] of this.videos) {
      if (settings.has(hash)) continue;
      this.disposeVideo(entry);
      this.videos.delete(hash);
    }
    for (const [hash, video] of settings) if (!this.videos.has(hash)) this.startVideo(hash, video);
    for (const hash of this.gifs.keys()) if (!gifs.has(hash)) this.gifs.delete(hash);
    for (const hash of gifs) if (!this.gifs.has(hash)) this.startGif(hash);
    this.gifHashes = gifs;
  }

  /** Carries out a video action of the player on the video the layer shows. */
  apply(command: MediaCommand): void {
    const hash = this.shown.get(command.nodeId);
    const entry = hash === undefined ? undefined : this.videos.get(hash);
    if (!entry) return;
    const element = entry.element;
    const before = element
      ? { playing: !element.paused, muted: element.muted, time: element.currentTime, duration: element.duration }
      : { ...entry.pending, duration: NaN };
    const after = applyVideoCommand(before, command);
    this.changedAt = this.now();
    if (!element) {
      entry.pending = { playing: after.playing, muted: after.muted, time: after.time };
      return;
    }
    element.muted = after.muted;
    if (after.time !== before.time) {
      element.currentTime = after.time;
      entry.last = after.time;
      entry.jumped = true;
    }
    if (after.playing && element.paused) void Promise.resolve(element.play()).catch(() => this.playMuted(element));
    else if (!after.playing && !element.paused) element.pause();
  }

  /**
   * What the videos did since the last call, for the player's video
   * triggers: each layer showing a video gets its events.
   */
  poll(): { nodeId: NodeId; event: MediaEvent }[] {
    const out: { nodeId: NodeId; event: MediaEvent }[] = [];
    const emit = (hash: string, event: MediaEvent): void => {
      for (const [nodeId, shown] of this.shown) if (shown === hash) out.push({ nodeId, event });
    };
    for (const [hash, entry] of this.videos) {
      const element = entry.element;
      if (!element) continue;
      const time = element.currentTime;
      const duration = element.duration;
      if (entry.jumped) {
        entry.jumped = false;
      } else if (time > entry.last) {
        emit(hash, { type: 'TIME', from: entry.last, to: time });
      } else if (time < entry.last && entry.settings.loop && Number.isFinite(duration) && entry.last > duration / 2) {
        // A looping video came round: the rest of the way, the end, and the start again.
        emit(hash, { type: 'TIME', from: entry.last, to: duration });
        emit(hash, { type: 'ENDED' });
        emit(hash, { type: 'TIME', from: -1, to: time });
      }
      if (element.ended && !entry.wasEnded) emit(hash, { type: 'ENDED' });
      entry.wasEnded = element.ended;
      entry.last = time;
    }
    return out;
  }

  /** The videos on the stage that show controls, with where they are and their state. */
  controls(): VideoControlState[] {
    const stage = this.stage;
    if (!stage) return [];
    const out: VideoControlState[] = [];
    for (const [nodeId, hash] of this.shown) {
      const entry = this.videos.get(hash);
      if (!entry?.settings.controls) continue;
      const element = entry.element;
      out.push({
        nodeId,
        bounds: getWorldBounds(stage, nodeId),
        playing: element ? !element.paused : entry.pending.playing,
        muted: element ? element.muted : entry.pending.muted,
        time: element ? element.currentTime : entry.pending.time,
        duration: element && Number.isFinite(element.duration) ? element.duration : 0,
      });
    }
    return out;
  }

  /** Stops everything and lets go of the files. */
  dispose(): void {
    for (const entry of this.videos.values()) this.disposeVideo(entry);
    this.videos.clear();
    this.gifs.clear();
    this.shown.clear();
    this.stage = null;
  }

  /** The hashes of the animated GIFs on the stage (for tests and the viewer). */
  get gifsShown(): ReadonlySet<string> {
    return this.gifHashes;
  }

  private startVideo(hash: string, settings: VideoSettings): void {
    const entry: VideoEntry = { element: null, url: null, settings, last: 0, jumped: false, wasEnded: false, pending: { playing: settings.autoplay, muted: settings.muted, time: 0 }, disposed: false };
    this.videos.set(hash, entry);
    void this.options
      .load(hash)
      .then((asset) => {
        if (!asset || entry.disposed) return;
        const createVideo = this.options.createVideo ?? (() => document.createElement('video') as unknown as VideoElementLike);
        const createUrl = this.options.createUrl ?? ((bytes, mimeType) => URL.createObjectURL(new Blob([bytes], { type: mimeType })));
        const element = createVideo();
        entry.url = createUrl(asset.bytes, asset.mimeType);
        element.playsInline = true;
        element.muted = entry.pending.muted;
        element.loop = settings.loop;
        element.src = entry.url;
        if (entry.pending.time > 0) element.currentTime = entry.pending.time;
        entry.element = element;
        entry.last = element.currentTime;
        this.changedAt = this.now();
        if (entry.pending.playing) void Promise.resolve(element.play()).catch(() => this.playMuted(element));
      })
      .catch(() => undefined);
  }

  /** A browser that refuses to play with sound before the viewer has clicked plays muted instead. */
  private playMuted(element: VideoElementLike): void {
    if (element.muted) return;
    element.muted = true;
    void Promise.resolve(element.play()).catch(() => undefined);
  }

  private disposeVideo(entry: VideoEntry): void {
    entry.disposed = true;
    if (entry.element) {
      entry.element.pause();
      entry.element.removeAttribute?.('src');
      entry.element.load?.();
    }
    if (entry.url) (this.options.revokeUrl ?? ((url) => URL.revokeObjectURL(url)))(entry.url);
  }

  private startGif(hash: string): void {
    const entry: GifEntry = { frames: null, start: this.now() };
    this.gifs.set(hash, entry);
    const decode = this.options.decodeGif ?? decodeAnimatedGif;
    void this.options
      .load(hash)
      .then(async (asset) => {
        if (!asset) return;
        entry.frames = await decode(asset.bytes);
        entry.start = this.now();
      })
      .catch(() => undefined);
  }
}
