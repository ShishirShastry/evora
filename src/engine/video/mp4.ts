import { ByteWriter, concatBytes, readAscii, readU16, readU32 } from './bytes';
import { av1ConfigRecord, vp9Params, type AudioTrack, type AudioTrackInfo, type EncodedSample, type VideoTrackInfo } from './track';

/**
 * A small MP4 (ISO base media file) writer for one video track: H.264
 * (`avc1` + avcC), VP9 (`vp09` + vpcC) or AV1 (`av01` + av1C), and a sound
 * track beside it: AAC (`mp4a` + esds) or Opus (`Opus` + dOps). The whole
 * file is made in memory, with the index (`moov`) before the frames
 * (`mdat`) so it starts playing before it has all arrived. Plus a reader
 * of the same structure (any MP4 with a video track: several chunks,
 * 64-bit offsets), used to check what was written.
 */

const MEDIA_TIMESCALE = 90_000;
const MOVIE_TIMESCALE = 1000;

function box(type: string, ...children: Uint8Array[]): Uint8Array {
  const body = concatBytes(children);
  const out = new ByteWriter(body.length + 8).u32(body.length + 8).ascii(type).bytes(body);
  return out.result();
}

function fullBox(type: string, version: number, flags: number, ...children: Uint8Array[]): Uint8Array {
  return box(type, new ByteWriter(4).u8(version).u24(flags).result(), ...children);
}

const bytesOf = (build: (w: ByteWriter) => void): Uint8Array => {
  const w = new ByteWriter(64);
  build(w);
  return w.result();
};

const MATRIX = [0x00010000, 0, 0, 0, 0x00010000, 0, 0, 0, 0x40000000];

function sampleEntry(track: VideoTrackInfo): Uint8Array {
  const head = bytesOf((w) => {
    w.bytes([0, 0, 0, 0, 0, 0]).u16(1); // reserved, data reference index
    w.u16(0).u16(0).u32(0).u32(0).u32(0); // pre-defined and reserved
    w.u16(track.width).u16(track.height);
    w.u32(0x00480000).u32(0x00480000).u32(0).u16(1);
    const name = new Uint8Array(32);
    w.bytes(name);
    w.u16(0x0018).u16(0xffff);
  });
  if (track.codec === 'avc') {
    if (!track.description) throw new Error('An H.264 track needs its avcC description.');
    return box('avc1', head, box('avcC', track.description));
  }
  if (track.codec === 'vp9') {
    const { profile, level, bitDepth } = vp9Params(track.codecString);
    const config = bytesOf((w) => w.u8(profile).u8(level).u8((bitDepth << 4) | (1 << 1) | 0).u8(1).u8(1).u8(1).u16(0));
    return box('vp09', head, fullBox('vpcC', 1, 0, config));
  }
  if (track.codec === 'av1') return box('av01', head, box('av1C', track.description ?? av1ConfigRecord(track.codecString)));
  throw new Error(`${track.codec} cannot be written into an MP4 file here.`);
}

/** Run-lengths of equal values: [count, value] pairs. */
function runs(values: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const value of values) {
    const last = out[out.length - 1];
    if (last && last[1] === value) last[0]++;
    else out.push([1, value]);
  }
  return out;
}

/** Samples of one track that are together in the file. */
interface Chunk {
  track: number;
  from: number;
  count: number;
}

/** A track of the index: what kind it is, its samples' times in its own time scale, and where they are. */
interface IndexTrack {
  id: number;
  kind: 'vide' | 'soun';
  timescale: number;
  entry: Uint8Array;
  sizes: number[];
  durations: number[];
  /** Which can be started from; null when all can. */
  keys: number[] | null;
  size: { width: number; height: number };
  /** The samples a player skips at the start, and how many it plays after them. */
  edit: { skip: number; length: number } | null;
}

function videoTrack(track: VideoTrackInfo, samples: readonly EncodedSample[]): IndexTrack {
  const toMedia = (us: number): number => Math.round((us * MEDIA_TIMESCALE) / 1e6);
  // Durations from the times, so that rounding never adds up.
  const starts = samples.map((sample) => toMedia(sample.timestamp - (samples[0]?.timestamp ?? 0)));
  const durations = samples.map((sample, i) => (i + 1 < samples.length ? (starts[i + 1] as number) - (starts[i] as number) : Math.max(1, toMedia(sample.duration))));
  const keys = samples.map((sample, i) => (sample.key ? i + 1 : 0)).filter((n) => n > 0);
  return { id: 1, kind: 'vide', timescale: MEDIA_TIMESCALE, entry: sampleEntry(track), sizes: samples.map((sample) => sample.data.length), durations, keys: keys.length === samples.length ? null : keys, size: { width: track.width, height: track.height }, edit: null };
}

