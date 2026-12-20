import { describe, expect, it } from 'vitest';
import { addLayer, approximateMeasurer, createDocument, getPages, imagePaint, patchNode, Player, videoPaint, type Document, type NodeId } from './core';
import { ImageCache, type DecodedImage } from './engine/images/imageCache';
import { MediaPlayback, type VideoElementLike } from './engine/media/playback';
import { renderScene } from './engine/render/scene';
import { TILE_SIZE, TileCache } from './engine/render/tiles';
import { canvasMedia, canvasPlayback, hasPlayableMedia, mediaLayersOnPage, setCanvasMedia, setPlayAll, toggleCanvasPlayback, type CanvasMediaState } from './state/canvasMedia';

const POSTER = 'a'.repeat(64);
const VIDEO = 'b'.repeat(64);
const GIF = 'c'.repeat(64);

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
  listeners: Record<string, (() => void)[]> = {};
  play(): Promise<void> {
    this.paused = false;
    return Promise.resolve();
  }
  pause(): void {
    this.paused = true;
  }
  addEventListener(type: string, listener: () => void): void {
    (this.listeners[type] ??= []).push(listener);
  }
}

const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

function playback() {
  const videos: FakeVideo[] = [];
  const urls: string[] = [];
  const revoked: string[] = [];
  let clock = 0;
  let changes = 0;
  const media = new MediaPlayback({
    images: new ImageCache(async () => null),
    load: async (hash) => ({ mimeType: hash === VIDEO ? 'video/webm' : 'image/gif', bytes: new ArrayBuffer(4) }),
    createVideo: () => {
      const video = new FakeVideo();
      videos.push(video);
      return video;
    },
    createUrl: (_bytes, mime) => {
      urls.push(`blob:${mime}:${urls.length + 1}`);
      return urls[urls.length - 1] as string;
    },
    revokeUrl: (url) => revoked.push(url),
    decodeGif: async () => ({ width: 2, height: 2, frames: [0, 1, 2].map((i) => ({ image: { frame: i } as unknown as CanvasImageSource, delay: 100 })) }),
    now: () => clock,
    onChange: () => changes++,
  });
  return { media, videos, urls, revoked, tick: (ms: number) => (clock += ms), changes: () => changes };
}

/** A page with two rectangles showing the same video, a GIF, and a plain one. */
function page(): { doc: Document; pageId: NodeId; frame: NodeId; a: NodeId; b: NodeId; gif: NodeId; plain: NodeId } {
  const base = createDocument('Canvas media');
  const pageId = getPages(base)[0]!.id;
  const withAssets: Document = {
    ...base,
    assets: {
      [POSTER]: { mimeType: 'image/png', width: 16, height: 9, name: 'clip.png' },
      [VIDEO]: { mimeType: 'video/webm', width: 16, height: 9, name: 'clip.webm', duration: 10 },
      [GIF]: { mimeType: 'image/gif', width: 2, height: 2, name: 'spin.gif' },
    },
  };
  const frame = addLayer(withAssets, 'FRAME', pageId, { name: 'Screen', x: 0, y: 0, width: 1200, height: 400 });
  const a = addLayer(frame.doc, 'RECTANGLE', frame.id, { name: 'A', x: 10, y: 10, width: 160, height: 90, fills: [videoPaint(POSTER, VIDEO)] });
  const b = addLayer(a.doc, 'RECTANGLE', frame.id, { name: 'B', x: 700, y: 10, width: 160, height: 90, fills: [videoPaint(POSTER, VIDEO, { autoplay: false })] });
  const gif = addLayer(b.doc, 'RECTANGLE', frame.id, { name: 'G', x: 10, y: 200, width: 50, height: 50, fills: [imagePaint(GIF)] });
  const plain = addLayer(gif.doc, 'RECTANGLE', frame.id, { name: 'P', x: 300, y: 200, width: 50, height: 50 });
  return { doc: plain.doc, pageId, frame: frame.id, a: a.id, b: b.id, gif: gif.id, plain: plain.id };
}

const settings = (patch: Partial<CanvasMediaState> = {}): CanvasMediaState => ({ playAll: false, hoverPreview: true, hoverId: null, overrides: new Map(), ...patch });

