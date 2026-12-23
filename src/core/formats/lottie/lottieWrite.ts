import { splitRegionFills } from '../../ops/regionLayers';
import type { Keyframe, Motion, MotionProperty, MotionTrack } from '../../document/motionTypes';
import { isLayer, type Document, type FrameNode, type LayerNode, type NodeId, type Paint, type RGB, type TextNode } from '../../document/schema';
import { applyToPoint, invert, multiply, type Matrix } from '../../math/matrix';
import { NO_SOUND } from '../../media/sound';
import { evenBlurOf, sampleTrack } from '../../prototype/motion';
import { delayedTrack, lastRank, splitDelay, splitOf, splitRanks, textParts } from '../../prototype/textSplit';
import { approximateMeasurer, layoutText, type TextMeasurer } from '../../text/layout';
import { getChildIds, getLocalMatrix, getWorldMatrix } from '../../scene/tree';
import { shapeNetwork } from '../../vector/shapes';
import { base64Encode, bezierOf, imageSize, networkSubpaths, warnOnce } from '../common';

/**
 * An Evora frame, with its motion timeline, as a Lottie animation that
 * lottie-web, the Lottie players for iOS and Android, and After Effects (with
 * the Bodymovin / LottieFiles importers, or the script Evora writes for it)
 * read. Every layer becomes a Lottie layer: shapes as shape layers
 * (rectangles and ellipses as such, everything else as paths), text as text
 * layers, pictures as image layers with the image inside the file, frames as
 * precompositions, masks as track mattes. Groups are flattened (their layers
 * keep where they are). Keyframes keep their times and easing.
 */

type Json = Record<string, unknown>;

export interface LottieWriteEnvironment {
  loadAsset(hash: string): Promise<{ mimeType: string; bytes: ArrayBuffer } | null>;
  /** Where the parts of a text that is animated by letter, word or line are; without it, about where. */
  measurer?: TextMeasurer;
}

export interface LottieWriteOptions {
  /** Frames per second (default 60). */
  fps?: number;
}

export interface LottieExport {
  json: Json;
  warnings: string[];
}

const BLEND_INDEX: Record<string, number> = { NORMAL: 0, MULTIPLY: 1, SCREEN: 2, OVERLAY: 3, DARKEN: 4, LIGHTEN: 5, COLOR_DODGE: 6, COLOR_BURN: 7, HARD_LIGHT: 8, SOFT_LIGHT: 9, DIFFERENCE: 10, EXCLUSION: 11, HUE: 12, SATURATION: 13, COLOR: 14, LUMINOSITY: 15 };
const r3 = (v: number): number => Math.round(v * 1000) / 1000;
const stat = (k: unknown): Json => ({ a: 0, k });

interface Ctx {
  doc: Document;
  env: LottieWriteEnvironment;
  fr: number;
  op: number;
  tracks: Map<string, MotionTrack[]>;
  motion: Motion | undefined;
  measurer: TextMeasurer;
  assets: Json[];
  fonts: Map<string, Json>;
  images: Map<string, string>;
  warnings: string[];
  ind: number;
  seq: number;
}

/** Keyframes as Lottie writes them: each with the easing of the segment that leaves it. */
function lottieKeys(ctx: Ctx, frames: { time: number; value: number[]; ease: Pick<Keyframe, 'easing' | 'bezier'> }[], spatial: boolean): Json[] {
  const out: Json[] = [];
  frames.forEach((frame, index) => {
    const t = r3((frame.time / 1000) * ctx.fr);
    if (index === frames.length - 1) {
      out.push({ t, s: frame.value });
      return;
    }
    const [x1, y1, x2, y2] = bezierOf(frame.ease);
    const dims = frame.value.length;
    out.push({ t, s: frame.value, o: spatial ? { x: x1, y: y1 } : { x: Array(dims).fill(x1), y: Array(dims).fill(y1) }, i: spatial ? { x: x2, y: y2 } : { x: Array(dims).fill(x2), y: Array(dims).fill(y2) } });
  });
  return out;
}

const trackOf = (ctx: Ctx, id: NodeId, property: MotionProperty): MotionTrack | undefined => ctx.tracks.get(id)?.find((t) => t.property === property && t.keyframes.length > 0);