function audioEntry(track: AudioTrackInfo): Uint8Array {
  const head = bytesOf((w) => {
    w.bytes([0, 0, 0, 0, 0, 0]).u16(1); // reserved, data reference index
    w.u32(0).u32(0).u16(track.channels).u16(16).u32(0).u32(track.sampleRate * 0x10000);
  });
  if (track.codec === 'opus') {
    // The OpusHead's numbers, the other way round.
    const head8 = new DataView(track.description.buffer, track.description.byteOffset, track.description.byteLength);
    const dops = bytesOf((w) => w.u8(0).u8(track.channels).u16(track.delay).u32(head8.getUint32(12, true)).u16(head8.getUint16(16, true)).u8(0));
    return box('Opus', head, box('dOps', dops));
  }
  const descriptor = (tag: number, ...parts: Uint8Array[]): Uint8Array => {
    const body = concatBytes(parts);
    return bytesOf((w) => w.u8(tag).u8(0x80 | (body.length >>> 21)).u8(0x80 | ((body.length >>> 14) & 0x7f)).u8(0x80 | ((body.length >>> 7) & 0x7f)).u8(body.length & 0x7f).bytes(body));
  };
  const config = descriptor(4, bytesOf((w) => w.u8(0x40).u8(0x15).u24(0).u32(0).u32(0)), descriptor(5, track.description));
  return box('mp4a', head, fullBox('esds', 0, 0, descriptor(3, bytesOf((w) => w.u16(2).u8(0)), config, descriptor(6, new Uint8Array([2])))));
}

function audioTrack({ track, samples }: AudioTrack): IndexTrack {
  return { id: 2, kind: 'soun', timescale: track.sampleRate, entry: audioEntry(track), sizes: samples.map((sample) => sample.data.length), durations: samples.map(() => track.frame), keys: null, size: { width: 0, height: 0 }, edit: { skip: track.delay, length: track.length } };
}

const lengthOf = (track: IndexTrack): number => (track.edit ? Math.min(track.edit.length, track.durations.reduce((sum, d) => sum + d, 0) - track.edit.skip) : track.durations.reduce((sum, d) => sum + d, 0));