describe('each layer plays its own copy of a video', () => {
  it('in a prototype: two layers with the same file have their own element, actions, events and frames; the file is read and its URL made once', async () => {
    const { doc, frame, a, b } = page();
    const { media, videos, urls, revoked } = playback();
    const stage = new Player({ doc, startId: frame, measurer: approximateMeasurer }).stage();
    media.sync(stage);
    await flush();
    expect(videos).toHaveLength(2);
    expect(urls).toEqual(['blob:video/webm:1']);
    const [first, second] = videos as [FakeVideo, FakeVideo];
    expect(first.src).toBe(second.src);
    // A plays by itself, B waits.
    expect(first.paused).toBe(false);
    expect(second.paused).toBe(true);
    const paint = videoPaint(POSTER, VIDEO);
    expect(media.frame(paint, a)?.image).toBe(first);
    expect(media.frame(paint, b)?.image).toBe(second);
    // An action on B leaves A alone.
    media.apply({ nodeId: b, action: 'JUMP_TO', time: 4 });
    media.apply({ nodeId: b, action: 'PLAY', time: 0 });
    expect(second).toMatchObject({ currentTime: 4, paused: false });
    expect(first.currentTime).toBe(0);
    media.apply({ nodeId: a, action: 'PAUSE', time: 0 });
    expect(first.paused).toBe(true);
    expect(second.paused).toBe(false);
    // Each layer's triggers hear only its own video (B's jump passed nothing).
    expect(media.poll()).toEqual([]);
    first.currentTime = 1;
    second.currentTime = 6;
    expect(media.poll()).toEqual([{ nodeId: a, event: { type: 'TIME', from: 0, to: 1 } }, { nodeId: b, event: { type: 'TIME', from: 4, to: 6 } }]);
    second.ended = true;
    expect(media.poll()).toEqual([{ nodeId: b, event: { type: 'ENDED' } }]);
    media.dispose();
    expect(revoked).toEqual(['blob:video/webm:1']);
  });

  it('the renderer tells the source which layer it paints', () => {
    const { doc, pageId, a, b } = page();
    const drawn: unknown[] = [];
    const ctx = new Proxy({ globalAlpha: 1 } as Record<string, unknown>, {
      get(obj, prop: string) {
        if (prop in obj) return obj[prop];
        return (...args: unknown[]) => {
          if (prop === 'drawImage') drawn.push(args[0]);
        };
      },
      set(obj, prop: string, value) {
        obj[prop] = value;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const poster: DecodedImage = { image: { tag: 'poster' } as unknown as CanvasImageSource, width: 16, height: 9 };
    const asked: (NodeId | undefined)[] = [];
    renderScene(ctx, doc, pageId, {
      size: { width: 1200, height: 400 },
      dpr: 1,
      viewport: { x: 0, y: 0, zoom: 1 },
      background: false,
      images: {
        get: () => poster,
        frame: (paint, nodeId) => {
          if (!paint.video) return null;
          asked.push(nodeId);
          return { image: { tag: nodeId } as unknown as CanvasImageSource, width: 16, height: 9, live: true };
        },
      },
    });
    expect(asked).toEqual([a, b]);
    expect(drawn).toContainEqual({ tag: a });
    expect(drawn).toContainEqual({ tag: b });
  });
});

describe('videos and GIFs on the editing canvas', () => {
  it('finds the layers that can play, and decides which play', () => {
    const { doc, pageId, a, b, gif, plain } = page();
    expect(mediaLayersOnPage(doc, pageId)).toEqual([a, b, gif]);
    expect(hasPlayableMedia(doc, doc.nodes[plain])).toBe(false);
    expect(mediaLayersOnPage(patchNode(doc, a, { visible: false }), pageId)).toEqual([b, gif]);
    // Nothing plays by itself; the layer under the pointer plays while it is there.
    expect(canvasPlayback(doc, pageId, settings())).toEqual({ playing: new Set(), kept: new Set() });
    expect(canvasPlayback(doc, pageId, settings({ hoverId: b }))).toEqual({ playing: new Set([b]), kept: new Set() });
    expect(canvasPlayback(doc, pageId, settings({ hoverId: b, hoverPreview: false })).playing.size).toBe(0);
    // Play videos on canvas: all of them, but one paused by hand stays where it is.
    expect(canvasPlayback(doc, pageId, settings({ playAll: true, overrides: new Map([[a, false]]) }))).toEqual({ playing: new Set([b, gif]), kept: new Set([a]) });
    // Played by hand with the setting off.
    expect(canvasPlayback(doc, pageId, settings({ overrides: new Map([[gif, true]]) }))).toEqual({ playing: new Set([gif]), kept: new Set() });
    // Memory very short: nothing plays; what would is kept where it is.
    expect(canvasPlayback(doc, pageId, settings({ playAll: true }), true)).toEqual({ playing: new Set(), kept: new Set([a, b, gif]) });
  });

  it('the button over a layer plays and pauses it; switching the setting forgets what was done by hand', () => {
    const { doc, pageId, a } = page();
    setCanvasMedia({ playAll: false, hoverPreview: true, hoverId: null, overrides: new Map() });
    toggleCanvasPlayback(doc, pageId, a);
    expect(canvasMedia.getState().overrides.get(a)).toBe(true);
    toggleCanvasPlayback(doc, pageId, a);
    expect(canvasMedia.getState().overrides.get(a)).toBe(false);
    // Previewed under the pointer: the button pauses it.
    setCanvasMedia({ overrides: new Map(), hoverId: a });
    toggleCanvasPlayback(doc, pageId, a);
    expect(canvasMedia.getState().overrides.get(a)).toBe(false);
    setPlayAll(true);
    expect(canvasMedia.getState()).toMatchObject({ playAll: true, overrides: new Map() });
    setCanvasMedia({ playAll: false, hoverId: null });
  });

  it('plays the chosen layers muted and looping, keeps paused ones, and lets go of the rest', async () => {
    const { doc, pageId, a, b, gif } = page();
    const { media, videos, tick, changes } = playback();
    media.syncCanvas(doc, pageId, new Set([a]), new Set());
    await flush();
    expect(videos).toHaveLength(1);
    expect(videos[0]).toMatchObject({ paused: false, muted: true, loop: true });
    expect(changes()).toBeGreaterThan(0);
    expect(media.liveIds()).toEqual([a]);
    // B (same file) starts on its own: a second element; A is paused where it is and kept.
    media.syncCanvas(doc, pageId, new Set([b]), new Set([a]));
    await flush();
    expect(videos).toHaveLength(2);
    expect(videos[0]!.paused).toBe(true);
    expect(videos[1]!.paused).toBe(false);
    expect(media.isPlaying(a)).toBe(false);
    expect(media.isPlaying(b)).toBe(true);
    // A's paused frame is still painted for a moment, then only B moves.
    expect(media.liveIds().sort()).toEqual([a, b].sort());
    tick(1000);
    expect(media.liveIds()).toEqual([b]);
    // A seek finishing on a paused video asks for a repaint.
    videos[0]!.listeners.seeked?.forEach((listener) => listener());
    expect(media.liveIds().sort()).toEqual([a, b].sort());
    tick(1000);
    // Played again, it carries on from where it was.
    videos[0]!.currentTime = 3;
    media.syncCanvas(doc, pageId, new Set([a, b]), new Set());
    expect(videos[0]).toMatchObject({ paused: false, currentTime: 3 });
    // Nothing wanted: both let go, and their tiles drawn again with the poster.
    media.syncCanvas(doc, pageId, new Set(), new Set());
    expect(media.videoCount).toBe(0);
    expect(media.takeReleased().sort()).toEqual([a, b].sort());
    expect(media.takeReleased()).toEqual([]);
    // A GIF plays frame by frame, holds its frame when paused, and goes on from there.
    media.syncCanvas(doc, pageId, new Set([gif]), new Set());
    await flush();
    await flush();
    const still = imagePaint(GIF);
    expect((media.frame(still, gif)?.image as unknown as { frame: number }).frame).toBe(0);
    tick(150);
    expect((media.frame(still, gif)?.image as unknown as { frame: number }).frame).toBe(1);
    media.syncCanvas(doc, pageId, new Set(), new Set([gif]));
    tick(1000);
    expect((media.frame(still, gif)?.image as unknown as { frame: number }).frame).toBe(1);
    expect(media.liveIds()).toEqual([]);
    media.syncCanvas(doc, pageId, new Set([gif]), new Set());
    tick(100);
    expect((media.frame(still, gif)?.image as unknown as { frame: number }).frame).toBe(2);
    // Another layer's GIF is not this one's.
    expect(media.frame(still, a)).toBeNull();
    media.dispose();
  });

  it('draws again only the tiles over a playing layer', () => {
    const { doc, pageId, a } = page();
    const stub = (): CanvasRenderingContext2D =>
      new Proxy({} as Record<string, unknown>, {
        get: (obj, prop: string) => (prop in obj ? obj[prop] : () => undefined),
        set: (obj, prop: string, value) => {
          obj[prop] = value;
          return true;
        },
      }) as unknown as CanvasRenderingContext2D;
    const cache = new TileCache((width, height) => ({ width, height, getContext: () => stub() }) as unknown as HTMLCanvasElement);
    const view = { size: { width: TILE_SIZE * 3 - 1, height: TILE_SIZE - 1 }, dpr: 1, viewport: { x: 0, y: 0, zoom: 1 } };
    expect(cache.draw(stub(), doc, pageId, view).drawn).toBe(3);
    expect(cache.invalidateLayers(doc, pageId, [])).toBe(0);
    expect(cache.draw(stub(), doc, pageId, view).drawn).toBe(0);
    // A is in the first tile only.
    expect(cache.invalidateLayers(doc, pageId, [a])).toBeGreaterThan(0);
    expect(cache.draw(stub(), doc, pageId, view)).toMatchObject({ drawn: 1, reused: 2 });
  });
});