/** A property animated from several tracks sampled at all their keyframe times, or static. */
function animated(ctx: Ctx, id: NodeId, properties: MotionProperty[], value: (sample: (p: MotionProperty) => number | RGB | undefined) => number[], spatial = false): Json {
  const tracks = properties.map((p) => trackOf(ctx, id, p)).filter((t): t is MotionTrack => !!t);
  if (tracks.length === 0) return stat(value(() => undefined));
  const times = [...new Set(tracks.flatMap((t) => t.keyframes.map((k) => k.time)))].sort((a, b) => a - b);
  const frames = times.map((time) => {
    const own = tracks.map((t) => t.keyframes.find((k) => k.time === time)).find((k) => !!k);
    return { time, value: value((p) => {
      const track = trackOf(ctx, id, p);
      return track ? sampleTrack(track, time) : undefined;
    }), ease: own ?? { easing: 'LINEAR' as const } };
  });
  for (const frame of frames) if (frame.ease.easing && ['GENTLE', 'QUICK', 'BOUNCY', 'SLOW', 'CUSTOM_SPRING'].includes(frame.ease.easing)) warnOnce(ctx.warnings, 'Springs were written as ease-out curves.');
  return { a: 1, k: lottieKeys(ctx, frames, spatial) };
}

const rgbOf = (v: number | RGB | undefined, fallback: RGB): RGB => (v && typeof v === 'object' ? v : fallback);

/** The transform of a layer whose shapes are drawn around (0, 0) at its box's centre. */
function transformOf(ctx: Ctx, node: LayerNode, toContainer: Matrix, opacity: number, anchor: [number, number] = [0, 0]): Json {
  const base = multiply(toContainer, [1, 0, 0, 1, 0, 0]);
  const rotation0 = (Math.atan2(base[1], base[0]) * 180) / Math.PI;
  const flipX = 'flipX' in node && (node as { flipX?: boolean }).flipX ? -1 : 1;
  const flipY = 'flipY' in node && (node as { flipY?: boolean }).flipY ? -1 : 1;
  const centre = (sample: (p: MotionProperty) => number | RGB | undefined): number[] => {
    const num = (p: MotionProperty, fallback: number): number => {
      const v = sample(p);
      return typeof v === 'number' ? v : fallback;
    };
    const w = num('width', node.width);
    const h = num('height', node.height);
    const p = applyToPoint(toContainer, { x: num('x', node.x) + w / 2, y: num('y', node.y) + h / 2 });
    return [r3(p.x), r3(p.y), 0];
  };
  return {
    a: stat([anchor[0], anchor[1], 0]),
    p: animated(ctx, node.id, ['x', 'y', 'width', 'height'], centre, true),
    s: animated(ctx, node.id, ['scale'], (sample) => {
      const v = sample('scale');
      const s = typeof v === 'number' ? v * 100 : 100;
      return [r3(s * flipX), r3(s * flipY), 100];
    }),
    r: animated(ctx, node.id, ['rotation'], (sample) => {
      const v = sample('rotation');
      return [r3((typeof v === 'number' ? v : node.rotation) + rotation0)];
    }),
    o: animated(ctx, node.id, ['opacity'], (sample) => {
      const v = sample('opacity');
      return [r3((typeof v === 'number' ? v : node.opacity) * opacity * 100)];
    }),
  };
}

function gradientStops(paint: Extract<Paint, { stops: unknown }>): Json {
  const colours = paint.stops.flatMap((s) => [r3(s.position), r3(s.color.r), r3(s.color.g), r3(s.color.b)]);
  const alphas = paint.stops.some((s) => s.opacity < 1) ? paint.stops.flatMap((s) => [r3(s.position), r3(s.opacity)]) : [];
  return { p: paint.stops.length, k: stat([...colours, ...alphas]) };
}

