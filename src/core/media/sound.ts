import type { AssetInfo, Document, NodeId } from '../document/schema';
import { DEFAULT_MOTION, MAX_MOTION_SOUNDS, MOTION_MAX_DURATION, type Motion, type MotionSound } from '../document/motionTypes';

/**
 * Sound on a frame's timeline. A sound is a file, kept as an asset of the
 * document like the video of a video fill, and where on the timeline what
 * part of it is heard (`Motion.sounds`). It ends with the timeline and starts
 * again with it when the timeline goes round. What is heard when is worked
 * out here (`soundClips`), alike for the Timeline, the prototype viewer,
 * slide shows and exported videos, which only play or mix it
 * (`engine/media/sounds.ts`, `engine/video/soundtrack.ts`).
 */

/** Sound files that can be added; whether a browser can play one shows when it is decoded. */
export const SOUND_ACCEPT = 'audio/mpeg,audio/wav,audio/x-wav,audio/ogg,audio/mp4,audio/x-m4a,audio/aac,audio/flac,audio/webm,.mp3,.wav,.ogg,.oga,.opus,.m4a,.aac,.flac';
/** The largest sound file. A shared file's server takes 50 MB. */
export const MAX_SOUND_BYTES = 25 * 1024 * 1024;
/** The longest sound, in seconds: as long as the longest timeline. Decoded sound takes far more memory than its file. */
export const MAX_SOUND_SECONDS = MOTION_MAX_DURATION / 1000;
/** The shortest part of a sound that can be kept, in milliseconds. */
export const MIN_SOUND_LENGTH = 10;

const ascii = (bytes: Uint8Array, at: number, text: string): boolean => bytes.length >= at + text.length && [...text].every((char, i) => bytes[at + i] === char.charCodeAt(0));

/** The type of a sound file by its first bytes, whatever its name says; null for anything else. */
export function sniffSoundType(bytes: Uint8Array): string | null {
  if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WAVE')) return 'audio/wav';
  if (ascii(bytes, 0, 'OggS')) return 'audio/ogg';
  if (ascii(bytes, 0, 'fLaC')) return 'audio/flac';
  if (ascii(bytes, 0, 'ID3')) return 'audio/mpeg';
  // An MP4 may hold a film as well: its sound is what is played.
  if (ascii(bytes, 4, 'ftyp')) return 'audio/mp4';
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return 'audio/webm';
  if (bytes.length >= 4 && bytes[0] === 0xff) {
    const second = bytes[1] as number;
    if ((second & 0xf6) === 0xf0) return 'audio/aac';
    // An MPEG frame: a version, a layer, a bit rate and a sample rate that exist.
    const third = bytes[2] as number;
    if ((second & 0xe0) === 0xe0 && (second & 0x18) !== 0x08 && (second & 0x06) !== 0 && third >> 4 !== 15 && third >> 4 !== 0 && ((third >> 2) & 3) !== 3) return 'audio/mpeg';
  }
  return null;
}

export const isSoundAsset = (info: Pick<AssetInfo, 'mimeType'> | undefined): boolean => info?.mimeType.startsWith('audio/') === true;

/** The files the sounds of a timeline play. */
export const soundHashes = (motion: Pick<Motion, 'sounds'> | undefined): string[] => [...new Set((motion?.sounds ?? []).map((sound) => sound.hash))];

/** Whether anything is heard of a sound at all. */
export const isHeard = (sound: MotionSound): boolean => !sound.muted && sound.volume > 0;

/** Whether a timeline can be heard. */
export const hasSound = (motion: Pick<Motion, 'sounds' | 'duration'> | undefined): boolean => (motion?.sounds ?? []).some((sound) => isHeard(sound) && sound.start < (motion?.duration ?? 0));

/** Whether any frame of a document can be heard. */
export function documentHasSound(doc: Document): boolean {
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (node?.type === 'FRAME' && hasSound(node.motion)) return true;
  }
  return false;
}

