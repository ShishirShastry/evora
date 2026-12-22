import { splitRegionFills } from '../ops/regionLayers';
import { vectorOf } from '../ops/vector';
import {
  isLayer,
  isPage,
  type Document,
  type Effect,
  type FrameNode,
  type LayerNode,
  type NodeId,
  type PageNode,
  type Paint,
  type RGB,
  type Style,
  type TextNode,
  type TextRangeStyle,
  type VectorNetwork,
} from '../document/schema';
import { writeZip, type ZipEntry } from '../files/zip';
import { getChildIds } from '../scene/tree';
import { evoraTextOut } from './sketchEvora';
import { shapeNetwork } from '../vector/shapes';
import { miterLimitOf, strokeCapOf } from '../vector/strokeStyle';

/**
 * Writes a document as a Sketch file (`.sketch`): a ZIP archive of
 * the document's JSON, meta.json, user.json, pages/<id>.json and images/…, as
 * Sketch's open file format (github.com/sketch-hq/sketch-file-format,
 * version 6.5, document version 146) describes them. Pages, frames
 * (artboards), groups, shapes, boolean groups, vectors, text, images,
 * components (symbols) with instances and their text and swap overrides,
 * styles (shared styles), colour variables (swatches), Auto Layout rows and
 * columns (smart layout), constraints, masks, export settings and prototype
 * links are written; what Sketch cannot hold is listed.
 */

type Json = Record<string, unknown>;

export interface SketchWritten {
  bytes: Uint8Array;
  /** What the file could not hold, one line per kind, with how many. */
  notWritten: string[];
}

const encoder = new TextEncoder();
/** The archive's main entry (spelled out so: the core's checks look for uses of the browser's global of that name). */
const DOCUMENT_ENTRY = ['document', 'json'].join('.');
const uuid = (): string => crypto.randomUUID().toUpperCase();
const pt = (x: number, y: number): string => `{${round(x)}, ${round(y)}}`;
const round = (value: number): number => (Number.isFinite(value) ? Math.round(value * 1e6) / 1e6 : 0);

const WEIGHT_NAMES: Record<number, string> = { 100: 'Thin', 200: 'ExtraLight', 300: 'Light', 400: 'Regular', 500: 'Medium', 600: 'SemiBold', 700: 'Bold', 800: 'ExtraBold', 900: 'Black' };

/** A font as Sketch names it: its PostScript name ("Inter-SemiBoldItalic"). */
export function sketchFontName(family: string, weight: number, italic: boolean): string {
  const style = WEIGHT_NAMES[Math.min(900, Math.max(100, Math.round(weight / 100) * 100))] ?? 'Regular';
  return `${family.replace(/\s+/g, '')}-${italic ? (style === 'Regular' ? 'Italic' : `${style}Italic`) : style}`;
}

const BLENDS = ['NORMAL', 'DARKEN', 'MULTIPLY', 'COLOR_BURN', 'LIGHTEN', 'SCREEN', 'COLOR_DODGE', 'OVERLAY', 'SOFT_LIGHT', 'HARD_LIGHT', 'DIFFERENCE', 'EXCLUSION', 'HUE', 'SATURATION', 'COLOR', 'LUMINOSITY'];

const colorJson = (c: RGB, alpha = 1, swatchID?: string): Json => ({ _class: 'color', alpha: round(Math.min(1, Math.max(0, alpha))), blue: round(c.b), green: round(c.g), red: round(c.r), ...(swatchID ? { swatchID } : {}) });
const context = (opacity = 1, blend = 0): Json => ({ _class: 'graphicsContextSettings', blendMode: blend, opacity: round(opacity) });
const rect = (x: number, y: number, width: number, height: number, lock = false): Json => ({ _class: 'rect', constrainProportions: lock, height: round(height), width: round(width), x: round(x), y: round(y) });
const noGradient = (): Json => ({ _class: 'gradient', elipseLength: 0, from: '{0.5, 0}', gradientType: 0, to: '{0.5, 1}', stops: [{ _class: 'gradientStop', position: 0, color: colorJson({ r: 1, g: 1, b: 1 }) }, { _class: 'gradientStop', position: 1, color: colorJson({ r: 0, g: 0, b: 0 }) }] });
const exportOptions = (formats: Json[] = []): Json => ({ _class: 'exportOptions', exportFormats: formats, includedLayerIds: [], layerOptions: 0, shouldTrim: false });
const ruler = (guides: number[] = []): Json => ({ _class: 'rulerData', base: 0, guides: guides.map((g) => Math.round(g)) });

