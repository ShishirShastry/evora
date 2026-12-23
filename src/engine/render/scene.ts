import { drawShapedRun } from './shapedText';
import { withPaintBlend } from './paintBlend';
import {
  approximateMeasurer,
  expandRect,
  childrenNear,
  getChildIds,
  paintOrderChildIds,
  paintsArea,
  regionPainting,
  getWorldBounds,
  getWorldMatrix,
  getWorldRotation,
  hasArc,
  hasVisiblePaint,
  isLayer,
  isPage,
  layoutText,
  miterLimitOf,
  networkGeometry,
  nodesThat,
  rectsIntersect,
  strokeCapOf,
  unionRects,
  widthProfileOf,
  type BlendMode,
  type BlurEffect,
  type DesignNode,
  type Document,
  type GlassEffect,
  type NoiseEffect,
  type PatternPaint,
  type TextureEffect,
  type GradientPaint,
  type LayerNode,
  type NodeId,
  type NodeMap,
  type Paint,
  type ReachOf,
  type Rect,
  type ShadowEffect,
  type StrokeAlign,
  type StrokeCap,
  type StrokeJoin,
  type TextLayout,
  type TextMeasurer,
  type TextNode,
  type TextRun,
  cutRun,
  posedText,
  textPoseReach,
  type PosedPart,
  type TextPiece,
} from '../../core';
import type { ImageSource } from '../images/imageCache';
import { applyTextStyle } from '../text/measure';
import { drawDecoration } from './textDecoration';
import { strokeIsFilled, traceVariableStroke } from './variableStroke';
import { displacementPixels, GLASS_SHADER, PROGRESSIVE_LEVELS, PROGRESSIVE_SHADER, glassPixels, grainGrid, lightDirection, noisePixels, seedOf, TEXTURE_SHADER, texturePixels, type GrainGrid, type Pixels } from './effects';
import { gpuAvailable, gpuBlur, runShader } from './gpu';
import { shaderPicture, shaderTime } from './shaders';
import { renderBudget } from '../perf/budget';
import { visibleRect, type Size, type Viewport } from '../viewport';
import { applyLuminance, maskComposite, maskTypeOf } from './maskModes';
import { pathEffectsReach } from '../../core/vector/pathEffects';
import { brushReach, strokeBrushOf } from '../../core/vector/brushes';
import { expandRepeats, repeatBounds } from '../../core/ops/repeat';
import { applyToPoint as applyMatrix, invert as invertMatrix } from '../../core/math/matrix';
import { textOnPathWorldPoints, textPathLayout } from '../../core/text/textOnPath';
import { glyphsOnPath } from './textOnPath';
import {
  strokeSideBands,
  strokeWidthOf,
  arrowHeads,
  clipPath,
  fillPath,
  fillRuleOf,
  fillStretchedGradient,
  fillWithPaint,
  isStretchedGradient,
  paintStyle,
  rgbToCss,
  type PaintPictures,
  traceRegions,
  imagePaintPattern,
  traceArrowHead,
  traceLayerPath,
  traceStrokePath,
} from './paint';

export interface RenderStats {
  /** The furthest, in device pixels, that text drawn may have painted outside its layer's render bounds. */
  textReach?: number;
  /** Layers actually painted. */
  drawn: number;
  /** Layers (with their subtrees) skipped because they are outside the viewport. */
  culled: number;
}

/** Creates a scratch canvas of the given pixel size. Injected so the renderer has no DOM dependency. */
export type CanvasFactory = (pixelWidth: number, pixelHeight: number) => HTMLCanvasElement | OffscreenCanvas;

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A rectangle of the canvas, in device pixels. */
type PixelRegion = { x: number; y: number; w: number; h: number };

/** A scratch canvas in use, and the part of it that was cleared for the job. */
interface Scratch {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  ctx: Ctx;
  region: PixelRegion;
}

/**
 * Whether shadow spread can be drawn by tracing a layer's outline narrower or
 * wider: true for boxes and whole ellipses. Every other outline is grown or
 * shrunk on a scratch canvas.
 */
function spreadsByInset(node: LayerNode): boolean {
  return node.type === 'RECTANGLE' || node.type === 'FRAME' || (node.type === 'ELLIPSE' && !hasArc(node));
}

export interface RenderOptions {
  /** Size of the canvas in CSS pixels. */
  size: Size;
  /** Device pixel ratio the canvas backing store was sized with. */
  dpr: number;
  viewport: Viewport;
  /**
   * Needed for anything that must be composited as a whole: a group with
   * partial opacity, a blend mode, a layer blur, or the shadow of a group.
   * Without it those are painted directly, which is close but not exact.
   */
  createCanvas?: CanvasFactory;
  /** Paint the page background. Off for exports that need transparency. */
  background?: boolean;
  /** Measures text for layout. Must be the measurer the editor sizes text layers with. */
  measurer?: TextMeasurer;
  /** Layers to leave out, for example a text layer that is being edited in place. */
  hiddenIds?: ReadonlySet<NodeId>;
  /** Decoded images for image fills. Without it, image fills are drawn as placeholders. */
  images?: ImageSource;
  /**
   * Paint only these layers, each with everything in it, where they are on
   * the page, and nothing of what they are in: what an export of a layer
   * shows. Without it the whole page is painted.
   */
  roots?: readonly NodeId[];
  /** Seconds since playing began, for shader fills that play. Without it they stand still. */
  time?: number;
  /**
   * Outline mode: every visible layer is drawn as a one-pixel line along its
   * outline (text as its box with its glyphs outlined), with no fills,
   * strokes, effects, masks or clipping, so what is hidden under or inside
   * other layers can be seen and picked out.
   */
  outline?: boolean;
  /** Leaves out layers that don't reach into this part of the page (page units). The picture is whole within it alone. */
  within?: Rect;
}

const CAPS: Record<StrokeCap, CanvasLineCap> = { NONE: 'butt', ROUND: 'round', SQUARE: 'square' };
const JOINS: Record<StrokeJoin, CanvasLineJoin> = { MITER: 'miter', BEVEL: 'bevel', ROUND: 'round' };
const BLENDS: Record<BlendMode, GlobalCompositeOperation> = {
  NORMAL: 'source-over',
  DARKEN: 'darken',
  MULTIPLY: 'multiply',
  COLOR_BURN: 'color-burn',
  LIGHTEN: 'lighten',
  SCREEN: 'screen',
  COLOR_DODGE: 'color-dodge',
  OVERLAY: 'overlay',
  SOFT_LIGHT: 'soft-light',
  HARD_LIGHT: 'hard-light',
  DIFFERENCE: 'difference',
  EXCLUSION: 'exclusion',
  HUE: 'hue',
  SATURATION: 'saturation',
  COLOR: 'color',
  LUMINOSITY: 'luminosity',
};

/**
 * Where a layer's stroke actually goes. A line has no inside, and neither has
 * a vector with a loose end or a branch, so those are always stroked along
 * their centre.
 */
export function strokeAlignOf(node: LayerNode): StrokeAlign {
  if (node.type === 'LINE') return 'CENTER';
  if (node.type === 'VECTOR' && !networkGeometry(node.network).closed) return 'CENTER';
  return node.strokeAlign;
}

const renderBoundsCache = new WeakMap<NodeMap, Map<NodeId, Rect>>();

/** Grain pictures, by what they are made of: a few dozen, the oldest let go first. */
const grainCache = new Map<string, HTMLCanvasElement | OffscreenCanvas>();

function grainCanvas(kind: string, grid: GrainGrid, seed: number, options: RenderOptions, make: () => Pixels): HTMLCanvasElement | OffscreenCanvas | null {
  const key = `${kind}|${grid.x},${grid.y},${grid.columns},${grid.rows},${grid.size}|${seed}`;
  const cached = grainCache.get(key);
  if (cached) {
    grainCache.delete(key);
    grainCache.set(key, cached);
    return cached;
  }
  if (!options.createCanvas) return null;
  const canvas = options.createCanvas(grid.columns, grid.rows);
  if (canvas.width !== grid.columns || canvas.height !== grid.rows) {
    canvas.width = grid.columns;
    canvas.height = grid.rows;
  }
  const c = canvas.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!c || typeof c.createImageData !== 'function') return null;
  const pixels = make();
  const image = c.createImageData(grid.columns, grid.rows);
  image.data.set(pixels.data);
  c.putImageData(image, 0, 0);
  grainCache.set(key, canvas);
  trimGrains();
  return canvas;
}

function trimGrains(): void {
  const most = Math.max(1, renderBudget().grainPictures);
  while (grainCache.size > most) grainCache.delete(grainCache.keys().next().value as string);
}

const animatedCache = new WeakMap<NodeMap, boolean>();

/** Whether anything in a document has a shader fill that plays: if so a player paints every frame. */
export function hasAnimatedFills(doc: Document): boolean {
  const known = animatedCache.get(doc.nodes);
  if (known !== undefined) return known;
  const plays = (paint: Paint): boolean => paint.type === 'SHADER' && paint.animated && paint.visible;
  const found = nodesThat(doc.nodes, 'animatedFills', (node) => isLayer(node) && (node.fills.some(plays) || node.strokes.some(plays))).size > 0;
  animatedCache.set(doc.nodes, found);
  return found;
}

/** Pattern tiles, by document version: a change to the file makes them again. */
let tileCache = new WeakMap<NodeMap, Map<string, PatternTile | null>>();
/** The pattern tiles of the document drawn last, to trim when the budget shrinks. */
let lastTiles: Map<string, PatternTile | null> | null = null;

function trimPatternTiles(cache: Map<string, PatternTile | null>): void {
  const most = Math.max(1, renderBudget().patternTiles);
  while (cache.size > most) cache.delete(cache.keys().next().value as string);
}

/**
 * Lets go of the pictures the renderer keeps beyond the current budget
 * (`../perf/budget.ts`): grain and pattern tiles. With `all`, of all of them.
 */
export function trimRenderCaches(all = false): void {
  if (all) {
    grainCache.clear();
    tileCache = new WeakMap();
    lastTiles = null;
    return;
  }
  trimGrains();
  if (lastTiles) trimPatternTiles(lastTiles);
}
/** Sources being drawn into a tile right now: a pattern that shows itself, however deep, stops there. */
const tilesInProgress = new Set<NodeId>();

interface PatternTile {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** The size the canvas covers, in the filled layer's units: one tile, or two for the hexagonal kinds. */
  width: number;
  height: number;
  /** One tile's width, with its spacing. */
  tileWidth: number;
}

