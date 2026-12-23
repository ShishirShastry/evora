import { describe, expect, it } from 'vitest';
import {
  addLayer,
  addReaction,
  approximateMeasurer,
  createDocument,
  getPages,
  newAction,
  newTrigger,
  patchNodes,
  setKeyframe,
  solidPaint,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
} from './core';
import { decodeGif } from './engine/media/gif';
import { ExportMedia, type SeekableVideo } from './engine/video/exportMedia';
import { exportAnimation, outputSize, type ExportCanvas } from './engine/video/exportAnimation';
import { autoFlowScript, frameAnimates, frameCount, frameStepper, frameTime, prototypeStepper, type RecordedSession } from './engine/video/frameSources';
import { changedRect, gifDelays, GifWriter, quantize } from './engine/video/gifEncoder';
import { muxMp4, readMp4, readMp4Sound } from './engine/video/mp4';
import type { AudioTrack, EncodedSample, VideoTrackInfo } from './engine/video/track';
import { codecCandidates } from './engine/video/videoEncoder';
import { muxWebm, readWebm } from './engine/video/webm';

/** 1.3: animation export (MP4, WebM, GIF): frame stepping, the encoders, the containers. */

// Node's modules, for the check against ffmpeg (the app's types are the browser's).
const { execFileSync, spawnSync } = (await import('node:child_process' as string)) as {
  execFileSync(command: string, args: string[]): Uint8Array & { toString(): string };
  spawnSync(command: string, args: string[]): { status: number | null };
};
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = (await import('node:fs' as string)) as {
  mkdtempSync(prefix: string): string;
  readFileSync(path: string): Uint8Array;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
  writeFileSync(path: string, data: Uint8Array): void;
};
const { tmpdir } = (await import('node:os' as string)) as { tmpdir(): string };
const { join } = (await import('node:path' as string)) as { join(...parts: string[]): string };

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };

function motionScene(): { doc: Document; frameId: NodeId; boxId: NodeId } {
  let doc = createDocument('Anim');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const frame = addLayer(doc, 'FRAME', pageId, { name: 'Screen', x: 0, y: 0, width: 200, height: 100, fills: [solidPaint({ r: 1, g: 1, b: 1 })] });
  const box = addLayer(frame.doc, 'RECTANGLE', frame.id, { name: 'Box', x: 0, y: 0, width: 20, height: 20, fills: [solidPaint(RED)] });
  doc = box.doc;
  let motion = setKeyframe(undefined, box.id, 'x', 0, 0, 'LINEAR');
  motion = setKeyframe(motion, box.id, 'x', 1000, 100, 'LINEAR');
  motion = { ...motion, duration: 1000 };
  doc = patchNodes(doc, { [frame.id]: { motion } as Partial<FrameNode> });
  return { doc, frameId: frame.id, boxId: box.id };
}

/** Two screens: a button on A goes to B (dissolve 300 ms), a button on B goes back to A. */
function flowScene(): { doc: Document; a: NodeId; b: NodeId; goB: NodeId; goA: NodeId } {
  let doc = createDocument('Flow');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const a = addLayer(doc, 'FRAME', pageId, { name: 'A', x: 0, y: 0, width: 100, height: 200, fills: [solidPaint(RED)] });
  const b = addLayer(a.doc, 'FRAME', pageId, { name: 'B', x: 200, y: 0, width: 100, height: 200, fills: [solidPaint(BLUE)] });
  const goB = addLayer(b.doc, 'RECTANGLE', a.id, { name: 'Next', x: 10, y: 150, width: 80, height: 40 });
  const goA = addLayer(goB.doc, 'RECTANGLE', b.id, { name: 'Back', x: 10, y: 150, width: 80, height: 40 });
  doc = goA.doc;
  doc = (addReaction(doc, goB.id, newTrigger('ON_CLICK'), [newAction('NAVIGATE', { destinationId: b.id })]) as { doc: Document }).doc;
  doc = (addReaction(doc, goA.id, newTrigger('ON_CLICK'), [newAction('NAVIGATE', { destinationId: a.id })]) as { doc: Document }).doc;
  return { doc, a: a.id, b: b.id, goB: goB.id, goA: goA.id };
}