/** Fill and stroke items for a layer's paints (top first, as Lottie lists them), its shapes centred on (0, 0). */
function paintItems(ctx: Ctx, node: LayerNode, fills: readonly Paint[]): Json[] {
  const w = node.width;
  const h = node.height;
  const items: Json[] = [];
  const winding = 'windingRule' in node && node.windingRule === 'EVENODD' ? 2 : 1;
  const firstSolid = fills.findIndex((p) => p.type === 'SOLID');
  [...fills].reverse().forEach((paint, reversedIndex) => {
    if (!paint.visible) return;
    const index = fills.length - 1 - reversedIndex;
    if (paint.type === 'SOLID') {
      const c = index === firstSolid ? animated(ctx, node.id, ['fill'], (sample) => {
        const color = rgbOf(sample('fill'), paint.color);
        return [r3(color.r), r3(color.g), r3(color.b), 1];
      }) : stat([r3(paint.color.r), r3(paint.color.g), r3(paint.color.b), 1]);
      items.push({ ty: 'fl', nm: 'Fill', c, o: stat(r3(paint.opacity * 100)), r: winding });
    } else if (paint.type === 'GRADIENT_LINEAR' || paint.type === 'GRADIENT_RADIAL' || paint.type === 'GRADIENT_ANGULAR' || paint.type === 'GRADIENT_DIAMOND') {
      if (paint.type === 'GRADIENT_ANGULAR' || paint.type === 'GRADIENT_DIAMOND') warnOnce(ctx.warnings, 'Angular and diamond gradients were written as radial ones.');
      items.push({ ty: 'gf', nm: 'Gradient Fill', o: stat(r3(paint.opacity * 100)), r: winding, t: paint.type === 'GRADIENT_LINEAR' ? 1 : 2, s: stat([r3(paint.from.x * w - w / 2), r3(paint.from.y * h - h / 2)]), e: stat([r3(paint.to.x * w - w / 2), r3(paint.to.y * h - h / 2)]), g: gradientStops(paint), h: stat(0), a: stat(0) });
    } else if (paint.type === 'PATTERN' || paint.type === 'SHADER') warnOnce(ctx.warnings, 'Pattern and shader fills were left out.');
  });
  for (const paint of [...node.strokes].reverse()) {
    if (!paint.visible || node.strokeWeight <= 0) continue;
    if (paint.type !== 'SOLID') {
      warnOnce(ctx.warnings, 'Strokes that are not a solid colour were left out.');
      continue;
    }
    if (node.strokeAlign !== 'CENTER') warnOnce(ctx.warnings, 'Inside and outside strokes were written as centred strokes (Lottie has only those).');
    const stroke: Json = { ty: 'st', nm: 'Stroke', c: stat([r3(paint.color.r), r3(paint.color.g), r3(paint.color.b), 1]), o: stat(r3(paint.opacity * 100)), w: stat(node.strokeWeight), lc: node.strokeCap === 'ROUND' ? 2 : node.strokeCap === 'SQUARE' ? 3 : 1, lj: node.strokeJoin === 'ROUND' ? 2 : node.strokeJoin === 'BEVEL' ? 3 : 1, ml: 4 };
    if (node.dashPattern.length > 0) stroke.d = node.dashPattern.map((v, i) => ({ n: i % 2 === 0 ? 'd' : 'g', nm: i % 2 === 0 ? 'dash' : 'gap', v: stat(v) }));
    items.push(stroke);
  }
  return items;
}

/** The geometry of a layer, centred on (0, 0). */
function geometryItems(ctx: Ctx, node: LayerNode): Json[] | null {
  const w = node.width;
  const h = node.height;
  const radius = 'cornerRadius' in node && typeof node.cornerRadius === 'number' ? node.cornerRadius : 0;
  const radii = 'cornerRadii' in node ? (node as { cornerRadii: number[] | null }).cornerRadii : null;
  const size = animated(ctx, node.id, ['width', 'height'], (sample) => {
    const sw = sample('width');
    const sh = sample('height');
    return [r3(typeof sw === 'number' ? sw : w), r3(typeof sh === 'number' ? sh : h)];
  });
  if ((node.type === 'RECTANGLE' || node.type === 'FRAME') && (!radii || radii.every((r) => r === radii[0]))) {
    const r = radii ? (radii[0] ?? 0) : radius;
    return [{ ty: 'rc', nm: 'Rectangle', d: 1, p: stat([0, 0]), s: size, r: animated(ctx, node.id, ['cornerRadius'], (sample) => [r3(typeof sample('cornerRadius') === 'number' ? (sample('cornerRadius') as number) : r)]) }];
  }
  if (node.type === 'ELLIPSE' && node.arcSweep >= 360 && node.arcRatio === 0) return [{ ty: 'el', nm: 'Ellipse', d: 1, p: stat([0, 0]), s: size }];
  if (trackOf(ctx, node.id, 'width') || trackOf(ctx, node.id, 'height')) warnOnce(ctx.warnings, 'Animated sizes of paths were left out (only rectangles and ellipses resize).');
  const network = shapeNetwork(node);
  if (!network) return null;
  return networkSubpaths(network).map((path, index) => {
    const v: number[][] = [];
    const i: number[][] = [];
    const o: number[][] = [];
    const curves = path.curves;
    curves.forEach((c, k) => {
      v.push([r3(c.p0.x - w / 2), r3(c.p0.y - h / 2)]);
      o.push([r3(c.p1.x - c.p0.x), r3(c.p1.y - c.p0.y)]);
      const prev = curves[(k - 1 + curves.length) % curves.length];
      i.push(k === 0 && !path.closed ? [0, 0] : prev ? [r3(prev.p2.x - prev.p3.x), r3(prev.p2.y - prev.p3.y)] : [0, 0]);
    });
    if (!path.closed && curves.length > 0) {
      const last = curves[curves.length - 1] as (typeof curves)[number];
      v.push([r3(last.p3.x - w / 2), r3(last.p3.y - h / 2)]);
      i.push([r3(last.p2.x - last.p3.x), r3(last.p2.y - last.p3.y)]);
      o.push([0, 0]);
    }
    return { ty: 'sh', nm: `Path ${index + 1}`, ind: index, ks: stat({ i, o, v, c: path.closed }) };
  });
}

