import { rangeTokenSummary } from '../text/rangeTokens';
import { instanceOf, isInstance, propsOf, setOf } from '../components/instances';
import { slotSummary } from '../components/slots';
import { isFrame, isLayer, type AnnotationProperty, type BlurEffect, type Document, type LayerNode, type NodeId, type Paint, type RGB } from '../document/schema';
import type { Rect } from '../math/geometry';
import { getChildIds, getWorldBounds } from '../scene/tree';
import { cssTiming } from '../prototype/motion';
import { isEasing } from '../tokens/paths';
import { modeFor as modeOf, resolveVariable } from '../tokens/tokens';
import { extensionOfMode, variableValueIn } from '../tokens/extended';
import { cssColor, variableCodeName } from './code';
import { languageName } from '../text/language';
import { interactionsOf } from './interactions';

/**
 * What a developer is told about a layer: every figure and name read off
 * the layer itself, in the sections the inspection panel shows. Nothing
 * here is a sample; a layer without a stroke has no "Borders" section.
 */

export interface InspectRow {
  label: string;
  value: string;
  /** A colour to show beside the value. */
  color?: RGB;
  /** The name of the variable or style the value comes from. */
  token?: string;
  /** The value is Markdown somebody wrote (a description), to be shown as such. */
  markdown?: boolean;
}

export interface InspectSection {
  title: string;
  rows: InspectRow[];
}

const round = (value: number): number => Math.round(value * 100) / 100;
const px = (value: number): string => `${round(value)}px`;

function paintRow(doc: Document, node: LayerNode, key: 'fills' | 'strokes', index: number, paint: Paint): InspectRow {
  const variable = doc.variables[node.boundVariables[`${key}.${index}`] ?? ''];
  const style = doc.styles[node.styleRefs[key] ?? ''];
  const token = variable ? variable.name : style ? style.name : undefined;
  const label = node[key].length > 1 ? `${key === 'fills' ? 'Fill' : 'Stroke'} ${index + 1}` : key === 'fills' ? 'Fill' : 'Stroke';
  if (paint.type === 'SOLID') return { label, value: cssColor(paint.color, paint.opacity), color: paint.color, token };
  if (paint.type === 'IMAGE') return { label, value: `Image: ${doc.assets[paint.imageHash]?.name ?? 'missing'} (${paint.scaleMode.toLowerCase()})`, token };
  if (paint.type === 'PATTERN') return { label, value: `Pattern of ${doc.nodes[paint.sourceNodeId]?.name ?? 'a missing layer'} (${paint.tileType.toLowerCase().replace(/_/g, ' ')}, ${Math.round(paint.scalingFactor * 100)}%)`, token };
  if (paint.type === 'SHADER') return { label, value: `Shader: ${paint.preset.toLowerCase().replace(/_/g, ' ')}${paint.animated ? ', animated' : ''}`, token };
  const kind = { GRADIENT_LINEAR: 'Linear', GRADIENT_RADIAL: 'Radial', GRADIENT_ANGULAR: 'Angular', GRADIENT_DIAMOND: 'Diamond' }[paint.type];
  return { label, value: `${kind} gradient: ${paint.stops.map((stop) => `${cssColor(stop.color, stop.opacity)} ${Math.round(stop.position * 100)}%`).join(', ')}`, token };
}

/** How far a layer is from each side of what it is in: the spacing a developer asks about first. */
export function spacingInParent(doc: Document, id: NodeId): { left: number; top: number; right: number; bottom: number } | null {
  const node = doc.nodes[id];
  const parent = isLayer(node) ? doc.nodes[node.parentId] : undefined;
  if (!isLayer(node) || !isLayer(parent)) return null;
  const inner = getWorldBounds(doc, id);
  const outer = getWorldBounds(doc, parent.id);
  return { left: round(inner.x - outer.x), top: round(inner.y - outer.y), right: round(outer.x + outer.width - inner.x - inner.width), bottom: round(outer.y + outer.height - inner.y - inner.height) };
}

