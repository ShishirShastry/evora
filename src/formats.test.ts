import { describe, expect, it } from 'vitest';
import { readPsd, writePsdUint8Array, type Psd } from 'ag-psd';
import {
  addLayer,
  createDocument,
  getChildIds,
  getPages,
  getWorldBounds,
  isLayer,
  readZip,
  sha256Hex,
  writeZip,
  type Document,
  type FrameNode,
  type LayerNode,
  type NodeId,
  type TextNode,
} from './core';
import {
  aepToDesign,
  designToDocument,
  detectDesignFormat,
  placeDesign,
  readAepProject,
  readDotLottie,
  readEpDesign,
  readHtmlDesign,
  readLottieDesign,
  readPenDesign,
  writeAeScript,
  writeDotLottie,
  writeEpXml,
  writeFramerData,
  writeLottieJson,
  writePenJson,
  type HtmlSnapshot,
  type ImportedDesign,
  type ImportedNode,
  type RasterPixels,
} from './core/formats';
import { inflateRaw } from './persistence/compression';
import { diskFileKind } from './persistence/desktopContract';
import { openDiskFile } from './persistence/desktop';
import { exportDesign, gunzip, importDesignBytes, readDesignBytes } from './persistence/formats';
import { pageOfArchive, resolveFile } from './persistence/formats/html';
import { readPsdBytes, writePsdBytes } from './persistence/formats/psd';
import { MemoryStorage } from './persistence/storage';

const hash = (bytes: Uint8Array): Promise<string> => sha256Hex(bytes);
const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const noAssets = { loadAsset: async () => null };

/** A frame with a few kinds of layers, on the first page. */
function sampleDoc(): { doc: Document; frame: NodeId; ids: Record<string, NodeId> } {
  let doc = createDocument('Sample');
  const page = (getPages(doc)[0] as { id: NodeId }).id;
  const frame = addLayer(doc, 'FRAME', page, { name: 'Card', x: 100, y: 50, width: 200, height: 120, fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1, visible: true }], clipsContent: true });
  doc = frame.doc;
  const rect = addLayer(doc, 'RECTANGLE', frame.id, { name: 'Box', x: 10, y: 10, width: 50, height: 40, cornerRadius: 6, opacity: 0.5, blendMode: 'MULTIPLY', fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1, visible: true }] });
  doc = rect.doc;
  const ellipse = addLayer(doc, 'ELLIPSE', frame.id, { name: 'Dot', x: 100, y: 20, width: 30, height: 30, visible: false, fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 1 }, opacity: 1, visible: true }] });
  doc = ellipse.doc;
  const text = addLayer(doc, 'TEXT', frame.id, { name: 'Title', x: 10, y: 70, width: 120, height: 24, characters: 'Hello', fontSize: 20, fontFamily: 'Inter', fontWeight: 700, textAutoResize: 'NONE', fills: [{ type: 'SOLID', color: { r: 0.2, g: 0.2, b: 0.2 }, opacity: 1, visible: true }] });
  doc = text.doc;
  const star = addLayer(doc, 'STAR', frame.id, { name: 'Star', x: 150, y: 60, width: 40, height: 40, pointCount: 5, innerRadius: 0.4, fills: [{ type: 'SOLID', color: { r: 0, g: 0.6, b: 0 }, opacity: 1, visible: true }] });
  doc = star.doc;
  return { doc, frame: frame.id, ids: { rect: rect.id, ellipse: ellipse.id, text: text.id, star: star.id } };
}

/** A stand-in for the canvas: each layer drawn as its box in its first solid colour. */
function fakeRasterize(doc: Document, rootId: NodeId, hidden: ReadonlySet<NodeId>, scale: number): Promise<RasterPixels | null> {
  const node = doc.nodes[rootId];
  if (!isLayer(node) || hidden.has(rootId)) return Promise.resolve(null);
  const b = getWorldBounds(doc, rootId);
  const width = Math.max(1, Math.round(b.width * scale));
  const height = Math.max(1, Math.round(b.height * scale));
  const fill = node.fills.find((p) => p.type === 'SOLID');
  const c = fill && fill.type === 'SOLID' ? fill.color : { r: 0.5, g: 0.5, b: 0.5 };
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < width * height; i++) data.set([c.r * 255, c.g * 255, c.b * 255, 255], i * 4);
  return Promise.resolve({ x: b.x * scale, y: b.y * scale, width, height, data });
}

function flatten(nodes: ImportedNode[]): ImportedNode[] {
  return nodes.flatMap((node) => [node, ...flatten(node.children)]);
}

function layersOf(doc: Document, id: NodeId): LayerNode[] {
  return getChildIds(doc, id).map((child) => doc.nodes[child] as LayerNode);
}

describe('detecting formats', () => {
  it('tells formats apart by bytes and names', () => {
    expect(detectDesignFormat('a.psd', encode('8BPS\0\x01'))).toBe('psd');
    expect(detectDesignFormat('anything', encode('8BPS'))).toBe('psd');
    expect(detectDesignFormat('anim.json', encode('{"v":"5.7.4","fr":30,"ip":0,"op":60,"w":100,"h":100,"layers":[]}'))).toBe('lottie');
    expect(detectDesignFormat('design.pen', encode('{}'))).toBe('pen');
    expect(detectDesignFormat('x.json', encode('{"version":"2.28","children":[]}'))).toBe('pen');
    expect(detectDesignFormat('file.evora', encode('{"format":"evora","version":"28","children":[]}'))).toBeNull();
    expect(detectDesignFormat('page.html', encode('<!doctype html><html></html>'))).toBe('html');
    expect(detectDesignFormat('doc.ep', encode('<Document xmlns="http://www.evolus.vn/Namespace/Pencil"/>'))).toBe('ep');
    expect(detectDesignFormat('a.lottie', encode('PK'))).toBe('dotlottie');
    expect(detectDesignFormat('notes.txt', encode('hello'))).toBeNull();
    expect(diskFileKind('Poster.PSD')).toBe('design');
    expect(diskFileKind('anim.lottie')).toBe('design');
    expect(diskFileKind('notes.txt')).toBeNull();
  });
});