function effectsOf(ctx: Ctx, node: LayerNode): Json[] {
  const out: Json[] = [];
  // An animated blur is written in place of the layer's own.
  const blur = trackOf(ctx, node.id, 'blur') ? evenBlurOf(node) : null;
  if (blur !== null) out.push({ ty: 29, nm: 'Gaussian Blur', en: 1, ef: [{ ty: 0, nm: 'Blurriness', v: animated(ctx, node.id, ['blur'], (sample) => [r3(Math.max(0, Number(sample('blur') ?? 0)))]) }, { ty: 7, nm: 'Blur Dimensions', v: stat(1) }, { ty: 7, nm: 'Repeat Edge Pixels', v: stat(0) }] });
  for (const effect of node.effects) {
    if (!effect.visible) continue;
    if (effect.type === 'DROP_SHADOW') {
      const distance = Math.hypot(effect.offsetX, effect.offsetY);
      const direction = ((Math.atan2(effect.offsetX, -effect.offsetY) * 180) / Math.PI + 360) % 360;
      out.push({ ty: 25, nm: 'Drop Shadow', en: 1, ef: [
        { ty: 2, nm: 'Shadow Color', v: stat([r3(effect.color.r), r3(effect.color.g), r3(effect.color.b), 1]) },
        { ty: 0, nm: 'Opacity', v: stat(r3(effect.opacity * 255)) },
        { ty: 0, nm: 'Direction', v: stat(r3(direction)) },
        { ty: 0, nm: 'Distance', v: stat(r3(distance)) },
        { ty: 0, nm: 'Softness', v: stat(r3(effect.blur)) },
        { ty: 7, nm: 'Shadow Only', v: stat(0) },
      ] });
      if (effect.spread) warnOnce(ctx.warnings, 'Shadow spread was left out.');
    } else if (effect === blur) {
      continue;
    } else if (effect.type === 'LAYER_BLUR') {
      out.push({ ty: 29, nm: 'Gaussian Blur', en: 1, ef: [{ ty: 0, nm: 'Blurriness', v: stat(r3(effect.radius)) }, { ty: 7, nm: 'Blur Dimensions', v: stat(1) }, { ty: 7, nm: 'Repeat Edge Pixels', v: stat(0) }] });
    } else warnOnce(ctx.warnings, `${effect.type.toLowerCase().replace(/_/g, ' ')} effects were left out.`);
  }
  return out;
}

function baseLayer(ctx: Ctx, node: LayerNode, ty: number, toContainer: Matrix, opacity: number, anchor?: [number, number]): Json {
  const layer: Json = { ddd: 0, ind: ++ctx.ind, ty, nm: node.name, sr: 1, ks: transformOf(ctx, node, toContainer, opacity, anchor), ao: 0, ip: 0, op: ctx.op, st: 0, bm: BLEND_INDEX[node.blendMode] ?? 0 };
  if (!node.visible) layer.hd = true;
  const ef = effectsOf(ctx, node);
  if (ef.length > 0) layer.ef = ef;
  return layer;
}

async function imageAsset(ctx: Ctx, hash: string): Promise<{ id: string; w: number; h: number } | null> {
  const known = ctx.images.get(hash);
  const info = ctx.doc.assets[hash];
  if (known) return { id: known, w: info?.width ?? 100, h: info?.height ?? 100 };
  const asset = await ctx.env.loadAsset(hash);
  if (!asset) {
    warnOnce(ctx.warnings, 'Pictures whose files are not stored here were left out.');
    return null;
  }
  const bytes = new Uint8Array(asset.bytes);
  const size = imageSize(bytes);
  const w = info?.width || size.width || 100;
  const h = info?.height || size.height || 100;
  const id = `image_${ctx.images.size}`;
  ctx.images.set(hash, id);
  ctx.assets.push({ id, w, h, u: '', p: `data:${asset.mimeType};base64,${base64Encode(bytes)}`, e: 1 });
  return { id, w, h };
}