/**
 * How far a layer is from each edge of the frame it is in: the nearest
 * frame round it, past any groups and boolean groups between. Null for a
 * layer that is in no frame (a top-level layer on the page).
 */
export function distanceToFrame(doc: Document, id: NodeId): { frameId: NodeId; frameName: string; left: number; top: number; right: number; bottom: number } | null {
  const node = doc.nodes[id];
  if (!isLayer(node)) return null;
  let current = doc.nodes[node.parentId];
  while (isLayer(current) && !isFrame(current)) current = doc.nodes[current.parentId];
  if (!isFrame(current)) return null;
  const inner = getWorldBounds(doc, id);
  const outer = getWorldBounds(doc, current.id);
  return {
    frameId: current.id,
    frameName: current.name,
    left: round(inner.x - outer.x),
    top: round(inner.y - outer.y),
    right: round(outer.x + outer.width - inner.x - inner.width),
    bottom: round(outer.y + outer.height - inner.y - inner.height),
  };
}

/** The distances between two boxes on the page, as a measurement shows them: the gap each way, or how far one edge is inside the other. */
export function distancesBetween(a: Rect, b: Rect): { horizontal: number | null; vertical: number | null } {
  const horizontal = b.x >= a.x + a.width ? b.x - a.x - a.width : a.x >= b.x + b.width ? a.x - b.x - b.width : null;
  const vertical = b.y >= a.y + a.height ? b.y - a.y - a.height : a.y >= b.y + b.height ? a.y - b.y - b.height : null;
  return { horizontal: horizontal === null ? null : round(horizontal), vertical: vertical === null ? null : round(vertical) };
}

