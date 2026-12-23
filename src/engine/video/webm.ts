import { ByteWriter, concatBytes } from './bytes';
import { av1ConfigRecord, type AudioTrack, type EncodedSample, type VideoTrackInfo } from './track';

/**
 * A small WebM (Matroska) writer for one video track (VP8, VP9 or AV1) and
 * a sound track (Opus) beside it. The
 * file is made in memory with its length known, a SeekHead, clusters that
 * each start at a key frame, and Cues so players can seek. Plus a reader
 * of the same elements, used to check what was written.
 */

const ID = {
  EBML: 0x1a45dfa3,
  EBMLVersion: 0x4286,
  EBMLReadVersion: 0x42f7,
  EBMLMaxIDLength: 0x42f2,
  EBMLMaxSizeLength: 0x42f3,
  DocType: 0x4282,
  DocTypeVersion: 0x4287,
  DocTypeReadVersion: 0x4285,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Seek: 0x4dbb,
  SeekID: 0x53ab,
  SeekPosition: 0x53ac,
  Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1,
  Duration: 0x4489,
  MuxingApp: 0x4d80,
  WritingApp: 0x5741,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackUID: 0x73c5,
  TrackType: 0x83,
  FlagLacing: 0x9c,
  CodecID: 0x86,
  CodecPrivate: 0x63a2,
  DefaultDuration: 0x23e383,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  CodecDelay: 0x56aa,
  SeekPreRoll: 0x56bb,
  Audio: 0xe1,
  SamplingFrequency: 0xb5,
  Channels: 0x9f,
  Cluster: 0x1f43b675,
  Timecode: 0xe7,
  SimpleBlock: 0xa3,
  Cues: 0x1c53bb6b,
  CuePoint: 0xbb,
  CueTime: 0xb3,
  CueTrackPositions: 0xb7,
  CueTrack: 0xf7,
  CueClusterPosition: 0xf1,
} as const;

const MASTER = new Set<number>([ID.EBML, ID.Segment, ID.SeekHead, ID.Seek, ID.Info, ID.Tracks, ID.TrackEntry, ID.Video, ID.Audio, ID.Cluster, ID.Cues, ID.CuePoint, ID.CueTrackPositions]);

function idBytes(id: number): number[] {
  const out: number[] = [];
  for (let v = id; v > 0; v = Math.floor(v / 256)) out.unshift(v & 0xff);
  return out;
}

/** An element's size as an EBML variable-length number (8 bytes when asked, for sizes filled in to a fixed width). */
function sizeBytes(size: number, width?: number): number[] {
  let length = width ?? 1;
  if (width === undefined) while (size >= 2 ** (7 * length) - 1) length++;
  const out: number[] = [];
  let v = size;
  for (let i = 0; i < length; i++) {
    out.unshift(v % 256);
    v = Math.floor(v / 256);
  }
  out[0] = (out[0] as number) | (0x80 >> (length - 1));
  return out;
}

function element(id: number, body: Uint8Array): Uint8Array {
  return concatBytes([new Uint8Array(idBytes(id)), new Uint8Array(sizeBytes(body.length)), body]);
}

const master = (id: number, ...children: Uint8Array[]): Uint8Array => element(id, concatBytes(children));

function uint(id: number, value: number, width?: number): Uint8Array {
  const bytes: number[] = [];
  for (let v = value; v > 0 || bytes.length === 0; v = Math.floor(v / 256)) bytes.unshift(v % 256);
  while (width !== undefined && bytes.length < width) bytes.unshift(0);
  return element(id, new Uint8Array(bytes));
}

const float = (id: number, value: number): Uint8Array => element(id, new ByteWriter(8).f64(value).result());
const text = (id: number, value: string): Uint8Array => element(id, new ByteWriter(value.length).ascii(value).result());

const CODEC_IDS: Partial<Record<VideoTrackInfo['codec'], string>> = { vp8: 'V_VP8', vp9: 'V_VP9', av1: 'V_AV1' };

