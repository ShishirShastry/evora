import { describe, expect, it } from 'vitest';
import {
  addLayer,
  addReaction,
  applyVideoCommand,
  approximateMeasurer,
  clipboardAssets,
  createDocument,
  exportsMediaStill,
  getLayer,
  getPages,
  imagePaint,
  isVideoMimeType,
  mediaTriggerMatches,
  newAction,
  newTrigger,
  patchNode,
  Player,
  referencedAssetHashes,
  sniffVideoType,
  STAGE_ID,
  usesMedia,
  repairDocument,
  videoCommandOf,
  videoOf,
  videoPaint,
  videoTypeOf,
  type Document,
  type LayerNode,
  type NodeId,
} from './core';
import { figVideoFor, figVideoPlayback } from './core/fig/figVideo';
import { ImageCache, type AssetBytes, type DecodedImage } from './engine/images/imageCache';
import { decodeGif, frameDelay, frameIndexAt, GifError, isGif, lzwDecode } from './engine/media/gif';
import { MediaPlayback, type VideoElementLike } from './engine/media/playback';
import { renderScene } from './engine/render/scene';
import { MemoryStorage } from './persistence/storage';
import { createEditorStore } from './state/editorStore';
import { importVideoFiles, isVideoFile, placeVideos } from './state/media';
import type { ImageFile } from './state/images';

const POSTER = 'a'.repeat(64);
const VIDEO = 'b'.repeat(64);
const GIF_HASH = 'c'.repeat(64);

function page(): { doc: Document; pageId: NodeId } {
  const doc = createDocument('Media');
  return { doc, pageId: (getPages(doc)[0] as { id: NodeId }).id };
}

/** A screen frame with a video-filled rectangle in it. */
function videoScreen(options: Parameters<typeof videoPaint>[2] = {}): { doc: Document; frame: NodeId; video: NodeId; pageId: NodeId } {
  const { doc: base, pageId } = page();
  const framed = addLayer(base, 'FRAME', pageId, { name: 'Screen', x: 0, y: 0, width: 200, height: 200 });
  const placed = addLayer(framed.doc, 'RECTANGLE', framed.id, { name: 'Clip', x: 10, y: 20, width: 160, height: 90, fills: [videoPaint(POSTER, VIDEO, options)] });
  const doc = { ...placed.doc, assets: { [POSTER]: { mimeType: 'image/png', width: 16, height: 9, name: 'clip.png' }, [VIDEO]: { mimeType: 'video/mp4', width: 16, height: 9, name: 'clip.mp4', duration: 12 } } };
  return { doc, frame: framed.id, video: placed.id, pageId };
}

// ------------------------------------------------------------------ GIFs

/** Writes LZW codes for 4-colour pixels, with a clear code every two pixels so codes stay 3 bits. */
function lzwEncode(pixels: readonly number[]): Uint8Array {
  const codes: number[] = [];
  for (let i = 0; i < pixels.length; i += 2) {
    codes.push(4, pixels[i] as number);
    if (i + 1 < pixels.length) codes.push(pixels[i + 1] as number);
  }
  codes.push(5);
  const out: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const code of codes) {
    buffer |= code << bits;
    bits += 3;
    while (bits >= 8) {
      out.push(buffer & 255);
      buffer >>= 8;
      bits -= 8;
    }
  }
  if (bits > 0) out.push(buffer & 255);
  return new Uint8Array(out);
}

interface TestFrame {
  pixels: number[];
  delay: number;
  transparent?: number;
  disposal?: number;
  box?: { left: number; top: number; width: number; height: number };
}

