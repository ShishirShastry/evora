import type { ImagePaint, NodeId } from '../../core/document/schema';

/** A decoded image ready to be drawn, with its natural size. */
export interface DecodedImage {
  image: CanvasImageSource;
  width: number;
  height: number;
  /** A picture that changes from frame to frame (a playing video): never cached as adjusted. */
  live?: boolean;
}

/** What the renderer asks for images through. Returns null while an image is loading or if it is missing. */
export interface ImageSource {
  get(hash: string): DecodedImage | null;
  /**
   * Optional: what an image paint shows at this moment, when that is not its
   * still (a playing video, a frame of an animated GIF); null for the still.
   * `nodeId` is the layer painted: each layer plays on its own. The
   * prototype viewer and the editing canvas give this
   * (`src/engine/media/playback.ts`).
   */
  frame?(paint: ImagePaint, nodeId?: NodeId): DecodedImage | null;
  /** Optional: the image once it has loaded, or null when it cannot be shown; for what is drawn once and cannot be drawn again when it arrives. */
  whenLoaded?(hash: string): Promise<DecodedImage | null>;
}

export interface AssetBytes {
  mimeType: string;
  bytes: ArrayBuffer;
}

export type AssetLoader = (hash: string) => Promise<AssetBytes | null>;
export type ImageDecoder = (asset: AssetBytes) => Promise<DecodedImage>;

/** Decodes image bytes with the browser's own decoders, which also handle SVG. */
export const decodeWithBrowser: ImageDecoder = async (asset) => {
  const url = URL.createObjectURL(new Blob([asset.bytes], { type: asset.mimeType }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    // An SVG without a size of its own reports none; give it a usable one.
    return { image, width: image.naturalWidth || 100, height: image.naturalHeight || 100 };
  } finally {
    URL.revokeObjectURL(url);
  }
};

type Entry = { status: 'loading' } | { status: 'ready'; decoded: DecodedImage } | { status: 'missing' };

/**
 * Decoded images by asset hash. The renderer asks synchronously; an image
 * that is not decoded yet is fetched from storage in the background and the
 * listeners are told when it arrives, so the canvas can repaint with it.
 */
export class ImageCache implements ImageSource {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<() => void>();

  constructor(
    /** Reads an asset's bytes (also used by the canvas for video files and GIFs). */
    readonly load: AssetLoader,
    private readonly decode: ImageDecoder = decodeWithBrowser,
  ) {}

  get(hash: string): DecodedImage | null {
    const entry = this.entries.get(hash);
    if (!entry) {
      this.entries.set(hash, { status: 'loading' });
      void this.fetch(hash);
      return null;
    }
    return entry.status === 'ready' ? entry.decoded : null;
  }

  /** True once it is known that the image cannot be shown: its bytes are gone or cannot be decoded. */
  isMissing(hash: string): boolean {
    return this.entries.get(hash)?.status === 'missing';
  }

  whenLoaded(hash: string): Promise<DecodedImage | null> {
    return new Promise((resolve) => {
      const settle = (): boolean => {
        const decoded = this.get(hash);
        if (!decoded && !this.isMissing(hash)) return false;
        resolve(decoded);
        return true;
      };
      if (settle()) return;
      const stop = this.onChange(() => {
        if (settle()) stop();
      });
    });
  }

  /** Decodes freshly imported bytes and keeps the result. Rejects if they are not an image. */
  async put(hash: string, asset: AssetBytes): Promise<DecodedImage> {
    const existing = this.entries.get(hash);
    if (existing?.status === 'ready') return existing.decoded;
    const decoded = await this.decode(asset);
    this.entries.set(hash, { status: 'ready', decoded });
    this.notify();
    return decoded;
  }

  /** Calls `listener` whenever an image becomes available or is found to be missing. Returns how to stop. */
  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async fetch(hash: string): Promise<void> {
    try {
      const asset = await this.load(hash);
      // `put` may have supplied the image while storage was being read.
      if (this.entries.get(hash)?.status === 'ready') return;
      this.entries.set(hash, asset ? { status: 'ready', decoded: await this.decode(asset) } : { status: 'missing' });
    } catch {
      this.entries.set(hash, { status: 'missing' });
    }
    this.notify();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}