/** The name of a face in the file's list of fonts, which it is put in. */
function fontOf(ctx: Ctx, node: Pick<TextNode, 'fontFamily' | 'fontWeight' | 'italic'>): string {
  const style = node.italic ? (node.fontWeight >= 600 ? 'Bold Italic' : 'Italic') : node.fontWeight >= 800 ? 'ExtraBold' : node.fontWeight >= 700 ? 'Bold' : node.fontWeight >= 600 ? 'SemiBold' : node.fontWeight >= 500 ? 'Medium' : node.fontWeight <= 300 ? 'Light' : 'Regular';
  const fName = `${node.fontFamily.replace(/\s+/g, '')}-${style.replace(/\s+/g, '')}`;
  if (!ctx.fonts.has(fName)) ctx.fonts.set(fName, { fName, fFamily: node.fontFamily, fStyle: style, ascent: 75, origin: 0, fPath: '', fWeight: '' });
  return fName;
}

function textLayer(ctx: Ctx, node: TextNode, toContainer: Matrix, opacity: number): Json {
  const fName = fontOf(ctx, node);
  const fill = node.fills.find((p) => p.type === 'SOLID' && p.visible);
  const colour = fill && fill.type === 'SOLID' ? fill.color : { r: 0, g: 0, b: 0 };
  if (node.styleRanges.length > 0) warnOnce(ctx.warnings, 'Text with parts in other styles was written in the layer’s own style.');
  const characters = node.textCase === 'UPPER' ? node.characters.toUpperCase() : node.textCase === 'LOWER' ? node.characters.toLowerCase() : node.characters;
  const layer = baseLayer(ctx, node, 5, toContainer, opacity);
  layer.t = {
    d: { k: [{ s: { s: node.fontSize, f: fName, t: characters.replace(/\n/g, '\r'), j: node.textAlign === 'RIGHT' ? 1 : node.textAlign === 'CENTER' ? 2 : node.textAlign === 'JUSTIFIED' ? 3 : 0, tr: r3((node.letterSpacing / Math.max(1, node.fontSize)) * 1000), lh: r3(node.lineHeight ?? node.fontSize * 1.2), ls: 0, fc: [r3(colour.r), r3(colour.g), r3(colour.b)], sz: [r3(node.width), r3(node.height)], ps: [r3(-node.width / 2), r3(-node.height / 2)] }, t: 0 }] },
    p: {},
    m: { g: 1, a: stat([0, 0]) },
    a: [],
  };
  return layer;
}

/**
 * A text that is animated by letter, word or line: a text layer for each part, where the design has it, with the
 * layer's animation as that part does it. Null for a text that is animated as a whole.
 */
