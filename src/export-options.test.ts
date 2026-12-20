import { describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createDocument,
  EXPORT_EXTENSIONS,
  EXPORT_MIME_TYPES,
  exportFileName,
  getPages,
  isPictureFormat,
  newExportSetting,
  repairDocument,
  solidPaint,
  type Document,
  type ExportSetting,
  type LayerNode,
  type LayerPatch,
  type NodeId,
} from './core';
import { exportAreaFor, exportOne, type ExportEnvironment } from './engine/export/export';
import { formatBytes } from './ui/panels/exportPreview';

/** Export options beyond the format and size: overlapping layers, absolute bounds, colour profile, resampling, WebP and AVIF. */

const env: ExportEnvironment = {
  measurer: approximateMeasurer,
  createCanvas: () => {
    throw new Error('no canvas');
  },
  encode: async () => new Uint8Array(),
  loadAsset: async () => null,
};

function scene(): { doc: Document; card: NodeId; overlap: NodeId } {
  let doc = createDocument('Options');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const card = addLayer(doc, 'RECTANGLE', pageId, { name: 'Card', x: 0, y: 0, width: 100, height: 50, fills: [solidPaint({ r: 1, g: 0, b: 0 })], effects: [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0 }, opacity: 0.5, offsetX: 0, offsetY: 10, blur: 10, spread: 0, visible: true }] } as LayerPatch);
  doc = card.doc;
  const overlap = addLayer(doc, 'ELLIPSE', pageId, { name: 'Over', x: 20, y: 10, width: 20, height: 20, fills: [solidPaint({ r: 0, g: 0, b: 1 })] } as LayerPatch);
  return { doc: overlap.doc, card: card.id, overlap: overlap.id };
}

describe('export options', () => {
  it('keeps the optional options through validation, and only when set', () => {
    const setting: ExportSetting = newExportSetting({ format: 'WEBP', contentsOnly: false, useAbsoluteBounds: true, colorProfile: 'DISPLAY_P3', resampling: 'BASIC' });
    const { doc, card } = scene();
    const withSetting = { ...doc, nodes: { ...doc.nodes, [card]: { ...(doc.nodes[card] as LayerNode), exportSettings: [setting, newExportSetting({ format: 'AVIF' })] } } };
    const repaired = repairDocument(JSON.parse(JSON.stringify(withSetting))).doc as Document;
    const [first, second] = (repaired.nodes[card] as LayerNode).exportSettings;
    expect(first).toEqual(setting);
    expect(second?.format).toBe('AVIF');
    expect(Object.keys(second as object)).not.toContain('contentsOnly');
  });

  it('names WebP and AVIF files and knows them as pictures', () => {
    expect(EXPORT_EXTENSIONS.WEBP).toBe('webp');
    expect(EXPORT_MIME_TYPES.AVIF).toBe('image/avif');
    expect(exportFileName('Hero', { suffix: '@2x', format: 'WEBP' })).toBe('Hero@2x.webp');
    expect(isPictureFormat('AVIF')).toBe(true);
    expect(isPictureFormat('SVG')).toBe(false);
  });

  it('uses the layer’s own box with absolute bounds, and its shadow otherwise', () => {
    const { doc, card } = scene();
    const painted = exportAreaFor(doc, card, {});
    const own = exportAreaFor(doc, card, { useAbsoluteBounds: true });
    expect(own?.bounds).toEqual({ x: 0, y: 0, width: 100, height: 50 });
    expect(painted!.bounds.height).toBeGreaterThan(50);
  });

  it('draws what overlaps when “Ignore overlapping layers” is off', async () => {
    const { doc, card } = scene();
    const only = await exportOne(doc, { nodeId: card, fileName: 'a.svg', setting: newExportSetting({ format: 'SVG', useAbsoluteBounds: true }) }, env);
    const all = await exportOne(doc, { nodeId: card, fileName: 'b.svg', setting: newExportSetting({ format: 'SVG', useAbsoluteBounds: true, contentsOnly: false }) }, env);
    const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
    expect(text(only.file.bytes)).not.toContain('#0000ff');
    expect(text(all.file.bytes)).toContain('#0000ff');
    expect(all.file.width).toBe(100);
  });

  it('formats sizes for the preview', () => {
    expect(formatBytes(812)).toBe('812 B');
    expect(formatBytes(14540)).toBe('14.2 KB');
    expect(formatBytes(3.1 * 1024 * 1024)).toBe('3.1 MB');
  });
});
