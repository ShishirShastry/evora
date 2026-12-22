import { splitRegionFills } from '../../ops/regionLayers';
import { isLayer, type Document, type Effect, type FrameNode, type LayerNode, type NodeId, type Paint, type TextNode } from '../../document/schema';
import { getChildIds, getPages } from '../../scene/tree';
import { shapeNetwork } from '../../vector/shapes';
import { base64Encode, networkSubpaths, round2, subpathsToPathData, toHexColor, warnOnce } from '../common';

/**
 * Evora pages as a Pencil (pencil.dev) .pen file: every page a page, frames
 * as frames (Auto Layout as Pencil's layout, gap, padding and alignment; hug
 * and fill as fit_content and fill_container), groups, rectangles, ellipses
 * (arcs too), polygons, text, and every other shape as a path with its SVG
 * geometry. Fills, gradients, pictures (inside the file), strokes, shadows
 * and blurs are kept.
 */

type Json = Record<string, unknown>;

export interface PenWriteEnvironment {
  loadAsset(hash: string): Promise<{ mimeType: string; bytes: ArrayBuffer } | null>;
}

interface Ctx {
  doc: Document;
  env: PenWriteEnvironment;
  warnings: string[];
  ids: Set<string>;
}

const safeId = (ctx: Ctx, id: string): string => {
  let out = id.replace(/[^\w-]/g, '_') || 'node';
  while (ctx.ids.has(out)) out += '_';
  ctx.ids.add(out);
  return out;
};

async function paintOut(ctx: Ctx, paint: Paint): Promise<unknown> {
  switch (paint.type) {
    case 'SOLID':
      return paint.visible ? toHexColor(paint.color, paint.opacity) : { type: 'color', color: toHexColor(paint.color, paint.opacity), enabled: false };
    case 'GRADIENT_LINEAR':
    case 'GRADIENT_RADIAL':
    case 'GRADIENT_ANGULAR':
    case 'GRADIENT_DIAMOND': {
      const angle = (Math.atan2(paint.to.y - paint.from.y, paint.to.x - paint.from.x) * 180) / Math.PI;
      const out: Json = { type: 'gradient', gradientType: paint.type === 'GRADIENT_LINEAR' ? 'linear' : paint.type === 'GRADIENT_RADIAL' || paint.type === 'GRADIENT_DIAMOND' ? 'radial' : 'angular', opacity: round2(paint.opacity), colors: paint.stops.map((s) => ({ color: toHexColor(s.color, s.opacity), position: round2(s.position) })) };
      if (paint.type === 'GRADIENT_LINEAR') out.rotation = round2(90 - angle);
      else out.center = { x: round2(paint.from.x), y: round2(paint.from.y) };
      if (!paint.visible) out.enabled = false;
      if (paint.type === 'GRADIENT_DIAMOND') warnOnce(ctx.warnings, 'Diamond gradients were written as radial ones.');
      return out;
    }
    case 'IMAGE': {
      const asset = await ctx.env.loadAsset(paint.imageHash);
      if (!asset) {
        warnOnce(ctx.warnings, 'Pictures whose files are not stored here were left out.');
        return null;
      }
      return { type: 'image', url: `data:${asset.mimeType};base64,${base64Encode(new Uint8Array(asset.bytes))}`, mode: paint.scaleMode === 'FIT' ? 'contain' : 'cover', opacity: round2(paint.opacity), ...(paint.visible ? {} : { enabled: false }) };
    }
    default:
      warnOnce(ctx.warnings, 'Pattern and shader fills were left out.');
      return null;
  }
}

async function paintsOut(ctx: Ctx, paints: readonly Paint[]): Promise<unknown> {
  const out = (await Promise.all(paints.map((p) => paintOut(ctx, p)))).filter((p) => p !== null);
  return out.length === 1 ? out[0] : out;
}

function effectsOut(ctx: Ctx, effects: readonly Effect[]): Json[] {
  const out: Json[] = [];
  for (const effect of effects) {
    if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') out.push({ type: 'shadow', shadowType: effect.type === 'INNER_SHADOW' ? 'inner' : 'outer', offset: { x: effect.offsetX, y: effect.offsetY }, blur: effect.blur, spread: effect.spread, color: toHexColor(effect.color, effect.opacity), ...(effect.visible ? {} : { enabled: false }) });
    else if (effect.type === 'LAYER_BLUR' || effect.type === 'BACKGROUND_BLUR') out.push({ type: effect.type === 'LAYER_BLUR' ? 'blur' : 'background_blur', radius: effect.radius, ...(effect.visible ? {} : { enabled: false }) });
    else warnOnce(ctx.warnings, `${effect.type.toLowerCase()} effects were left out.`);
  }
  return out;
}