describe('Photoshop', () => {
  it('writes a frame as a layered PSD and reads it back', async () => {
    const { doc, frame } = sampleDoc();
    const out = await writePsdBytes(doc, frame, { rasterize: fakeRasterize });
    expect(out.warnings.some((w) => /Text/.test(w))).toBe(true);
    // ag-psd sees the layers, the composite and the canvas size.
    const raw = readPsd(out.bytes, { useImageData: true }) as Psd;
    expect(raw.width).toBe(200);
    expect(raw.height).toBe(120);
    expect(raw.imageData?.width).toBe(200);
    const names = (raw.children ?? []).map((layer) => layer.name);
    expect(names).toEqual(['Card background', 'Box', 'Dot', 'Title', 'Star']);
    const box = raw.children?.[1];
    expect(box?.opacity).toBeCloseTo(0.5, 1);
    expect(box?.blendMode).toBe('multiply');
    expect(box?.left).toBe(10);
    expect(box?.top).toBe(10);
    expect(raw.children?.[2]?.hidden).toBe(true);

    const design = await readPsdBytes(out.bytes, 'Card');
    const board = design.pages[0]?.boards[0];
    expect(board?.width).toBe(200);
    const layers = board?.layers ?? [];
    expect(layers.map((l) => l.props.name)).toEqual(['Card background', 'Box', 'Dot', 'Title', 'Star']);
    expect(layers[1]?.props.blendMode).toBe('MULTIPLY');
    expect(layers[1]?.props.opacity).toBeCloseTo(0.5, 1);
    expect(layers[2]?.props.visible).toBe(false);
    expect(layers[1]?.props.fills?.[0]?.type).toBe('IMAGE');
    expect(Object.keys(design.images).length).toBeGreaterThan(0);
  });

  it('reads groups, text, shapes, effects, masks and clipping masks', async () => {
    const pixels = (w: number, h: number, rgba: number[]) => {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let i = 0; i < w * h; i++) data.set(rgba, i * 4);
      return { width: w, height: h, data };
    };
    const knot = (x: number, y: number) => ({ linked: false, points: [x, y, x, y, x, y] });
    const psd: Psd = {
      width: 300,
      height: 200,
      children: [
        { name: 'Background', left: 0, top: 0, right: 300, bottom: 200, imageData: pixels(300, 200, [240, 240, 240, 255]) },
        {
          name: 'Button',
          opened: true,
          children: [
            {
              name: 'Shape',
              left: 20,
              top: 30,
              right: 120,
              bottom: 70,
              vectorFill: { type: 'color', color: { r: 0, g: 128, b: 255 } },
              vectorMask: { paths: [{ open: false, fillRule: 'non-zero', knots: [knot(20, 30), knot(120, 30), knot(120, 70), knot(20, 70)] }] },
              effects: { dropShadow: [{ enabled: true, color: { r: 0, g: 0, b: 0 }, opacity: 0.5, angle: 90, distance: { units: 'Pixels', value: 4 }, size: { units: 'Pixels', value: 8 } }], stroke: [{ enabled: true, size: { units: 'Pixels', value: 2 }, position: 'inside', fillType: 'color', color: { r: 255, g: 0, b: 0 }, opacity: 1 }] },
              blendMode: 'screen',
            },
            { name: 'Label', left: 30, top: 40, right: 100, bottom: 60, text: { text: 'Buy now', transform: [1, 0, 0, 1, 30, 55], style: { font: { name: 'Roboto-Bold' }, fontSize: 18, fillColor: { r: 255, g: 255, b: 255 } }, paragraphStyle: { justification: 'center' } } },
          ],
        },
        { name: 'Photo', left: 150, top: 100, right: 250, bottom: 180, imageData: pixels(100, 80, [10, 200, 10, 255]), mask: { left: 160, top: 110, right: 240, bottom: 170, defaultColor: 0, imageData: pixels(80, 60, [255, 255, 255, 255]) } },
        { name: 'Tint', left: 150, top: 100, right: 250, bottom: 180, clipping: true, imageData: pixels(100, 80, [255, 0, 0, 128]), blendMode: 'linear burn' },
        { name: 'Levels', adjustment: { type: 'levels' } } as Psd['children'] extends (infer L)[] | undefined ? L : never,
      ],
    };
    const bytes = writePsdUint8Array(psd, { generateThumbnail: false });
    const design = await readPsdBytes(bytes, 'Test');
    const layers = design.pages[0]?.boards[0]?.layers ?? [];
    expect(layers.map((l) => l.props.name)).toEqual(['Background', 'Button', 'Photo (clipped)']);
    const button = layers[1] as ImportedNode;
    expect(button.type).toBe('GROUP');
    const shape = button.children[0] as ImportedNode;
    expect(shape.type).toBe('VECTOR');
    expect(shape.props.x).toBe(20);
    expect(shape.props.width).toBe(100);
    expect(shape.props.blendMode).toBe('SCREEN');
    expect(shape.props.effects?.[0]).toMatchObject({ type: 'DROP_SHADOW', blur: 8, offsetY: 4 });
    expect(shape.props.strokes?.[0]).toMatchObject({ type: 'SOLID', color: { r: 1, g: 0, b: 0 } });
    expect(shape.props.strokeAlign).toBe('INSIDE');
    const label = button.children[1] as ImportedNode;
    expect(label.type).toBe('TEXT');
    expect(label.props).toMatchObject({ characters: 'Buy now', fontFamily: 'Roboto', fontWeight: 700, fontSize: 18, textAlign: 'CENTER' });
    // The clipped layer: a group of [base as mask, base (with its layer mask), clipped layer].
    const clip = layers[2] as ImportedNode;
    expect(clip.children.length).toBe(3);
    expect(clip.children[0]?.props.isMask).toBe(true);
    const photo = clip.children[1] as ImportedNode;
    expect(photo.type).toBe('GROUP');
    expect(photo.children[0]?.props).toMatchObject({ isMask: true, maskType: 'LUMINANCE' });
    expect(design.warnings.some((w) => /Adjustment layers/.test(w))).toBe(true);
    expect(design.warnings.some((w) => /linear burn/.test(w))).toBe(true);

    // Put into a document: groups, masks and text survive placing.
    const doc = designToDocument(createDocument('x'), design, 'Test');
    const page = getPages(doc)[0] as { id: NodeId };
    const frame = getChildIds(doc, page.id)[0] as NodeId;
    const top = layersOf(doc, frame);
    expect(top.map((l) => l.type)).toEqual(['RECTANGLE', 'GROUP', 'GROUP']);
    const text = Object.values(doc.nodes).find((n) => n.type === 'TEXT') as TextNode;
    expect(text.characters).toBe('Buy now');
  });
});