/** A GIF of `width × height` with a 4-colour table: red, green, blue, white. */
function makeGif(width: number, height: number, frames: readonly TestFrame[]): Uint8Array {
  const out: number[] = [...'GIF89a'].map((c) => c.charCodeAt(0));
  const u16 = (n: number): void => void out.push(n & 255, n >> 8);
  u16(width);
  u16(height);
  out.push(0x81, 0, 0);
  out.push(255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255);
  for (const frame of frames) {
    out.push(0x21, 0xf9, 4, ((frame.disposal ?? 0) << 2) | (frame.transparent !== undefined ? 1 : 0));
    u16(frame.delay);
    out.push(frame.transparent ?? 0, 0);
    const box = frame.box ?? { left: 0, top: 0, width, height };
    out.push(0x2c);
    u16(box.left);
    u16(box.top);
    u16(box.width);
    u16(box.height);
    out.push(0, 2);
    const data = lzwEncode(frame.pixels);
    for (let i = 0; i < data.length; i += 255) {
      const part = data.subarray(i, i + 255);
      out.push(part.length, ...part);
    }
    out.push(0);
  }
  out.push(0x3b);
  return new Uint8Array(out);
}

const px = (rgba: Uint8ClampedArray, i: number): number[] => [...rgba.subarray(i * 4, i * 4 + 4)];

describe('GIF decoding', () => {
  it('decodes every frame, composed, with its delay', () => {
    const gif = makeGif(2, 2, [
      { pixels: [0, 1, 2, 3], delay: 5 },
      { pixels: [3, 3, 0, 0], delay: 0 },
    ]);
    expect(isGif(gif)).toBe(true);
    const decoded = decodeGif(gif);
    expect(decoded.width).toBe(2);
    expect(decoded.frames).toHaveLength(2);
    expect(px(decoded.frames[0]!.rgba, 0)).toEqual([255, 0, 0, 255]);
    expect(px(decoded.frames[0]!.rgba, 3)).toEqual([255, 255, 255, 255]);
    expect(px(decoded.frames[1]!.rgba, 0)).toEqual([255, 255, 255, 255]);
    expect(decoded.frames.map((frame) => frame.delay)).toEqual([50, 100]);
  });

  it('keeps what is under transparent pixels, and clears a frame disposed to the background', () => {
    const gif = makeGif(2, 1, [
      { pixels: [0, 0], delay: 10, disposal: 2, box: { left: 0, top: 0, width: 1, height: 1 } },
      { pixels: [1, 2], delay: 10, transparent: 2 },
    ]);
    const { frames } = decodeGif(gif);
    expect(px(frames[0]!.rgba, 0)).toEqual([255, 0, 0, 255]);
    // The first frame was cleared, and the second's transparent pixel shows what is under it: nothing.
    expect(px(frames[1]!.rgba, 0)).toEqual([0, 255, 0, 255]);
    expect(px(frames[1]!.rgba, 1)).toEqual([0, 0, 0, 0]);
  });

  it('decodes LZW codes that refer to the entry being made', () => {
    // Codes with min size 2: clear, 1, then 6 (the entry not yet made: 1,1), then end.
    const codes = [4, 1, 6, 5];
    let buffer = 0;
    let bits = 0;
    const bytes: number[] = [];
    for (const code of codes) {
      buffer |= code << bits;
      bits += 3;
      while (bits >= 8) {
        bytes.push(buffer & 255);
        buffer >>= 8;
        bits -= 8;
      }
    }
    if (bits) bytes.push(buffer & 255);
    expect([...lzwDecode(new Uint8Array(bytes), 2, 3)]).toEqual([1, 1, 1]);
  });

  it('refuses what is not a GIF, and plays frames round and round', () => {
    expect(() => decodeGif(new Uint8Array([1, 2, 3]))).toThrow(GifError);
    expect(frameDelay(0)).toBe(100);
    expect(frameDelay(4)).toBe(40);
    expect(frameIndexAt([100, 50], 0)).toBe(0);
    expect(frameIndexAt([100, 50], 120)).toBe(1);
    expect(frameIndexAt([100, 50], 160)).toBe(0);
    expect(frameIndexAt([100], 999)).toBe(0);
  });
});

// ----------------------------------------------------------------- the core

