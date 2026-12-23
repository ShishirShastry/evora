import { buildSite, bytesToBase64, codeOf, getDescendantIds, getWorldRotation, getWorldBounds, isLayer, type Document, type Insets, type LayerNode, type NodeId, type Rect, type SiteAsset, type SiteFont, type SiteNote, type SitePage, type SitePicturePart, type SiteSettings } from '../../core';
import { fontFamilyCss } from '../../core/site/css';
import { loadReactScript } from '../code/reactRuntime';
import { getRenderBounds } from '../render/scene';
import { BUNDLED_FONT_FAMILY } from '../text/fonts';
import { draw, exportArea, ExportError, type ExportEnvironment } from './export';
import { exportSvg } from './svg';
import { buildVectorScene } from './vector';

/**
 * A website as files ready to put on any web host: the pages and the
 * stylesheet the core writes (`src/core/site/html.ts`), with the pictures
 * drawn by the editor's renderer, the images and videos as they were
 * imported, and the fonts the text is set in.
 */

export interface SiteFile {
  path: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface Website {
  /** Its pages, in order, each with the page of the settings it is made from. */
  pages: { path: string; title: string; page: SitePage }[];
  files: SiteFile[];
  notes: SiteNote[];
}

const EMPTY: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

/** Pictures are made at twice the size they are shown at, for sharp screens, unless they are huge. */
const pictureScale = (width: number, height: number): number => (width * height * 4 > 24_000_000 || Math.max(width, height) * 2 > 16_000 ? 1 : 2);

/** The layer alone on its page: upright at the origin, opaque and blended normally, as its element places, turns and blends it. */
function alone(doc: Document, id: NodeId, part: SitePicturePart, vector: boolean): { doc: Document; pageId: NodeId; bounds: Rect; box: Rect } | null {
  const node = doc.nodes[id];
  const area = exportArea(doc, id);
  if (!isLayer(node) || !area) return null;
  const effects = node.effects.filter((effect) => effect.visible && effect.type !== 'BACKGROUND_BLUR' && effect.type !== 'GLASS' && !vector && (part === 'WHOLE' || effect.type === 'INNER_SHADOW'));
  const patch = { effects, opacity: 1, blendMode: 'NORMAL', reactions: [] } as Partial<LayerNode>;
  if (node.type === 'TEXT' && node.textPath && getWorldRotation(doc, id) === 0) {
    // Text on a path is drawn where the path is.
    const next: Document = { ...doc, nodes: { ...doc.nodes, [id]: { ...node, ...patch } as LayerNode } };
    return { doc: next, pageId: area.pageId, bounds: getRenderBounds(next, id), box: getWorldBounds(next, id) };
  }
  // The look of a frame does not reach further than its own box and stroke, whatever is in it.
  const look = part === 'LOOK' && node.type === 'FRAME' ? { clipsContent: true } : {};
  const next: Document = { ...doc, nodes: { ...doc.nodes, [id]: { ...node, ...patch, ...look, parentId: area.pageId, x: 0, y: 0, rotation: 0 } as LayerNode } };
  return { doc: next, pageId: area.pageId, bounds: getRenderBounds(next, id), box: { x: 0, y: 0, width: node.width, height: node.height } };
}

/** A mask and the layers it covers, in a group of their own at the origin of the page. */
function masked(doc: Document, maskId: NodeId, layers: readonly NodeId[]): { doc: Document; pageId: NodeId; groupId: NodeId } | null {
  const mask = doc.nodes[maskId];
  const area = exportArea(doc, maskId);
  if (!isLayer(mask) || !area) return null;
  const parent = doc.nodes[mask.parentId];
  const groupId = `${maskId}-masked`;
  const nodes = { ...doc.nodes };
  for (const id of [maskId, ...layers]) nodes[id] = { ...(doc.nodes[id] as LayerNode), parentId: groupId };
  const size = isLayer(parent) ? { width: parent.width, height: parent.height } : { width: mask.width, height: mask.height };
  nodes[groupId] = { ...mask, id: groupId, type: 'GROUP', name: '', parentId: area.pageId, x: 0, y: 0, ...size, rotation: 0, opacity: 1, blendMode: 'NORMAL', isMask: false, effects: [], fills: [], strokes: [], reactions: [] } as unknown as LayerNode;
  return { doc: { ...doc, nodes }, pageId: area.pageId, groupId };
}

function maskedBox(doc: Document, maskId: NodeId, layers: readonly NodeId[]): Rect {
  const scene = masked(doc, maskId, layers);
  // Nothing shows beyond the mask.
  return scene ? getRenderBounds(scene.doc, maskId) : { x: 0, y: 0, width: 0, height: 0 };
}

export function siteReach(doc: Document, id: NodeId, part: SitePicturePart, vector = false): Insets {
  const scene = alone(doc, id, part, vector);
  if (!scene) return EMPTY;
  const { bounds, box } = scene;
  return {
    top: Math.max(0, box.y - bounds.y),
    left: Math.max(0, box.x - bounds.x),
    right: Math.max(0, bounds.x + bounds.width - box.x - box.width),
    bottom: Math.max(0, bounds.y + bounds.height - box.y - box.height),
  };
}

async function drawn(doc: Document, asset: Exclude<SiteAsset, { kind: 'FILE' }>, env: ExportEnvironment): Promise<SiteFile | null> {
  if (asset.kind === 'MASKED') {
    const scene = masked(doc, asset.nodeId, asset.layers);
    if (!scene) return null;
    const canvas = draw(scene.doc, { pageId: scene.pageId, bounds: asset.box, roots: [scene.groupId] }, pictureScale(asset.box.width, asset.box.height), null, env);
    return { path: asset.path, mimeType: 'image/png', bytes: await env.encode(canvas, 'image/png', 1) };
  }
  const scene = alone(doc, asset.nodeId, asset.kind === 'PNG' ? asset.part : 'WHOLE', asset.kind === 'SVG');
  if (!scene) return null;
  const { box } = scene;
  const { reach } = asset;
  // A line has no height: a picture has to have some.
  const bounds = { x: box.x - reach.left, y: box.y - reach.top, width: Math.max(1, box.width + reach.left + reach.right), height: Math.max(1, box.height + reach.top + reach.bottom) };
  if (asset.kind === 'SVG') {
    const { svg } = exportSvg(buildVectorScene(scene.doc, [asset.nodeId], { measurer: env.measurer, origin: { x: bounds.x, y: bounds.y } }), { width: bounds.width, height: bounds.height });
    // It stretches with its element, as the layer does with its frame.
    return { path: asset.path, mimeType: 'image/svg+xml', bytes: new TextEncoder().encode(svg.replace(/<svg /, '<svg preserveAspectRatio="none" ')) };
  }
  const node = scene.doc.nodes[asset.nodeId];
  const hidden = asset.part === 'LOOK' && isLayer(node) ? new Set(childrenOf(scene.doc, asset.nodeId)) : undefined;
  const canvas = draw(scene.doc, { pageId: scene.pageId, bounds, roots: [asset.nodeId] }, pictureScale(bounds.width, bounds.height), null, env, hidden);
  return { path: asset.path, mimeType: 'image/png', bytes: await env.encode(canvas, 'image/png', 1) };
}

/**
 * Draws a picture again once the images in it that were still loading have
 * loaded: an image that is not on the screen is only read when it is asked for.
 */
async function drawnWhole(doc: Document, asset: Exclude<SiteAsset, { kind: 'FILE' }>, env: ExportEnvironment, signal?: AbortSignal): Promise<SiteFile | null> {
  const { images } = env;
  if (!images?.whenLoaded) return drawn(doc, asset, env);
  const waited = new Set<string>();
  for (;;) {
    const loading = new Set<string>();
    const file = await drawn(doc, asset, {
      ...env,
      images: {
        get: (hash) => {
          const image = images.get(hash);
          if (!image && !waited.has(hash)) loading.add(hash);
          return image;
        },
      },
    });
    if (loading.size === 0) return file;
    await Promise.all([...loading].map((hash) => images.whenLoaded?.(hash)));
    for (const hash of loading) waited.add(hash);
    signal?.throwIfAborted();
  }
}

const childrenOf = (doc: Document, id: NodeId): NodeId[] => Object.values(doc.nodes).filter((node) => node.parentId === id).map((node) => node.id);

const FONT_TYPES: Record<string, { extension: string; format: string }> = {
  'font/woff2': { extension: 'woff2', format: 'woff2' },
  'font/woff': { extension: 'woff', format: 'woff' },
  'font/ttf': { extension: 'ttf', format: 'truetype' },
  'font/otf': { extension: 'otf', format: 'opentype' },
};

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The fonts of a site: those embedded in the design and the one that ships
 * with Evora, less the files for scripts its text has nothing of. A font
 * only installed on this computer is not given away with the site.
 */
async function siteFonts(doc: Document, fonts: readonly SiteFont[], codes: ReadonlySet<number>, env: ExportEnvironment): Promise<{ css: string; files: SiteFile[]; missing: string[] }> {
  // Loaded only now: its list of font files is of no use until a site is made.
  const { bundledFontFiles, rangeCovers } = await import('../text/bundledFont');
  const rules: string[] = [];
  const files = new Map<string, SiteFile>();
  const missing = new Set<string>();
  const add = (family: string, weight: string, italic: boolean, unicodeRange: string | undefined, path: string, format: string): void => {
    const rule = `@font-face {\n  font-family: ${fontFamilyCss(family)};\n  font-style: ${italic ? 'italic' : 'normal'};\n  font-weight: ${weight};\n  font-display: swap;\n  src: url("${path}") format("${format}");\n${unicodeRange ? `  unicode-range: ${unicodeRange};\n` : ''}}`;
    if (!rules.includes(rule)) rules.push(rule);
  };
  const embedded = Object.entries(doc.assets).filter(([, info]) => info.font);
  for (const { family, weight, italic } of fonts) {
    const faces = embedded.filter(([, info]) => info.font && sameName(info.font.family, family));
    if (faces.length > 0) {
      // As the browser chooses: the right slant first, then the nearest weight.
      const score = (font: NonNullable<Document['assets'][string]['font']>): number => {
        const heaviest = Math.max(font.weight, font.weightMax ?? font.weight);
        return (font.italic === italic ? 0 : 10_000) + (weight < font.weight ? font.weight - weight : weight > heaviest ? weight - heaviest : 0);
      };
      const best = Math.min(...faces.map(([, info]) => score(info.font as NonNullable<typeof info.font>)));
      for (const [hash, info] of faces) {
        const font = info.font as NonNullable<typeof info.font>;
        if (score(font) !== best || !rangeCovers(font.unicodeRange, codes)) continue;
        const asset = await env.loadAsset(hash);
        const type = asset ? (FONT_TYPES[asset.mimeType] ?? FONT_TYPES[info.mimeType]) : undefined;
        if (!asset || !type) {
          missing.add(family);
          continue;
        }
        const path = `assets/font-${hash.slice(0, 16).toLowerCase()}.${type.extension}`;
        files.set(path, { path, mimeType: `font/${type.extension}`, bytes: new Uint8Array(asset.bytes) });
        const range = font.unicodeRange && /^[\sU+0-9A-F?,-]+$/i.test(font.unicodeRange) ? font.unicodeRange : undefined;
        add(font.family, font.weightMax && font.weightMax > font.weight ? `${font.weight} ${font.weightMax}` : String(font.weight), font.italic, range, path, type.format);
      }
      continue;
    }
    if (sameName(family, BUNDLED_FONT_FAMILY)) {
      const found = await bundledFontFiles(weight, italic, codes);
      if (found.length === 0) missing.add(family);
      found.forEach((file, index) => {
        const path = `assets/inter-${file.weight}${italic ? '-italic' : ''}-${index + 1}.woff2`;
        files.set(path, { path, mimeType: 'font/woff2', bytes: file.bytes });
        add(BUNDLED_FONT_FAMILY, String(file.weight), italic, file.unicodeRange, path, 'woff2');
      });
      continue;
    }
    missing.add(family);
  }
  return { css: rules.join('\n\n'), files: [...files.values()], missing: [...missing] };
}

const encoder = new TextEncoder();

/** Makes the files of a website. `signal` stops it between one picture and the next. */
export async function exportWebsite(doc: Document, pageId: NodeId, settings: SiteSettings, env: ExportEnvironment, control: { signal?: AbortSignal; onProgress?: (done: number, total: number) => void } = {}): Promise<Website> {
  const usesReact = getDescendantIds(doc, pageId).some((id) => codeOf(doc.nodes[id])?.react);
  const source = buildSite(doc, pageId, settings, {
    ...(usesReact ? { reactScript: await loadReactScript() } : {}),
    measurer: env.measurer,
    reach: (id, part, vector, from) => siteReach(from, id, part, vector),
    maskedBox: (id, layers, from) => maskedBox(from, id, layers),
  });
  const notes = [...source.notes];
  const files: SiteFile[] = [];
  const failed = new Set<string>();
  // The same picture made of several layers (an icon used again and again) is one file.
  const known = new Map<number, SiteFile[]>();
  const moved = new Map<string, string>();
  let done = 0;
  for (const asset of source.assets) {
    control.signal?.throwIfAborted();
    control.onProgress?.(done++, source.assets.length);
    let file: SiteFile | null = null;
    if (asset.kind === 'FILE') {
      const stored = await env.loadAsset(asset.hash);
      if (stored) file = { path: asset.path, mimeType: stored.mimeType, bytes: new Uint8Array(stored.bytes) };
    } else {
      try {
        file = await drawnWhole(asset.doc ?? doc, asset, env, control.signal);
      } catch (error) {
        if (!(error instanceof ExportError)) throw error;
      }
    }
    if (!file) {
      const name = asset.kind === 'FILE' ? doc.assets[asset.hash]?.name : doc.nodes[asset.nodeId]?.name;
      failed.add(name || 'A picture');
      continue;
    }
    if (asset.kind !== 'FILE') {
      const same = known.get(file.bytes.length) ?? [];
      const twin = same.find((other) => sameBytes(other.bytes, (file as SiteFile).bytes));
      if (twin) {
        moved.set(asset.path, twin.path);
        continue;
      }
      known.set(file.bytes.length, [...same, file]);
    }
    files.push(file);
  }
  if (failed.size > 0) notes.push({ message: 'These could not be made into files, so their place on the website is empty.', layers: [...failed] });
  const rewrite = (html: string): string => (moved.size === 0 ? html : html.replace(/src="(assets\/[^"]+)"/g, (whole, path: string) => (moved.has(path) ? `src="${moved.get(path)}"` : whole)));

  const codes = new Set<number>();
  for (const page of source.pages) for (const char of page.html) codes.add(char.codePointAt(0) as number);
  // Capitals the browser makes of small letters are drawn from the font too.
  for (const code of [...codes]) for (const char of String.fromCodePoint(code).toUpperCase() + String.fromCodePoint(code).toLowerCase()) codes.add(char.codePointAt(0) as number);
  const fonts = await siteFonts(doc, source.fonts, codes, env);
  if (fonts.missing.length > 0) notes.push({ message: 'These fonts are not in the file, so visitors who do not have them see another one. Add them with Upload font… in the list of fonts to include them.', layers: fonts.missing });
  control.signal?.throwIfAborted();
  return {
    pages: source.pages.map(({ path, title, page }) => ({ path, title, page })),
    files: [
      ...source.pages.map((page) => ({ path: page.path, mimeType: 'text/html', bytes: encoder.encode(rewrite(page.html)) })),
      { path: 'style.css', mimeType: 'text/css', bytes: encoder.encode(fonts.css ? `${fonts.css}\n\n${source.css}` : source.css) },
      ...files,
      ...fonts.files,
    ],
    notes,
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}

/**
 * A page of a website as one piece of HTML with everything in it, to look at
 * in a frame that may load nothing and run nothing. Its links go nowhere and
 * its videos show their first picture.
 */
export function sitePreview(files: readonly SiteFile[], path: string): string {
  const decoder = new TextDecoder();
  const page = files.find((file) => file.path === path);
  if (!page) return '';
  const known = new Map(files.map((file) => [file.path, file]));
  const urls = new Map<string, string>();
  const url = (name: string): string => {
    const file = known.get(name);
    if (!file) return 'data:,';
    const made = urls.get(name) ?? `data:${file.mimeType};base64,${bytesToBase64(file.bytes)}`;
    urls.set(name, made);
    return made;
  };
  const style = known.get('style.css');
  const css = style ? decoder.decode(style.bytes).replace(/url\("(assets\/[^"]+)"\)/g, (_whole, name: string) => `url("${url(name)}")`) : '';
  // Only tags are looked at: text is escaped, so it holds no "<".
  return decoder
    .decode(page.bytes)
    .replace(/<script>[^]*?<\/script>/g, '')
    .replace(/<[a-z][^>]*>/g, (tag) =>
      tag.startsWith('<link rel="stylesheet"')
        ? `<style>${css}</style>`
        : tag
            .replace(/^<a ([^>]*?)href="[^"]*"/, '<a $1')
            .replace(/^<video ([^>]*?)src="[^"]*"/, '<video $1')
            .replace(/ (src|poster)="(assets\/[^"]+)"/g, (_whole, attribute: string, name: string) => ` ${attribute}="${url(name)}"`),
    );
}
