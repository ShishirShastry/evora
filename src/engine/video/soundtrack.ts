import { soundClips, type Motion, type SoundClip } from '../../core';
import { playClip, SOUND_RATE } from '../media/sounds';
import type { SoundClock } from './frameSources';
import type { AudioTrackInfo, EncodedSample } from './track';
import type { VideoFormat } from './videoEncoder';

/**
 * The sound of an exported video. While the pictures are painted, the
 * timelines that play and when each started are written down
 * (`SoundSchedule`); then all of it is mixed at once by the browser's
 * offline audio engine, at exact places on the video's own clock, and
 * encoded: AAC in MP4 where the browser can make it, otherwise Opus.
 */

/** A clip and when it starts, in milliseconds of the video. */
export interface PlacedClip {
  at: number;
  clip: SoundClip;
}

interface Run {
  key: string;
  motion: Motion;
  /** When the timeline started, on the video's clock (ms); from and until when it was there. */
  start: number;
  from: number;
  until: number;
}

/** More clips than this are not mixed: a timeline of a few milliseconds that goes round for minutes. */
const MAX_CLIPS = 20_000;

/** Which timelines were heard when, from the clocks at each picture. */
export class SoundSchedule {
  private readonly runs: Run[] = [];
  private readonly open = new Map<string, Run>();
  private last = 0;

  /** The clocks at a moment of the video (ms, never backwards). */
  at(time: number, clocks: readonly SoundClock[]): void {
    for (const { key, motion, elapsed } of clocks) {
      const start = time - elapsed;
      const known = this.open.get(key);
      if (known && Math.abs(known.start - start) < 0.5 && known.motion === motion) continue;
      if (known) this.close(known, Math.max(known.from, Math.min(time, start)));
      // It started between the last picture and this one, or it has come back into view since.
      this.open.set(key, { key, motion, start, from: Math.max(start, this.last), until: Infinity });
    }
    for (const [key, run] of this.open) if (!clocks.some((clock) => clock.key === key)) this.close(run, time);
    this.last = time;
  }

  private close(run: Run, until: number): void {
    this.runs.push({ ...run, until });
    this.open.delete(run.key);
  }

  /** Everything that is heard in a video of `duration` milliseconds. */
  clips(duration: number): PlacedClip[] {
    const out: PlacedClip[] = [];
    for (const run of [...this.runs, ...this.open.values()]) {
      const until = Math.min(run.until, duration);
      const own = Math.max(1, run.motion.duration);
      const first = run.motion.loop ? Math.max(0, Math.floor((run.from - run.start) / own)) : 0;
      for (let round = first; run.start + round * own < until && out.length < MAX_CLIPS; round++) {
        const began = run.start + round * own;
        const from = Math.max(0, run.from - began);
        for (const clip of soundClips(run.motion, from, Math.min(own, until - began))) out.push({ at: began + from + clip.wait, clip });
        if (!run.motion.loop) break;
      }
    }
    return out;
  }
}

/** Mixes clips into the sound of a video. Null when none of their files can be played. */
export async function mixSound(clips: readonly PlacedClip[], duration: number, load: (hash: string) => Promise<AudioBuffer | null>): Promise<{ buffer: AudioBuffer | null; missing: number }> {
  const buffers = new Map<string, AudioBuffer | null>();
  for (const hash of new Set(clips.map(({ clip }) => clip.hash))) buffers.set(hash, await load(hash));
  const missing = [...buffers.values()].filter((buffer) => buffer === null).length;
  if (missing === buffers.size) return { buffer: null, missing };
  const ctx = new OfflineAudioContext(2, Math.max(1, Math.ceil((duration / 1000) * SOUND_RATE)), SOUND_RATE);
  for (const { at, clip } of clips) {
    const buffer = buffers.get(clip.hash);
    if (buffer) playClip(ctx, buffer, clip, at / 1000, ctx.destination);
  }
  return { buffer: await ctx.startRendering(), missing };
}

/** What the browser can encode sound to for a kind of file, or null. */
export async function chooseAudioConfig(format: VideoFormat): Promise<AudioEncoderConfig | null> {
  if (typeof AudioEncoder === 'undefined') return null;
  const base = { sampleRate: SOUND_RATE, numberOfChannels: 2 };
  const opus: AudioEncoderConfig = { ...base, codec: 'opus', bitrate: 160_000 };
  const aac = { ...base, codec: 'mp4a.40.2', bitrate: 192_000, aac: { format: 'aac' } } as AudioEncoderConfig;
  for (const config of format === 'MP4' ? [aac, opus] : [opus]) {
    try {
      if ((await AudioEncoder.isConfigSupported(config)).supported) return config;
    } catch {
      // Not this one.
    }
  }
  return null;
}

/** An OpusHead for two channels, for an encoder that gives none. */
const OPUS_HEAD = new Uint8Array([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64, 1, 2, 0x38, 0x01, 0x80, 0xbb, 0, 0, 0, 0, 0]);
/** An AudioSpecificConfig for AAC-LC, 48 kHz, two channels. */
const AAC_CONFIG = new Uint8Array([0x11, 0x90]);
/** The samples an AAC encoder puts before the sound, where they cannot be counted. */
const AAC_DELAY = 1024;

const copyOf = (source: AllowSharedBufferSource): Uint8Array => (ArrayBuffer.isView(source) ? new Uint8Array(source.buffer.slice(source.byteOffset, source.byteOffset + source.byteLength) as ArrayBuffer) : new Uint8Array((source as ArrayBuffer).slice(0)));