function splitTextLayers(ctx: Ctx, node: TextNode, toContainer: Matrix, opacity: number): Json[] | null {
  const found = ctx.motion ? splitOf(ctx.motion, node) : null;
  if (!ctx.motion || !found) return null;
  if (node.textPath) {
    warnOnce(ctx.warnings, 'Text on a path that is animated by letter, word or line was written as straight text, animated as a whole.');
    return null;
  }
  const { split, tracks } = found;
  const { measurer } = ctx;
  const { duration } = ctx.motion;
  const layout = layoutText(node, measurer);
  const { parts } = textParts(layout, split.by, measurer, node.language);
  const ranks = splitRanks(parts.length, split.order);
  const step = splitDelay(ctx.motion, split, tracks, lastRank(layout, split, measurer, node.language));
  const whole = ctx.tracks.get(node.id) ?? [];
  const colour = whole.find((track) => track.property === 'fill' && track.keyframes.length > 0);
  if (colour) warnOnce(ctx.warnings, 'Animated colours of text were left out.');
  const out: Json[] = [];
  parts.forEach((part, index) => {
    const wait = (ranks[index] as number) * step;
    // Pieces of one part in other styles are layers of their own, all about the part's middle.
    for (const { run, baseline } of part.pieces) {
      if (run.text.trim() === '') continue;
      const { style } = run;
      const font = fontOf(ctx, style);
      const id = `${node.id}#${ctx.seq++}`;
      const delayed = tracks.map((track) => ({ ...delayedTrack(track, wait, duration), nodeId: id }));
      ctx.tracks.set(id, delayed);
      // The part's middle in the layer, and the layer's in its container, by the layer's own turn.
      const own = getLocalMatrix(node);
      const middle = applyToPoint(own, { x: node.flipX ? node.width - part.center.x : part.center.x, y: node.flipY ? node.height - part.center.y : part.center.y });
      const box = { ...node, id, x: middle.x, y: middle.y, width: 0, height: 0, name: part.text.slice(0, 40) || node.name, visible: node.visible } as TextNode;
      // Tracks give the layer's own place; the part's is as far from it.
      for (const track of delayed) {
        const from = track.property === 'x' ? middle.x - node.x : track.property === 'y' ? middle.y - node.y : 0;
        if (from !== 0) track.keyframes = track.keyframes.map((frame) => ({ ...frame, value: typeof frame.value === 'number' ? frame.value + from : frame.value }));
      }
      const layer = baseLayer(ctx, box, 5, toContainer, opacity, [0, 0]);
      const paint = node.fills.find((p) => p.type === 'SOLID' && p.visible);
      const tone = style.color ?? (paint?.type === 'SOLID' ? paint.color : { r: 0, g: 0, b: 0 });
      const shown = run.text.trimEnd();
      const left = run.direction === 'rtl' ? run.x + run.width - measurer.width(shown, style) : run.x;
      layer.t = {
        d: { k: [{ s: { s: style.fontSize, f: font, t: shown, j: 0, tr: r3((style.letterSpacing / Math.max(1, style.fontSize)) * 1000), lh: r3(style.lineHeight ?? style.fontSize * 1.2), ls: 0, fc: [r3(tone.r), r3(tone.g), r3(tone.b)] }, t: 0 }] },
        p: {},
        m: { g: 1, a: stat([0, 0]) },
        a: [],
      };
      // Text without a box starts at its baseline: the anchor is the part's middle, seen from there.
      (layer.ks as Json).a = stat([r3(part.center.x - left), r3(part.center.y - baseline), 0]);
      out.unshift(layer);
    }
  });
  return out;
}

/** The Lottie layers of one Evora layer (top first). */
async function layersOf(ctx: Ctx, node: LayerNode, container: NodeId, opacity: number): Promise<Json[]> {
  const toContainer = multiply(invert(getWorldMatrix(ctx.doc, container)), getWorldMatrix(ctx.doc, node.parentId));
  if (node.type === 'GROUP') {
    if (ctx.tracks.has(node.id)) warnOnce(ctx.warnings, 'Animations of groups were left out (groups are flattened in Lottie).');
    if (node.blendMode !== 'NORMAL') warnOnce(ctx.warnings, 'Blend modes of groups were left out.');
    return compLayers(ctx, node.id, container, opacity * node.opacity);
  }
  if (node.type === 'FRAME') return [await precompLayer(ctx, node as FrameNode, toContainer, opacity)];
  if (node.type === 'TEXT') return splitTextLayers(ctx, node, toContainer, opacity) ?? [textLayer(ctx, node, toContainer, opacity)];
  // Fills bottom to top: images become image layers, the rest shape layers, in their order.
  const out: Json[] = [];
  const runs: { image: string | null; fills: Paint[] }[] = [];
  for (const paint of node.fills) {
    if (paint.type === 'IMAGE' && paint.visible) runs.push({ image: paint.imageHash, fills: [] });
    else if (runs.length === 0 || runs[runs.length - 1]?.image !== null) runs.push({ image: null, fills: [paint] });
    else (runs[runs.length - 1] as { fills: Paint[] }).fills.push(paint);
  }
  if (runs.length === 0) runs.push({ image: null, fills: [] });
  let strokesDone = false;
  for (const run of runs) {
    if (run.image) {
      const asset = await imageAsset(ctx, run.image);
      if (!asset) continue;
      const layer = baseLayer(ctx, node, 2, toContainer, opacity, [asset.w / 2, asset.h / 2]);
      layer.refId = asset.id;
      // The picture is stretched over the box.
      const sx = (node.width / asset.w) * 100;
      const sy = (node.height / asset.h) * 100;
      if (Math.abs(node.width / node.height - asset.w / asset.h) > 0.01) warnOnce(ctx.warnings, 'Pictures were stretched over their layer’s box (Lottie has no crop).');
      (layer.ks as Json).s = stat([r3(sx), r3(sy), 100]);
      if (trackOf(ctx, node.id, 'scale')) warnOnce(ctx.warnings, 'Animated scale of pictures was left out.');
      out.unshift(layer);
      continue;
    }
    const geometry = geometryItems(ctx, node);
    if (!geometry) {
      warnOnce(ctx.warnings, 'Layers without an outline were left out.');
      continue;
    }
    const paints = paintItems(ctx, strokesDone ? { ...node, strokes: [] } : node, run.fills);
    strokesDone = true;
    if (paints.length === 0) continue;
    const layer = baseLayer(ctx, node, 4, toContainer, opacity);
    layer.shapes = [{ ty: 'gr', nm: node.name, it: [...geometry, ...paints, { ty: 'tr', p: stat([0, 0]), a: stat([0, 0]), s: stat([100, 100]), r: stat(0), o: stat(100), sk: stat(0), sa: stat(0) }] }];
    out.unshift(layer);
  }
  return out;
}

