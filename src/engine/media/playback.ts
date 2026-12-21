import {
  applyVideoCommand,
  getDescendantIds,
  getWorldBounds,
  isAnimatedGifAsset,
  isLayer,
  STAGE_ID,
  videoOf,
  type Document,
  type ImagePaint,
  type LayerNode,
  type MediaCommand,
  type MediaEvent,
  type NodeId,
  type Rect,
  type VideoSettings,
} from '../../core';
import type { AssetBytes, AssetLoader, DecodedImage, ImageSource } from '../images/imageCache';
import { frameIndexAt } from './gif';
import { decodeAnimatedGif, type AnimatedFrames } from './frames';

/**
 * Plays video fills and animated GIFs, layer by layer. It stands in for the
 * image cache when a page is painted: a video paint shows its layer's video
 * at its current frame once it has one (the poster frame until then), a GIF
 * its frame for the moment. Each layer has a playback of its own, even when
 * several layers show the same video file: one `<video>` element per layer,
 * one object URL and one decoding of a GIF per file.
 *
 * Prototypes call `sync` with each stage they paint, so videos start when
 * their screen is shown and stop when it goes; carry out the player's video
 * actions with `apply`; and hand what `poll` reports back to the player for
 * the video triggers. The editing canvas calls `syncCanvas` with the layers
 * that should play and those that should stay where they were paused, and
 * redraws the layers `liveIds` names.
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
  addEventListener?(type: string, listener: () => void): void;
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
  /** Told when a picture changed by itself (a video's first frame arrived, a seek finished, a GIF was decoded). */
  onChange?: () => void;
}

interface VideoEntry {
  nodeId: NodeId;
  hash: string;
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
  /** On the editing canvas: whether it was last asked to play. */
  wish: boolean | null;
  /** When it last changed while not playing (loaded, jumped, paused): its new frame needs painting for a moment after. */
  changedAt: number;
  disposed: boolean;
}

interface GifEntry {
  nodeId: NodeId;
  hash: string;
  /** When its first frame showed (ms on the clock), counting out pauses. */
  start: number;
  /** While paused: how far in it was (ms). */
  pausedAt: number | null;
  changedAt: number;
}

interface SharedGif {
  frames: AnimatedFrames | null;
  users: number;
}

interface SharedFile {
  bytes: Promise<AssetBytes | null>;
  url: string | null;
  users: number;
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
/** How long a picture that changed while still is painted again, for its new frame to arrive. */
const SETTLE_MS = 500;

/** The GIF image fills of a layer (visible ones), by hash. */
function gifHashesOf(doc: Document, node: LayerNode): string[] {
  const out: string[] = [];
  for (const paint of node.fills) if (paint.type === 'IMAGE' && !paint.video && paint.visible && isAnimatedGifAsset(doc.assets[paint.imageHash]) && !out.includes(paint.imageHash)) out.push(paint.imageHash);
  return out;
}

/** Whether a layer shows a video or a GIF that may move. */
export function showsMedia(doc: Document, node: LayerNode): boolean {
  return videoOf(node) !== null || gifHashesOf(doc, node).length > 0;
}

const gifKey = (nodeId: NodeId, hash: string): string => `${nodeId}\n${hash}`;

export class MediaPlayback implements ImageSource {
  /** Video playbacks, by layer. */
  private readonly videos = new Map<NodeId, VideoEntry>();
  /** GIF playbacks, by layer and file. */
  private readonly gifs = new Map<string, GifEntry>();
  /** Decoded GIFs and video files, by hash, shared by the layers that show them. */
  private readonly gifFrames = new Map<string, SharedGif>();
  private readonly files = new Map<string, SharedFile>();
  /** The stage last synced. */
  private stage: Document | null = null;
  private canvasKey = '';
  private gifHashes = new Set<string>();
  /** Canvas layers whose playback was let go since `takeReleased` was last called: they show their still again. */
  private released = new Set<NodeId>();
  private readonly now: () => number;

  constructor(private readonly options: MediaPlaybackOptions) {
    this.now = options.now ?? (() => performance.now());
  }

  get(hash: string): DecodedImage | null {
    return this.options.images.get(hash);
  }

