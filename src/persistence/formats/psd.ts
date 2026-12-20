import { encodePng, sha256Hex } from '../../core';
import { FormatImportError, readPsdDesign, writePsdDocument, type ImportedDesign, type PsdDocument, type PsdLayer, type PsdPixels, type PsdWriteEnvironment } from '../../core/formats';
import type { Document, NodeId } from '../../core';
import { deflateZlib } from '../compression';

/**
 * Photoshop files through `ag-psd` (MIT, by Agamnentzar), loaded only when a
 * PSD is read or written. Reading uses its raw mode and decodes each layer's
 * pixels only after checking its size, as the library advises for files
 * from elsewhere.
 */

/** The largest canvas read (30,000 pixels a side, Photoshop's own limit for .psd). */
export const MAX_PSD_SIDE = 30000;
/** The most bytes of decoded pixels a file may come to. */
export const MAX_PSD_DECODED = 1.5 * 2 ** 30;

type AgPsd = typeof import('ag-psd');
let loading: Promise<AgPsd> | null = null;
const loadAgPsd = (): Promise<AgPsd> => {
  loading ??= import('ag-psd').then((ag) => {
    // Pixels are read as plain RGBA arrays: no canvas is needed (Node has none; a browser's would premultiply alpha).
    if (typeof document === 'undefined') {
      ag.initializeCanvas(
        () => {
          throw new Error('No canvas here.');
        },
        (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4), colorSpace: 'srgb' }) as ImageData,
      );
    }
    return ag;
  });
  loading.catch(() => {
    loading = null;
  });
  return loading;
};

export async function readPsdBytes(bytes: Uint8Array, name: string): Promise<ImportedDesign> {
  const ag = await loadAgPsd();
  let psd: PsdDocument;
  try {
    psd = ag.readPsd(bytes, { useRawData: true, useRawThumbnail: true, skipThumbnail: true, skipCompositeImageData: true, skipLinkedFilesData: true, totalMemoryLimit: 512 * 2 ** 20 }) as unknown as PsdDocument;
  } catch (error) {
    throw new FormatImportError(`This Photoshop file could not be read. ${error instanceof Error ? error.message : ''}`.trim());
  }
  if (psd.width > MAX_PSD_SIDE || psd.height > MAX_PSD_SIDE) throw new FormatImportError(`This Photoshop file is ${psd.width} × ${psd.height} pixels, more than the ${MAX_PSD_SIDE} a side that is read.`);
  let decoded = 0;
  const budget = (w: number, h: number): boolean => {
    decoded += w * h * 4 * Math.max(1, (psd.bitsPerChannel ?? 8) / 8);
    return w > 0 && h > 0 && w <= MAX_PSD_SIDE * 2 && h <= MAX_PSD_SIDE * 2 && decoded <= MAX_PSD_DECODED;
  };
  return readPsdDesign(
    psd,
    {
      pixels(layer: PsdLayer): PsdPixels | null {
        const w = (layer.right ?? 0) - (layer.left ?? 0);
        const h = (layer.bottom ?? 0) - (layer.top ?? 0);
        if (!budget(w, h)) return null;
        try {
          return (ag.getLayerImageData(layer as never) as PsdPixels | undefined) ?? null;
        } catch {
          return null;
        }
      },
      maskPixels(layer: PsdLayer): PsdPixels | null {
        const mask = layer.mask;
        if (!mask) return null;
        const w = (mask.right ?? 0) - (mask.left ?? 0);
        const h = (mask.bottom ?? 0) - (mask.top ?? 0);
        if (!budget(w, h)) return null;
        try {
          return (ag.getLayerMaskImageData(layer as never) as PsdPixels | undefined) ?? null;
        } catch {
          return null;
        }
      },
      encodePng: (width, height, rgba) => encodePng(width, height, rgba, deflateZlib),
      hash: (b) => sha256Hex(b),
    },
    name,
  );
}

/** A frame as PSD bytes, its layers drawn by `rasterize`. */
export async function writePsdBytes(doc: Document, frameId: NodeId, env: PsdWriteEnvironment, scale = 1): Promise<{ bytes: Uint8Array; warnings: string[] }> {
  const ag = await loadAgPsd();
  const out = await writePsdDocument(doc, frameId, env, { scale });
  const bytes = ag.writePsdUint8Array(out.psd as never, { generateThumbnail: false, noBackground: true });
  return { bytes, warnings: out.warnings };
}
