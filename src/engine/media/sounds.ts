import { MAX_SOUND_BYTES, MAX_SOUND_SECONDS, sniffSoundType, soundClips, type Motion, type SoundClip } from '../../core';

/**
 * The sounds of timelines in the browser: files made into samples
 * (`SoundBank`), and played in step with a clock (`SoundPlayback`), which is
 * the Timeline's playhead, the prototype player or a slide show. Exported
 * videos mix the same clips (`engine/video/soundtrack.ts`).
 */

export class SoundError extends Error {}

const megabytes = (bytes: number): string => `${Math.round(bytes / 1024 / 1024)} MB`;

/** How long the browser says a file plays, in seconds, without making it into samples; null when it cannot tell. */
async function lengthOf(bytes: ArrayBuffer, type: string): Promise<number | null> {
  if (typeof Audio === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const audio = new Audio();
  try {
    return await new Promise<number | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 10_000);
      const done = (value: number | null): void => {
        clearTimeout(timer);
        resolve(value);
      };
      audio.preload = 'metadata';
      audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? audio.duration : null);
      audio.onerror = () => done(null);
      audio.src = url;
    });
  } finally {
    audio.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

/** The rate everything is played and mixed at. */
export const SOUND_RATE = 48_000;

const tooLong = (): SoundError => new SoundError(`This sound is longer than ${MAX_SOUND_SECONDS / 60} minutes, which is the longest that can be used.`);

/** A sound file's samples. Files are not trusted: what they are is read from their bytes, and their size and length are limited. Throws a `SoundError` that says what is wrong. */
export async function decodeSound(bytes: ArrayBuffer): Promise<AudioBuffer> {
  if (bytes.byteLength > MAX_SOUND_BYTES) throw new SoundError(`This sound file is ${megabytes(bytes.byteLength)}. The largest that can be used is ${megabytes(MAX_SOUND_BYTES)}: save it as MP3 or M4A, or shorten it.`);
  const type = sniffSoundType(new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength)));
  if (!type) throw new SoundError('This is not a sound file that can be used. MP3, WAV, OGG, M4A and FLAC files can.');
  if (typeof OfflineAudioContext === 'undefined') throw new SoundError('This browser cannot play sound files.');
  // Samples take about fifty times the room of the file, so the length is looked at first.
  const length = await lengthOf(bytes, type);
  if (length !== null && length > MAX_SOUND_SECONDS + 1) throw tooLong();
  let buffer: AudioBuffer;
  try {
    // The bytes are handed over to the decoder, so it gets a copy.
    buffer = await new OfflineAudioContext(1, 1, SOUND_RATE).decodeAudioData(bytes.slice(0));
  } catch {
    throw new SoundError('This browser cannot play this sound file. It may be damaged, or of a kind the browser does not know; an MP3 or WAV file works everywhere.');
  }
  if (buffer.duration > MAX_SOUND_SECONDS + 1) throw tooLong();
  if (buffer.length === 0) throw new SoundError('There is no sound in this file.');
  return buffer;
}

export type SoundLoader = (hash: string) => Promise<{ bytes: ArrayBuffer } | null>;

/** Decoded sounds by the hash of their file. */
export class SoundBank {
  private readonly asked = new Map<string, Promise<AudioBuffer | null>>();
  private readonly ready = new Map<string, AudioBuffer>();
  private readonly listeners = new Set<() => void>();
  private readonly misses = new Map<string, number>();
  /** Goes up when there is something new to get. */
  version = 0;

  constructor(
    private readonly loader: SoundLoader,
    private readonly decode: (bytes: ArrayBuffer) => Promise<AudioBuffer> = decodeSound,
  ) {}

  /** The samples if they are there; otherwise they are fetched, and listeners told. */
  get(hash: string): AudioBuffer | null {
    const known = this.ready.get(hash);
    if (!known) void this.load(hash);
    return known ?? null;
  }

  /** The samples, or null for a file that is missing or cannot be played. */
  load(hash: string): Promise<AudioBuffer | null> {
    const asked = this.asked.get(hash);
    if (asked) return asked;
    const made = this.loader(hash)
      .then(async (asset) => {
        if (!asset) {
          // It may still be on its way from the server: asked for again, less and less often.
          const misses = (this.misses.get(hash) ?? 0) + 1;
          this.misses.set(hash, misses);
          setTimeout(() => {
            this.asked.delete(hash);
            this.changed();
          }, Math.min(60_000, 1000 * 2 ** misses));
          return null;
        }
        return this.put(hash, await this.decode(asset.bytes));
      })
      .catch(() => null);
    this.asked.set(hash, made);
    return made;
  }

