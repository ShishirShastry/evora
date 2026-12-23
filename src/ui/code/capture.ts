import { base64ToBytes, CODE_SANDBOX, codeDocument, type LayerCode } from '../../core';
import type { CodeProps } from './CodeFrames';
import { scriptFor } from '../../engine/code/reactRuntime';
import { CODE_MESSAGE, codeHelper } from './helper';

/**
 * The picture of a code layer: its code is run once in a frame of its own
 * that nobody sees, which draws itself and sends the picture. What it sends
 * could be anything, so only a PNG of the size asked for is taken.
 */

const PREFIX = 'data:image/png;base64,';
const MOST_PIXELS = 16_000_000;
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The bytes of a PNG of exactly this size from a data address, or null. */
export function pictureBytes(data: unknown, width: number, height: number): Uint8Array | null {
  // A PNG is hardly ever larger than its pixels; base64 is a third longer.
  if (typeof data !== 'string' || !data.startsWith(PREFIX) || data.length > width * height * 6 + 10_000) return null;
  const bytes = base64ToBytes(data.slice(PREFIX.length));
  if (!bytes || bytes.length < 33 || PNG.some((byte, index) => bytes[index] !== byte)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return view.getUint32(16) === width && view.getUint32(20) === height ? bytes : null;
}

/** Runs the code and draws it. Null when it did not work (an endless loop, a browser that cannot). */
export async function captureCode(code: LayerCode, size: { width: number; height: number }, options: { delay?: number; timeout?: number; props?: CodeProps } = {}): Promise<Uint8Array | null> {
  const script = await scriptFor(code).catch(() => null);
  if (script === null) return null;
  const width = Math.max(1, Math.round(size.width));
  const height = Math.max(1, Math.round(size.height));
  const scale = Math.min(2, Math.sqrt(MOST_PIXELS / (width * height)));
  return new Promise((resolve) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', CODE_SANDBOX);
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    // In the window, or the browser would not draw it.
    frame.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none;z-index:-1`;
    const finish = (bytes: Uint8Array | null): void => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      frame.remove();
      resolve(bytes);
    };
    const onMessage = (event: MessageEvent): void => {
      if (event.source !== frame.contentWindow || !event.source) return;
      const message = event.data as { tag?: unknown; type?: unknown; data?: unknown } | null;
      if (message?.tag === CODE_MESSAGE && message.type === 'picture') finish(pictureBytes(message.data, Math.round(width * scale), Math.round(height * scale)));
    };
    const timer = setTimeout(() => finish(null), options.timeout ?? 8000);
    window.addEventListener('message', onMessage);
    frame.srcdoc = codeDocument(code, codeHelper({ width, height, scale, delay: options.delay ?? 400 }), script === undefined ? undefined : { script, props: options.props ?? {} });
    document.body.appendChild(frame);
  });
}