describe('frame stepping', () => {
  it('counts frames and their moments from a length and a frame rate', () => {
    expect(frameCount(1000, 30)).toBe(30);
    expect(frameCount(2500, 24)).toBe(60);
    expect(frameCount(0, 30)).toBe(1);
    expect(frameTime(15, 30)).toBe(500);
    expect(frameTime(0, 60)).toBe(0);
    expect(gifDelays(3, 30)).toEqual([3, 4, 3]);
    expect(gifDelays(30, 30).reduce((a, b) => a + b, 0)).toBe(100);
  });

  it('samples a frame’s timeline at each moment, on its own clock', () => {
    const { doc, frameId, boxId } = motionScene();
    expect(frameAnimates(doc, frameId)).toEqual({ motion: true, fills: false, sound: false });
    const stepper = frameStepper(doc, frameId);
    expect(stepper.size).toEqual({ width: 200, height: 100 });
    expect(stepper.duration).toBe(1000);
    const xs = [0, 250, 500, 1000, 1500].map((t) => (stepper.step(t).doc.nodes[boxId] as LayerNode).x);
    expect(xs.map((x) => Math.round(x))).toEqual([0, 25, 50, 100, 100]);
    const state = stepper.step(500);
    expect(state.roots).toEqual([frameId]);
    expect(state.seconds).toBe(0.5);
    expect(state.playAll).toBe(true);
    // The same moment twice gives the same picture: nothing depends on the wall clock.
    expect((frameStepper(doc, frameId).step(500).doc.nodes[boxId] as LayerNode).x).toBe((state.doc.nodes[boxId] as LayerNode).x);
  });

  it('loops the timeline when it is set to loop', () => {
    const { doc, frameId, boxId } = motionScene();
    const looped = patchNodes(doc, { [frameId]: { motion: { ...(doc.nodes[frameId] as FrameNode).motion!, loop: true } } as Partial<FrameNode> });
    expect(Math.round((frameStepper(looped, frameId).step(1250).doc.nodes[boxId] as LayerNode).x)).toBe(25);
  });

  it('walks a prototype by clicking each interaction in turn, with its transitions', () => {
    const { doc, a, b } = flowScene();
    const script = autoFlowScript(doc, a, approximateMeasurer, { hold: 1000, viewport: null });
    expect(script.steps).toBe(2);
    const downs = script.events.filter((event) => event.type === 'down');
    expect(downs.map((event) => [event.at, event.x, event.y])).toEqual([
      [1000, 50, 170],
      [2400, 50, 170],
    ]);
    expect(script.duration).toBe(3800);
    const stepper = prototypeStepper(doc, a, script.events, script.duration, approximateMeasurer, null);
    const shown = (t: number): { id: NodeId; opacity: number }[] => {
      const state = stepper.step(t);
      return [a, b]
        .filter((id) => (state.doc.nodes[id] as LayerNode | undefined)?.parentId === state.pageId)
        .map((id) => ({ id, opacity: Math.round((state.doc.nodes[id] as LayerNode).opacity * 100) / 100 }));
    };
    expect(shown(500)).toEqual([{ id: a, opacity: 1 }]);
    // Half way through the dissolve (click let go at 1100 ms, 300 ms long).
    const middle = shown(1250);
    expect(middle.map((entry) => entry.id)).toEqual([a, b]);
    expect(middle[1]?.opacity).toBeGreaterThan(0.2);
    expect(middle[1]?.opacity).toBeLessThan(0.9);
    expect(shown(2000)).toEqual([{ id: b, opacity: 1 }]);
    expect(shown(3700)).toEqual([{ id: a, opacity: 1 }]);
    expect(stepper.step(3700).taps).toEqual([]);
  });

  it('marks taps for a moment after the pointer goes down', () => {
    const { doc, a } = flowScene();
    const stepper = prototypeStepper(doc, a, [{ at: 100, type: 'down', x: 5, y: 6 }, { at: 150, type: 'up', x: 5, y: 6 }], 1000, approximateMeasurer, null);
    expect(stepper.step(50).taps).toEqual([]);
    expect(stepper.step(300).taps).toEqual([{ point: { x: 5, y: 6 }, age: 200 }]);
    expect(stepper.step(900).taps).toEqual([]);
  });

  it('replays a recorded session: its clicks at their moments, on the screen it was recorded on', () => {
    const { doc, a, b } = flowScene();
    const session: RecordedSession = {
      version: 1,
      startId: a,
      viewport: { width: 100, height: 200 },
      duration: 3000,
      recordedAt: '2026-12-21T00:00:00.000Z',
      events: [
        { at: 800, type: 'move', x: 30, y: 160 },
        { at: 2000, type: 'down', x: 30, y: 160 },
        { at: 2050, type: 'up', x: 30, y: 160 },
      ],
    };
    const stepper = prototypeStepper(doc, a, session.events, session.duration, approximateMeasurer, session.viewport);
    expect(stepper.size).toEqual({ width: 100, height: 200 });
    const top = (t: number): NodeId | undefined => {
      const state = stepper.step(t);
      const roots = [a, b].filter((id) => (state.doc.nodes[id] as LayerNode | undefined)?.parentId === state.pageId);
      return roots[roots.length - 1];
    };
    expect(top(1000)).toBe(a);
    expect(top(1999)).toBe(a);
    expect(top(2600)).toBe(b);
  });

  it('gives each frame’s state to the painter and the frames to the encoder, with progress, and stops when cancelled', async () => {
    const { doc, frameId } = motionScene();
    const canvases: { width: number; height: number }[] = [];
    const createCanvas = (width: number, height: number): ExportCanvas => {
      canvases.push({ width, height });
      const target: Record<string, unknown> = { getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4).fill(200) }) };
      const ctx = new Proxy(target, { get: (obj, prop: string) => (prop in obj ? obj[prop] : () => undefined), set: (obj, prop: string, value) => ((obj[prop] = value), true) });
      return { width, height, getContext: () => ctx } as unknown as ExportCanvas;
    };
    const frames: number[] = [];
    const progress: number[] = [];
    const out = await exportAnimation(
      doc,
      { source: { kind: 'FRAME', frameId }, format: 'MP4', fps: 10, scale: 1.5, name: 'Screen' },
      {
        images: { get: () => null },
        load: async () => null,
        createCanvas,
        videoWriter: async () => ({ addFrame: async (_c: CanvasImageSource, index: number) => void frames.push(index), finish: async () => new Uint8Array([1, 2, 3]), close: () => undefined }),
      },
      { onProgress: (p) => progress.push(p.fraction) },
    );
    expect(out).toMatchObject({ name: 'Screen.mp4', mimeType: 'video/mp4', width: 300, height: 150, frames: 10 });
    expect(frames).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(progress[progress.length - 1]).toBe(1);
    expect(progress.every((p, i) => i === 0 || p >= (progress[i - 1] as number))).toBe(true);

    const gifFrames: number[] = [];
    const gif = await exportAnimation(
      doc,
      { source: { kind: 'FRAME', frameId }, format: 'GIF', fps: 60, duration: 500, scale: 0.5, name: 'Screen' },
      {
        images: { get: () => null },
        load: async () => null,
        createCanvas,
        gifSink: () => ({ addFrame: async (_rgba, delay) => void gifFrames.push(delay), finish: async () => new Uint8Array([71]), cancel: () => undefined }),
      },
    );
    // GIF frame rates stop at 50 (2 hundredths), and the size need not be even.
    expect(gif).toMatchObject({ name: 'Screen.gif', frames: 25, width: 100, height: 50 });
    expect(gifFrames.reduce((a, b) => a + b, 0)).toBe(50);

    const controller = new AbortController();
    let added = 0;
    await expect(
      exportAnimation(
        doc,
        { source: { kind: 'FRAME', frameId }, format: 'WEBM', fps: 30, scale: 1, name: 'x' },
        { images: { get: () => null }, load: async () => null, createCanvas, videoWriter: async () => ({ addFrame: async () => void (++added === 3 && controller.abort()), finish: async () => new Uint8Array(), close: () => undefined }) },
        { signal: controller.signal },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(added).toBe(3);
  });

  it('keeps the size even for video and within the largest side', () => {
    expect(outputSize({ width: 101, height: 51 }, 1, true)).toEqual({ width: 102, height: 52 });
    expect(outputSize({ width: 101, height: 51 }, 1, false)).toEqual({ width: 101, height: 51 });
    expect(outputSize({ width: 8000, height: 1000 }, 1, true)).toEqual({ width: 3840, height: 480 });
  });

  it('puts videos and GIFs at the frame’s moment: a seek per frame, prototype actions, video events', async () => {
    let doc = createDocument('Media');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const frame = addLayer(doc, 'FRAME', pageId, { width: 100, height: 100 });
    const video = addLayer(frame.doc, 'RECTANGLE', frame.id, { width: 50, height: 50 });
    doc = patchNodes(video.doc, { [video.id]: { fills: [{ ...(solidPaint(RED) as object), type: 'IMAGE', imageHash: 'poster', scaleMode: 'FILL', video: { hash: 'clip', autoplay: false, loop: false, muted: true, controls: false } } as unknown as LayerNode['fills'][number]] } });
    const seeks: number[] = [];
    const openVideo = async (): Promise<SeekableVideo> => ({
      duration: 2,
      frameAt: async (seconds) => {
        seeks.push(Math.round(seconds * 1000) / 1000);
        return { image: {} as CanvasImageSource, width: 10, height: 10, live: true };
      },
      close: () => undefined,
    });
    const media = new ExportMedia({ images: { get: () => null }, load: async (hash) => (hash === 'clip' ? { mimeType: 'video/webm', bytes: new ArrayBuffer(4) } : null), openVideo });
    const paint = (doc.nodes[video.id] as LayerNode).fills[0] as Parameters<ExportMedia['frame']>[0];
    // A frame's export plays every video from its start.
    await media.prepare(doc, frame.id, 0, true);
    await media.prepare(doc, frame.id, 500, true);
    expect(seeks).toEqual([0, 0.5]);
    expect(media.frame(paint, video.id)).not.toBeNull();
    // In a prototype a video that does not play by itself waits for a Play action, and reports reaching its end.
    const proto = new ExportMedia({ images: { get: () => null }, load: async () => ({ mimeType: 'video/webm', bytes: new ArrayBuffer(4) }), openVideo });
    seeks.length = 0;
    await proto.prepare(doc, frame.id, 0, false);
    await proto.prepare(doc, frame.id, 1000, false);
    expect(seeks).toEqual([0, 0]);
    await proto.apply({ nodeId: video.id, action: 'PLAY', time: 0 }, 1000);
    await proto.prepare(doc, frame.id, 2000, false);
    expect(seeks[2]).toBe(1);
    expect(await proto.poll(2000)).toEqual([{ nodeId: video.id, event: { type: 'TIME', from: 0, to: 1 } }]);
    await proto.prepare(doc, frame.id, 3500, false);
    expect(seeks[3]).toBe(2);
    expect(await proto.poll(3500)).toEqual([{ nodeId: video.id, event: { type: 'TIME', from: 1, to: 2 } }, { nodeId: video.id, event: { type: 'ENDED' } }]);
  });
});

