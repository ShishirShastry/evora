import { describe, expect, it, vi } from 'vitest';
import {
  addLayer,
  addMotionSound,
  approximateMeasurer,
  buildSite,
  changeMotionSound,
  clipboardAssets,
  copyNodes,
  createDocument,
  DEFAULT_MOTION,
  defaultSite,
  documentHasSound,
  duplicateNodes,
  getPages,
  isLayer,
  makeRoomForSound,
  MAX_MOTION_SOUNDS,
  MAX_SOUND_BYTES,
  motionJavaScript,
  motionJson,
  motionOf,
  newMotionSound,
  parseFileText,
  patchNodes,
  Player,
  referencedAssetHashes,
  removeMotionSound,
  serializeFile,
  setKeyframe,
  sha256Hex,
  sniffSoundType,
  soundClips,
  soundFileTime,
  soundGainAt,
  soundSpan,
  toFile,
  trimSoundStart,
  writeFig,
  type AssetInfo,
  type Document,
  type FigEnvironment,
  type FrameNode,
  type Motion,
  type MotionSound,
  type NodeId,
} from './core';
import { writeLottieJson } from './core/formats';
import { exportAnimatedSvg } from './engine/export/animatedSvg';
import type { ExportEnvironment } from './engine/export/export';
import { decodeSound, SoundBank, SoundError, SoundPlayback, soundPeaks } from './engine/media/sounds';
import { frameAnimates, frameStepper } from './engine/video/frameSources';
import { delayBetween, SoundSchedule } from './engine/video/soundtrack';
import { exportFileText, importFileText } from './persistence/files';
import { MemoryStorage } from './persistence/storage';
import { importSound } from './state/sounds';

/** Sound on the timeline. That exported videos have it at the right moment is tested in a browser (e2e/sound.spec.ts). */

const HASH = 'a'.repeat(64);
const sound = (patch: Partial<MotionSound> = {}): MotionSound => ({ ...newMotionSound('s1', HASH, 'Beep.wav', 2, 100), ...patch });
const timeline = (sounds: MotionSound[], patch: Partial<Motion> = {}): Motion => ({ duration: 3000, loop: false, trigger: 'ON_LOAD', delay: 0, tracks: [], sounds, ...patch });

function scene(motion: Motion): { doc: Document; frameId: NodeId; boxId: NodeId; pageId: NodeId } {
  const start = createDocument('Sound');
  const pageId = (getPages(start)[0] as { id: NodeId }).id;
  const frame = addLayer(start, 'FRAME', pageId, { name: 'Screen', x: 0, y: 0, width: 200, height: 100 });
  const box = addLayer(frame.doc, 'RECTANGLE', frame.id, { name: 'Box', x: 0, y: 0, width: 20, height: 20 });
  const doc = patchNodes(box.doc, { [frame.id]: { motion } as Partial<FrameNode> });
  return { doc: { ...doc, assets: { [HASH]: { mimeType: 'audio/wav', width: 1, height: 1, name: 'Beep.wav', duration: 2 } } }, frameId: frame.id, boxId: box.id, pageId };
}