/** Everything the inspection panel says about a layer. */
export function inspectLayer(doc: Document, id: NodeId): InspectSection[] {
  const node = doc.nodes[id];
  if (!isLayer(node)) return [];
  const sections: InspectSection[] = [];
  const section = (title: string, rows: (InspectRow | null | false)[]): void => {
    const kept = rows.filter((row): row is InspectRow => Boolean(row));
    if (kept.length > 0) sections.push({ title, rows: kept });
  };
  const variableOf = (key: string): string | undefined => doc.variables[node.boundVariables[key] ?? '']?.name;

  const world = getWorldBounds(doc, id);
  section('Layout', [
    { label: 'Width', value: px(node.width), token: variableOf('width') },
    node.type !== 'LINE' && { label: 'Height', value: px(node.height), token: variableOf('height') },
    { label: 'X', value: px(node.x) },
    { label: 'Y', value: px(node.y) },
    (world.x !== node.x || world.y !== node.y) && { label: 'On the page', value: `${round(world.x)}, ${round(world.y)}` },
    node.rotation !== 0 && { label: 'Rotation', value: `${round(node.rotation)}°` },
    node.opacity < 1 && { label: 'Opacity', value: `${Math.round(node.opacity * 100)}%`, token: variableOf('opacity') },
    (node.type === 'FRAME' || node.type === 'RECTANGLE') && (node.cornerRadii || node.cornerRadius > 0)
      ? { label: 'Corner radius', value: node.cornerRadii ? node.cornerRadii.map(px).join(' ') : px(node.cornerRadius), token: variableOf('cornerRadius') }
      : null,
    node.blendMode !== 'NORMAL' && { label: 'Blend mode', value: node.blendMode.toLowerCase().replace(/_/g, ' ') },
  ]);

  const spacing = spacingInParent(doc, id);
  if (spacing) {
    section('Spacing in its parent', [
      { label: 'Left', value: px(spacing.left) },
      { label: 'Top', value: px(spacing.top) },
      { label: 'Right', value: px(spacing.right) },
      { label: 'Bottom', value: px(spacing.bottom) },
    ]);
  }

  const parent = doc.nodes[node.parentId];
  if (isFrame(parent) && parent.layoutMode !== 'NONE') {
    const sizing = { FIXED: 'Fixed', HUG: 'Hug contents', FILL: 'Fill container' };
    section('In its layout', [
      { label: 'Width', value: sizing[node.layoutSizingHorizontal] },
      { label: 'Height', value: sizing[node.layoutSizingVertical] },
      node.layoutPositioning === 'ABSOLUTE' && { label: 'Position', value: 'Absolute (out of the flow)' },
    ]);
  }
  if (isFrame(node) && node.layoutMode !== 'NONE') {
    const align = { MIN: 'Start', CENTER: 'Centre', MAX: 'End', SPACE_BETWEEN: 'Space between', SPACE_EVENLY: 'Space evenly', SPACE_AROUND: 'Space around', STRETCH: 'Stretch', BASELINE: 'Text baseline' };
    section('Auto Layout', [
      { label: 'Direction', value: `${node.layoutMode === 'GRID' ? `Grid, ${node.gridColumnSizes?.length ?? 2} × ${node.gridRowSizes?.length ?? 2}` : node.layoutMode === 'HORIZONTAL' ? 'Horizontal' : 'Vertical'}${node.layoutWrap === 'WRAP' ? ', wraps' : ''}${node.itemsReversed ? ', reversed' : ''}` },
      { label: 'Spacing', value: node.primaryAxisAlignItems.startsWith('SPACE_') ? 'Auto' : px(node.itemSpacing), token: variableOf('itemSpacing') },
      node.layoutWrap === 'WRAP' && { label: 'Between lines', value: px(node.counterAxisSpacing) },
      { label: 'Padding', value: [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft].map(px).join(' '), token: variableOf('paddingLeft') ?? variableOf('paddingTop') },
      { label: 'Along', value: align[node.primaryAxisAlignItems] },
      { label: 'Across', value: align[node.counterAxisAlignItems] },
    ]);
  }

  if (node.type === 'TEXT') {
    const style = doc.styles[node.styleRefs.text ?? ''];
    section('Typography', [
      style ? { label: 'Text style', value: style.name } : null,
      { label: 'Font', value: node.fontFamily, token: variableOf('fontFamily') },
      { label: 'Size', value: px(node.fontSize), token: variableOf('fontSize') },
      { label: 'Weight', value: `${node.fontWeight}${node.italic ? ' italic' : ''}` },
      { label: 'Line height', value: node.lineHeight === null ? 'Auto' : px(node.lineHeight), token: variableOf('lineHeight') },
      node.letterSpacing !== 0 && { label: 'Letter spacing', value: px(node.letterSpacing), token: variableOf('letterSpacing') },
      { label: 'Align', value: node.textAlign.toLowerCase() },
      !!node.language && { label: 'Language', value: languageName(node.language) },
      node.textDecoration !== 'NONE' && { label: 'Decoration', value: node.textDecoration.toLowerCase() },
      node.textCase !== 'ORIGINAL' && { label: 'Case', value: node.textCase.toLowerCase() },
      { label: 'Content', value: node.characters, token: variableOf('characters') },
    ]);
  }

  section(
    'Colours',
    node.fills.map((paint, index) => (paint.visible && paint.opacity > 0 && node.type !== 'LINE' ? paintRow(doc, node, 'fills', index, paint) : null)),
  );

  if (node.strokeWeight > 0 && node.strokes.some((paint) => paint.visible)) {
    section('Borders', [
      ...node.strokes.map((paint, index) => (paint.visible && paint.opacity > 0 ? paintRow(doc, node, 'strokes', index, paint) : null)),
      { label: 'Weight', value: px(node.strokeWeight), token: variableOf('strokeWeight') },
      node.type !== 'LINE' && node.type !== 'TEXT' && { label: 'Position', value: node.strokeAlign.toLowerCase() },
      node.dashPattern.length > 0 && { label: 'Dashes', value: node.dashPattern.map(round).join(', ') },
    ]);
  }

  section(
    'Effects',
    node.effects
      .filter((effect) => effect.visible)
      .map((effect) => {
        if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
          return { label: effect.type === 'DROP_SHADOW' ? 'Drop shadow' : 'Inner shadow', value: `${px(effect.offsetX)} ${px(effect.offsetY)} ${px(effect.blur)} ${px(effect.spread)} ${cssColor(effect.color, effect.opacity)}`, color: effect.color, token: doc.styles[node.styleRefs.effects ?? '']?.name };
        }
        const token = doc.styles[node.styleRefs.effects ?? '']?.name;
        if (effect.type === 'NOISE') return { label: 'Noise', value: `${effect.noiseType.toLowerCase()}, size ${px(effect.noiseSize)}, density ${Math.round(effect.density * 100)}%`, color: effect.color, token };
        if (effect.type === 'TEXTURE') return { label: 'Texture', value: `size ${px(effect.noiseSize)}, radius ${px(effect.radius)}${effect.clipToShape ? ', clipped' : ''}`, token };
        if (effect.type === 'GLASS') return { label: 'Glass', value: `frost ${px(effect.radius)}, refraction ${Math.round(effect.refraction * 100)}%, depth ${px(effect.depth)}, light ${Math.round(effect.lightAngle)}°`, token };
        const blur = effect as BlurEffect;
        const name = blur.type === 'LAYER_BLUR' ? 'Layer blur' : 'Background blur';
        if (blur.blurType === 'PROGRESSIVE') return { label: `${name} (progressive)`, value: `${px(blur.startRadius)} → ${px(blur.radius)}`, token };
        return { label: name, value: px(blur.radius), token };
      }),
  );

  // A text with stretches styled differently: each stretch, with what it changes.
  if (node.type === 'TEXT' && node.styleRanges.length > 0) {
    section(
      'Text ranges',
      node.styleRanges.map((range) => {
        const text = node.characters.slice(range.start, range.end);
        const parts: string[] = [];
        if (range.fontFamily !== undefined) parts.push(range.fontFamily);
        if (range.fontSize !== undefined) parts.push(px(range.fontSize));
        if (range.fontWeight !== undefined) parts.push(String(range.fontWeight));
        if (range.italic) parts.push('italic');
        if (range.letterSpacing !== undefined) parts.push(`tracking ${px(range.letterSpacing)}`);
        if (range.textDecoration && range.textDecoration !== 'NONE') parts.push(range.textDecoration.toLowerCase());
        if (range.color) parts.push(cssColor(range.color));
        // Its text style and variables, by name (they gave the values above).
        parts.push(...rangeTokenSummary(doc, range));
        return { label: `“${text.length > 18 ? `${text.slice(0, 17)}…` : text}”`, value: parts.join(', ') || 'Same as the text', color: range.color };
      }),
    );
  }

  section(
    'Interactions',
    interactionsOf(doc, id).map((row) => ({ label: row.trigger, value: [row.action, row.destination, row.motion].filter(Boolean).join(' · ') })),
  );

  // The component it is, or is an instance of, and what the instance is set to.
  const instance = isInstance(node) ? node : instanceOf(doc, id);
  const componentId = instance?.componentId ?? (isFrame(node) && node.kind === 'COMPONENT' ? node.id : null);
  const component = componentId === null ? undefined : doc.nodes[componentId];
  if (isFrame(component)) {
    const set = setOf(doc, component.id);
    const rows: InspectRow[] = [{ label: instance ? 'Instance of' : 'Component', value: set ? set.name : component.name }];
    for (const name in component.variantProps) rows.push({ label: name, value: component.variantProps[name] as string });
    for (const prop of propsOf(doc, component.id)) {
      if (prop.type === 'SLOT') {
        rows.push({ label: prop.name, value: slotSummary(doc, instance?.id ?? component.id, prop.id) });
        continue;
      }
      const value = instance?.propValues[prop.id];
      if (value !== undefined) rows.push({ label: prop.name, value: prop.type === 'INSTANCE_SWAP' ? (doc.nodes[String(value)]?.name ?? '') : String(value) });
    }
    // A variant's own, or the set's for all of its variants.
    const description = component.description || (set?.description ?? '');
    if (description) rows.push({ label: 'Description', value: description, markdown: true });
    if (instance && instance.id !== id) rows.push({ label: 'This layer', value: 'is part of the instance' });
    section('Component', rows);
  }

  // Variables and the value each has here, in the mode that applies to this layer.
  const tokens: InspectRow[] = [];
  for (const key in node.boundVariables) {
    const variable = doc.variables[node.boundVariables[key] as string];
    if (!variable) continue;
    const value = resolveVariable(doc, variable.id, id);
    const shown = value === null ? 'no value' : isEasing(value) ? cssTiming(value) : typeof value === 'object' ? cssColor(value) : String(value);
    const chain = aliasChain(doc, variable.id, id);
    const via = chain.length > 1 ? `${chain.slice(1).join(' → ')} → ` : '';
    // A mode of an extended collection applies here: which one, and whether it overrides this variable.
    const modeId = modeOf(doc, id, variable.collectionId);
    const extension = modeId ? extensionOfMode(doc, modeId) : null;
    const theme = extension ? ` · ${extension.name} / ${extension.modes.find((mode) => mode.id === modeId)?.name ?? ''}${extension.overrides?.[variable.id]?.[modeId as string] !== undefined ? ', overridden' : ''}` : '';
    tokens.push({ label: variable.name, value: `${via}${shown} (${variableCodeName(variable, 'WEB').replace(/^var\((.*)\)$/, '$1')})${theme}`, color: value !== null && typeof value === 'object' && !isEasing(value) ? value : undefined });
  }
  for (const ref of ['fills', 'strokes', 'text', 'effects', 'grids'] as const) {
    const style = doc.styles[node.styleRefs[ref] ?? ''];
    if (style) tokens.push({ label: `${{ fills: 'Fill', strokes: 'Stroke', text: 'Text', effects: 'Effect', grids: 'Grid' }[ref]} style`, value: style.name });
  }
  section('Variables and styles', tokens);

  // For a layer with others in it: every colour used in it, as Figma's "Selection colors".
  if (getChildIds(doc, id).length > 0) section('Selection colours', selectionColors(doc, id).map((entry) => ({ label: `${entry.count}×`, value: entry.hex, color: entry.color, token: entry.token })));
  return sections;
}

