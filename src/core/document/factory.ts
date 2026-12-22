import { createId } from '../ids';
import { freshKeys } from '../order';
import { FILE_KINDS, pageKindProps, type FileKind } from './pageKind';
import type {
  DesignNode,
  Document,
  GradientPaint,
  GradientType,
  ImagePaint,
  LayerNode,
  LayoutGrid,
  LayoutGridPattern,
  LayerPatch,
  LayerType,
  LayoutSizing,
  FrameNode,
  TextNode,
  NodeId,
  PageNode,
  Paint,
  RGB,
  ShadowEffect,
  SolidPaint,
  BlurEffect,
  NoiseEffect,
  TextureEffect,
  GlassEffect,
  PatternPaint,
  ShaderPaint,
} from './schema';

export const DEFAULT_PAGE_BACKGROUND: RGB = { r: 0.118, g: 0.118, b: 0.118 };
export const DEFAULT_SHAPE_FILL: RGB = { r: 0.851, g: 0.851, b: 0.851 };
export const WHITE: RGB = { r: 1, g: 1, b: 1 };
export const BLACK: RGB = { r: 0, g: 0, b: 0 };

export const TYPE_LABELS: Record<LayerType, string> = {
  FRAME: 'Frame',
  GROUP: 'Group',
  RECTANGLE: 'Rectangle',
  ELLIPSE: 'Ellipse',
  LINE: 'Line',
  POLYGON: 'Polygon',
  STAR: 'Star',
  TEXT: 'Text',
  VECTOR: 'Vector',
  BOOLEAN_OPERATION: 'Boolean',
  SLICE: 'Slice',
};

/** What a frame has for Auto Layout while it has none: the settings one starts from when it is switched on. */
export const NO_AUTO_LAYOUT = {
  layoutMode: 'NONE',
  layoutWrap: 'NO_WRAP',
  primaryAxisAlignItems: 'MIN',
  counterAxisAlignItems: 'MIN',
  counterAxisAlignContent: 'AUTO',
  itemSpacing: 0,
  counterAxisSpacing: 0,
  paddingLeft: 0,
  paddingRight: 0,
  paddingTop: 0,
  paddingBottom: 0,
  itemsReversed: false,
} as const satisfies Partial<FrameNode>;

/** The family new text is set in: the font that ships with the application, so that it looks the same on every machine. */
export const DEFAULT_FONT_FAMILY = 'Inter';
export const DEFAULT_FONT_SIZE = 16;

export function solidPaint(color: RGB, opacity = 1): SolidPaint {
  return { type: 'SOLID', color: { ...color }, opacity, visible: true };
}

/** The two handles of a gradient at an angle through the middle of the box. 0° runs left to right, 90° top to bottom. */
export function gradientHandles(angle: number): Pick<GradientPaint, 'from' | 'to'> {
  const r = (angle * Math.PI) / 180;
  const dx = Math.cos(r) / 2;
  const dy = Math.sin(r) / 2;
  const tidy = (v: number): number => Math.round(v * 1e6) / 1e6;
  return { from: { x: tidy(0.5 - dx), y: tidy(0.5 - dy) }, to: { x: tidy(0.5 + dx), y: tidy(0.5 + dy) } };
}

/** The angle of a gradient's handles, in degrees, 0..360. */
export function gradientAngle(paint: Pick<GradientPaint, 'from' | 'to'>): number {
  const angle = (Math.atan2(paint.to.y - paint.from.y, paint.to.x - paint.from.x) * 180) / Math.PI;
  return Math.round(((angle % 360) + 360) % 360 * 100) / 100;
}

/** A two-stop gradient. Linear gradients span the box; the others start at its centre. */
export function gradientPaint(type: GradientType, start: RGB, end: RGB, angle = type === 'GRADIENT_LINEAR' ? 90 : 0): GradientPaint {
  const handles =
    type === 'GRADIENT_LINEAR'
      ? gradientHandles(angle)
      : { from: { x: 0.5, y: 0.5 }, to: { x: 0.5 + Math.cos((angle * Math.PI) / 180) / 2, y: 0.5 + Math.sin((angle * Math.PI) / 180) / 2 } };
  return {
    type,
    stops: [
      { position: 0, color: { ...start }, opacity: 1 },
      { position: 1, color: { ...end }, opacity: 1 },
    ],
    ...handles,
    opacity: 1,
    visible: true,
  };
}