  put(hash: string, buffer: AudioBuffer): AudioBuffer {
    this.ready.set(hash, buffer);
    this.asked.set(hash, Promise.resolve(buffer));
    this.changed();
    return buffer;
  }

  private changed(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}

/** The loudest sample in each of `count` equal stretches of a part of a sound, for drawing it. */
export function soundPeaks(buffer: Pick<AudioBuffer, 'length' | 'sampleRate' | 'numberOfChannels' | 'getChannelData'>, fromMs: number, toMs: number, count: number): Float32Array {
  const out = new Float32Array(Math.max(1, count));
  const channels = Array.from({ length: Math.min(2, buffer.numberOfChannels) }, (_, i) => buffer.getChannelData(i));
  const from = (fromMs / 1000) * buffer.sampleRate;
  const step = ((toMs - fromMs) / 1000) * (buffer.sampleRate / out.length);
  for (let i = 0; i < out.length; i++) {
    const begin = Math.max(0, Math.floor(from + i * step));
    const end = Math.min(buffer.length, Math.max(begin + 1, Math.floor(from + (i + 1) * step)));
    // A long stretch is looked at in places: no more than a few hundred.
    const stride = Math.max(1, Math.floor((end - begin) / 400));
    let most = 0;
    for (const data of channels) for (let at = begin; at < end; at += stride) most = Math.max(most, Math.abs(data[at] as number));
    out[i] = Math.min(1, most);
  }
  return out;
}

/** Plays a clip on a context, `when` seconds on its clock, and returns how to stop it. */
export function playClip(ctx: BaseAudioContext, buffer: AudioBuffer, clip: SoundClip, when: number, out: AudioNode): (at?: number) => void {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  clip.gains.forEach(({ at, gain: value }, index) => (index === 0 ? gain.gain.setValueAtTime(value, when) : gain.gain.linearRampToValueAtTime(value, when + at / 1000)));
  source.connect(gain).connect(out);
  const length = clip.length / 1000;
  if (clip.repeat && clip.repeat.from / 1000 < buffer.duration) {
    source.loop = true;
    source.loopStart = clip.repeat.from / 1000;
    source.loopEnd = Math.min(buffer.duration, clip.repeat.to / 1000);
    source.start(when, clip.offset / 1000);
    source.stop(when + length);
  } else source.start(when, clip.offset / 1000, length);
  source.onended = () => gain.disconnect();
  return (at = ctx.currentTime) => {
    gain.gain.cancelScheduledValues(at);
    gain.gain.setTargetAtTime(0, at, 0.004);
    try {
      source.stop(at + 0.03);
    } catch {
      // It has ended already.
    }
  };
}

/** A timeline that plays, for `SoundPlayback.sync`: `key` names it, `elapsed` is how long ago it started, in milliseconds (all rounds together; negative while it waits). */
export interface PlayingTimeline {
  key: string;
  motion: Pick<Motion, 'sounds' | 'duration' | 'loop'>;
  elapsed: number;
}

/** How far the sound may be from the picture before it is started anew, in seconds. */
const DRIFT = 0.08;
/** A sound that should have started this short a while ago is heard from its beginning, so that its first beat is not cut off. */
const LATE = 40;
/** How long before a timeline goes round the next round is made ready. */
const AHEAD = 500;

interface Entry {
  sounds: PlayingTimeline['motion']['sounds'];
  duration: number;
  loop: boolean;
  /** The context's time at which the timeline started, in seconds. */
  origin: number;
  /** What has been started: by round and sound. */
  started: Map<string, { stop: (at?: number) => void; round: number }>;
}

/** Keeps the sounds of timelines in step with a clock that is not the sound card's. */
export class SoundPlayback {
  muted = false;
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private readonly entries = new Map<string, Entry>();
  private scrubbed: ((at?: number) => void)[] = [];
  private closed = false;

  constructor(
    private readonly bank: SoundBank,
    private readonly makeContext: () => AudioContext = () => new AudioContext({ latencyHint: 'interactive' }),
  ) {}

  /** Whether the browser holds sound back until something is clicked or a key is pressed. */
  get blocked(): boolean {
    return this.ctx !== null && this.ctx.state === 'suspended';
  }

  private context(): AudioContext | null {
    if (this.closed) return null;
    if (!this.ctx) {
      try {
        this.ctx = this.makeContext();
      } catch {
        // A browser without Web Audio, or without a sound card: the picture plays on without sound.
        this.closed = true;
        return null;
      }
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 1;
      this.master.connect(this.ctx.destination);
    }
    return this.ctx;
  }