/** A WebM file of one video track, and a sound track if there is one, from their encoded frames in decoding order. */
export function muxWebm(track: VideoTrackInfo, samples: readonly EncodedSample[], fps?: number, audio: AudioTrack | null = null): Uint8Array {
  const codecId = CODEC_IDS[track.codec];
  if (!codecId) throw new Error(`${track.codec} cannot be written into a WebM file.`);
  if (samples.length === 0) throw new Error('There are no frames to write.');
  if (audio && audio.track.codec !== 'opus') throw new Error(`${audio.track.codec} cannot be written into a WebM file.`);
  const first = samples[0]?.timestamp ?? 0;
  const ms = (us: number): number => Math.round((us - first) / 1000);
  const last = samples[samples.length - 1] as EncodedSample;
  const durationMs = (last.timestamp - first + last.duration) / 1000;

  const header = master(ID.EBML, uint(ID.EBMLVersion, 1), uint(ID.EBMLReadVersion, 1), uint(ID.EBMLMaxIDLength, 4), uint(ID.EBMLMaxSizeLength, 8), text(ID.DocType, 'webm'), uint(ID.DocTypeVersion, 4), uint(ID.DocTypeReadVersion, 2));
  const info = master(ID.Info, uint(ID.TimecodeScale, 1_000_000), float(ID.Duration, durationMs), text(ID.MuxingApp, 'Evora'), text(ID.WritingApp, 'Evora'));
  const privateData = track.codec === 'av1' ? (track.description ?? av1ConfigRecord(track.codecString)) : null;
  const entry = master(
    ID.TrackEntry,
    uint(ID.TrackNumber, 1),
    uint(ID.TrackUID, 1),
    uint(ID.TrackType, 1),
    uint(ID.FlagLacing, 0),
    text(ID.CodecID, codecId),
    ...(privateData ? [element(ID.CodecPrivate, privateData)] : []),
    ...(fps ? [uint(ID.DefaultDuration, Math.round(1e9 / fps))] : []),
    master(ID.Video, uint(ID.PixelWidth, track.width), uint(ID.PixelHeight, track.height)),
  );
  const sound = audio
    ? [
        master(
          ID.TrackEntry,
          uint(ID.TrackNumber, 2),
          uint(ID.TrackUID, 2),
          uint(ID.TrackType, 2),
          uint(ID.FlagLacing, 0),
          text(ID.CodecID, 'A_OPUS'),
          element(ID.CodecPrivate, audio.track.description),
          // What the encoder added at the start, and how much is decoded before a place that is jumped to: nanoseconds.
          uint(ID.CodecDelay, Math.round((audio.track.delay * 1e9) / audio.track.sampleRate)),
          uint(ID.SeekPreRoll, 80_000_000),
          master(ID.Audio, float(ID.SamplingFrequency, audio.track.sampleRate), uint(ID.Channels, audio.track.channels)),
        ),
      ]
    : [];
  const tracks = master(ID.Tracks, entry, ...sound);

  // Clusters: a new one at each key frame, and before a frame's time would not fit in 16 bits.
  const clusters: { time: number; body: Uint8Array }[] = [];
  let current: { time: number; parts: Uint8Array[] } | null = null;
  const close = (): void => {
    if (current) clusters.push({ time: current.time, body: master(ID.Cluster, uint(ID.Timecode, current.time), ...current.parts) });
  };
  // Pictures and sound by their times; a picture before the sound of its moment.
  const blocks = [...samples.map((sample) => ({ sample, time: ms(sample.timestamp), track: 1 })), ...(audio?.samples ?? []).map((sample) => ({ sample, time: Math.round(sample.timestamp / 1000), track: 2 }))].sort((a, b) => a.time - b.time || a.track - b.track);
  for (const { sample, time, track: number } of blocks) {
    if (!current || (number === 1 && sample.key) || time - current.time > 32_000) {
      close();
      current = { time, parts: [] };
    }
    const block = new ByteWriter(sample.data.length + 4).u8(0x80 | number).u16((time - current.time) & 0xffff).u8(sample.key ? 0x80 : 0).bytes(sample.data).result();
    current.parts.push(element(ID.SimpleBlock, block));
  }
  close();

  // Positions are counted from the start of the Segment's body; the SeekHead is written with fixed-width numbers so its size is known first.
  const seekEntry = (id: number, position: number): Uint8Array => master(ID.Seek, element(ID.SeekID, new Uint8Array(idBytes(id))), uint(ID.SeekPosition, position, 8));
  const seekHeadSize = master(ID.SeekHead, seekEntry(ID.Info, 0), seekEntry(ID.Tracks, 0), seekEntry(ID.Cues, 0)).length;
  const infoAt = seekHeadSize;
  const tracksAt = infoAt + info.length;
  let at = tracksAt + tracks.length;
  const cuePoints: Uint8Array[] = [];
  for (const cluster of clusters) {
    cuePoints.push(master(ID.CuePoint, uint(ID.CueTime, cluster.time), master(ID.CueTrackPositions, uint(ID.CueTrack, 1), uint(ID.CueClusterPosition, at))));
    at += cluster.body.length;
  }
  const cues = master(ID.Cues, ...cuePoints);
  const seekHead = master(ID.SeekHead, seekEntry(ID.Info, infoAt), seekEntry(ID.Tracks, tracksAt), seekEntry(ID.Cues, at));
  const body = concatBytes([seekHead, info, tracks, ...clusters.map((cluster) => cluster.body), cues]);
  const segment = concatBytes([new Uint8Array(idBytes(ID.Segment)), new Uint8Array(sizeBytes(body.length, 8)), body]);
  return concatBytes([header, segment]);
}