function trackBox(track: IndexTrack, chunks: readonly Chunk[], offsets: readonly number[], large: boolean): Uint8Array {
  const inMovie = Math.round((lengthOf(track) * MOVIE_TIMESCALE) / track.timescale);
  const sound = track.kind === 'soun';
  const tkhd = fullBox('tkhd', 0, 3, bytesOf((w) => {
    w.u32(0).u32(0).u32(track.id).u32(0).u32(inMovie);
    w.u32(0).u32(0).u16(0).u16(0).u16(sound ? 0x0100 : 0).u16(0);
    for (const value of MATRIX) w.u32(value);
    w.u32(track.size.width * 0x10000).u32(track.size.height * 0x10000);
  }));
  const edts = track.edit ? [box('edts', fullBox('elst', 0, 0, bytesOf((w) => w.u32(1).u32(inMovie).u32(track.edit?.skip ?? 0).u32(0x00010000))))] : [];
  const mdhd = fullBox('mdhd', 0, 0, bytesOf((w) => w.u32(0).u32(0).u32(track.timescale).u32(track.durations.reduce((sum, d) => sum + d, 0)).u16(0x55c4).u16(0)));
  const hdlr = fullBox('hdlr', 0, 0, bytesOf((w) => w.u32(0).ascii(track.kind).u32(0).u32(0).u32(0).ascii(sound ? 'SoundHandler' : 'VideoHandler').u8(0)));
  const header = sound ? fullBox('smhd', 0, 0, bytesOf((w) => w.u16(0).u16(0))) : fullBox('vmhd', 0, 1, bytesOf((w) => w.u16(0).u16(0).u16(0).u16(0)));
  const dinf = box('dinf', fullBox('dref', 0, 0, bytesOf((w) => w.u32(1)), fullBox('url ', 0, 1)));
  const stsd = fullBox('stsd', 0, 0, bytesOf((w) => w.u32(1)), track.entry);
  const timeRuns = runs(track.durations);
  const stts = fullBox('stts', 0, 0, bytesOf((w) => {
    w.u32(timeRuns.length);
    for (const [count, delta] of timeRuns) w.u32(count).u32(delta);
  }));
  const { keys } = track;
  const stss = keys === null ? null : fullBox('stss', 0, 0, bytesOf((w) => {
    w.u32(keys.length);
    for (const key of keys) w.u32(key);
  }));
  const own = chunks.map((chunk, i) => ({ chunk, offset: offsets[i] as number })).filter(({ chunk }) => chunk.track === track.id);
  const stsc = fullBox('stsc', 0, 0, bytesOf((w) => {
    const rows = own.map(({ chunk }, i) => ({ first: i + 1, count: chunk.count })).filter((row, i, all) => i === 0 || all[i - 1]?.count !== row.count);
    w.u32(rows.length);
    for (const { first, count } of rows) w.u32(first).u32(count).u32(1);
  }));
  const stsz = fullBox('stsz', 0, 0, bytesOf((w) => {
    w.u32(0).u32(track.sizes.length);
    for (const size of track.sizes) w.u32(size);
  }));
  const stco = fullBox(large ? 'co64' : 'stco', 0, 0, bytesOf((w) => {
    w.u32(own.length);
    for (const { offset } of own) if (large) w.u64(offset); else w.u32(offset);
  }));
  const stbl = box('stbl', ...[stsd, stts, stss, stsc, stsz, stco].filter((part): part is Uint8Array => part !== null));
  return box('trak', tkhd, ...edts, box('mdia', mdhd, hdlr, box('minf', header, dinf, stbl)));
}

function moov(tracks: readonly IndexTrack[], chunks: readonly Chunk[], offsets: readonly number[], large: boolean): Uint8Array {
  const movieDuration = Math.max(...tracks.map((track) => Math.round((lengthOf(track) * MOVIE_TIMESCALE) / track.timescale)));
  const mvhd = fullBox('mvhd', 0, 0, bytesOf((w) => {
    w.u32(0).u32(0).u32(MOVIE_TIMESCALE).u32(movieDuration);
    w.u32(0x00010000).u16(0x0100).u16(0).u32(0).u32(0);
    for (const value of MATRIX) w.u32(value);
    for (let i = 0; i < 6; i++) w.u32(0);
    w.u32(tracks.length + 1);
  }));
  return box('moov', mvhd, ...tracks.map((track) => trackBox(track, chunks, offsets, large)));
}

/** In which order samples are in the file: pictures and sound by turns, half a second of each, so that neither has to be waited for. */
function interleave(video: readonly EncodedSample[], audio: readonly EncodedSample[]): Chunk[] {
  if (audio.length === 0) return [{ track: 1, from: 0, count: video.length }];
  const out: Chunk[] = [];
  const at = [0, 0];
  const first = video[0]?.timestamp ?? 0;
  for (let until = 500_000; (at[0] as number) < video.length || (at[1] as number) < audio.length; until += 500_000) {
    [video, audio].forEach((samples, index) => {
      const from = at[index] as number;
      let to = from;
      while (to < samples.length && (samples[to] as EncodedSample).timestamp - (index === 0 ? first : 0) < until) to++;
      if (to > from) out.push({ track: index + 1, from, count: to - from });
      at[index] = to;
    });
  }
  return out;
}