/** The variables a variable stands for, in turn, in the mode that applies to a layer: its own name first, then each alias to the one with a value. */
export function aliasChain(doc: Document, variableId: string, nodeId: NodeId): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  let variable = doc.variables[variableId];
  while (variable && !seen.has(variable.id) && out.length < 30) {
    seen.add(variable.id);
    out.push(variable.name);
    const collection = doc.variableCollections[variable.collectionId];
    const modeId = modeOf(doc, nodeId, variable.collectionId) ?? collection?.modes[0]?.id;
    const value = modeId === undefined ? undefined : (variable.valuesByMode[modeId] ?? variableValueIn(doc, variable, modeId));
    if (!value || typeof value !== 'object' || !('alias' in value)) break;
    variable = doc.variables[value.alias];
  }
  return out;
}

/** The box model of a layer, as browser developer tools draw it: the space round it in its parent, its border, its padding, and its content. */
export interface BoxModel {
  margin: { top: number; right: number; bottom: number; left: number } | null;
  border: { top: number; right: number; bottom: number; left: number };
  padding: { top: number; right: number; bottom: number; left: number };
  content: { width: number; height: number };
}

export function boxModel(doc: Document, id: NodeId): BoxModel | null {
  const node = doc.nodes[id];
  if (!isLayer(node)) return null;
  const stroked = node.strokeWeight > 0 && node.strokes.some((paint) => paint.visible) && node.type !== 'TEXT' && node.strokeAlign !== 'OUTSIDE';
  const sides = node.strokeSides;
  const border = !stroked ? { top: 0, right: 0, bottom: 0, left: 0 } : sides ? { ...sides } : { top: node.strokeWeight, right: node.strokeWeight, bottom: node.strokeWeight, left: node.strokeWeight };
  // Inside strokes take room from the box; centred ones half.
  const share = node.strokeAlign === 'CENTER' ? 0.5 : 1;
  for (const key of ['top', 'right', 'bottom', 'left'] as const) border[key] = round(border[key] * share);
  const padding = isFrame(node) && node.layoutMode !== 'NONE' ? { top: node.paddingTop, right: node.paddingRight, bottom: node.paddingBottom, left: node.paddingLeft } : { top: 0, right: 0, bottom: 0, left: 0 };
  return {
    margin: spacingInParent(doc, id),
    border,
    padding,
    content: { width: round(Math.max(0, node.width - border.left - border.right - padding.left - padding.right)), height: round(Math.max(0, node.height - border.top - border.bottom - padding.top - padding.bottom)) },
  };
}

