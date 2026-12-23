// Pictures of designs for the agent to look at: Evora's own SVG export,
// drawn to a PNG by resvg (WebAssembly, so evora-mcp.mjs still needs nothing
// installed) with Inter, Evora's font, bundled. When the Evora app is open,
// the app itself draws the picture instead, with every effect exactly.

import { initWasm, Resvg } from '@resvg/resvg-wasm';
import wasmUrl from '@resvg/resvg-wasm/index_bg.wasm?base64';
import { exportArea, svgOf } from '../src/engine/export/export';
import { getLayer, getNode, solidPaint, type Document, type Effect, type LayerNode, type NodeId, type Paint, type TextMeasurer } from '../src/core';
import { interFonts } from './fonts.ts';
import { hexOf } from './specs.ts';


let ready: Promise<Uint8Array[]> | null = null;

function start(): Promise<Uint8Array[]> {
  ready ??= initWasm(Uint8Array.from(Buffer.from(wasmUrl, 'base64'))).then(() => interFonts());
  return ready;
}

class NeedsApp extends Error {}

/**
 * The same document with what only a GPU or canvas can draw (glass, grain,
 * texture, progressive blur, pattern and shader fills, image adjustments)
 * simplified, and what was simplified.
 */
function simplified(doc: Document): { doc: Document; notes: Set<string> } {
  const notes = new Set<string>();
  const nodes: Record<string, unknown> = { ...doc.nodes };
  const paint = (p: Paint): Paint => {
    if (p.type === 'SHADER') {
      notes.add('shader fills are shown as their first colour');
      return solidPaint(p.colors[0] ?? { r: 0.5, g: 0.5, b: 0.5 }, p.opacity);
    }
    if (p.type === 'PATTERN') {
      notes.add('pattern fills are left out');
      return { ...solidPaint({ r: 0, g: 0, b: 0 }, 0), visible: false };
    }
    if (p.type === 'IMAGE' && (p.exposure || p.contrast || p.saturation)) {
      notes.add('image adjustments are left out');
      return { ...p, exposure: 0, contrast: 0, saturation: 0 };
    }
    return p;
  };
  const effect = (e: Effect): Effect | null => {
    if (e.type === 'NOISE' || e.type === 'TEXTURE' || e.type === 'GLASS') {
      notes.add(`${e.type.toLowerCase()} effects are left out`);
      return null;
    }
    if ((e.type === 'LAYER_BLUR' || e.type === 'BACKGROUND_BLUR') && e.blurType === 'PROGRESSIVE') {
      notes.add('progressive blurs are shown as even blurs');
      return { ...e, blurType: 'NORMAL' };
    }
    return e;
  };
  for (const [id, node] of Object.entries(doc.nodes)) {
    const layer = getLayer(doc, id);
    if (!layer) continue;
    nodes[id] = { ...layer, fills: layer.fills.map(paint), strokes: layer.strokes.map(paint), effects: layer.effects.map(effect).filter((e): e is Effect => e !== null) } as LayerNode;
    void node;
  }
  return { doc: { ...doc, nodes: nodes as Document['nodes'] }, notes };
}

export interface Picture {
  png: Uint8Array;
  width: number;
  height: number;
  notes: string[];
}

/** Draws a layer or a page as a PNG, at most `maxSide` pixels on its longer side. */
export async function renderPng(doc: Document, nodeId: NodeId, options: { measurer: TextMeasurer; assets: Record<string, string> | undefined; scale?: number; maxSide?: number; transparent?: boolean }): Promise<Picture> {
  const fonts = await start();
  const env = {
    measurer: options.measurer,
    createCanvas: (): never => {
      throw new NeedsApp();
    },
    encode: (): never => {
      throw new NeedsApp();
    },
    loadAsset: async (hash: string) => {
      const data = options.assets?.[hash];
      const info = doc.assets[hash];
      if (!data || !info) return null;
      const bytes = Buffer.from(data, 'base64');
      return { mimeType: info.mimeType, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
    },
  };
  let notes: string[] = [];
  let svg: string;
  try {
    svg = await svgOf(doc, nodeId, env);
  } catch (error) {
    if (!(error instanceof NeedsApp)) throw error;
    const simple = simplified(doc);
    svg = await svgOf(simple.doc, nodeId, env);
    notes = [...simple.notes];
  }
  const area = exportArea(doc, nodeId);
  const node = getNode(doc, nodeId);
  const background = !options.transparent && area && (node?.type === 'PAGE' || !(getLayer(doc, nodeId)?.fills.some((p) => p.visible))) ? hexOf(area.background) : undefined;
  const width = area?.bounds.width ?? 1;
  const height = area?.bounds.height ?? 1;
  const maxSide = options.maxSide ?? 1600;
  const scale = options.scale ?? Math.min(2, maxSide / Math.max(width, height, 1));
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'zoom', value: Math.max(0.05, scale) },
    background,
    font: { fontBuffers: fonts, defaultFontFamily: 'Inter', sansSerifFamily: 'Inter', loadSystemFonts: false },
  });
  const image = resvg.render();
  const png = image.asPng();
  const result = { png, width: image.width, height: image.height, notes };
  image.free();
  resvg.free();
  return result;
}