/** Encodes mixed sound. */
export async function encodeSound(buffer: AudioBuffer, config: AudioEncoderConfig): Promise<{ track: AudioTrackInfo; samples: EncodedSample[] }> {
  const samples: EncodedSample[] = [];
  let description: Uint8Array | null = null;
  let failure: Error | null = null;
  const encoder = new AudioEncoder({
    output: (chunk, metadata) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      if (metadata?.decoderConfig?.description && !description) description = copyOf(metadata.decoderConfig.description);
      samples.push({ data, timestamp: chunk.timestamp, duration: chunk.duration ?? 0, key: true });
    },
    error: (error) => {
      failure = error instanceof Error ? error : new Error(String(error));
    },
  });
  try {
    encoder.configure(config);
    const channels = [buffer.getChannelData(0), buffer.getChannelData(buffer.numberOfChannels > 1 ? 1 : 0)];
    const step = SOUND_RATE / 10;
    for (let at = 0; at < buffer.length; at += step) {
      if (failure) throw failure;
      while (encoder.encodeQueueSize > 20) await new Promise((resolve) => setTimeout(resolve, 1));
      const count = Math.min(step, buffer.length - at);
      const data = new Float32Array(count * 2);
      channels.forEach((channel, i) => {
        for (let k = 0; k < count; k++) data[i * count + k] = Math.min(1, Math.max(-1, channel[at + k] as number));
      });
      const part = new AudioData({ format: 'f32-planar', sampleRate: SOUND_RATE, numberOfChannels: 2, numberOfFrames: count, timestamp: Math.round((at / SOUND_RATE) * 1e6), data });
      encoder.encode(part);
      part.close();
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (samples.length === 0) throw new Error('The browser encoded no sound.');
  // One after another without gaps, whatever the encoder's rounding says.
  const opus = config.codec === 'opus';
  const frame = opus ? Math.max(120, Math.round((((samples[0] as EncodedSample).duration || 20_000) * SOUND_RATE) / 1e6)) : 1024;
  samples.forEach((sample, index) => {
    sample.timestamp = Math.round((index * frame * 1e6) / SOUND_RATE);
    sample.duration = Math.round((frame * 1e6) / SOUND_RATE);
  });
  if (opus) {
    const head: Uint8Array = description ?? OPUS_HEAD;
    return { track: { codec: 'opus', sampleRate: SOUND_RATE, channels: 2, frame, description: head, delay: (head[10] ?? 0) | ((head[11] ?? 0) << 8), length: buffer.length }, samples };
  }
  const asc: Uint8Array = description ?? AAC_CONFIG;
  return { track: { codec: 'aac', sampleRate: SOUND_RATE, channels: 2, frame, description: asc, delay: await aacDelay(buffer, samples, asc, config.codec), length: buffer.length }, samples };
}

/** By how many samples `decoded` is later than `original`, looked for from `at` in the original: where the two are most alike. */
export function delayBetween(original: Float32Array, decoded: Float32Array, at: number, most = 4096, window = 4096): number | null {
  let best = -Infinity;
  let found: number | null = null;
  for (let lag = 0; lag <= most; lag++) {
    if (at + lag + window > decoded.length) break;
    let both = 0;
    let own = 0;
    for (let i = 0; i < window; i++) {
      const value = decoded[at + lag + i] as number;
      both += (original[at + i] ?? 0) * value;
      own += value * value;
    }
    const score = own > 0 ? both / Math.sqrt(own) : -Infinity;
    if (score > best) {
      best = score;
      found = lag;
    }
  }
  return found;
}

/**
 * How many samples the browser's AAC encoder put before the sound. Encoders
 * differ in it (1024, 2112…) and WebCodecs does not say, so the beginning
 * is decoded again and laid against what was encoded.
 */
async function aacDelay(buffer: AudioBuffer, samples: readonly EncodedSample[], description: Uint8Array, codec: string): Promise<number> {
  if (typeof AudioDecoder === 'undefined') return AAC_DELAY;
  const original = buffer.getChannelData(0);
  const loud = original.findIndex((value) => Math.abs(value) > 0.02);
  if (loud < 0) return AAC_DELAY;
  const firstFrame = Math.max(0, Math.floor(loud / 1024) - 4);
  const used = samples.slice(firstFrame, firstFrame + 20);
  const decoded = new Float32Array(used.length * 1024);
  let at = 0;
  try {
    const decoder = new AudioDecoder({
      output: (data) => {
        const part = new Float32Array(data.numberOfFrames);
        data.copyTo(part, { planeIndex: 0, format: 'f32-planar' });
        decoded.set(part.subarray(0, Math.max(0, decoded.length - at)), at);
        at += data.numberOfFrames;
        data.close();
      },
      error: () => undefined,
    });
    decoder.configure({ codec, sampleRate: SOUND_RATE, numberOfChannels: 2, description });
    for (const sample of used) decoder.decode(new EncodedAudioChunk({ type: 'key', timestamp: sample.timestamp, duration: sample.duration, data: sample.data }));
    await decoder.flush();
    decoder.close();
  } catch {
    return AAC_DELAY;
  }
  const from = firstFrame * 1024;
  return delayBetween(original.subarray(from, from + decoded.length), decoded.subarray(0, at), loud - from) ?? AAC_DELAY;
}