describe('video fills in the document', () => {
  it('knows video files by type, extension and signature', () => {
    expect(isVideoMimeType('video/webm')).toBe(true);
    expect(videoTypeOf({ name: 'a.MOV', type: '' })).toBe('video/quicktime');
    expect(videoTypeOf({ name: 'a.png', type: 'image/png' })).toBeNull();
    expect(isVideoFile({ name: 'clip.mp4', type: '' })).toBe(true);
    const ftyp = (brand: string): Uint8Array => new Uint8Array([0, 0, 0, 20, ...[...`ftyp${brand}`].map((c) => c.charCodeAt(0))]);
    expect(sniffVideoType(ftyp('isom'))).toBe('video/mp4');
    expect(sniffVideoType(ftyp('qt  '))).toBe('video/quicktime');
    expect(sniffVideoType(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]))).toBe('video/webm');
    expect(sniffVideoType(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toBeNull();
  });

  it('is an image paint of the poster frame with the video and how it plays', () => {
    const paint = videoPaint(POSTER, VIDEO, { controls: true });
    expect(paint).toMatchObject({ type: 'IMAGE', imageHash: POSTER, scaleMode: 'FILL', video: { hash: VIDEO, autoplay: true, loop: true, muted: true, controls: true } });
    const { doc, video } = videoScreen();
    expect(videoOf(getLayer(doc, video) as LayerNode)?.video.hash).toBe(VIDEO);
    expect(usesMedia(doc)).toBe(true);
    expect(usesMedia(page().doc)).toBe(false);
  });

  it('survives validation; a bad video is dropped and leaves the poster; old files are unchanged', () => {
    const { doc, video } = videoScreen({ autoplay: false });
    const { doc: document, repairs } = repairDocument(JSON.parse(JSON.stringify(doc)));
    expect(repairs).toEqual([]);
    expect((getLayer(document, video) as LayerNode).fills[0]).toEqual((getLayer(doc, video) as LayerNode).fills[0]);
    expect(document.assets[VIDEO]?.duration).toBe(12);
    const broken = JSON.parse(JSON.stringify(doc));
    broken.nodes[video].fills[0].video = { hash: 'nope' };
    const fixed = repairDocument(broken).doc;
    expect((getLayer(fixed, video) as LayerNode).fills[0]).toEqual(imagePaint(POSTER));
    const plain = page().doc;
    expect(repairDocument(JSON.parse(JSON.stringify(plain))).doc).toEqual(plain);
  });

  it('carries the video with the poster in saved files and the clipboard', () => {
    const { doc, video } = videoScreen();
    expect(referencedAssetHashes(doc).sort()).toEqual([POSTER, VIDEO]);
    const node = getLayer(doc, video) as LayerNode;
    expect(Object.keys(clipboardAssets(doc, { roots: [{ nodes: [node] }] } as never)).sort()).toEqual([POSTER, VIDEO]);
  });

  it('says when exports hold only a first frame', () => {
    const { doc, frame } = videoScreen();
    expect(exportsMediaStill(doc, [frame])).toBe(true);
    const { doc: plain, pageId } = page();
    const gif = addLayer({ ...plain, assets: { [GIF_HASH]: { mimeType: 'image/gif', width: 2, height: 2, name: 'a.gif' } } }, 'RECTANGLE', pageId, { fills: [imagePaint(GIF_HASH)] });
    expect(exportsMediaStill(gif.doc, [gif.id])).toBe(true);
    const still = addLayer(plain, 'RECTANGLE', pageId, { fills: [imagePaint(POSTER)] });
    expect(exportsMediaStill(still.doc, [still.id])).toBe(false);
  });
});