/** An MP4 file of one video track, and a sound track if there is one, from their encoded frames in decoding order. */
export function muxMp4(track: VideoTrackInfo, samples: readonly EncodedSample[], audio: AudioTrack | null = null): Uint8Array {
  if (samples.length === 0) throw new Error('There are no frames to write.');
  const brand = track.codec === 'avc' ? 'avc1' : track.codec === 'vp9' ? 'vp09' : 'av01';
  const ftyp = box('ftyp', bytesOf((w) => w.ascii('isom').u32(0x200).ascii('isom').ascii('iso2').ascii(brand).ascii('mp41')));
  const lists = [samples, audio?.samples ?? []];
  const tracks = [videoTrack(track, samples), ...(audio && audio.samples.length > 0 ? [audioTrack(audio)] : [])];
  const chunks = interleave(samples, audio?.samples ?? []);
  const samplesOf = (chunk: Chunk): readonly EncodedSample[] => (lists[chunk.track - 1] as readonly EncodedSample[]).slice(chunk.from, chunk.from + chunk.count);
  const sizes = chunks.map((chunk) => samplesOf(chunk).reduce((sum, sample) => sum + sample.data.length, 0));
  const payload = sizes.reduce((sum, size) => sum + size, 0);
  const offsetsFrom = (start: number): number[] => {
    let next = start;
    return sizes.map((size) => (next += size) - size);
  };
  // The index's size does not depend on the offsets it holds (32 bits unless the file is huge), so it is made twice.
  const large = payload + 8 > 0xffff_ffff;
  const size = moov(tracks, chunks, offsetsFrom(0), large).length;
  const offset = ftyp.length + size + (large ? 16 : 8);
  const wide = large || offset + payload > 0xffff_ffff;
  const index = moov(tracks, chunks, offsetsFrom(offset + (wide && !large ? 4 * chunks.length : 0)), wide);
  const out = new ByteWriter(ftyp.length + index.length + 16 + payload);
  out.bytes(ftyp).bytes(index);
  if (large) out.u32(1).ascii('mdat').u64(payload + 16);
  else out.u32(payload + 8).ascii('mdat');
  for (const chunk of chunks) for (const sample of samplesOf(chunk)) out.bytes(sample.data);
  return out.result();
}

// ------------------------------------------------------------------ reading

export interface Mp4Info {
  /** The sample entry: avc1, vp09, av01, … */
  format: string;
  width: number;
  height: number;
  /** The configuration box's body (avcC, vpcC without its version, av1C), if any. */
  config: Uint8Array | null;
  timescale: number;
  /** Seconds. */
  duration: number;
  samples: { data: Uint8Array; time: number; duration: number; key: boolean }[];
}

/** The sound track of an MP4 file. */
export interface Mp4Sound {
  /** The sample entry: mp4a, Opus, … */
  format: string;
  sampleRate: number;
  channels: number;
  /** Seconds a player skips at the start (the edit list). */
  skip: number;
  samples: Mp4Info['samples'];
}

interface Box {
  type: string;
  start: number;
  body: number;
  end: number;
}

function boxesIn(bytes: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = [];
  let at = from;
  while (at + 8 <= to) {
    let size = readU32(bytes, at);
    const type = readAscii(bytes, at + 4, 4);
    let body = at + 8;
    if (size === 1) {
      size = readU32(bytes, at + 8) * 0x1_0000_0000 + readU32(bytes, at + 12);
      body = at + 16;
    } else if (size === 0) size = to - at;
    if (size < 8 || at + size > to) break;
    out.push({ type, start: at, body, end: at + size });
    at += size;
  }
  return out;
}

function find(bytes: Uint8Array, parent: Box | null, path: readonly string[]): Box | null {
  let current: Box | null = parent;
  for (const type of path) {
    const list = current ? boxesIn(bytes, current.body, current.end) : boxesIn(bytes, 0, bytes.length);
    current = list.find((entry) => entry.type === type) ?? null;
    if (!current) return null;
  }
  return current;
}

/** Reads the first sound track of an MP4 file, or null when it has none. */
export function readMp4Sound(bytes: Uint8Array): Mp4Sound | null {
  const found = readTrack(bytes, 'soun');
  if (!found) return null;
  const { entry, trak, timescale, samples } = found;
  const elst = find(bytes, trak, ['edts', 'elst']);
  return { format: readAscii(bytes, entry.start + 4, 4), channels: readU16(bytes, entry.body + 16), sampleRate: readU32(bytes, entry.body + 24) / 0x10000, skip: elst ? readU32(bytes, elst.body + 12) / timescale : 0, samples };
}

