// The Evora MCP server's tools: AI agents (Claude, Claude Code, Cursor and
// others) create and edit Evora designs with them.
//
// Two places a design can be:
// - the design open in the Evora desktop app, live: changes appear at once,
//   each call is one step the person can undo (mcp/live.ts);
// - .evora files in one folder (the workspace), which the app opens.
//
// A tool works on the open design when no "path" is given, and on the file
// otherwise (or on the open design, if that file is the one open in the app).

import { promises as fs } from 'node:fs';
import path from 'node:path';
import {
  applyAutoLayout,
  codeConnectFor,
  composeFor,
  createDocument,
  cssFor,
  fitTextLayers,
  fitVectors,
  getChildIds,
  getLayer,
  getNode,
  getPages,
  LAYER_TYPES,
  listCollections,
  listStyles,
  listVariables,
  normalizeGroups,
  parseFileText,
  repairDocument,
  restoreLayout,
  serializeFile,
  swiftFor,
  toFile,
  type Document,
  type FileMeta,
  type LayerNode,
  type NodeId,
  type Paint,
  type TextMeasurer,
} from '../src/core';
import { ExportError, svgOf } from '../src/engine/export/export';
import { exportReactFiles } from '../src/engine/export/react';
import { fontMeasurer } from './fonts.ts';
import { designGuide } from './guide.ts';
import { addAsset, fetchImage, imageAsset, workspaceReader, type ImageAsset } from './images.ts';
import { AppConflict, AppLink, AppUnavailable, type AppDocument, type AppStatus } from './live.ts';
import { addTree, componentList, OPERATIONS, operationList, updateLayers, type OpState } from './ops.ts';
import { renderPng } from './render.ts';
import { EFFECT_NAMES, FRIENDLY_KEYS, hexOf, imageSources, INTERNAL_KEYS, isPlainObject, layerDefaults, newContext, PAINT_TYPES, resolveId, ToolError, type Spec } from './specs.ts';

export { ToolError } from './specs.ts';

export interface ToolResult {
  content: ({ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string })[];
  isError?: boolean;
}

export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run(args: Record<string, unknown>): Promise<ToolResult>;
}

// ---------------------------------------------------------------- images

const assetReader = ({ doc, assetData }: Pick<Loaded, 'doc' | 'assetData'>) => async (hash: string): Promise<{ mimeType: string; bytes: ArrayBuffer } | null> => {
  const data = assetData?.[hash];
  const info = doc.assets[hash];
  if (!data || !info) return null;
  const bytes = Buffer.from(data, 'base64');
  return { mimeType: info.mimeType, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer };
};

// ---------------------------------------------------------------- text sizes

const NARROW = new Set("il.,:;'|!ftjrI()[]");

/**
 * Text in Inter, Evora's font, measured from the font itself (mcp/fonts.ts),
 * so text and auto layout come out at the sizes the app draws them.
 */
export const interMeasurer: TextMeasurer = fontMeasurer;

/** Rough Inter widths without the font: per-character estimates. Kept for comparison. */
export const estimateMeasurer: TextMeasurer = {
  width(text, style) {
    let em = 0;
    let count = 0;
    for (const ch of text) {
      count++;
      if (ch === ' ') em += 0.28;
      else if (NARROW.has(ch)) em += 0.31;
      else if ('mwMW@%'.includes(ch)) em += 0.86;
      else if (ch >= 'A' && ch <= 'Z') em += 0.68;
      else if (ch >= '0' && ch <= '9') em += 0.6;
      else em += 0.56;
    }
    const weight = 1 + Math.max(0, style.fontWeight - 400) / 2000;
    return em * style.fontSize * weight + count * style.letterSpacing;
  },
  metrics: (style) => ({ ascent: style.fontSize * 0.97, descent: style.fontSize * 0.24 }),
};

// ----------------------------------------------------------------- outline

const round = (v: number) => Math.round(v * 100) / 100;

function describePaints(paints: readonly Paint[]): string | undefined {
  const visible = paints.filter((p) => p.visible);
  const first = visible[0];
  if (!first) return undefined;
  const more = visible.length > 1 ? ' (+more)' : '';
  if (first.type === 'SOLID') return hexOf(first.color) + (first.opacity < 1 ? ` at ${Math.round(first.opacity * 100)}%` : '') + more;
  return (first.type === 'IMAGE' ? 'image' : first.type === 'PATTERN' ? 'pattern' : first.type === 'SHADER' ? `shader (${first.preset.toLowerCase().replace(/_/g, ' ')})` : first.type.toLowerCase().replace('_', ' ')) + more;
}