describe('video triggers and actions', () => {
  it('validates the new triggers and the video action', () => {
    const { doc, video, frame } = videoScreen();
    const withReaction = addReaction(doc, video, { ...newTrigger('VIDEO_HITS_TIME'), videoTime: 3 }, [{ ...newAction('VIDEO'), videoAction: 'JUMP_FORWARD', videoTime: 2 }])!.doc;
    const again = addReaction(withReaction, frame, newTrigger('AFTER_VIDEO_ENDS'), [newAction('VIDEO')])!.doc;
    const { doc: document } = repairDocument(JSON.parse(JSON.stringify(again)));
    expect((getLayer(document, video) as LayerNode).reactions[0]).toMatchObject({ trigger: { type: 'VIDEO_HITS_TIME', videoTime: 3 }, actions: [{ type: 'VIDEO', videoAction: 'JUMP_FORWARD', videoTime: 2 }] });
    expect((getLayer(document, frame) as LayerNode).reactions[0]).toMatchObject({ trigger: { type: 'AFTER_VIDEO_ENDS' }, actions: [{ type: 'VIDEO', videoAction: 'TOGGLE_PLAY' }] });
    const raw = JSON.parse(JSON.stringify(again));
    raw.nodes[video].reactions[0].actions[0].videoAction = 'EXPLODE';
    raw.nodes[video].reactions[0].trigger.videoTime = -5;
    const fixed = repairDocument(raw).doc;
    expect((getLayer(fixed, video) as LayerNode).reactions[0]).toMatchObject({ trigger: { videoTime: 0 }, actions: [{ videoAction: 'TOGGLE_PLAY' }] });
  });

  it('matches events to triggers', () => {
    expect(mediaTriggerMatches(newTrigger('AFTER_VIDEO_ENDS'), { type: 'ENDED' })).toBe(true);
    expect(mediaTriggerMatches(newTrigger('ON_CLICK'), { type: 'ENDED' })).toBe(false);
    const at3 = { ...newTrigger('VIDEO_HITS_TIME'), videoTime: 3 };
    expect(mediaTriggerMatches(at3, { type: 'TIME', from: 2.9, to: 3.1 })).toBe(true);
    expect(mediaTriggerMatches(at3, { type: 'TIME', from: 3, to: 3.5 })).toBe(false);
    expect(mediaTriggerMatches(at3, { type: 'ENDED' })).toBe(false);
    expect(mediaTriggerMatches(newTrigger('VIDEO_HITS_TIME'), { type: 'TIME', from: -1, to: 0.1 })).toBe(true);
  });

  it('turns actions into commands and commands into playback states', () => {
    expect(videoCommandOf(newAction('VIDEO'), 'me')).toEqual({ nodeId: 'me', action: 'TOGGLE_PLAY', time: 0 });
    expect(videoCommandOf({ ...newAction('VIDEO', { destinationId: 'other' }), videoAction: 'JUMP_BACKWARD' }, 'me')).toEqual({ nodeId: 'other', action: 'JUMP_BACKWARD', time: 5 });
    const s = { playing: false, muted: true, time: 4, duration: 10 };
    expect(applyVideoCommand(s, { action: 'PLAY', time: 0 }).playing).toBe(true);
    expect(applyVideoCommand({ ...s, playing: true }, { action: 'PAUSE', time: 0 }).playing).toBe(false);
    expect(applyVideoCommand(s, { action: 'TOGGLE_PLAY', time: 0 }).playing).toBe(true);
    expect(applyVideoCommand(s, { action: 'UNMUTE', time: 0 }).muted).toBe(false);
    expect(applyVideoCommand({ ...s, muted: false }, { action: 'MUTE', time: 0 }).muted).toBe(true);
    expect(applyVideoCommand(s, { action: 'TOGGLE_MUTE', time: 0 }).muted).toBe(false);
    expect(applyVideoCommand(s, { action: 'JUMP_TO', time: 7 }).time).toBe(7);
    expect(applyVideoCommand(s, { action: 'JUMP_TO', time: 70 }).time).toBe(10);
    expect(applyVideoCommand(s, { action: 'JUMP_FORWARD', time: 5 }).time).toBe(9);
    expect(applyVideoCommand(s, { action: 'JUMP_BACKWARD', time: 5 }).time).toBe(0);
    expect(applyVideoCommand({ ...s, duration: NaN }, { action: 'JUMP_FORWARD', time: 50 }).time).toBe(54);
  });

  it('the player queues video actions and runs video triggers of layers on screen', () => {
    const { doc: base, frame, video, pageId } = videoScreen();
    const next = addLayer(base, 'FRAME', pageId, { name: 'Next', x: 400, y: 0, width: 200, height: 200 });
    let doc = addReaction(next.doc, video, newTrigger('AFTER_VIDEO_ENDS'), [newAction('NAVIGATE', { destinationId: next.id })])!.doc;
    doc = addReaction(doc, video, { ...newTrigger('VIDEO_HITS_TIME'), videoTime: 2 }, [{ ...newAction('VIDEO'), videoAction: 'MUTE' }])!.doc;
    const button = addLayer(doc, 'RECTANGLE', frame, { x: 0, y: 150, width: 50, height: 50 });
    doc = addReaction(button.doc, button.id, newTrigger('ON_CLICK'), [{ ...newAction('VIDEO', { destinationId: video }), videoAction: 'PLAY' }])!.doc;
    const player = new Player({ doc, startId: frame, measurer: approximateMeasurer });
    player.advance(0);
    player.pointerDown({ x: 10, y: 160 });
    player.pointerUp({ x: 10, y: 160 });
    expect(player.media).toEqual([{ nodeId: video, action: 'PLAY', time: 0 }]);
    expect(player.mediaEvent(video, { type: 'TIME', from: 1, to: 2.5 })).toBe(true);
    expect(player.media[1]).toEqual({ nodeId: video, action: 'MUTE', time: 0 });
    expect(player.mediaEvent(button.id, { type: 'ENDED' })).toBe(false);
    expect(player.mediaEvent(video, { type: 'ENDED' })).toBe(true);
    expect(player.screenId).toBe(next.id);
    // The video is not on the screen any more: its triggers do not run.
    expect(player.mediaEvent(video, { type: 'ENDED' })).toBe(false);
  });
});