/** A nested frame as a precomposition the size of the frame (which clips, as precomps do). */
async function precompLayer(ctx: Ctx, frame: FrameNode, toContainer: Matrix, opacity: number): Promise<Json> {
  const id = `comp_${ctx.seq++}`;
  if (!frame.clipsContent) warnOnce(ctx.warnings, 'Frames that do not clip their content were written as precomps, which clip.');
  if (trackOf(ctx, frame.id, 'width') || trackOf(ctx, frame.id, 'height')) warnOnce(ctx.warnings, 'Animated sizes of frames were left out.');
  if (frame.motion) warnOnce(ctx.warnings, 'Timelines of frames inside the exported frame were left out; only the exported frame’s timeline is written.');
  const layers = await compLayers(ctx, frame.id, frame.id, 1);
  const background = await backgroundLayer(ctx, frame);
  if (background) layers.push(background);
  ctx.assets.push({ id, nm: frame.name, fr: ctx.fr, layers });
  const layer = baseLayer(ctx, frame, 0, toContainer, opacity, [frame.width / 2, frame.height / 2]);
  layer.refId = id;
  layer.w = Math.round(frame.width);
  layer.h = Math.round(frame.height);
  return layer;
}

/** A frame's own fill, stroke and corners as a shape layer at the bottom of its composition. */
async function backgroundLayer(ctx: Ctx, frame: FrameNode): Promise<Json | null> {
  if (!frame.fills.some((p) => p.visible) && !frame.strokes.some((p) => p.visible)) return null;
  const local: FrameNode = { ...frame, x: 0, y: 0, rotation: 0, opacity: 1, blendMode: 'NORMAL', effects: frame.effects, visible: true, id: `${frame.id}#background` };
  const paints = paintItems(ctx, local, frame.fills);
  const geometry = geometryItems(ctx, local);
  if (!geometry || paints.length === 0) return null;
  const layer = baseLayer(ctx, local, 4, [1, 0, 0, 1, 0, 0], 1);
  layer.nm = `${frame.name} background`;
  layer.shapes = [{ ty: 'gr', nm: 'Background', it: [...geometry, ...paints, { ty: 'tr', p: stat([0, 0]), a: stat([0, 0]), s: stat([100, 100]), r: stat(0), o: stat(100), sk: stat(0), sa: stat(0) }] }];
  if (frame.fills.some((p) => p.type === 'IMAGE')) warnOnce(ctx.warnings, 'Pictures used as a frame’s fill were left out.');
  return layer;
}