function outline(doc: Document, id: NodeId, depth: number): Record<string, unknown> {
  const node = getLayer(doc, id) as LayerNode;
  const out: Record<string, unknown> = { id, type: node.type, name: node.name, x: round(node.x), y: round(node.y), width: round(node.width), height: round(node.height) };
  if (node.type === 'FRAME' && node.kind !== 'FRAME') out.kind = node.kind;
  if (!node.visible) out.hidden = true;
  if (node.rotation) out.rotation = round(node.rotation);
  if (node.opacity < 1) out.opacity = round(node.opacity);
  const fill = describePaints(node.fills);
  if (fill) out.fill = fill;
  const stroke = describePaints(node.strokes);
  if (stroke) out.stroke = `${stroke}, ${node.strokeWeight}px`;
  if ('cornerRadius' in node && node.cornerRadius) out.cornerRadius = node.cornerRadius;
  if (node.effects.length) out.effects = node.effects.map((e) => e.type);
  if (node.type === 'TEXT') {
    out.text = node.characters.length > 300 ? node.characters.slice(0, 300) + '…' : node.characters;
    out.font = `${node.fontFamily} ${node.fontWeight} ${node.fontSize}px`;
  }
  if (node.type === 'FRAME' && node.layoutMode !== 'NONE') {
    out.layout = {
      direction: node.layoutMode,
      gap: node.itemSpacing,
      padding: [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft],
      align: node.primaryAxisAlignItems,
      crossAlign: node.counterAxisAlignItems,
      ...(node.layoutWrap === 'WRAP' ? { wrap: true } : {}),
    };
  }
  if (node.layoutSizingHorizontal !== 'FIXED' || node.layoutSizingVertical !== 'FIXED') out.sizing = `${node.layoutSizingHorizontal} x ${node.layoutSizingVertical}`;
  if (node.reactions.length) out.interactions = node.reactions.length;
  if (Object.keys(node.boundVariables).length) out.variables = Object.keys(node.boundVariables);
  const children = getChildIds(doc, id);
  if (children.length) out.children = depth > 0 ? children.map((child) => outline(doc, child, depth - 1)) : `${children.length} layers (read with a larger depth)`;
  return out;
}

// --------------------------------------------------------------- workspace

export interface Loaded {
  doc: Document;
  meta: FileMeta;
  assetData?: Record<string, string>;
}

/** The folder the agent may read and write .evora files in. */
export class Workspace {
  readonly root: string;
  private queues = new Map<string, Promise<unknown>>();

  constructor(root: string) {
    this.root = path.resolve(root);
  }

  resolve(file: unknown, extension: string | null = '.evora'): string {
    if (typeof file !== 'string' || !file.trim()) throw new ToolError('"path" is required: a file path inside the workspace, such as "designs/home.evora".');
    const abs = path.resolve(this.root, file);
    if (abs !== this.root && !abs.startsWith(this.root + path.sep)) throw new ToolError(`"${file}" is outside the workspace (${this.root}).`);
    if (extension && path.extname(abs).toLowerCase() !== extension) throw new ToolError(`"${file}" must end in ${extension}.`);
    return abs;
  }

  relative(abs: string): string {
    return path.relative(this.root, abs).split(path.sep).join('/');
  }

  async load(abs: string): Promise<Loaded> {
    let text: string;
    try {
      text = await fs.readFile(abs, 'utf8');
    } catch {
      throw new ToolError(`There is no file at "${this.relative(abs)}". Use list_files to see the files, or create_file to make one.`);
    }
    return loadedFromText(text);
  }

  async save(abs: string, loaded: Loaded): Promise<void> {
    const file = toFile(loaded.doc, { createdAt: loaded.meta.createdAt, updatedAt: new Date().toISOString() });
    if (loaded.assetData && Object.keys(loaded.assetData).length) file.assetData = loaded.assetData;
    await fs.mkdir(path.dirname(abs), { recursive: true });
    const temp = `${abs}.${process.pid}.tmp`;
    await fs.writeFile(temp, serializeFile(file));
    await fs.rename(temp, abs);
  }

  /** Runs one change to a file at a time, so parallel calls don't overwrite each other. */
  edit<T>(abs: string, change: (loaded: Loaded) => T | Promise<T>): Promise<T> {
    const run = (this.queues.get(abs) ?? Promise.resolve()).catch(() => undefined).then(async () => {
      const loaded = await this.load(abs);
      const result = await change(loaded);
      await this.save(abs, loaded);
      return result;
    });
    this.queues.set(abs, run);
    return run;
  }

  async list(): Promise<string[]> {
    const found: string[] = [];
    const walk = async (dir: string, depth: number) => {
      if (depth > 5 || found.length >= 500) return;
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) await walk(full, depth + 1);
        else if (entry.name.toLowerCase().endsWith('.evora')) found.push(this.relative(full));
      }
    };
    await walk(this.root, 0);
    return found.sort();
  }
}

function loadedFromText(text: string): Loaded {
  const { file } = parseFileText(text);
  const raw = JSON.parse(text) as { assetData?: Record<string, string> };
  return { doc: file.document, meta: file.meta, assetData: raw.assetData };
}

// ---------------------------------------------------------------- sessions

interface ChangeOutcome<T> {
  result: T;
  select?: NodeId[];
  page?: NodeId | null;
  assets?: ImageAsset[];
}

