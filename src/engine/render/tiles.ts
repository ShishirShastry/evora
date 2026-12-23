/**
 * The design canvas, kept as tiles.
 *
 * The page is drawn in square tiles of device pixels, laid out from the page's
 * origin at the current zoom. Each tile is drawn once by the ordinary
 * renderer and kept as a bitmap; a frame then only copies the tiles it shows.
 * Panning draws just the tiles that come into view; an edit redraws just the
 * tiles over what changed. While a zoom gesture is running the tiles made at
 * the previous zoom are shown scaled, and the page is drawn sharp again once
 * the zoom settles.
 *
 * What changed is found by comparing the document's layers with the last
 * ones drawn: every layer object that is not the same object is treated as
 * changed, and the parts of the page it covered before and covers now are
 * redrawn, widened for what can reach further (the blurs and shadows of what
 * it is in, glass and background blurs over it, patterns made from it).
 * Anything harder to follow (a page's colour, styles, images, fonts, masks)
 * redraws everything.
 */
import {
  getAncestorIds,
  changedIds,
  isLayer,
  nodesThat,
  rectsIntersect,
  shownInPaintOrder,
  unionRects,
  type Document,
  type LayerNode,
  type NodeId,
  type NodeMap,
  type NodeTest,
  type Rect,
  type TextMeasurer,
} from '../../core';
import type { ImageSource } from '../images/imageCache';
import type { Size, Viewport } from '../viewport';
import { getRenderBounds, renderScene, type CanvasFactory } from './scene';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
type TileCanvas = HTMLCanvasElement | OffscreenCanvas;

export const TILE_SIZE = 512;
/** Tiles kept: enough for a few screens of a large display at twice the pixels. Fewer when memory is short (`setMaxTiles`). */
export const MAX_TILES = 120;
/** The most room a tile is drawn with round it, in device pixels, for blurs and shadows that reach over its edge. */
const MAX_PAD = 256;
/** Pixels drawn again round what changed, for soft edges. */
const DIRTY_MARGIN = 3;

interface Tile {
  canvas: TileCanvas;
  /** The room drawn round the tile, in pixels. */
  pad: number;
  used: number;
  /** The part of the tile that has to be drawn again, in its pixels: from (x0, y0) to (x1, y1). */
  /** The furthest text drawn on it may paint outside its layer, in pixels. */
  textReach: number;
  dirty?: { x0: number; y0: number; x1: number; y1: number };
}

export interface TileFrame {
  size: Size;
  dpr: number;
  viewport: Viewport;
  measurer?: TextMeasurer;
  images?: ImageSource;
  hiddenIds?: ReadonlySet<NodeId>;
  /** True while a zoom gesture is under way: tiles of another zoom may be shown scaled for now. */
  zooming?: boolean;
  /** Outline mode: layers as hairlines (see `RenderOptions.outline`). The caller invalidates the tiles when it changes. */
  outline?: boolean;
}

export interface TileStats {
  /** Tiles drawn by the renderer this frame. */
  drawn: number;
  /** Tiles copied from the cache. */
  reused: number;
  /** Shown scaled from another zoom: the caller should draw again once the zoom has settled. */
  preview: boolean;
}

/** Whether a layer's effects reach past what it covers: anything that spreads, so that a change inside it spreads too. */
function spreads(node: LayerNode): boolean {
  return node.effects.some((effect) => effect.visible && effect.type !== 'INNER_SHADOW' && effect.type !== 'NOISE');
}

/** Whether a layer reads what is painted behind it. */
function readsBackdrop(node: LayerNode): boolean {
  return node.effects.some((effect) => effect.visible && (effect.type === 'BACKGROUND_BLUR' || effect.type === 'GLASS'));
}

const BACKDROPS: NodeTest = ['backdrops', (node) => isLayer(node) && readsBackdrop(node)];
const PATTERNS: NodeTest = ['patterns', (node) => isLayer(node) && [...node.fills, ...node.strokes].some((paint) => paint.type === 'PATTERN')];
const EFFECTS: NodeTest = ['effects', (node) => isLayer(node) && node.effects.length > 0];