describe('what is heard when', () => {
  it('ends with its own part or with the timeline, and repeats up to the end when it loops', () => {
    expect(soundSpan(sound(), 3000)).toEqual({ from: 100, to: 2100 });
    expect(soundSpan(sound(), 1500)).toEqual({ from: 100, to: 1500 });
    expect(soundSpan(sound({ trimStart: 500, trimEnd: 900 }), 3000)).toEqual({ from: 100, to: 500 });
    expect(soundSpan(sound({ trimStart: 500, trimEnd: 900, loop: true }), 3000)).toEqual({ from: 100, to: 3000 });
    // 1000 ms after its start a part of 400 ms is 200 ms into its third time.
    expect(soundFileTime(sound({ trimStart: 500, trimEnd: 900, loop: true }), 1100)).toBe(700);
  });

  it('fades in and out in straight lines, shortened together where they would meet', () => {
    const faded = sound({ volume: 0.5, fadeIn: 400, fadeOut: 200 });
    expect([100, 300, 500, 1000, 1900, 2000, 2100].map((time) => soundGainAt(faded, 3000, time))).toEqual([0, 0.25, 0.5, 0.5, 0.5, 0.25, 0]);
    // The timeline ends at 400: 300 ms for fades of 600.
    const tight = sound({ fadeIn: 400, fadeOut: 200 });
    expect(soundGainAt(tight, 400, 300)).toBeCloseTo(1);
    expect(soundGainAt(tight, 400, 200)).toBeCloseTo(0.5);
    expect(soundGainAt(tight, 400, 350)).toBeCloseTo(0.5);
  });

  it('gives the same from any moment on: how long to wait, where in the file, how loud', () => {
    const faded = sound({ trimStart: 300, fadeIn: 400, fadeOut: 200 });
    expect(soundClips(timeline([faded]))).toEqual([{ id: 's1', hash: HASH, wait: 100, offset: 300, repeat: null, length: 1700, gains: [{ at: 0, gain: 0 }, { at: 400, gain: 1 }, { at: 1500, gain: 1 }, { at: 1700, gain: 0 }] }]);
    expect(soundClips(timeline([faded]), 300)).toEqual([{ id: 's1', hash: HASH, wait: 0, offset: 500, repeat: null, length: 1500, gains: [{ at: 0, gain: 0.5 }, { at: 200, gain: 1 }, { at: 1300, gain: 1 }, { at: 1500, gain: 0 }] }]);
    expect(soundClips(timeline([sound({ trimEnd: 400, loop: true })]), 600)[0]).toMatchObject({ offset: 100, repeat: { from: 0, to: 400 }, length: 2400 });
    // Nothing of a muted, a silent or an ended one.
    expect(soundClips(timeline([sound({ muted: true }), sound({ volume: 0 }), sound({ start: 5000 })]))).toEqual([]);
    expect(soundClips(timeline([sound()]), 2200)).toEqual([]);
  });
});

describe('editing', () => {
  it('trims, moves and deletes within the file', () => {
    const motion = timeline([sound()]);
    const at = (patch: Partial<MotionSound>): MotionSound => changeMotionSound(motion, 's1', patch, 2000).sounds?.[0] as MotionSound;
    expect(at({ trimEnd: 9000 }).trimEnd).toBe(2000);
    expect(at({ trimStart: 5000 }).trimStart).toBe(1990);
    expect(at({ volume: 3 }).volume).toBe(1);
    expect(at({ start: -5 }).start).toBe(0);
    // What is cut off in front leaves the rest where it is; it cannot give back more than there was.
    expect(trimSoundStart(sound(), 250)).toEqual({ start: 350, trimStart: 250 });
    expect(trimSoundStart(sound({ trimStart: 50 }), -500)).toEqual({ start: 50, trimStart: 0 });
    expect(removeMotionSound(motion, 's1')).not.toHaveProperty('sounds');
    expect(makeRoomForSound(timeline([sound()], { duration: 500 }), 's1').duration).toBe(2100);
  });

  it('makes an empty timeline as long as its first sound, and leaves any other', () => {
    expect(addMotionSound({ ...DEFAULT_MOTION, tracks: [] }, sound()).duration).toBe(2100);
    expect(addMotionSound(timeline([]), sound()).duration).toBe(3000);
    expect(addMotionSound(timeline([sound()]), sound({ id: 's2' }))).toMatchObject({ duration: 3000, sounds: [{ id: 's1' }, { id: 's2' }] });
    const full = timeline(Array.from({ length: MAX_MOTION_SOUNDS }, (_, i) => sound({ id: `s${i}` })));
    expect(addMotionSound(full, sound({ id: 'more' })).sounds).toHaveLength(MAX_MOTION_SOUNDS);
  });
});

