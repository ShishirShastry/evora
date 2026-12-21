import type { Action, AssetInfo, Document, ImagePaint, LayerNode, NodeId, Paint, Trigger, VideoActionType, VideoSettings } from '../document/schema';
import { VIDEO_ACTION_TYPES } from '../document/schema';
import { getDescendantIds } from '../scene/tree';

/**
 * Video and animated GIF fills (version 1.1). A video fill is an image paint
 * whose `imageHash` is the video's poster (first) frame and whose `video`
 * names the video file and how it plays. Everything that knows images
 * (fit, fill, crop, tile, adjustments, exports, collaboration) therefore
 * shows the poster without knowing about video; only the prototype player
 * and the editing canvas (`src/state/canvasMedia.ts`) play it. An animated GIF is an ordinary image paint of a GIF asset.
 */

/** Video files that can be placed. MOV is QuickTime; browsers play the H.264 ones. */
export const VIDEO_MIME_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'] as const;

export function isVideoMimeType(type: string): boolean {
  return (VIDEO_MIME_TYPES as readonly string[]).includes(type);
}

const VIDEO_EXTENSIONS: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' };

/** The video type of a file, from its declared type or its extension. Null if it is not a video that can be placed. */
export function videoTypeOf(file: { name: string; type: string }): string | null {
  if (isVideoMimeType(file.type)) return file.type;
  const extension = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  return (extension && VIDEO_EXTENSIONS[extension]) || null;
}

/** The video type of some bytes, by their signature: MP4/MOV (`ftyp`, `moov`, `mdat`) or WebM (EBML). Null otherwise. */
export function sniffVideoType(bytes: Uint8Array): string | null {
  if (bytes.length >= 4 && bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'video/webm';
  if (bytes.length >= 12) {
    const box = String.fromCharCode(bytes[4] as number, bytes[5] as number, bytes[6] as number, bytes[7] as number);
    if (box === 'ftyp') {
      const brand = String.fromCharCode(bytes[8] as number, bytes[9] as number, bytes[10] as number, bytes[11] as number);
      return brand === 'qt  ' ? 'video/quicktime' : 'video/mp4';
    }
    if (box === 'moov' || box === 'mdat' || box === 'wide') return 'video/quicktime';
  }
  return null;
}

export const DEFAULT_VIDEO_SETTINGS: Omit<VideoSettings, 'hash'> = { autoplay: true, loop: true, muted: true, controls: false };

/** A video fill: the poster frame as the image, playing as `options` say. */
export function videoPaint(posterHash: string, videoHash: string, options: Partial<Omit<VideoSettings, 'hash'>> = {}): ImagePaint {
  return {
    type: 'IMAGE',
    imageHash: posterHash,
    scaleMode: 'FILL',
    crop: { x: 0, y: 0, width: 1, height: 1 },
    tileScale: 1,
    exposure: 0,
    contrast: 0,
    saturation: 0,
    flipX: false,
    flipY: false,
    video: { hash: videoHash, ...DEFAULT_VIDEO_SETTINGS, ...options },
    opacity: 1,
    visible: true,
  };
}

export function isVideoPaint(paint: Paint): paint is ImagePaint & { video: VideoSettings } {
  return paint.type === 'IMAGE' && paint.video !== undefined;
}

/** The video a layer shows: its top-most visible video fill, if any. */
export function videoOf(node: LayerNode | undefined): (ImagePaint & { video: VideoSettings }) | null {
  if (!node) return null;
  for (let i = node.fills.length - 1; i >= 0; i--) {
    const paint = node.fills[i] as Paint;
    if (paint.visible && isVideoPaint(paint)) return paint;
  }
  return null;
}

/** Whether an asset is a GIF, which may be animated (only decoding its frames tells). */
export function isGifAsset(info: AssetInfo | undefined): boolean {
  return info?.mimeType === 'image/gif';
}

/**
 * Whether an asset is a GIF that moves: a GIF not known to have a single
 * frame. A one-frame GIF is a still image: no play button, never played, and
 * exports and code treat it like a PNG.
 */
export function isAnimatedGifAsset(info: AssetInfo | undefined): boolean {
  return isGifAsset(info) && info?.frames !== 1;
}

/**
 * How many frames a GIF holds, by walking its blocks (no decoding). Null for
 * bytes that are not a GIF. A damaged file counts the frames before the damage.
 */
export function countGifFrames(bytes: Uint8Array): number | null {
  if (bytes.length < 13 || bytes[0] !== 0x47 || bytes[1] !== 0x49 || bytes[2] !== 0x46) return null;
  let at = 13;
  const packed = bytes[10] as number;
  if (packed & 0x80) at += 3 * (1 << ((packed & 7) + 1));
  const skipSubBlocks = (): void => {
    while (at < bytes.length) {
      const n = bytes[at++] as number;
      if (n === 0) return;
      at += n;
    }
  };
  let frames = 0;
  while (at < bytes.length) {
    const block = bytes[at++];
    if (block === 0x3b) break;
    if (block === 0x21) {
      at++; // label
      skipSubBlocks();
      continue;
    }
    if (block !== 0x2c) break;
    if (at + 9 > bytes.length) break;
    const p = bytes[at + 8] as number;
    at += 9;
    if (p & 0x80) at += 3 * (1 << ((p & 7) + 1));
    at++; // LZW minimum code size
    skipSubBlocks();
    frames++;
  }
  return frames;
}

/** An imported GIF's frame count, for its `AssetInfo` (nothing for other types or unreadable bytes). */
export function gifAssetExtras(mimeType: string, bytes: Uint8Array): Partial<AssetInfo> {
  if (mimeType !== 'image/gif') return {};
  const frames = countGifFrames(bytes);
  return frames && frames > 0 ? { frames } : {};
}

/** Whether a document uses any video fill or GIF image fill: then the prototype viewer plays media. */
export function usesMedia(doc: Document): boolean {
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (!node || node.type === 'PAGE') continue;
    for (const paint of node.fills) if (paint.type === 'IMAGE' && (paint.video || isAnimatedGifAsset(doc.assets[paint.imageHash]))) return true;
  }
  return false;
}