  /**
   * What an image paint of a layer shows now. Without a layer, the first
   * playback of the same file (patterns of text and strokes).
   */
  frame(paint: ImagePaint, nodeId?: NodeId): DecodedImage | null {
    if (paint.video) {
      const hash = paint.video.hash;
      const entry = nodeId !== undefined ? this.videos.get(nodeId) : [...this.videos.values()].find((video) => video.hash === hash);
      const element = entry && entry.hash === hash ? entry.element : null;
      if (!element || element.readyState < HAVE_CURRENT_DATA || element.videoWidth <= 0) return null;
      return { image: element as unknown as CanvasImageSource, width: element.videoWidth, height: element.videoHeight, live: true };
    }
    const hash = paint.imageHash;
    const entry = nodeId !== undefined ? this.gifs.get(gifKey(nodeId, hash)) : [...this.gifs.values()].find((gif) => gif.hash === hash);
    const frames = entry ? this.gifFrames.get(hash)?.frames : null;
    if (!entry || !frames) return null;
    const index = frameIndexAt(
      frames.frames.map((frame) => frame.delay),
      entry.pausedAt ?? this.now() - entry.start,
    );
    const frame = frames.frames[index];
    return frame ? { image: frame.image, width: frames.width, height: frames.height, live: true } : null;
  }

  /** Whether something is moving, so the viewer paints every frame. */
  animating(): boolean {
    return this.liveIds().length > 0;
  }

  /** The layers whose picture is changing now: those playing, and those whose frame changed a moment ago. */
  liveIds(): NodeId[] {
    const now = this.now();
    const out = new Set<NodeId>();
    for (const entry of this.videos.values()) {
      const playing = entry.element ? !entry.element.paused : entry.pending.playing;
      if (playing || now - entry.changedAt < SETTLE_MS) out.add(entry.nodeId);
    }
    for (const gif of this.gifs.values()) {
      const frames = this.gifFrames.get(gif.hash)?.frames;
      if ((frames && gif.pausedAt === null) || now - gif.changedAt < SETTLE_MS) out.add(gif.nodeId);
    }
    return [...out];
  }

  /** The canvas layers let go of since the last call, whose still must be drawn again. */
  takeReleased(): NodeId[] {
    if (this.released.size === 0) return [];
    const out = [...this.released];
    this.released.clear();
    return out;
  }

  /** Whether a layer's media is playing (or about to, while its file loads). */
  isPlaying(nodeId: NodeId): boolean {
    const video = this.videos.get(nodeId);
    if (video) return video.element ? !video.element.paused : video.pending.playing;
    for (const gif of this.gifs.values()) if (gif.nodeId === nodeId && gif.pausedAt === null) return true;
    return false;
  }

  /**
   * Takes in what the stage shows now: videos that came on screen start
   * (if they play by themselves), those that left stop; GIFs start from
   * their first frame. Cheap when the stage has not changed.
   */
  sync(stage: Document): void {
    if (stage === this.stage) return;
    this.stage = stage;
    const videos = new Map<NodeId, VideoSettings>();
    const gifs = new Map<string, { nodeId: NodeId; hash: string }>();
    for (const id of getDescendantIds(stage, STAGE_ID)) {
      const node = stage.nodes[id];
      if (!isLayer(node) || !node.visible) continue;
      const video = videoOf(node);
      if (video) videos.set(id, video.video);
      for (const hash of gifHashesOf(stage, node)) gifs.set(gifKey(id, hash), { nodeId: id, hash });
    }
    this.reconcile(videos, gifs, (settings) => settings.autoplay, true);
    this.gifHashes = new Set([...gifs.values()].map((gif) => gif.hash));
  }

