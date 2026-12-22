// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import {
  approximateMeasurer,
  buildSite,
  CODE_CSP,
  CODE_MAX,
  CODE_SANDBOX,
  codeDocument,
  codeOf,
  createDocument,
  createLayer,
  defaultSite,
  layerCode,
  readFig,
  repairDocument,
  sha256Hex,
  writeFig,
  type Document,
  type FigEnvironment,
  type LayerCode,
  type LayerNode,
  type NodeId,
} from './core';
import { createEditorStore } from './state/editorStore';
import { addCodeLayer, codeRuns, MOST_RUNNING, NEW_CODE, saveCode, startCode, stopCode } from './state/codeLayers';
import { pictureBytes } from './ui/code/capture';
import { placeOf } from './ui/code/CodeFrames';

/** Code layers: what is kept, what a frame is given, and what starts and stops one. Running them is tested in a browser (e2e/code-layers.spec.ts). */

const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
const env: FigEnvironment = {
  inflateRaw: async (bytes) => new Uint8Array(zlib.inflateRawSync(bytes)),
  deflateRaw: async (bytes) => new Uint8Array(zlib.deflateRawSync(bytes)),
  sha256Hex,
  measurer: approximateMeasurer,
};

const CODE: LayerCode = { html: '<p>Hi</p>', css: 'p{color:red}', js: 'go()' };

function design(props: Record<string, unknown> = { code: CODE }): { doc: Document; pageId: NodeId; frameId: NodeId; id: NodeId } {
  const empty = createDocument('Test');
  const pageId = Object.values(empty.nodes).find((node) => node.type === 'PAGE')?.id as NodeId;
  const frame = createLayer('FRAME', pageId, 'a0', { name: 'Home', x: 100, y: 50, width: 400, height: 300 } as never) as LayerNode;
  const layer = createLayer('RECTANGLE', frame.id, 'a0', { name: 'Counter', x: 20, y: 30, width: 200, height: 100, ...props } as never) as LayerNode;
  return { doc: { ...empty, nodes: { ...empty.nodes, [frame.id]: frame, [layer.id]: layer } }, pageId, frameId: frame.id, id: layer.id };
}

afterEach(() => stopCode());

describe('the code of a layer', () => {
  it('is checked when a file is read, and only rectangles have it', () => {
    expect(layerCode({ html: 'x'.repeat(CODE_MAX + 5), css: 7, extra: 1 })).toEqual({ html: 'x'.repeat(CODE_MAX), css: '', js: '' });
    for (const none of [undefined, null, 'x', [], 3]) expect(layerCode(none)).toBeUndefined();
    const { doc, id, frameId } = design();
    expect(codeOf(doc.nodes[id])).toEqual(CODE);
    expect(codeOf(doc.nodes[frameId])).toBeNull();
    const read = repairDocument(JSON.parse(JSON.stringify(doc))).doc;
    expect(codeOf(read.nodes[id])).toEqual(CODE);
    const plain = repairDocument(JSON.parse(JSON.stringify(design({ code: 'evil' }).doc))).doc;
    expect(Object.values(plain.nodes).some((node) => 'code' in node)).toBe(false);
  });

  it('is checked where it is used too, as instances keep their changes unchecked', () => {
    const { doc, id } = design({ code: { html: 5, js: 'ok()' } });
    expect(codeOf(doc.nodes[id])).toEqual({ html: '', css: '', js: 'ok()' });
    // The same object each time, so that nothing is drawn again for no reason.
    expect(codeOf(doc.nodes[id])).toBe(codeOf(doc.nodes[id]));
  });
});

describe('the frame it runs in', () => {
  it('has no origin of the app and no network', () => {
    expect(CODE_SANDBOX).toBe('allow-scripts');
    for (const none of ['default-src', 'connect-src', 'frame-src', 'worker-src', 'form-action', 'base-uri']) expect(CODE_CSP).toContain(`${none} 'none'`);
    expect(CODE_CSP).not.toMatch(/https?:|\*|unsafe-eval/);
  });

  it('is under the policy before any of the code, which cannot end its script or style early', () => {
    const html = codeDocument({ html: '<script>early()</script>', css: 'p{}</style><script>css()</script>', js: "'</script><img src=x onerror=js()>'; '<!--'" }, "helper('</script>')");
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('helper'));
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('early'));
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect([...page.querySelectorAll('script')].map((script) => script.textContent)).toEqual(["helper('<\\/script>')", 'early()', "'<\\/script><img src=x onerror=js()>'; '<\\!--'"]);
    expect(page.querySelectorAll('img')).toHaveLength(0);
    expect(page.querySelectorAll('style')).toHaveLength(2);
  });

  it('sends a picture, of which only a PNG of the right size is taken', () => {
    const png = (width: number, height: number): string => {
      const bytes = new Uint8Array(40);
      bytes.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
      const view = new DataView(bytes.buffer);
      view.setUint32(16, width);
      view.setUint32(20, height);
      return `data:image/png;base64,${btoa(String.fromCharCode(...bytes))}`;
    };
    expect(pictureBytes(png(20, 10), 20, 10)).toHaveLength(40);
    expect(pictureBytes(png(20000, 20000), 20, 10)).toBeNull();
    for (const bad of [null, 5, {}, 'data:text/html,x', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/png;base64,AAAA', `data:image/png;base64,${'A'.repeat(100_000)}`]) expect(pictureBytes(bad, 20, 10)).toBeNull();
  });
});

