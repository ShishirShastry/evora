import { beforeAll, describe, expect, it } from 'vitest';
import {
  addLayer,
  approximateMeasurer,
  createDocument,
  fontFromPdfName,
  getChildIds,
  isLayer,
  placePdf,
  PdfImportError,
  solidPaint,
  type Document,
  type ImportedLayer,
  type LayerNode,
  type NodeId,
} from './core';
import { exportPdf } from './engine/export/pdf';
import { buildVectorScene } from './engine/export/vector';
import { getRenderBounds } from './engine/render/scene';
import { importPdfBytes, looksLikePdf, readPdfBytes } from './persistence/pdf';
import { MemoryStorage } from './persistence/storage';

/**
 * PDF import: hand-written PDF files (each object and the cross-reference
 * table written out here), read by PDF.js and turned into layers.
 */

// PDF.js is large and is loaded when it is first needed. On a busy machine that takes
// longer than a test may, so it is loaded before the first one.
beforeAll(async () => {
  await import('pdfjs-dist/legacy/build/pdf.mjs');
}, 120_000);

/** A PDF file of the given objects (numbered from 1; object 1 is the catalog), with a correct cross-reference table. */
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

const stream = (dict: string, content: string | Uint8Array): Uint8Array => {
  const body = typeof content === 'string' ? new TextEncoder().encode(content) : content;
  const head = new TextEncoder().encode(`<< ${dict} /Length ${body.length} >>\nstream\n`);
  const tail = new TextEncoder().encode('\nendstream');
  const out = new Uint8Array(head.length + body.length + tail.length);
  out.set(head);
  out.set(body, head.length);
  out.set(tail, head.length + body.length);
  return out;
};

/**
 * A two-page file: page 1 (400 × 300) has a red rectangle, a blue dashed line,
 * a green curve filled even-odd, half-transparent; bold Helvetica text in a
 * dark blue, a second line in Times Italic; a 2 × 2 picture; a gradient
 * clipped to a box; page 2 (200 × 100) one line of Courier.
 */
function sample(): Uint8Array {
  const page1 = [
    '1 0 0 rg 20 20 100 50 re f',
    '0 0 1 RG 3 w 1 J [6 3] 0 d 150 20 m 300 120 l S',
    '/GS1 gs 0 0.5 0 rg 200 200 m 250 280 300 200 350 250 c h f*',
    'BT /F1 24 Tf 0.2 0.3 0.4 rg 1 0 0 1 30 250 Tm (Hello PDF) Tj ET',
    'BT /F2 12 Tf 30 220 Td (Second ) Tj (line) Tj ET',
    'q 80 0 0 60 250 30 cm /Im1 Do Q',
    'q 10 120 100 50 re W n /Sh1 sh Q',
  ].join('\n');
  const pixels = new Uint8Array([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 255]);
  return pdfFile([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 300] /Contents 5 0 R /Resources << /Font << /F1 7 0 R /F2 8 0 R >> /XObject << /Im1 9 0 R >> /ExtGState << /GS1 10 0 R >> /Shading << /Sh1 11 0 R >> >> >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 100] /Contents 6 0 R /Resources << /Font << /F3 12 0 R >> >> >>',
    stream('', page1),
    stream('', 'BT /F3 10 Tf 10 10 Td (Page two) Tj ET'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Italic >>',
    stream('/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8', pixels),
    '<< /Type /ExtGState /ca 0.5 >>',
    '<< /ShadingType 2 /ColorSpace /DeviceRGB /Coords [10 120 110 120] /Function << /FunctionType 2 /Domain [0 1] /C0 [1 0 0] /C1 [0 0 1] /N 1 >> >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>',
  ]);
}

const flat = (layers: readonly ImportedLayer[]): ImportedLayer[] => layers.flatMap((layer) => [layer, ...flat(layer.children)]);