// ------------------------------------------------------------------- GIF

function solid(width: number, height: number, rgb: [number, number, number]): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) out.set([...rgb, 255], i * 4);
  return out;
}

describe('GIF encoder', () => {
  it('writes frames that decode back with their colours, delays and count', () => {
    const writer = new GifWriter({ width: 16, height: 8 });
    writer.addFrame(solid(16, 8, [255, 0, 0]), 10);
    writer.addFrame(solid(16, 8, [0, 255, 0]), 20);
    writer.addFrame(solid(16, 8, [0, 0, 255]), 30);
    const bytes = writer.finish();
    expect(String.fromCharCode(...bytes.subarray(0, 6))).toBe('GIF89a');
    expect(bytes[bytes.length - 1]).toBe(0x3b);
    const gif = decodeGif(bytes);
    expect(gif.width).toBe(16);
    expect(gif.frames).toHaveLength(3);
    expect(gif.frames.map((frame) => frame.delay)).toEqual([100, 200, 300]);
    expect([...(gif.frames[0]?.rgba.subarray(0, 4) ?? [])]).toEqual([255, 0, 0, 255]);
    expect([...(gif.frames[1]?.rgba.subarray(0, 4) ?? [])]).toEqual([0, 255, 0, 255]);
    expect([...(gif.frames[2]?.rgba.subarray(60 * 4 - 4, 60 * 4) ?? [])]).toEqual([0, 0, 255, 255]);
  });

  it('merges a frame equal to the one before into it, and writes only what changed', () => {
    const writer = new GifWriter({ width: 20, height: 20 });
    const base = solid(20, 20, [255, 255, 255]);
    writer.addFrame(base, 5);
    writer.addFrame(base.slice(), 5);
    const moved = base.slice();
    for (let y = 4; y < 8; y++) for (let x = 10; x < 13; x++) moved.set([0, 0, 0, 255], (y * 20 + x) * 4);
    expect(changedRect(base, moved, 20, 20)).toEqual({ x: 10, y: 4, width: 3, height: 4 });
    writer.addFrame(moved, 5);
    const gif = decodeGif(writer.finish());
    expect(gif.frames).toHaveLength(2);
    expect(gif.frames[0]?.delay).toBe(100);
    const last = gif.frames[1]?.rgba as unknown as Uint8Array;
    expect([...last.subarray((5 * 20 + 11) * 4, (5 * 20 + 11) * 4 + 4)]).toEqual([0, 0, 0, 255]);
    expect([...last.subarray(0, 4)]).toEqual([255, 255, 255, 255]);
  });

  it('reduces many colours to a palette of 256 with little error, dithered or not, through a long LZW stream', () => {
    const width = 128;
    const height = 96;
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set([x * 2, y * 2, (x + y) & 255, 255], (y * width + x) * 4);
    const palette = quantize(rgba, width, { x: 0, y: 0, width, height });
    expect(palette.length / 3).toBe(256);
    for (const dither of [false, true]) {
      const writer = new GifWriter({ width, height, dither });
      writer.addFrame(rgba, 4);
      const decoded = decodeGif(writer.finish()).frames[0]?.rgba as unknown as Uint8Array;
      let error = 0;
      for (let i = 0; i < rgba.length; i += 4) error += Math.abs((decoded[i] as number) - (rgba[i] as number)) + Math.abs((decoded[i + 1] as number) - (rgba[i + 1] as number)) + Math.abs((decoded[i + 2] as number) - (rgba[i + 2] as number));
      expect(error / (width * height * 3)).toBeLessThan(dither ? 12 : 8);
    }
  });

  it('keeps every colour exactly when there are no more than 256, and loops for ever unless asked to play once', () => {
    const rgba = new Uint8Array(64 * 4 * 4);
    for (let i = 0; i < 256; i++) rgba.set([i, 255 - i, (i * 7) & 255, 255], i * 4);
    const forever = new GifWriter({ width: 64, height: 4 });
    forever.addFrame(rgba, 1);
    const bytes = forever.finish();
    expect([...((decodeGif(bytes).frames[0]?.rgba ?? []) as ArrayLike<number> as number[])]).toEqual([...rgba]);
    const text = String.fromCharCode(...bytes);
    expect(text.includes('NETSCAPE2.0')).toBe(true);
    const once = new GifWriter({ width: 64, height: 4, loop: null });
    once.addFrame(rgba, 1);
    expect(String.fromCharCode(...once.finish()).includes('NETSCAPE2.0')).toBe(false);
  });
});