function pageOf(doc: Document, id: NodeId): NodeId | null {
  let current: DesignNode | undefined = doc.nodes[id];
  for (let step = 0; current && step < 1000; step++) {
    if (isPage(current)) return current.id;
    current = current.parentId === null ? undefined : doc.nodes[current.parentId];
  }
  return null;
}

/**
 * The tile a pattern fill repeats, `ppu` pixels to the unit: its source layer
 * drawn as it looks, scaled, with the spacing round it, and for the hexagonal
 * kinds a second row (or column) shifted by half a tile.
 */
function patternTile(doc: Document, paint: PatternPaint, ppu: number, options: RenderOptions): PatternTile | null {
  let cache = tileCache.get(doc.nodes);
  if (!cache) {
    cache = new Map();
    tileCache.set(doc.nodes, cache);
  }
  lastTiles = cache;
  const key = `${paint.sourceNodeId}|${paint.tileType}|${paint.scalingFactor}|${paint.spacing.x},${paint.spacing.y}|${ppu}`;
  if (cache.has(key)) {
    const found = cache.get(key) ?? null;
    // Most recently used last, so that trimming lets go of the oldest.
    cache.delete(key);
    cache.set(key, found);
    return found;
  }
  const source = doc.nodes[paint.sourceNodeId];
  const pageId = pageOf(doc, paint.sourceNodeId);
  if (!isLayer(source) || !pageId || !options.createCanvas || tilesInProgress.has(paint.sourceNodeId)) return null;
  const bounds = getRenderBounds(doc, paint.sourceNodeId);
  const f = paint.scalingFactor;
  const w = bounds.width * f;
  const h = bounds.height * f;
  if (w <= 0 || h <= 0) return null;
  const stepX = Math.max(w + paint.spacing.x, w * 0.05);
  const stepY = Math.max(h + paint.spacing.y, h * 0.05);
  const across = paint.tileType === 'VERTICAL_HEXAGONAL' ? 2 : 1;
  const down = paint.tileType === 'HORIZONTAL_HEXAGONAL' ? 2 : 1;
  // A tile of at most 2048 pixels a side: past that it is made at a lower resolution.
  const density = Math.min(ppu, 2048 / Math.max(stepX * across, stepY * down, w, h));
  const one = options.createCanvas(Math.ceil(w * density), Math.ceil(h * density));
  const tile = options.createCanvas(Math.max(1, Math.round(stepX * across * density)), Math.max(1, Math.round(stepY * down * density)));
  const oneCtx = one.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  const tileCtx = tile.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!oneCtx || !tileCtx) return null;
  // The source is shown even where it is hidden on the canvas, as a pattern's source often is.
  const shown: Document = source.visible ? doc : { ...doc, nodes: { ...doc.nodes, [source.id]: { ...source, visible: true } } };
  tilesInProgress.add(paint.sourceNodeId);
  try {
    renderScene(oneCtx, shown, pageId, {
      size: { width: Math.ceil(w * density), height: Math.ceil(h * density) },
      dpr: 1,
      viewport: { x: bounds.x, y: bounds.y, zoom: f * density },
      roots: [paint.sourceNodeId],
      background: false,
      createCanvas: options.createCanvas,
      images: options.images,
      measurer: options.measurer,
    });
  } finally {
    tilesInProgress.delete(paint.sourceNodeId);
  }
  tileCtx.setTransform(1, 0, 0, 1, 0, 0);
  tileCtx.clearRect(0, 0, tile.width, tile.height);
  const place = (x: number, y: number): void => tileCtx.drawImage(one, x * density, y * density);
  place(0, 0);
  if (paint.tileType === 'HORIZONTAL_HEXAGONAL') {
    place(stepX / 2, stepY);
    place(-stepX / 2, stepY);
  } else if (paint.tileType === 'VERTICAL_HEXAGONAL') {
    place(stepX, stepY / 2);
    place(stepX, -stepY / 2);
  }
  const out: PatternTile = { canvas: tile, width: stepX * across, height: stepY * down, tileWidth: stepX };
  cache.set(key, out);
  trimPatternTiles(cache);
  return out;
}

/** How far a text layer's lines may paint outside its box, with room for tall glyphs. */
const textOverrun = (node: TextNode, layout: TextLayout): number =>
  textPoseReach(node) + Math.max(0, layout.width - node.width) + Math.max(0, layout.height - node.height) + Math.max(node.fontSize, layout.lineHeight) * 2;

/**
 * Page-space bounds of everything a layer paints: its box, its stroke, its
 * shadows and blur, and for a group or a frame that does not clip, its
 * descendants too. Used for culling and for sizing offscreen compositing.
 */
export function getRenderBounds(doc: Document, id: NodeId): Rect {
  let cache = renderBoundsCache.get(doc.nodes);
  if (!cache) {
    cache = new Map();
    renderBoundsCache.set(doc.nodes, cache);
  }
  const cached = cache.get(id);
  if (cached) return cached;
  const node = doc.nodes[id];
  let bounds = getWorldBounds(doc, id);
  if (isLayer(node)) {
    // A live offset path reaches beyond the layer's box.
    if (pathEffectsReach(node) > 0) bounds = expandRect(bounds, pathEffectsReach(node));
    if (strokeWidthOf(node) > 0 && node.strokes.length > 0) {
      // The mitred tip of a sharp corner of a vector reaches well beyond the corner itself.
      const sharp = (node.type === 'VECTOR' || node.type === 'BOOLEAN_OPERATION') && node.strokeJoin === 'MITER';
      const tip = sharp ? Math.max(2, miterLimitOf(node)) / 2 : 1;
      bounds = expandRect(bounds, strokeWidthOf(node) * (strokeAlignOf(node) === 'OUTSIDE' ? Math.max(1, tip * (sharp ? 2 : 1)) : tip));
      // A stroke of varying width reaches as far as its widest point.
      const profile = widthProfileOf(node);
      if (profile) bounds = expandRect(bounds, (strokeWidthOf(node) * Math.max(1, ...profile.map((p) => p.width))) / 2);
      const brush = strokeBrushOf(node);
      if (brush) bounds = expandRect(bounds, strokeWidthOf(node) * brushReach(brush, profile));
      // Arrowheads reach beyond the ends of the stroke.
      const reach = arrowHeads(node).reduce((most, head) => Math.max(most, head.reach), 0);
      if (reach > 0) bounds = expandRect(bounds, reach);
    }
    // The parts of a text that is animated by part move about it.
    const moved = textPoseReach(node);
    if (moved > 0) bounds = expandRect(bounds, moved);
    if (node.type === 'TEXT') {
      // Text on a path paints along the path, wherever that is.
      const along = textOnPathWorldPoints(doc, node);
      if (along && along.length > 0) {
        const xs = along.map((p) => p.x);
        const ys = along.map((p) => p.y);
        const pad = node.fontSize * 1.5 * Math.max(1, node.characters.split('\n').length) + Math.abs(node.textPath?.baselineShift ?? 0);
        bounds = expandRect({ x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }, pad);
      }
    }
    if (node.repeat) {
      // A live repeat paints its copies too.
      const parent = getWorldMatrix(doc, node.parentId);
      const toParent = invertMatrix(parent);
      const corners = [
        { x: bounds.x, y: bounds.y },
        { x: bounds.x + bounds.width, y: bounds.y },
        { x: bounds.x, y: bounds.y + bounds.height },
        { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
      ].map((p) => applyMatrix(toParent, p));
      const copies = repeatBounds(node, corners);
      if (copies) {
        const box = [
          { x: copies.x, y: copies.y },
          { x: copies.x + copies.width, y: copies.y },
          { x: copies.x, y: copies.y + copies.height },
          { x: copies.x + copies.width, y: copies.y + copies.height },
        ].map((p) => applyMatrix(parent, p));
        const xs = box.map((p) => p.x);
        const ys = box.map((p) => p.y);
        bounds = unionRects([bounds, { x: Math.min(...xs), y: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) }]) ?? bounds;
      }
    }
    if ((node.type === 'FRAME' && !node.clipsContent) || node.type === 'GROUP') {
      const parts = [bounds];
      for (const childId of getChildIds(doc, id)) {
        const child = doc.nodes[childId];
        if (isLayer(child) && child.visible) parts.push(getRenderBounds(doc, childId));
      }
      bounds = unionRects(parts) ?? bounds;
    }
    let reach = 0;
    for (const effect of node.effects) {
      if (!effect.visible) continue;
      if (effect.type === 'DROP_SHADOW') {
        reach = Math.max(reach, Math.abs(effect.offsetX) + Math.abs(effect.offsetY) + effect.blur + Math.max(0, effect.spread));
      } else if (effect.type === 'LAYER_BLUR') {
        reach = Math.max(reach, (effect.blurType === 'PROGRESSIVE' ? Math.max(effect.radius, effect.startRadius) : effect.radius) * 3);
      } else if (effect.type === 'TEXTURE' && !effect.clipToShape) reach = Math.max(reach, effect.radius + 1);
    }
    if (reach > 0) bounds = expandRect(bounds, reach);
  }
  cache.set(id, bounds);
  return bounds;
}

/** What `childrenNear` goes by when painting. A text on a path paints wherever the path is, so its place is not known from what it is in. */
const paintReach: ReachOf = (doc, id) => (holdsTextOnPath(doc, id) ? null : getRenderBounds(doc, id));

function holdsTextOnPath(doc: Document, id: NodeId): boolean {
  const node = doc.nodes[id];
  if (node?.type === 'FRAME' && node.clipsContent) return false;
  return (node?.type === 'TEXT' && node.textPath != null) || getChildIds(doc, id).some((child) => holdsTextOnPath(doc, child));
}

/**
 * Paints one page of a document. The same function renders the editor canvas
 * and, with an identity viewport on an offscreen canvas, image exports.
 */
