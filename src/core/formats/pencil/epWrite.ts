import { splitRegionFills } from '../../ops/regionLayers';
import { isLayer, type Document, type LayerNode, type NodeId, type Paint, type TextNode } from '../../document/schema';
import { invert, multiply, type Matrix } from '../../math/matrix';
import { getChildIds, getDescendantIds, getPages, getWorldMatrix } from '../../scene/tree';
import { shapeNetwork } from '../../vector/shapes';
import { base64Encode, networkSubpaths, subpathsToPathData, toHexColor, warnOnce } from '../common';

/**
 * Evora frames as an Evolus Pencil document (.ep, the single-XML form that
 * Pencil 2 and 3 both open): each top-level frame a page of its size and
 * colour. Rectangles and frames' own fills become Pencil rectangles,
 * ellipses ovals, text plain text boxes (font, size, colour, alignment),
 * pictures bitmaps (inside the file), and every other shape an SVG image
 * shape with its outline. Groups are flattened: Pencil places each shape on
 * the page with its own transform.
 */

export interface EpWriteEnvironment {
  loadAsset(hash: string): Promise<{ mimeType: string; bytes: ArrayBuffer } | null>;
}

const NS = 'http://www.evolus.vn/Namespace/Pencil';
const esc = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const cdata = (text: string): string => `<![CDATA[${text.replace(/]]>/g, ']]]]><![CDATA[>')}]]>`;
const color8 = (paint: Paint | undefined): string => (paint && paint.type === 'SOLID' && paint.visible ? toHexColor(paint.color, paint.opacity) + (paint.opacity < 1 ? '' : 'ff') : '#ffffff00');
const n = (v: number): string => String(Math.round(v * 1000) / 1000);

interface Ctx {
  doc: Document;
  env: EpWriteEnvironment;
  warnings: string[];
  seq: number;
}

function shape(ctx: Ctx, def: string, m: readonly number[], properties: Record<string, string>, svg: string): string {
  const id = `evora${++ctx.seq}`;
  const props = Object.entries(properties)
    .map(([name, value]) => `<p:property name="${esc(name)}">${cdata(value)}</p:property>`)
    .join('');
  return `<g xmlns="http://www.w3.org/2000/svg" xmlns:p="${NS}" p:type="Shape" p:def="${def}" id="${id}" transform="matrix(${m.map(n).join(',')})"><p:metadata>${props}</p:metadata>${svg}</g>`;
}

const strokeStyle = (node: LayerNode): string => {
  const weight = node.strokes.some((p) => p.visible) ? node.strokeWeight : 0;
  return `${Math.round(weight)}|${node.dashPattern.length > 0 ? node.dashPattern.map((d) => Math.max(1, Math.round(d / Math.max(1, weight)))).join(',') : ''}`;
};

const fontOf = (text: TextNode): string => `${text.fontFamily}|${text.fontWeight >= 600 ? 'bold' : 'normal'}|${text.italic ? 'italic' : 'normal'}|${Math.round(text.fontSize)}px|${text.textDecoration === 'UNDERLINE' ? 'underline' : 'none'}`;