/** The value of a property pinned to a note, read from the layer now: it stays live as the design changes. */
export function annotationPropertyValue(doc: Document, id: NodeId, prop: AnnotationProperty): string {
  const node = doc.nodes[id];
  if (!isLayer(node)) return '';
  const fields = node as unknown as Record<string, unknown>;
  const variable = (key: string): string => {
    const name = doc.variables[node.boundVariables[key] ?? '']?.name;
    return name ? ` (${name})` : '';
  };
  switch (prop) {
    case 'width':
    case 'height':
      return `${px(node[prop])}${variable(prop)}`;
    case 'minWidth':
    case 'maxWidth':
    case 'minHeight':
    case 'maxHeight':
      return node[prop] === null ? 'None' : px(node[prop] as number);
    case 'fills':
    case 'strokes': {
      const paints = node[prop].filter((paint) => paint.visible);
      if (paints.length === 0) return 'None';
      return paints.map((paint, index) => paintRow(doc, node, prop, node[prop].indexOf(paint) ?? index, paint)).map((row) => (row.token ? `${row.value} (${row.token})` : row.value)).join(', ');
    }
    case 'strokeWeight':
      return `${px(node.strokeWeight)}${variable('strokeWeight')}`;
    case 'effects':
      return node.effects.filter((effect) => effect.visible).map((effect) => effect.type.toLowerCase().replace(/_/g, ' ')).join(', ') || 'None';
    case 'cornerRadius':
      return node.type === 'FRAME' || node.type === 'RECTANGLE' ? (node.cornerRadii ? node.cornerRadii.map(px).join(' ') : `${px(node.cornerRadius)}${variable('cornerRadius')}`) : '—';
    case 'opacity':
      return `${Math.round(node.opacity * 100)}%`;
    case 'textStyle':
      return doc.styles[node.styleRefs.text ?? '']?.name ?? 'None';
    case 'fontSize':
    case 'lineHeight':
    case 'letterSpacing':
      if (node.type !== 'TEXT') return '—';
      return fields[prop] === null ? 'Auto' : `${px(fields[prop] as number)}${variable(prop)}`;
    case 'fontFamily':
    case 'fontWeight':
    case 'textAlign':
      return node.type === 'TEXT' ? String(fields[prop]).toLowerCase().replace(/^\w/, (c) => c.toUpperCase()) : '—';
    case 'itemSpacing':
      return isFrame(node) && node.layoutMode !== 'NONE' ? `${px(node.itemSpacing)}${variable('itemSpacing')}` : '—';
    case 'padding':
      return isFrame(node) && node.layoutMode !== 'NONE' ? [node.paddingTop, node.paddingRight, node.paddingBottom, node.paddingLeft].map(px).join(' ') : '—';
    case 'layoutMode':
      return isFrame(node) ? (node.layoutMode === 'NONE' ? 'None' : node.layoutMode === 'HORIZONTAL' ? 'Horizontal' : 'Vertical') : '—';
    case 'alignItems':
      return isFrame(node) && node.layoutMode !== 'NONE' ? `${node.primaryAxisAlignItems.toLowerCase()} / ${node.counterAxisAlignItems.toLowerCase()}` : '—';
    case 'mainComponent': {
      const instance = isInstance(node) ? node : instanceOf(doc, id);
      const component = instance?.componentId ? doc.nodes[instance.componentId] : undefined;
      return component?.name ?? 'None';
    }
  }
}