const sizeOut = (value: number, sizing: string): number | string => (sizing === 'HUG' ? `fit_content(${round2(value)})` : sizing === 'FILL' ? `fill_container(${round2(value)})` : round2(value));

async function common(ctx: Ctx, node: LayerNode, type: string): Promise<Json> {
  const out: Json = { type, id: safeId(ctx, node.id), name: node.name, x: round2(node.x), y: round2(node.y), width: sizeOut(node.width, node.layoutSizingHorizontal), height: sizeOut(node.height, node.layoutSizingVertical) };
  if (node.rotation) out.rotation = round2(-node.rotation);
  if (node.opacity < 1) out.opacity = round2(node.opacity);
  if (!node.visible) out.enabled = false;
  if (node.effects.length > 0) out.effect = effectsOut(ctx, node.effects);
  if (node.layoutPositioning === 'ABSOLUTE') out.position = 'absolute';
  if (node.isMask) warnOnce(ctx.warnings, 'Masks were written as ordinary layers.');
  if (node.blendMode !== 'NORMAL') warnOnce(ctx.warnings, 'Blend modes were left out.');
  return out;
}

async function strokeOut(ctx: Ctx, node: LayerNode, out: Json): Promise<void> {
  if (node.strokes.length === 0 || node.strokeWeight <= 0) return;
  out.stroke = await paintsOut(ctx, node.strokes);
  out.strokeWidth = node.strokeSides ? { ...node.strokeSides } : node.strokeWeight;
  out.strokeAlignment = node.strokeAlign === 'INSIDE' ? 'inner' : node.strokeAlign === 'OUTSIDE' ? 'outer' : 'center';
  if (node.strokeCap !== 'NONE') out.strokeLinecap = node.strokeCap === 'ROUND' ? 'round' : 'square';
  if (node.strokeJoin !== 'MITER') out.strokeLinejoin = node.strokeJoin.toLowerCase();
  if (node.dashPattern.length > 0) out.strokeDash = [...node.dashPattern];
}

const JUSTIFY: Record<string, string> = { MIN: 'start', CENTER: 'center', MAX: 'end', SPACE_BETWEEN: 'space_between', SPACE_AROUND: 'space_around', SPACE_EVENLY: 'space_around' };
const ALIGN: Record<string, string> = { MIN: 'start', CENTER: 'center', MAX: 'end', STRETCH: 'start', BASELINE: 'start' };