// ------------------------------------------------------------- playback

class FakeVideo implements VideoElementLike {
  src = '';
  currentTime = 0;
  duration = 10;
  muted = false;
  loop = false;
  paused = true;
  ended = false;
  videoWidth = 16;
  videoHeight = 9;
  readyState = 4;
  playsInline = false;
  plays = 0;
  play(): Promise<void> {
    this.plays++;
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function playback(gifFrames = 2) {
  const videos: FakeVideo[] = [];
  const revoked: string[] = [];
  let clock = 0;
  const posters = new ImageCache(async () => null);
  const media = new MediaPlayback({
    images: posters,
    load: async (hash) => ({ mimeType: hash === VIDEO ? 'video/mp4' : 'image/gif', bytes: new ArrayBuffer(4) }),
    createVideo: () => {
      const video = new FakeVideo();
      videos.push(video);
      return video;
    },
    createUrl: (_bytes, mime) => `blob:${mime}:${videos.length}`,
    revokeUrl: (url) => revoked.push(url),
    decodeGif: async () => ({ width: 2, height: 2, frames: Array.from({ length: gifFrames }, (_, i) => ({ image: { frame: i } as unknown as CanvasImageSource, delay: 100 })) }),
    now: () => clock,
  });
  return { media, videos, revoked, tick: (ms: number) => (clock += ms) };
}

function stageOf(doc: Document, frame: NodeId): Document {
  const player = new Player({ doc, startId: frame, measurer: approximateMeasurer });
  return player.stage();
}

describe('media playback in prototypes', () => {
  it('starts a video that plays by itself when its screen shows, and shows its frames', async () => {
    const { doc, frame, video } = videoScreen();
    const { media, videos } = playback();
    const stage = stageOf(doc, frame);
    const paint = videoOf(getLayer(stage, video) as LayerNode)!;
    media.sync(stage);
    expect(media.frame(paint)).toBeNull(); // still loading: the poster shows
    await flush();
    expect(videos).toHaveLength(1);
    const element = videos[0]!;
    expect(element).toMatchObject({ src: 'blob:video/mp4:1', muted: true, loop: true, paused: false, playsInline: true });
    expect(media.frame(paint)).toMatchObject({ image: element, width: 16, height: 9, live: true });
    expect(media.animating()).toBe(true);
    element.readyState = 1;
    expect(media.frame(paint)).toBeNull();
  });

  it('does not start a video that waits to be played, until an action plays it', async () => {
    const { doc, frame, video } = videoScreen({ autoplay: false, muted: false });
    const { media, videos, tick } = playback();
    media.sync(stageOf(doc, frame));
    await flush();
    const element = videos[0]!;
    expect(element.paused).toBe(true);
    expect(element.muted).toBe(false);
    tick(1000);
    expect(media.animating()).toBe(false);
    media.apply({ nodeId: video, action: 'PLAY', time: 0 });
    expect(element.paused).toBe(false);
    media.apply({ nodeId: video, action: 'JUMP_TO', time: 4 });
    expect(element.currentTime).toBe(4);
    media.apply({ nodeId: video, action: 'TOGGLE_MUTE', time: 0 });
    expect(element.muted).toBe(true);
    media.apply({ nodeId: video, action: 'PAUSE', time: 0 });
    expect(element.paused).toBe(true);
    expect(media.animating()).toBe(true); // the new frame is painted
    media.apply({ nodeId: 'not-a-video', action: 'PLAY', time: 0 });
    expect(element.paused).toBe(true);
  });

  it('keeps actions given while the video loads', async () => {
    const { doc, frame, video } = videoScreen({ autoplay: false });
    const { media, videos } = playback();
    media.sync(stageOf(doc, frame));
    media.apply({ nodeId: video, action: 'JUMP_TO', time: 3 });
    media.apply({ nodeId: video, action: 'PLAY', time: 0 });
    await flush();
    expect(videos[0]).toMatchObject({ currentTime: 3, paused: false });
  });

  it('reports the time passed, the end, and coming round in a loop', async () => {
    const { doc, frame, video } = videoScreen({ loop: false });
    const { media, videos } = playback();
    media.sync(stageOf(doc, frame));
    await flush();
    const element = videos[0]!;
    element.currentTime = 2;
    expect(media.poll()).toEqual([{ nodeId: video, event: { type: 'TIME', from: 0, to: 2 } }]);
    element.currentTime = 10;
    element.ended = true;
    expect(media.poll()).toEqual([
      { nodeId: video, event: { type: 'TIME', from: 2, to: 10 } },
      { nodeId: video, event: { type: 'ENDED' } },
    ]);
    expect(media.poll()).toEqual([]);
    // A jump back is not "passing" anything.
    media.apply({ nodeId: video, action: 'JUMP_TO', time: 1 });
    element.ended = false;
    expect(media.poll()).toEqual([]);

    const looping = videoScreen({ loop: true });
    const second = playback();
    second.media.sync(stageOf(looping.doc, looping.frame));
    await flush();
    const loop = second.videos[0]!;
    loop.currentTime = 9.5;
    second.media.poll();
    loop.currentTime = 0.5;
    expect(second.media.poll().map((entry) => entry.event)).toEqual([{ type: 'TIME', from: 9.5, to: 10 }, { type: 'ENDED' }, { type: 'TIME', from: -1, to: 0.5 }]);
  });

  it('stops and lets go of a video whose screen has gone', async () => {
    const { doc, frame, pageId } = videoScreen();
    const other = addLayer(doc, 'FRAME', pageId, { x: 400, y: 0, width: 100, height: 100 });
    const { media, videos, revoked } = playback();
    media.sync(stageOf(other.doc, frame));
    await flush();
    media.sync(stageOf(other.doc, other.id));
    expect(videos[0]!.paused).toBe(true);
    expect(revoked).toEqual(['blob:video/mp4:1']);
    expect(media.poll()).toEqual([]);
    media.dispose();
  });

  it('gives the controls of videos that show them, where they are', async () => {
    const { doc, frame, video } = videoScreen({ controls: true });
    const { media } = playback();
    media.sync(stageOf(doc, frame));
    expect(media.controls()).toMatchObject([{ nodeId: video, playing: true, muted: true, time: 0, duration: 0 }]);
    await flush();
    expect(media.controls()[0]).toMatchObject({ nodeId: video, playing: true, duration: 10, bounds: { x: 10, y: 20, width: 160, height: 90 } });
    const plain = videoScreen();
    const other = playback();
    other.media.sync(stageOf(plain.doc, plain.frame));
    expect(other.media.controls()).toEqual([]);
  });

  it('plays animated GIFs frame by frame, and leaves still images alone', async () => {
    const { doc: base, pageId } = page();
    const framed = addLayer({ ...base, assets: { [GIF_HASH]: { mimeType: 'image/gif', width: 2, height: 2, name: 'a.gif' } } }, 'FRAME', pageId, { width: 100, height: 100 });
    const gif = addLayer(framed.doc, 'RECTANGLE', framed.id, { width: 50, height: 50, fills: [imagePaint(GIF_HASH)] });
    const { media, tick } = playback();
    media.sync(stageOf(gif.doc, framed.id));
    expect(media.gifsShown.has(GIF_HASH)).toBe(true);
    await flush();
    await flush();
    const paint = imagePaint(GIF_HASH);
    expect((media.frame(paint)?.image as unknown as { frame: number }).frame).toBe(0);
    tick(150);
    expect((media.frame(paint)?.image as unknown as { frame: number }).frame).toBe(1);
    expect(media.animating()).toBe(true);
    expect(media.frame(imagePaint(POSTER))).toBeNull();
  });

  it('the renderer draws the current frame of a playing video, and the poster otherwise', () => {
    const { doc, frame } = videoScreen();
    const calls: unknown[][] = [];
    const ctx = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(obj, prop: string) {
        if (prop in obj) return obj[prop];
        return (...args: unknown[]) => {
          if (prop === 'drawImage') calls.push(args);
        };
      },
      set(obj, prop: string, value) {
        obj[prop] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const poster: DecodedImage = { image: { tag: 'poster' } as unknown as CanvasImageSource, width: 16, height: 9 };
    const live: DecodedImage = { image: { tag: 'video' } as unknown as CanvasImageSource, width: 16, height: 9, live: true };
    const view = { size: { width: 300, height: 300 }, dpr: 1, viewport: { x: 0, y: 0, zoom: 1 }, background: false };
    const pageId = getPages(doc)[0]!.id;
    renderScene(ctx, doc, pageId, { ...view, images: { get: () => poster } });
    expect(calls.at(-1)?.[0]).toBe(poster.image);
    renderScene(ctx, doc, pageId, { ...view, images: { get: () => poster, frame: (paint) => (paint.video ? live : null) } });
    expect(calls.at(-1)?.[0]).toBe(live.image);
    expect(frame).toBeTruthy();
  });
});

// ---------------------------------------------------------------- import

describe('placing videos', () => {
  const file = (name: string, type: string, text: string): ImageFile => {
    const bytes = new TextEncoder().encode(text);
    return { name, type, arrayBuffer: async () => bytes.buffer.slice(0) as ArrayBuffer };
  };
  const decode = async (asset: AssetBytes): Promise<DecodedImage> => ({ image: { asset } as unknown as CanvasImageSource, width: 32, height: 18 });

  it('stores the video and its poster frame, and places a rectangle with a video fill, in one undo step', async () => {
    const storage = new MemoryStorage();
    const images = new ImageCache((hash) => storage.loadAsset(hash), decode);
    const store = createEditorStore(createDocument('Videos'));
    store.getState().setCanvasSize({ width: 800, height: 600 });
    const capture = async (bytes: ArrayBuffer) => {
      if (new TextDecoder().decode(bytes) === 'broken') throw new Error('cannot play');
      return { png: new TextEncoder().encode('png').buffer as ArrayBuffer, width: 320, height: 180, duration: 7.5 };
    };
    const { imported, failed } = await importVideoFiles(storage, images, [file('clip.mp4', 'video/mp4', 'movie'), file('bad.webm', '', 'broken'), file('x.txt', 'text/plain', 'x')], capture);
    expect(failed).toBe(2);
    expect(imported).toHaveLength(1);
    const { video, poster } = imported[0]!;
    expect(video.info).toEqual({ mimeType: 'video/mp4', width: 320, height: 180, name: 'clip.mp4', duration: 7.5 });
    expect((await storage.loadAsset(video.hash))?.mimeType).toBe('video/mp4');
    expect((await storage.loadAsset(poster.hash))?.mimeType).toBe('image/png');
    expect(images.get(poster.hash)).not.toBeNull();

    const [id] = placeVideos(store, imported) as [NodeId];
    const state = store.getState();
    const layer = getLayer(state.doc, id) as LayerNode;
    expect(layer).toMatchObject({ name: 'clip', width: 320, height: 180, x: 240, y: 210 });
    expect(layer.fills).toEqual([videoPaint(poster.hash, video.hash)]);
    expect(state.doc.assets[video.hash]?.mimeType).toBe('video/mp4');
    expect(state.doc.assets[poster.hash]?.mimeType).toBe('image/png');
    expect(state.undoStack.map((entry) => entry.label)).toEqual(['Place video']);
    expect(referencedAssetHashes(state.doc).sort()).toEqual([poster.hash, video.hash].sort());
  });
});

// -------------------------------------------------------------------- .fig

describe('video fills in .fig files', () => {
  const sha = async (bytes: Uint8Array): Promise<string> => `${bytes.length}`.padStart(64, '0');
  const mp4 = new Uint8Array([0, 0, 0, 20, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

  it('reads the video from the archive, or from a blob', async () => {
    const key = new Uint8Array([0xab, 0xcd]);
    const zipped = new Map([['videos/abcd', mp4]]);
    expect(await figVideoFor({ video: { hash: key } }, zipped, [], sha)).toMatchObject({ mimeType: 'video/mp4', bytes: mp4 });
    expect(await figVideoFor({ video: { dataBlob: 0 } }, new Map(), [mp4], sha)).toMatchObject({ mimeType: 'video/mp4' });
    expect(await figVideoFor({ video: { hash: key } }, new Map(), [], sha)).toBeNull();
    expect(await figVideoFor({ video: { hash: key } }, new Map([['images/abcd', new Uint8Array([1, 2, 3])]]), [], sha)).toBeNull();
  });

  it('reads how it plays, with Figma defaults', () => {
    expect(figVideoPlayback({})).toEqual({ autoplay: true, loop: true, muted: true, controls: false });
    expect(figVideoPlayback({ videoPlayback: { autoplay: false, mediaLoop: false, muted: false } })).toEqual({ autoplay: false, loop: false, muted: false, controls: false });
  });

  it('a stage keeps video layers on the stage page', () => {
    const { doc, frame, video } = videoScreen();
    const stage = stageOf(doc, frame);
    expect(stage.nodes[STAGE_ID]).toBeTruthy();
    expect(videoOf(stage.nodes[video] as LayerNode)).not.toBeNull();
    expect(patchNode).toBeTypeOf('function');
  });
});

describe('video fields in the panels', () => {
  it('lists the layers a video action can play, this layer first', async () => {
    const { videoLayerChoices, VIDEO_ACTION_LABELS } = await import('./ui/panels/VideoInteractionFields');
    const { formatDuration } = await import('./ui/panels/VideoPaintFields');
    const { sameControls } = await import('./ui/prototype/VideoControls');
    const { doc, frame, video } = videoScreen();
    const second = addLayer(doc, 'RECTANGLE', frame, { name: 'Another', fills: [videoPaint(POSTER, VIDEO)] });
    expect(videoLayerChoices(second.doc, getLayer(second.doc, second.id) as LayerNode)).toEqual([
      [second.id, 'Another (this layer)'],
      [video, 'Clip'],
    ]);
    expect(Object.keys(VIDEO_ACTION_LABELS)).toHaveLength(9);
    expect(formatDuration(65)).toBe('1:05');
    expect(formatDuration(0)).toBe('0:00');
    const state = { nodeId: video, bounds: { x: 0, y: 0, width: 10, height: 10 }, playing: true, muted: false, time: 1.01, duration: 5 };
    expect(sameControls([state], [{ ...state, time: 1.02 }])).toBe(true);
    expect(sameControls([state], [{ ...state, time: 1.5 }])).toBe(false);
    expect(sameControls([state], [])).toBe(false);
  });
});
