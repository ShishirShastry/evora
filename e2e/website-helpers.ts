import type { Page } from '@playwright/test';

/**
 * Websites made inside the running application (its own modules, its own
 * renderer and fonts) from a design described as a tree, so that a page in
 * the browser can be compared with the same frame drawn on the canvas.
 */

/** A layer: its type, its properties and the layers in it, bottom first. */
export interface Spec {
  type: string;
  id?: string;
  props?: Record<string, unknown>;
  children?: Spec[];
}

export interface MadeSite {
  files: Record<string, { type: string; base64: string }>;
  notes: { message: string; layers: string[] }[];
  /** The frames, drawn by the canvas renderer, as data URLs, by ID. */
  pictures: Record<string, string>;
}

/**
 * Makes the website of a page with some frames on it. `assets` are images, by
 * name, as data URLs; a fill names one with `asset`. With `widths`, the frames
 * are also drawn resized to each of them in the editor (as "id@width").
 */
export async function makeSite(page: Page, frames: Spec[], settings?: unknown, assets: Record<string, string> = {}, widths: number[] = []): Promise<MadeSite> {
  return page.evaluate(
    async ({ frames, settings, assets, widths }) => {
      const load = (path: string): Promise<Record<string, any>> => import(/* @vite-ignore */ path); // eslint-disable-line @typescript-eslint/no-explicit-any
      const core = await load('/src/core/index.ts');
      const { draw } = await load('/src/engine/export/export.ts');
      const { exportWebsite } = await load('/src/engine/export/website.ts');
      const { exportEnvironment } = await load('/src/ui/editor/exporting.ts');
      const { getBrowserMeasurer } = await load('/src/engine/text/measure.ts');
      const { bundledFonts } = await load('/src/engine/text/fonts.ts');
      await Promise.all(bundledFonts().map((request: { font: string; text: string }) => document.fonts.load(request.font, request.text)));
      core.clearTextLayoutCache();

      const stored = new Map<string, { mimeType: string; bytes: ArrayBuffer }>();
      const decoded = new Map<string, { image: ImageBitmap; width: number; height: number }>();
      const infos: Record<string, unknown> = {};
      const hashes: Record<string, string> = {};
      for (const [name, url] of Object.entries(assets as Record<string, string>)) {
        const blob = await (await fetch(url)).blob();
        const bytes = await blob.arrayBuffer();
        const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
        hashes[name] = hash;
        stored.set(hash, { mimeType: blob.type, bytes });
        if (blob.type.startsWith('image/')) {
          const image = await createImageBitmap(blob);
          decoded.set(hash, { image, width: image.width, height: image.height });
          infos[hash] = { mimeType: blob.type, width: image.width, height: image.height, name };
        } else infos[hash] = { mimeType: blob.type, width: 0, height: 0, name };
      }

      let doc = core.createDocument('Test site');
      const pageId = Object.keys(doc.nodes)[0] as string;
      const nodes: Record<string, unknown> = { ...doc.nodes };
      const hexColor = (hex: string) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255 });
      const paint = (fill: Record<string, unknown>): unknown => {
        if (typeof fill === 'string') return core.solidPaint(hexColor(fill));
        if (typeof fill.asset !== 'string') return fill;
        const { asset, ...rest } = fill;
        return { type: 'IMAGE', imageHash: hashes[asset as string], scaleMode: 'FILL', crop: { x: 0, y: 0, width: 1, height: 1 }, tileScale: 1, exposure: 0, contrast: 0, saturation: 0, flipX: false, flipY: false, opacity: 1, visible: true, ...rest };
      };
      const add = (spec: { type: string; id?: string; props?: Record<string, unknown>; children?: unknown[] }, parentId: string, index: number): void => {
        const props = { ...spec.props };
        for (const key of ['fills', 'strokes']) if (Array.isArray(props[key])) props[key] = (props[key] as Record<string, unknown>[]).map(paint);
        const made = core.createLayer(spec.type, parentId, `a${String(index).padStart(4, '0')}`, props);
        const node = { ...made, ...(spec.id ? { id: spec.id } : {}) };
        nodes[node.id] = node;
        (spec.children ?? []).forEach((child, i) => add(child as never, node.id, i));
      };
      (frames as never[]).forEach((frame, i) => add(frame, pageId, i));
      const measurer = getBrowserMeasurer();
      const empty = { ...doc, assets: infos };
      doc = core.restoreLayout(empty, { ...empty, nodes }, measurer);

      const env = {
        ...exportEnvironment({ loadAsset: async (hash: string) => stored.get(hash) ?? null }, null),
        images: { get: (hash: string) => decoded.get(hash) ?? null },
      };
      const site = settings ? core.siteSettingsOf(settings) : core.defaultSite(doc, pageId);
      const { files, notes } = await exportWebsite(doc, pageId, site, env);
      const base64 = (bytes: Uint8Array): string => core.bytesToBase64(bytes);
      const pictures: Record<string, string> = {};
      for (const frame of core.siteFrames(doc, pageId)) {
        const canvas = draw(doc, { pageId, bounds: { x: frame.x, y: frame.y, width: frame.width, height: frame.height }, roots: [frame.id] }, 1, { r: 1, g: 1, b: 1 }, env);
        pictures[frame.id] = canvas.toDataURL();
        for (const width of widths as number[]) {
          const resized = core.restoreLayout(doc, core.setLayerBox(doc, frame.id, { width }), measurer);
          pictures[`${frame.id}@${width}`] = draw(resized, { pageId, bounds: { x: frame.x, y: frame.y, width, height: frame.height }, roots: [frame.id] }, 1, { r: 1, g: 1, b: 1 }, env).toDataURL();
        }
      }
      return { files: Object.fromEntries(files.map((file: { path: string; mimeType: string; bytes: Uint8Array }) => [file.path, { type: file.mimeType, base64: base64(file.bytes) }])), notes, pictures };
    },
    { frames, settings, assets, widths } as never,
  );
}

