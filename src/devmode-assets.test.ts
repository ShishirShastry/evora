import { describe, expect, it } from 'vitest';
import { addLayer, approximateMeasurer, createComponent, createDocument, createInstance, getPages, iconsIn, imagePaint, mediaTypeOf, patchNode, patchNodes, restoreLayout, sourceFileName, sourceFilesOf, type Document, type NodeId, type VectorNetwork } from './core';


/** What Developer Mode offers of a frame's assets: its icons, each once, and the files behind image fills. */

const triangle = (size: number): VectorNetwork => ({
  vertices: [{ x: 0, y: 0 }, { x: size, y: 0 }, { x: size, y: size }],
  segments: [0, 1, 2].map((start) => ({ start, end: (start + 1) % 3, tangentStart: { x: 0, y: 0 }, tangentEnd: { x: 0, y: 0 } })),
});

describe('icons in a frame', () => {
  function page() {
    let doc: Document = createDocument('Icons');
    const pageId = getPages(doc)[0]!.id;
    const add = (type: Parameters<typeof addLayer>[1], parent: NodeId, props: object): NodeId => {
      const out = addLayer(doc, type, parent, props as never);
      doc = out.doc;
      return out.id;
    };
    const vector = (parent: NodeId, name: string, size: number, props: object = {}): NodeId => add('VECTOR', parent, { name, width: size, height: size, network: triangle(size), ...props });
    const put = (change: (d: Document) => Document): void => {
      doc = restoreLayout(doc, change(doc), approximateMeasurer);
    };
    return { pageId, add, vector, put, get doc() { return doc; } };
  }

  it('lists each different icon once, with how often it is used, and leaves out what is not one', () => {
    const p = page();
    const main = p.add('FRAME', p.pageId, { name: 'Icon/Arrow', width: 24, height: 24, x: 900 });
    p.vector(main, 'Glyph', 16);
    p.put((d) => createComponent(d, [main])!.doc);
    const screen = p.add('FRAME', p.pageId, { name: 'Screen', width: 400, height: 400 });
    let first = '';
    p.put((d) => { const out = createInstance(d, main, { parentId: screen, at: { x: 0, y: 0 } })!; first = out.id; return out.doc; });
    // In a button with a background: the icon is the instance, not the button.
    const button = p.add('FRAME', screen, { name: 'Button', width: 40, height: 40, y: 100 });
    p.put((d) => createInstance(d, main, { parentId: button, at: { x: 8, y: 8 } })!.doc);
    // The same shape twice, at two sizes and in another colour, and another shape.
    p.vector(screen, 'Star', 20, { x: 50, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true }] });
    p.vector(screen, 'Star copy', 32, { x: 80, fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1, visible: true }] });
    const other = p.vector(screen, 'Corner', 20, { x: 150 });
    p.put((d) => patchNode(d, other, { network: { ...triangle(20), vertices: [{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 0, y: 20 }] } }));
    // Not icons: a picture, a large drawing, a hidden vector, a frame with text, a line's worth of vector.
    p.vector(screen, 'Illustration', 200, { x: 200 });
    p.vector(screen, 'Hidden', 20, { visible: false });
    const badge = p.add('FRAME', screen, { name: 'Badge', width: 24, height: 24 });
    p.add('TEXT', badge, { name: 'Count', characters: '3' });

    const icons = iconsIn(p.doc, screen);
    expect(icons.map((icon) => [icon.name, icon.ids.length, icon.sizes])).toEqual([
      ['Corner', 1, ['20 × 20']],
      ['Icon/Arrow', 2, ['24 × 24']],
      ['Star', 2, ['20 × 20', '32 × 32']],
    ]);
    expect(icons[1]!.ids[0]).toBe(first);
    // The icon itself has none in it but its own drawing's parts.
    expect(iconsIn(p.doc, first)).toEqual([]);
    expect(iconsIn(p.doc, badge)).toEqual([]);
  });

  it('takes a small frame of loose shapes as one icon', () => {
    const p = page();
    const screen = p.add('FRAME', p.pageId, { name: 'Screen', width: 400, height: 400 });
    const icon = p.add('FRAME', screen, { name: 'menu', width: 24, height: 24, fills: [] });
    p.vector(icon, 'a', 8);
    p.vector(icon, 'b', 10, { x: 10 });
    p.add('ELLIPSE', icon, { name: 'dot', width: 4, height: 4 });
    expect(iconsIn(p.doc, screen).map((each) => each.ids)).toEqual([[icon]]);
  });
});

describe('source files', () => {
  it('are the files of the fills and strokes, a video in place of its poster, each once', () => {
    let doc = createDocument('Images');
    const layer = addLayer(doc, 'RECTANGLE', getPages(doc)[0]!.id, { name: 'Photo' });
    const [a, b, c] = ['a'.repeat(64), 'b'.repeat(64), 'c'.repeat(64)] as [string, string, string];
    doc = { ...layer.doc, assets: { [a]: { mimeType: 'image/png', width: 1200, height: 800, name: '../beach.jpeg' }, [b]: { mimeType: 'image/png', width: 10, height: 10, name: 'poster.png' }, [c]: { mimeType: 'video/mp4', width: 640, height: 360, name: 'clip.mp4' } } };
    const video = { ...imagePaint(b), video: { hash: c, autoplay: true, loop: true, muted: true, controls: false } };
    doc = patchNodes(doc, { [layer.id]: { fills: [imagePaint(a), video, imagePaint('d'.repeat(64))], strokes: [imagePaint(a)] } });
    expect(sourceFilesOf(doc, layer.id).map((file) => [file.hash, file.kind, file.width])).toEqual([[a, 'IMAGE', 1200], [c, 'VIDEO', 640]]);
  });

  it('are named by what they are, never by what the file says', () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    expect(sourceFileName('../beach.png', mediaTypeOf(jpeg, 'image/png'))).toBe('-beach.jpg');
    expect(sourceFileName('Photo', mediaTypeOf(png, 'text/html'))).toBe('Photo.png');
    expect(mediaTypeOf(new TextEncoder().encode('<svg/>'), 'image/svg+xml')).toBe('image/svg+xml');
    expect(sourceFileName('setup.exe', mediaTypeOf(new Uint8Array([0x4d, 0x5a]), 'image/png'))).toBe('setup.exe.bin');
    expect(sourceFileName('x', mediaTypeOf(new Uint8Array(), 'constructor'))).toBe('x.bin');
  });
});
