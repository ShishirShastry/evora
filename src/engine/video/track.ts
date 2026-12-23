/**
 * What the container writers are given: the encoded frames of one video
 * track (as WebCodecs' EncodedVideoChunk hands them out, copied to bytes)
 * and what the decoder needs to know about the stream.
 */

export type VideoCodecKind = 'avc' | 'vp8' | 'vp9' | 'av1';

export interface EncodedSample {
  data: Uint8Array;
  /** Presentation time, microseconds. */
  timestamp: number;
  /** Microseconds. */
  duration: number;
  key: boolean;
}

export interface VideoTrackInfo {
  codec: VideoCodecKind;
  /** The WebCodecs codec string, e.g. `avc1.640028`, `vp09.00.40.08`. */
  codecString: string;
  width: number;
  height: number;
  /** `decoderConfig.description`: the avcC record for H.264 (required), av1C for AV1 (optional). */
  description?: Uint8Array;
}

export function codecKindOf(codecString: string): VideoCodecKind | null {
  if (/^avc[13]\./.test(codecString)) return 'avc';
  if (codecString === 'vp8') return 'vp8';
  if (/^vp09\./.test(codecString) || codecString === 'vp9') return 'vp9';
  if (/^av01\./.test(codecString)) return 'av1';
  return null;
}

/** VP9's numbers from its codec string `vp09.PP.LL.DD`: profile, level, bit depth. */
export function vp9Params(codecString: string): { profile: number; level: number; bitDepth: number } {
  const parts = codecString.split('.');
  const num = (index: number, fallback: number): number => {
    const value = Number.parseInt(parts[index] ?? '', 10);
    return Number.isFinite(value) ? value : fallback;
  };
  return { profile: num(1, 0), level: num(2, 40), bitDepth: num(3, 8) };
}

/** AV1's numbers from its codec string `av01.P.LLT.DD`. */
export function av1Params(codecString: string): { profile: number; level: number; tier: number; bitDepth: number } {
  const parts = codecString.split('.');
  const levelPart = parts[2] ?? '08M';
  return {
    profile: Number.parseInt(parts[1] ?? '0', 10) || 0,
    level: Number.parseInt(levelPart, 10) || 0,
    tier: levelPart.endsWith('H') ? 1 : 0,
    bitDepth: Number.parseInt(parts[3] ?? '8', 10) || 8,
  };
}

/** An AV1CodecConfigurationRecord made from the codec string, for an encoder that gives none (4:2:0, no config OBUs). */
export function av1ConfigRecord(codecString: string): Uint8Array {
  const { profile, level, tier, bitDepth } = av1Params(codecString);
  const high = bitDepth > 8 ? 1 : 0;
  const twelve = bitDepth === 12 ? 1 : 0;
  return new Uint8Array([0x81, ((profile & 7) << 5) | (level & 31), (tier << 7) | (high << 6) | (twelve << 5) | (0 << 4) | (1 << 3) | (1 << 2) | 0, 0]);
}

/** The sound beside the pictures. Its samples follow each other without gaps. */
export interface AudioTrackInfo {
  codec: 'aac' | 'opus';
  sampleRate: number;
  channels: number;
  /** How many samples each encoded piece holds. */
  frame: number;
  /** AAC: the AudioSpecificConfig. Opus: the OpusHead. */
  description: Uint8Array;
  /** How many samples at the start the encoder added: a player skips them. */
  delay: number;
  /** How many samples of sound there are after those. */
  length: number;
}

export interface AudioTrack {
  track: AudioTrackInfo;
  samples: readonly EncodedSample[];
}