// ------------------------------------------------------------------ reading

export interface WebmInfo {
  docType: string;
  codecId: string;
  codecPrivate: Uint8Array | null;
  width: number;
  height: number;
  /** Milliseconds, as the file says. */
  duration: number;
  blocks: { time: number; key: boolean; data: Uint8Array }[];
  cues: number;
  /** The sound track, if there is one; `delay` in milliseconds. */
  sound: { codecId: string; codecPrivate: Uint8Array | null; delay: number; sampleRate: number; channels: number; blocks: { time: number; data: Uint8Array }[] } | null;
}

function readVint(bytes: Uint8Array, at: number, keepMarker: boolean): { value: number; length: number } {
  const first = bytes[at] ?? 0;
  let length = 1;
  while (length <= 8 && !(first & (0x80 >> (length - 1)))) length++;
  if (length > 8) throw new Error('Bad EBML number.');
  let value = keepMarker ? first : first & (0xff >> length);
  let allOnes = value === (0xff >> length);
  for (let i = 1; i < length; i++) {
    const byte = bytes[at + i] ?? 0;
    if (byte !== 0xff) allOnes = false;
    value = value * 256 + byte;
  }
  return { value: !keepMarker && allOnes ? -1 : value, length };
}

/** Reads a WebM file's video track and every frame in it. Throws when it is not one. */
export function readWebm(bytes: Uint8Array): WebmInfo {
  const out: WebmInfo = { docType: '', codecId: '', codecPrivate: null, width: 0, height: 0, duration: 0, blocks: [], cues: 0, sound: null };
  // The track the elements read belong to, until its type says which it is.
  let entry: { number: number } = { number: 0 };
  let soundTrack = -1;
  let clusterTime = 0;
  let scale = 1_000_000;
  const walk = (from: number, to: number): void => {
    let at = from;
    while (at < to) {
      const id = readVint(bytes, at, true);
      const size = readVint(bytes, at + id.length, false);
      const body = at + id.length + size.length;
      const end = size.value < 0 ? to : body + size.value;
      const data = bytes.subarray(body, end);
      const num = (): number => data.reduce((v, b) => v * 256 + b, 0);
      switch (id.value) {
        case ID.DocType:
          out.docType = String.fromCharCode(...data);
          break;
        case ID.TrackEntry:
          entry = { number: 0 };
          break;
        case ID.TrackNumber:
          entry.number = num();
          break;
        case ID.TrackType:
          if (num() === 2 && !out.sound) {
            soundTrack = entry.number;
            out.sound = { codecId: '', codecPrivate: null, delay: 0, sampleRate: 0, channels: 0, blocks: [] };
          }
          break;
        case ID.CodecID:
          (soundTrack === entry.number && out.sound ? out.sound : out).codecId = String.fromCharCode(...data);
          break;
        case ID.CodecPrivate:
          (soundTrack === entry.number && out.sound ? out.sound : out).codecPrivate = data.slice();
          break;
        case ID.CodecDelay:
          if (out.sound) out.sound.delay = num() / 1e6;
          break;
        case ID.SamplingFrequency:
          if (out.sound) out.sound.sampleRate = data.length === 8 ? new DataView(data.buffer, data.byteOffset, 8).getFloat64(0) : new DataView(data.buffer, data.byteOffset, 4).getFloat32(0);
          break;
        case ID.Channels:
          if (out.sound) out.sound.channels = num();
          break;
        case ID.PixelWidth:
          out.width = num();
          break;
        case ID.PixelHeight:
          out.height = num();
          break;
        case ID.TimecodeScale:
          scale = num();
          break;
        case ID.Duration:
          out.duration = data.length === 8 ? new DataView(data.buffer, data.byteOffset, 8).getFloat64(0) : new DataView(data.buffer, data.byteOffset, 4).getFloat32(0);
          break;
        case ID.Timecode:
          clusterTime = num();
          break;
        case ID.CuePoint:
          out.cues++;
          break;
        case ID.SimpleBlock: {
          const track = readVint(bytes, body, false);
          const rel = new DataView(bytes.buffer, bytes.byteOffset + body + track.length, 2).getInt16(0);
          const flags = bytes[body + track.length + 2] ?? 0;
          const block = { time: ((clusterTime + rel) * scale) / 1e6, data: bytes.subarray(body + track.length + 3, end) };
          if (track.value === soundTrack && out.sound) out.sound.blocks.push(block);
          else out.blocks.push({ ...block, key: (flags & 0x80) !== 0 });
          break;
        }
      }
      if (MASTER.has(id.value) && id.value !== ID.CuePoint) walk(body, end);
      at = end;
    }
  };
  walk(0, bytes.length);
  if (out.docType !== 'webm' && out.docType !== 'matroska') throw new Error('Not a WebM file.');
  out.duration = (out.duration * scale) / 1e6;
  return out;
}
