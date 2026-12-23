import { describe, expect, it } from 'vitest';
import { approximateMeasurer, createDocument, getPages, isLayer, PdfImportError, placePdf, rasterizeTile, type Document, type ImportedLayer, type LayerNode } from './core';
import { diskFileKind } from './persistence/desktopContract';
import { openDiskFile } from './persistence/desktop';
import { openFile } from './persistence/files';
import { loadPdfJs, PdfPasswordError, readPdfBytes } from './persistence/pdf';
import { MemoryStorage } from './persistence/storage';

const { readFileSync } = (await import('node:fs' as string)) as { readFileSync(path: string, encoding: 'utf8'): string };

/**
 * PDF import, the rest: soft masks, blend modes, tiling patterns, form-field
 * appearances, password-protected files, and the desktop app's Open.
 */

function pdfFile(objects: (string | Uint8Array)[]): Uint8Array {
  const parts: Uint8Array[] = [];
  const encoder = new TextEncoder();
  let length = 0;
  const push = (part: string | Uint8Array): void => {
    const bytes = typeof part === 'string' ? encoder.encode(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  push('%PDF-1.7\n');
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(length);
    push(`${index + 1} 0 obj\n`);
    push(object);
    push('\nendobj\n');
  });
  const xref = length;
  push(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
  push(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const stream = (dict: string, content: string): string => `<< ${dict} /Length ${content.length} >>\nstream\n${content}\nendstream`;
const flat = (layers: readonly ImportedLayer[]): ImportedLayer[] => layers.flatMap((layer) => [layer, ...flat(layer.children)]);
const onePage = (content: string, resources: string, extra: string[] = [], catalog = '', page = ''): Uint8Array =>
  pdfFile([`<< /Type /Catalog /Pages 2 0 R ${catalog} >>`, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>', `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R /Resources << ${resources} >> ${page} >>`, stream('', content), ...extra]);

/** A 100 × 100 page protected with the user password "secret" (AES-128, made with qpdf): a red 30 × 20 box. */
const PROTECTED = Uint8Array.from(atob('JVBERi0xLjcKJb/3ov4KMSAwIG9iago8PCAvUGFnZXMgMiAwIFIgL1R5cGUgL0NhdGFsb2cgPj4KZW5kb2JqCjIgMCBvYmoKPDwgL0NvdW50IDEgL0tpZHMgWyAzIDAgUiBdIC9UeXBlIC9QYWdlcyA+PgplbmRvYmoKMyAwIG9iago8PCAvQ29udGVudHMgNCAwIFIgL01lZGlhQm94IFsgMCAwIDEwMCAxMDAgXSAvUGFyZW50IDIgMCBSIC9UeXBlIC9QYWdlID4+CmVuZG9iago0IDAgb2JqCjw8IC9MZW5ndGggNDggL0ZpbHRlciAvRmxhdGVEZWNvZGUgPj4Kc3RyZWFtCn8obeXgBaPKZGhp3A4K5WR1AuYpKM+CBLjaMRy6rvl/XwZXswEZAJaHD/AZJvr0dGVuZHN0cmVhbQplbmRvYmoKNSAwIG9iago8PCAvQ0YgPDwgL1N0ZENGIDw8IC9BdXRoRXZlbnQgL0RvY09wZW4gL0NGTSAvQUVTVjIgL0xlbmd0aCAxNiA+PiA+PiAvRmlsdGVyIC9TdGFuZGFyZCAvTGVuZ3RoIDEyOCAvTyA8OTU0NzdjYzBlZjc4ZDNlNWNkNTlhZDE0ZWZlZmM1ZmNkMzcxZTk5ZmY1NjA5NzQyOGE1ODQ2ODNlODUwZDU4NT4gL1AgLTQgL1IgNCAvU3RtRiAvU3RkQ0YgL1N0ckYgL1N0ZENGIC9VIDxmYWJjODk3MWU3NjUzOGVjYjZiNmMxNTYyZjRhMGM0YjAxMjI0NTZhOTFiYWU1MTM0MjczYTZkYjEzNGM4N2M0PiAvViA0ID4+CmVuZG9iagp4cmVmCjAgNgowMDAwMDAwMDAwIDY1NTM1IGYgCjAwMDAwMDAwMTUgMDAwMDAgbiAKMDAwMDAwMDA2NCAwMDAwMCBuIAowMDAwMDAwMTIzIDAwMDAwIG4gCjAwMDAwMDAyMTIgMDAwMDAgbiAKMDAwMDAwMDMzMCAwMDAwMCBuIAp0cmFpbGVyIDw8IC9Sb290IDEgMCBSIC9TaXplIDYgL0lEIFs8NDNhMGRkOTQ4ZjBjNmRjNjg0OTk5MGY4YzI3MDI1YjM+PDQzYTBkZDk0OGYwYzZkYzY4NDk5OTBmOGMyNzAyNWIzPl0gL0VuY3J5cHQgNSAwIFIgPj4Kc3RhcnR4cmVmCjYyOQolJUVPRgo='), (c) => c.charCodeAt(0));

describe('soft masks and blend modes', () => {
  it('makes a soft mask a mask layer grouped with what it fades, and blend modes the layers’ own', async () => {
    const bytes = onePage(
      '/GS1 gs 1 0 0 rg 10 10 80 80 re f /GS0 gs 0 0 1 rg 0 0 20 20 re f',
      '/ExtGState << /GS1 5 0 R /GS0 6 0 R >>',
      [
        '<< /Type /ExtGState /SMask << /Type /Mask /S /Luminosity /G 7 0 R >> /BM /Multiply >>',
        '<< /Type /ExtGState /SMask /None /BM /Normal >>',
        stream('/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Group << /S /Transparency /CS /DeviceRGB >>', '1 1 1 rg 20 20 40 40 re f'),
      ],
    );
    const imported = await readPdfBytes(bytes, approximateMeasurer);
    const [group, after] = imported.pages[0]!.layers;
    expect(group?.type).toBe('GROUP');
    const [mask, faded] = group!.children;
    expect(mask?.props).toMatchObject({ isMask: true, maskType: 'LUMINANCE', x: 20, y: 40, width: 40, height: 40 });
    expect(faded?.props).toMatchObject({ x: 10, y: 10, width: 80, height: 80, blendMode: 'MULTIPLY', fills: [{ color: { r: 1, g: 0, b: 0 } }] });
    expect(after?.props).toMatchObject({ x: 0, y: 80, width: 20 });
    expect(after?.props.blendMode).toBeUndefined();
    expect(imported.warnings.join('\n')).not.toMatch(/Soft masks|Blend modes/);

    // Placed: a group with a mask at its bottom, the faded layer multiplying.
    const doc = createDocument('Masked');
    const pageId = getPages(doc)[0]!.id;
    const placed = placePdf(doc, pageId, imported, 'Masked', { x: 0, y: 0 });
    const layers = Object.values(placed.doc.nodes).filter((n): n is LayerNode => isLayer(n));
    expect(layers.find((l) => l.isMask)).toMatchObject({ type: 'RECTANGLE', maskType: 'LUMINANCE' });
    expect(layers.find((l) => l.blendMode === 'MULTIPLY')?.parentId).toBe(layers.find((l) => l.isMask)?.parentId);
  });
});

describe('tiling patterns', () => {
  it('fills with a picture of the cell, tiled at the cell’s size', async () => {
    const bytes = onePage('/Pattern cs /P1 scn 0 0 100 100 re f', '/Pattern << /P1 5 0 R >>', [stream('/PatternType 1 /PaintType 1 /TilingType 1 /BBox [0 0 10 10] /XStep 10 /YStep 10 /Resources << >>', '1 0 0 rg 0 0 5 10 re f')]);
    const imported = await readPdfBytes(bytes, approximateMeasurer);
    const filled = flat(imported.pages[0]!.layers).find((l) => l.props.fills?.[0]?.type === 'IMAGE');
    const paint = filled?.props.fills?.[0] as { scaleMode: string; tileScale: number; imageHash: string };
    expect(paint).toMatchObject({ scaleMode: 'TILE', tileScale: 0.5 });
    expect(imported.images[paint.imageHash]).toMatchObject({ width: 20, height: 20 });
    expect(imported.warnings.join('\n')).not.toMatch(/grey/);
  });

  it('draws a cell’s fills and strokes, wraps what crosses its edge, and paints an uncoloured pattern in its colour', async () => {
    const { OPS } = await loadPdfJs();
    const ir = {
      fnArray: [OPS.setFillRGBColor, OPS.constructPath, OPS.setLineWidth, OPS.constructPath],
      argsArray: [['#ff0000'], [OPS.fill, [new Float32Array([0, 0, 0, 1, 5, 0, 1, 5, 10, 1, 0, 10, 4])], null], [2], [OPS.stroke, [new Float32Array([0, 0, 8, 1, 12, 8])], null]],
    };
    const tile = rasterizeTile(ir, { ops: OPS, matrix: [1, 0, 0, 1, 0, 0], base: [1, 0, 0, -1, 0, 100], xstep: 10, ystep: 10, paintType: 1, color: null })!;
    expect([tile.width, tile.height]).toEqual([20, 20]);
    const px = (x: number, y: number): number[] => [...tile.rgba.subarray((y * 20 + x) * 4, (y * 20 + x) * 4 + 4)];
    expect(px(2, 15)).toEqual([255, 0, 0, 255]);
    expect(px(15, 15)).toEqual([0, 0, 0, 0]);
    // The stroke along y = 8 (picture row 4), black: from x 0 to 12, wrapped, so the whole row.
    expect(px(15, 4)).toEqual([0, 0, 0, 255]);
    expect(tile.average.opacity).toBeGreaterThan(0.5);
    const green = rasterizeTile({ fnArray: [OPS.setFillRGBColor, OPS.constructPath], argsArray: [['#ff0000'], [OPS.fill, [new Float32Array([0, 0, 0, 1, 10, 0, 1, 10, 10, 1, 0, 10, 4])], null]] }, { ops: OPS, matrix: [1, 0, 0, 1, 0, 0], base: [1, 0, 0, 1, 0, 0], xstep: 10, ystep: 10, paintType: 2, color: { r: 0, g: 1, b: 0 } })!;
    expect([...green.rgba.subarray(0, 4)]).toEqual([0, 255, 0, 255]);
  });
});

describe('form fields', () => {
  it('draws a field’s appearance as a group named after the field, where the field is', async () => {
    const bytes = onePage(
      '0 1 0 rg 0 0 5 5 re f',
      '',
      [
        '<< /Type /Annot /Subtype /Widget /FT /Btn /T (Agree) /Rect [10 10 90 40] /P 3 0 R /AP << /N 6 0 R >> /F 4 >>',
        stream('/Type /XObject /Subtype /Form /BBox [0 0 80 30]', '0 0 1 RG 2 w 1 1 78 28 re S 0.9 0.9 0.9 rg 4 4 72 22 re f'),
      ],
      '/AcroForm << /Fields [5 0 R] >>',
      '/Annots [5 0 R]',
    );
    const imported = await readPdfBytes(bytes, approximateMeasurer);
    const field = imported.pages[0]!.layers.find((l) => l.props.name === 'Field “Agree”');
    expect(field?.type).toBe('GROUP');
    const [border, inside] = field!.children;
    expect(border?.props).toMatchObject({ x: 11, y: 61, width: 78, height: 28, strokes: [{ color: { r: 0, g: 0, b: 1 } }] });
    expect(inside?.props).toMatchObject({ x: 14, y: 64, width: 72, height: 22 });
    expect(imported.warnings.join('\n')).not.toMatch(/form fields/);
  });
});

describe('password-protected files', () => {
  it('refuses one without a password, and opens it with the right one, asking again while it is wrong', async () => {
    await expect(readPdfBytes(PROTECTED)).rejects.toBeInstanceOf(PdfPasswordError);
    const asked: boolean[] = [];
    const answers = ['nope', 'secret'];
    const imported = await readPdfBytes(PROTECTED, approximateMeasurer, {
      askPassword: async (wrong) => {
        asked.push(wrong);
        return answers.shift() ?? null;
      },
    });
    expect(asked).toEqual([false, true]);
    expect(flat(imported.pages[0]!.layers)[0]?.props).toMatchObject({ x: 10, y: 70, width: 30, height: 20 });
    await expect(readPdfBytes(PROTECTED, approximateMeasurer, { password: 'secret' })).resolves.toBeTruthy();
  });

  it('stops when the person cancels, saying why', async () => {
    const error = await readPdfBytes(PROTECTED, approximateMeasurer, { askPassword: async () => null }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PdfImportError);
    expect((error as Error).message).toMatch(/none was given/);
  });
});

describe('the desktop app’s Open', () => {
  it('lists .pdf in its Open dialog and opens a PDF as a new file, asking for its password', async () => {
    expect(diskFileKind('Brochure.PDF')).toBe('pdf');
    expect(readFileSync('electron/files.ts', 'utf8')).toMatch(/extensions: \['evora', 'opendesign', 'fig', 'jam', 'sketch', 'svg', 'pdf'/);
    const storage = new MemoryStorage();
    const bridge = { linkByPath: async () => null, setLink: async () => undefined };
    const opened = await openDiskFile(storage, bridge as never, { path: '/work/Secret.pdf', name: 'Secret.pdf', bytes: PROTECTED, mtimeMs: 1 }, approximateMeasurer, { askPassword: async () => 'secret' });
    const file = await openFile(storage, opened.id);
    expect(file?.doc.name).toBe('Secret');
    const frames = Object.values((file?.doc as Document).nodes).filter((n) => n.type === 'FRAME');
    expect(frames).toHaveLength(1);
    expect(opened.svg).toBeNull();
  });
});