export const SITE = 'http://site.test/';

/** Answers for http://site.test/ with a website's files, as a web host would. */
export async function hostSite(page: Page, site: MadeSite): Promise<void> {
  await page.unroute(`${SITE}**`);
  await page.route(`${SITE}**`, (route) => {
    const path = decodeURIComponent(new URL(route.request().url()).pathname).slice(1) || 'index.html';
    const file = site.files[path];
    if (!file) return route.fulfill({ status: 404, body: 'Not found' });
    return route.fulfill({ status: 200, contentType: file.type, body: Buffer.from(file.base64, 'base64') });
  });
}

/**
 * How different two pictures of the same size are: the share of pixels that
 * are clearly another colour, from 0 to 1. With `slack`, a pixel may be found
 * that many pixels away: a page puts lines of text on whole pixels, which the
 * canvas does not.
 */
export async function difference(page: Page, a: string, b: string, slack = 0): Promise<number> {
  return page.evaluate(
    async ({ first, second, slack }) => {
      const pixels = async (url: string): Promise<ImageData> => {
        const image = new Image();
        image.src = url;
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
        ctx.drawImage(image, 0, 0);
        return ctx.getImageData(0, 0, canvas.width, canvas.height);
      };
      const [x, y] = [await pixels(first), await pixels(second)];
      if (x.width !== y.width || x.height !== y.height) return 1;
      const alike = (i: number, j: number): boolean => [0, 1, 2].every((k) => Math.abs((x.data[i + k] as number) - (y.data[j + k] as number)) <= 48);
      const near = (i: number): boolean => {
        const [px, py] = [(i / 4) % x.width, Math.floor(i / 4 / x.width)];
        for (let dy = -slack; dy <= slack; dy++) {
          for (let dx = -slack; dx <= slack; dx++) {
            const [qx, qy] = [px + dx, py + dy];
            if (qx >= 0 && qy >= 0 && qx < x.width && qy < x.height && alike(i, (qy * x.width + qx) * 4)) return true;
          }
        }
        return false;
      };
      let off = 0;
      for (let i = 0; i < x.data.length; i += 4) if (!near(i)) off++;
      return off / (x.data.length / 4);
    },
    { first: a, second: b, slack },
  );
}