// ------------------------------------------------------------ containers

function fakeSamples(count: number, fps: number, keyEvery: number): EncodedSample[] {
  return Array.from({ length: count }, (_, i) => ({ data: new Uint8Array(Array.from({ length: 10 + (i % 7) }, (_, k) => (i * 31 + k) & 255)), timestamp: Math.round((i * 1e6) / fps), duration: Math.round(1e6 / fps), key: i % keyEvery === 0 }));
}

describe('MP4 and WebM writers', () => {
  it('writes an MP4 that reads back frame for frame (H.264, VP9 and AV1 sample entries)', () => {
    const samples = fakeSamples(45, 30, 15);
    for (const track of [
      { codec: 'avc', codecString: 'avc1.64001f', width: 320, height: 240, description: new Uint8Array([1, 0x64, 0, 0x1f, 0xff, 0xe0, 0]) },
      { codec: 'vp9', codecString: 'vp09.00.40.08', width: 320, height: 240 },
      { codec: 'av1', codecString: 'av01.0.08M.08', width: 320, height: 240 },
    ] as VideoTrackInfo[]) {
      const bytes = muxMp4(track, samples);
      expect(String.fromCharCode(...bytes.subarray(4, 8))).toBe('ftyp');
      // The index comes before the frames, so it plays while it loads.
      expect(String.fromCharCode(...bytes).indexOf('moov')).toBeLessThan(String.fromCharCode(...bytes).indexOf('mdat'));
      const info = readMp4(bytes);
      expect(info.format).toBe({ avc: 'avc1', vp9: 'vp09', av1: 'av01' }[track.codec as 'avc' | 'vp9' | 'av1']);
      expect([info.width, info.height]).toEqual([320, 240]);
      expect(info.samples).toHaveLength(45);
      expect(info.samples.map((s) => s.key)).toEqual(samples.map((s) => s.key));
      expect(info.samples.every((s, i) => s.data.length === (samples[i] as EncodedSample).data.length && s.data[3] === (samples[i] as EncodedSample).data[3])).toBe(true);
      expect(info.duration).toBeCloseTo(1.5, 3);
      expect(info.samples[30]?.time).toBeCloseTo(1, 3);
      if (track.codec === 'avc') expect([...(info.config ?? [])]).toEqual([...(track.description as Uint8Array)]);
      if (track.codec === 'vp9') expect([...(info.config ?? new Uint8Array()).subarray(0, 3)]).toEqual([0, 40, 0x82]);
    }
  });

  it('writes a WebM with clusters at key frames and cues that reads back frame for frame', () => {
    const samples = fakeSamples(90, 30, 30);
    const bytes = muxWebm({ codec: 'vp9', codecString: 'vp09.00.40.08', width: 640, height: 360 }, samples, 30);
    const info = readWebm(bytes);
    expect(info.docType).toBe('webm');
    expect(info.codecId).toBe('V_VP9');
    expect([info.width, info.height]).toEqual([640, 360]);
    expect(info.blocks).toHaveLength(90);
    expect(info.cues).toBe(3);
    expect(info.blocks.filter((b) => b.key)).toHaveLength(3);
    expect(Math.round(info.blocks[45]?.time ?? 0)).toBe(1500);
    expect(info.duration).toBeCloseTo(3000, 0);
    expect(info.blocks.every((b, i) => b.data.length === (samples[i] as EncodedSample).data.length)).toBe(true);
    expect(readWebm(muxWebm({ codec: 'av1', codecString: 'av01.0.08M.08', width: 2, height: 2 }, samples.slice(0, 2))).codecPrivate?.[0]).toBe(0x81);
    expect(() => muxWebm({ codec: 'avc', codecString: 'avc1.64001f', width: 2, height: 2 }, samples)).toThrow();
  });

  it('asks for H.264 first for MP4, VP9 first for WebM, at a level that fits the size', () => {
    expect(codecCandidates('MP4', 1280, 720, 30)[0]).toBe('avc1.64001f');
    expect(codecCandidates('MP4', 1920, 1080, 30)[0]).toBe('avc1.640028');
    expect(codecCandidates('MP4', 3840, 2160, 30)[0]).toBe('avc1.640033');
    expect(codecCandidates('MP4', 1280, 720, 30)).toContain('vp09.00.40.08');
    expect(codecCandidates('WEBM', 1280, 720, 30).slice(0, 3)).toEqual(['vp09.00.40.08', 'vp09.00.51.08', 'vp8']);
  });
});

