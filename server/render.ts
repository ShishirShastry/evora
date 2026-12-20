/**
 * The app's own code, run by the server: turning a shared document's
 * registers back into a document (src/collab/registers.ts) and drawing its
 * layers with the app's own SVG and PDF export (src/engine/export/). Used by
 * the developer API (server/developer.ts) for file JSON and images of layers.
 *
 * The app's files are TypeScript written for a bundler (imports without an
 * extension, a few constructs Node's type stripping leaves alone), so they are
 * loaded through module hooks (`node:module` registerHooks): an import without
 * an extension finds its `.ts` file, and the app's files have their types
 * stripped in transform mode. Under Vitest, Vite loads them itself.
 *
 * PNG: the SVG is drawn by resvg (`@resvg/resvg-wasm`, WebAssembly) with Inter
 * (`@expo-google-fonts/inter`), when those are installed (they are in a clone
 * with `npm ci`, and in the Docker image and the server bundle); without them
 * a PNG is refused (501) and SVG and PDF still work.
 *
 * What only the app's canvas can draw (glass, grain, texture, noise, effects
 * drawn as pictures in a PDF, pattern and shader fills) is simplified, and the
 * answer says what was (X-Evora-Render-Notes).
 */
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import type { Register } from '../src/collab/protocol.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');

// ------------------------------------------------------------------ the app's modules, typed as far as they are used here

/** A layer or a page of the app's document, as far as the server reads one. */
export interface AppNode {
  id: string;
  type: string;
  name: string;
  parentId?: string | null;
  order?: string;
  visible?: boolean;
  [key: string]: unknown;
}

export interface AppDocument {
  id: string;
  name: string;
  nodes: Record<string, AppNode>;
  assets: Record<string, { mimeType: string; width: number; height: number; name: string }>;
  styles: Record<string, unknown>;
  variables: Record<string, unknown>;
  variableCollections: Record<string, unknown>;
  publication: unknown;
  [key: string]: unknown;
}

interface ExportEnv {
  measurer: unknown;
  createCanvas(width: number, height: number): never;
  encode(): Promise<never>;
  loadAsset(hash: string): Promise<{ mimeType: string; bytes: ArrayBuffer } | null>;
  deflate(bytes: Uint8Array): Promise<Uint8Array>;
}

interface AppModules {
  documentFromRegisters(registers: Iterable<Register>, base: { id: string; name: string }): AppDocument;
  exportOne(doc: AppDocument, target: { nodeId: string; fileName: string; setting: Record<string, unknown> }, env: ExportEnv): Promise<{ file: { bytes: Uint8Array; width: number; height: number }; warnings: string[] }>;
  exportArea(doc: AppDocument, nodeId: string): { pageId: string; bounds: { x: number; y: number; width: number; height: number }; background: { r: number; g: number; b: number } } | null;
  measurer: unknown;
}

let hooked = false;