/** A small Lottie: a moving rectangle with an animated colour, a circle parented to a null, text, a precomp and a matte. */
function sampleLottie(): Record<string, unknown> {
  const ease = { o: { x: [0.42], y: [0] }, i: { x: [0.58], y: [1] } };
  return {
    v: '5.7.4',
    fr: 30,
    ip: 0,
    op: 60,
    w: 400,
    h: 300,
    nm: 'Scene',
    fonts: { list: [{ fName: 'Inter-Bold', fFamily: 'Inter', fStyle: 'Bold', ascent: 75 }] },
    assets: [{ id: 'comp_0', layers: [{ ty: 4, ind: 1, nm: 'Inner', ks: { a: { a: 0, k: [0, 0] }, p: { a: 0, k: [50, 50] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }, ip: 0, op: 60, st: 0, shapes: [{ ty: 'gr', it: [{ ty: 'el', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [20, 20] } }, { ty: 'fl', c: { a: 0, k: [0, 1, 0, 1] }, o: { a: 0, k: 100 } }, { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }] }] }] }],
    layers: [
      { ty: 5, ind: 1, nm: 'Caption', ks: { a: { a: 0, k: [0, 0] }, p: { a: 0, k: [20, 280] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }, ip: 0, op: 60, st: 0, t: { d: { k: [{ s: { s: 24, f: 'Inter-Bold', t: 'Hello\rthere', j: 0, tr: 0, lh: 28, fc: [1, 0, 0] }, t: 0 }] } } },
      {
        ty: 4,
        ind: 2,
        nm: 'Box',
        ks: { a: { a: 0, k: [0, 0] }, p: { a: 1, k: [{ t: 0, s: [100, 100], ...ease }, { t: 30, s: [300, 100] }] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 1, k: [{ t: 0, s: [100], o: { x: [0], y: [0] }, i: { x: [1], y: [1] } }, { t: 60, s: [0] }] } },
        ip: 0,
        op: 60,
        st: 0,
        shapes: [{ ty: 'gr', it: [{ ty: 'rc', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [80, 40] }, r: { a: 0, k: 8 } }, { ty: 'fl', c: { a: 1, k: [{ t: 0, s: [1, 0, 0, 1], ...ease }, { t: 60, s: [0, 0, 1, 1] }] }, o: { a: 0, k: 100 } }, { ty: 'st', c: { a: 0, k: [0, 0, 0, 1] }, o: { a: 0, k: 100 }, w: { a: 0, k: 2 }, lc: 2, lj: 1 }, { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }] }],
      },
      { ty: 3, ind: 3, nm: 'Rig', ks: { a: { a: 0, k: [0, 0] }, p: { a: 0, k: [200, 200] }, s: { a: 0, k: [100, 100] }, r: { a: 1, k: [{ t: 0, s: [0], ...ease }, { t: 60, s: [90] }] }, o: { a: 0, k: 100 } }, ip: 0, op: 60, st: 0 },
      { ty: 4, ind: 4, parent: 3, nm: 'Planet', ks: { a: { a: 0, k: [0, 0] }, p: { a: 0, k: [60, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }, ip: 0, op: 60, st: 0, shapes: [{ ty: 'el', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [30, 30] } }, { ty: 'fl', c: { a: 0, k: [1, 0.5, 0, 1] }, o: { a: 0, k: 100 } }] },
      { ty: 4, ind: 5, nm: 'Matte', td: 1, ks: { a: { a: 0, k: [0, 0] }, p: { a: 0, k: [50, 250] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }, ip: 0, op: 60, st: 0, shapes: [{ ty: 'rc', p: { a: 0, k: [0, 0] }, s: { a: 0, k: [40, 40] }, r: { a: 0, k: 0 } }, { ty: 'fl', c: { a: 0, k: [1, 1, 1, 1] }, o: { a: 0, k: 100 } }] },
      { ty: 0, ind: 6, nm: 'Pre', tt: 1, refId: 'comp_0', w: 100, h: 100, ks: { a: { a: 0, k: [50, 50] }, p: { a: 0, k: [50, 250] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }, ip: 0, op: 60, st: 0 },
    ],
  };
}

describe('Lottie and After Effects', () => {
  it('reads shapes, text, parenting, precomps, mattes and keyframes into a frame with a timeline', async () => {
    const design = await readLottieDesign(sampleLottie(), { hash });
    const board = design.pages[0]?.boards[0];
    expect(board).toMatchObject({ name: 'Scene', width: 400, height: 300 });
    expect(board?.motion?.duration).toBe(2000);
    let doc = createDocument('x');
    const page = (getPages(doc)[0] as { id: NodeId }).id;
    const placed = placeDesign(doc, page, design, 'Scene', { x: 0, y: 0 });
    doc = placed.doc;
    const frame = doc.nodes[placed.ids[0] as NodeId] as FrameNode;
    const all = Object.values(doc.nodes).filter(isLayer);
    const box = all.find((n) => n.name === 'Box') as LayerNode;
    expect(box.type).toBe('RECTANGLE');
    expect(box).toMatchObject({ x: 60, y: 80, width: 80, height: 40 });
    expect((box as unknown as { cornerRadius: number }).cornerRadius).toBe(8);
    expect(box.strokes[0]).toMatchObject({ type: 'SOLID' });
    const tracks = frame.motion?.tracks.filter((t) => t.nodeId === box.id) ?? [];
    const x = tracks.find((t) => t.property === 'x');
    expect(x?.keyframes.map((k) => [k.time, k.value])).toEqual([
      [0, 60],
      [1000, 260],
    ]);
    expect(x?.keyframes[0]?.easing).toBe('EASE_IN_OUT');
    expect(tracks.find((t) => t.property === 'fill')?.keyframes[1]?.value).toEqual({ r: 0, g: 0, b: 1 });
    expect(tracks.find((t) => t.property === 'opacity')?.keyframes[0]?.easing).toBe('LINEAR');
    const caption = all.find((n) => n.type === 'TEXT') as TextNode;
    expect(caption.characters).toBe('Hello\nthere');
    expect(caption).toMatchObject({ fontFamily: 'Inter', fontWeight: 700, fontSize: 24 });
    // The planet turns with its null parent: it is inside the parent's frame, which has the rotation track.
    const planet = all.find((n) => n.name === 'Planet') as LayerNode;
    const rig = all.find((n) => n.name === 'Rig') as LayerNode;
    expect(planet.parentId).toBe(rig.id);
    expect(frame.motion?.tracks.find((t) => t.nodeId === rig.id && t.property === 'rotation')?.keyframes.map((k) => k.value)).toEqual([0, 90]);
    const rigCentre = { x: rig.x + rig.width / 2, y: rig.y + rig.height / 2 };
    expect(rigCentre).toEqual({ x: 200, y: 200 });
    // The matte clips the precomp.
    const matte = all.find((n) => n.name === 'Matte') as LayerNode;
    expect(matte.isMask).toBe(true);
    const pre = all.find((n) => n.name === 'Pre') as LayerNode;
    expect(pre.parentId).toBe(matte.parentId);
    expect(all.some((n) => n.name === 'Inner')).toBe(true);
  });

  it('writes a frame with motion as Lottie and reads it back the same', async () => {
    const { doc: base, frame, ids } = sampleDoc();
    const node = base.nodes[frame] as FrameNode;
    const doc: Document = {
      ...base,
      nodes: {
        ...base.nodes,
        [frame]: { ...node, motion: { duration: 1000, loop: true, trigger: 'ON_LOAD', delay: 0, tracks: [{ nodeId: ids.rect as string, property: 'x', keyframes: [{ time: 0, value: 10, easing: 'EASE_OUT' }, { time: 1000, value: 110, easing: 'LINEAR' }] }, { nodeId: ids.rect as string, property: 'fill', keyframes: [{ time: 0, value: { r: 1, g: 0, b: 0 }, easing: 'LINEAR' }, { time: 500, value: { r: 0, g: 1, b: 0 }, easing: 'LINEAR' }] }] } },
      },
    };
    const out = await writeLottieJson(doc, frame, noAssets, { fps: 30 });
    const json = out.json as { w: number; h: number; op: number; layers: { nm: string; ty: number }[] };
    expect(json).toMatchObject({ w: 200, h: 120, op: 30 });
    expect(json.layers.map((l) => l.nm)).toEqual(['Star', 'Title', 'Dot', 'Box', 'Card background']);
    const back = await readLottieDesign(JSON.parse(JSON.stringify(out.json)), { hash });
    let target = createDocument('y');
    const page = (getPages(target)[0] as { id: NodeId }).id;
    const placed = placeDesign(target, page, back, 'Card', { x: 0, y: 0 });
    target = placed.doc;
    const all = Object.values(target.nodes).filter(isLayer);
    const box = all.find((n) => n.name === 'Box') as LayerNode;
    expect(box.type).toBe('RECTANGLE');
    expect(box).toMatchObject({ x: 10, y: 10, width: 50, height: 40, opacity: 0.5, blendMode: 'MULTIPLY' });
    expect(all.find((n) => n.name === 'Dot')?.visible).toBe(false);
    expect(all.find((n) => n.name === 'Star')?.type).toBe('VECTOR');
    const title = all.find((n) => n.type === 'TEXT') as TextNode;
    expect(title).toMatchObject({ characters: 'Hello', fontSize: 20, fontWeight: 700 });
    const motion = (target.nodes[placed.ids[0] as NodeId] as FrameNode).motion;
    const x = motion?.tracks.find((t) => t.nodeId === box.id && t.property === 'x');
    expect(x?.keyframes.map((k) => [k.time, Math.round(k.value as number)])).toEqual([
      [0, 10],
      [1000, 110],
    ]);
    expect(x?.keyframes[0]?.easing).toBe('EASE_OUT');
    expect(motion?.tracks.find((t) => t.nodeId === box.id && t.property === 'fill')?.keyframes.length).toBe(2);
  });

  it('packs and reads a .lottie bundle', async () => {
    const bundle = writeDotLottie(sampleLottie(), 'scene');
    const read = await readDotLottie(bundle, inflateRaw);
    expect(read.animations).toEqual(['scene']);
    expect((read.animation as { nm: string }).nm).toBe('Scene');
    const design = await readDesignBytes(bundle, 'scene.lottie');
    expect(design.format).toBe('Lottie');
  });

  it('writes an After Effects script that rebuilds the composition', async () => {
    const { doc, frame } = sampleDoc();
    const lottie = await writeLottieJson(doc, frame, noAssets, { fps: 30 });
    const { script, images } = writeAeScript(lottie.json, 'Card');
    expect(images).toEqual([]);
    expect(script).toContain('app.project.items.addComp');
    // Run it against a small stand-in for After Effects' scripting objects.
    const calls: string[] = [];
    const property = (name: string): Record<string, unknown> => {
      const props: Record<string, Record<string, unknown>> = {};
      const self: Record<string, unknown> = {
        name,
        propertyValueType: 1,
        property: (n: string | number) => (props[String(n)] ??= property(String(n))),
        addProperty: (n: string) => {
          calls.push(`add ${n}`);
          return property(n);
        },
        setValue: (v: unknown) => calls.push(`set ${name} ${JSON.stringify(v)}`),
        setValueAtTime: (t: number, v: unknown) => calls.push(`key ${name} ${t} ${JSON.stringify(v)}`),
        nearestKeyIndex: () => 1,
        setTemporalEaseAtKey: () => undefined,
        setInterpolationTypeAtKey: () => undefined,
      };
      return self;
    };
    const layers: Record<string, unknown>[] = [];
    const comp = {
      layers: {
        addShape: () => {
          const layer = { ...property('layer'), name: '' };
          layers.push(layer);
          return layer;
        },
        addText: (text: string) => {
          const layer = { ...property('layer'), name: '', text };
          layers.push(layer);
          return layer;
        },
        addBoxText: (_size: number[], text: string) => comp.layers.addText(text),
        addSolid: () => comp.layers.addShape(),
        addNull: () => comp.layers.addShape(),
        add: () => comp.layers.addShape(),
      },
      openInViewer: () => calls.push('open'),
    };
    const app = { project: { items: { addFolder: () => ({}), addComp: (name: string) => (calls.push(`comp ${name}`), comp) } }, beginUndoGroup: () => undefined, endUndoGroup: () => undefined };
    const globals = { app, $: { fileName: '/x/Card.jsx' }, File: class { parent = { fsName: '/x' }; exists = false; constructor(public path: string) {} }, Shape: class {}, KeyframeEase: class { constructor(public speed: number, public influence: number) {} }, PropertyValueType: { TwoD_SPATIAL: 6, ThreeD_SPATIAL: 7, TwoD: 2, ThreeD: 3, COLOR: 5 }, KeyframeInterpolationType: { BEZIER: 1, LINEAR: 2, HOLD: 3 }, ParagraphJustification: {}, BlendingMode: {}, TrackMatteType: {}, ImportOptions: class {}, alert: (m: string) => calls.push(`alert ${m}`) };
    new Function(...Object.keys(globals), script)(...Object.values(globals));
    expect(calls).toContain('comp Card');
    expect(calls).toContain('open');
    expect(calls.some((c) => c.startsWith('alert'))).toBe(false);
    expect(calls.filter((c) => c === 'add ADBE Vector Shape - Rect').length).toBeGreaterThan(0);
    expect(layers.map((l) => l.name)).toEqual(['Card background', 'Box', 'Dot', 'Title', 'Star']);
  });

  it('reads the outline of an After Effects project (RIFX)', () => {
    const chunk = (id: string, data: Uint8Array): Uint8Array => {
      const out = new Uint8Array(8 + data.length + (data.length % 2));
      out.set(encode(id), 0);
      new DataView(out.buffer).setUint32(4, data.length);
      out.set(data, 8);
      return out;
    };
    const list = (type: string, ...children: Uint8Array[]): Uint8Array => chunk('LIST', concat(encode(type), ...children));
    const concat = (...parts: Uint8Array[]): Uint8Array => {
      const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.length;
      }
      return out;
    };
    const idta = (type: number, id: number): Uint8Array => {
      const out = new Uint8Array(20);
      const view = new DataView(out.buffer);
      view.setUint16(0, type);
      view.setUint32(16, id);
      return out;
    };
    const cdta = new Uint8Array(160);
    const c = new DataView(cdta.buffer);
    c.setUint32(4, 1);
    c.setUint32(8, 30);
    c.setUint32(44, 5);
    c.setUint32(48, 1);
    cdta.set([20, 40, 60], 52);
    c.setUint16(140, 1280);
    c.setUint16(142, 720);
    const ldta = new Uint8Array(48);
    new DataView(ldta.buffer).setUint32(40, 7);
    const comp = list('Item', chunk('idta', idta(4, 3)), chunk('Utf8', encode('Main')), chunk('cdta', cdta), list('Layr', chunk('ldta', ldta), chunk('Utf8', encode('Logo'))));
    const footage = list('Item', chunk('idta', idta(7, 7)), chunk('Utf8', encode('logo.png')));
    const body = concat(encode('Egg!'), list('Fold', comp, footage));
    const file = concat(encode('RIFX'), new Uint8Array(4), body);
    new DataView(file.buffer).setUint32(4, body.length);
    expect(detectDesignFormat('p.aep', file)).toBe('aep');
    const project = readAepProject(file);
    expect(project.compositions[0]).toMatchObject({ name: 'Main', width: 1280, height: 720, duration: 5, frameRate: 30, layers: [{ name: 'Logo', sourceId: 7 }] });
    const design = aepToDesign(project, 'p');
    expect(design.pages[0]?.boards[0]?.layers[0]?.props.characters).toContain('logo.png');
    expect(design.warnings[0]).toMatch(/closed format/);
  });
});

describe('Pencil', () => {
  const pen = {
    version: '2.28',
    variables: { brand: { type: 'color', value: [{ value: '#ff0000' }, { value: '#00ff00', theme: { mode: 'dark' } }] } },
    children: [
      {
        type: 'page',
        id: 'p1',
        name: 'Home',
        children: [
          {
            type: 'frame',
            id: 'card',
            name: 'Card',
            x: 0,
            y: 0,
            width: 320,
            height: 'fit_content(200)',
            layout: 'vertical',
            gap: 12,
            padding: [16, 24],
            alignItems: 'center',
            fill: '#ffffff',
            cornerRadius: 12,
            effect: { type: 'shadow', offset: { x: 0, y: 4 }, blur: 12, color: '#00000040' },
            children: [
              { type: 'text', id: 'title', content: 'Hello', fontFamily: 'Inter', fontSize: 24, fontWeight: '700', fill: '$brand', lineHeight: 1.5 },
              { type: 'rectangle', id: 'bar', width: 'fill_container', height: 8, fill: { type: 'gradient', gradientType: 'linear', rotation: 90, colors: [{ color: '#000000', position: 0 }, { color: '#ffffff', position: 1 }] }, stroke: '#333333', strokeWidth: 2 },
              { type: 'ellipse', id: 'dot', width: 20, height: 20, fill: '#0000ff', sweepAngle: 180 },
              { type: 'path', id: 'tick', width: 10, height: 10, geometry: 'M0 0 L10 10 L0 10 Z', fill: '#00aa00' },
              { type: 'ref', id: 'copy', ref: 'bar', descendants: {} },
              { type: 'icon', id: 'i', library: 'lucide', icon: 'heart', width: 16, height: 16 },
            ],
          },
        ],
      },
    ],
  };

  it('reads pages, Auto Layout frames, text, shapes, variables and instances', async () => {
    const design = await readPenDesign(pen, { hash });
    expect(design.pages[0]?.name).toBe('Home');
    const board = design.pages[0]?.boards[0];
    expect(board).toMatchObject({ name: 'Card', width: 320, height: 200 });
    expect(board?.props).toMatchObject({ layoutMode: 'VERTICAL', itemSpacing: 12, paddingTop: 16, paddingLeft: 24, counterAxisAlignItems: 'CENTER', layoutSizingVertical: 'HUG', cornerRadius: 12 });
    const kids = board?.layers ?? [];
    expect(kids.map((k) => k.type)).toEqual(['TEXT', 'RECTANGLE', 'ELLIPSE', 'VECTOR', 'RECTANGLE', 'RECTANGLE']);
    expect(kids[0]?.props).toMatchObject({ characters: 'Hello', fontWeight: 700, lineHeight: 36 });
    expect(kids[0]?.props.fills?.[0]).toMatchObject({ color: { r: 1, g: 0, b: 0 } });
    expect(kids[1]?.props.layoutSizingHorizontal).toBe('FILL');
    expect(kids[1]?.props.fills?.[0]?.type).toBe('GRADIENT_LINEAR');
    expect(kids[2]?.props).toMatchObject({ arcSweep: 180 });
    expect(design.warnings.some((w) => /Icons/.test(w))).toBe(true);
    const doc = designToDocument(createDocument('x'), design, 'pen');
    expect(getPages(doc)[0]?.name).toBe('Home');
  });

  it('writes .pen and reads it back', async () => {
    const { doc } = sampleDoc();
    const out = await writePenJson(doc, noAssets);
    const design = await readPenDesign(JSON.parse(JSON.stringify(out.json)), { hash });
    const board = design.pages[0]?.boards[0];
    expect(board).toMatchObject({ name: 'Card', width: 200, height: 120, x: 100, y: 50 });
    const names = board?.layers.map((l) => [l.props.name, l.type]);
    expect(names).toEqual([
      ['Box', 'RECTANGLE'],
      ['Dot', 'ELLIPSE'],
      ['Title', 'TEXT'],
      ['Star', 'VECTOR'],
    ]);
    expect(board?.layers[0]?.props).toMatchObject({ x: 10, y: 10, width: 50, height: 40, cornerRadius: 6, opacity: 0.5 });
    expect(board?.layers[1]?.props.visible).toBe(false);
  });

  it('writes Evolus Pencil .ep and reads it back, also as .epz and .epgz', async () => {
    const { doc } = sampleDoc();
    const { xml } = await writeEpXml(doc, noAssets);
    expect(xml).toContain('p:def="Evolus.Common:RoundedRect"');
    const check = (design: ImportedDesign): void => {
      const board = design.pages[0]?.boards[0];
      expect(board).toMatchObject({ name: 'Card', width: 200, height: 120 });
      const all = flatten(board?.layers ?? []);
      const rect = all.find((n) => n.type === 'RECTANGLE' && n.props.width === 50);
      expect(rect?.props).toMatchObject({ x: 10, y: 10, height: 40, cornerRadius: 6 });
      expect(all.some((n) => n.type === 'TEXT' && n.props.characters === 'Hello' && n.props.fontSize === 20)).toBe(true);
      expect(all.some((n) => n.type === 'VECTOR')).toBe(true);
    };
    const env = { hash, inflateRaw, gunzip };
    check(await readEpDesign(encode(xml), env));
    // Pencil 3's archive: content.xml naming a page file.
    const page = xml.replace(/^[\s\S]*?<Page>/, '<Page xmlns="http://www.evolus.vn/Namespace/Pencil">').replace(/<\/Pages>[\s\S]*$/, '');
    const content = '<Document xmlns="http://www.evolus.vn/Namespace/Pencil"><Properties/><Pages><Page href="page_1.xml"/></Pages></Document>';
    check(await readEpDesign(writeZip([{ name: 'content.xml', bytes: encode(content) }, { name: 'page_1.xml', bytes: encode(page) }]), env));
    const tar = (files: [string, Uint8Array][]): Uint8Array => {
      const parts: Uint8Array[] = [];
      for (const [name, bytes] of files) {
        const header = new Uint8Array(512);
        header.set(encode(name));
        header.set(encode(`${bytes.length.toString(8).padStart(11, '0')}\0`), 124);
        header[156] = 48;
        parts.push(header, bytes, new Uint8Array((512 - (bytes.length % 512)) % 512));
      }
      parts.push(new Uint8Array(1024));
      const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const p of parts) {
        out.set(p, at);
        at += p.length;
      }
      return out;
    };
    const gz = new Uint8Array(await new Response(new Blob([tar([['content.xml', encode(content)], ['page_1.xml', encode(page)]]) as unknown as BlobPart]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
    check(await readEpDesign(gz, env));
  });

  it('brings in stencils it has no layer kind for from their SVG', async () => {
    const xml = `<?xml version="1.0"?><Document xmlns="http://www.evolus.vn/Namespace/Pencil"><Properties/><Pages><Page><Properties><Property name="name">Screen</Property><Property name="width">400</Property><Property name="height">300</Property></Properties><Content><g xmlns="http://www.w3.org/2000/svg" xmlns:p="http://www.evolus.vn/Namespace/Pencil" p:type="Shape" p:def="Evolus.Widgets:Button" transform="matrix(1,0,0,1,40,50)"><p:metadata><p:property name="box"><![CDATA[100,30]]></p:property></p:metadata><rect x="0" y="0" width="100" height="30" fill="#3366ff"/></g></Content></Page></Pages></Document>`;
    const design = await readEpDesign(encode(xml), { hash, inflateRaw, gunzip });
    const all = flatten(design.pages[0]?.boards[0]?.layers ?? []);
    expect(all.find((n) => n.type === 'RECTANGLE')?.props).toMatchObject({ x: 40, y: 50, width: 100, height: 30 });
  });
});

describe('Framer and web pages', () => {
  it('reads a page snapshot: flex frames as Auto Layout, text with its styles, pictures, SVG', async () => {
    const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const style = (extra: Record<string, string> = {}): Record<string, string> => ({ display: 'block', 'background-color': 'rgba(0, 0, 0, 0)', 'background-image': 'none', 'font-family': 'Inter, sans-serif', 'font-size': '16px', 'font-weight': '400', color: 'rgb(0, 0, 0)', ...extra });
    const snapshot: HtmlSnapshot = {
      title: 'Framer site',
      width: 800,
      height: 600,
      root: {
        tag: 'BODY',
        rect: { x: 0, y: 0, width: 800, height: 600 },
        style: style({ 'background-color': 'rgb(250, 250, 250)' }),
        children: [
          {
            tag: 'DIV',
            name: 'Hero',
            rect: { x: 40, y: 40, width: 400, height: 200 },
            style: style({ display: 'flex', 'flex-direction': 'column', 'row-gap': '16px', 'padding-top': '20px', 'padding-left': '24px', 'background-color': 'rgb(17, 17, 17)', 'border-top-left-radius': '12px', 'border-top-right-radius': '12px', 'border-bottom-right-radius': '12px', 'border-bottom-left-radius': '12px', 'box-shadow': 'rgba(0, 0, 0, 0.25) 0px 4px 12px 0px', 'align-items': 'center' }),
            children: [
              { tag: 'H1', rect: { x: 64, y: 60, width: 200, height: 40 }, style: style({ 'font-size': '32px', 'font-weight': '700', color: 'rgb(255, 255, 255)' }), text: { content: 'Ship faster', rect: { x: 64, y: 60, width: 190, height: 40 }, runs: [{ start: 5, end: 11, style: style({ 'font-size': '32px', 'font-weight': '700', color: 'rgb(255, 0, 0)' }) }] }, children: [] },
              { tag: 'IMG', rect: { x: 64, y: 116, width: 100, height: 60 }, style: style({ 'object-fit': 'cover' }), image: png, children: [] },
              { tag: 'SVG', rect: { x: 180, y: 116, width: 24, height: 24 }, style: style(), svg: '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24"><rect width="24" height="24" fill="#00ff00"/></svg>', children: [] },
            ],
          },
          { tag: 'A', rect: { x: 40, y: 300, width: 120, height: 20 }, style: style(), text: { content: 'Remote picture', rect: { x: 40, y: 300, width: 110, height: 20 }, runs: [] }, children: [] },
          { tag: 'IMG', rect: { x: 40, y: 340, width: 50, height: 50 }, style: style(), image: 'https://framerusercontent.com/images/x.png', children: [] },
        ],
      },
    };
    const design = await readHtmlDesign(snapshot, { hash });
    const board = design.pages[0]?.boards[0];
    expect(board).toMatchObject({ name: 'Framer site', width: 800, height: 600 });
    const hero = board?.layers[0] as ImportedNode;
    expect(hero.type).toBe('FRAME');
    expect(hero.props).toMatchObject({ name: 'Hero', x: 40, y: 40, layoutMode: 'VERTICAL', itemSpacing: 16, paddingTop: 20, counterAxisAlignItems: 'CENTER', cornerRadius: 12 });
    expect(hero.props.effects?.[0]).toMatchObject({ type: 'DROP_SHADOW', offsetY: 4, blur: 12 });
    const title = hero.children[0]?.children[0] ?? hero.children[0];
    const text = flatten([hero]).find((n) => n.type === 'TEXT') as ImportedNode;
    expect(text.props).toMatchObject({ characters: 'Ship faster', fontSize: 32, fontWeight: 700 });
    expect(text.props.styleRanges?.[0]).toMatchObject({ start: 5, end: 11, color: { r: 1, g: 0, b: 0 } });
    void title;
    expect(flatten([hero]).some((n) => n.props.fills?.[0]?.type === 'IMAGE')).toBe(true);
    expect(flatten([hero]).some((n) => n.type === 'RECTANGLE' && n.props.fills?.[0]?.type === 'SOLID' && (n.props.fills[0] as { color: { g: number } }).color.g === 1)).toBe(true);
    expect(design.warnings.some((w) => /not inside the file/.test(w))).toBe(true);
    // Placed with Auto Layout laid out.
    const doc = designToDocument(createDocument('x'), design, 'site');
    expect(Object.values(doc.nodes).some((n) => isLayer(n) && n.type === 'FRAME' && (n as FrameNode).layoutMode === 'VERTICAL')).toBe(true);
  });

  it('finds a saved page and its files in a ZIP', async () => {
    const files = [
      { name: 'site/index.html', bytes: encode('<html><body><img src="images/a.png"></body></html>') },
      { name: 'site/images/a.png', bytes: new Uint8Array([1, 2, 3]) },
    ];
    const entries = await readZip(writeZip(files), inflateRaw);
    const page = pageOfArchive(entries);
    expect(page?.path).toBe('site/index.html');
    expect(resolveFile(page!.files, page!.path, 'images/a.png')?.bytes).toEqual(new Uint8Array([1, 2, 3]));
    expect(resolveFile(page!.files, page!.path, './images/../images/a.png?x=1')?.path).toBe('site/images/a.png');
    expect(resolveFile(page!.files, page!.path, 'https://example.com/a.png')).toBeNull();
    await expect(readDesignBytes(writeZip(files), 'site.zip')).rejects.toThrow(/only in the app/);
  });

  it('writes the data the Framer plugin reads', async () => {
    let doc = createDocument('F');
    const page = (getPages(doc)[0] as { id: NodeId }).id;
    const frame = addLayer(doc, 'FRAME', page, { name: 'Row', width: 300, height: 80, layoutMode: 'HORIZONTAL', itemSpacing: 8, paddingLeft: 10, paddingRight: 10, paddingTop: 5, paddingBottom: 5, primaryAxisAlignItems: 'SPACE_BETWEEN', counterAxisAlignItems: 'CENTER', cornerRadius: 10 });
    doc = frame.doc;
    doc = addLayer(doc, 'TEXT', frame.id, { name: 'Label', characters: 'Go', fontSize: 14, fontFamily: 'Inter', fontWeight: 600 }).doc;
    doc = addLayer(doc, 'STAR', frame.id, { name: 'Star', width: 20, height: 20 }).doc;
    const { data, warnings } = await writeFramerData(doc, frame.id, noAssets);
    expect(data.format).toBe('evora-framer');
    expect(data.nodes[0]?.attributes).toMatchObject({ layout: 'stack', stackDirection: 'horizontal', gap: '8px', padding: '5px 10px 5px 10px', stackDistribution: 'space-between', stackAlignment: 'center', borderRadius: '10px', backgroundColor: 'rgba(255, 255, 255, 1)' });
    expect(data.nodes[1]).toMatchObject({ kind: 'text', parent: data.nodes[0]?.id, attributes: { position: 'relative' }, text: { characters: 'Go', fontWeight: 600, fontSize: 14 } });
    expect(data.nodes[2]?.kind).toBe('svg');
    expect(data.nodes[2]?.svg).toContain('<path');
    expect(Array.isArray(warnings)).toBe(true);
  });
});

describe('import and export plumbing', () => {
  it('imports a design file into a new local file, and the desktop app opens one', async () => {
    const storage = new MemoryStorage();
    const lottie = encode(JSON.stringify(sampleLottie()));
    const { id, notConverted } = await importDesignBytes(storage, lottie, 'scene.json');
    const file = await storage.load(id);
    expect(file?.document.name).toBe('scene');
    expect(Object.values(file?.document.nodes ?? {}).some((n) => (n as FrameNode).motion)).toBe(true);
    expect(Array.isArray(notConverted)).toBe(true);
    const opened = await openDiskFile(storage, { linkByPath: async () => null, setLink: async () => undefined }, { path: '/x/scene.json', name: 'scene.json', bytes: lottie, mtimeMs: 1 });
    expect(opened.reused).toBe(false);
    expect(await storage.load(opened.id)).not.toBeNull();
  });

  it('exports every format from one place', async () => {
    const { doc, frame } = sampleDoc();
    const env = { ...noAssets, rasterize: fakeRasterize };
    for (const kind of ['psd', 'lottie', 'dotlottie', 'aejsx', 'framer', 'pen', 'ep'] as const) {
      const out = await exportDesign(kind, doc, frame, env);
      expect(out.bytes.length).toBeGreaterThan(10);
      expect(out.name.endsWith(out.extension) || out.extension === '.json').toBe(true);
    }
    // What was written reads back as a design.
    const pen = await exportDesign('pen', doc, frame, env);
    expect((await readDesignBytes(pen.bytes, pen.name)).format).toBe('Pencil');
    const ep = await exportDesign('ep', doc, frame, env);
    expect((await readDesignBytes(ep.bytes, ep.name)).format).toBe('Evolus Pencil');
    const psd = await exportDesign('psd', doc, frame, env);
    expect((await readDesignBytes(psd.bytes, psd.name)).format).toBe('Photoshop');
  });
});