// A check against a real decoder: real VP9 and H.264 streams (from ffmpeg) put in the files written here, decoded back by ffmpeg.
const hasFfmpeg = spawnSync('ffmpeg', ['-version']).status === 0 && spawnSync('ffprobe', ['-version']).status === 0;

/** The frames of an IVF file (what ffmpeg writes VP9 into without a container). */
function readIvf(bytes: Uint8Array): Uint8Array[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  const header = view.getUint16(6, true);
  const out: Uint8Array[] = [];
  for (let at = header; at + 12 <= bytes.length; ) {
    const size = view.getUint32(at, true);
    out.push(bytes.subarray(at + 12, at + 12 + size));
    at += 12 + size;
  }
  return out;
}

/** H.264 Annex B (start codes) to length-prefixed samples and an avcC record, as WebCodecs gives them. */
function annexB(bytes: Uint8Array): { samples: { data: Uint8Array; key: boolean }[]; avcC: Uint8Array } {
  const nals: Uint8Array[] = [];
  let start = -1;
  for (let i = 0; i + 3 <= bytes.length; i++) {
    if (bytes[i] === 0 && bytes[i + 1] === 0 && bytes[i + 2] === 1) {
      if (start >= 0) nals.push(bytes.subarray(start, bytes[i - 1] === 0 ? i - 1 : i));
      start = i + 3;
      i += 2;
    }
  }
  if (start >= 0) nals.push(bytes.subarray(start));
  let sps: Uint8Array | null = null;
  let pps: Uint8Array | null = null;
  const samples: { data: Uint8Array; key: boolean }[] = [];
  let current: Uint8Array[] = [];
  let key = false;
  const flush = (): void => {
    if (current.length === 0) return;
    const size = current.reduce((sum, nal) => sum + 4 + nal.length, 0);
    const data = new Uint8Array(size);
    let at = 0;
    for (const nal of current) {
      new DataView(data.buffer).setUint32(at, nal.length);
      data.set(nal, at + 4);
      at += 4 + nal.length;
    }
    samples.push({ data, key });
    current = [];
    key = false;
  };
  for (const nal of nals) {
    const type = (nal[0] as number) & 31;
    if (type === 7) sps = nal;
    else if (type === 8) pps = nal;
    else if (type === 1 || type === 5) {
      // A new picture starts at a slice whose first_mb_in_slice is 0 (its first bit set in ue(v)).
      if (((nal[1] as number) & 0x80) !== 0) flush();
      if (type === 5) key = true;
      current.push(nal);
    }
  }
  flush();
  if (!sps || !pps) throw new Error('No SPS/PPS');
  const avcC = new Uint8Array([1, sps[1] as number, sps[2] as number, sps[3] as number, 0xff, 0xe1, sps.length >> 8, sps.length & 255, ...sps, 1, pps.length >> 8, pps.length & 255, ...pps]);
  return { samples, avcC };
}