describe('files', () => {
  it('takes only what makes sense from a file', () => {
    const read = (sounds: unknown): MotionSound[] | undefined => motionOf({ duration: 1000, tracks: [], sounds })?.sounds;
    expect(read([sound()])).toEqual([sound()]);
    expect(read([{ ...sound(), hash: '../../etc/passwd' }])).toBeUndefined();
    expect(read([{ ...sound(), trimEnd: 0 }])).toBeUndefined();
    expect(read([sound(), sound()])).toHaveLength(1);
    expect(read([{ ...sound(), volume: 99, start: -4, fadeIn: Number.NaN, muted: 'yes', loop: 1, name: 7, extra: 'x' }])).toEqual([{ ...sound(), volume: 1, start: 0, name: 'Sound' }]);
    expect(read(Array.from({ length: 80 }, (_, i) => ({ ...sound(), id: `s${i}` })))).toHaveLength(MAX_MOTION_SOUNDS);
    expect(read('no')).toBeUndefined();
  });

  it('knows sound files by their bytes', () => {
    const type = (...bytes: (number | string)[]): string | null => sniffSoundType(new Uint8Array(bytes.flatMap((part) => (typeof part === 'string' ? [...part].map((c) => c.charCodeAt(0)) : [part]))));
    expect(type('RIFF', 0, 0, 0, 0, 'WAVE')).toBe('audio/wav');
    expect(type('RIFF', 0, 0, 0, 0, 'WEBP')).toBeNull();
    expect(type('OggS')).toBe('audio/ogg');
    expect(type('ID3', 4)).toBe('audio/mpeg');
    expect(type(0xff, 0xfb, 0x90, 0x44)).toBe('audio/mpeg');
    expect(type(0xff, 0xf1, 0x50, 0x80)).toBe('audio/aac');
    expect(type(0, 0, 0, 24, 'ftypM4A ')).toBe('audio/mp4');
    expect(type('fLaC')).toBe('audio/flac');
    expect(type(0xff, 0xd8, 0xff, 0xe0)).toBeNull();
    expect(type('<html><script>')).toBeNull();
    expect(type()).toBeNull();
  });

  it('travels with copies, the clipboard and saved files', () => {
    const { doc, frameId } = scene(timeline([sound()]));
    expect(referencedAssetHashes(doc)).toEqual([HASH]);
    expect(documentHasSound(doc)).toBe(true);
    const copy = duplicateNodes(doc, [frameId]);
    const frames = Object.values(copy.doc.nodes).filter((node): node is FrameNode => isLayer(node) && node.type === 'FRAME');
    expect(frames.map((node) => node.motion?.sounds)).toEqual([[sound()], [sound()]]);
    const payload = copyNodes(doc, [frameId]);
    expect(clipboardAssets(doc, payload as NonNullable<typeof payload>)).toEqual(doc.assets);
    const back = parseFileText(serializeFile(toFile(doc, { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as never))) as unknown as { file: { document: Document } };
    expect((back.file.document.nodes[frameId] as FrameNode).motion?.sounds).toEqual([sound()]);
    expect(back.file.document.assets[HASH]).toEqual(doc.assets[HASH]);
  });
});

describe('formats without sound say so', () => {
  const moving = (): ReturnType<typeof scene> => {
    const made = scene(timeline([sound()]));
    const motion = { ...setKeyframe(setKeyframe(timeline([sound()]), made.boxId, 'x', 0, 0), made.boxId, 'x', 1000, 50), sounds: [sound()] };
    return { ...made, doc: patchNodes(made.doc, { [made.frameId]: { motion } as Partial<FrameNode> }) };
  };

  it('Lottie, SVG, code, websites and .fig', async () => {
    const { doc, frameId, pageId } = moving();
    const motion = (doc.nodes[frameId] as FrameNode).motion as Motion;
    const lottie = await writeLottieJson(doc, frameId, { loadAsset: async () => null, measurer: approximateMeasurer }, { fps: 30 });
    expect(lottie.warnings.join()).toContain('sound on the timeline was left out');
    const svg = await exportAnimatedSvg(doc, { frameId, duration: 1000, fps: 10, loop: false, scale: 1, name: 'Screen' }, { measurer: approximateMeasurer } as unknown as ExportEnvironment);
    expect(svg.warnings.join()).toContain('sound on the timeline was left out');
    expect(motionJavaScript(doc, frameId, motion)).toContain('sound on the timeline was left out');
    expect(JSON.parse(motionJson(doc, frameId, motion)).sounds).toEqual([{ file: 'Beep.wav', start: 100, trimStart: 0, trimEnd: 2000, volume: 1, muted: false, fadeIn: 0, fadeOut: 0, loop: false }]);
    const nothing = { top: 0, right: 0, bottom: 0, left: 0 };
    const site = buildSite(doc, pageId, defaultSite(doc, pageId), { measurer: approximateMeasurer, reach: () => nothing, maskedBox: () => ({ x: 0, y: 0, width: 1, height: 1 }) });
    expect(JSON.stringify(site)).toContain('sound on a timeline was left out');
    const env = { inflateRaw: async (data: Uint8Array) => data, deflateRaw: async (data: Uint8Array) => data, sha256: sha256Hex, measurer: approximateMeasurer } as unknown as FigEnvironment;
    const fig = await writeFig(doc, {}, env);
    expect(JSON.stringify(fig.notWritten)).toContain('Sound on timelines (left out)');
  });
});

describe('the clocks of an exported video', () => {
  it('a frame, round after round', () => {
    const { doc, frameId } = scene(timeline([sound({ trimEnd: 500 })], { duration: 1000, loop: true }));
    expect(frameAnimates(doc, frameId)).toMatchObject({ motion: false, sound: true });
    const stepper = frameStepper(doc, frameId);
    const schedule = new SoundSchedule();
    for (let i = 0; i < 75; i++) {
      stepper.step((i * 1000) / 30);
      schedule.at((i * 1000) / 30, stepper.sounds());
    }
    const clips = schedule.clips(2500);
    expect(clips.map(({ at }) => Math.round(at))).toEqual([100, 1100, 2100]);
    expect(clips.map(({ clip }) => Math.round(clip.length))).toEqual([500, 500, 400]);
  });

  it('starts at the moment a timeline started, not at the next picture, and stops when it is left', () => {
    const motion = timeline([sound({ start: 0 })]);
    const schedule = new SoundSchedule();
    schedule.at(0, []);
    schedule.at(100, [{ key: 'a', motion, elapsed: 30 }]);
    schedule.at(200, [{ key: 'a', motion, elapsed: 130 }]);
    schedule.at(300, []);
    // Started again.
    schedule.at(400, [{ key: 'a', motion, elapsed: 0 }]);
    const clips = schedule.clips(1000);
    expect(clips.map(({ at, clip }) => [at, clip.offset, clip.length])).toEqual([[70, 0, 230], [400, 0, 600]]);
  });

  it('finds by how much a decoded sound is late', () => {
    let seed = 7;
    const original = Float32Array.from({ length: 9000 }, () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.8);
    const decoded = new Float32Array(12_000);
    decoded.set(original, 2112);
    expect(delayBetween(original, decoded, 100)).toBe(2112);
  });

  it('is asked of the prototype player: a timeline that waits is heard after its delay', () => {
    const { doc, frameId } = scene(timeline([sound()], { trigger: 'AFTER_DELAY', delay: 200 }));
    const player = new Player({ doc, startId: frameId, measurer: approximateMeasurer });
    player.advance(50);
    expect(player.sounds()).toMatchObject([{ frameId, elapsed: -150 }]);
    player.advance(350);
    expect(player.sounds()).toMatchObject([{ frameId, elapsed: 150 }]);
  });
});

// ------------------------------------------------------------------ playback

const fakeBuffer = (seconds: number, data = new Float32Array(Math.round(seconds * 1000))): AudioBuffer => ({ duration: seconds, length: data.length, sampleRate: 1000, numberOfChannels: 1, getChannelData: () => data }) as unknown as AudioBuffer;

function fakeAudio(state: AudioContextState = 'running') {
  const started: { when: number; offset: number; length?: number; stopped?: number; loop: boolean }[] = [];
  const param = () => ({ value: 1, setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn(), cancelScheduledValues: vi.fn() });
  const ctx = {
    state,
    currentTime: 10,
    destination: {},
    createGain: () => ({ gain: param(), connect: (to: unknown) => to, disconnect: () => undefined }),
    createBufferSource: () => {
      const source = {
        loop: false,
        buffer: null,
        connect: (to: unknown) => to,
        start: (when: number, offset: number, length?: number) => started.push((source.entry = { when, offset, length, loop: source.loop })),
        stop: (at: number) => source.entry && (source.entry.stopped = at),
        entry: null as (typeof started)[number] | null,
      };
      return source;
    },
    resume: vi.fn(async () => {
      ctx.state = 'running';
    }),
    close: vi.fn(async () => undefined),
  };
  return { ctx, started };
}

describe('playing in step', () => {
  const bank = (): SoundBank => {
    const made = new SoundBank(async () => null);
    made.put(HASH, fakeBuffer(2));
    return made;
  };
  const motion = timeline([sound()], { duration: 1000, loop: true });

  it('starts a sound at its place on the clock of the sound card, once, and the next round before it comes', () => {
    const { ctx, started } = fakeAudio();
    const playback = new SoundPlayback(bank(), () => ctx as unknown as AudioContext);
    playback.sync([{ key: 'a', motion, elapsed: 0 }]);
    playback.sync([{ key: 'a', motion, elapsed: 5 }]);
    expect(started).toHaveLength(1);
    expect(started[0]?.when).toBeCloseTo(10.1);
    expect(started[0]?.length).toBeCloseTo(0.9);
    ctx.currentTime = 10.7;
    playback.sync([{ key: 'a', motion, elapsed: 700 }]);
    expect(started).toHaveLength(2);
    expect(started[1]?.when).toBeCloseTo(11.1);
  });

  it('starts in the middle when the playhead is there, and anew when it jumps or the sound is changed', () => {
    const { ctx, started } = fakeAudio();
    const playback = new SoundPlayback(bank(), () => ctx as unknown as AudioContext);
    playback.sync([{ key: 'a', motion, elapsed: 400 }]);
    expect(started[0]).toMatchObject({ when: 10 });
    expect(started[0]?.offset).toBeCloseTo(0.3);
    playback.sync([{ key: 'a', motion, elapsed: 200 }]);
    expect(started[0]?.stopped).toBeDefined();
    expect(started[1]?.offset).toBeCloseTo(0.1);
    playback.sync([{ key: 'a', motion: { ...motion, sounds: [sound({ trimStart: 500 })] }, elapsed: 200 }]);
    expect(started[2]?.offset).toBeCloseTo(0.6);
    playback.sync([]);
    expect(started[2]?.stopped).toBeDefined();
  });

  it('waits for a click where the browser holds sound back, then goes on where the picture is', async () => {
    const { ctx, started } = fakeAudio('suspended');
    const playback = new SoundPlayback(bank(), () => ctx as unknown as AudioContext);
    playback.sync([{ key: 'a', motion, elapsed: 0 }]);
    expect(playback.blocked).toBe(true);
    expect(started).toHaveLength(0);
    playback.unlock();
    await Promise.resolve();
    playback.sync([{ key: 'a', motion, elapsed: 600 }]);
    expect(playback.blocked).toBe(false);
    expect(started[0]?.offset).toBeCloseTo(0.5);
  });

  it('goes on without sound where there is none, and can be used again after it was put away', () => {
    const none = new SoundPlayback(bank(), () => {
      throw new Error('no sound card');
    });
    expect(() => none.sync([{ key: 'a', motion, elapsed: 0 }])).not.toThrow();
    const { ctx, started } = fakeAudio();
    const playback = new SoundPlayback(bank(), () => ctx as unknown as AudioContext);
    playback.sync([{ key: 'a', motion, elapsed: 0 }]);
    playback.dispose();
    expect(ctx.close).toHaveBeenCalled();
    playback.sync([{ key: 'a', motion, elapsed: 0 }]);
    expect(started).toHaveLength(2);
  });

  it('asks again for a file that has not come yet', async () => {
    vi.useFakeTimers();
    try {
      let there = false;
      const late = new SoundBank(async () => (there ? { bytes: new ArrayBuffer(1) } : null), async () => fakeBuffer(1));
      const heard = vi.fn(() => void late.get(HASH));
      late.onChange(heard);
      expect(late.get(HASH)).toBeNull();
      await vi.advanceTimersByTimeAsync(10);
      there = true;
      await vi.advanceTimersByTimeAsync(2500);
      expect(heard).toHaveBeenCalled();
      expect(late.get(HASH)?.duration).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws the loudest of each stretch', () => {
    const data = new Float32Array(1000);
    data[250] = -0.8;
    data[900] = 0.4;
    expect([...soundPeaks(fakeBuffer(1, data), 0, 1000, 4)].map((v) => Math.round(v * 10) / 10)).toEqual([0, 0.8, 0, 0.4]);
  });
});

describe('adding a file', () => {
  const wav = new Uint8Array([...'RIFF....WAVE'].map((c) => c.charCodeAt(0)));
  const file = (bytes: Uint8Array, name = 'Beep.wav', size = bytes.length) => ({ name, type: '', size, arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer });

  it('is stored under its hash with its length', async () => {
    const storage = new MemoryStorage();
    const bank = new SoundBank((hash) => storage.loadAsset(hash));
    const made = await importSound(storage, bank, file(wav), async () => fakeBuffer(1.5));
    expect(made).toMatchObject({ seconds: 1.5, info: { mimeType: 'audio/wav', width: 1, height: 1, name: 'Beep.wav', duration: 1.5 } });
    expect((await storage.loadAsset(made.hash))?.mimeType).toBe('audio/wav');
    expect(bank.get(made.hash)?.duration).toBe(1.5);
  });

  it('is in a saved .evora file, and comes back out of it', async () => {
    const storage = new MemoryStorage();
    const bytes = wav.slice().buffer as ArrayBuffer;
    const hash = await sha256Hex(bytes);
    await storage.saveAsset(hash, { mimeType: 'audio/wav', bytes });
    const { doc, frameId } = scene(timeline([sound({ hash })]));
    const text = await exportFileText(storage, { ...doc, assets: { [hash]: { ...(doc.assets[HASH] as AssetInfo) } } }, { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' } as never);
    const other = new MemoryStorage();
    const { id, repairs } = await importFileText(other, text);
    expect(repairs).toEqual([]);
    expect(new Uint8Array((await other.loadAsset(hash))?.bytes as ArrayBuffer)).toEqual(wav);
    expect(((await other.load(id))?.document.nodes[frameId] as FrameNode).motion?.sounds?.[0]?.hash).toBe(hash);
  });

  it('says what is wrong: too large (before it is read), or not a sound file', async () => {
    const storage = new MemoryStorage();
    const bank = new SoundBank(async () => null);
    const large = file(wav, 'Long.wav', MAX_SOUND_BYTES + 1);
    const read = vi.spyOn(large, 'arrayBuffer');
    await expect(importSound(storage, bank, large)).rejects.toThrow('“Long.wav” is 26 MB. The largest sound file that can be used is 25 MB');
    expect(read).not.toHaveBeenCalled();
    await expect(decodeSound(new TextEncoder().encode('<html>').buffer as ArrayBuffer)).rejects.toThrow(SoundError);
    await expect(decodeSound(new TextEncoder().encode('<html>').buffer as ArrayBuffer)).rejects.toThrow('This is not a sound file that can be used');
  });
});
