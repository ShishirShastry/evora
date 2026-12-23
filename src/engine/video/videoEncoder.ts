import { muxMp4 } from './mp4';
import { codecKindOf, type AudioTrack, type EncodedSample, type VideoTrackInfo } from './track';
import { muxWebm } from './webm';

/**
 * Encoding video frames with WebCodecs (`VideoEncoder`, in browsers and in
 * the desktop app's Chromium) and writing them into an MP4 or WebM file
 * with the writers here. MP4 prefers H.264 and falls back to VP9 or AV1 in
 * MP4; WebM uses VP9, VP8 or AV1.
 */

export type VideoFormat = 'MP4' | 'WEBM';
export type VideoQuality = 'NORMAL' | 'HIGH';

export function canEncodeVideo(): boolean {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

/** The H.264 level that fits a size (macroblocks per frame and per second), as a codec string's last two hex digits. */
function avcLevel(width: number, height: number, fps: number): string {
  const blocks = Math.ceil(width / 16) * Math.ceil(height / 16);
  const rate = blocks * fps;
  const levels: [number, number, number][] = [
    [31, 3600, 108000],
    [40, 8192, 245760],
    [42, 8704, 522240],
    [50, 22080, 589824],
    [51, 36864, 983040],
    [52, 36864, 2073600],
    [60, 139264, 4177920],
  ];
  const found = levels.find(([, frame, second]) => blocks <= frame && rate <= second) ?? levels[levels.length - 1];
  return (found as [number, number, number])[0].toString(16).padStart(2, '0');
}

/** Codec strings to try for a format, best first. */
export function codecCandidates(format: VideoFormat, width: number, height: number, fps: number): string[] {
  const level = avcLevel(width, height, fps);
  const vp9 = ['vp09.00.40.08', 'vp09.00.51.08'];
  const av1 = ['av01.0.08M.08', 'av01.0.12M.08'];
  return format === 'MP4' ? [`avc1.6400${level}`, `avc1.4d00${level}`, `avc1.4200${level}`, ...vp9, ...av1] : [...vp9, 'vp8', ...av1];
}

export function bitrateFor(width: number, height: number, fps: number, quality: VideoQuality): number {
  const bitsPerPixel = quality === 'HIGH' ? 0.2 : 0.1;
  return Math.round(Math.min(40_000_000, Math.max(400_000, width * height * fps * bitsPerPixel)));
}

/** The first configuration this browser can encode, or null. */
export async function chooseConfig(format: VideoFormat, width: number, height: number, fps: number, quality: VideoQuality): Promise<VideoEncoderConfig | null> {
  if (!canEncodeVideo()) return null;
  for (const codec of codecCandidates(format, width, height, fps)) {
    const config: VideoEncoderConfig = { codec, width, height, framerate: fps, bitrate: bitrateFor(width, height, fps, quality), latencyMode: 'quality' };
    if (codec.startsWith('avc1')) (config as VideoEncoderConfig & { avc?: { format: 'avc' | 'annexb' } }).avc = { format: 'avc' };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) return config;
    } catch {
      // Not this one.
    }
  }
  return null;
}

/** Feeds canvases to a VideoEncoder and writes the file at the end. */
export class VideoFileWriter {
  private readonly samples: EncodedSample[] = [];
  private description: Uint8Array | undefined;
  private failure: Error | null = null;
  private readonly encoder: VideoEncoder;

  private constructor(
    private readonly format: VideoFormat,
    private readonly config: VideoEncoderConfig,
    private readonly fps: number,
  ) {
    this.encoder = new VideoEncoder({
      output: (chunk, metadata) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        const description = metadata?.decoderConfig?.description;
        if (description && !this.description) this.description = description instanceof ArrayBuffer ? new Uint8Array(description.slice(0)) : new Uint8Array((description as ArrayBufferView).buffer.slice((description as ArrayBufferView).byteOffset, (description as ArrayBufferView).byteOffset + (description as ArrayBufferView).byteLength));
        this.samples.push({ data, timestamp: chunk.timestamp, duration: chunk.duration ?? Math.round(1e6 / this.fps), key: chunk.type === 'key' });
      },
      error: (error) => {
        this.failure = error instanceof Error ? error : new Error(String(error));
      },
    });
    this.encoder.configure(config);
  }

  static async create(format: VideoFormat, width: number, height: number, fps: number, quality: VideoQuality): Promise<VideoFileWriter> {
    const config = await chooseConfig(format, width, height, fps, quality);
    if (!config) throw new Error(`This browser cannot encode ${format === 'MP4' ? 'MP4' : 'WebM'} video at ${width} × ${height}. Try GIF, the other format or a smaller size.`);
    return new VideoFileWriter(format, config, fps);
  }

  get codec(): string {
    return this.config.codec;
  }

  /** Encodes a picture shown from frame `index`; a key frame every two seconds. */
  async addFrame(source: CanvasImageSource, index: number): Promise<void> {
    if (this.failure) throw this.failure;
    // Waits while the encoder has a backlog, so frames do not pile up in memory.
    while (this.encoder.encodeQueueSize > 4) await new Promise((resolve) => setTimeout(resolve, 2));
    const duration = Math.round(1e6 / this.fps);
    const frame = new VideoFrame(source as HTMLCanvasElement, { timestamp: Math.round((index * 1e6) / this.fps), duration });
    try {
      this.encoder.encode(frame, { keyFrame: index % Math.max(1, Math.round(this.fps * 2)) === 0 });
    } finally {
      frame.close();
    }
  }

  /** The file, with the sound beside the pictures if there is any. */
  async finish(audio: AudioTrack | null = null): Promise<Uint8Array> {
    await this.encoder.flush();
    if (this.failure) throw this.failure;
    this.encoder.close();
    const kind = codecKindOf(this.config.codec);
    if (!kind) throw new Error(`Unknown codec ${this.config.codec}.`);
    const track: VideoTrackInfo = { codec: kind, codecString: this.config.codec, width: this.config.width, height: this.config.height, description: this.description };
    // In the order the encoder gave them: decoding order.
    return this.format === 'MP4' ? muxMp4(track, this.samples, audio) : muxWebm(track, this.samples, this.fps, audio);
  }

  close(): void {
    if (this.encoder.state !== 'closed') this.encoder.close();
  }
}