/** Where one call works: a file, or the design open in the app. */
interface Session {
  live: boolean;
  where: string;
  load(): Promise<Loaded>;
  /** Changes the design as one step. */
  edit<T>(label: string, change: (loaded: Loaded) => Promise<ChangeOutcome<T>>): Promise<T>;
}

function fileSession(workspace: Workspace, abs: string): Session {
  return {
    live: false,
    where: workspace.relative(abs),
    load: () => workspace.load(abs),
    edit: (_label, change) => workspace.edit(abs, async (loaded) => (await change(loaded)).result),
  };
}

let liveQueue: Promise<unknown> = Promise.resolve();

function liveSession(link: AppLink, status: AppStatus): Session {
  return {
    live: true,
    where: `the design open in Evora ("${status.name ?? 'Untitled'}")`,
    load: async () => loadedFromText((await link.call<AppDocument>('getDocument')).text),
    edit<T>(label: string, change: (loaded: Loaded) => Promise<ChangeOutcome<T>>): Promise<T> {
      const run = liveQueue.catch(() => undefined).then(async () => {
        // If the person changes the design while this runs, it is done again on what they have now.
        for (let attempt = 0; ; attempt++) {
          const current = await link.call<AppDocument>('getDocument');
          const loaded = loadedFromText(current.text);
          const out = await change(loaded);
          const assets: Record<string, string> = {};
          for (const asset of out.assets ?? []) assets[asset.hash] = asset.base64;
          try {
            await link.call('commit', {
              revision: current.revision,
              label,
              text: serializeFile(toFile(loaded.doc, loaded.meta)),
              assets,
              select: out.select?.length ? out.select : null,
              page: out.page ?? null,
            });
            return out.result;
          } catch (error) {
            if (error instanceof AppConflict && attempt < 3) continue;
            throw error;
          }
        }
      });
      liveQueue = run;
      return run;
    },
  };
}

/** Lays out text and auto layout again after a change, and fits groups and vectors, as the editor does. */
function settle(previous: Document, doc: Document): Document {
  const next = normalizeGroups(fitVectors(previous, doc));
  return applyAutoLayout(fitTextLayers(previous, next, interMeasurer), interMeasurer);
}

/** Checks a changed design the way Evora checks a file it opens; any repair it would need is a mistake in what was asked. */
export function check(doc: Document): void {
  const { repairs } = repairDocument(JSON.parse(JSON.stringify(doc)));
  if (repairs.length) throw new ToolError(`That would leave the design invalid, so nothing was changed:\n- ${repairs.slice(0, 12).join('\n- ')}${repairs.length > 12 ? `\n- …and ${repairs.length - 12} more` : ''}`);
}

// ------------------------------------------------------------------- tools

const text = (value: unknown): ToolResult => ({ content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value, null, 2) }] });

function pageOrLayer(doc: Document, id: unknown, what: string): NodeId {
  if (typeof id !== 'string' || !getNode(doc, id)) throw new ToolError(`There is no ${what} with the id ${JSON.stringify(id)}. Use read_file to see the ids.`);
  return id;
}

/** Raw node data for the agent, with colours as hex. */
function plain(node: unknown): unknown {
  return JSON.parse(JSON.stringify(node, (_key, value) => (value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 3 && 'r' in value && 'g' in value && 'b' in value ? hexOf(value) : value)));
}