describe('reading a PDF file', () => {
  it('makes a page of each page, with paths, text, pictures and gradients as layers', async () => {
    const imported = await readPdfBytes(sample(), approximateMeasurer);
    expect(imported.pages.map((p) => [p.name, p.width, p.height])).toEqual([
      ['Page 1', 400, 300],
      ['Page 2', 200, 100],
    ]);
    const layers = flat(imported.pages[0]!.layers);

    // The rectangle, upside down in PDF's space, is a rectangle in the frame's.
    const rect = layers.find((l) => l.type === 'RECTANGLE' && l.props.fills?.[0]?.type === 'SOLID');
    expect(rect?.props).toMatchObject({ x: 20, y: 230, width: 100, height: 50, fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1 }] });

    // The line: a stroke with its width, cap and dashes.
    const line = layers.find((l) => l.type === 'VECTOR' && (l.props.strokes ?? []).length > 0 && (l.props.fills ?? []).length === 0);
    expect(line?.props).toMatchObject({ x: 150, y: 180, width: 150, height: 100, strokeWeight: 3, strokeCap: 'ROUND', dashPattern: [6, 3], strokes: [{ color: { r: 0, g: 0, b: 1 } }] });

    // The curve: filled even-odd, at half opacity from the graphics state.
    const curve = layers.find((l) => l.type === 'VECTOR' && l.props.windingRule === 'EVENODD');
    expect(curve?.props.fills?.[0]).toMatchObject({ type: 'SOLID', opacity: 0.5 });
    expect(curve?.props).toMatchObject({ x: 200, width: 150 });

    // Text: font, weight, slant, size and colour; runs on one line are one layer.
    const texts = layers.filter((l) => l.type === 'TEXT');
    expect(texts.map((t) => t.props.characters)).toEqual(['Hello PDF', 'Second line']);
    const hello = texts[0]!.props as Record<string, unknown>;
    expect(hello).toMatchObject({ fontFamily: 'Helvetica', fontWeight: 700, italic: false, fontSize: 24, rotation: 0 });
    expect((hello.fills as { color: unknown }[])[0]?.color).toMatchObject({ r: 0.2, g: expect.closeTo(0.3, 2), b: 0.4 });
    expect(texts[1]!.props).toMatchObject({ fontFamily: 'Times New Roman', fontWeight: 400, italic: true, fontSize: 12 });
    // The baseline is 250 up from the bottom: the layer's top is above it by about the font's ascent.
    expect(hello.y as number).toBeGreaterThan(300 - 250 - 30);
    expect(hello.y as number).toBeLessThan(300 - 250);

    // The picture: a rectangle with an image fill of a PNG made from its pixels.
    const picture = layers.find((l) => l.props.fills?.[0]?.type === 'IMAGE');
    expect(picture?.props).toMatchObject({ x: 250, y: 210, width: 80, height: 60 });
    const hash = (picture?.props.fills?.[0] as { imageHash: string }).imageHash;
    const image = imported.images[hash];
    expect(image).toMatchObject({ mimeType: 'image/png', width: 2, height: 2 });
    expect([...image!.bytes.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

    // The gradient fills its clip, a box, from red to blue.
    const gradient = layers.find((l) => l.props.fills?.[0]?.type === 'GRADIENT_LINEAR');
    expect(gradient?.props).toMatchObject({ x: 10, y: 130, width: 100, height: 50 });
    const paint = gradient?.props.fills?.[0] as { stops: { color: unknown }[]; from: { x: number }; to: { x: number } };
    expect(paint.stops.map((s) => s.color)).toEqual([
      { r: 1, g: 0, b: 0 },
      { r: 0, g: 0, b: 1 },
    ]);
    expect(paint.from.x).toBeCloseTo(0, 5);
    expect(paint.to.x).toBeCloseTo(1, 5);

    expect(flat(imported.pages[1]!.layers).map((l) => [l.type, l.props.characters, (l.props as { fontFamily?: string }).fontFamily])).toEqual([['TEXT', 'Page two', 'Courier New']]);
    expect(imported.warnings).toEqual([]);
  });

  it('puts what is drawn under a box that clips part of it in a frame that clips', async () => {
    const bytes = pdfFile([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R >>',
      stream('', 'q 50 50 100 100 re W n 0 0 1 rg 0 0 120 120 re f 1 0 0 rg 100 100 m 190 100 l 190 190 l f Q 0 1 0 rg 0 0 10 10 re f'),
    ]);
    const imported = await readPdfBytes(bytes);
    const [frame, outside] = imported.pages[0]!.layers;
    expect(frame?.type).toBe('FRAME');
    expect(frame?.props).toMatchObject({ x: 50, y: 50, width: 100, height: 100, clipsContent: true });
    expect(frame?.children.map((c) => c.type)).toEqual(['RECTANGLE', 'VECTOR']);
    expect(outside?.props).toMatchObject({ x: 0, y: 190, width: 10, height: 10 });
  });

  it('turns the text matrix: rotated text keeps its angle, scaled text its size', async () => {
    const bytes = pdfFile([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      stream('', 'BT /F1 10 Tf 0 2 -2 0 150 50 Tm (Up) Tj ET'),
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]);
    const imported = await readPdfBytes(bytes);
    const text = imported.pages[0]!.layers[0]!;
    expect(text.props).toMatchObject({ characters: 'Up', fontSize: 20 });
    // Up the page, which is a turn of -90° once y runs down.
    expect(text.props.rotation).toBeCloseTo(-90, 3);
  });

  it('leaves out invisible text and says so', async () => {
    const bytes = pdfFile([
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
      stream('', 'BT /F1 10 Tf 3 Tr 10 10 Td (Hidden) Tj ET'),
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ]);
    const imported = await readPdfBytes(bytes);
    expect(imported.pages[0]!.layers).toEqual([]);
    expect(imported.warnings.join(' ')).toMatch(/Invisible text/);
  });

  it('refuses what is not a PDF with a message', async () => {
    await expect(readPdfBytes(new TextEncoder().encode('hello, not a pdf'))).rejects.toThrow(PdfImportError);
    expect(looksLikePdf('a.PDF', '')).toBe(true);
    expect(looksLikePdf('a.bin', 'application/pdf')).toBe(true);
    expect(looksLikePdf('a.bin', '', new TextEncoder().encode('%PDF-1.4'))).toBe(true);
    expect(looksLikePdf('a.png', 'image/png', new Uint8Array([0x89, 0x50]))).toBe(false);
  });

  it('opens damaged files or refuses them with its own error, and never hangs', async () => {
    const good = sample();
    let seed = 7;
    const random = (n: number): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed % n;
    };
    for (let round = 0; round < 40; round++) {
      const bytes = good.slice();
      for (let i = 0; i < 1 + random(20); i++) bytes[random(bytes.length)] = random(256);
      const started = Date.now();
      try {
        await readPdfBytes(round % 5 === 0 ? bytes.subarray(0, random(bytes.length)) : bytes);
      } catch (error) {
        expect(error).toBeInstanceOf(PdfImportError);
      }
      expect(Date.now() - started).toBeLessThan(5000);
    }
  }, 60_000);

  it('names fonts as people know them, with their weight and slant', () => {
    expect(fontFromPdfName('ABCDEF+TimesNewRomanPS-BoldItalicMT')).toEqual({ family: 'Times New Roman', weight: 700, italic: true });
    expect(fontFromPdfName('Arial,Bold')).toEqual({ family: 'Arial', weight: 700, italic: false });
    expect(fontFromPdfName('Inter-SemiBold')).toEqual({ family: 'Inter', weight: 600, italic: false });
    expect(fontFromPdfName('Roboto-LightItalic')).toEqual({ family: 'Roboto', weight: 300, italic: true });
    expect(fontFromPdfName('Helvetica', { bold: true })).toEqual({ family: 'Helvetica', weight: 700, italic: false });
    expect(fontFromPdfName('Courier-Oblique')).toEqual({ family: 'Courier New', weight: 400, italic: true });
  });
});