export function renderScene(ctx: Ctx, doc: Document, pageId: NodeId, options: RenderOptions): RenderStats {
  // Live repeats are painted as the copies they show.
  doc = expandRepeats(doc);
  const { size, dpr, viewport } = options;
  const stats: RenderStats = { drawn: 0, culled: 0 };
  const page = doc.nodes[pageId];
  const pixelWidth = Math.round(size.width * dpr);
  const pixelHeight = Math.round(size.height * dpr);

  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, pixelWidth, pixelHeight);
  if (!isPage(page)) return stats;
  if (options.background !== false) {
    ctx.fillStyle = rgbToCss(page.backgroundColor);
    ctx.fillRect(0, 0, pixelWidth, pixelHeight);
  }

  const scale = viewport.zoom * dpr;
  const offsetX = -viewport.x * scale;
  const offsetY = -viewport.y * scale;
  const visible = options.within ?? visibleRect(viewport, size);
  const scratch: (HTMLCanvasElement | OffscreenCanvas)[] = [];
  const measurer = options.measurer ?? approximateMeasurer;
  /**
   * A shadow is drawn without the thing that casts it by drawing that thing
   * this far off the canvas and offsetting its shadow back by the same amount.
   */
  const away = (pixelWidth + pixelHeight) * 2 + 4000;

  const setLayerTransform = (target: Ctx, id: NodeId, shiftX = 0): void => {
    const m = getWorldMatrix(doc, id);
    target.setTransform(m[0] * scale, m[1] * scale, m[2] * scale, m[3] * scale, m[4] * scale + offsetX + shiftX, m[5] * scale + offsetY);
  };

  /** Device pixels per unit of a layer's own space: the canvas's zoom times however much the layer and what it is in are scaled. */
  const pixelsPerUnit = (id: NodeId): number => {
    const m = getWorldMatrix(doc, id);
    return scale * Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2])) || scale;
  };

  /** Where a point of a layer's own space is on the canvas, in device pixels. */
  const toDevice = (id: NodeId, x: number, y: number): { x: number; y: number } => {
    const m = getWorldMatrix(doc, id);
    return { x: (m[0] * x + m[2] * y + m[4]) * scale + offsetX, y: (m[1] * x + m[3] * y + m[5]) * scale + offsetY };
  };

  /**
   * The images as one layer sees them: a video or GIF plays per layer, so
   * the source is told which layer is painted. `drawingId` is the layer
   * whose fills, strokes or text are being painted now (for the patterns
   * images on strokes and text are drawn with).
   */
  let drawingId: NodeId | undefined;
  const imagesOf = (id: NodeId | undefined): ImageSource | undefined => {
    const source = options.images;
    if (!source?.frame || id === undefined) return source;
    return { get: (hash) => source.get(hash), frame: (paint) => source.frame?.(paint, id) ?? null };
  };

  /**
   * The pictures pattern and shader fills are drawn with. Their size follows
   * the zoom in steps of about a fifth, so zooming a little reuses them.
   */
  const pictures: PaintPictures = {
    pattern(target, paint, width, height) {
      if (typeof DOMMatrix === 'undefined' || width <= 0 || height <= 0) return null;
      const t = typeof target.getTransform === 'function' ? target.getTransform() : null;
      const exact = t ? Math.sqrt(Math.abs(t.a * t.d - t.b * t.c)) : scale;
      const ppu = Math.pow(2, Math.ceil(Math.log2(Math.max(exact, 1e-3)) * 4) / 4);
      if (paint.type === 'SHADER') {
        const fit = Math.min(1, 2048 / Math.max(width * ppu, height * ppu));
        const picture = shaderPicture(paint, width * ppu * fit, height * ppu * fit, shaderTime(paint, options.time));
        const pattern = picture ? target.createPattern(picture, 'no-repeat') : null;
        if (!picture || !pattern) return null;
        pattern.setTransform(new DOMMatrix([width / picture.width, 0, 0, height / picture.height, 0, 0]));
        return pattern;
      }
      return patternOf(target, paint, width, ppu);
    },
    image(target, paint, width, height) {
      const t = typeof target.getTransform === 'function' ? target.getTransform() : null;
      const exact = t ? Math.sqrt(Math.abs(t.a * t.d - t.b * t.c)) : scale;
      return imagePaintPattern(target, paint, width, height, imagesOf(drawingId), Math.pow(2, Math.ceil(Math.log2(Math.max(exact, 1e-3)) * 4) / 4));
    },
  };

  /** A pattern fill's repeating tile as a canvas pattern in the layer's space, `width` units wide. */
  const patternOf = (target: Ctx, paint: PatternPaint, width: number, ppu: number): CanvasPattern | null => {
    const tile = patternTile(doc, paint, ppu, options);
    if (!tile) return null;
    const pattern = target.createPattern(tile.canvas, 'repeat');
    if (!pattern) return null;
    const shift = paint.horizontalAlignment === 'CENTER' ? (width - tile.tileWidth) / 2 : paint.horizontalAlignment === 'END' ? width - tile.tileWidth : 0;
    pattern.setTransform(new DOMMatrix([tile.width / tile.canvas.width, 0, 0, tile.height / tile.canvas.height, shift, 0]));
    return pattern;
  };

  /** Applies a shadow's settings to a context. Offsets follow the layer's own axes, so a rotated layer casts a rotated shadow. */
  const setShadow = (target: Ctx, id: NodeId, shadow: ShadowEffect, shiftX: number): void => {
    const r = (getWorldRotation(doc, id) * Math.PI) / 180;
    const cos = Math.cos(r);
    const sin = Math.sin(r);
    target.shadowColor = rgbToCss(shadow.color, shadow.opacity);
    target.shadowBlur = shadow.blur * scale;
    target.shadowOffsetX = (shadow.offsetX * cos - shadow.offsetY * sin) * scale + shiftX;
    target.shadowOffsetY = (shadow.offsetX * sin + shadow.offsetY * cos) * scale;
  };

  /**
   * Calls `draw` for the runs of a text layer that are wanted, list markers
   * included, with the font of each set on the context.
   */
  const textRuns = (target: Ctx, node: TextNode, wanted: (run: TextRun) => boolean, draw: (run: TextRun, baseline: number) => void): void => {
    const layout = layoutText(node, measurer);
    stats.textReach = Math.max(stats.textReach ?? 0, textOverrun(node, layout) * pixelsPerUnit(node.id));
    target.textBaseline = 'alphabetic';
    target.textAlign = 'left';
    // Text on a path: each glyph is drawn on its own, turned to follow the path.
    const onPath = textPathLayout(doc, node, layout.lines);
    if (onPath) draw = glyphsOnPath(target, onPath, measurer, draw);
    let style: TextRun['style'] | null = null;
    const posed = posedText(node, layout, measurer, onPath);
    if (posed) {
      const { parts, pieces } = posed;
      for (let i = 0; i < pieces.length; i++) {
        const piece = pieces[i] as TextPiece;
        const part = parts[piece.part] as PosedPart;
        if (part.opacity <= 0 || !wanted(piece.run)) continue;
        if (piece.run.style !== style) {
          applyTextStyle(target, piece.run.style);
          style = piece.run.style;
        }
        if ('direction' in target) (target as Ctx & { direction: CanvasDirection }).direction = piece.run.direction ?? 'ltr';
        if (part.still) {
          // Neighbours at rest are drawn as one, as in the still text.
          let to = piece.to;
          for (let next = pieces[i + 1]; next && next.source === piece.source && next.from === to && parts[next.part]?.still; next = pieces[++i + 1]) to = next.to;
          draw(to === piece.to ? piece.run : cutRun(piece.source, piece.from, to, measurer), piece.baseline);
          continue;
        }
        target.save();
        target.transform(...part.matrix);
        target.globalAlpha *= part.opacity;
        if (part.blur > 0 && 'filter' in target) target.filter = `blur(${part.blur * Math.hypot(part.matrix[0], part.matrix[1]) * pixelsPerUnit(node.id)}px)`;
        draw(piece.run, piece.baseline);
        target.restore();
      }
      return;
    }
    for (const line of layout.lines) {
      for (const run of line.marker ? [line.marker, ...line.runs] : line.runs) {
        if (run.text === '' || !wanted(run)) continue;
        if (run.style !== style) {
          applyTextStyle(target, run.style);
          style = run.style;
        }
        // Each run is all one way, which also turns its brackets the right way round.
        if ('direction' in target) (target as Ctx & { direction: CanvasDirection }).direction = run.direction ?? 'ltr';
        draw(run, line.baseline);
      }
    }
  };

  /**
   * For a mirrored text layer, turns the layer's box over about its own middle, so that everything
   * drawn into it afterwards comes out mirrored. Returns whether it did; if so the caller restores the context.
   */
  const mirrorText = (target: Ctx, node: TextNode): boolean => {
    if (!node.flipX && !node.flipY) return false;
    target.save();
    target.translate(node.flipX ? node.width : 0, node.flipY ? node.height : 0);
    target.scale(node.flipX ? -1 : 1, node.flipY ? -1 : 1);
    return true;
  };

  /** Fills the glyphs of one run, and its underline or strikethrough, with whatever the context is set to fill with. */
  const fillRun = (target: Ctx, run: TextRun, baseline: number): void => {
    if (!drawShapedRun(target, run, baseline, 'fill')) target.fillText(run.text, run.x, baseline);
    drawDecoration(target, run, baseline);
  };

  /**
   * Paints a text layer: its fills colour the glyphs, except those with a
   * colour of their own; its inner shadows fall inside the glyphs; its
   * strokes outline them. Radial, angular and diamond gradients are stretched
   * to the box, as on shapes.
   */
  const drawText = (target: Ctx, node: TextNode, innerShadows: readonly ShadowEffect[] = []): void => {
    drawingId = node.id;
    const alpha = target.globalAlpha;
    const mirrored = mirrorText(target, node);
    for (const paint of node.fills) {
      if (!paint.visible || paint.opacity <= 0) continue;
      withPaintBlend(target, paint, () => {
      if (isStretchedGradient(paint)) {
        target.globalAlpha = alpha;
        const painted = paintThroughMask(
          target,
          node,
          paint,
          (c) => {
            c.fillStyle = '#000';
            textRuns(c, node, (run) => run.style.color === null, (run, baseline) => fillRun(c, run, baseline));
          },
          0,
        );
        if (painted) return;
      }
      target.globalAlpha = alpha * paint.opacity;
      target.fillStyle = paintStyle(target, paint, node.width, node.height, pictures);
      textRuns(
        target,
        node,
        (run) => run.style.color === null,
        (run, baseline) => fillRun(target, run, baseline),
      );
      });
    }
    // Parts with a colour of their own are painted in it once, whatever the layer's fills are.
    target.globalAlpha = alpha;
    textRuns(
      target,
      node,
      (run) => run.style.color !== null,
      (run, baseline) => {
        if (run.style.color) target.fillStyle = rgbToCss(run.style.color);
        fillRun(target, run, baseline);
      },
    );
    for (const shadow of innerShadows) drawCastInnerShadow(target, node.id, node, shadow);
    if (node.strokeWeight > 0) {
      const outlineGlyphs = (c: Ctx): void => {
        c.lineWidth = node.strokeWeight;
        c.lineJoin = 'round';
        c.setLineDash([]);
        textRuns(
          c,
          node,
          () => true,
          (run, baseline) => drawShapedRun(c, run, baseline, 'stroke') || c.strokeText(run.text, run.x, baseline),
        );
      };
      for (const paint of node.strokes) {
        if (!paint.visible || paint.opacity <= 0) continue;
        withPaintBlend(target, paint, () => {
        if (isStretchedGradient(paint)) {
          target.globalAlpha = alpha;
          const painted = paintThroughMask(
            target,
            node,
            paint,
            (c) => {
              c.strokeStyle = '#000';
              outlineGlyphs(c);
            },
            node.strokeWeight,
          );
          if (painted) return;
        }
        target.globalAlpha = alpha * paint.opacity;
        target.strokeStyle = paintStyle(target, paint, node.width, node.height, pictures);
        outlineGlyphs(target);
        });
      }
    }
    target.globalAlpha = alpha;
    applyTextStyle(target, { ...node, letterSpacing: 0 });
    if ('direction' in target) (target as Ctx & { direction: CanvasDirection }).direction = 'ltr';
    if (mirrored) target.restore();
  };

  const fill = (target: Ctx, node: LayerNode): void => {
    if (node.type === 'LINE' || node.type === 'TEXT') return;
    drawingId = node.id;
    const images = imagesOf(node.id);
    // The regions that show the layer's fills are painted together, then each with fills of its own.
    const painting = regionPainting(node);
    const parts = painting ? [{ regions: painting.plain, fills: node.fills }, ...painting.own.map((own) => ({ regions: [own.region], fills: own.fills }))] : [{ regions: null, fills: node.fills }];
    for (const { regions, fills } of parts) {
      if (regions?.length === 0) continue;
      for (const paint of fills) {
        if (!paint.visible || paint.opacity <= 0) continue;
        if (regions) {
          target.beginPath();
          traceRegions(target, regions);
        } else traceLayerPath(target, node);
        fillWithPaint(target, paint, node.width, node.height, images, fillRuleOf(node), pictures);
      }
    }
  };

  const stroke = (target: Ctx, node: LayerNode): void => {
    drawingId = node.id;
    const bands = strokeSideBands(node);
    if (bands) {
      // A weight for each side: the bands are filled with the stroke's paints, and an inside stroke stays inside rounded corners.
      const alpha = target.globalAlpha;
      for (const paint of node.strokes) {
        if (!paint.visible || paint.opacity <= 0) continue;
        target.save();
        if (node.strokeAlign === 'INSIDE') {
          traceLayerPath(target, node);
          target.clip();
        }
        target.beginPath();
        for (const band of bands) target.rect(band.x, band.y, band.width, band.height);
        fillWithPaint(target, paint, node.width, node.height, imagesOf(node.id), 'nonzero', pictures);
        target.restore();
      }
      target.globalAlpha = alpha;
      return;
    }
    if (node.strokeWeight <= 0 || node.type === 'TEXT') return;
    if (traceVariableStroke(target, node, (rule) => {
      const alpha = target.globalAlpha;
      for (const paint of node.strokes) {
        if (!paint.visible || paint.opacity <= 0) continue;
        fillWithPaint(target, paint, node.width, node.height, imagesOf(node.id), rule, pictures);
        target.globalAlpha = alpha;
      }
    })) return;
    const align = strokeAlignOf(node);
    const rule = fillRuleOf(node);
    const heads = arrowHeads(node);
    const alpha = target.globalAlpha;
    /** Strokes the layer once with whatever stroke style the context has, arrowheads included. */
    const strokeOnce = (c: Ctx): void => {
      c.lineCap = CAPS[strokeCapOf(node)];
      c.lineJoin = JOINS[node.strokeJoin];
      c.miterLimit = miterLimitOf(node);
      c.setLineDash(node.dashPattern);
      if (align === 'CENTER') {
        traceStrokePath(c, node);
        c.lineWidth = node.strokeWeight;
        c.stroke();
        if (heads.length > 0) drawArrowHeads(c, heads);
        return;
      }
      // Inside and outside strokes: draw a double-width stroke and keep only
      // the half on the wanted side of the outline.
      c.save();
      traceLayerPath(c, node);
      if (align === 'INSIDE') clipPath(c, rule);
      else {
        const pad = node.strokeWeight * 2 + 2;
        c.rect(-pad, -pad, node.width + pad * 2, node.height + pad * 2);
        c.clip('evenodd');
      }
      traceLayerPath(c, node, 0, 'stroke');
      c.lineWidth = node.strokeWeight * 2;
      c.stroke();
      c.restore();
    };
    // How far past the box a stroke can reach: a mitred corner, and arrowheads.
    const reach = node.strokeWeight * Math.max(10, miterLimitOf(node)) + heads.reduce((most, head) => Math.max(most, head.reach), 0) + 2;
    for (const paint of node.strokes) {
      if (!paint.visible || paint.opacity <= 0) continue;
      withPaintBlend(target, paint, () => {
      if (isStretchedGradient(paint)) {
        target.globalAlpha = alpha;
        const painted = paintThroughMask(
          target,
          node,
          paint,
          (c) => {
            c.strokeStyle = '#000';
            strokeOnce(c);
          },
          reach,
        );
        if (painted) return;
      }
      target.globalAlpha = alpha * paint.opacity;
      target.strokeStyle = paintStyle(target, paint, node.width, node.height, pictures);
      strokeOnce(target);
      });
    }
    target.globalAlpha = alpha;
    target.setLineDash([]);
  };

  /** Paints arrowheads with the current stroke style: solid, whatever the stroke's dashes. */
  const drawArrowHeads = (target: Ctx, heads: readonly ReturnType<typeof arrowHeads>[number][]): void => {
    target.setLineDash([]);
    for (const head of heads) {
      traceArrowHead(target, head);
      if (head.filled) {
        target.fillStyle = target.strokeStyle;
        target.fill();
      } else target.stroke();
    }
  };

  /**
   * Casts the shadow of what a layer covers, grown or shrunk by the shadow's
   * spread, from a scratch canvas: for text and for outlines other than boxes
   * and ellipses. The target must already have the shadow set, offset by
   * `away`. False when there is no scratch canvas, and nothing was cast.
   */
  const castSpreadShadow = (target: Ctx, id: NodeId, node: LayerNode, shadow: ShadowEffect): boolean => {
    const shape = silhouette(id, node, shadow.spread, layerRegion(id, node, shadowReach(shadow)));
    if (!shape) return false;
    placeAndReturn(target, shape, -away);
    return true;
  };

  /** Draws a layer's drop shadow from its outline, without drawing the layer. */
  const drawOutlineShadow = (target: Ctx, id: NodeId, node: LayerNode, shadow: ShadowEffect): void => {
    target.save();
    setLayerTransform(target, id, -away);
    setShadow(target, id, shadow, away);
    target.fillStyle = '#000';
    target.strokeStyle = '#000';
    if (node.type === 'TEXT') {
      if (shadow.spread === 0 || !castSpreadShadow(target, id, node, shadow)) {
        const mirrored = mirrorText(target, node);
        textRuns(
          target,
          node,
          () => true,
          (run, baseline) => drawShapedRun(target, run, baseline, 'fill') || target.fillText(run.text, run.x, baseline),
        );
        if (mirrored) target.restore();
      }
    } else {
      const filled = node.type !== 'LINE' && paintsArea(node);
      const bands = strokeSideBands(node);
      const stroked = strokeWidthOf(node) > 0 && hasVisiblePaint(node.strokes);
      const boxLike = spreadsByInset(node);
      const align = strokeAlignOf(node);
      if (filled) {
        if (boxLike || shadow.spread === 0 || !castSpreadShadow(target, id, node, shadow)) {
          traceLayerPath(target, node, boxLike ? -shadow.spread : 0);
          fillPath(target, fillRuleOf(node));
        }
      }
      // A stroke with a weight for each side casts the shadow of its bands; an inside one lies within the fill.
      if (bands && stroked && !(filled && align === 'INSIDE')) {
        target.beginPath();
        for (const band of bands) target.rect(band.x, band.y, band.width, band.height);
        target.fill();
      } else if (stroked && strokeIsFilled(node)) {
        traceVariableStroke(target, node, (rule) => fillPath(target, rule));
      } else if (stroked && !(filled && align === 'INSIDE')) {
        traceStrokePath(target, node);
        target.lineCap = CAPS[strokeCapOf(node)];
        target.lineJoin = JOINS[node.strokeJoin];
        target.miterLimit = miterLimitOf(node);
        target.setLineDash(node.dashPattern);
        target.lineWidth = align === 'OUTSIDE' ? node.strokeWeight * 2 : node.strokeWeight;
        target.stroke();
        drawArrowHeads(target, arrowHeads(node));
      }
    }
    target.restore();
  };

  /** Draws a shadow inside the layer's outline: the shadow of everything around the outline, clipped to it. */
  const drawInnerShadow = (target: Ctx, id: NodeId, node: LayerNode, shadow: ShadowEffect): void => {
    const boxLike = spreadsByInset(node);
    // Spread on any other outline is drawn by shrinking the outline on a scratch canvas.
    if (!boxLike && shadow.spread !== 0 && drawCastInnerShadow(target, id, node, shadow)) return;
    target.save();
    setLayerTransform(target, id);
    traceLayerPath(target, node);
    clipPath(target, fillRuleOf(node));
    setLayerTransform(target, id, -away);
    setShadow(target, id, shadow, away);
    traceLayerPath(target, node, boxLike ? shadow.spread : 0);
    const pad = (Math.abs(shadow.offsetX) + Math.abs(shadow.offsetY) + shadow.blur + Math.abs(shadow.spread)) * 2 + 20;
    target.rect(-pad, -pad, node.width + pad * 2, node.height + pad * 2);
    target.fillStyle = '#000';
    target.fill('evenodd');
    target.restore();
  };

  /** Blurs what has been painted so far, within the layer's outline. */
  const drawBackgroundBlur = (target: Ctx, id: NodeId, node: LayerNode, radius: number): void => {
    if (!('filter' in target) || radius <= 0) return;
    // On the GPU: only the part round the layer is read and blurred.
    const canvas = (target as { canvas?: HTMLCanvasElement | OffscreenCanvas }).canvas;
    const r = canvas ? layerRegion(id, node, radius * 3) : null;
    const out = canvas && r && r.w > 0 && r.h > 0 ? gpuBlur({ source: canvas, origin: { x: r.x, y: r.y }, crop: r }, r.w, r.h, radius * scale) : null;
    target.save();
    setLayerTransform(target, id);
    traceLayerPath(target, node);
    clipPath(target, fillRuleOf(node));
    target.setTransform(1, 0, 0, 1, 0, 0);
    if (out && r) target.drawImage(out, 0, 0, r.w, r.h, r.x, r.y, r.w, r.h);
    else {
      target.filter = `blur(${radius * scale}px)`;
      target.drawImage(target.canvas, 0, 0);
    }
    target.restore();
  };

  /** Small canvases for blurring at a lower resolution, reused within this frame. */
  const reduced: (HTMLCanvasElement | OffscreenCanvas)[] = [];

  /**
   * Draws a part of a canvas onto the same part of another, blurred by
   * `radius` pixels. A wide blur is made at a lower resolution and scaled back
   * up, which looks the same and costs a fraction: a blur of 32 pixels is done
   * on a picture an eighth of the size.
   */
  const blurRegion = (dst: Ctx, source: HTMLCanvasElement | OffscreenCanvas, r: PixelRegion, radius: number): void => {
    const gpu = radius > 0 ? gpuBlur({ source, origin: { x: r.x, y: r.y }, crop: r }, r.w, r.h, radius) : null;
    if (gpu) {
      dst.drawImage(gpu, 0, 0, r.w, r.h, r.x, r.y, r.w, r.h);
      return;
    }
    const factor = radius > 8 ? Math.min(8, radius / 4) : 1;
    if (radius <= 0 || !('filter' in dst)) {
      dst.drawImage(source, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
      return;
    }
    if (factor <= 1 || !options.createCanvas) {
      dst.filter = `blur(${radius}px)`;
      dst.drawImage(source, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
      dst.filter = 'none';
      return;
    }
    const pad = 2;
    const w = Math.ceil(r.w / factor) + pad * 2;
    const h = Math.ceil(r.h / factor) + pad * 2;
    let small = reduced.pop();
    if (!small || small.width < w || small.height < h) small = options.createCanvas(Math.max(w, small?.width ?? 0), Math.max(h, small?.height ?? 0));
    const c = small.getContext('2d') as Ctx | null;
    if (!c) {
      dst.filter = `blur(${radius}px)`;
      dst.drawImage(source, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
      dst.filter = 'none';
      return;
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.clearRect(0, 0, w, h);
    c.imageSmoothingEnabled = true;
    c.filter = `blur(${radius / factor}px)`;
    c.drawImage(source, r.x, r.y, r.w, r.h, pad, pad, r.w / factor, r.h / factor);
    c.filter = 'none';
    dst.imageSmoothingEnabled = true;
    dst.drawImage(small, pad, pad, r.w / factor, r.h / factor, r.x, r.y, r.w, r.h);
    reduced.push(small);
  };

  /**
   * A part of a canvas blurred by `radius` pixels, kept small where the blur
   * allows: the canvas, where the part's top-left corner is on it, and how
   * many of the canvas's pixels it is to one of the part's. Null where there
   * is nothing to draw it on. `release` gives the canvas back.
   */
  const blurredLevel = (source: HTMLCanvasElement | OffscreenCanvas, r: PixelRegion, radius: number): { canvas: HTMLCanvasElement | OffscreenCanvas; origin: { x: number; y: number }; factor: number; release: () => void } | null => {
    // When memory is short, levels are made at a lower resolution, on the GPU too.
    const low = renderBudget().lowResBlur;
    const factor = low ? (radius > 4 ? Math.min(16, radius / 2) : 1) : radius > 8 ? Math.min(8, radius / 4) : 1;
    // With the GPU's blur a level is as cheap at full size, and sharper.
    if (factor <= 1 || !options.createCanvas || (!low && runsOnGpu(radius))) {
      const full = borrow(r);
      if (!full) return null;
      blurRegion(full.ctx, source, r, radius);
      return { canvas: full.canvas, origin: { x: r.x, y: r.y }, factor: 1, release: () => scratch.push(full.canvas) };
    }
    const pad = 2;
    const w = Math.ceil(r.w / factor) + pad * 2;
    const h = Math.ceil(r.h / factor) + pad * 2;
    let small = reduced.pop();
    if (!small || small.width < w || small.height < h) small = options.createCanvas(Math.max(w, small?.width ?? 0), Math.max(h, small?.height ?? 0));
    const c = small.getContext('2d') as Ctx | null;
    if (!c || !('filter' in c)) return null;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalCompositeOperation = 'source-over';
    c.globalAlpha = 1;
    c.clearRect(0, 0, small.width, small.height);
    c.imageSmoothingEnabled = true;
    c.filter = `blur(${radius / factor}px)`;
    c.drawImage(source, r.x, r.y, r.w, r.h, pad, pad, r.w / factor, r.h / factor);
    c.filter = 'none';
    const kept = small;
    return { canvas: kept, origin: { x: pad, y: pad }, factor, release: () => reduced.push(kept) };
  };

  /** Whether a blur this wide is done on the GPU here. */
  let gpuBlurWorks: boolean | null = null;
  const runsOnGpu = (radius: number): boolean => {
    if (radius < 1.5) return false;
    if (gpuBlurWorks === null) gpuBlurWorks = gpuAvailable();
    return gpuBlurWorks;
  };

  /** The pixels of a part of a canvas, or null where they cannot be read (a test's stand-in context). */
  const readPixels = (c: Ctx, r: PixelRegion): Pixels | null => {
    if (typeof c.getImageData !== 'function') return null;
    try {
      const image = c.getImageData(r.x, r.y, r.w, r.h);
      return image ? { data: image.data, width: image.width, height: image.height } : null;
    } catch {
      return null;
    }
  };

  const writePixels = (c: Ctx, r: PixelRegion, pixels: Pixels): void => {
    const image = c.createImageData(r.w, r.h);
    image.data.set(pixels.data);
    c.putImageData(image, r.x, r.y);
  };

  /** The grains of a layer's whole render bounds, in its own space: they do not move as the canvas is panned. */
  const layerGrid = (id: NodeId, size: number): GrainGrid => {
    const b = getRenderBounds(doc, id);
    const m = getWorldMatrix(doc, id);
    const det = m[0] * m[3] - m[1] * m[2] || 1;
    const local = (px: number, py: number): { x: number; y: number } => {
      const dx = px - m[4];
      const dy = py - m[5];
      return { x: (m[3] * dx - m[2] * dy) / det, y: (-m[1] * dx + m[0] * dy) / det };
    };
    const corners = [local(b.x, b.y), local(b.x + b.width, b.y), local(b.x, b.y + b.height), local(b.x + b.width, b.y + b.height)];
    const xs = corners.map((c) => c.x);
    const ys = corners.map((c) => c.y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return grainGrid(x, y, Math.max(...xs) - x, Math.max(...ys) - y, size);
  };

  /** Draws a grain picture over a layer's space on a scratch canvas: one pixel of it per grain, kept square. */
  const drawGrains = (c: Ctx, id: NodeId, grid: GrainGrid, grains: HTMLCanvasElement | OffscreenCanvas): void => {
    c.save();
    setLayerTransform(c, id);
    c.translate(grid.x, grid.y);
    c.scale(grid.size, grid.size);
    c.imageSmoothingEnabled = false;
    c.drawImage(grains, 0, 0);
    c.restore();
  };

  /** Lays a noise effect's grain over what a layer painted on its own canvas, only where it painted. */
  const applyNoise = (layerCtx: Ctx, layerCanvas: HTMLCanvasElement | OffscreenCanvas, r: PixelRegion, id: NodeId, effect: NoiseEffect): void => {
    const grid = layerGrid(id, effect.noiseSize);
    const grains = grainCanvas(`noise|${JSON.stringify(effect)}`, grid, seedOf(id), options, () => noisePixels(effect, grid, seedOf(id)));
    const borrowed = grains ? borrow(r) : null;
    if (!grains || !borrowed) return;
    const c = borrowed.ctx;
    drawGrains(c, id, grid, grains);
    // Only where the layer painted, and as strongly as it painted there.
    c.globalCompositeOperation = 'destination-in';
    c.drawImage(layerCanvas, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
    layerCtx.save();
    layerCtx.setTransform(1, 0, 0, 1, 0, 0);
    layerCtx.globalAlpha = 1;
    layerCtx.globalCompositeOperation = effect.blendMode === 'NORMAL' ? 'source-atop' : BLENDS[effect.blendMode];
    layerCtx.drawImage(borrowed.canvas, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
    layerCtx.restore();
    scratch.push(borrowed.canvas);
  };

  /** Roughens what a layer painted on its own canvas: each grain shows what is up to `radius` away. On the GPU where there is one. */
  const applyTexture = (layerCtx: Ctx, layerCanvas: HTMLCanvasElement | OffscreenCanvas, r: PixelRegion, id: NodeId, effect: TextureEffect): void => {
    const radius = effect.radius * pixelsPerUnit(id);
    if (radius <= 0) return;
    const grid = layerGrid(id, effect.noiseSize);
    const grains = grainCanvas('texture', grid, seedOf(id), options, () => displacementPixels(grid, seedOf(id)));
    const field = grains ? borrow(r) : null;
    if (!grains || !field) return;
    drawGrains(field.ctx, id, grid, grains);
    const origin = { x: r.x, y: r.y };
    const out = runShader(TEXTURE_SHADER, r.w, r.h, [
      { name: 'u_src', source: layerCanvas, origin, crop: r },
      { name: 'u_grain', source: field.canvas, origin, crop: r },
    ], { u_radius: radius, u_clip: effect.clipToShape ? 1 : 0 });
    if (out) {
      layerCtx.save();
      layerCtx.setTransform(1, 0, 0, 1, 0, 0);
      layerCtx.globalCompositeOperation = 'copy';
      layerCtx.beginPath();
      layerCtx.rect(r.x, r.y, r.w, r.h);
      layerCtx.clip();
      layerCtx.drawImage(out, 0, 0, r.w, r.h, r.x, r.y, r.w, r.h);
      layerCtx.restore();
    } else {
      const src = readPixels(layerCtx, r);
      const grain = readPixels(field.ctx, r);
      if (src && grain) writePixels(layerCtx, r, texturePixels(src, grain, radius, effect.clipToShape));
    }
    scratch.push(field.canvas);
  };

  /**
   * Blurs a part of a canvas from one radius to another along a line: copies
   * blurred at a few radii between them, each weighted to where along the line
   * it belongs, added up. The result is a picture whose top-left corner is at
   * (x, y) on its canvas, to be drawn at once (it may be the GPU's own canvas)
   * and then released. Null where there is no scratch canvas.
   */
  const progressiveBlur = (
    source: HTMLCanvasElement | OffscreenCanvas,
    r: PixelRegion,
    id: NodeId,
    node: LayerNode,
    effect: BlurEffect,
  ): { canvas: HTMLCanvasElement | OffscreenCanvas; x: number; y: number; release: () => void } | null => {
    const ppu = pixelsPerUnit(id);
    const r0 = effect.startRadius * ppu;
    const r1 = effect.radius * ppu;
    const a = toDevice(id, effect.startOffset.x * node.width, effect.startOffset.y * node.height);
    const b = toDevice(id, effect.endOffset.x * node.width, effect.endOffset.y * node.height);
    const flat = Math.hypot(b.x - a.x, b.y - a.y) < 0.5 || Math.abs(r1 - r0) < 0.5;
    if (!flat) {
      // On the GPU: the levels are made small, and blended in one pass at full size.
      const count = Math.min(PROGRESSIVE_LEVELS, renderBudget().progressiveLevels, Math.max(2, Math.ceil(Math.abs(r1 - r0) / 4) + 1));
      const levels: NonNullable<ReturnType<typeof blurredLevel>>[] = [];
      for (let k = 0; k < count; k++) {
        const radius = r0 + ((r1 - r0) * k) / (count - 1);
        // An end with no blur is the picture itself.
        const level = radius < 0.25 ? { canvas: source, origin: { x: r.x, y: r.y }, factor: 1, release: () => {} } : blurredLevel(source, r, radius);
        if (!level) break;
        levels.push(level);
      }
      const factors = levels.map((level) => level.factor);
      const out =
        levels.length === count
          ? runShader(
              PROGRESSIVE_SHADER,
              r.w,
              r.h,
              levels.map((level, k) => ({ name: `u_l${k}`, source: level.canvas, origin: level.origin, crop: level.factor === 1 ? r : undefined })),
              {
                u_count: count,
                u_factor_a: [factors[0] ?? 1, factors[1] ?? 1, factors[2] ?? 1, factors[3] ?? 1],
                u_factor_b: factors[4] ?? 1,
                u_a: [a.x - r.x, a.y - r.y],
                u_b: [b.x - r.x, b.y - r.y],
              },
            )
          : null;
      for (const level of levels) level.release();
      if (out) return { canvas: out, x: 0, y: 0, release: () => {} };
    }
    const sum = borrow(r);
    if (!sum) return null;
    // On the CPU: each level is weighted with a gradient and the levels are added up.
    const bands = flat ? 1 : Math.min(renderBudget().lowResBlur ? 4 : 8, Math.max(2, Math.ceil(Math.abs(r1 - r0) / 3) + 1));
    for (let k = 0; k < bands; k++) {
      const radius = bands === 1 ? Math.max(r0, r1) : r0 + ((r1 - r0) * k) / (bands - 1);
      const band = bands === 1 ? sum : borrow(r);
      if (!band) break;
      const c = band.ctx;
      blurRegion(c, source, r, radius);
      if (bands === 1) break;
      // This copy's share: all of it at its own place along the line, none at its neighbours'.
      const step = 1 / (bands - 1);
      const at = k * step;
      const gradient = c.createLinearGradient(a.x, a.y, b.x, b.y);
      const solid = '#000';
      const clear = 'rgba(0, 0, 0, 0)';
      if (k === 0) {
        gradient.addColorStop(0, solid);
        gradient.addColorStop(step, clear);
      } else if (k === bands - 1) {
        gradient.addColorStop(1 - step, clear);
        gradient.addColorStop(1, solid);
      } else {
        gradient.addColorStop(at - step, clear);
        gradient.addColorStop(at, solid);
        gradient.addColorStop(at + step, clear);
      }
      c.globalCompositeOperation = 'destination-in';
      c.fillStyle = gradient;
      c.fillRect(r.x, r.y, r.w, r.h);
      sum.ctx.globalCompositeOperation = 'lighter';
      sum.ctx.drawImage(band.canvas, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
      sum.ctx.globalCompositeOperation = 'source-over';
      scratch.push(band.canvas);
    }
    return { canvas: sum.canvas, x: r.x, y: r.y, release: () => scratch.push(sum.canvas) };
  };

  /** A progressive background blur: what has been painted so far, blurred progressively, within the layer's outline. */
  const drawProgressiveBackgroundBlur = (target: Ctx, id: NodeId, node: LayerNode, effect: BlurEffect): void => {
    const canvas = (target as { canvas?: HTMLCanvasElement | OffscreenCanvas }).canvas;
    if (!canvas) return;
    const reach = Math.max(effect.radius, effect.startRadius) * 3;
    const r = layerRegion(id, node, reach);
    // A copy: what is drawn next goes onto the canvas being read.
    const copy = borrow(r);
    if (!copy) return;
    copy.ctx.drawImage(canvas, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
    const blurred = progressiveBlur(copy.canvas, r, id, node, effect);
    if (blurred) {
      target.save();
      setLayerTransform(target, id);
      traceLayerPath(target, node);
      clipPath(target, fillRuleOf(node));
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.drawImage(blurred.canvas, blurred.x, blurred.y, r.w, r.h, r.x, r.y, r.w, r.h);
      target.restore();
      blurred.release();
    }
    scratch.push(copy.canvas);
  };

  /** Makes a layer a pane of glass over what has been painted so far: frosted, bent at the edge, with a highlight. */
  const drawGlass = (target: Ctx, id: NodeId, node: LayerNode, effect: GlassEffect): void => {
    const canvas = (target as { canvas?: HTMLCanvasElement | OffscreenCanvas }).canvas;
    if (!canvas || !options.createCanvas) return;
    const ppu = pixelsPerUnit(id);
    const depth = Math.max(1, effect.depth * ppu);
    const frost = effect.radius * ppu;
    const r = layerRegion(id, node);
    // What is behind reaches a little past the outline, for the bend to pull in.
    const around = pixelRegion(expandRect(getRenderBounds(doc, id), (effect.depth + effect.radius * 3) * 1.5));
    const back = borrow(around);
    const mask = silhouette(id, node, 0, r);
    const soft = borrow(r);
    const done = (): void => {
      for (const used of [back, mask, soft]) if (used) scratch.push(used.canvas);
    };
    if (!back || !mask || !soft) return done();
    blurRegion(back.ctx, canvas, around, frost);
    blurRegion(soft.ctx, mask.canvas, r, depth);
    const origin = { x: r.x, y: r.y };
    const light = lightDirection(effect.lightAngle);
    const out = runShader(GLASS_SHADER, r.w, r.h, [
      { name: 'u_back', source: back.canvas, origin, crop: around },
      { name: 'u_mask', source: mask.canvas, origin, crop: r },
      { name: 'u_soft', source: soft.canvas, origin, crop: r },
    ], { u_depth: depth, u_refraction: effect.refraction, u_dispersion: effect.dispersion, u_light: effect.lightIntensity, u_light_dir: light });
    let picture: HTMLCanvasElement | OffscreenCanvas | null = out;
    if (!out) {
      const pixels = { back: readPixels(back.ctx, r), mask: readPixels(mask.ctx, r), soft: readPixels(soft.ctx, r) };
      if (pixels.back && pixels.mask && pixels.soft) {
        writePixels(soft.ctx, r, glassPixels({ back: pixels.back, mask: pixels.mask, soft: pixels.soft }, effect, depth));
        picture = soft.canvas;
      }
    }
    if (picture) {
      target.save();
      target.setTransform(1, 0, 0, 1, 0, 0);
      target.globalAlpha = target.globalAlpha * node.opacity;
      if (out) target.drawImage(out, 0, 0, r.w, r.h, r.x, r.y, r.w, r.h);
      else target.drawImage(picture, r.x, r.y, r.w, r.h, r.x, r.y, r.w, r.h);
      target.restore();
    }
    done();
  };

  /** The part of the canvas, in device pixels, that something with these page-space bounds can touch. */
  const pixelRegion = (bounds: Rect): { x: number; y: number; w: number; h: number } => {
    const x0 = Math.max(0, Math.floor((bounds.x - viewport.x) * scale) - 2);
    const y0 = Math.max(0, Math.floor((bounds.y - viewport.y) * scale) - 2);
    const x1 = Math.min(pixelWidth, Math.ceil((bounds.x + bounds.width - viewport.x) * scale) + 2);
    const y1 = Math.min(pixelHeight, Math.ceil((bounds.y + bounds.height - viewport.y) * scale) + 2);
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };

  /**
   * The part of the canvas a layer's own painting can touch, for painting it
   * by way of a scratch canvas: its render bounds, widened by `extra`, and
   * for text by however far its lines run out of its box.
   */
  const layerRegion = (id: NodeId, node: LayerNode, extra = 0): PixelRegion => {
    let reach = extra;
    if (node.type === 'TEXT') {
      const layout = layoutText(node, measurer);
      reach += textOverrun(node, layout);
    }
    return pixelRegion(expandRect(getRenderBounds(doc, id), reach));
  };

  /** A scratch canvas cleared over a region, with its settings at their defaults, or null where there is none. */
  const borrow = (region: PixelRegion): Scratch | null => {
    if (!options.createCanvas || region.w <= 0 || region.h <= 0) return null;
    const canvas = scratch.pop() ?? options.createCanvas(pixelWidth, pixelHeight);
    const c = canvas.getContext('2d') as Ctx | null;
    if (!c) {
      scratch.push(canvas);
      return null;
    }
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
    c.clearRect(region.x, region.y, region.w, region.h);
    return { canvas, ctx: c, region };
  };

  /** Draws what a scratch canvas holds onto the target where it is, with the target's opacity and clip, and gives the canvas back. */
  const placeAndReturn = (target: Ctx, borrowed: Scratch, shiftX = 0): void => {
    const { canvas, region: r } = borrowed;
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.drawImage(canvas, r.x, r.y, r.w, r.h, r.x + shiftX, r.y, r.w, r.h);
    target.restore();
    scratch.push(canvas);
  };

  /**
   * Paints a radial, angular or diamond gradient onto what `mask` draws (in
   * the layer's own space, in any opaque colour), stretched to the layer's box
   * as a fill would be: the mask is drawn on a scratch canvas, the gradient is
   * painted over it keeping only what the mask covers, and the result is
   * placed on the target. This is how strokes and text get these gradients,
   * since the canvas cannot clip to a stroke or to glyphs. False when there
   * is no scratch canvas, and nothing was painted.
   */
  const paintThroughMask = (target: Ctx, node: LayerNode, paint: GradientPaint, mask: (c: Ctx) => void, margin: number): boolean => {
    if (node.width <= 0 || node.height <= 0) return false;
    const borrowed = borrow(layerRegion(node.id, node, margin));
    if (!borrowed) return false;
    const c = borrowed.ctx;
    c.save();
    setLayerTransform(c, node.id);
    const mirrored = node.type === 'TEXT' && mirrorText(c, node);
    c.save();
    mask(c);
    c.restore();
    c.globalCompositeOperation = 'source-in';
    c.globalAlpha = paint.opacity;
    fillStretchedGradient(c, paint, node.width, node.height, margin);
    if (mirrored) c.restore();
    c.restore();
    placeAndReturn(target, borrowed);
    return true;
  };

  /**
   * Paints in black, on a scratch canvas, what a layer covers: a group's
   * children as they are painted, a text's glyphs, or a shape's fill. `grow`
   * widens it by that many units all round, or with a negative value narrows
   * it, by stroking its outline twice as wide and adding or taking away what
   * that stroke covers; that is how shadow spread reaches outlines other than
   * boxes and ellipses. A group is not grown. Null where there is no scratch canvas.
   */
  const silhouette = (id: NodeId, node: LayerNode, grow: number, region: PixelRegion): Scratch | null => {
    const borrowed = borrow(region);
    if (!borrowed) return null;
    const c = borrowed.ctx;
    if (node.type === 'GROUP') {
      // The children are painted again only to see where they are: they are not counted twice.
      const { drawn, culled } = stats;
      drawChildren(c, id);
      stats.drawn = drawn;
      stats.culled = culled;
      c.setTransform(1, 0, 0, 1, 0, 0);
      c.globalAlpha = 1;
      return borrowed;
    }
    c.save();
    setLayerTransform(c, id);
    c.fillStyle = '#000';
    c.strokeStyle = '#000';
    c.setLineDash([]);
    c.lineWidth = Math.abs(grow) * 2;
    if (node.type === 'TEXT') {
      const mirrored = mirrorText(c, node);
      textRuns(c, node, () => true, (run, baseline) => fillRun(c, run, baseline));
      if (grow !== 0) {
        c.lineJoin = 'round';
        c.globalCompositeOperation = grow > 0 ? 'source-over' : 'destination-out';
        textRuns(c, node, () => true, (run, baseline) => drawShapedRun(c, run, baseline, 'stroke') || c.strokeText(run.text, run.x, baseline));
      }
      if (mirrored) c.restore();
    } else {
      traceLayerPath(c, node);
      fillPath(c, fillRuleOf(node));
      if (grow !== 0) {
        // Sharp corners stay sharp, as they do when a rectangle's shadow spreads.
        c.lineJoin = 'miter';
        c.miterLimit = 10;
        c.globalCompositeOperation = grow > 0 ? 'source-over' : 'destination-out';
        traceLayerPath(c, node);
        c.stroke();
      }
    }
    c.restore();
    return borrowed;
  };

  /**
   * Paints an inner shadow by way of scratch canvases: the shadow's colour,
   * less the offset and blurred shadow of `hole` (what the shadow does not
   * reach into before it is blurred), kept only where `shape` paints, placed
   * on the target. `shape` must paint in one call. Used where the outline
   * cannot be traced as a path: text, groups, and spread on outlines other
   * than boxes and ellipses. False when there is no scratch canvas.
   */
  const castInnerShadow = (target: Ctx, id: NodeId, shadow: ShadowEffect, hole: Scratch, shape: (c: Ctx) => void): boolean => {
    const r = hole.region;
    const borrowed = borrow(r);
    if (!borrowed) return false;
    const c = borrowed.ctx;
    c.fillStyle = rgbToCss(shadow.color, shadow.opacity);
    c.fillRect(r.x, r.y, r.w, r.h);
    c.save();
    c.globalCompositeOperation = 'destination-out';
    setShadow(c, id, { ...shadow, color: { r: 0, g: 0, b: 0 }, opacity: 1 }, away);
    c.drawImage(hole.canvas, r.x, r.y, r.w, r.h, r.x - away, r.y, r.w, r.h);
    c.restore();
    c.save();
    c.globalCompositeOperation = 'destination-in';
    shape(c);
    c.restore();
    placeAndReturn(target, borrowed);
    return true;
  };

  /** How far a shadow can carry what casts it: what a scratch canvas for it must take in round the layer. */
  const shadowReach = (shadow: ShadowEffect): number => Math.abs(shadow.offsetX) + Math.abs(shadow.offsetY) + shadow.blur + Math.abs(shadow.spread);

  /** An inner shadow on a text, a group, or a shape whose shadow spreads: see `castInnerShadow`. */
  const drawCastInnerShadow = (target: Ctx, id: NodeId, node: LayerNode, shadow: ShadowEffect): boolean => {
    const region = layerRegion(id, node, shadowReach(shadow));
    const outline = node.type === 'TEXT' || node.type === 'GROUP' ? silhouette(id, node, 0, region) : null;
    const spreads = node.type !== 'GROUP' && shadow.spread !== 0;
    const hole = spreads ? silhouette(id, node, -shadow.spread, region) : outline;
    if (!hole) {
      if (outline) scratch.push(outline.canvas);
      return false;
    }
    const done = castInnerShadow(target, id, shadow, hole, (c) => {
      if (outline) {
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.drawImage(outline.canvas, region.x, region.y, region.w, region.h, region.x, region.y, region.w, region.h);
      } else {
        setLayerTransform(c, id);
        traceLayerPath(c, node);
        fillPath(c, fillRuleOf(node));
      }
    });
    scratch.push(hole.canvas);
    if (outline && outline !== hole) scratch.push(outline.canvas);
    return done;
  };

  /**
   * Paints the layers above a mask, showing through only where the mask
   * would have painted and only as strongly as it would have painted there.
   * The mask itself is not shown.
   */
  const drawMasked = (target: Ctx, maskId: NodeId, mask: LayerNode, ids: readonly NodeId[]): void => {
    if (ids.length === 0 || mask.opacity <= 0) return;
    const bounds = getRenderBounds(doc, maskId);
    if (!rectsIntersect(bounds, visible)) {
      stats.culled += ids.length;
      return;
    }
    const region = pixelRegion(bounds);
    const content = options.createCanvas ? (scratch.pop() ?? options.createCanvas(pixelWidth, pixelHeight)) : null;
    const stencil = options.createCanvas ? (scratch.pop() ?? options.createCanvas(pixelWidth, pixelHeight)) : null;
    const contentCtx = content ? (content.getContext('2d') as Ctx | null) : null;
    const stencilCtx = stencil ? (stencil.getContext('2d') as Ctx | null) : null;
    if (!content || !stencil || !contentCtx || !stencilCtx || region.w <= 0 || region.h <= 0) {
      // Without somewhere to composite, the mask's outline is used as a clip: exact for a shape with a solid fill.
      if (content) scratch.push(content);
      if (stencil) scratch.push(stencil);
      target.save();
      setLayerTransform(target, maskId);
      traceLayerPath(target, mask);
      clipPath(target, fillRuleOf(mask));
      for (const id of ids) drawLayer(target, id);
      target.restore();
      return;
    }
    for (const layerCtx of [contentCtx, stencilCtx]) {
      layerCtx.setTransform(1, 0, 0, 1, 0, 0);
      layerCtx.globalAlpha = 1;
      layerCtx.globalCompositeOperation = 'source-over';
      layerCtx.clearRect(region.x, region.y, region.w, region.h);
    }
    for (const id of ids) drawLayer(contentCtx, id);
    const kind = maskTypeOf(mask);
    if (kind === 'VECTOR') {
      // A vector mask is its outline, fully opaque, whatever it is painted with.
      stencilCtx.save();
      setLayerTransform(stencilCtx, maskId);
      traceLayerPath(stencilCtx, mask);
      stencilCtx.fillStyle = '#000';
      fillPath(stencilCtx, fillRuleOf(mask));
      stencilCtx.restore();
    } else {
      drawLayer(stencilCtx, maskId);
      if (kind === 'LUMINANCE') applyLuminance(stencilCtx, region);
    }
    // Keep of the content only what the mask covers (or, inverted, what it does not).
    contentCtx.setTransform(1, 0, 0, 1, 0, 0);
    contentCtx.globalAlpha = 1;
    contentCtx.globalCompositeOperation = maskComposite(mask);
    contentCtx.drawImage(stencil, region.x, region.y, region.w, region.h, region.x, region.y, region.w, region.h);
    contentCtx.globalCompositeOperation = 'source-over';
    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.drawImage(content, region.x, region.y, region.w, region.h, region.x, region.y, region.w, region.h);
    target.restore();
    scratch.push(content, stencil);
  };

  /** Leaves out of a long list of children those out of view. Not where there is a mask, which goes by all it covers, nor in a frame painted the other way round. */
  const near = (parentId: NodeId, ids: readonly NodeId[]): readonly NodeId[] => {
    if (ids !== getChildIds(doc, parentId)) return ids;
    const found = childrenNear(doc, parentId, visible, paintReach)?.map((i) => ids[i] as NodeId);
    if (!found || found.some((id) => (doc.nodes[id] as LayerNode).isMask)) return ids;
    stats.culled += ids.length - found.length;
    return found;
  };

  const drawChildren = (target: Ctx, parentId: NodeId): void => {
    const ids = near(parentId, paintOrderChildIds(doc, parentId));
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i] as NodeId;
      const node = doc.nodes[id];
      if (!isLayer(node) || !node.isMask) {
        drawLayer(target, id);
        continue;
      }
      // A mask governs the layers above it, up to the next mask.
      let end = i + 1;
      while (end < ids.length) {
        const next = doc.nodes[ids[end] as NodeId];
        if (isLayer(next) && next.isMask) break;
        end++;
      }
      const above = ids.slice(i + 1, end);
      // A hidden mask masks nothing: what is above it is painted as usual.
      if (node.visible && !options.hiddenIds?.has(id)) drawMasked(target, id, node, above);
      else for (const other of above) drawLayer(target, other);
      i = end - 1;
    }
  };

  const paintLayer = (target: Ctx, id: NodeId, node: LayerNode, innerShadows: readonly ShadowEffect[]): void => {
    setLayerTransform(target, id);
    if (node.type === 'TEXT') {
      drawText(target, node, innerShadows);
      return;
    }
    fill(target, node);
    if (node.type !== 'GROUP' && node.type !== 'LINE') {
      for (const shadow of innerShadows) drawInnerShadow(target, id, node, shadow);
      if (innerShadows.length > 0) setLayerTransform(target, id);
    }
    // As in Figma, the border of a frame that does not clip is under what the frame holds: a badge sticking out of an
    // avatar covers it. One that clips has its border over its content.
    const under = node.type === 'FRAME' && !node.clipsContent;
    if (under) stroke(target, node);
    if (node.type === 'FRAME' || node.type === 'GROUP') {
      if (getChildIds(doc, id).length > 0) {
        target.save();
        if (node.type === 'FRAME' && node.clipsContent) {
          traceLayerPath(target, node);
          target.clip();
        }
        drawChildren(target, id);
        target.restore();
        // A group's inner shadows fall inside what its children paint, over them.
        if (node.type === 'GROUP') for (const shadow of innerShadows) drawCastInnerShadow(target, id, node, shadow);
        setLayerTransform(target, id);
      }
    }
    if (!under) stroke(target, node);
  };

  /** Outline mode: a hairline along each layer's outline, then its children, with nothing filled. */
  const drawOutline = (target: Ctx, id: NodeId): void => {
    const node = doc.nodes[id];
    if (!isLayer(node) || !node.visible || options.hiddenIds?.has(id)) return;
    if (!rectsIntersect(getRenderBounds(doc, id), visible)) {
      stats.culled++;
      return;
    }
    stats.drawn++;
    setLayerTransform(target, id);
    target.globalAlpha = 1;
    target.setLineDash([]);
    target.lineWidth = 1 / pixelsPerUnit(id);
    target.strokeStyle = node.isMask ? '#d23cff' : '#7a7a85';
    if (node.type === 'TEXT') {
      target.strokeRect(0, 0, node.width, node.height);
      target.strokeStyle = '#4a4a52';
      textRuns(target, node, () => true, (run, baseline) => drawShapedRun(target, run, baseline, 'stroke') || target.strokeText(run.text, run.x, baseline));
    } else if (node.type === 'LINE') {
      traceStrokePath(target, node);
      target.stroke();
    } else if (node.type !== 'GROUP') {
      traceLayerPath(target, node);
      target.stroke();
    }
    for (const child of near(id, getChildIds(doc, id))) drawOutline(target, child);
  };

  const drawLayer = (target: Ctx, id: NodeId): void => {
    if (options.outline) {
      drawOutline(target, id);
      return;
    }
    const node = doc.nodes[id];
    if (!isLayer(node) || !node.visible || node.opacity <= 0) return;
    if (options.hiddenIds?.has(id)) return;
    const bounds = getRenderBounds(doc, id);
    if (!rectsIntersect(bounds, visible)) {
      stats.culled++;
      return;
    }
    stats.drawn++;

    const shown = node.effects.filter((effect) => effect.visible);
    const dropShadows = shown.filter((effect): effect is ShadowEffect => effect.type === 'DROP_SHADOW');
    const innerShadows = shown.filter((effect): effect is ShadowEffect => effect.type === 'INNER_SHADOW');
    const blurs = shown.filter((effect): effect is BlurEffect => effect.type === 'LAYER_BLUR' || effect.type === 'BACKGROUND_BLUR');
    const blurOf = (type: BlurEffect['type']): number =>
      blurs.reduce((sum, effect) => (effect.type === type && effect.blurType !== 'PROGRESSIVE' ? sum + effect.radius : sum), 0);
    const layerBlur = blurOf('LAYER_BLUR');
    const backgroundBlur = blurOf('BACKGROUND_BLUR');
    const progressiveOf = (type: BlurEffect['type']): BlurEffect | undefined => blurs.find((effect) => effect.type === type && effect.blurType === 'PROGRESSIVE' && Math.max(effect.radius, effect.startRadius) > 0);
    const progressiveLayerBlur = progressiveOf('LAYER_BLUR');
    const progressiveBackgroundBlur = progressiveOf('BACKGROUND_BLUR');
    const noises = shown.filter((effect): effect is NoiseEffect => effect.type === 'NOISE' && effect.density > 0);
    const textures = shown.filter((effect): effect is TextureEffect => effect.type === 'TEXTURE' && effect.radius > 0);
    const glass = shown.find((effect): effect is GlassEffect => effect.type === 'GLASS');

    const hasChildren = (node.type === 'FRAME' || node.type === 'GROUP') && getChildIds(doc, id).length > 0;
    const paintCount =
      (node.type !== 'LINE' && paintsArea(node) ? Math.max(1, node.fills.length) : 0) +
      (strokeWidthOf(node) > 0 ? node.strokes.length : 0);
    // A shadow can be cast from the outline alone unless what is inside sticks out of it or shows through it.
    const outlineIsSilhouette = !hasChildren || (node.type === 'FRAME' && node.clipsContent && hasVisiblePaint(node.fills));
    const composite =
      options.createCanvas !== undefined &&
      (node.blendMode !== 'NORMAL' ||
        layerBlur > 0 ||
        progressiveLayerBlur !== undefined ||
        noises.length > 0 ||
        textures.length > 0 ||
        (node.opacity < 1 && (hasChildren || paintCount > 1)) ||
        (dropShadows.length > 0 && !outlineIsSilhouette));

    // What is behind the layer is changed first: glass, then the blurs.
    if (glass) drawGlass(target, id, node, glass);
    if (backgroundBlur > 0) drawBackgroundBlur(target, id, node, backgroundBlur);
    if (progressiveBackgroundBlur) drawProgressiveBackgroundBlur(target, id, node, progressiveBackgroundBlur);

    if (!composite) {
      const alpha = target.globalAlpha;
      target.globalAlpha = alpha * node.opacity;
      for (const shadow of dropShadows) drawOutlineShadow(target, id, node, shadow);
      paintLayer(target, id, node, innerShadows);
      target.globalAlpha = alpha;
      return;
    }

    // Paint the layer on its own, then place the result: with its shadows,
    // its blur, its opacity and its blend mode applied to it as a whole.
    // Only the part of the canvas the layer can touch is cleared and copied.
    const x0 = Math.max(0, Math.floor((bounds.x - viewport.x) * scale) - 2);
    const y0 = Math.max(0, Math.floor((bounds.y - viewport.y) * scale) - 2);
    const x1 = Math.min(pixelWidth, Math.ceil((bounds.x + bounds.width - viewport.x) * scale) + 2);
    const y1 = Math.min(pixelHeight, Math.ceil((bounds.y + bounds.height - viewport.y) * scale) + 2);
    const w = x1 - x0;
    const h = y1 - y0;
    if (w <= 0 || h <= 0) return;

    const canvas = scratch.pop() ?? (options.createCanvas as CanvasFactory)(pixelWidth, pixelHeight);
    const layerCtx = canvas.getContext('2d') as Ctx | null;
    if (!layerCtx) {
      paintLayer(target, id, node, innerShadows);
      return;
    }
    layerCtx.setTransform(1, 0, 0, 1, 0, 0);
    layerCtx.globalAlpha = 1;
    layerCtx.clearRect(x0, y0, w, h);
    paintLayer(layerCtx, id, node, innerShadows);
    // Texture moves what the layer painted; noise is laid over the result.
    const region: PixelRegion = { x: x0, y: y0, w, h };
    for (const texture of textures) applyTexture(layerCtx, canvas, region, id, texture);
    for (const noise of noises) applyNoise(layerCtx, canvas, region, id, noise);
    const blurred = progressiveLayerBlur ? progressiveBlur(canvas, region, id, node, progressiveLayerBlur) : null;

    target.save();
    target.setTransform(1, 0, 0, 1, 0, 0);
    target.globalAlpha = target.globalAlpha * node.opacity;
    target.globalCompositeOperation = BLENDS[node.blendMode];
    for (const shadow of dropShadows) {
      // On the GPU: the layer's picture blurred and coloured, moved by the offset. A canvas shadow blur is twice the deviation.
      const r = (getWorldRotation(doc, id) * Math.PI) / 180;
      const dx = (shadow.offsetX * Math.cos(r) - shadow.offsetY * Math.sin(r)) * scale;
      const dy = (shadow.offsetX * Math.sin(r) + shadow.offsetY * Math.cos(r)) * scale;
      const a = shadow.opacity;
      const cast = gpuBlur({ source: canvas, origin: { x: x0, y: y0 }, crop: region }, w, h, (shadow.blur * scale) / 2, [shadow.color.r * a, shadow.color.g * a, shadow.color.b * a, a]);
      if (cast) {
        target.drawImage(cast, 0, 0, w, h, x0 + dx, y0 + dy, w, h);
        continue;
      }
      setShadow(target, id, shadow, away);
      target.drawImage(canvas, x0, y0, w, h, x0 - away, y0, w, h);
    }
    target.shadowColor = 'transparent';
    target.shadowBlur = 0;
    target.shadowOffsetX = 0;
    target.shadowOffsetY = 0;
    const even = !blurred && layerBlur > 0 ? gpuBlur({ source: canvas, origin: { x: x0, y: y0 }, crop: region }, w, h, layerBlur * scale) : null;
    if (layerBlur > 0 && !even && 'filter' in target) target.filter = `blur(${layerBlur * scale}px)`;
    if (even) target.drawImage(even, 0, 0, w, h, x0, y0, w, h);
    else if (blurred) target.drawImage(blurred.canvas, blurred.x, blurred.y, w, h, x0, y0, w, h);
    else target.drawImage(canvas, x0, y0, w, h, x0, y0, w, h);
    target.restore();
    scratch.push(canvas);
    blurred?.release();
  };

  if (options.outline) {
    // On a plain ground, whatever the page's colour, so every line shows.
    if (options.background !== false) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, pixelWidth, pixelHeight);
    }
    for (const id of options.roots ?? near(pageId, getChildIds(doc, pageId))) drawOutline(ctx, id);
  } else if (options.roots) for (const id of options.roots) drawLayer(ctx, id);
  else drawChildren(ctx, pageId);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  return stats;
}
