import { decodeGif, isGif } from './gif';

/** The frames of an animated picture, ready to draw, each with how long it shows (ms). */
export interface AnimatedFrames {
  width: number;
  height: number;
  frames: { image: CanvasImageSource; delay: number }[];
}

type Canvas = HTMLCanvasElement | OffscreenCanvas;

function newCanvas(width: number, height: number): Canvas | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(width, height);
  if (typeof document !== 'undefined') return Object.assign(document.createElement('canvas'), { width, height });
  return null;
}

/** WebCodecs' ImageDecoder, as far as it is used here (not in every browser, nor in Node). */
interface ImageDecoderLike {
  tracks: { ready: Promise<void>; selectedTrack: { frameCount: number } | null };
  decode(options: { frameIndex: number }): Promise<{ image: { duration: number | null; displayWidth: number; displayHeight: number; close(): void } & CanvasImageSource }>;
  close(): void;
}
type ImageDecoderClass = new (init: { data: ArrayBuffer | Uint8Array; type: string }) => ImageDecoderLike;

/** With the browser's ImageDecoder: every frame as an ImageBitmap. Null where there is none, or it fails. */
async function withImageDecoder(bytes: Uint8Array): Promise<AnimatedFrames | null> {
  const Decoder = (globalThis as { ImageDecoder?: ImageDecoderClass }).ImageDecoder;
  if (!Decoder || typeof createImageBitmap === 'undefined') return null;
  let decoder: ImageDecoderLike | null = null;
  try {
    decoder = new Decoder({ data: bytes, type: 'image/gif' });
    await decoder.tracks.ready;
    const count = decoder.tracks.selectedTrack?.frameCount ?? 0;
    const frames: AnimatedFrames['frames'] = [];
    let width = 0;
    let height = 0;
    for (let i = 0; i < count; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      width = image.displayWidth;
      height = image.displayHeight;
      // Duration is in microseconds; browsers show very short frames for 100 ms.
      const ms = (image.duration ?? 0) / 1000;
      frames.push({ image: await createImageBitmap(image as unknown as ImageBitmapSource), delay: ms < 20 ? 100 : ms });
      image.close();
    }
    return { width, height, frames };
  } catch {
    return null;
  } finally {
    decoder?.close();
  }
}

/** With the decoder of this application: every frame drawn into a canvas of its own. */
export function withGifDecoder(bytes: Uint8Array, makeCanvas: (w: number, h: number) => Canvas | null = newCanvas): AnimatedFrames | null {
  const gif = decodeGif(bytes);
  const frames: AnimatedFrames['frames'] = [];
  for (const frame of gif.frames) {
    const canvas = makeCanvas(gif.width, gif.height);
    const ctx = canvas?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
    if (!canvas || !ctx) return null;
    const data = ctx.createImageData(gif.width, gif.height);
    data.data.set(frame.rgba);
    ctx.putImageData(data, 0, 0);
    frames.push({ image: canvas, delay: frame.delay });
  }
  return { width: gif.width, height: gif.height, frames };
}

/**
 * The frames of an animated GIF: by the browser's ImageDecoder where there
 * is one, by the decoder here otherwise. Null for a GIF of one frame (a
 * still, drawn as any image) or bytes that are not a GIF.
 */
export async function decodeAnimatedGif(bytes: ArrayBuffer | Uint8Array): Promise<AnimatedFrames | null> {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (!isGif(view)) return null;
  let frames = await withImageDecoder(view);
  if (!frames) {
    try {
      frames = withGifDecoder(view);
    } catch {
      return null;
    }
  }
  return frames && frames.frames.length > 1 ? frames : null;
}