/** Reads the first video track of an MP4 file: its format, size and every frame. Throws when it is not one. */
export function readMp4(bytes: Uint8Array): Mp4Info {
  const found = readTrack(bytes, 'vide');
  if (!found) throw new Error('No video track.');
  const { entry, timescale, duration, samples } = found;
  const inner = boxesIn(bytes, entry.body + 78, entry.end).find((b) => ['avcC', 'hvcC', 'vpcC', 'av1C'].includes(b.type));
  const config = inner ? bytes.slice(inner.type === 'vpcC' ? inner.body + 4 : inner.body, inner.end) : null;
  return { format: readAscii(bytes, entry.start + 4, 4), width: readU16(bytes, entry.body + 24), height: readU16(bytes, entry.body + 26), config, timescale, duration, samples };
}

function readTrack(bytes: Uint8Array, kind: 'vide' | 'soun'): { trak: Box; entry: Box; timescale: number; duration: number; samples: Mp4Info['samples'] } | null {
  const moovBox = find(bytes, null, ['moov']);
  if (!moovBox) throw new Error('No moov box.');
  const traks = boxesIn(bytes, moovBox.body, moovBox.end).filter((entry) => entry.type === 'trak');
  for (const trak of traks) {
    const hdlr = find(bytes, trak, ['mdia', 'hdlr']);
    if (!hdlr || readAscii(bytes, hdlr.body + 8, 4) !== kind) continue;
    const mdhd = find(bytes, trak, ['mdia', 'mdhd']) as Box;
    const version = bytes[mdhd.body] ?? 0;
    const timescale = version === 1 ? readU32(bytes, mdhd.body + 20) : readU32(bytes, mdhd.body + 12);
    const stbl = find(bytes, trak, ['mdia', 'minf', 'stbl']);
    if (!stbl) throw new Error('No sample table.');
    const child = (type: string): Box | null => find(bytes, stbl, [type]);
    const stsd = child('stsd') as Box;
    const entry = boxesIn(bytes, stsd.body + 8, stsd.end)[0] as Box;
    const sizes: number[] = [];
    const stsz = child('stsz') as Box;
    const fixed = readU32(bytes, stsz.body + 4);
    const count = readU32(bytes, stsz.body + 8);
    for (let i = 0; i < count; i++) sizes.push(fixed || readU32(bytes, stsz.body + 12 + i * 4));
    const offsets: number[] = [];
    const stco = child('stco');
    const co64 = child('co64');
    if (stco) for (let i = 0, n = readU32(bytes, stco.body + 4); i < n; i++) offsets.push(readU32(bytes, stco.body + 8 + i * 4));
    else if (co64) for (let i = 0, n = readU32(bytes, co64.body + 4); i < n; i++) offsets.push(readU32(bytes, co64.body + 8 + i * 8) * 0x1_0000_0000 + readU32(bytes, co64.body + 12 + i * 8));
    const stsc = child('stsc') as Box;
    const chunkRuns: { first: number; per: number }[] = [];
    for (let i = 0, n = readU32(bytes, stsc.body + 4); i < n; i++) chunkRuns.push({ first: readU32(bytes, stsc.body + 8 + i * 12), per: readU32(bytes, stsc.body + 12 + i * 12) });
    const durations: number[] = [];
    const stts = child('stts') as Box;
    for (let i = 0, n = readU32(bytes, stts.body + 4); i < n; i++) {
      const runCount = readU32(bytes, stts.body + 8 + i * 8);
      const delta = readU32(bytes, stts.body + 12 + i * 8);
      for (let k = 0; k < runCount; k++) durations.push(delta);
    }
    const stss = child('stss');
    const keys = new Set<number>();
    if (stss) for (let i = 0, n = readU32(bytes, stss.body + 4); i < n; i++) keys.add(readU32(bytes, stss.body + 8 + i * 4) - 1);
    const samples: Mp4Info['samples'] = [];
    let sample = 0;
    let time = 0;
    for (let chunk = 0; chunk < offsets.length && sample < count; chunk++) {
      let run = chunkRuns[0];
      for (const candidate of chunkRuns) if (candidate.first - 1 <= chunk) run = candidate;
      let at = offsets[chunk] as number;
      for (let k = 0; k < (run?.per ?? 0) && sample < count; k++, sample++) {
        const size = sizes[sample] as number;
        const duration = durations[sample] ?? 0;
        samples.push({ data: bytes.subarray(at, at + size), time: time / timescale, duration: duration / timescale, key: stss ? keys.has(sample) : true });
        time += duration;
        at += size;
      }
    }
    return { trak, entry, timescale, duration: time / timescale, samples };
  }
  return null;
}
