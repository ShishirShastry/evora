import { splitRegionFills } from '../../ops/regionLayers';
import { isLayer, type Document, type FrameNode, type LayerNode, type NodeId, type Paint, type RGB, type TextNode } from '../../document/schema';
import { getChildIds } from '../../scene/tree';
import { shapeNetwork } from '../../vector/shapes';
import { base64Encode, networkSubpaths, round2, subpathsToPathData, toHexColor, warnOnce } from '../common';

/**
 * Framer has no file format of its own to import, so a frame goes to Framer
 * through a Framer plugin (in `plugins/framer-evora-import/`) that reads this
 * JSON and makes the layers with Framer's plugin API: frames (position, size,
 * fill, corners, border, opacity, rotation, Auto Layout as Framer stacks),
 * text (font, size, colour, spacing, alignment), pictures (uploaded to the
 * project), and other shapes as SVG graphics. The attributes are written in
 * Framer's own names and units, so the plugin only hands them over.
 */

type Json = Record<string, unknown>;

export const FRAMER_FORMAT = 'evora-framer';
export const FRAMER_VERSION = 1;

export interface FramerNode {
  id: string;
  /** The parent's id, or null for the top frame. */
  parent: string | null;
  kind: 'frame' | 'text' | 'svg';
  attributes: Json;
  /** Text: its characters and style. */
  text?: { characters: string; fontFamily: string; fontWeight: number; italic: boolean; fontSize: number; color: string; lineHeight: string | null; letterSpacing: string; align: 'left' | 'center' | 'right' | 'justify' };
  /** A picture for the frame's background: a data: address and a name. */
  image?: { url: string; name: string; fit: 'fill' | 'fit' };
  /** A gradient for the frame's background (the plugin falls back to its first colour). */
  gradient?: { type: 'linear' | 'radial'; angle: number; stops: { position: number; color: string }[] };
  /** SVG markup for the shape. */
  svg?: string;
}

export interface FramerExportData {
  format: typeof FRAMER_FORMAT;
  version: number;
  name: string;
  width: number;
  height: number;
  nodes: FramerNode[];
}

export interface FramerExportEnvironment {
  loadAsset(hash: string): Promise<{ mimeType: string; bytes: ArrayBuffer } | null>;
}

const rgba = (color: RGB, alpha = 1): string => `rgba(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)}, ${round2(alpha)})`;
const pxs = (v: number): string => `${round2(v)}px`;

/** A shape as standalone SVG markup (its fills' first solid colour or gradient start, and its stroke). */
export function shapeSvg(node: LayerNode): string | null {
  const network = shapeNetwork(node);
  if (!network) return null;
  const fill = node.fills.find((p) => p.visible && p.type === 'SOLID');
  const stroke = node.strokes.find((p) => p.visible && p.type === 'SOLID');
  const d = subpathsToPathData(networkSubpaths(network));
  const fillAttr = fill && fill.type === 'SOLID' ? `fill="${toHexColor(fill.color)}" fill-opacity="${round2(fill.opacity)}"` : 'fill="none"';
  const strokeAttr = stroke && stroke.type === 'SOLID' && node.strokeWeight > 0 ? ` stroke="${toHexColor(stroke.color)}" stroke-opacity="${round2(stroke.opacity)}" stroke-width="${round2(node.strokeWeight)}"` : '';
  const rule = 'windingRule' in node && node.windingRule === 'EVENODD' ? ' fill-rule="evenodd"' : '';
  const w = Math.max(1, round2(node.width));
  const h = Math.max(1, round2(node.height));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" overflow="visible"><path d="${d}" ${fillAttr}${rule}${strokeAttr}/></svg>`;
}

interface Ctx {
  doc: Document;
  env: FramerExportEnvironment;
  warnings: string[];
  nodes: FramerNode[];
  seq: number;
}