async function layer(ctx: Ctx, node: LayerNode, toPage: readonly number[]): Promise<string[]> {
  if (!node.visible) return [];
  const local = multiply(toPage as unknown as Matrix, [1, 0, 0, 1, 0, 0]);
  const w = node.width;
  const h = node.height;
  const out: string[] = [];
  const solidFill = node.fills.find((p) => p.type === 'SOLID' && p.visible);
  const image = node.fills.find((p) => p.type === 'IMAGE' && p.visible);
  if (node.fills.some((p) => p.visible && (p.type.startsWith('GRADIENT') || p.type === 'PATTERN' || p.type === 'SHADER'))) warnOnce(ctx.warnings, 'Gradients and pattern fills were written as their nearest solid colour or left out.');
  if (node.effects.length > 0) warnOnce(ctx.warnings, 'Shadows and blurs were left out (Pencil shapes have only an on/off shadow).');
  if (node.isMask) warnOnce(ctx.warnings, 'Masks were written as ordinary shapes.');
  switch (node.type) {
    case 'FRAME':
    case 'RECTANGLE': {
      const radius = 'cornerRadius' in node ? node.cornerRadius : 0;
      if (image && image.type === 'IMAGE') {
        const asset = await ctx.env.loadAsset(image.imageHash);
        if (asset) out.push(shape(ctx, 'Evolus.Common:Bitmap', local, { box: `${n(w)},${n(h)}`, imageData: `${Math.round(w)},${Math.round(h)},data:${asset.mimeType};base64,${base64Encode(new Uint8Array(asset.bytes))}`, withBlur: 'false' }, `<image width="${n(w)}" height="${n(h)}"/>`));
        else warnOnce(ctx.warnings, 'Pictures whose files are not stored here were left out.');
      }
      if ((solidFill || node.strokes.some((p) => p.visible)) && !(image && !solidFill && !node.strokes.length)) {
        const stroke = node.strokes.find((p) => p.type === 'SOLID' && p.visible);
        out.push(shape(ctx, 'Evolus.Common:RoundedRect', local, { box: `${n(w)},${n(h)}`, radius: `${n(radius)},0`, fillColor: color8(solidFill), strokeColor: color8(stroke), strokeStyle: strokeStyle(node), withBlur: 'false', textContent: '', textPadding: '0,10', textFont: 'Arial|normal|normal|13px|none', textColor: '#000000ff', textAlign: '1,1' }, `<rect x="0" y="0" width="${n(w)}" height="${n(h)}" rx="${n(radius)}" fill="${solidFill && solidFill.type === 'SOLID' ? toHexColor(solidFill.color) : 'none'}"/>`));
      }
      break;
    }
    case 'ELLIPSE': {
      if (node.arcSweep < 360 || node.arcRatio > 0) break;
      const stroke = node.strokes.find((p) => p.type === 'SOLID' && p.visible);
      out.push(shape(ctx, 'Evolus.Common:ms-oval', local, { box: `${n(w)},${n(h)}`, fillColor: color8(solidFill), strokeColor: color8(stroke), strokeStyle: strokeStyle(node), textContent: '', textPadding: '0,20', textFont: 'Arial|normal|normal|13px|none', textColor: '#000000ff', textAlign: '1,1' }, `<ellipse cx="${n(w / 2)}" cy="${n(h / 2)}" rx="${n(w / 2)}" ry="${n(h / 2)}"/>`));
      return out;
    }
    case 'TEXT': {
      const text = node as TextNode;
      const fill = text.fills.find((p) => p.type === 'SOLID' && p.visible);
      if (text.styleRanges.length > 0) warnOnce(ctx.warnings, 'Text with parts in other styles was written in the layer’s own style.');
      // Plain text is placed by the middle of its first line.
      const moved = multiply(local, [1, 0, 0, 1, 0, text.fontSize * 0.65]);
      const align = text.textAlign === 'CENTER' ? 1 : text.textAlign === 'RIGHT' ? 2 : 0;
      out.push(shape(ctx, 'Evolus.Common:PlainTextV2', moved, { label: text.characters, width: `${n(w)},0`, fixedWidth: text.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'false' : 'true', textColor: color8(fill), textFont: fontOf(text), textAlign: `${align},0`, disabled: 'false' }, `<text font-family="${esc(text.fontFamily)}" font-size="${n(text.fontSize)}">${esc(text.characters)}</text>`));
      return out;
    }
    case 'GROUP':
      return out;
    default:
      break;
  }
  if (node.type !== 'FRAME' && node.type !== 'RECTANGLE') {
    const network = shapeNetwork(node);
    if (!network) return out;
    const stroke = node.strokes.find((p) => p.type === 'SOLID' && p.visible);
    const fillColor = solidFill && solidFill.type === 'SOLID' ? toHexColor(solidFill.color) : 'none';
    const fillOpacity = solidFill ? solidFill.opacity : 1;
    const strokeAttrs = stroke && stroke.type === 'SOLID' ? ` stroke="${toHexColor(stroke.color)}" stroke-width="${n(node.strokeWeight)}" stroke-opacity="${n(stroke.opacity)}"` : '';
    const rule = 'windingRule' in node && node.windingRule === 'EVENODD' ? ' fill-rule="evenodd"' : '';
    const path = `<path d="${subpathsToPathData(networkSubpaths(network))}" fill="${fillColor}" fill-opacity="${n(fillOpacity)}"${rule}${strokeAttrs}/>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${n(w)}" height="${n(h)}" viewBox="0 0 ${n(w)} ${n(h)}" overflow="visible">${path}</svg>`;
    out.push(shape(ctx, 'Evolus.Common:SVGImage', local, { box: `${n(w)},${n(h)}`, originalDim: `${n(w)},${n(h)}`, svgXML: svg }, `<g>${path}</g>`));
  }
  return out;
}