describe.skipIf(!hasFfmpeg)('MP4 and WebM files decoded by ffmpeg', () => {
  const W = 64;
  const H = 48;
  const COUNT = 24;
  // Twelve red frames, then twelve blue ones, at 24 fps.
  const source = ['-f', 'lavfi', '-i', `color=c=red:s=${W}x${H}:r=24:d=0.5`, '-f', 'lavfi', '-i', `color=c=blue:s=${W}x${H}:r=24:d=0.5`, '-filter_complex', '[0:v][1:v]concat=n=2:v=1[v]', '-map', '[v]', '-pix_fmt', 'yuv420p'];

  /** Frame count by ffprobe, and the middle pixel of the first and last frame by ffmpeg. */
  function decode(dir: string, bytes: Uint8Array, extension: string): { frames: number; first: number[]; last: number[] } {
    const file = join(dir, `out.${extension}`);
    writeFileSync(file, bytes);
    const frames = Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file]).toString().trim());
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    const frameSize = W * H * 3;
    const middle = ((H / 2) * W + W / 2) * 3;
    const pixel = (index: number): number[] => [...raw.subarray(index * frameSize + middle, index * frameSize + middle + 3)];
    return { frames, first: pixel(0), last: pixel(raw.length / frameSize - 1) };
  }

  const close = (pixel: number[], rgb: number[]): boolean => pixel.every((value, i) => Math.abs(value - (rgb[i] as number)) < 24);

  it('VP9 in WebM and in MP4', () => {
    const dir = mkdtempSync(join(tmpdir(), 'evora-video-'));
    try {
      execFileSync('ffmpeg', ['-v', 'error', ...source, '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-g', '12', '-b:v', '200k', '-f', 'ivf', join(dir, 'in.ivf')]);
      const frames = readIvf(new Uint8Array(readFileSync(join(dir, 'in.ivf'))));
      expect(frames).toHaveLength(COUNT);
      const samples: EncodedSample[] = frames.map((data, i) => ({ data, timestamp: Math.round((i * 1e6) / 24), duration: Math.round(1e6 / 24), key: ((data[0] as number) & 0x04) === 0 && i % 12 === 0 }));
      const track: VideoTrackInfo = { codec: 'vp9', codecString: 'vp09.00.10.08', width: W, height: H };
      for (const [bytes, extension] of [
        [muxWebm(track, samples, 24), 'webm'],
        [muxMp4(track, samples), 'mp4'],
      ] as const) {
        const out = decode(dir, bytes, extension);
        expect(out.frames).toBe(COUNT);
        expect(close(out.first, [255, 0, 0])).toBe(true);
        expect(close(out.last, [0, 0, 255])).toBe(true);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('H.264 in MP4', () => {
    const dir = mkdtempSync(join(tmpdir(), 'evora-video-'));
    try {
      execFileSync('ffmpeg', ['-v', 'error', ...source, '-c:v', 'libx264', '-profile:v', 'high', '-bf', '0', '-g', '12', '-f', 'h264', join(dir, 'in.h264')]);
      const { samples, avcC } = annexB(new Uint8Array(readFileSync(join(dir, 'in.h264'))));
      expect(samples).toHaveLength(COUNT);
      const bytes = muxMp4({ codec: 'avc', codecString: 'avc1.64000a', width: W, height: H, description: avcC }, samples.map((sample, i) => ({ ...sample, timestamp: Math.round((i * 1e6) / 24), duration: Math.round(1e6 / 24) })));
      const out = decode(dir, bytes, 'mp4');
      expect(out.frames).toBe(COUNT);
      expect(close(out.first, [255, 0, 0])).toBe(true);
      expect(close(out.last, [0, 0, 255])).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('sound beside the pictures starts at its moment: AAC and Opus in MP4, Opus in WebM', () => {
    const dir = mkdtempSync(join(tmpdir(), 'evora-video-'));
    try {
      const RATE = 48_000;
      const at = (name: string): string => join(dir, name);
      execFileSync('ffmpeg', ['-v', 'error', ...source, '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-g', '12', '-b:v', '200k', '-f', 'ivf', at('in.ivf')]);
      const pictures: EncodedSample[] = readIvf(new Uint8Array(readFileSync(at('in.ivf')))).map((data, i) => ({ data, timestamp: Math.round((i * 1e6) / 24), duration: Math.round(1e6 / 24), key: i % 12 === 0 }));
      const video: VideoTrackInfo = { codec: 'vp9', codecString: 'vp09.00.10.08', width: W, height: H };
      // A tone from 300 to 700 ms of a second.
      const tone = ['-f', 'lavfi', '-i', 'sine=1000:r=48000:d=0.4,volume=4,adelay=300:all=1,apad=whole_dur=1', '-ac', '2'];
      execFileSync('ffmpeg', ['-v', 'error', ...tone, '-c:a', 'aac', '-b:a', '128k', at('aac.mp4')]);
      execFileSync('ffmpeg', ['-v', 'error', ...tone, '-c:a', 'libopus', '-b:a', '128k', at('opus.mp4')]);
      const packets = (name: string): { sizes: number[]; positions: number[] } => {
        const rows = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'packet=size,pos', '-of', 'csv=p=0', at(name)]).toString().trim().split('\n').map((row) => row.split(',').map(Number));
        return { sizes: rows.map((row) => row[0] as number), positions: rows.map((row) => row[1] as number) };
      };
      const soundFrom = (name: string, frame: number): EncodedSample[] => {
        const bytes = new Uint8Array(readFileSync(at(name)));
        const { sizes, positions } = packets(name);
        return sizes.map((size, i) => ({ data: bytes.slice(positions[i], (positions[i] as number) + size), timestamp: Math.round((i * frame * 1e6) / RATE), duration: Math.round((frame * 1e6) / RATE), key: true }));
      };
      const aac: AudioTrack = { track: { codec: 'aac', sampleRate: RATE, channels: 2, frame: 1024, description: new Uint8Array([0x11, 0x90]), delay: 1024, length: RATE }, samples: soundFrom('aac.mp4', 1024) };
      const opusHead = new Uint8Array([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 2, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0]);
      const opus: AudioTrack = { track: { codec: 'opus', sampleRate: RATE, channels: 2, frame: 960, description: opusHead, delay: 312, length: RATE }, samples: soundFrom('opus.mp4', 960) };
      for (const [bytes, name, codec] of [
        [muxMp4(video, pictures, aac), 'a.mp4', 'aac'],
        [muxMp4(video, pictures, opus), 'b.mp4', 'opus'],
        [muxWebm(video, pictures, 24, opus), 'c.webm', 'opus'],
      ] as const) {
        writeFileSync(at(name), bytes);
        expect(execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=codec_name,channels', '-of', 'csv=p=0', at(name)]).toString().trim()).toBe(`${codec},2`);
        expect(decode(dir, bytes, name.slice(2)).frames).toBe(COUNT);
        const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', at(name), '-map', '0:a', '-af', 'pan=mono|c0=c0', '-f', 'f32le', '-']);
        const samples = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength) as ArrayBuffer);
        const first = samples.findIndex((value) => Math.abs(value) > 0.1);
        const last = samples.findLastIndex((value) => Math.abs(value) > 0.1);
        expect(Math.abs((first / RATE) * 1000 - 300), name).toBeLessThan(2);
        expect(Math.abs((last / RATE) * 1000 - 700), name).toBeLessThan(2);
      }
      const read = readMp4Sound(muxMp4(video, pictures, aac));
      expect(read?.samples).toHaveLength(aac.samples.length);
      expect(readWebm(muxWebm(video, pictures, 24, opus)).sound).toMatchObject({ codecId: 'A_OPUS', delay: 6.5, sampleRate: RATE, channels: 2 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it('a GIF written here, read by ffmpeg', () => {
    const dir = mkdtempSync(join(tmpdir(), 'evora-video-'));
    try {
      const writer = new GifWriter({ width: W, height: H });
      for (let i = 0; i < 6; i++) writer.addFrame(solid(W, H, i < 3 ? [255, 0, 0] : [0, 0, 255]), 10);
      const file = join(dir, 'out.gif');
      writeFileSync(file, writer.finish());
      // Equal frames become one longer frame: two frames of 0.3 s each.
      const frames = Number(execFileSync('ffprobe', ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames', '-of', 'csv=p=0', file]).toString().trim());
      expect(frames).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