  /**
   * The editing canvas: `playing` layers of the page play (muted, looping),
   * `kept` ones stay where they were paused, and every other layer shows its
   * still. Cheap when nothing it is given has changed.
   */
  syncCanvas(doc: Document, pageId: NodeId, playing: ReadonlySet<NodeId>, kept: ReadonlySet<NodeId>): void {
    const ids = [...new Set([...playing, ...kept])].filter((id) => {
      const node = doc.nodes[id];
      return isLayer(node) && node.visible;
    });
    const key = `${pageId}|${ids.map((id) => `${id}:${playing.has(id) ? 1 : 0}`).join(',')}`;
    if (key === this.canvasKey && this.stage === doc) return;
    this.canvasKey = key;
    this.stage = doc;
    const videos = new Map<NodeId, VideoSettings>();
    const gifs = new Map<string, { nodeId: NodeId; hash: string }>();
    for (const id of ids) {
      const node = doc.nodes[id] as LayerNode;
      const video = videoOf(node);
      if (video) videos.set(id, { ...video.video, muted: true, loop: true, controls: false });
      for (const hash of gifHashesOf(doc, node)) gifs.set(gifKey(id, hash), { nodeId: id, hash });
    }
    this.reconcile(videos, gifs, (_settings, id) => playing.has(id), false);
    // Play or pause what is already there as wished.
    for (const entry of this.videos.values()) this.wish(entry, playing.has(entry.nodeId));
    for (const gif of this.gifs.values()) {
      const play = playing.has(gif.nodeId);
      if (play && gif.pausedAt !== null) {
        gif.start = this.now() - gif.pausedAt;
        gif.pausedAt = null;
      } else if (!play && gif.pausedAt === null) {
        gif.pausedAt = this.now() - gif.start;
        gif.changedAt = this.now();
      }
    }
    this.gifHashes = new Set([...gifs.values()].map((gif) => gif.hash));
  }

  /** Brings the playbacks in line with what should be shown: new ones started, those gone let go. */
  private reconcile(videos: Map<NodeId, VideoSettings>, gifs: Map<string, { nodeId: NodeId; hash: string }>, autoplay: (settings: VideoSettings, id: NodeId) => boolean, prototype: boolean): void {
    for (const [id, entry] of this.videos) {
      const wanted = videos.get(id);
      if (wanted && wanted.hash === entry.hash && (!prototype || (wanted.loop === entry.settings.loop && wanted.controls === entry.settings.controls))) continue;
      this.disposeVideo(entry);
      this.videos.delete(id);
      if (!prototype) this.released.add(id);
    }
    for (const [id, settings] of videos) if (!this.videos.has(id)) this.startVideo(id, settings, autoplay(settings, id));
    for (const [key, gif] of this.gifs) {
      if (gifs.has(key)) continue;
      this.gifs.delete(key);
      this.releaseGif(gif.hash);
      if (!prototype) this.released.add(gif.nodeId);
    }
    for (const [key, { nodeId, hash }] of gifs) if (!this.gifs.has(key)) this.startGif(key, nodeId, hash);
  }

  /** On the editing canvas: plays or pauses a layer's video when what is wished of it changes. */
  private wish(entry: VideoEntry, play: boolean): void {
    if (entry.wish === play) return;
    entry.wish = play;
    const element = entry.element;
    if (!element) {
      entry.pending.playing = play;
      return;
    }
    if (play && element.paused) {
      if (element.ended) element.currentTime = 0;
      void Promise.resolve(element.play()).catch(() => undefined);
    } else if (!play && !element.paused) {
      element.pause();
      entry.changedAt = this.now();
    }
  }