  /** Gets everything ready that is heard of a timeline, for at most `most` milliseconds, so that it starts together with the picture. */
  async prepare(motion: PlayingTimeline['motion'], most = 600): Promise<void> {
    const ctx = this.context();
    const resumed = ctx?.state === 'suspended' ? ctx.resume().catch(() => undefined) : undefined;
    const ready = Promise.all([resumed, ...(motion.sounds ?? []).map((sound) => this.bank.load(sound.hash))]);
    await Promise.race([ready, new Promise((resolve) => setTimeout(resolve, most))]);
  }

  /** To be called on a click or a key press: the browser lets sound be heard from then on. */
  unlock(): void {
    const ctx = this.context();
    if (ctx?.state === 'suspended') void ctx.resume().catch(() => undefined);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.ctx && this.master) this.master.gain.setTargetAtTime(muted ? 0 : 1, this.ctx.currentTime, 0.008);
  }

  /** Tells it, for every picture shown, which timelines play and where they are. What is not named any more is silent. */
  sync(playing: readonly PlayingTimeline[]): void {
    for (const [key, entry] of this.entries) if (!playing.some((timeline) => timeline.key === key)) this.stopEntry(key, entry);
    if (playing.length === 0) return;
    for (const { motion } of playing) for (const sound of motion.sounds ?? []) this.bank.get(sound.hash);
    const ctx = this.context();
    if (!ctx || !this.master) return;
    if (ctx.state !== 'running') {
      // Its clock stands still: what is started now would be late when it goes on.
      for (const [key, entry] of this.entries) this.stopEntry(key, entry);
      return;
    }
    const now = ctx.currentTime;
    for (const { key, motion, elapsed } of playing) {
      const origin = now - elapsed / 1000;
      let entry = this.entries.get(key);
      if (entry && (entry.sounds !== motion.sounds || entry.duration !== motion.duration || entry.loop !== motion.loop || Math.abs(entry.origin - origin) > DRIFT)) {
        this.stopEntry(key, entry);
        entry = undefined;
      }
      if (!entry) this.entries.set(key, (entry = { sounds: motion.sounds, duration: motion.duration, loop: motion.loop, origin, started: new Map() }));
      this.startDue(ctx, this.master, entry, (now - entry.origin) * 1000);
    }
  }

  private startDue(ctx: AudioContext, out: AudioNode, entry: Entry, elapsed: number): void {
    const duration = Math.max(1, entry.duration);
    const round = entry.loop ? Math.max(0, Math.floor(elapsed / duration)) : 0;
    // What earlier rounds started ended with them.
    for (const [id, { round: of }] of entry.started) if (of < round - 1) entry.started.delete(id);
    const rounds = entry.loop && (round + 1) * duration - elapsed < AHEAD ? [round, round + 1] : [round];
    for (const lap of rounds) {
      const at = elapsed - lap * duration;
      for (const sound of entry.sounds ?? []) {
        const id = `${lap}/${sound.id}`;
        if (entry.started.has(id)) continue;
        const buffer = this.bank.get(sound.hash);
        if (!buffer) continue;
        const late = at - sound.start;
        const from = late > 0 && late <= LATE ? sound.start : Math.max(0, at);
        const [clip] = soundClips({ sounds: [sound], duration }, from);
        if (!clip) continue;
        const when = Math.max(ctx.currentTime, entry.origin + (lap * duration + from + clip.wait) / 1000);
        entry.started.set(id, { stop: playClip(ctx, buffer, clip, when, out), round: lap });
      }
    }
  }

  /** Lets a moment of a timeline be heard, for finding a place in it by dragging the playhead. */
  scrub(motion: PlayingTimeline['motion'], time: number): void {
    const ctx = this.context();
    for (const stop of this.scrubbed.splice(0)) stop();
    if (!ctx || !this.master || ctx.state !== 'running') return;
    for (const clip of soundClips(motion, time, Math.min(motion.duration, time + 100))) {
      const buffer = this.bank.get(clip.hash);
      if (buffer) this.scrubbed.push(playClip(ctx, buffer, clip, ctx.currentTime + clip.wait / 1000, this.master));
    }
  }

  private stopEntry(key: string, entry: Entry): void {
    for (const { stop } of entry.started.values()) stop();
    this.entries.delete(key);
  }

  stop(): void {
    this.sync([]);
    for (const stop of this.scrubbed.splice(0)) stop();
  }

  dispose(): void {
    this.stop();
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    this.master = null;
  }
}