/** Said in code that is written out, which stays in English. What an export says is written out in full there, so that it can be translated. */
export const NO_SOUND = 'The sound on the timeline was left out';

// --------------------------------------------------------------- what is heard

/** From when to when a sound is on its timeline, in milliseconds; empty (`to` = `from`) when it starts after the end. */
export function soundSpan(sound: MotionSound, duration: number): { from: number; to: number } {
  const from = Math.min(sound.start, duration);
  return { from, to: sound.loop ? duration : Math.min(duration, sound.start + (sound.trimEnd - sound.trimStart)) };
}

/** The fades of a sound where it is on the timeline: shortened together when they would meet. */
function fades(sound: MotionSound, length: number): { fadeIn: number; fadeOut: number } {
  const both = sound.fadeIn + sound.fadeOut;
  const by = both > length ? length / Math.max(1e-9, both) : 1;
  return { fadeIn: sound.fadeIn * by, fadeOut: sound.fadeOut * by };
}

/** How loud a sound is at a moment of the timeline, 0 to 1. */
export function soundGainAt(sound: MotionSound, duration: number, time: number): number {
  const { from, to } = soundSpan(sound, duration);
  if (time < from || time >= to || sound.muted) return 0;
  const { fadeIn, fadeOut } = fades(sound, to - from);
  const up = fadeIn > 0 ? Math.min(1, (time - from) / fadeIn) : 1;
  const down = fadeOut > 0 ? Math.min(1, (to - time) / fadeOut) : 1;
  return sound.volume * up * down;
}

/** Where in its file a sound is at a moment of the timeline, in milliseconds. */
export function soundFileTime(sound: MotionSound, time: number): number {
  const length = Math.max(1e-6, sound.trimEnd - sound.trimStart);
  const into = Math.max(0, time - sound.start);
  return sound.trimStart + (sound.loop ? into % length : Math.min(into, length));
}

/** One sound as it is to be played from a moment of the timeline on. All in milliseconds. */
export interface SoundClip {
  id: string;
  hash: string;
  /** How long after that moment it starts. */
  wait: number;
  /** Where in the file it starts, and the part that is repeated (null: played once). */
  offset: number;
  repeat: { from: number; to: number } | null;
  /** How long it is heard. */
  length: number;
  /** How loud it is: at moments after its start, in straight lines between them. */
  gains: { at: number; gain: number }[];
}

/** What is heard of a timeline from one moment of it to another (its end by default), in one go round. */
export function soundClips(motion: Pick<Motion, 'sounds' | 'duration'>, from = 0, until = motion.duration): SoundClip[] {
  const out: SoundClip[] = [];
  const { duration } = motion;
  for (const sound of motion.sounds ?? []) {
    if (!isHeard(sound)) continue;
    const span = soundSpan(sound, duration);
    const begin = Math.max(span.from, from);
    const end = Math.min(span.to, until);
    if (end - begin < 1e-6) continue;
    const { fadeIn, fadeOut } = fades(sound, span.to - span.from);
    const corners = [begin, span.from + fadeIn, span.to - fadeOut, end].filter((time) => time >= begin && time <= end).sort((a, b) => a - b);
    // At the very end `soundGainAt` is silent already: what it comes down to is the fade's.
    const gain = (time: number): number => (time >= span.to ? (fadeOut > 0 ? 0 : sound.volume) : soundGainAt(sound, duration, time));
    out.push({
      id: sound.id,
      hash: sound.hash,
      wait: begin - from,
      offset: soundFileTime(sound, begin),
      repeat: sound.loop ? { from: sound.trimStart, to: sound.trimEnd } : null,
      length: end - begin,
      gains: [...new Set(corners)].map((time) => ({ at: time - begin, gain: gain(time) })),
    });
  }
  return out;
}

// --------------------------------------------------------------------- editing

/** A sound as it is added: all of the file, from a moment on. `seconds` is how long the file plays. */
export function newMotionSound(id: string, hash: string, name: string, seconds: number, start: number): MotionSound {
  return { id, hash, name, start: Math.max(0, Math.round(start)), trimStart: 0, trimEnd: Math.max(MIN_SOUND_LENGTH, Math.round(seconds * 1000)), volume: 1, muted: false, fadeIn: 0, fadeOut: 0, loop: false };
}