async function backgroundOf(ctx: Ctx, node: LayerNode, out: FramerNode): Promise<void> {
  const visible = node.fills.filter((p) => p.visible);
  if (visible.length > 1) warnOnce(ctx.warnings, 'Layers with several fills were sent with their top fill only.');
  const top = visible[visible.length - 1] as Paint | undefined;
  if (!top) return;
  if (top.type === 'SOLID') out.attributes.backgroundColor = rgba(top.color, top.opacity);
  else if (top.type === 'IMAGE') {
    const asset = await ctx.env.loadAsset(top.imageHash);
    if (asset) out.image = { url: `data:${asset.mimeType};base64,${base64Encode(new Uint8Array(asset.bytes))}`, name: ctx.doc.assets[top.imageHash]?.name ?? `${node.name}.png`, fit: top.scaleMode === 'FIT' ? 'fit' : 'fill' };
    else warnOnce(ctx.warnings, 'Pictures whose files are not stored here were left out.');
  } else if (top.type.startsWith('GRADIENT') && 'stops' in top) {
    const angle = (Math.atan2(top.to.y - top.from.y, top.to.x - top.from.x) * 180) / Math.PI + 90;
    out.gradient = { type: top.type === 'GRADIENT_LINEAR' ? 'linear' : 'radial', angle: round2(angle), stops: top.stops.map((s) => ({ position: round2(s.position), color: rgba(s.color, s.opacity) })) };
    out.attributes.backgroundColor = rgba(top.stops[0]?.color ?? { r: 1, g: 1, b: 1 }, top.stops[0]?.opacity ?? 1);
  } else warnOnce(ctx.warnings, 'Pattern and shader fills were left out.');
}

function borderOf(ctx: Ctx, node: LayerNode): Json | null {
  const stroke = node.strokes.find((p) => p.visible && p.type === 'SOLID');
  if (!stroke || stroke.type !== 'SOLID' || node.strokeWeight <= 0) return null;
  if (node.strokeAlign !== 'INSIDE') warnOnce(ctx.warnings, 'Centre and outside strokes were sent as Framer borders (which are inside).');
  const sides = node.strokeSides;
  return { width: sides ? `${pxs(sides.top)} ${pxs(sides.right)} ${pxs(sides.bottom)} ${pxs(sides.left)}` : pxs(node.strokeWeight), color: rgba(stroke.color, stroke.opacity), style: node.dashPattern.length > 0 ? 'dashed' : 'solid' };
}

const sizeOf = (value: number, sizing: string, inStack: boolean): string => (sizing === 'HUG' ? 'fit-content' : sizing === 'FILL' && inStack ? '1fr' : pxs(value));