/** The shapes of a frame's content (its own fill first), flattened, in the frame's space. */
async function frameShapes(ctx: Ctx, frameId: NodeId, withOwnFill: boolean): Promise<string[]> {
  const frame = ctx.doc.nodes[frameId] as LayerNode;
  const toFrame = invert(getWorldMatrix(ctx.doc, frameId));
  const out: string[] = [];
  if (withOwnFill && (frame.strokes.some((p) => p.visible) || frame.fills.some((p) => p.type === 'IMAGE'))) out.push(...(await layer(ctx, { ...frame, x: 0, y: 0, rotation: 0 } as LayerNode, [1, 0, 0, 1, 0, 0])));
  const visit = async (parentId: NodeId): Promise<void> => {
    for (const id of getChildIds(ctx.doc, parentId)) {
      const node = ctx.doc.nodes[id];
      if (!isLayer(node) || !node.visible) continue;
      const toPage = multiply(toFrame, getWorldMatrix(ctx.doc, id));
      out.push(...(await layer(ctx, node, toPage)));
      if (node.type === 'GROUP' || node.type === 'FRAME') {
        if (node.type === 'FRAME' && (node as { clipsContent?: boolean }).clipsContent && getDescendantIds(ctx.doc, id).length > 0) warnOnce(ctx.warnings, 'Frames inside frames do not clip their content in Pencil.');
        await visit(id);
      }
    }
  };
  await visit(frameId);
  return out;
}

/** Top-level frames (of some pages, or of all) as a Pencil document. */
export async function writeEpXml(source: Document, env: EpWriteEnvironment, pageIds?: readonly NodeId[]): Promise<{ xml: string; warnings: string[] }> {
  const doc = splitRegionFills(source);
  const ctx: Ctx = { doc, env, warnings: [], seq: 0 };
  const pages: string[] = [];
  for (const page of getPages(doc)) {
    if (pageIds && !pageIds.includes(page.id)) continue;
    for (const id of getChildIds(doc, page.id)) {
      const node = doc.nodes[id];
      if (!isLayer(node)) continue;
      if (node.type !== 'FRAME') {
        warnOnce(ctx.warnings, 'Layers that are not inside a frame were left out (each frame becomes a Pencil page).');
        continue;
      }
      const fill = node.fills.find((p) => p.type === 'SOLID' && p.visible);
      const shapes = await frameShapes(ctx, id, true);
      const properties = { name: node.name, id: `evora_page_${pages.length + 1}`, width: String(Math.round(node.width)), height: String(Math.round(node.height)), backgroundColor: fill && fill.type === 'SOLID' ? toHexColor(fill.color) + 'ff' : '#ffffffff' };
      pages.push(`<Page><Properties>${Object.entries(properties).map(([k, v]) => `<Property name="${k}">${esc(v)}</Property>`).join('')}</Properties><Content>${shapes.join('')}</Content></Page>`);
    }
  }
  if (pages.length === 0) throw new Error('There is no frame to write: each top-level frame becomes a Pencil page.');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<Document xmlns="${NS}"><Properties/><Pages>${pages.join('')}</Pages></Document>\n`;
  return { xml, warnings: ctx.warnings };
}