/** One colour that stands for a paint, for swatches and text carets: the solid colour or the first stop. */
export function paintColor(paint: Paint): RGB {
  if (paint.type === 'SOLID') return paint.color;
  if (paint.type === 'IMAGE' || paint.type === 'PATTERN') return DEFAULT_SHAPE_FILL;
  if (paint.type === 'SHADER') return paint.colors[0] ?? BLACK;
  return paint.stops[0]?.color ?? BLACK;
}

/** A fill that repeats a layer of the file, in a grid, each tile the layer's own size. */
export function patternPaint(sourceNodeId: NodeId): PatternPaint {
  return {
    type: 'PATTERN',
    sourceNodeId,
    tileType: 'RECTANGULAR',
    scalingFactor: 1,
    spacing: { x: 0, y: 0 },
    horizontalAlignment: 'START',
    opacity: 1,
    visible: true,
  };
}

/** The colours a new shader fill starts with: a deep blue, Evora's blue, a teal and a light pink. */
export const DEFAULT_SHADER_COLORS: readonly RGB[] = [
  { r: 0.05, g: 0.09, b: 0.23 },
  { r: 0.05, g: 0.6, b: 1 },
  { r: 0.29, g: 0.85, b: 0.75 },
  { r: 0.98, g: 0.78, b: 0.9 },
];

/** A shader fill: the mesh gradient, standing still. */
export function shaderPaint(preset: ShaderPaint['preset'] = 'MESH_GRADIENT'): ShaderPaint {
  return {
    type: 'SHADER',
    preset,
    colors: DEFAULT_SHADER_COLORS.map((color) => ({ ...color })),
    scale: 1,
    seed: 0,
    time: 0,
    animated: false,
    speed: 1,
    code: '',
    opacity: 1,
    visible: true,
  };
}

/** An image fill that covers the layer and shows the whole image when cropping is switched on. */
export function imagePaint(imageHash: string): ImagePaint {
  return {
    type: 'IMAGE',
    imageHash,
    scaleMode: 'FILL',
    crop: { x: 0, y: 0, width: 1, height: 1 },
    tileScale: 1,
    exposure: 0,
    contrast: 0,
    saturation: 0,
    flipX: false,
    flipY: false,
    opacity: 1,
    visible: true,
  };
}

/** A new layout grid of the given kind, in the customary translucent red. */
export function layoutGrid(pattern: LayoutGridPattern = 'GRID'): LayoutGrid {
  return {
    pattern,
    size: 10,
    count: pattern === 'ROWS' ? 4 : 5,
    gutter: 20,
    offset: 0,
    alignment: 'STRETCH',
    sectionSize: 100,
    color: { r: 1, g: 0, b: 0 },
    opacity: 0.1,
    visible: true,
  };
}

export function dropShadow(): ShadowEffect {
  return { type: 'DROP_SHADOW', color: { ...BLACK }, opacity: 0.25, offsetX: 0, offsetY: 4, blur: 8, spread: 0, visible: true };
}

/** An even blur of the layer or of what is behind it. */
export function blurEffect(type: BlurEffect['type'], radius = 4): BlurEffect {
  return { type, radius, blurType: 'NORMAL', startRadius: 0, startOffset: { x: 0.5, y: 0 }, endOffset: { x: 0.5, y: 1 }, visible: true };
}

/** A blur that grows from none at the top of the layer to `radius` at its bottom. */
export function progressiveBlur(type: BlurEffect['type'], radius = 16): BlurEffect {
  return { ...blurEffect(type, radius), blurType: 'PROGRESSIVE' };
}

/** Fine black grain over a quarter of what the layer paints. */
export function noiseEffect(): NoiseEffect {
  return {
    type: 'NOISE',
    noiseType: 'MONOTONE',
    color: { ...BLACK },
    opacity: 0.25,
    secondaryColor: { r: 1, g: 1, b: 1 },
    secondaryOpacity: 0.25,
    noiseSize: 1,
    density: 0.5,
    blendMode: 'NORMAL',
    visible: true,
  };
}