describe('in the editor', () => {
  it('adds one, and saves its code with its picture in one undo step', () => {
    const { doc, id } = design();
    const store = createEditorStore(doc);
    const info = { mimeType: 'image/png', width: 400, height: 200, name: 'Code.png' };
    const hash = 'a'.repeat(64);
    expect(saveCode(store, id, NEW_CODE, { hash, info })).toBe(true);
    const saved = store.getState().doc.nodes[id] as LayerNode;
    expect(codeOf(saved)).toEqual(NEW_CODE);
    expect(saved.fills.at(-1)).toMatchObject({ type: 'IMAGE', imageHash: hash });
    // The next picture takes the place of that one.
    const next = 'b'.repeat(64);
    saveCode(store, id, CODE, { hash: next, info });
    expect((store.getState().doc.nodes[id] as LayerNode).fills.filter((paint) => paint.type === 'IMAGE').map((paint) => 'imageHash' in paint && paint.imageHash)).toEqual([next]);
    // A picture that could not be made leaves the one before.
    saveCode(store, id, { ...CODE, js: '' }, null);
    expect((store.getState().doc.nodes[id] as LayerNode).fills.at(-1)).toMatchObject({ imageHash: next });
    store.getState().undo();
    store.getState().undo();
    expect(codeOf(store.getState().doc.nodes[id])).toEqual(NEW_CODE);

    const added = addCodeLayer(store, CODE, { width: 400, height: 300 }, null) as NodeId;
    expect(store.getState().doc.nodes[added]).toMatchObject({ type: 'RECTANGLE', name: 'Code', width: 400, height: 300, code: CODE });
    store.getState().undo();
    expect(store.getState().doc.nodes[added]).toBeUndefined();
    expect(saveCode(store, added, CODE, null)).toBe(false);
  });

  it('runs only what was started, with a limit', () => {
    const { doc, id, frameId } = design();
    expect(codeRuns.getState().running.size).toBe(0);
    startCode(doc, frameId);
    expect(codeRuns.getState().running.size).toBe(0);
    startCode(doc, id);
    expect([...codeRuns.getState().running]).toEqual([[id, CODE]]);
    const nodes = { ...doc.nodes };
    for (let i = 0; i < MOST_RUNNING; i++) nodes[`c${i}`] = { ...(doc.nodes[id] as LayerNode), id: `c${i}` } as LayerNode;
    for (let i = 0; i < MOST_RUNNING; i++) startCode({ ...doc, nodes }, `c${i}`);
    expect(codeRuns.getState().running.size).toBe(MOST_RUNNING);
    expect(codeRuns.getState().running.has(id)).toBe(false);
  });

  it('is placed where the layer is, cut off by its frame, and not at all when hidden', () => {
    const { doc, id, frameId } = design();
    const view = { scale: 2, x: 10, y: 0 };
    expect(placeOf(doc, id, view)).toMatchObject({ width: 200, height: 100, matrix: { a: 2, b: 0, c: 0, d: 2, e: 250, f: 160 }, clip: { x: 210, y: 100, width: 800, height: 600 }, opacity: 1 });
    const change = (nodeId: NodeId, props: object): Document => ({ ...doc, nodes: { ...doc.nodes, [nodeId]: { ...doc.nodes[nodeId], ...props } as LayerNode } });
    expect(placeOf(change(frameId, { visible: false }), id, view)).toBeNull();
    expect(placeOf(change(id, { x: 900 }), id, view)).toBeNull();
    expect(placeOf(change(frameId, { clipsContent: false }), id, view)?.clip).toBeNull();
  });
});

it('runs on a website in a frame of its own', () => {
  const { doc, pageId } = design({ code: { html: '<b>"Hi" & bye</b>', css: '', js: '' }, name: '"><script>x' });
  const nothing = { top: 0, right: 0, bottom: 0, left: 0 };
  const { pages } = buildSite(doc, pageId, defaultSite(doc, pageId), { measurer: approximateMeasurer, reach: () => nothing, maskedBox: () => ({ x: 0, y: 0, width: 1, height: 1 }) });
  const page = new DOMParser().parseFromString(pages[0]?.html ?? '', 'text/html');
  const frame = page.querySelector('iframe');
  expect(page.querySelectorAll('script')).toHaveLength(0);
  expect(frame?.getAttribute('sandbox')).toBe('allow-scripts');
  expect(frame?.getAttribute('srcdoc')).toContain('<b>"Hi" & bye</b>');
  expect(frame?.getAttribute('srcdoc')).toContain(CODE_CSP);
});

it('is kept in a .fig file, where Figma sees a rectangle', async () => {
  const { doc } = design();
  const out = await writeFig(doc, {}, env);
  const read = await readFig(out.bytes, 'Test', env);
  const layers = Object.values(read.doc.nodes).filter((node) => node.name === 'Counter');
  expect(layers).toHaveLength(1);
  expect(codeOf(layers[0])).toEqual(CODE);
});