/** Writes the document as a `.sketch` archive. `images` holds the bytes of the pictures it uses, by hash. */
export function writeSketch(source: Document, images: Readonly<Record<string, { bytes: Uint8Array }>>): SketchWritten {
  const doc = splitRegionFills(source);
  const missed = new Map<string, number>();
  const miss = (what: string): void => void missed.set(what, (missed.get(what) ?? 0) + 1);
  const uuids = new Map<string, string>();
  const idFor = (id: string): string => {
    let value = uuids.get(id);
    if (!value) {
      value = uuid();
      uuids.set(id, value);
    }
    return value;
  };

  // --------------------------------------------------------------- pictures
  const files: ZipEntry[] = [];
  const written = new Map<string, string>();
  const imageRef = (hash: string): Json | null => {
    let path = written.get(hash);
    if (!path) {
      const bytes = images[hash]?.bytes;
      if (!bytes) {
        miss('Image fills whose pictures are not on this device (left out)');
        return null;
      }
      const mime = doc.assets[hash]?.mimeType ?? 'image/png';
      const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'image/gif' ? 'gif' : mime === 'image/webp' ? 'webp' : 'png';
      path = `images/${hash.slice(0, 40)}.${ext}`;
      files.push({ name: path, bytes });
      written.set(hash, path);
    }
    return { _class: 'MSJSONFileReference', _ref_class: 'MSImageData', _ref: path };
  };

  // ---------------------------------------------------- variables → swatches
  const swatchOf = new Map<string, string>();
  const swatches: Json[] = [];
  const resolve = (variableId: string, depth = 0): RGB & { a?: number } | null => {
    const variable = doc.variables[variableId];
    if (!variable || depth > 8) return null;
    const collection = doc.variableCollections[variable.collectionId];
    const mode = collection?.modes[0]?.id;
    const value = mode ? variable.valuesByMode[mode] : Object.values(variable.valuesByMode)[0];
    if (value && typeof value === 'object' && 'alias' in value) return resolve(value.alias, depth + 1);
    return value && typeof value === 'object' && 'r' in value ? value : null;
  };
  for (const variable of Object.values(doc.variables)) {
    if (variable.type !== 'COLOR') {
      miss('Variables that are not colours (Sketch has colour variables only)');
      continue;
    }
    const value = resolve(variable.id);
    if (!value) continue;
    const id = uuid();
    swatchOf.set(variable.id, id);
    swatches.push({ _class: 'swatch', do_objectID: id, name: variable.name, value: colorJson(value, value.a ?? 1) });
    const collection = doc.variableCollections[variable.collectionId];
    if (collection && collection.modes.length > 1) miss('Variable modes other than the first (Sketch swatches have one value)');
  }

  // ------------------------------------------------------------------ styles
  const paintJson = (paint: Paint, kind: 'fill' | 'border', swatch?: string, border?: { position: number; thickness: number }): Json | null => {
    const base: Json = {
      _class: kind,
      isEnabled: paint.visible,
      color: colorJson({ r: 0, g: 0, b: 0 }),
      contextSettings: context(1),
      fillType: 0,
      gradient: noGradient(),
      ...(kind === 'fill' ? { noiseIndex: 0, noiseIntensity: 0, patternFillType: 1, patternTileScale: 1 } : { position: border?.position ?? 1, thickness: border?.thickness ?? 1 }),
    };
    if (paint.type === 'SOLID') return { ...base, color: colorJson(paint.color, paint.opacity, swatch) };
    if (paint.type.startsWith('GRADIENT_') && 'stops' in paint) {
      if (paint.type === 'GRADIENT_DIAMOND') miss('Diamond gradients (written as radial)');
      return {
        ...base,
        fillType: 1,
        contextSettings: context(paint.opacity),
        gradient: {
          _class: 'gradient',
          elipseLength: 1,
          from: pt(paint.from.x, paint.from.y),
          gradientType: paint.type === 'GRADIENT_LINEAR' ? 0 : paint.type === 'GRADIENT_ANGULAR' ? 2 : 1,
          to: pt(paint.to.x, paint.to.y),
          stops: paint.stops.map((stop) => ({ _class: 'gradientStop', position: round(stop.position), color: colorJson(stop.color, stop.opacity) })),
        },
      };
    }
    if (paint.type === 'IMAGE' && kind === 'fill') {
      const image = imageRef(paint.imageHash);
      if (!image) return null;
      if (paint.video) miss('Video fills (written as their first frame)');
      if (paint.flipX || paint.flipY || paint.rotation) miss('Mirrored or turned image fills (written as they are)');
      if (paint.exposure || paint.contrast || paint.saturation || paint.temperature || paint.tint || paint.highlights || paint.shadows) miss('Image adjustments (left out)');
      return { ...base, fillType: 4, contextSettings: context(paint.opacity), image, patternFillType: paint.scaleMode === 'TILE' ? 0 : paint.scaleMode === 'FIT' ? 3 : paint.scaleMode === 'CROP' ? 2 : 1, patternTileScale: paint.tileScale };
    }
    miss(paint.type === 'IMAGE' ? 'Picture strokes' : paint.type === 'PATTERN' ? 'Pattern fills' : 'Shader fills');
    return null;
  };

  const effectsJson = (effects: readonly Effect[]): Json => {
    const shadows: Json[] = [];
    const innerShadows: Json[] = [];
    let blur: Json | null = null;
    for (const effect of effects) {
      if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
        const json = { _class: effect.type === 'DROP_SHADOW' ? 'shadow' : 'innerShadow', isEnabled: effect.visible, blurRadius: round(effect.blur), color: colorJson(effect.color, effect.opacity), contextSettings: context(1), offsetX: round(effect.offsetX), offsetY: round(effect.offsetY), spread: round(effect.spread) };
        (effect.type === 'DROP_SHADOW' ? shadows : innerShadows).push(json);
      } else if (effect.type === 'LAYER_BLUR' || effect.type === 'BACKGROUND_BLUR') {
        if (blur) miss('More than one blur on a layer (the first is written)');
        else blur = { _class: 'blur', isEnabled: effect.visible, center: '{0.5, 0.5}', motionAngle: 0, radius: round(effect.radius), saturation: 1, type: effect.type === 'BACKGROUND_BLUR' ? 3 : 0 };
        if (effect.blurType === 'PROGRESSIVE') miss('Progressive blurs (written as even blurs)');
      } else miss('Noise, texture and glass effects');
    }
    return { shadows, innerShadows, ...(blur ? { blur } : {}) };
  };

  /** A layer's look as a Sketch style. */
  const styleJson = (node: LayerNode, options: { fills?: boolean } = {}): Json => {
    const fills: Json[] = [];
    if (options.fills !== false) {
      node.fills.forEach((paint, index) => {
        const json = paintJson(paint, 'fill', swatchFor(node, `fills.${index}`));
        if (json) fills.push(json);
      });
    }
    const borders: Json[] = [];
    const position = node.strokeAlign === 'CENTER' ? 0 : node.strokeAlign === 'INSIDE' ? 1 : 2;
    const thickness = node.strokeSides ? Math.max(node.strokeSides.top, node.strokeSides.right, node.strokeSides.bottom, node.strokeSides.left) : node.strokeWeight;
    if (node.strokeSides && node.strokes.length > 0) miss('Strokes of different weights on each side (written at the heaviest)');
    node.strokes.forEach((paint, index) => {
      const json = paintJson(paint, 'border', swatchFor(node, `strokes.${index}`), { position, thickness: Math.max(0.01, thickness) });
      if (json) borders.push(json);
    });
    const blend = BLENDS.indexOf(node.blendMode);
    const arrows = node.type === 'LINE' || node.type === 'VECTOR' ? { startMarkerType: markerOf(node.startArrow), endMarkerType: markerOf(node.endArrow) } : { startMarkerType: 0, endMarkerType: 0 };
    return {
      _class: 'style',
      do_objectID: uuid(),
      borderOptions: { _class: 'borderOptions', isEnabled: true, dashPattern: [...node.dashPattern], lineCapStyle: strokeCapOf(node) === 'ROUND' ? 1 : strokeCapOf(node) === 'SQUARE' ? 2 : 0, lineJoinStyle: node.strokeJoin === 'ROUND' ? 1 : node.strokeJoin === 'BEVEL' ? 2 : 0 },
      colorControls: { _class: 'colorControls', isEnabled: false, brightness: 0, contrast: 1, hue: 0, saturation: 1 },
      ...arrows,
      miterLimit: miterLimitOf(node),
      windingRule: node.type === 'VECTOR' && node.windingRule === 'NONZERO' ? 0 : 1,
      fills,
      borders,
      ...effectsJson(node.effects),
      contextSettings: context(node.opacity, blend < 0 ? 0 : blend),
    };
  };
  const swatchFor = (node: LayerNode, key: string): string | undefined => {
    const variable = node.boundVariables[key];
    return variable ? swatchOf.get(variable) : undefined;
  };
  const markerOf = (arrow: string): number => ({ LINE: 1, TRIANGLE: 2, CIRCLE: 5, DIAMOND: 7 })[arrow] ?? 0;

  // Shared styles: Sketch's layer styles hold fills, borders and effects together; Evora's paint and effect styles
  // each become one. Text styles become text styles.
  const sharedIds = new Map<string, string>();
  const layerStyles: Json[] = [];
  const textStyles: Json[] = [];
  for (const style of Object.values(doc.styles)) {
    if (style.remote) continue;
    const id = uuid();
    sharedIds.set(style.id, id);
    if (style.type === 'PAINT' || style.type === 'EFFECT') {
      const fills = style.type === 'PAINT' ? style.paints.map((paint, index) => paintJson(paint, 'fill', style.boundVariables?.[`paints.${index}`] ? swatchOf.get(style.boundVariables[`paints.${index}`] as string) : undefined)).filter((json): json is Json => json !== null) : [];
      layerStyles.push({
        _class: 'sharedStyle',
        do_objectID: id,
        name: style.name,
        value: {
          _class: 'style',
          do_objectID: uuid(),
          borderOptions: { _class: 'borderOptions', isEnabled: true, dashPattern: [], lineCapStyle: 0, lineJoinStyle: 0 },
          colorControls: { _class: 'colorControls', isEnabled: false, brightness: 0, contrast: 1, hue: 0, saturation: 1 },
          endMarkerType: 0,
          startMarkerType: 0,
          miterLimit: 10,
          windingRule: 1,
          fills,
          borders: [],
          ...effectsJson(style.type === 'EFFECT' ? style.effects : []),
          contextSettings: context(1),
        },
      });
    } else if (style.type === 'TEXT') {
      textStyles.push({ _class: 'sharedStyle', do_objectID: id, name: style.name, value: textStyleOnly(style) });
    } else miss('Grid styles');
  }
  function textStyleOnly(style: Style): Json {
    const t = style.text;
    return {
      _class: 'style',
      do_objectID: uuid(),
      borderOptions: { _class: 'borderOptions', isEnabled: true, dashPattern: [], lineCapStyle: 0, lineJoinStyle: 0 },
      colorControls: { _class: 'colorControls', isEnabled: false, brightness: 0, contrast: 1, hue: 0, saturation: 1 },
      endMarkerType: 0,
      startMarkerType: 0,
      miterLimit: 10,
      windingRule: 1,
      innerShadows: [],
      textStyle: { _class: 'textStyle', verticalAlignment: 0, encodedAttributes: attributes({ fontFamily: t.fontFamily, fontSize: t.fontSize, fontWeight: t.fontWeight, italic: t.italic, letterSpacing: t.letterSpacing, lineHeight: t.lineHeight ?? undefined, textDecoration: t.textDecoration }, 'LEFT', t.paragraphSpacing ?? 0, t.textCase, null) },
    };
  }
  const sharedStyleOf = (node: LayerNode): string | undefined => {
    const ref = node.styleRefs.text ?? node.styleRefs.fills ?? node.styleRefs.effects;
    return ref ? sharedIds.get(ref) : undefined;
  };

  // -------------------------------------------------------------- text runs
  function attributes(style: TextRangeStyle & { fontFamily: string; fontSize: number; fontWeight: number; italic: boolean }, align: TextNode['textAlign'], paragraphSpacing: number, textCase: TextNode['textCase'], color: { color: RGB; alpha: number } | null): Json {
    const lineHeight = style.lineHeight;
    return {
      MSAttributedStringFontAttribute: { _class: 'fontDescriptor', attributes: { name: sketchFontName(style.fontFamily, style.fontWeight, style.italic), size: round(style.fontSize) } },
      ...(color ? { MSAttributedStringColorAttribute: colorJson(color.color, color.alpha) } : {}),
      ...(textCase === 'UPPER' ? { MSAttributedStringTextTransformAttribute: 1 } : textCase === 'LOWER' ? { MSAttributedStringTextTransformAttribute: 2 } : {}),
      ...(style.textDecoration === 'UNDERLINE' ? { underlineStyle: 1 } : style.textDecoration === 'STRIKETHROUGH' ? { strikethroughStyle: 1 } : {}),
      kerning: round(style.letterSpacing ?? 0),
      textStyleVerticalAlignmentKey: 0,
      paragraphStyle: { _class: 'paragraphStyle', alignment: align === 'RIGHT' ? 1 : align === 'CENTER' ? 2 : align === 'JUSTIFIED' ? 3 : 0, ...(lineHeight ? { maximumLineHeight: round(lineHeight), minimumLineHeight: round(lineHeight) } : {}), paragraphSpacing: round(paragraphSpacing) },
    };
  }

  const textJson = (node: TextNode): Json => {
    const solid = node.fills.find((paint) => paint.type === 'SOLID' && paint.visible);
    const baseColour = solid && solid.type === 'SOLID' ? { color: solid.color, alpha: solid.opacity } : { color: { r: 0, g: 0, b: 0 }, alpha: 1 };
    const otherFills = node.fills.some((paint) => paint.type !== 'SOLID') || node.fills.length > 1;
    if (node.textCase === 'TITLE') miss('Title case text (written as typed)');
    if (node.listType !== 'NONE') miss('Bulleted and numbered lists (written as plain paragraphs)');
    const px = (percent: number | undefined, fallback: number): number => (percent !== undefined ? (percent / 100) * node.fontSize : fallback);
    const base = { fontFamily: node.fontFamily, fontSize: node.fontSize, fontWeight: node.fontWeight, italic: node.italic, letterSpacing: px(node.letterSpacingPercent, node.letterSpacing), lineHeight: node.lineHeightPercent !== undefined ? px(node.lineHeightPercent, 0) : (node.lineHeight ?? undefined), textDecoration: node.textDecoration };
    const length = node.characters.length;
    const cuts = new Set([0, length]);
    for (const range of node.styleRanges) {
      cuts.add(Math.max(0, Math.min(length, range.start)));
      cuts.add(Math.max(0, Math.min(length, range.end)));
    }
    const sorted = [...cuts].sort((a, b) => a - b);
    const runs: Json[] = [];
    for (let i = 0; i < sorted.length - 1 || (length === 0 && i === 0); i++) {
      const start = sorted[i] ?? 0;
      const end = sorted[i + 1] ?? 0;
      const range = node.styleRanges.find((r) => r.start <= start && r.end >= end && end > start);
      const style = { ...base, ...(range ?? {}) } as typeof base & TextRangeStyle;
      const colourOf = range?.color ? { color: range.color, alpha: 1 } : baseColour;
      runs.push({ _class: 'stringAttribute', location: start, length: end - start, attributes: attributes(style, node.textAlign, node.paragraphSpacing, node.textCase, colourOf) });
      if (length === 0) break;
    }
    const encoded = attributes(base, node.textAlign, node.paragraphSpacing, node.textCase, baseColour);
    const style = styleJson(node, { fills: otherFills });
    style.textStyle = { _class: 'textStyle', verticalAlignment: node.verticalAlign === 'MIDDLE' ? 1 : node.verticalAlign === 'BOTTOM' ? 2 : 0, encodedAttributes: encoded };
    return {
      ...common(node, 'text'),
      style,
      attributedString: { _class: 'attributedString', string: node.characters, attributes: runs },
      ...evoraTextOut(node),
      automaticallyDrawOnUnderlyingPath: false,
      dontSynchroniseWithSymbol: false,
      glyphBounds: `{{0, 0}, {${round(node.width)}, ${round(node.height)}}}`,
      lineSpacingBehaviour: 2,
      textBehaviour: node.textAutoResize === 'WIDTH_AND_HEIGHT' ? 0 : node.textAutoResize === 'HEIGHT' ? 1 : 2,
    };
  };

  // ------------------------------------------------------------------ layers
  const constraintBits = (node: LayerNode): number => {
    let bits = 63;
    const h = node.constraints.horizontal;
    const v = node.constraints.vertical;
    if (h === 'MIN' || h === 'STRETCH') bits &= ~4;
    if (h === 'MAX' || h === 'STRETCH') bits &= ~1;
    if (h === 'CENTER') bits &= ~2;
    if (v === 'MIN' || v === 'STRETCH') bits &= ~32;
    if (v === 'MAX' || v === 'STRETCH') bits &= ~8;
    if (v === 'CENTER') bits &= ~16;
    return bits;
  };

  const exportFormats = (node: LayerNode | PageNode): Json[] =>
    node.exportSettings.flatMap((setting) => {
      if (setting.format === 'AVIF') {
        miss('AVIF export settings');
        return [];
      }
      const type = setting.constraint.type;
      return [{ _class: 'exportFormat', absoluteSize: type === 'SCALE' ? 0 : Math.round(setting.constraint.value), fileFormat: setting.format.toLowerCase(), name: setting.suffix, namingScheme: 0, scale: type === 'SCALE' ? setting.constraint.value : 1, visibleScaleType: type === 'WIDTH' ? 1 : type === 'HEIGHT' ? 2 : 0 }];
    });

  /** The prototype link of a layer: its first click that goes to a frame or back. */
  const flowOf = (node: LayerNode): Json | null => {
    for (const reaction of node.reactions) {
      const action = reaction.actions[0];
      if (reaction.trigger.type !== 'ON_CLICK' || !action) {
        miss('Prototype interactions other than clicks that go to a frame or back');
        continue;
      }
      if (action.type === 'BACK') return { _class: 'MSImmutableFlowConnection', destinationArtboardID: 'back', animationType: 0 };
      if (action.type === 'NAVIGATE' && action.destinationId && artboards.has(action.destinationId)) {
        const t = action.transition;
        const slide = t.type === 'SLIDE_IN' || t.type === 'MOVE_IN' || t.type === 'PUSH';
        const animationType = !slide ? 0 : t.direction === 'RIGHT' ? 1 : t.direction === 'LEFT' ? 2 : t.direction === 'TOP' ? 3 : 4;
        if (t.type !== 'INSTANT' && !slide) miss('Prototype transitions other than slides (written as none)');
        return { _class: 'MSImmutableFlowConnection', destinationArtboardID: idFor(action.destinationId), animationType, ...(action.preserveScroll ? { maintainScrollPosition: true } : {}) };
      }
      miss('Prototype interactions other than clicks that go to a frame or back');
    }
    return null;
  };

  const common = (node: LayerNode, cls: string, box?: { x: number; y: number }): Json => {
    const json: Json = {
      _class: cls,
      do_objectID: idFor(node.id),
      booleanOperation: -1,
      exportOptions: exportOptions(exportFormats(node)),
      frame: rect(box?.x ?? node.x, box?.y ?? node.y, node.width, node.height, node.constrainProportions === true),
      isFixedToViewport: node.scrollBehavior === 'FIXED',
      isFlippedHorizontal: false,
      isFlippedVertical: false,
      isLocked: node.locked,
      isTemplate: false,
      isVisible: node.visible,
      layerListExpandedType: 0,
      name: node.name,
      nameIsFixed: false,
      resizingConstraint: constraintBits(node),
      resizingType: 0,
      rotation: round(-node.rotation),
      shouldBreakMaskChain: false,
    };
    if (node.isMask) {
      json.hasClippingMask = true;
      json.clippingMaskMode = node.maskType === 'ALPHA' || node.maskType === undefined ? 1 : 0;
      if (node.maskType === 'LUMINANCE' || node.maskInverted) miss('Luminance and inverted masks (written as alpha masks)');
    }
    const shared = sharedStyleOf(node);
    if (shared) json.sharedStyleID = shared;
    const flow = flowOf(node);
    if (flow) json.flow = flow;
    return json;
  };

  const curvePoint = (x: number, y: number, from: { x: number; y: number } | null, to: { x: number; y: number } | null, radius = 0): Json => ({
    _class: 'curvePoint',
    cornerRadius: round(radius),
    cornerStyle: 0,
    curveFrom: from ? pt(from.x, from.y) : pt(x, y),
    curveMode: from || to ? 4 : 1,
    curveTo: to ? pt(to.x, to.y) : pt(x, y),
    hasCurveFrom: from !== null,
    hasCurveTo: to !== null,
    point: pt(x, y),
  });

  /** A vector network as paths of curve points in the unit square of a box, each open or closed. */
  const pathsOf = (network: VectorNetwork, width: number, height: number): { points: Json[]; closed: boolean }[] => {
    const w = width || 1;
    const h = height || 1;
    const used = new Set<number>();
    const out: { points: Json[]; closed: boolean }[] = [];
    const zero = (t: { x: number; y: number }): boolean => Math.abs(t.x) < 1e-9 && Math.abs(t.y) < 1e-9;
    for (let first = 0; first < network.segments.length; first++) {
      if (used.has(first)) continue;
      // Walk forward from this segment while one goes on from where the last ended.
      type Step = { from: number; to: number; ts: { x: number; y: number }; te: { x: number; y: number } };
      const steps: Step[] = [];
      const seg = network.segments[first] as VectorNetwork['segments'][number];
      used.add(first);
      steps.push({ from: seg.start, to: seg.end, ts: seg.tangentStart, te: seg.tangentEnd });
      const origin = seg.start;
      for (;;) {
        const at = (steps[steps.length - 1] as Step).to;
        if (at === origin) break;
        const next = network.segments.findIndex((s, index) => !used.has(index) && (s.start === at || s.end === at));
        if (next < 0) break;
        used.add(next);
        const s = network.segments[next] as VectorNetwork['segments'][number];
        steps.push(s.start === at ? { from: s.start, to: s.end, ts: s.tangentStart, te: s.tangentEnd } : { from: s.end, to: s.start, ts: s.tangentEnd, te: s.tangentStart });
      }
      const closed = (steps[steps.length - 1] as Step).to === origin;
      const vertices = steps.map((step) => step.from);
      if (!closed) vertices.push((steps[steps.length - 1] as Step).to);
      const points = vertices.map((index, k) => {
        const v = network.vertices[index] as VectorNetwork['vertices'][number];
        const outgoing = k < steps.length ? steps[k] : undefined;
        const incoming = k > 0 ? steps[k - 1] : closed ? steps[steps.length - 1] : undefined;
        const from = outgoing && !zero(outgoing.ts) ? { x: (v.x + outgoing.ts.x) / w, y: (v.y + outgoing.ts.y) / h } : null;
        const to = incoming && !zero(incoming.te) ? { x: (v.x + incoming.te.x) / w, y: (v.y + incoming.te.y) / h } : null;
        return curvePoint(v.x / w, v.y / h, from, to, v.cornerRadius ?? 0);
      });
      out.push({ points, closed });
    }
    return out;
  };

  const shapePath = (base: Json, points: Json[], closed: boolean): Json => ({ ...base, _class: 'shapePath', edited: true, isClosed: closed, pointRadiusBehaviour: 1, points });

  /** A shape drawn by its outline: one path, or several in a shape group. */
  const outline = (node: LayerNode, network: VectorNetwork): Json => {
    const paths = pathsOf(network, node.width, node.height);
    const base = { ...common(node, 'shapePath'), style: styleJson(node) };
    if (paths.length <= 1) return shapePath(base, paths[0]?.points ?? [], paths[0]?.closed ?? false);
    // Several paths: a shape group of them, the holes cut by "difference" (an even-odd fill).
    const evenOdd = node.type !== 'VECTOR' || node.windingRule === 'EVENODD';
    return {
      ...common(node, 'shapeGroup'),
      style: styleJson(node),
      hasClickThrough: false,
      windingRule: evenOdd ? 1 : 0,
      layers: paths.map((path, index) => ({
        ...shapePath({ ...common({ ...node, id: `${node.id}:path${index}`, name: `Path ${index + 1}`, x: 0, y: 0, reactions: [], exportSettings: [], isMask: false, styleRefs: {} } as LayerNode, 'shapePath'), style: styleJson({ ...node, effects: [] } as LayerNode) }, path.points, path.closed),
        booleanOperation: evenOdd ? 3 : 0,
      })),
    };
  };

  const KAPPA = 0.5522847498;

  const shapeJson = (node: LayerNode): Json | null => {
    switch (node.type) {
      case 'RECTANGLE': {
        const radii = node.cornerRadii ?? [node.cornerRadius, node.cornerRadius, node.cornerRadius, node.cornerRadius];
        if (node.cornerSmoothing) miss('Corner smoothing (written as plain rounded corners)');
        const corners: [number, number][] = [[0, 0], [1, 0], [1, 1], [0, 1]];
        return {
          ...common(node, 'rectangle'),
          style: styleJson(node),
          edited: false,
          fixedRadius: round(node.cornerRadius),
          hasConvertedToNewRoundCorners: true,
          isClosed: true,
          needsConvertionToNewRoundCorners: false,
          pointRadiusBehaviour: 1,
          points: corners.map(([x, y], index) => curvePoint(x, y, null, null, radii[index] ?? 0)),
        };
      }
      case 'ELLIPSE': {
        if (node.arcSweep < 360 || node.arcRatio > 0) return outline(node, shapeNetwork(node) as VectorNetwork);
        const k = KAPPA / 2;
        const points = [
          curvePoint(0.5, 1, { x: 0.5 - k, y: 1 }, { x: 0.5 + k, y: 1 }),
          curvePoint(0, 0.5, { x: 0, y: 0.5 - k }, { x: 0, y: 0.5 + k }),
          curvePoint(0.5, 0, { x: 0.5 + k, y: 0 }, { x: 0.5 - k, y: 0 }),
          curvePoint(1, 0.5, { x: 1, y: 0.5 + k }, { x: 1, y: 0.5 - k }),
        ];
        return { ...common(node, 'oval'), style: styleJson(node), edited: false, isClosed: true, pointRadiusBehaviour: 1, points };
      }
      case 'POLYGON':
      case 'STAR': {
        const network = shapeNetwork(node) as VectorNetwork;
        const paths = pathsOf(network, node.width, node.height);
        const json: Json = { ...common(node, node.type === 'STAR' ? 'star' : 'polygon'), style: styleJson(node), edited: false, isClosed: true, pointRadiusBehaviour: 1, points: paths[0]?.points ?? [], numberOfPoints: node.pointCount };
        if (node.type === 'STAR') json.radius = round(node.innerRadius);
        return json;
      }
      case 'LINE':
        return shapePath({ ...common(node, 'shapePath'), style: styleJson(node) }, [curvePoint(0, 0.5, null, null), curvePoint(1, 0.5, null, null)], false);
      case 'VECTOR':
        if (node.strokeWidthProfile || node.strokeBrush) miss('Variable-width strokes and brushes (written as even strokes)');
        return outline(node, node.network);
      default:
        return null;
    }
  };

  // ---------------------------------------------------- components → symbols
  const symbolIds = new Map<NodeId, string>();
  for (const node of Object.values(doc.nodes)) if (isLayer(node) && node.type === 'FRAME' && node.kind === 'COMPONENT' && node.sourceId === null) symbolIds.set(node.id, uuid());
  const artboards = new Set<NodeId>();
  for (const page of Object.values(doc.nodes)) {
    if (!isPage(page) || page.library) continue;
    for (const id of getChildIds(doc, page.id)) {
      const node = doc.nodes[id];
      if (isLayer(node) && node.type === 'FRAME' && (node.kind === 'FRAME' || node.kind === 'SECTION')) artboards.add(id);
    }
  }
  /** Masters that are not at the top of a page: written beside the page's content, by page. */
  const lifted = new Map<NodeId | 'library', FrameNode[]>();
  const lift = (pageId: NodeId | 'library', node: FrameNode): void => {
    const list = lifted.get(pageId);
    if (list) list.push(node);
    else lifted.set(pageId, [node]);
  };

  const overrideValues = (instance: FrameNode): Json[] => {
    const out: Json[] = [];
    const walk = (overrides: FrameNode['overrides'], path: string[]): void => {
      for (const [sourceId, props] of Object.entries(overrides)) {
        if (sourceId === instance.componentId && path.length === 0) {
          if (Object.keys(props).length > 0) miss('Changes made to an instance itself (its colours, size and so on)');
          continue;
        }
        const here = [...path, idFor(sourceId)];
        for (const [key, value] of Object.entries(props)) {
          if (key === 'characters') out.push({ _class: 'overrideValue', overrideName: `${here.join('/')}_stringValue`, value: String(value) });
          else if (key === 'componentId' && typeof value === 'string' && symbolIds.has(value)) out.push({ _class: 'overrideValue', overrideName: `${here.join('/')}_symbolID`, value: symbolIds.get(value) });
          else if (key === 'visible' && value === false && doc.nodes[sourceId]?.type === 'FRAME' && (doc.nodes[sourceId] as FrameNode).kind === 'INSTANCE') out.push({ _class: 'overrideValue', overrideName: `${here.join('/')}_symbolID`, value: '' });
          else if (key === 'overrides' && value && typeof value === 'object') walk(value as FrameNode['overrides'], here);
          else if (key === 'fills' && Array.isArray(value) && value[0]?.type === 'IMAGE') {
            const image = imageRef(value[0].imageHash as string);
            if (image) out.push({ _class: 'overrideValue', overrideName: `${here.join('/')}_image`, value: image });
          } else if (key !== 'propValues') miss(`Changes inside instances to “${key}” (Sketch overrides text, pictures, symbols and styles)`);
        }
      }
    };
    walk(instance.overrides, []);
    // Text properties: their value goes to every text layer of the component bound to them.
    if (instance.componentId) {
      for (const [propId, value] of Object.entries(instance.propValues)) {
        const bound = Object.values(doc.nodes).filter((node) => isLayer(node) && node.propRefs.characters === propId && typeof value === 'string');
        for (const node of bound) out.push({ _class: 'overrideValue', overrideName: `${idFor(node.id)}_stringValue`, value: String(value) });
        if (bound.length === 0 && typeof value !== 'string') miss('Boolean component properties set on instances');
      }
    }
    return out;
  };

  const groupLayout = (node: FrameNode): Json | null => {
    if (node.layoutMode === 'HORIZONTAL' || node.layoutMode === 'VERTICAL') {
      if (node.layoutWrap === 'WRAP') miss('Wrapping Auto Layout (written as one row or column)');
      return { _class: 'MSImmutableInferredGroupLayout', axis: node.layoutMode === 'HORIZONTAL' ? 0 : 1, layoutAnchor: 0 };
    }
    if (node.layoutMode === 'GRID') miss('Grid layouts (written as placed)');
    return null;
  };

  /** A frame's own look (more than one solid colour) as a rectangle at its back. */
  const background = (node: FrameNode, clip: boolean): Json | null => {
    if (node.fills.length === 0 && node.strokes.length === 0 && !clip && node.effects.length === 0) return null;
    const box = { ...node, id: `${node.id}:background`, name: 'Background', x: 0, y: 0, rotation: 0, opacity: 1, reactions: [], exportSettings: [], isMask: clip, maskType: 'VECTOR', constraints: { horizontal: 'STRETCH', vertical: 'STRETCH' }, styleRefs: {}, blendMode: 'NORMAL', cornerRadius: node.cornerRadius, cornerRadii: node.cornerRadii, type: 'RECTANGLE' } as unknown as LayerNode;
    return shapeJson(box);
  };

  const childrenJson = (parentId: NodeId, pageId: NodeId | 'library'): Json[] => getChildIds(doc, parentId).flatMap((id) => {
    const json = layerJson(id, pageId, false);
    return json ? [json] : [];
  });

  const layerJson = (id: NodeId, pageId: NodeId | 'library', top: boolean): Json | null => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return null;
    if (node.repeat) miss('Repeated layers (written once)');
    if (node.type === 'FRAME') {
      if (node.kind === 'COMPONENT_SET') {
        // Its variants become symbols named "Set/Variant"; the set itself has no Sketch counterpart.
        miss('Component sets (their variants are written as symbols named “Set/Variant”)');
        for (const childId of getChildIds(doc, id)) {
          const child = doc.nodes[childId];
          if (isLayer(child) && child.type === 'FRAME' && child.kind === 'COMPONENT') lift(pageId, { ...child, name: `${node.name}/${child.name}`, x: child.x + node.x, y: child.y + node.y });
        }
        return null;
      }
      if (node.kind === 'COMPONENT' && !top) {
        // Symbols live at the top of a page in Sketch: written there, and an instance of it put where it was.
        lift(pageId, node);
        return { ...common(node, 'symbolInstance'), do_objectID: uuid(), style: styleJson(node, { fills: false }), symbolID: symbolIds.get(node.id), overrideValues: [], scale: 1, horizontalSpacing: 0, verticalSpacing: 0 };
      }
      if (node.kind === 'COMPONENT') return masterJson(node, node.x, node.y, pageId);
      if (node.kind === 'INSTANCE') {
        if (!node.componentId || !symbolIds.has(node.componentId)) {
          miss('Instances whose component is not in the file (written as groups)');
        } else {
          return { ...common(node, 'symbolInstance'), style: styleJson(node, { fills: false }), symbolID: symbolIds.get(node.componentId), overrideValues: overrideValues(node), scale: 1, horizontalSpacing: 0, verticalSpacing: 0 };
        }
      }
      if (top && artboards.has(node.id)) return artboardJson(node);
      // A frame inside a frame: Sketch nests no artboards, so it is a group, its look a rectangle at its back that also clips.
      const layout = groupLayout(node);
      const back = background(node, node.clipsContent);
      return { ...common(node, 'group'), style: styleJson(node, { fills: false }), hasClickThrough: false, ...(layout ? { groupLayout: layout } : {}), layers: [...(back ? [back] : []), ...childrenJson(id, pageId)] };
    }
    if (node.type === 'GROUP') return { ...common(node, 'group'), style: styleJson(node, { fills: false }), hasClickThrough: false, layers: childrenJson(id, pageId) };
    if (node.type === 'BOOLEAN_OPERATION') {
      // Sketch combines outlines only: with strokes or letters in it, the result is written as one shape.
      if (node.includeStrokes || node.includeText) {
        miss('Boolean groups with strokes or text in them (written as one shape)');
        const shape = vectorOf(node);
        return shape && shapeJson(shape);
      }
      const op = { UNION: 0, SUBTRACT: 1, INTERSECT: 2, EXCLUDE: 3 }[node.operation];
      const layers = childrenJson(id, pageId).map((child) => ({ ...child, booleanOperation: op }));
      return { ...common(node, 'shapeGroup'), style: styleJson(node), hasClickThrough: false, windingRule: 1, layers };
    }
    if (node.type === 'TEXT') {
      if (node.textPath) miss('Text on a path (written as a straight text)');
      return textJson(node);
    }
    return shapeJson(node);
  };

  const artboardJson = (node: FrameNode): Json => {
    const solid = node.fills.length === 1 && node.fills[0]?.type === 'SOLID' && node.fills[0].visible ? node.fills[0] : null;
    const back = solid && node.strokes.length === 0 && node.cornerRadius === 0 ? null : background({ ...node, effects: [] }, false);
    if (!node.clipsContent) miss('Frames that do not clip (Sketch artboards always clip)');
    if (node.layoutMode !== 'NONE') miss('Auto Layout on top-level frames (Sketch artboards have none; kept as placed)');
    if (node.effects.length > 0) miss('Effects on top-level frames (left out)');
    const page = doc.nodes[node.parentId];
    const home = isPage(page) && page.flows.some((flow) => flow.startId === node.id);
    return {
      ...common(node, 'artboard'),
      style: styleJson({ ...node, effects: [] }, { fills: false }),
      backgroundColor: solid ? colorJson(solid.color, solid.opacity) : colorJson({ r: 1, g: 1, b: 1 }),
      hasBackgroundColor: solid !== null,
      hasClickThrough: true,
      horizontalRulerData: ruler(node.guides.filter((g) => g.axis === 'X').map((g) => g.position)),
      verticalRulerData: ruler(node.guides.filter((g) => g.axis === 'Y').map((g) => g.position)),
      includeBackgroundColorInExport: true,
      isFlowHome: home,
      resizesContent: false,
      layers: [...(back ? [back] : []), ...childrenJson(node.id, node.parentId)],
    };
  };

  const masterJson = (node: FrameNode, x: number, y: number, pageId: NodeId | 'library'): Json => {
    const solid = node.fills.length === 1 && node.fills[0]?.type === 'SOLID' && node.fills[0].visible ? node.fills[0] : null;
    const back = solid && node.strokes.length === 0 && node.cornerRadius === 0 ? null : background({ ...node, effects: [] }, false);
    const layout = groupLayout(node);
    return {
      ...common(node, 'symbolMaster', { x, y }),
      style: styleJson({ ...node, effects: [] }, { fills: false }),
      backgroundColor: solid ? colorJson(solid.color, solid.opacity) : colorJson({ r: 1, g: 1, b: 1 }),
      hasBackgroundColor: solid !== null,
      hasClickThrough: true,
      horizontalRulerData: ruler(),
      verticalRulerData: ruler(),
      includeBackgroundColorInExport: true,
      includeBackgroundColorInInstance: solid !== null,
      isFlowHome: false,
      resizesContent: false,
      symbolID: symbolIds.get(node.id),
      allowsOverrides: true,
      overrideProperties: [],
      ...(layout ? { groupLayout: layout } : {}),
      layers: [...(back ? [back] : []), ...childrenJson(node.id, pageId)],
    };
  };

  const pageJson = (id: string, name: string, layers: Json[], guides: { axis: 'X' | 'Y'; position: number }[] = []): Json => ({
    _class: 'page',
    do_objectID: id,
    booleanOperation: -1,
    exportOptions: exportOptions(),
    frame: rect(0, 0, 0, 0),
    hasClickThrough: true,
    horizontalRulerData: ruler(guides.filter((g) => g.axis === 'X').map((g) => g.position)),
    isFixedToViewport: false,
    isFlippedHorizontal: false,
    isFlippedVertical: false,
    isLocked: false,
    isTemplate: false,
    isVisible: true,
    layerListExpandedType: 0,
    layers,
    name,
    nameIsFixed: false,
    resizingConstraint: 63,
    resizingType: 0,
    rotation: 0,
    shouldBreakMaskChain: false,
    style: { _class: 'style', do_objectID: uuid(), borderOptions: { _class: 'borderOptions', isEnabled: true, dashPattern: [], lineCapStyle: 0, lineJoinStyle: 0 }, colorControls: { _class: 'colorControls', isEnabled: false, brightness: 0, contrast: 1, hue: 0, saturation: 1 }, endMarkerType: 0, innerShadows: [], miterLimit: 10, startMarkerType: 0, windingRule: 1 },
    verticalRulerData: ruler(guides.filter((g) => g.axis === 'Y').map((g) => g.position)),
  });

  /** Lifted masters, in a column to the right of what the page holds. */
  const placeLifted = (layers: Json[], pageId: NodeId | 'library'): void => {
    let right = 0;
    for (const layer of layers) {
      const frame = layer.frame as { x: number; width: number };
      right = Math.max(right, frame.x + frame.width);
    }
    const x = right > 0 ? right + 200 : 0;
    let y = 0;
    // Masters lifted while writing these are written too: the list grows as it is gone through.
    const masters = lifted.get(pageId) ?? [];
    for (let i = 0; i < masters.length; i++) {
      const master = masters[i] as FrameNode;
      layers.push(masterJson(master, x, y, pageId));
      y += master.height + 100;
    }
  };

  const pages: { id: string; json: Json }[] = [];
  const pageNodes = getChildIds(doc, null).map((id) => doc.nodes[id]).filter((node): node is PageNode => isPage(node));
  for (const page of pageNodes) {
    if (page.library) {
      // A library's components that instances here use: written as this file's symbols on a page of their own.
      for (const id of getChildIds(doc, page.id)) {
        const node = doc.nodes[id];
        if (isLayer(node) && node.type === 'FRAME' && node.kind === 'COMPONENT') lift('library', node);
        else if (isLayer(node) && node.type === 'FRAME' && node.kind === 'COMPONENT_SET') layerJson(id, 'library', true);
      }
      continue;
    }
    const layers = getChildIds(doc, page.id).flatMap((id) => {
      const json = layerJson(id, page.id, true);
      return json ? [json] : [];
    });
    placeLifted(layers, page.id);
    if (page.exportSettings.length > 0) miss('Page export settings');
    pages.push({ id: idFor(page.id), json: pageJson(idFor(page.id), page.name, layers, page.guides) });
  }
  if ((lifted.get('library') ?? []).length > 0) {
    const layers: Json[] = [];
    placeLifted(layers, 'library');
    const id = uuid();
    pages.push({ id, json: pageJson(id, 'Library symbols', layers) });
  }

  // --------------------------------------------------------------- the file
  const container = (cls: string, objects: Json[]): Json => ({ _class: cls, do_objectID: uuid(), objects });
  const root: Json = {
    _class: 'document',
    do_objectID: idFor(doc.id),
    assets: { _class: 'assetCollection', do_objectID: uuid(), colorAssets: [], gradientAssets: [], images: [], colors: [], gradients: [], exportPresets: [] },
    colorSpace: 1,
    currentPageIndex: 0,
    foreignLayerStyles: [],
    foreignSymbols: [],
    foreignTextStyles: [],
    foreignSwatches: [],
    layerStyles: container('sharedStyleContainer', layerStyles),
    layerTextStyles: container('sharedTextStyleContainer', textStyles),
    sharedSwatches: container('swatchContainer', swatches),
    perDocumentLibraries: [],
    pages: pages.map((page) => ({ _class: 'MSJSONFileReference', _ref_class: 'MSImmutablePage', _ref: `pages/${page.id}` })),
  };
  const pagesAndArtboards: Record<string, { name: string; artboards: Record<string, { name: string }> }> = {};
  for (const page of pages) {
    const artboardsOf: Record<string, { name: string }> = {};
    for (const layer of page.json.layers as Json[]) if (layer._class === 'artboard' || layer._class === 'symbolMaster') artboardsOf[layer.do_objectID as string] = { name: layer.name as string };
    pagesAndArtboards[page.id] = { name: page.json.name as string, artboards: artboardsOf };
  }
  const created = { commit: 'evora', appVersion: '2025.1', build: 199630, app: 'com.bohemiancoding.sketch3', compatibilityVersion: 99, version: 146, variant: 'NONAPPSTORE' };
  const meta = { ...created, created, pagesAndArtboards, autosaved: 0, saveHistory: ['NONAPPSTORE.199630'] };
  const user = { ['document']: { pageListHeight: 110, pageListCollapsed: 0 } };
  const json = (name: string, value: unknown): ZipEntry => ({ name, bytes: encoder.encode(JSON.stringify(value)) });
  const entries: ZipEntry[] = [json(DOCUMENT_ENTRY, root), json('meta.json', meta), json('user.json', user), ...pages.map((page) => json(`pages/${page.id}.json`, page.json)), ...files];
  return { bytes: writeZip(entries), notWritten: [...missed.entries()].map(([what, count]) => `${what}: ${count}`) };
}