describe('placing a PDF', () => {
  it('makes a white frame a page, side by side, with the pictures as assets of the document', async () => {
    const imported = await readPdfBytes(sample());
    const doc = createDocument('Doc');
    const pageId = getChildIds(doc, '__doc__').length ? '' : (Object.keys(doc.nodes)[0] as string);
    const placed = placePdf(doc, pageId, imported, 'Brochure', { x: 10, y: 20 });
    expect(placed.ids).toHaveLength(2);
    const frames = placed.ids.map((id) => placed.doc.nodes[id] as LayerNode);
    expect(frames.map((f) => [f.name, f.x, f.y, f.width, f.height])).toEqual([
      ['Brochure — Page 1', 10, 20, 400, 300],
      ['Brochure — Page 2', 490, 20, 200, 100],
    ]);
    expect(frames[0]!.fills).toEqual([solidPaint({ r: 1, g: 1, b: 1 })]);
    expect(Object.keys(placed.doc.assets)).toEqual(Object.keys(imported.images));
    // Layers are inside their page's frame, placed from its corner.
    const inFirst = getChildIds(placed.doc, placed.ids[0] as NodeId).map((id) => placed.doc.nodes[id] as LayerNode);
    expect(inFirst.find((l) => l.type === 'TEXT' && (l as { characters?: string }).characters === 'Hello PDF')).toBeTruthy();
    expect(inFirst.find((l) => l.type === 'RECTANGLE' && l.fills[0]?.type === 'SOLID')).toMatchObject({ x: 20, y: 230 });
  });

  it('imports a file into a new local file, with its pictures stored', async () => {
    const storage = new MemoryStorage();
    const { id, notConverted } = await importPdfBytes(storage, sample(), 'Report.pdf');
    expect(notConverted).toEqual([]);
    const file = await storage.load(id);
    const doc = file?.document as Document;
    expect(doc.name).toBe('Report');
    const frames = Object.values(doc.nodes).filter((n) => isLayer(n) && n.type === 'FRAME' && n.name.startsWith('Report'));
    expect(frames).toHaveLength(2);
    for (const hash of Object.keys(doc.assets)) expect(await storage.loadAsset(hash)).toMatchObject({ mimeType: 'image/png' });
  });

  it('reads back what Evora itself writes as a PDF', async () => {
    let doc = createDocument('Round trip');
    const pageId = Object.keys(doc.nodes)[0] as NodeId;
    const frame = addLayer(doc, 'FRAME', pageId, { name: 'Card', x: 0, y: 0, width: 200, height: 100, fills: [solidPaint({ r: 1, g: 1, b: 1 })] });
    doc = frame.doc;
    doc = addLayer(doc, 'RECTANGLE', frame.id, { x: 10, y: 10, width: 50, height: 30, fills: [solidPaint({ r: 0, g: 0.5, b: 1 })] }).doc;
    doc = addLayer(doc, 'TEXT', frame.id, { x: 80, y: 20, characters: 'Evora', fontFamily: 'Inter', fontSize: 18, fills: [solidPaint({ r: 0.1, g: 0.1, b: 0.1 })] } as never).doc;
    const bounds = getRenderBounds(doc, frame.id);
    const scene = buildVectorScene(doc, [frame.id], { measurer: approximateMeasurer, origin: { x: bounds.x, y: bounds.y } });
    const { bytes } = await exportPdf([{ width: bounds.width, height: bounds.height, scene }], { measurer: approximateMeasurer });
    const imported = await readPdfBytes(bytes);
    const layers = flat(imported.pages[0]!.layers);
    expect(imported.pages[0]).toMatchObject({ width: 200, height: 100 });
    const blue = layers.find((l) => { const c = (l.props.fills?.[0] as { color?: { r: number; b: number } } | undefined)?.color; return c?.b === 1 && c.r === 0; });
    expect(blue?.props).toMatchObject({ x: expect.closeTo(10, 1), y: expect.closeTo(10, 1), width: expect.closeTo(50, 1), height: expect.closeTo(30, 1) });
    const text = layers.find((l) => l.type === 'TEXT');
    expect(text?.props.characters).toBe('Evora');
    expect((text?.props as { fontSize: number }).fontSize).toBeCloseTo(18, 1);
  });
});