/** What the tiles ask about a document after its first change: found ahead in a large one (`settleAhead`). */
export const TILE_QUESTIONS: readonly NodeTest[] = [BACKDROPS, PATTERNS, EFFECTS];

/** The layers of a page that read what is painted behind them, in the order they are painted. */
function backdropsOn(doc: Document, pageId: NodeId): NodeId[] {
  return shownInPaintOrder(doc, pageId, nodesThat(doc.nodes, ...BACKDROPS), true);
}

export class TileCache {
  private tiles = new Map<string, Tile>();
  private spare: TileCanvas[] = [];
  private scale = 0;
  private pageId: NodeId | null = null;
  private doc: Document | null = null;
  private hidden: ReadonlySet<NodeId> | undefined;
  private clock = 0;
  /** The room tiles are drawn with, for the document drawn last. */
  private pad = 0;
  private padFor: NodeMap | null = null;
  private maxTiles = MAX_TILES;
  private maxSpare = 12;

  constructor(private readonly createCanvas: CanvasFactory) {}

  /** Keeps a few canvases of forgotten tiles to draw new ones on, and lets the rest go. */
  private release(canvas: TileCanvas): void {
    if (this.spare.length < this.maxSpare) this.spare.push(canvas);
  }

  /** The most tiles kept. Lowering it lets go of the tiles used longest ago at once; tiles shown last are let go last. */
  setMaxTiles(max: number): void {
    this.maxTiles = Math.max(1, Math.floor(max));
    this.maxSpare = Math.min(12, Math.max(2, Math.floor(this.maxTiles / 10)));
    this.spare.length = Math.min(this.spare.length, this.maxSpare);
    this.evict(Number.NaN);
  }

  /** The most tiles kept now. */
  get limit(): number {
    return this.maxTiles;
  }

  /** Lets go of every tile not shown in the last frame drawn, and of the spare canvases. */
  dropHidden(): void {
    for (const [key, tile] of this.tiles) {
      if (tile.used === this.clock) continue;
      this.tiles.delete(key);
    }
    this.spare.length = 0;
  }

  /** Roughly how many bytes the tiles and spare canvases take (4 a pixel). */
  get bytes(): number {
    let bytes = 0;
    for (const tile of this.tiles.values()) bytes += tile.canvas.width * tile.canvas.height * 4;
    for (const canvas of this.spare) bytes += canvas.width * canvas.height * 4;
    return bytes;
  }

  /** Forgets every tile: everything is drawn again. */
  invalidateAll(): void {
    for (const tile of this.tiles.values()) this.release(tile.canvas);
    this.tiles.clear();
  }

  /** Marks the part of a tile that a rect of the page covers; a tile of which much is covered is forgotten. */
  private spoil(key: string, tile: Tile, i: number, j: number, rect: Rect): void {
    const [left, top] = [rect.x * this.scale - i * TILE_SIZE, rect.y * this.scale - j * TILE_SIZE];
    const within = (value: number): number => Math.min(TILE_SIZE, Math.max(0, value));
    const now = tile.dirty;
    const x0 = Math.min(now?.x0 ?? TILE_SIZE, within(Math.floor(left) - DIRTY_MARGIN));
    const y0 = Math.min(now?.y0 ?? TILE_SIZE, within(Math.floor(top) - DIRTY_MARGIN));
    const x1 = Math.max(now?.x1 ?? 0, within(Math.ceil(left + rect.width * this.scale) + DIRTY_MARGIN));
    const y1 = Math.max(now?.y1 ?? 0, within(Math.ceil(top + rect.height * this.scale) + DIRTY_MARGIN));
    if (Number.isFinite(x0 + y0 + x1 + y1) && Math.max(x1 - x0, y1 - y0) <= TILE_SIZE / 2) {
      tile.dirty = { x0, y0, x1, y1 };
      return;
    }
    this.release(tile.canvas);
    this.tiles.delete(key);
  }