export const ANNOTATION_PROPERTY_LABELS: Record<AnnotationProperty, string> = {
  width: 'Width',
  height: 'Height',
  minWidth: 'Min width',
  maxWidth: 'Max width',
  minHeight: 'Min height',
  maxHeight: 'Max height',
  fills: 'Fill',
  strokes: 'Stroke',
  strokeWeight: 'Stroke weight',
  effects: 'Effects',
  cornerRadius: 'Corner radius',
  opacity: 'Opacity',
  fontFamily: 'Font',
  fontSize: 'Font size',
  fontWeight: 'Font weight',
  lineHeight: 'Line height',
  letterSpacing: 'Letter spacing',
  textAlign: 'Text align',
  textStyle: 'Text style',
  itemSpacing: 'Gap',
  padding: 'Padding',
  layoutMode: 'Auto layout',
  alignItems: 'Alignment',
  mainComponent: 'Main component',
};

/**
 * What several selected layers have: for each property, the value they all
 * share, or "Mixed" with how many values there are.
 */
export function inspectSelection(doc: Document, ids: readonly NodeId[]): InspectRow[] {
  const layers = ids.map((id) => doc.nodes[id]).filter(isLayer);
  if (layers.length === 0) return [];
  const rows: InspectRow[] = [{ label: 'Layers', value: String(layers.length) }];
  const shared = (label: string, read: (node: LayerNode) => string | null): void => {
    const values = layers.map(read).filter((value): value is string => value !== null);
    if (values.length === 0) return;
    const unique = [...new Set(values)];
    rows.push({ label, value: unique.length === 1 ? (unique[0] as string) : `Mixed (${unique.length} values)` });
  };
  shared('Width', (node) => px(node.width));
  shared('Height', (node) => px(node.height));
  shared('Opacity', (node) => `${Math.round(node.opacity * 100)}%`);
  shared('Fill', (node) => {
    const paint = node.fills.find((each) => each.visible);
    return paint?.type === 'SOLID' ? cssColor(paint.color, paint.opacity) : paint ? paint.type.toLowerCase() : 'none';
  });
  shared('Corner radius', (node) => (node.type === 'FRAME' || node.type === 'RECTANGLE' ? px(node.cornerRadius) : null));
  shared('Font', (node) => (node.type === 'TEXT' ? `${node.fontFamily} ${node.fontWeight} ${px(node.fontSize)}` : null));
  const bounds = layers.map((node) => getWorldBounds(doc, node.id));
  const left = Math.min(...bounds.map((b) => b.x));
  const top = Math.min(...bounds.map((b) => b.y));
  const right = Math.max(...bounds.map((b) => b.x + b.width));
  const bottom = Math.max(...bounds.map((b) => b.y + b.height));
  rows.push({ label: 'Selection box', value: `${round(right - left)} × ${round(bottom - top)} at ${round(left)}, ${round(top)}` });
  return rows;
}

/** Every solid colour used in a layer and everything in it, most used first, with the variable or style each comes from: Figma's "Selection colors". */
export function selectionColors(doc: Document, id: NodeId): { color: RGB; hex: string; count: number; token?: string }[] {
  const found = new Map<string, { color: RGB; hex: string; count: number; token?: string }>();
  const visit = (each: NodeId): void => {
    const node = doc.nodes[each];
    if (!isLayer(node) || !node.visible) return;
    for (const key of ['fills', 'strokes'] as const) {
      node[key].forEach((paint, index) => {
        if (!paint.visible || paint.type !== 'SOLID') return;
        const hex = cssColor(paint.color, paint.opacity);
        const token = doc.variables[node.boundVariables[`${key}.${index}`] ?? '']?.name ?? doc.styles[node.styleRefs[key] ?? '']?.name;
        const entry = found.get(hex) ?? { color: paint.color, hex, count: 0 };
        entry.count++;
        if (token && !entry.token) entry.token = token;
        found.set(hex, entry);
      });
    }
    for (const child of getChildIds(doc, each)) visit(child);
  };
  visit(id);
  return [...found.values()].sort((a, b) => b.count - a.count || a.hex.localeCompare(b.hex));
}