  /** Carries out a video action of the player on the video the layer shows. */
  apply(command: MediaCommand): void {
    const entry = this.videos.get(command.nodeId);
    if (!entry) return;
    const element = entry.element;
    const before = element
      ? { playing: !element.paused, muted: element.muted, time: element.currentTime, duration: element.duration }
      : { ...entry.pending, duration: NaN };
    const after = applyVideoCommand(before, command);
    entry.changedAt = this.now();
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
   * triggers: each layer's video reports its own events.
   */
  poll(): { nodeId: NodeId; event: MediaEvent }[] {
    const out: { nodeId: NodeId; event: MediaEvent }[] = [];
    for (const entry of this.videos.values()) {
      const element = entry.element;
      if (!element) continue;
      const emit = (event: MediaEvent): void => void out.push({ nodeId: entry.nodeId, event });
      const time = element.currentTime;
      const duration = element.duration;
      if (entry.jumped) {
        entry.jumped = false;
      } else if (time > entry.last) {
        emit({ type: 'TIME', from: entry.last, to: time });
      } else if (time < entry.last && entry.settings.loop && Number.isFinite(duration) && entry.last > duration / 2) {
        // A looping video came round: the rest of the way, the end, and the start again.
        emit({ type: 'TIME', from: entry.last, to: duration });
        emit({ type: 'ENDED' });
        emit({ type: 'TIME', from: -1, to: time });
      }
      if (element.ended && !entry.wasEnded) emit({ type: 'ENDED' });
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
    for (const entry of this.videos.values()) {
      if (!entry.settings.controls || !stage.nodes[entry.nodeId]) continue;
      const element = entry.element;
      out.push({
        nodeId: entry.nodeId,
        bounds: getWorldBounds(stage, entry.nodeId),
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
    for (const gif of this.gifs.values()) this.releaseGif(gif.hash);
    this.gifs.clear();
    this.stage = null;
    this.canvasKey = '';
  }

  /** The hashes of the animated GIFs on the stage (for tests and the viewer). */
  get gifsShown(): ReadonlySet<string> {
    return this.gifHashes;
  }

  /** The number of video elements made (one per layer playing a video). */
  get videoCount(): number {
    return this.videos.size;
  }

  /** A video file's bytes and object URL, shared by every layer that plays it. */
  private useFile(hash: string): SharedFile {
    let file = this.files.get(hash);
    if (!file) {
      file = { bytes: this.options.load(hash).catch(() => null), url: null, users: 0 };
      this.files.set(hash, file);
    }
    file.users++;
    return file;
  }

  private releaseFile(hash: string): void {
    const file = this.files.get(hash);
    if (!file || --file.users > 0) return;
    this.files.delete(hash);
    if (file.url) (this.options.revokeUrl ?? ((url) => URL.revokeObjectURL(url)))(file.url);
  }

  private startVideo(nodeId: NodeId, settings: VideoSettings, playing: boolean): void {
    const hash = settings.hash;
    const entry: VideoEntry = { nodeId, hash, element: null, url: null, settings, last: 0, jumped: false, wasEnded: false, pending: { playing, muted: settings.muted, time: 0 }, wish: playing, changedAt: -Infinity, disposed: false };
    this.videos.set(nodeId, entry);
    const file = this.useFile(hash);
    void file.bytes
      .then((asset) => {
        if (!asset || entry.disposed) return;
        const createVideo = this.options.createVideo ?? (() => document.createElement('video') as unknown as VideoElementLike);
        const createUrl = this.options.createUrl ?? ((bytes, mimeType) => URL.createObjectURL(new Blob([bytes], { type: mimeType })));
        const element = createVideo();
        file.url ??= createUrl(asset.bytes, asset.mimeType);
        entry.url = file.url;
        element.playsInline = true;
        element.muted = entry.pending.muted;
        element.loop = settings.loop;
        const changed = (): void => {
          if (entry.disposed) return;
          entry.changedAt = this.now();
          this.options.onChange?.();
        };
        element.addEventListener?.('loadeddata', changed);
        element.addEventListener?.('seeked', changed);
        element.src = entry.url;
        if (entry.pending.time > 0) element.currentTime = entry.pending.time;
        entry.element = element;
        entry.last = element.currentTime;
        entry.changedAt = this.now();
        if (entry.pending.playing) void Promise.resolve(element.play()).catch(() => this.playMuted(element));
        this.options.onChange?.();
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
    if (entry.disposed) return;
    entry.disposed = true;
    if (entry.element) {
      entry.element.pause();
      entry.element.removeAttribute?.('src');
      entry.element.load?.();
    }
    this.releaseFile(entry.hash);
  }

  private startGif(key: string, nodeId: NodeId, hash: string): void {
    const entry: GifEntry = { nodeId, hash, start: this.now(), pausedAt: null, changedAt: -Infinity };
    this.gifs.set(key, entry);
    let shared = this.gifFrames.get(hash);
    if (shared) {
      shared.users++;
      return;
    }
    shared = { frames: null, users: 1 };
    this.gifFrames.set(hash, shared);
    const decode = this.options.decodeGif ?? decodeAnimatedGif;
    const target = shared;
    void this.options
      .load(hash)
      .then(async (asset) => {
        if (!asset) return;
        target.frames = await decode(asset.bytes);
        // Every layer showing it starts from its first frame now.
        const now = this.now();
        for (const gif of this.gifs.values()) {
          if (gif.hash !== hash) continue;
          if (gif.pausedAt === null) gif.start = now;
          gif.changedAt = now;
        }
        this.options.onChange?.();
      })
      .catch(() => undefined);
  }

  private releaseGif(hash: string): void {
    const shared = this.gifFrames.get(hash);
    if (shared && --shared.users <= 0) this.gifFrames.delete(hash);
  }
}