  /** Forgets the tiles over part of the page (page units), or the part of a tile where it is a small one. */
  invalidate(rect: Rect): void {
    if (this.scale <= 0) return;
    const t = TILE_SIZE / this.scale;
    const i0 = Math.floor(rect.x / t);
    const i1 = Math.floor((rect.x + rect.width) / t);
    const j0 = Math.floor(rect.y / t);
    const j1 = Math.floor((rect.y + rect.height) / t);
    if ((i1 - i0 + 1) * (j1 - j0 + 1) > this.tiles.size * 2) {
      // A rect wider than the cache: walk the tiles instead.
      for (const [key, tile] of this.tiles) {
        const [i, j] = key.split(',').map(Number) as [number, number];
        if (i >= i0 && i <= i1 && j >= j0 && j <= j1) this.spoil(key, tile, i, j, rect);
      }
      return;
    }
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        const key = `${i},${j}`;
        const tile = this.tiles.get(key);
        if (tile) this.spoil(key, tile, i, j, rect);
      }
    }
  }

  /**
   * Forgets the tiles over layers whose picture changed without the document
   * changing (a video or GIF playing on the canvas), widened as an edit of
   * them would be. Returns how many rectangles were forgotten, or -1 when
   * everything was (a playing layer that is a mask).
   */
  invalidateLayers(doc: Document, pageId: NodeId, ids: readonly NodeId[]): number {
    if (ids.length === 0) return 0;
    const rects = this.dirtyRects(doc, doc, pageId, ids);
    if (rects === null) {
      this.invalidateAll();
      return -1;
    }
    for (const rect of rects) this.invalidate(rect);
    return rects.length;
  }

  /** How many tiles are kept. */
  get size(): number {
    return this.tiles.size;
  }

  /**
   * Brings the cache up to date with a document: forgets the tiles over
   * whatever changed since the document drawn last. Returns false when it
   * forgot them all.
   */
  update(doc: Document, pageId: NodeId, hidden: ReadonlySet<NodeId> | undefined): boolean {
    const previous = this.doc;
    this.doc = doc;
    if (!previous || this.pageId !== pageId) {
      this.pageId = pageId;
      this.hidden = hidden;
      this.invalidateAll();
      return false;
    }
    const sameHidden = this.hidden === hidden || (this.hidden?.size ?? 0) + (hidden?.size ?? 0) === 0 || (this.hidden !== undefined && hidden !== undefined && this.hidden.size === hidden.size && [...hidden].every((id) => this.hidden?.has(id)));
    if (previous.nodes === doc.nodes && sameHidden) return true;
    if (previous.styles !== doc.styles || previous.variables !== doc.variables || previous.assets !== doc.assets || previous.nodes[pageId] !== doc.nodes[pageId]) {
      this.hidden = hidden;
      this.invalidateAll();
      return false;
    }
    const changed: NodeId[] = [];
    if (previous.nodes !== doc.nodes) {
      for (const id of changedIds(previous.nodes, doc.nodes)) changed.push(id);
    }
    if (!sameHidden) {
      for (const id of this.hidden ?? []) changed.push(id);
      for (const id of hidden ?? []) changed.push(id);
    }
    this.hidden = hidden;
    const dirty = this.dirtyRects(previous, doc, pageId, changed);
    if (dirty === null) {
      this.invalidateAll();
      return false;
    }
    for (const rect of dirty) this.invalidate(rect);
    return true;
  }

  /** The parts of the page that look different, or null when that cannot be told cheaply. */
  private dirtyRects(before: Document, after: Document, pageId: NodeId, changed: readonly NodeId[]): Rect[] | null {
    const onPage = (doc: Document, id: NodeId): boolean => {
      const node = doc.nodes[id];
      if (!isLayer(node)) return false;
      const chain = getAncestorIds(doc, id);
      return chain[chain.length - 1] === pageId || node.parentId === pageId;
    };
    const rects: Rect[] = [];
    // So many changes that working them out costs more than drawing again.
    if (changed.length > 2000) return null;
    for (const id of changed) {
      for (const doc of [before, after]) {
        const node = doc.nodes[id];
        if (!node) continue;
        if (!isLayer(node)) {
          if (id === pageId) return null;
          continue;
        }
        if (!onPage(doc, id)) continue;
        // A mask decides what shows of the layers above it: easier to draw everything.
        if (node.isMask) return null;
        let rect = getRenderBounds(doc, id);
        // What it is in may carry a change further: a blur, a shadow.
        for (const ancestor of getAncestorIds(doc, id)) {
          const outer = doc.nodes[ancestor];
          if (isLayer(outer) && spreads(outer)) rect = unionRects([rect, getRenderBounds(doc, ancestor)]) ?? rect;
        }
        rects.push(rect);
      }
    }
    if (rects.length === 0) return rects;
    // Patterns show their source: a change to a source, or to what is in it, changes every pattern of it.
    const changedSet = new Set(changed);
    const touches = (sourceId: NodeId): boolean => {
      if (changedSet.has(sourceId)) return true;
      for (const id of changed) if (getAncestorIds(after, id).includes(sourceId) || getAncestorIds(before, id).includes(sourceId)) return true;
      return false;
    };
    const patterned = nodesThat(after.nodes, ...PATTERNS);
    for (const id of shownInPaintOrder(after, pageId, patterned, true)) {
      const node = after.nodes[id] as LayerNode;
      for (const paint of [...node.fills, ...node.strokes]) if (paint.type === 'PATTERN' && touches(paint.sourceNodeId)) rects.push(getRenderBounds(after, id));
    }
    const backdrops = backdropsOn(after, pageId);
    // Glass and background blurs show what is behind them: if that changed, so did they. A blur over a blur passes it on.
    const done = new Set<NodeId>();
    for (let round = 0; round < 3; round++) {
      let added = false;
      for (const id of backdrops) {
        if (done.has(id)) continue;
        const bounds = getRenderBounds(after, id);
        const node = after.nodes[id] as LayerNode;
        const reach = node.effects.reduce((most, effect) => (effect.type === 'GLASS' ? Math.max(most, effect.depth * 1.5 + effect.radius * 3) : effect.type === 'BACKGROUND_BLUR' ? Math.max(most, Math.max(effect.radius, effect.startRadius) * 3) : most), 0);
        const around = { x: bounds.x - reach, y: bounds.y - reach, width: bounds.width + reach * 2, height: bounds.height + reach * 2 };
        if (rects.some((rect) => rectsIntersect(rect, around))) {
          rects.push(bounds);
          done.add(id);
          added = true;
        }
      }
      if (!added) break;
    }
    return rects;
  }

  /** How far, in device pixels, a tile is drawn past its edges: the furthest any layer's effects reach, within a limit. */
  private padOf(doc: Document): number {
    if (this.padFor === doc.nodes) return this.pad;
    let reach = 0;
    for (const id of nodesThat(doc.nodes, ...EFFECTS)) {
      const node = doc.nodes[id];
      if (!isLayer(node)) continue;
      for (const effect of node.effects) {
        if (!effect.visible) continue;
        if (effect.type === 'DROP_SHADOW') reach = Math.max(reach, Math.abs(effect.offsetX) + Math.abs(effect.offsetY) + effect.blur * 2 + Math.max(0, effect.spread));
        else if (effect.type === 'LAYER_BLUR' || effect.type === 'BACKGROUND_BLUR') reach = Math.max(reach, Math.max(effect.radius, effect.startRadius) * 3);
        else if (effect.type === 'GLASS') reach = Math.max(reach, effect.depth * 1.5 + effect.radius * 3);
        else if (effect.type === 'TEXTURE') reach = Math.max(reach, effect.radius);
      }
    }
    this.padFor = doc.nodes;
    this.pad = reach;
    return reach;
  }

  private canvasOf(side: number): TileCanvas | null {
    let canvas = this.spare.pop();
    while (canvas && canvas.width !== side) canvas = this.spare.pop();
    if (!canvas) canvas = this.createCanvas(side, side);
    if (canvas.width !== side || canvas.height !== side) {
      canvas.width = side;
      canvas.height = side;
    }
    return canvas;
  }

  /**
   * Paints the page onto a canvas from the tiles, drawing the tiles that are
   * missing. The canvas is the size of the view in device pixels.
   */
  draw(ctx: Ctx, doc: Document, pageId: NodeId, frame: TileFrame): TileStats {
    const stats: TileStats = { drawn: 0, reused: 0, preview: false };
    const scale = frame.viewport.zoom * frame.dpr;
    const width = Math.round(frame.size.width * frame.dpr);
    const height = Math.round(frame.size.height * frame.dpr);
    this.update(doc, pageId, frame.hiddenIds);

    if (scale !== this.scale) {
      if (frame.zooming && this.tiles.size > 0 && this.scale > 0) {
        this.drawScaled(ctx, frame, width, height, doc, pageId);
        stats.preview = true;
        return stats;
      }
      this.invalidateAll();
      this.scale = scale;
    }

    const pad = Math.min(MAX_PAD, Math.ceil(this.padOf(doc) * scale) + 2);
    const ox = frame.viewport.x * scale;
    const oy = frame.viewport.y * scale;
    const i0 = Math.floor(ox / TILE_SIZE);
    const j0 = Math.floor(oy / TILE_SIZE);
    const i1 = Math.floor((ox + width) / TILE_SIZE);
    const j1 = Math.floor((oy + height) / TILE_SIZE);
    const now = ++this.clock;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    // Tiles are opaque (each has the page's colour under it), so drawing one over another replaces it.
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = false;
    /** Draws a tile, or the layers of it that reach into a part of the page. Both put them at the same pixels, so a part looks just as it does in the whole. */
    const paint = (i: number, j: number, within?: Rect): { canvas: TileCanvas; textReach: number } | null => {
      const side = TILE_SIZE + pad * 2;
      const canvas = this.canvasOf(side);
      const c = canvas?.getContext('2d') as Ctx | null | undefined;
      if (!canvas || !c) return null;
      const { textReach = 0 } = renderScene(c, doc, pageId, {
        size: { width: side, height: side },
        dpr: 1,
        viewport: { x: (i * TILE_SIZE - pad) / scale, y: (j * TILE_SIZE - pad) / scale, zoom: scale },
        measurer: frame.measurer,
        images: frame.images,
        hiddenIds: frame.hiddenIds,
        createCanvas: this.createCanvas,
        outline: frame.outline,
        within,
      });
      return { canvas, textReach };
    };
    let glass: Rect[] | null = null;
    /** Whether a layer that shows what is behind it is on a tile, or in the room round it. */
    const glazed = (i: number, j: number): boolean => {
      const room = pad / scale;
      const side = TILE_SIZE / scale + room * 2;
      const tile = { x: (i * TILE_SIZE) / scale - room, y: (j * TILE_SIZE) / scale - room, width: side, height: side };
      glass ??= backdropsOn(doc, pageId).map((id) => getRenderBounds(doc, id));
      return glass.some((bounds) => rectsIntersect(bounds, tile));
    };
    /** Draws the changed part of a tile again. False where that is not enough and the whole tile has to be. */
    const patch = (i: number, j: number, tile: Tile, dirty: NonNullable<Tile['dirty']>): boolean => {
      // Text paints outside its layer: what changed may have, and so may what is beside it.
      const reach = Math.ceil(tile.textReach);
      const x0 = Math.max(0, dirty.x0 - reach);
      const y0 = Math.max(0, dirty.y0 - reach);
      const w = Math.min(TILE_SIZE, dirty.x1 + reach) - x0;
      const h = Math.min(TILE_SIZE, dirty.y1 + reach) - y0;
      if (Math.max(w, h) > TILE_SIZE / 2) return false;
      // Glass and background blurs work on the pixels round them, over any distance once one is over another.
      if (glazed(i, j)) return false;
      const c = tile.canvas.getContext('2d') as Ctx | null;
      const room = pad + reach;
      const painted = c && paint(i, j, { x: (i * TILE_SIZE + x0 - room) / scale, y: (j * TILE_SIZE + y0 - room) / scale, width: (w + room * 2) / scale, height: (h + room * 2) / scale });
      if (!c || !painted) return false;
      // New text that reaches further than any did.
      const enough = painted.textReach <= tile.textReach;
      if (enough) {
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.globalAlpha = 1;
        c.globalCompositeOperation = 'source-over';
        c.drawImage(painted.canvas, pad + x0, pad + y0, w, h, pad + x0, pad + y0, w, h);
      }
      this.release(painted.canvas);
      return enough;
    };
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const key = `${i},${j}`;
        let tile = this.tiles.get(key);
        if (tile && tile.pad !== pad) {
          this.release(tile.canvas);
          this.tiles.delete(key);
          tile = undefined;
        }
        if (tile?.dirty && !patch(i, j, tile, tile.dirty)) {
          this.release(tile.canvas);
          this.tiles.delete(key);
          tile = undefined;
        } else if (tile?.dirty) {
          tile.dirty = undefined;
          stats.drawn++;
          stats.reused--;
        }
        if (!tile) {
          const painted = paint(i, j);
          if (!painted) continue;
          tile = { ...painted, pad, used: now };
          this.tiles.set(key, tile);
          stats.drawn++;
        } else stats.reused++;
        tile.used = now;
        ctx.drawImage(tile.canvas, pad, pad, TILE_SIZE, TILE_SIZE, Math.round(i * TILE_SIZE - ox), Math.round(j * TILE_SIZE - oy), TILE_SIZE, TILE_SIZE);
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.imageSmoothingEnabled = true;
    this.evict(now);
    return stats;
  }

  /** Shows the tiles made at the cached zoom, scaled to the current one, over the page's colour. */
  private drawScaled(ctx: Ctx, frame: TileFrame, width: number, height: number, doc: Document, pageId: NodeId): void {
    const page = doc.nodes[pageId];
    const ratio = (frame.viewport.zoom * frame.dpr) / this.scale;
    const ox = frame.viewport.x * this.scale;
    const oy = frame.viewport.y * this.scale;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    const bg = page && 'backgroundColor' in page ? page.backgroundColor : { r: 0.118, g: 0.118, b: 0.118 };
    ctx.fillStyle = `rgb(${Math.round(bg.r * 255)}, ${Math.round(bg.g * 255)}, ${Math.round(bg.b * 255)})`;
    ctx.fillRect(0, 0, width, height);
    ctx.imageSmoothingEnabled = true;
    for (const [key, tile] of this.tiles) {
      const [i, j] = key.split(',').map(Number) as [number, number];
      const x = (i * TILE_SIZE - ox) * ratio;
      const y = (j * TILE_SIZE - oy) * ratio;
      const side = TILE_SIZE * ratio;
      if (x > width || y > height || x + side < 0 || y + side < 0) continue;
      // A hair larger, so that neighbouring tiles leave no seam between them.
      ctx.drawImage(tile.canvas, tile.pad, tile.pad, TILE_SIZE, TILE_SIZE, x, y, side + 0.5, side + 0.5);
    }
  }

  /** Lets go of the tiles used longest ago beyond the limit. */
  private evict(now: number): void {
    if (this.tiles.size <= this.maxTiles) return;
    const old = [...this.tiles.entries()].filter(([, tile]) => tile.used !== now).sort((a, b) => a[1].used - b[1].used);
    for (const [key, tile] of old) {
      if (this.tiles.size <= this.maxTiles) break;
      this.tiles.delete(key);
      this.release(tile.canvas);
    }
  }
}