/** Edges roughened by a few units, kept inside the layer. */
export function textureEffect(): TextureEffect {
  return { type: 'TEXTURE', noiseSize: 2, radius: 4, clipToShape: true, visible: true };
}

/** A pane of glass with a soft frost, a clear bend at the edge and a light from the top left. */
export function glassEffect(): GlassEffect {
  return { type: 'GLASS', lightIntensity: 0.5, lightAngle: -45, refraction: 0.6, depth: 20, dispersion: 0.25, radius: 4, visible: true };
}

export function createPage(name: string, order: string, kind: FileKind = 'DESIGN'): PageNode {
  return {
    id: createId(),
    type: 'PAGE',
    name,
    parentId: null,
    order,
    backgroundColor: { ...DEFAULT_PAGE_BACKGROUND },
    guides: [],
    variableModes: {},
    library: null,
    flows: [],
    prototypeDevice: 'NONE',
    exportSettings: [],
    ...pageKindProps(kind),
  };
}

/** A new document with one page: empty, or with what a file of its kind starts with. */
export function createDocument(name?: string, kind: FileKind = 'DESIGN'): Document {
  const page = createPage('Page 1', freshKeys(1)[0] as string, kind);
  const { fileName, starter } = FILE_KINDS[kind];
  const nodes: Record<NodeId, DesignNode> = { [page.id]: page };
  for (const layer of starter?.(page) ?? []) nodes[layer.id] = layer;
  return { id: createId(), name: name ?? fileName, nodes, assets: {}, styles: {}, variables: {}, variableCollections: {}, publication: null };
}

/**
 * Builds a layer with the defaults for its type. `parentId` and `order` must
 * be supplied by the caller, which knows where the layer goes in the tree.
 */