async function visit(ctx: Ctx, node: LayerNode, parent: string | null, inStack: boolean): Promise<void> {
  const id = `n${++ctx.seq}`;
  const attributes: Json = {
    name: node.name,
    visible: node.visible,
    opacity: round2(node.opacity),
    rotation: round2(node.rotation),
    position: inStack && node.layoutPositioning !== 'ABSOLUTE' ? 'relative' : 'absolute',
    width: sizeOf(node.width, node.layoutSizingHorizontal, inStack),
    height: sizeOf(node.height, node.layoutSizingVertical, inStack),
  };
  if (attributes.position === 'absolute') {
    attributes.left = pxs(node.x);
    attributes.top = pxs(node.y);
  }
  if (parent === null) {
    attributes.left = '0px';
    attributes.top = '0px';
    attributes.position = 'absolute';
  }
  if (node.effects.some((e) => e.visible)) warnOnce(ctx.warnings, 'Shadows and blurs were left out (the Framer plugin API cannot set them).');
  if (node.blendMode !== 'NORMAL') warnOnce(ctx.warnings, 'Blend modes were left out.');
  if (node.isMask) warnOnce(ctx.warnings, 'Masks were sent as ordinary layers.');
  if (node.type === 'TEXT') {
    const text = node as TextNode;
    const fill = text.fills.find((p) => p.visible && p.type === 'SOLID');
    if (text.styleRanges.length > 0) warnOnce(ctx.warnings, 'Text with parts in other styles was sent in the layer’s own style.');
    if (text.textAutoResize === 'WIDTH_AND_HEIGHT') {
      attributes.width = 'fit-content';
      attributes.height = 'fit-content';
    } else if (text.textAutoResize === 'HEIGHT') attributes.height = 'fit-content';
    ctx.nodes.push({
      id,
      parent,
      kind: 'text',
      attributes,
      text: {
        characters: text.textCase === 'UPPER' ? text.characters.toUpperCase() : text.textCase === 'LOWER' ? text.characters.toLowerCase() : text.characters,
        fontFamily: text.fontFamily,
        fontWeight: text.fontWeight,
        italic: text.italic,
        fontSize: text.fontSize,
        color: fill && fill.type === 'SOLID' ? rgba(fill.color, fill.opacity) : 'rgba(0, 0, 0, 1)',
        lineHeight: text.lineHeight !== null ? pxs(text.lineHeight) : null,
        letterSpacing: pxs(text.letterSpacing),
        align: text.textAlign === 'CENTER' ? 'center' : text.textAlign === 'RIGHT' ? 'right' : text.textAlign === 'JUSTIFIED' ? 'justify' : 'left',
      },
    });
    return;
  }
  const boxLike = node.type === 'FRAME' || node.type === 'GROUP' || node.type === 'RECTANGLE' || (node.type === 'ELLIPSE' && node.arcSweep >= 360 && node.arcRatio === 0);
  if (!boxLike) {
    const svg = shapeSvg(node);
    if (!svg) {
      warnOnce(ctx.warnings, 'Layers without an outline were left out.');
      return;
    }
    if (node.fills.some((p) => p.visible && p.type !== 'SOLID')) warnOnce(ctx.warnings, 'Shapes drawn as SVG keep only a solid fill.');
    ctx.nodes.push({ id, parent, kind: 'svg', attributes, svg });
    return;
  }
  const out: FramerNode = { id, parent, kind: 'frame', attributes };
  if (node.type !== 'GROUP') {
    await backgroundOf(ctx, node, out);
    const border = borderOf(ctx, node);
    if (border) attributes.border = border;
  }
  if (node.type === 'ELLIPSE') attributes.borderRadius = '50%';
  else if ('cornerRadius' in node) {
    const radii = (node as { cornerRadii?: number[] | null }).cornerRadii;
    const radius = (node as { cornerRadius?: number }).cornerRadius ?? 0;
    if (radii) attributes.borderRadius = radii.map(pxs).join(' ');
    else if (radius > 0) attributes.borderRadius = pxs(radius);
  }
  let stack = false;
  if (node.type === 'FRAME') {
    const frame = node as FrameNode;
    attributes.overflow = frame.clipsContent ? 'hidden' : 'visible';
    if (frame.layoutMode === 'HORIZONTAL' || frame.layoutMode === 'VERTICAL') {
      stack = true;
      const distribution: Record<string, string> = { MIN: 'start', CENTER: 'center', MAX: 'end', SPACE_BETWEEN: 'space-between', SPACE_AROUND: 'space-around', SPACE_EVENLY: 'space-evenly' };
      const alignment: Record<string, string> = { MIN: 'start', CENTER: 'center', MAX: 'end', STRETCH: 'start', BASELINE: 'start' };
      Object.assign(attributes, {
        layout: 'stack',
        stackDirection: frame.layoutMode === 'HORIZONTAL' ? 'horizontal' : 'vertical',
        stackDistribution: distribution[frame.primaryAxisAlignItems] ?? 'start',
        stackAlignment: alignment[frame.counterAxisAlignItems] ?? 'start',
        stackWrapEnabled: frame.layoutWrap === 'WRAP',
        gap: frame.layoutWrap === 'WRAP' ? `${pxs(frame.itemSpacing)} ${pxs(frame.counterAxisSpacing)}` : pxs(frame.itemSpacing),
        padding: `${pxs(frame.paddingTop)} ${pxs(frame.paddingRight)} ${pxs(frame.paddingBottom)} ${pxs(frame.paddingLeft)}`,
      });
    } else if (frame.layoutMode === 'GRID') warnOnce(ctx.warnings, 'Grid layouts were sent with their children where they are.');
  }
  ctx.nodes.push(out);
  if (node.type === 'FRAME' || node.type === 'GROUP') {
    // Framer lists children top first.
    const ids = [...getChildIds(ctx.doc, node.id)];
    for (const childId of ids) {
      const child = ctx.doc.nodes[childId];
      if (isLayer(child)) await visit(ctx, child, id, stack);
    }
  }
}

/** A frame (or layer) as the data the Evora import plugin for Framer reads. */
export async function writeFramerData(source: Document, rootId: NodeId, env: FramerExportEnvironment): Promise<{ data: FramerExportData; warnings: string[] }> {
  const doc = splitRegionFills(source);
  const root = doc.nodes[rootId];
  if (!isLayer(root)) throw new Error('Choose a frame to send to Framer.');
  const ctx: Ctx = { doc, env, warnings: [], nodes: [], seq: 0 };
  await visit(ctx, root, null, false);
  return { data: { format: FRAMER_FORMAT, version: FRAMER_VERSION, name: root.name, width: round2(root.width), height: round2(root.height), nodes: ctx.nodes }, warnings: ctx.warnings };
}