async function nodeOut(ctx: Ctx, node: LayerNode): Promise<Json | null> {
  const children = async (): Promise<Json[]> => {
    const out: Json[] = [];
    for (const id of getChildIds(ctx.doc, node.id)) {
      const child = ctx.doc.nodes[id];
      if (!isLayer(child)) continue;
      const made = await nodeOut(ctx, child);
      if (made) out.push(made);
    }
    return out;
  };
  const radius = (out: Json): void => {
    const radii = 'cornerRadii' in node ? (node as { cornerRadii: number[] | null }).cornerRadii : null;
    const r = 'cornerRadius' in node ? (node as { cornerRadius?: number }).cornerRadius ?? 0 : 0;
    if (radii) out.cornerRadius = [...radii];
    else if (r) out.cornerRadius = r;
  };
  switch (node.type) {
    case 'FRAME': {
      const frame = node as FrameNode;
      const out = await common(ctx, node, 'frame');
      out.fill = await paintsOut(ctx, node.fills);
      await strokeOut(ctx, node, out);
      radius(out);
      if (frame.clipsContent) out.clip = true;
      if (frame.layoutMode === 'HORIZONTAL' || frame.layoutMode === 'VERTICAL') {
        out.layout = frame.layoutMode === 'HORIZONTAL' ? 'horizontal' : 'vertical';
        if (frame.itemSpacing) out.gap = frame.itemSpacing;
        const p = [frame.paddingTop, frame.paddingRight, frame.paddingBottom, frame.paddingLeft];
        if (p.some((v) => v !== 0)) out.padding = p.every((v) => v === p[0]) ? p[0] : p;
        out.justifyContent = JUSTIFY[frame.primaryAxisAlignItems] ?? 'start';
        out.alignItems = ALIGN[frame.counterAxisAlignItems] ?? 'start';
        if (frame.layoutWrap === 'WRAP') warnOnce(ctx.warnings, 'Wrapping Auto Layout was written without wrapping.');
      } else {
        out.layout = 'none';
        if (frame.layoutMode === 'GRID') warnOnce(ctx.warnings, 'Grid layouts were written as frames without a layout (children where they are).');
      }
      if (frame.kind === 'COMPONENT') out.reusable = true;
      out.children = await children();
      return out;
    }
    case 'GROUP':
    case 'BOOLEAN_OPERATION': {
      if (node.type === 'BOOLEAN_OPERATION') break;
      const out = await common(ctx, node, 'group');
      delete out.width;
      delete out.height;
      out.children = await children();
      return out;
    }
    case 'RECTANGLE': {
      const out = await common(ctx, node, 'rectangle');
      out.fill = await paintsOut(ctx, node.fills);
      await strokeOut(ctx, node, out);
      radius(out);
      return out;
    }
    case 'ELLIPSE': {
      const out = await common(ctx, node, 'ellipse');
      out.fill = await paintsOut(ctx, node.fills);
      await strokeOut(ctx, node, out);
      if (node.arcSweep < 360) {
        out.startAngle = round2(-(node.arcStart + node.arcSweep));
        out.sweepAngle = round2(node.arcSweep);
      }
      if (node.arcRatio > 0) out.innerRadius = round2(node.arcRatio);
      return out;
    }
    case 'POLYGON': {
      const out = await common(ctx, node, 'polygon');
      out.fill = await paintsOut(ctx, node.fills);
      await strokeOut(ctx, node, out);
      out.polygonCount = node.pointCount;
      return out;
    }
    case 'TEXT': {
      const text = node as TextNode;
      const out = await common(ctx, node, 'text');
      out.content = text.characters;
      out.fontFamily = text.fontFamily;
      out.fontSize = text.fontSize;
      out.fontWeight = String(text.fontWeight);
      if (text.italic) out.fontStyle = 'italic';
      if (text.letterSpacing) out.letterSpacing = round2(text.letterSpacing);
      if (text.lineHeight !== null) out.lineHeight = round2(text.lineHeight / Math.max(1, text.fontSize));
      out.textAlign = text.textAlign === 'JUSTIFIED' ? 'justify' : text.textAlign.toLowerCase();
      if (text.verticalAlign !== 'TOP') out.textAlignVertical = text.verticalAlign.toLowerCase();
      out.textGrowth = text.textAutoResize === 'NONE' ? 'fixed-width-height' : text.textAutoResize === 'HEIGHT' ? 'fixed-width' : 'auto';
      if (text.textAutoResize === 'WIDTH_AND_HEIGHT') {
        delete out.width;
        delete out.height;
      }
      if (text.textDecoration === 'UNDERLINE') out.underline = true;
      if (text.textDecoration === 'STRIKETHROUGH') out.strikethrough = true;
      out.fill = await paintsOut(ctx, text.fills);
      if (text.styleRanges.length > 0) warnOnce(ctx.warnings, 'Text with parts in other styles was written in the layer’s own style.');
      return out;
    }
    default:
      break;
  }
  // Everything else: a path with its geometry.
  const network = shapeNetwork(node);
  if (!network) {
    warnOnce(ctx.warnings, 'Layers without an outline were left out.');
    return null;
  }
  const out = await common(ctx, node, 'path');
  out.geometry = subpathsToPathData(networkSubpaths(network));
  if ('windingRule' in node && node.windingRule === 'EVENODD') out.fillRule = 'evenodd';
  out.fill = await paintsOut(ctx, node.fills);
  await strokeOut(ctx, node, out);
  return out;
}

/** The whole document (or some pages) as a .pen file. */
export async function writePenJson(source: Document, env: PenWriteEnvironment, pageIds?: readonly NodeId[]): Promise<{ json: Json; warnings: string[] }> {
  const doc = splitRegionFills(source);
  const ctx: Ctx = { doc, env, warnings: [], ids: new Set() };
  const pages: Json[] = [];
  for (const page of getPages(doc)) {
    if (pageIds && !pageIds.includes(page.id)) continue;
    const children: Json[] = [];
    for (const id of getChildIds(doc, page.id)) {
      const node = doc.nodes[id];
      if (!isLayer(node)) continue;
      const made = await nodeOut(ctx, node);
      if (made) children.push(made);
    }
    pages.push({ type: 'page', id: safeId(ctx, page.id), name: page.name, children });
  }
  if (Object.keys(doc.variables ?? {}).length > 0) warnOnce(ctx.warnings, 'Variables were written as their values.');
  return { json: { version: '2.28', children: pages }, warnings: ctx.warnings };
}