export function createLayer(
  type: LayerType,
  parentId: NodeId,
  order: string,
  props: LayerPatch = {},
): LayerNode {
  const base = {
    id: createId(),
    name: TYPE_LABELS[type],
    parentId,
    order,
    visible: true,
    locked: false,
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    rotation: 0,
    opacity: 1,
    fills: [solidPaint(DEFAULT_SHAPE_FILL)],
    strokes: [] as SolidPaint[],
    strokeWeight: 1,
    strokeAlign: 'INSIDE' as const,
    strokeCap: 'NONE' as const,
    strokeJoin: 'MITER' as const,
    dashPattern: [] as number[],
    effects: [] as LayerNode['effects'],
    blendMode: 'NORMAL' as const,
    constraints: { horizontal: 'MIN' as const, vertical: 'MIN' as const },
    isMask: false,
    layoutSizingHorizontal: 'FIXED' as LayoutSizing,
    layoutSizingVertical: 'FIXED' as LayoutSizing,
    layoutPositioning: 'AUTO' as const,
    minWidth: null,
    maxWidth: null,
    minHeight: null,
    maxHeight: null,
    sourceId: null,
    propRefs: {},
    styleRefs: {},
    boundVariables: {},
    variableModes: {},
    strokeSides: null,
    reactions: [] as LayerNode['reactions'],
    scrollBehavior: 'SCROLLS' as const,
    exportSettings: [] as LayerNode['exportSettings'],
    devStatus: 'NONE' as const,
    annotations: [] as LayerNode['annotations'],
    devResources: [] as LayerNode['devResources'],
    codeConnect: null,
  };
  let node: LayerNode;
  switch (type) {
    case 'FRAME':
      node = { ...base, type, fills: [solidPaint(WHITE)], clipsContent: true, overflow: 'NONE', overlayPosition: 'CENTER', overlayCloseOutside: true, overlayBackground: null, cornerRadius: 0, cornerRadii: null, layoutGrids: [], guides: [], kind: 'FRAME', description: '', componentId: null, overrides: {}, componentProps: [], variantProps: {}, propValues: {}, widget: null, ...NO_AUTO_LAYOUT };
      break;
    case 'GROUP':
      node = { ...base, type, fills: [] };
      break;
    case 'RECTANGLE':
      node = { ...base, type, cornerRadius: 0, cornerRadii: null };
      break;
    case 'ELLIPSE':
      node = { ...base, type, arcStart: 0, arcSweep: 360, arcRatio: 0 };
      break;
    case 'LINE':
      node = {
        ...base,
        type,
        height: 0,
        fills: [],
        strokes: [solidPaint(BLACK)],
        strokeAlign: 'CENTER',
        startArrow: 'NONE',
        endArrow: 'NONE',
      };
      break;
    case 'POLYGON':
      node = { ...base, type, pointCount: 3 };
      break;
    case 'STAR':
      node = { ...base, type, pointCount: 5, innerRadius: 0.382 };
      break;
    case 'TEXT':
      node = {
        ...base,
        type,
        width: 1,
        height: Math.round(DEFAULT_FONT_SIZE * 1.2),
        fills: [solidPaint(BLACK)],
        characters: '',
        fontFamily: DEFAULT_FONT_FAMILY,
        fontSize: DEFAULT_FONT_SIZE,
        fontWeight: 400,
        italic: false,
        lineHeight: null,
        letterSpacing: 0,
        textAlign: 'LEFT',
        verticalAlign: 'TOP',
        textAutoResize: 'WIDTH_AND_HEIGHT',
        textDecoration: 'NONE',
        flipX: false,
        flipY: false,
        listType: 'NONE',
        paragraphSpacing: 0,
        styleRanges: [],
        textCase: 'ORIGINAL',
      };
      break;
    case 'VECTOR':
      // A new path is an outline: a hairline stroke and no fill.
      node = {
        ...base,
        type,
        width: 0,
        height: 0,
        fills: [],
        strokes: [solidPaint(BLACK)],
        strokeAlign: 'CENTER',
        network: { vertices: [], segments: [] },
        windingRule: 'NONZERO',
        startArrow: 'NONE',
        endArrow: 'NONE',
      };
      break;
    case 'BOOLEAN_OPERATION':
      node = { ...base, type, operation: 'UNION', network: { vertices: [], segments: [] } };
      break;
    case 'SLICE':
      // A slice paints nothing; it is there to be exported, so it starts with one PNG setting.
      node = { ...base, type, fills: [], strokes: [], exportSettings: [{ format: 'PNG', constraint: { type: 'SCALE', value: 1 }, suffix: '', background: false, quality: 0.9, svgIds: false, pdfContent: 'VECTOR', pdfText: 'TEXT' }] };
      break;
  }
  const made = { ...node, ...props } as LayerNode;
  // Text says how it is sized in its own setting; its layout sizing follows that.
  return made.type === 'TEXT' ? { ...made, ...textLayoutSizing(made) } : made;
}

/**
 * The layout sizing a text layer has: it hugs in the directions its own
 * sizing mode fits to the text, and in the others keeps what it was given
 * (fixed, or filling the Auto Layout frame it is in).
 */
export function textLayoutSizing(
  node: Pick<TextNode, 'textAutoResize' | 'layoutSizingHorizontal' | 'layoutSizingVertical'>,
): { layoutSizingHorizontal: LayoutSizing; layoutSizingVertical: LayoutSizing } {
  const given = (sizing: LayoutSizing): LayoutSizing => (sizing === 'FILL' ? 'FILL' : 'FIXED');
  return {
    layoutSizingHorizontal: node.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'HUG' : given(node.layoutSizingHorizontal),
    layoutSizingVertical: node.textAutoResize === 'NONE' ? given(node.layoutSizingVertical) : 'HUG',
  };
}

/** "Rectangle 3": the type label followed by the next unused number in the document. */
export function nextLayerName(doc: Document, type: LayerType): string {
  const label = TYPE_LABELS[type];
  const pattern = new RegExp(`^${label} (\\d+)$`);
  let max = 0;
  for (const id in doc.nodes) {
    const match = pattern.exec((doc.nodes[id] as { name: string }).name);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `${label} ${max + 1}`;
}

export function nextPageName(doc: Document): string {
  let max = 0;
  for (const id in doc.nodes) {
    const node = doc.nodes[id];
    if (node?.type !== 'PAGE') continue;
    const match = /^Page (\d+)$/.exec(node.name);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `Page ${max + 1}`;
}