/** Lets Node load the app's TypeScript: extensionless imports, and transform-mode type stripping for files under src/. */
function installHooks(): void {
  if (hooked) return;
  hooked = true;
  const srcUrl = pathToFileURL(SRC).href;
  // stripTypeScriptTypes warns once that it is experimental; that warning is not worth a line in the server's log.
  const warn = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : warning.message;
    if (/stripTypeScriptTypes/.test(text)) return;
    (warn as (...args: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  registerHooks({
    resolve(specifier, context, next) {
      if (specifier.startsWith('.') && context.parentURL?.startsWith(srcUrl) && !/\.[cm]?[jt]sx?$|\.json$/.test(specifier)) {
        const base = new URL(specifier, context.parentURL);
        for (const ending of ['.ts', '.tsx', '/index.ts']) {
          const candidate = new URL(base.href + ending);
          if (existsSync(fileURLToPath(candidate))) return next(candidate.href, context);
        }
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (url.startsWith(srcUrl) && url.endsWith('.ts')) {
        const source = stripTypeScriptTypes(readFileSync(fileURLToPath(url), 'utf8'), { mode: 'transform', sourceMap: false });
        return { format: 'module', source, shortCircuit: true };
      }
      return next(url, context);
    },
  });
}

let loading: Promise<AppModules> | null = null;

/** The app's modules the server uses, loaded once. Rejects (with the reason) where they cannot be loaded. */
export function appModules(): Promise<AppModules> {
  loading ??= (async () => {
    const underVite = typeof (import.meta as { env?: unknown }).env === 'object' || !!process.env.VITEST;
    if (!underVite) installHooks();
    const load = (path: string): Promise<Record<string, unknown>> => import(pathToFileURL(join(SRC, path)).href) as Promise<Record<string, unknown>>;
    const [registers, exporter, layout] = await Promise.all([load('collab/registers.ts'), load('engine/export/export.ts'), load('core/text/layout.ts')]);
    return {
      documentFromRegisters: registers.documentFromRegisters as AppModules['documentFromRegisters'],
      exportOne: exporter.exportOne as AppModules['exportOne'],
      exportArea: exporter.exportArea as AppModules['exportArea'],
      measurer: layout.approximateMeasurer,
    };
  })();
  loading.catch(() => {
    loading = null;
  });
  return loading;
}

// ------------------------------------------------------------------ rendering

export type RenderFormat = 'png' | 'svg' | 'pdf';

export class RenderError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export interface Rendered {
  bytes: Uint8Array;
  mimeType: string;
  width: number;
  height: number;
  notes: string[];
}

class NeedsCanvas extends Error {}

/** Effects and paints only the app's canvas draws, taken out (and said) so that the rest can be drawn here. */
function simplified(doc: AppDocument): { doc: AppDocument; notes: Set<string> } {
  const notes = new Set<string>();
  const nodes: Record<string, AppNode> = {};
  const paint = (p: Record<string, unknown>): Record<string, unknown> => {
    if (p.type === 'SHADER') {
      notes.add('shader fills are shown as their first colour');
      const colors = p.colors as { r: number; g: number; b: number }[] | undefined;
      return { type: 'SOLID', color: colors?.[0] ?? { r: 0.5, g: 0.5, b: 0.5 }, opacity: p.opacity ?? 1, visible: p.visible ?? true };
    }
    if (p.type === 'PATTERN') {
      notes.add('pattern fills are left out');
      return { type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 0, visible: false };
    }
    return p;
  };
  for (const [id, node] of Object.entries(doc.nodes)) {
    const copy: AppNode = { ...node };
    if (Array.isArray(node.fills)) copy.fills = (node.fills as Record<string, unknown>[]).map(paint);
    if (Array.isArray(node.strokes)) copy.strokes = (node.strokes as Record<string, unknown>[]).map(paint);
    if (Array.isArray(node.effects) && node.effects.length > 0) {
      notes.add('effects (shadows, blurs, glass, grain) are left out');
      copy.effects = [];
    }
    nodes[id] = copy;
  }
  return { doc: { ...doc, nodes }, notes };
}

let resvg: Promise<{ Resvg: new (svg: string, options: Record<string, unknown>) => { render(): { asPng(): Uint8Array; width: number; height: number; free(): void }; free(): void }; fonts: Uint8Array[] } | null> | null = null;

/** resvg and Inter, when installed; null when not. */
function rasterizer(): ReturnType<typeof loadRasterizer> {
  resvg ??= loadRasterizer();
  return resvg;
}

async function loadRasterizer(): Promise<{ Resvg: new (svg: string, options: Record<string, unknown>) => { render(): { asPng(): Uint8Array; width: number; height: number; free(): void }; free(): void }; fonts: Uint8Array[] } | null> {
  try {
    const require = createRequire(join(ROOT, 'package.json'));
    const wasmPath = require.resolve('@resvg/resvg-wasm/index_bg.wasm');
    // A bare specifier (not a path), so that Node picks the package's ES module.
    const name = '@resvg/resvg-wasm';
    const loaded = (await import(name)) as { initWasm?(bytes: Uint8Array): Promise<void>; Resvg?: never; default?: { initWasm(bytes: Uint8Array): Promise<void>; Resvg: never } };
    const module = (loaded.initWasm ? loaded : loaded.default) as { initWasm(bytes: Uint8Array): Promise<void>; Resvg: never };
    await module.initWasm(readFileSync(wasmPath));
    const fonts: Uint8Array[] = [];
    for (const face of ['400Regular/Inter_400Regular.ttf', '400Regular_Italic/Inter_400Regular_Italic.ttf', '500Medium/Inter_500Medium.ttf', '600SemiBold/Inter_600SemiBold.ttf', '700Bold/Inter_700Bold.ttf', '800ExtraBold/Inter_800ExtraBold.ttf', '300Light/Inter_300Light.ttf']) {
      try {
        fonts.push(readFileSync(require.resolve(`@expo-google-fonts/inter/${face}`)));
      } catch {
        // A face that is not there: text in it falls back to another.
      }
    }
    return { Resvg: module.Resvg, fonts };
  } catch {
    return null;
  }
}

/** The largest picture drawn, in pixels on its longer side and in all. */
export const RENDER_LIMITS = { maxSide: 16_384, maxPixels: 64 * 1024 * 1024 };

/**
 * Draws a layer (or a whole page) of a document as PNG, SVG or PDF at a scale.
 * `asset` gives the bytes of an image the document uses.
 */
export async function renderNode(doc: AppDocument, nodeId: string, format: RenderFormat, scale: number, asset: (hash: string) => Uint8Array | null): Promise<Rendered> {
  const modules = await appModules();
  const node = doc.nodes[nodeId];
  if (!node) throw new RenderError(404, `There is no node ${nodeId} in this file`);
  const area = modules.exportArea(doc, nodeId);
  if (!area || area.bounds.width <= 0 || area.bounds.height <= 0) throw new RenderError(400, `“${node.name}” has nothing in it to draw`);
  const width = Math.ceil(area.bounds.width * scale);
  const height = Math.ceil(area.bounds.height * scale);
  if (format === 'png' && (width > RENDER_LIMITS.maxSide || height > RENDER_LIMITS.maxSide || width * height > RENDER_LIMITS.maxPixels))
    throw new RenderError(400, `At this scale the picture would be ${width} × ${height} pixels, more than is drawn (${RENDER_LIMITS.maxSide} on a side, ${RENDER_LIMITS.maxPixels / 1024 / 1024} million in all): use a smaller scale`);

  const env: ExportEnv = {
    measurer: modules.measurer,
    createCanvas: () => {
      throw new NeedsCanvas();
    },
    encode: () => Promise.reject(new NeedsCanvas()),
    loadAsset: async (hash) => {
      const info = doc.assets[hash];
      const bytes = info ? asset(hash) : null;
      return bytes && info ? { mimeType: info.mimeType, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer } : null;
    },
    deflate: async (bytes) => new Uint8Array(deflateSync(bytes)),
  };
  // SVG for PNG too: resvg draws it at the scale asked for.
  const setting = (fileFormat: 'SVG' | 'PDF', at: number) => ({ format: fileFormat, constraint: { type: 'SCALE', value: at }, suffix: '', background: false, quality: 1, svgIds: false, pdfContent: 'VECTOR', pdfText: 'TEXT' });
  const fileFormat = format === 'pdf' ? 'PDF' : 'SVG';
  const exportScale = format === 'svg' ? scale : 1;
  let notes: string[] = [];
  let out: { file: { bytes: Uint8Array; width: number; height: number }; warnings: string[] };
  try {
    out = await modules.exportOne(doc, { nodeId, fileName: 'render', setting: setting(fileFormat, exportScale) }, env);
  } catch (error) {
    if (!(error instanceof NeedsCanvas) && !(error instanceof Error && /canvas|OffscreenCanvas|document is not defined|createImageBitmap/i.test(error.message))) throw error;
    const simple = simplified(doc);
    out = await modules.exportOne(simple.doc, { nodeId, fileName: 'render', setting: setting(fileFormat, exportScale) }, env);
    notes = [...simple.notes];
  }
  notes.push(...out.warnings);
  if (format === 'svg') return { bytes: out.file.bytes, mimeType: 'image/svg+xml', width: out.file.width, height: out.file.height, notes };
  if (format === 'pdf') return { bytes: out.file.bytes, mimeType: 'application/pdf', width: area.bounds.width, height: area.bounds.height, notes };

  const raster = await rasterizer();
  if (!raster) throw new RenderError(501, 'PNG images need @resvg/resvg-wasm, which this server does not have: ask for SVG or PDF, or install it (npm ci)');
  const page = node.type === 'PAGE' || !(Array.isArray(node.fills) && (node.fills as { visible?: boolean }[]).some((p) => p.visible !== false));
  const bg = area.background;
  const hex = (v: number): string => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  const drawer = new raster.Resvg(new TextDecoder().decode(out.file.bytes), {
    fitTo: { mode: 'zoom', value: scale },
    background: page && node.type === 'PAGE' ? `#${hex(bg.r)}${hex(bg.g)}${hex(bg.b)}` : undefined,
    font: { fontBuffers: raster.fonts, defaultFontFamily: 'Inter', sansSerifFamily: 'Inter', loadSystemFonts: false },
  });
  const image = drawer.render();
  const png = image.asPng();
  const result = { bytes: png, mimeType: 'image/png', width: image.width, height: image.height, notes };
  image.free();
  drawer.free();
  return result;
}

/** A shared document as the app would build it from its registers. */
export async function buildDocument(registers: Iterable<Register>, base: { id: string; name: string }): Promise<AppDocument> {
  const modules = await appModules();
  return modules.documentFromRegisters(registers, base);
}