// ----------------------------------------------------------- interactions

/** What the playing video of a layer reports, for its triggers. */
export type MediaEvent = { type: 'ENDED' } | { type: 'TIME'; from: number; to: number };

/**
 * Whether a trigger is set off by a video event: "After video ends" when it
 * ends (also each time a looping video comes round), "Video hits time" when
 * the time passes its moment going forwards (from < t <= to).
 */
export function mediaTriggerMatches(trigger: Trigger, event: MediaEvent): boolean {
  if (event.type === 'ENDED') return trigger.type === 'AFTER_VIDEO_ENDS';
  if (trigger.type !== 'VIDEO_HITS_TIME') return false;
  const at = trigger.videoTime ?? 0;
  return event.from < at && at <= event.to;
}

/** A video action for the viewer to carry out on the video of a layer. */
export interface MediaCommand {
  nodeId: NodeId;
  action: VideoActionType;
  /** JUMP_TO: the moment; the jumps: how far. Seconds. */
  time: number;
}

/** The command a VIDEO action gives: on its destination layer, or on the layer with the interaction when it has none. */
export function videoCommandOf(action: Action, ownerId: NodeId): MediaCommand {
  const kind = action.videoAction ?? 'TOGGLE_PLAY';
  const fallback = kind === 'JUMP_FORWARD' || kind === 'JUMP_BACKWARD' ? 5 : 0;
  return { nodeId: action.destinationId ?? ownerId, action: kind, time: action.videoTime ?? fallback };
}

/** The state of one playing video, as far as actions change it. */
export interface PlaybackState {
  playing: boolean;
  muted: boolean;
  /** Seconds. */
  time: number;
  /** Seconds; 0 or NaN while unknown. */
  duration: number;
}

/** What a video action does to a video's state. Jumps stay inside the video. */
export function applyVideoCommand(state: PlaybackState, command: Pick<MediaCommand, 'action' | 'time'>): PlaybackState {
  const end = Number.isFinite(state.duration) && state.duration > 0 ? state.duration : Infinity;
  const clamp = (t: number): number => Math.min(end, Math.max(0, t));
  switch (command.action) {
    case 'PLAY':
      return { ...state, playing: true };
    case 'PAUSE':
      return { ...state, playing: false };
    case 'TOGGLE_PLAY':
      return { ...state, playing: !state.playing };
    case 'MUTE':
      return { ...state, muted: true };
    case 'UNMUTE':
      return { ...state, muted: false };
    case 'TOGGLE_MUTE':
      return { ...state, muted: !state.muted };
    case 'JUMP_TO':
      return { ...state, time: clamp(command.time) };
    case 'JUMP_FORWARD':
      return { ...state, time: clamp(state.time + command.time) };
    case 'JUMP_BACKWARD':
      return { ...state, time: clamp(state.time - command.time) };
  }
}

// ------------------------------------------------------------- validation

type Raw = Record<string, unknown>;
const HASH = /^[0-9a-f]{64}$/;
const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const seconds = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(86400, Math.max(0, value)) : fallback);

/** An image paint's video, when it has a valid one (validation). */
export function videoPaintExtras(item: Raw): Partial<ImagePaint> {
  const video = item.video;
  if (!isObject(video) || typeof video.hash !== 'string' || !HASH.test(video.hash)) return {};
  return { video: { hash: video.hash, autoplay: video.autoplay !== false, loop: video.loop !== false, muted: video.muted !== false, controls: video.controls === true } };
}

/** An asset's duration, when it has one (validation). */
export function mediaAssetExtras(item: Raw): Partial<AssetInfo> {
  const out: Partial<AssetInfo> = typeof item.duration === 'number' && Number.isFinite(item.duration) && item.duration > 0 ? { duration: seconds(item.duration, 0) } : {};
  if (typeof item.frames === 'number' && Number.isInteger(item.frames) && item.frames >= 1 && item.frames <= 1_000_000) out.frames = item.frames;
  return out;
}

/** A trigger's video moment, kept only for "Video hits time" (validation). */
export function videoTriggerExtras(trigger: Raw): Partial<Trigger> {
  return trigger.type === 'VIDEO_HITS_TIME' ? { videoTime: seconds(trigger.videoTime, 0) } : {};
}

/** A VIDEO action's kind and time (validation). */
export function videoActionExtras(item: Raw): Partial<Action> {
  if (item.type !== 'VIDEO') return {};
  const kind = (VIDEO_ACTION_TYPES as readonly unknown[]).includes(item.videoAction) ? (item.videoAction as VideoActionType) : 'TOGGLE_PLAY';
  return { videoAction: kind, ...(typeof item.videoTime === 'number' ? { videoTime: seconds(item.videoTime, 0) } : {}) };
}

/**
 * Whether layers (or what is in them) show a video or a GIF: exports then
 * hold their first frame only, which the Export section says.
 */
export function exportsMediaStill(doc: Document, ids: readonly NodeId[]): boolean {
  const shows = (id: NodeId): boolean => {
    const node = doc.nodes[id];
    return !!node && node.type !== 'PAGE' && node.fills.some((paint) => paint.type === 'IMAGE' && (paint.video !== undefined || isAnimatedGifAsset(doc.assets[paint.imageHash])));
  };
  return ids.some((id) => doc.nodes[id] !== undefined && (shows(id) || getDescendantIds(doc, id).some(shows)));
}