export function createTools(workspace: Workspace, link: AppLink = new AppLink()): Tool[] {
  /** A layer as React files: written to a folder, or shown when none is given. */
  async function reactCode(loaded: Loaded, id: NodeId, args: Record<string, unknown>): Promise<ToolResult> {
    if (!getLayer(loaded.doc, id)) throw new ToolError('Pick a layer, such as a top-level frame or a component, not a page.');
    const folder = args.saveTo === undefined ? null : workspace.resolve(args.saveTo, null);
    const noCanvas = (): never => {
      throw new ExportError('Only the Evora app can draw this.');
    };
    // As when the app opens the file: instances have the layers of their components, and everything has its size.
    const doc = restoreLayout({ ...loaded.doc, nodes: {} }, loaded.doc, interMeasurer);
    const { name, files, notes } = await exportReactFiles(
      doc,
      id,
      { styling: args.styling === 'tailwind' ? 'TAILWIND' : 'CSS', picture: async (alone, layer) => (await renderPng(alone, layer, { measurer: interMeasurer, assets: loaded.assetData, scale: 2, transparent: true })).png },
      { measurer: interMeasurer, createCanvas: noCanvas, encode: noCanvas, loadAsset: assetReader(loaded) },
    );
    const code = files.filter((file) => /\.tsx?$|\.css$/.test(file.path)).map((file) => `// ${file.path}\n${Buffer.from(file.bytes).toString('utf8')}`).join('\n');
    const pictures = files.length - files.filter((file) => /\.tsx?$|\.css$/.test(file.path)).length;
    const remarks = notes.map((note) => `\nNote: ${note}`).join('');
    if (!folder) {
      const left = pictures > 0 ? `\n${pictures} picture${pictures === 1 ? ' is' : 's are'} not shown here; give "saveTo" to write them too.` : '';
      return text((code.length > 200_000 ? `The code of ${name} is ${Math.round(code.length / 1024)} KB, too large to show; write it with "saveTo" instead.` : code) + left + remarks);
    }
    for (const file of files) {
      const out = path.join(folder, file.path);
      await fs.mkdir(path.dirname(out), { recursive: true });
      await fs.writeFile(out, file.bytes);
    }
    return text(`${name}: ${files.length} files written to ${workspace.relative(folder) || '.'}: ${files.map((file) => file.path).join(', ')}${remarks}`);
  }

  const pathProp = {
    path: { type: 'string', description: 'A .evora file in the workspace folder. Leave it out to work on the design open in the Evora app (changes appear there at once).' },
  };

  async function appStatus(): Promise<AppStatus | null> {
    try {
      return await link.call<AppStatus>('status', {}, 3000);
    } catch {
      return null;
    }
  }

  async function session(args: Spec): Promise<Session> {
    if (args.path === undefined || args.path === null || args.path === '') {
      const status = await appStatus();
      if (!status) throw new ToolError('The Evora app is not open, so give a "path" to a .evora file in the workspace (list_files shows them), or ask the person to open Evora.');
      if (!status.editor) throw new ToolError('Evora is open but no design is open in it. Use open_in_app with a "path", or ask the person to open one.');
      return liveSession(link, status);
    }
    const abs = workspace.resolve(args.path);
    const status = await appStatus();
    if (status?.editor && status.path && path.resolve(status.path) === abs) return liveSession(link, status);
    return fileSession(workspace, abs);
  }

  /** Runs a change: images first, then the change, then layout, checks and saving, as one step. */
  async function change<T>(args: Spec, label: string, fn: (state: OpState) => T): Promise<{ result: T; where: string; live: boolean }> {
    const s = await session(args);
    const result = await s.edit(label, async (loaded) => {
      const state: OpState = { doc: loaded.doc, ctx: newContext(), measurer: interMeasurer, select: [], page: null };
      // Images named in the call are brought in first.
      const assets: ImageAsset[] = [];
      const reader = workspaceReader((file) => workspace.resolve(file, null));
      for (const src of imageSources(args)) {
        const { bytes, name } = await fetchImage(src, reader);
        const asset = await imageAsset(bytes, name);
        state.doc = addAsset(state.doc, asset);
        state.ctx.images.set(src, asset.hash);
        assets.push(asset);
        loaded.assetData = { ...(loaded.assetData ?? {}), [asset.hash]: asset.base64 };
      }
      const before = state.doc;
      const out = fn(state);
      const settled = settle(before, state.doc);
      check(settled);
      loaded.doc = settled;
      return { result: out, select: state.select, page: state.page, assets };
    });
    return { result, where: s.where, live: s.live };
  }

  const layerSpecSchema: Record<string, unknown> = {
    type: 'object',
    required: ['type'],
    description:
      'A layer. Friendly keys: ' +
      FRIENDLY_KEYS.join(', ') +
      '. Any other property by its schema name (see get_capabilities), e.g. "blendMode", "isMask", "dashPattern", "constraints", "minWidth", "arcSweep", "pointCount", "listType", "textCase", "overflow", "scrollBehavior". Colours are hex.',
    properties: {
      type: { type: 'string', enum: [...LAYER_TYPES, 'INSTANCE'] },
      ref: { type: 'string', description: 'A name for this layer within the call; later layers and operations refer to it as "$name".' },
      name: { type: 'string' },
      x: { type: 'number' },
      y: { type: 'number' },
      width: { type: 'number' },
      height: { type: 'number' },
      fill: { description: 'A colour ("#7C5CFF", "#7C5CFF80", "rgba(...)", "white"), a paint {type: SOLID|GRADIENT_LINEAR|GRADIENT_RADIAL|GRADIENT_ANGULAR|GRADIENT_DIAMOND|IMAGE|PATTERN|SHADER, ...}, a list of paints (bottom first), or "none". For text, the text colour.' },
      stroke: { description: 'A colour or paint(s), or {color, weight, align: INSIDE|CENTER|OUTSIDE, dash: [4, 2], cap, join, sides: {top, right, bottom, left}}.' },
      shadow: { description: 'A drop shadow {x, y, blur, spread, color} or a list of them, or "none".' },
      effects: { type: 'array', description: 'Effects: {type: DROP_SHADOW|INNER_SHADOW|LAYER_BLUR|BACKGROUND_BLUR|NOISE|TEXTURE|GLASS, ...}. Blurs take "progressive": true with startRadius, startOffset, endOffset.' },
      cornerRadius: { description: 'One radius, or [topLeft, topRight, bottomRight, bottomLeft].' },
      layout: { type: 'object', description: 'Frames: auto layout {direction: HORIZONTAL|VERTICAL, gap (or "auto"), lineGap, padding, align: MIN|CENTER|MAX|SPACE_BETWEEN, crossAlign: MIN|CENTER|MAX|BASELINE, wrap, reversed}.' },
      widthSizing: { type: 'string', enum: ['FIXED', 'HUG', 'FILL'] },
      heightSizing: { type: 'string', enum: ['FIXED', 'HUG', 'FILL'] },
      text: { type: 'string', description: 'TEXT: the words; \\n for a new line.' },
      textRanges: { type: 'array', description: 'TEXT: parts styled differently: [{match: "free", fontWeight: 700, color: "#7C5CFF"}] or [{start, end, ...}].' },
      path: { type: 'string', description: 'VECTOR: SVG path data, e.g. "M0 0 L24 12 L0 24 Z".' },
      image: { description: 'An image fill: a web address, a workspace file, a data: URL, or {src, scaleMode: FILL|FIT|CROP|TILE, exposure, contrast, saturation}.' },
      component: { description: 'true makes this layer a component; for type INSTANCE, the component\'s id or "$ref".' },
      children: { type: 'array', items: { type: 'object' }, description: 'FRAME, GROUP and BOOLEAN_OPERATION: layers inside.' },
    },
    additionalProperties: true,
  };

  return [
    {
      name: 'status',
      description: 'Says whether the Evora app is open (and which design), and which workspace folder this server uses. Start here.',
      inputSchema: { type: 'object', properties: {} },
      async run() {
        const app = await appStatus();
        return text({
          app: app ? { running: true, design: app.editor ? { name: app.name, path: app.path, page: app.pageId, selection: app.selection } : null, version: app.version } : { running: false },
          workspace: workspace.root,
          next: app?.editor
            ? 'Tools without "path" work on the design open in Evora; the person sees each change at once and can undo it.'
            : 'Use create_file with "open": true, or work on files with "path".',
        });
      },
    },
    {
      name: 'list_files',
      description: 'Lists the Evora design files (.evora) in the workspace folder.',
      inputSchema: { type: 'object', properties: {} },
      async run() {
        const files = await workspace.list();
        return text(files.length ? { workspace: workspace.root, files } : `There are no .evora files in ${workspace.root} yet. Use create_file to start one.`);
      },
    },
    {
      name: 'create_file',
      description: 'Creates a new, empty Evora design file with one page, and returns the page id. With "open": true it opens in the Evora app too, and later calls without "path" build in it live.',
      inputSchema: { type: 'object', required: ['path'], properties: { ...pathProp, name: { type: 'string', description: "The design's name. Defaults to the file name." }, open: { type: 'boolean' } } },
      async run(args) {
        const abs = workspace.resolve(args.path);
        const exists = await fs.stat(abs).then(() => true, () => false);
        if (exists) throw new ToolError(`"${workspace.relative(abs)}" already exists. Pick another name, or edit it.`);
        const name = typeof args.name === 'string' && args.name.trim() ? args.name.trim() : path.basename(abs, '.evora');
        const doc = createDocument(name);
        const now = new Date().toISOString();
        await workspace.save(abs, { doc, meta: { createdAt: now, updatedAt: now } });
        const page = getPages(doc)[0]!;
        let opened: boolean | undefined;
        if (args.open === true) opened = await link.call('openPath', { path: abs }).then(() => true, () => false);
        return text({
          path: workspace.relative(abs),
          pages: [{ id: page.id, name: page.name }],
          ...(opened === undefined ? {} : { openInApp: opened }),
          next: 'Add a FRAME to the page (1440 x 1024 for a desktop screen, 390 x 844 for a phone) and build inside it. get_design_guide has advice and examples.',
        });
      },
    },
    {
      name: 'open_in_app',
      description: 'Opens a .evora file of the workspace in the Evora app, so the person sees it, and later calls without "path" change it live.',
      inputSchema: { type: 'object', required: ['path'], properties: pathProp },
      async run(args) {
        const abs = workspace.resolve(args.path);
        const exists = await fs.stat(abs).then(() => true, () => false);
        if (!exists) throw new ToolError(`There is no file at "${workspace.relative(abs)}".`);
        try {
          await link.call('openPath', { path: abs });
        } catch (error) {
          if (error instanceof AppUnavailable) throw new ToolError('The Evora app is not open. Ask the person to start it, then try again.');
          throw error;
        }
        return text(`Opened ${workspace.relative(abs)} in Evora.`);
      },
    },
    {
      name: 'read_file',
      description: 'Shows a design: its pages, and the layers on one page as a tree with ids, positions, sizes, colours, text and auto layout.',
      inputSchema: {
        type: 'object',
        properties: { ...pathProp, pageId: { type: 'string', description: 'Defaults to the first page (or, in the app, the page shown).' }, depth: { type: 'number', description: 'How many levels of layers to show. Defaults to 6.' } },
      },
      async run(args) {
        const s = await session(args);
        const { doc } = await s.load();
        const pages = getPages(doc);
        const shown = s.live ? (await appStatus())?.pageId : null;
        const pageId = args.pageId !== undefined ? pageOrLayer(doc, args.pageId, 'page') : (shown ?? pages[0]?.id);
        if (!pageId || !pages.some((p) => p.id === pageId)) throw new ToolError(`${JSON.stringify(args.pageId)} is not a page id.`);
        const depth = typeof args.depth === 'number' ? Math.max(0, Math.min(20, Math.floor(args.depth))) : 6;
        return text({
          name: doc.name,
          where: s.where,
          pages: pages.map((p) => ({ id: p.id, name: p.name })),
          page: pageId,
          layers: getChildIds(doc, pageId).map((id) => outline(doc, id, depth - 1)),
        });
      },
    },
    {
      name: 'get_nodes',
      description: 'Gives the full data of layers (every property, by schema name; colours in hex), or of the selection in the app.',
      inputSchema: { type: 'object', properties: { ...pathProp, ids: { type: 'array', items: { type: 'string' }, description: 'Defaults to what is selected in the app.' } } },
      async run(args) {
        const s = await session(args);
        const { doc } = await s.load();
        const wanted = Array.isArray(args.ids) ? args.ids.map(String) : s.live ? ((await appStatus())?.selection ?? []) : [];
        if (!wanted.length) throw new ToolError('Give "ids" (or select layers in the app).');
        return text(wanted.map((id) => plain(doc.nodes[pageOrLayer(doc, id, 'layer')])));
      },
    },
    {
      name: 'find_nodes',
      description: 'Finds layers by name (part of it, any case), type, text, or component kind, on one page or all.',
      inputSchema: { type: 'object', properties: { ...pathProp, name: { type: 'string' }, type: { type: 'string' }, text: { type: 'string' }, kind: { type: 'string', enum: ['COMPONENT', 'COMPONENT_SET', 'INSTANCE'] }, pageId: { type: 'string' }, limit: { type: 'number' } } },
      async run(args) {
        const { doc } = await (await session(args)).load();
        const name = typeof args.name === 'string' ? args.name.toLowerCase() : null;
        const words = typeof args.text === 'string' ? args.text.toLowerCase() : null;
        const limit = typeof args.limit === 'number' ? args.limit : 100;
        const found: Record<string, unknown>[] = [];
        for (const node of Object.values(doc.nodes)) {
          const layer = getLayer(doc, node.id);
          if (!layer) continue;
          if (name && !layer.name.toLowerCase().includes(name)) continue;
          if (typeof args.type === 'string' && layer.type !== args.type.toUpperCase()) continue;
          if (words && !(layer.type === 'TEXT' && layer.characters.toLowerCase().includes(words))) continue;
          if (typeof args.kind === 'string' && !(layer.type === 'FRAME' && layer.kind === args.kind)) continue;
          if (typeof args.pageId === 'string') {
            let at = getNode(doc, layer.parentId);
            while (at && at.parentId !== null) at = getNode(doc, at.parentId);
            if (at?.id !== args.pageId) continue;
          }
          found.push({ id: layer.id, type: layer.type, name: layer.name, parent: layer.parentId, ...(layer.type === 'TEXT' ? { text: layer.characters.slice(0, 80) } : {}) });
          if (found.length >= limit) break;
        }
        return text({ found });
      },
    },
    {
      name: 'get_design_system',
      description: "Lists the design's components (with variants and properties), styles, and variable collections with their modes and variables. Use them when building, so designs stay consistent.",
      inputSchema: { type: 'object', properties: pathProp },
      async run(args) {
        const { doc } = await (await session(args)).load();
        return text({
          components: componentList(doc),
          styles: listStyles(doc).map((st) => ({ id: st.id, name: st.name, type: st.type, description: st.description || undefined })),
          collections: listCollections(doc).map((c) => ({
            id: c.id,
            name: c.name,
            modes: c.modes,
            variables: listVariables(doc, c.id).map((v) => ({ id: v.id, name: v.name, type: v.type, values: plain(v.valuesByMode) })),
          })),
        });
      },
    },
    {
      name: 'add_layers',
      description:
        'Adds layers to a page or inside a frame, as a nested tree, in one call: frames with auto layout, text (with styled ranges), shapes, vectors from SVG paths, images, gradients, shaders, effects, components and instances. Returns the new ids. ' +
        'Without "path" it builds in the design open in Evora, live, as one undoable step.',
      inputSchema: {
        type: 'object',
        required: ['parentId', 'layers'],
        properties: { ...pathProp, parentId: { type: 'string', description: 'A page id or a frame id.' }, index: { type: 'number', description: 'Where among its children (0 = bottom). Defaults to the top.' }, layers: { type: 'array', items: layerSpecSchema } },
      },
      async run(args) {
        const out = await change(args, 'Add layers (AI)', (state) => addTree(state, resolveId(state.ctx, args.parentId, 'parentId'), args.layers, typeof args.index === 'number' ? args.index : undefined));
        return text({ added: out.result, where: out.where });
      },
    },
    {
      name: 'update_layers',
      description: 'Changes existing layers: any property add_layers takes, friendly or by schema name, plus "variant" and "props" for instances.',
      inputSchema: {
        type: 'object',
        required: ['updates'],
        properties: { ...pathProp, updates: { type: 'array', items: { type: 'object', required: ['id'], properties: { id: { type: 'string' } }, additionalProperties: true } } },
      },
      async run(args) {
        const out = await change(args, 'Change layers (AI)', (state) => updateLayers(state, args.updates));
        return text(`Changed ${out.result} layer${out.result === 1 ? '' : 's'} in ${out.where}.`);
      },
    },
    {
      name: 'delete_layers',
      description: 'Deletes layers and everything inside them.',
      inputSchema: { type: 'object', required: ['ids'], properties: { ...pathProp, ids: { type: 'array', items: { type: 'string' } } } },
      async run(args) {
        if (!Array.isArray(args.ids) || args.ids.length === 0) throw new ToolError('"ids" must be a list of layer ids.');
        await change(args, 'Delete layers (AI)', (state) => {
          for (const id of args.ids as unknown[]) {
            const checked = pageOrLayer(state.doc, id, 'layer');
            if (!getLayer(state.doc, checked)) throw new ToolError(`${checked} is a page; pages are deleted with edit_design's delete_page.`);
          }
          return OPERATIONS.delete!.run(state, { ids: args.ids });
        });
        return text(`Deleted ${args.ids.length} layer${args.ids.length === 1 ? '' : 's'}.`);
      },
    },
    {
      name: 'add_page',
      description: 'Adds a page to a design and returns its id.',
      inputSchema: { type: 'object', properties: { ...pathProp, name: { type: 'string' } } },
      async run(args) {
        const out = await change(args, 'Add page (AI)', (state) => OPERATIONS.add_page!.run(state, { name: args.name }) as { id: string });
        return text({ id: out.result.id });
      },
    },
    {
      name: 'edit_design',
      description:
        'Runs any number of operations in order, as ONE step (all or nothing; one undo in the app). Operations: ' +
        Object.keys(OPERATIONS).join(', ') +
        '. Each is {"op": "<name>", ...args}; "as": "name" keeps a returned id for later operations as "$name". get_capabilities lists every operation with its arguments.',
      inputSchema: {
        type: 'object',
        required: ['operations'],
        properties: {
          ...pathProp,
          label: { type: 'string', description: "What the step is called in the app's undo history." },
          operations: { type: 'array', items: { type: 'object', required: ['op'], properties: { op: { type: 'string', enum: Object.keys(OPERATIONS) } }, additionalProperties: true } },
        },
      },
      async run(args) {
        if (!Array.isArray(args.operations) || !args.operations.length) throw new ToolError('"operations" must be a list of {"op": ..., ...}.');
        const out = await change(args, typeof args.label === 'string' ? args.label : 'Edit (AI)', (state) =>
          (args.operations as unknown[]).map((raw, i) => {
            if (!isPlainObject(raw) || typeof raw.op !== 'string') throw new ToolError(`operations[${i}] needs an "op".`);
            const op = OPERATIONS[raw.op];
            if (!op) throw new ToolError(`operations[${i}]: there is no operation "${raw.op}". They are: ${Object.keys(OPERATIONS).join(', ')}.`);
            try {
              return { op: raw.op, result: op.run(state, raw) };
            } catch (error) {
              if (error instanceof ToolError) throw new ToolError(`operations[${i}] (${raw.op}): ${error.message}`);
              throw error;
            }
          }),
        );
        return text({ done: out.result, where: out.where });
      },
    },
    {
      name: 'render',
      description:
        'Draws a layer (usually a screen frame) or a page as a PNG picture, so you can SEE the result and fix what looks wrong. In the app the picture is exact; from a file, GPU effects (glass, grain, shaders) are simplified.',
      inputSchema: { type: 'object', required: ['id'], properties: { ...pathProp, id: { type: 'string', description: 'A layer or page id.' }, scale: { type: 'number', description: 'Defaults to fit 1600 px.' } } },
      async run(args) {
        const s = await session(args);
        if (s.live) {
          const picture = await link.call<{ png: string; width: number; height: number }>('render', { id: args.id, scale: args.scale ?? null });
          return { content: [{ type: 'image', data: picture.png, mimeType: 'image/png' }, { type: 'text', text: `${picture.width} x ${picture.height} px, drawn by the Evora app.` }] };
        }
        const loaded = await s.load();
        const id = pageOrLayer(loaded.doc, args.id, 'layer or page');
        const picture = await renderPng(loaded.doc, id, { measurer: interMeasurer, assets: loaded.assetData, scale: typeof args.scale === 'number' ? args.scale : undefined });
        return {
          content: [
            { type: 'image', data: Buffer.from(picture.png).toString('base64'), mimeType: 'image/png' },
            { type: 'text', text: `${picture.width} x ${picture.height} px.${picture.notes.length ? ` Simplified here: ${picture.notes.join('; ')} (the app draws them).` : ''}` },
          ],
        };
      },
    },
    {
      name: 'export_svg',
      description: 'Draws a layer as SVG text. Optionally saves it as a .svg file in the workspace.',
      inputSchema: {
        type: 'object',
        required: ['id'],
        properties: { ...pathProp, id: { type: 'string', description: 'The layer to draw.' }, saveTo: { type: 'string', description: 'A .svg path in the workspace to save the drawing to.' } },
      },
      async run(args) {
        const loaded = await (await session(args)).load();
        const id = pageOrLayer(loaded.doc, args.id, 'layer');
        if (!getLayer(loaded.doc, id)) throw new ToolError('Pick a layer, such as a top-level frame, not a page.');
        const noCanvas = () => {
          throw new ToolError('This drawing needs a picture effect (such as glass or grain) that only the Evora app can draw. Use render instead.');
        };
        const svg = await svgOf(loaded.doc, id, {
          measurer: interMeasurer,
          createCanvas: noCanvas,
          encode: noCanvas,
          loadAsset: assetReader(loaded),
        });
        let saved = '';
        if (args.saveTo !== undefined) {
          const out = workspace.resolve(args.saveTo, '.svg');
          await fs.mkdir(path.dirname(out), { recursive: true });
          await fs.writeFile(out, svg);
          saved = `Saved to ${workspace.relative(out)}.\n`;
        }
        return text(svg.length > 200_000 ? `${saved}The SVG is ${Math.round(svg.length / 1024)} KB, too large to show; save it with "saveTo" instead.` : saved + svg);
      },
    },
    {
      name: 'export_code',
      description: "Gives code for a layer, as Evora's Inspect panel does: CSS, SwiftUI or Jetpack Compose, plus a component's own code (Code Connect) when it has one. With language \"react\": a frame or component as .tsx files that compile, with its variants and component properties as typed props, each nested component in a file of its own, and pictures as files; give \"saveTo\", a folder in the workspace, to write them all.",
      inputSchema: { type: 'object', required: ['id'], properties: { ...pathProp, id: { type: 'string' }, language: { type: 'string', enum: ['css', 'swiftui', 'compose', 'react'] }, styling: { type: 'string', enum: ['css', 'tailwind'], description: 'For react: a stylesheet (the default) or Tailwind classes.' }, saveTo: { type: 'string', description: 'For react: a folder in the workspace to write the files to.' } } },
      async run(args) {
        const loaded = await (await session(args)).load();
        const { doc } = loaded;
        const id = pageOrLayer(doc, args.id, 'layer');
        const language = typeof args.language === 'string' ? args.language : 'css';
        if (language === 'react') return reactCode(loaded, id, args);
        const code = language === 'swiftui' ? swiftFor(doc, id) : language === 'compose' ? composeFor(doc, id) : cssFor(doc, id);
        const connect = codeConnectFor(doc, id);
        return text(connect ? `${code}\n\n// Component code (Code Connect, ${connect.connect.source}):\n${connect.code}` : code);
      },
    },
    {
      name: 'get_design_guide',
      description: 'How to design well with these tools: a spacing and type scale, layout recipes, good defaults, and complete examples (a landing page, a phone screen, a component set with variants, tokens with light and dark modes). Read it before building something big.',
      inputSchema: { type: 'object', properties: { topic: { type: 'string', enum: ['all', 'principles', 'layout', 'type', 'color', 'components', 'tokens', 'prototype', 'examples'] } } },
      async run(args) {
        return text(designGuide(typeof args.topic === 'string' ? args.topic : 'all'));
      },
    },
    {
      name: 'get_capabilities',
      description: 'Everything these tools can set and do: every layer type with all its properties (and defaults), paint and effect types, and every edit_design operation with its arguments.',
      inputSchema: { type: 'object', properties: { layerType: { type: 'string', enum: [...LAYER_TYPES] } } },
      async run(args) {
        const types = typeof args.layerType === 'string' ? [args.layerType.toUpperCase()] : LAYER_TYPES;
        const layers: Record<string, unknown> = {};
        for (const type of types) {
          const defaults = layerDefaults(type as (typeof LAYER_TYPES)[number]) as unknown as Record<string, unknown>;
          layers[type] = plain(Object.fromEntries(Object.entries(defaults).filter(([key]) => !INTERNAL_KEYS.has(key))));
        }
        return text({
          friendlyKeys: FRIENDLY_KEYS,
          layers,
          paints: PAINT_TYPES,
          effects: EFFECT_NAMES,
          operations: operationList(),
          notes: [
            'Any layer property can be set by its schema name in add_layers and update_layers; colours as hex.',
            'Ids can be "$name" for a layer given "ref": "name" (or an operation given "as": "name") earlier in the same call.',
            'Bind properties to variables with edit_design bind_variable; give layers a mode with set_mode.',
          ],
        });
      },
    },
  ];
}