/** The layers of a container, top first, in the space of `container` (a frame or the exported frame). */
async function compLayers(ctx: Ctx, parentId: NodeId, container: NodeId, opacity: number): Promise<Json[]> {
  const ids = getChildIds(ctx.doc, parentId).filter((id) => isLayer(ctx.doc.nodes[id]));
  const out: Json[] = [];
  let i = 0;
  while (i < ids.length) {
    const node = ctx.doc.nodes[ids[i] as NodeId] as LayerNode;
    if (!node.isMask) {
      out.unshift(...(await layersOf(ctx, node, container, opacity)));
      i++;
      continue;
    }
    // A mask and the layers above it (up to the next mask): a matte and what it clips.
    let end = i + 1;
    while (end < ids.length && !(ctx.doc.nodes[ids[end] as NodeId] as LayerNode).isMask) end++;
    const run = ids.slice(i + 1, end).map((id) => ctx.doc.nodes[id] as LayerNode);
    i = end;
    if (run.length === 0) continue;
    const matteLayers = await layersOf(ctx, { ...node, isMask: false, visible: true }, container, 1);
    let target: Json[] = [];
    for (const member of run) target.unshift(...(await layersOf(ctx, member, container, opacity)));
    if (matteLayers.length !== 1 || target.length !== 1) {
      // Several layers: put them in a precomp of the container's size so one matte can clip them.
      const box = ctx.doc.nodes[container];
      const w = isLayer(box) ? box.width : 100;
      const h = isLayer(box) ? box.height : 100;
      const pack = (layers: Json[], name: string): Json => {
        const id = `comp_${ctx.seq++}`;
        ctx.assets.push({ id, nm: name, fr: ctx.fr, layers });
        return { ddd: 0, ind: ++ctx.ind, ty: 0, nm: name, refId: id, sr: 1, ks: { a: stat([0, 0, 0]), p: stat([0, 0, 0]), s: stat([100, 100, 100]), r: stat(0), o: stat(100) }, ao: 0, w: Math.round(w), h: Math.round(h), ip: 0, op: ctx.op, st: 0, bm: 0 };
      };
      if (matteLayers.length !== 1) matteLayers.splice(0, matteLayers.length, pack(matteLayers, `${node.name} (mask)`));
      if (target.length !== 1) target = [pack(target, `${node.name} (masked)`)];
    }
    const matte = matteLayers[0] as Json;
    const content = target[0] as Json;
    matte.td = 1;
    const type = node.maskType === 'LUMINANCE' ? 3 : 1;
    content.tt = node.maskInverted ? type + 1 : type;
    if (node.maskType === 'VECTOR') warnOnce(ctx.warnings, 'Outline masks were written as alpha mattes.');
    // A matte sits directly above the layer it clips.
    out.unshift(matte);
    out.splice(1, 0, content);
  }
  return out;
}

/** Writes a frame (or any layer) as a Lottie animation. */
export async function writeLottieJson(source: Document, frameId: NodeId, env: LottieWriteEnvironment, options: LottieWriteOptions = {}): Promise<LottieExport> {
  const doc = splitRegionFills(source);
  const node = doc.nodes[frameId];
  if (!isLayer(node)) throw new Error('Choose a frame to export.');
  const fr = options.fps ?? 60;
  const motion: Motion | undefined = node.type === 'FRAME' ? (node as FrameNode).motion : undefined;
  const duration = motion ? motion.duration : 1000;
  const tracks = new Map<string, MotionTrack[]>();
  for (const track of motion?.tracks ?? []) {
    const list = tracks.get(track.nodeId) ?? [];
    list.push(track);
    tracks.set(track.nodeId, list);
  }
  const ctx: Ctx = { doc, env, fr, op: Math.max(1, Math.round((duration / 1000) * fr)), tracks, motion, measurer: env.measurer ?? approximateMeasurer, assets: [], fonts: new Map(), images: new Map(), warnings: [], ind: 0, seq: 0 };
  if (tracks.has(frameId)) warnOnce(ctx.warnings, 'Animations of the exported frame itself were left out (it is the whole animation).');
  if ((motion?.sounds ?? []).length > 0) warnOnce(ctx.warnings, `${NO_SOUND} (Lottie files have none).`);
  if (motion && motion.trigger === 'AFTER_DELAY' && motion.delay > 0) warnOnce(ctx.warnings, 'The delay before the animation starts was left out.');
  let layers: Json[];
  if (node.type === 'FRAME' || node.type === 'GROUP') {
    layers = await compLayers(ctx, frameId, frameId, 1);
    if (node.type === 'FRAME') {
      const background = await backgroundLayer(ctx, node as FrameNode);
      if (background) layers.push(background);
    }
  } else {
    // A single layer: on a composition of its own size.
    layers = await layersOf(ctx, node, node.id, 1);
  }
  const json: Json = {
    v: '5.7.4',
    fr,
    ip: 0,
    op: ctx.op,
    w: Math.round(node.width),
    h: Math.round(node.height),
    nm: node.name,
    ddd: 0,
    assets: ctx.assets,
    layers,
    markers: [],
    meta: { g: 'Evora' },
  };
  if (ctx.fonts.size > 0) json.fonts = { list: [...ctx.fonts.values()] };
  if (motion?.loop === false) warnOnce(ctx.warnings, 'Whether the animation loops is up to the player (Lottie files do not say).');
  return { json, warnings: ctx.warnings };
}