/** A timeline with a sound on it. One without anything on it, whose length nobody has set, becomes as long as the sound. */
export function addMotionSound(motion: Motion, sound: MotionSound): Motion {
  const sounds = motion.sounds ?? [];
  if (sounds.length >= MAX_MOTION_SOUNDS) return motion;
  const empty = motion.tracks.length === 0 && sounds.length === 0 && !motion.durationVariable && motion.duration === DEFAULT_MOTION.duration;
  return { ...motion, ...(empty ? { duration: Math.min(MOTION_MAX_DURATION, Math.max(1, sound.start + sound.trimEnd - sound.trimStart)) } : {}), sounds: [...sounds, sound] };
}

export function removeMotionSound(motion: Motion, id: string): Motion {
  const { sounds, ...rest } = motion;
  const left = (sounds ?? []).filter((sound) => sound.id !== id);
  return left.length > 0 ? { ...rest, sounds: left } : rest;
}

/** A timeline with a sound changed. `fileLength` is how long its file plays, in milliseconds: no trim goes past it. */
export function changeMotionSound(motion: Motion, id: string, patch: Partial<Omit<MotionSound, 'id' | 'hash'>>, fileLength = Infinity): Motion {
  if (!motion.sounds?.some((sound) => sound.id === id)) return motion;
  return { ...motion, sounds: motion.sounds.map((sound) => (sound.id === id ? settled({ ...sound, ...patch }, sound, fileLength) : sound)) };
}

const within = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function settled(next: MotionSound, was: MotionSound, fileLength: number): MotionSound {
  const end = Math.max(MIN_SOUND_LENGTH, fileLength);
  // The side that was not moved holds.
  const trimEnd = next.trimEnd !== was.trimEnd ? within(next.trimEnd, next.trimStart + MIN_SOUND_LENGTH, Math.max(end, next.trimStart + MIN_SOUND_LENGTH)) : next.trimEnd;
  const trimStart = within(next.trimStart, 0, trimEnd - MIN_SOUND_LENGTH);
  return {
    ...next,
    trimStart,
    trimEnd,
    start: within(next.start, 0, MOTION_MAX_DURATION),
    volume: within(next.volume, 0, 1),
    fadeIn: within(next.fadeIn, 0, MOTION_MAX_DURATION),
    fadeOut: within(next.fadeOut, 0, MOTION_MAX_DURATION),
  };
}

/** Cuts the beginning of a sound off (or gives it back) by `by` milliseconds, with what is left staying where it is. */
export function trimSoundStart(sound: MotionSound, by: number): Partial<MotionSound> {
  const moved = within(by, Math.max(-sound.trimStart, -sound.start), sound.trimEnd - sound.trimStart - MIN_SOUND_LENGTH);
  return { start: Math.round(sound.start + moved), trimStart: Math.round(sound.trimStart + moved) };
}

/** A timeline long enough for a sound that is played once to be heard to its end. */
export function makeRoomForSound(motion: Motion, id: string): Motion {
  const sound = motion.sounds?.find((entry) => entry.id === id);
  if (!sound || sound.loop) return motion;
  const needed = Math.min(MOTION_MAX_DURATION, Math.ceil(sound.start + sound.trimEnd - sound.trimStart));
  if (needed <= motion.duration) return motion;
  const { durationVariable: _variable, ...rest } = motion;
  return { ...rest, duration: needed };
}

/** The sound files frames use, of a document: they travel with it. */
export function documentSoundHashes(doc: Document, ids: Iterable<NodeId> = Object.keys(doc.nodes)): string[] {
  const out = new Set<string>();
  for (const id of ids) {
    const node = doc.nodes[id];
    if (node?.type === 'FRAME') for (const hash of soundHashes(node.motion)) out.add(hash);
  }
  return [...out];
}
