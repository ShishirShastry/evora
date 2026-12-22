import { mergeOverrides, mirrorId, ROOT_OVERRIDABLE } from '../components/instances';
import { getChildIds } from '../scene/tree';
import { isFrame, isLayer, type Document, type Effect, type FrameNode, type InstanceOverrides, type LayerNode, type LayoutGrid, type NodeId, type Reaction, type StyleRefs, type TextNode } from '../document/schema';
import { refsBeside, STYLE_TARGETS } from '../tokens/tokens';
import { DEFAULT_MITER_ANGLE, miterLimitOfAngle } from '../vector/strokeStyle';
import { figBindingFields, isInnerBinding } from './figBindings';
import { NO_GUID, obj } from './figFields';
import { figFontName, figLanguageOut } from './figText';
import { FIG_SIZING, figArcOut, figSizingOut } from './figInside';
import type { KiwiObject } from './kiwi';

/**
 * Changes made inside instances, written as Figma keeps them: for each layer
 * changed, a node with only what differs and the path to the layer
 * (`symbolOverrides`; see figOverridesIn.ts, which reads them). A style or a
 * variable taken off is written as taken off, since Figma otherwise goes on
 * using the component's.
 */

type Props = Record<string, unknown>;

export interface FigOverrideOutContext {
  doc: Document;
  guid(key: string): KiwiObject;
  paints(node: LayerNode, key: 'fills' | 'strokes'): KiwiObject[];
  effects(node: LayerNode, effects: readonly Effect[]): KiwiObject[];
  grids(node: LayerNode, grids: readonly LayoutGrid[]): KiwiObject[];
  /** A text's type details and its text, as the fields of its node. */
  text(node: TextNode): KiwiObject;
  /** A layer's links to styles and variables, as the fields of its node. */
  tokens(node: LayerNode): KiwiObject;
  reactions(reactions: readonly Reaction[], owner: string): KiwiObject[];
  assignments(values: Readonly<Record<string, unknown>>, componentId: NodeId | null): KiwiObject[];
  miss(what: string): void;
}

const STYLES: Record<keyof StyleRefs, string> = { fills: 'styleIdForFill', strokes: 'styleIdForStrokeFill', text: 'styleIdForText', effects: 'styleIdForEffect', grids: 'styleIdForGrid' };
const CORNERS = ['rectangleTopLeftCornerRadius', 'rectangleTopRightCornerRadius', 'rectangleBottomRightCornerRadius', 'rectangleBottomLeftCornerRadius'] as const;

/** A layer's corners as Figma's fields, all four given. */
export function figCornersOut(node: FrameNode | (LayerNode & { type: 'RECTANGLE' })): KiwiObject {
  const radii = node.cornerRadii ?? [node.cornerRadius, node.cornerRadius, node.cornerRadius, node.cornerRadius];
  return { cornerRadius: node.cornerRadius, rectangleCornerRadiiIndependent: node.cornerRadii !== null, ...Object.fromEntries(CORNERS.map((key, i) => [key, radii[i] as number])) };
}

/** Figma's fields for the properties `changed` of a layer that has them already. */
function fieldsOf(node: LayerNode, changed: ReadonlySet<string>, owner: string, ctx: FigOverrideOutContext): KiwiObject {
  const out: KiwiObject = {};
  const any = (...keys: string[]): boolean => keys.some((key) => changed.has(key));
  if (any('name')) out.name = node.name;
  if (any('visible')) out.visible = node.visible;
  if (any('opacity')) out.opacity = node.opacity;
  if (any('locked')) out.locked = node.locked;
  if (any('cornerSmoothing')) out.cornerSmoothing = typeof node.cornerSmoothing === 'number' ? node.cornerSmoothing : 0;
  if (any('layoutSizingHorizontal', 'layoutSizingVertical', 'layoutPositioning')) Object.assign(out, figSizingOut(ctx.doc, node));
  if (node.type === 'ELLIPSE' && any('arcStart', 'arcSweep', 'arcRatio')) out.arcData = figArcOut(node);
  if (any('blendMode')) out.blendMode = node.blendMode === 'NORMAL' && (node.type === 'GROUP' || node.type === 'FRAME') ? 'PASS_THROUGH' : node.blendMode;
  if (any('fills')) out.fillPaints = ctx.paints(node, 'fills');
  if (any('strokes')) out.strokePaints = ctx.paints(node, 'strokes');
  if (any('strokeWeight')) out.strokeWeight = node.strokeWeight;
  if (any('strokeAlign')) out.strokeAlign = node.strokeAlign;
  if (any('strokeCap')) out.strokeCap = node.strokeCap;
  if (any('strokeJoin')) out.strokeJoin = node.strokeJoin;
  if (any('dashPattern')) out.dashPattern = [...node.dashPattern];
  if (any('effects')) out.effects = ctx.effects(node, node.effects);
  if (any('strokeSides')) {
    const w = node.strokeWeight;
    const sides = node.strokeSides ?? { top: w, right: w, bottom: w, left: w };
    Object.assign(out, { borderStrokeWeightsIndependent: node.strokeSides !== null, borderTopWeight: sides.top, borderRightWeight: sides.right, borderBottomWeight: sides.bottom, borderLeftWeight: sides.left });
  }
  if (any('cornerRadius', 'cornerRadii') && (node.type === 'FRAME' || node.type === 'RECTANGLE')) Object.assign(out, figCornersOut(node));
  if (any('layoutPositioning')) out.stackPositioning = node.layoutPositioning === 'ABSOLUTE' ? 'ABSOLUTE' : 'AUTO';
  if (any('reactions')) out.prototypeInteractions = ctx.reactions(node.reactions, owner);
  if (any('strokeMiterAngle')) out.miterLimit = miterLimitOfAngle((node as { strokeMiterAngle?: number }).strokeMiterAngle ?? DEFAULT_MITER_ANGLE);
  if (any('startCap', 'endCap', 'dashCap', 'regionFills')) ctx.miss('Line ends, dash ends and fills of single areas changed inside instances (opens with the component’s)');
  if (any('code')) ctx.miss('Code changed on code layers inside instances (opens with the component’s code)');
  if (any('variableModes')) out.variableModeBySetMap = ctx.tokens(node).variableModeBySetMap ?? { entries: [] };
  if (node.type === 'FRAME') {
    if (any('clipsContent')) out.frameMaskDisabled = !node.clipsContent;
    if (any('layoutGrids')) out.layoutGrids = ctx.grids(node, node.layoutGrids);
    if (any('componentId') && node.componentId !== null) out.overriddenSymbolID = ctx.guid(node.componentId);
    if (node.layoutMode !== 'NONE') {
      const grid = node.layoutMode === 'GRID';
      if (any('itemSpacing')) out[grid ? 'gridColumnGap' : 'stackSpacing'] = node.itemSpacing;
      if (any('counterAxisSpacing')) out[grid ? 'gridRowGap' : 'stackCounterSpacing'] = node.counterAxisSpacing;
      if (any('paddingLeft')) out.stackHorizontalPadding = node.paddingLeft;
      if (any('paddingTop')) out.stackVerticalPadding = node.paddingTop;
      if (any('paddingRight')) out.stackPaddingRight = node.paddingRight;
      if (any('paddingBottom')) out.stackPaddingBottom = node.paddingBottom;
      if (any('primaryAxisAlignItems')) {
        if (node.primaryAxisAlignItems === 'SPACE_AROUND' || node.primaryAxisAlignItems === 'SPACE_EVENLY') ctx.miss('Auto Layout spaced around or evenly inside instances (written as space between)');
        out.stackPrimaryAlignItems = node.primaryAxisAlignItems.startsWith('SPACE') ? 'SPACE_EVENLY' : node.primaryAxisAlignItems;
      }
      if (any('counterAxisAlignItems')) {
        if (node.counterAxisAlignItems === 'STRETCH') ctx.miss('Auto Layout stretched across by a change in an instance (written as aligned to the start)');
        out.stackCounterAlignItems = node.counterAxisAlignItems === 'STRETCH' ? 'MIN' : node.counterAxisAlignItems;
      }
      if (any('counterAxisAlignContent')) out.stackCounterAlignContent = node.counterAxisAlignContent === 'AUTO' ? 'AUTO' : 'SPACE_BETWEEN';
      if (any('itemsReversed')) ctx.miss('Auto Layout order reversed in an instance');
    }
  }
  if (node.type === 'TEXT') {
    if (any('characters', 'listType', 'styleRanges', 'direction', 'lineHeight', 'letterSpacing')) {
      // A share of the font's size kept by the component does not hold for a value given here.
      const { lineHeightPercent, letterSpacingPercent, ...plain } = node;
      const text = ctx.text({ ...plain, ...(any('lineHeight') || lineHeightPercent === undefined ? {} : { lineHeightPercent }), ...(any('letterSpacing') || letterSpacingPercent === undefined ? {} : { letterSpacingPercent }) } as TextNode);
      if (any('characters', 'listType', 'styleRanges', 'direction')) out.textData = obj(text.textData);
      if (any('letterSpacing')) out.letterSpacing = obj(text.letterSpacing);
      // Without a line height, a text has its font's own.
      if (any('lineHeight')) out.lineHeight = text.lineHeight ? obj(text.lineHeight) : { value: 100, units: 'PERCENT' };
    }
    if (any('fontFamily', 'fontWeight', 'italic')) out.fontName = figFontName(node.fontFamily, node.fontWeight, node.italic);
    if (any('fontSize')) out.fontSize = node.fontSize;
    if (any('textAlign')) out.textAlignHorizontal = node.textAlign;
    if (any('verticalAlign')) out.textAlignVertical = node.verticalAlign === 'MIDDLE' ? 'CENTER' : node.verticalAlign;
    if (any('textDecoration')) out.textDecoration = node.textDecoration;
    if (any('textCase')) out.textCase = node.textCase;
    if (any('paragraphSpacing')) out.paragraphSpacing = node.paragraphSpacing;
    if (any('textAutoResize')) out.textAutoResize = node.textAutoResize;
    if (any('language')) out.pluginData = [figLanguageOut(node.language)];
  }
  return out;
}

/** What a change says of a layer's styles and variables: the ones it gives, and those it takes away. */
function linksOf(before: LayerNode, after: LayerNode, changed: ReadonlySet<string>, ctx: FigOverrideOutContext): KiwiObject {
  const out: KiwiObject = {};
  const written = ctx.tokens(after);
  for (const ref of Object.keys(STYLES) as (keyof StyleRefs)[]) {
    // (One that stays although what it decides is given too is said again: the new value would take it off.)
    if (before.styleRefs[ref] === after.styleRefs[ref] && !(after.styleRefs[ref] && STYLE_TARGETS[ref].keys.some((key) => changed.has(key)))) continue;
    const field = STYLES[ref];
    out[field] = after.styleRefs[ref] && written[field] ? written[field] : { guid: NO_GUID };
  }
  const changedKeys = new Set([...Object.keys(before.boundVariables), ...Object.keys(after.boundVariables)].filter((key) => before.boundVariables[key] !== after.boundVariables[key] && !isInnerBinding(key)));
  if (changedKeys.size === 0) return out;
  const given = new Map<string, KiwiObject>();
  for (const entry of (obj(written.parameterConsumptionMap).entries as KiwiObject[] | undefined) ?? []) given.set(String(entry.variableField), entry);
  const fields = new Set<string>();
  for (const key of changedKeys) for (const node of [before, after]) if (node.boundVariables[key]) for (const field of figBindingFields(node, key)) fields.add(field);
  const entries = [...fields].map((field) => given.get(field) ?? { variableField: field });
  // The newer map only: an entry that takes a link away is known from there.
  if (entries.length > 0) out.parameterConsumptionMap = { entries };
  return out;
}

const INNER = /^(fills|strokes|effects|layoutGrids)\./;

/** The changes made in an instance, as Figma's `symbolOverrides`. */
export function figOverridesOut(instance: FrameNode, ctx: FigOverrideOutContext): KiwiObject[] {
  const { doc } = ctx;
  const entries = new Map<string, KiwiObject>();
  const entry = (path: readonly NodeId[]): KiwiObject => {
    const key = path.join('/');
    let out = entries.get(key);
    if (!out) {
      out = { guidPath: { guids: path.map((id) => ctx.guid(id)) } };
      entries.set(key, out);
    }
    return out;
  };
  const write = (path: readonly NodeId[], before: LayerNode, props: Props): void => {
    const links = refsBeside(before.styleRefs, before.boundVariables, props);
    const after = { ...before, ...props, styleRefs: (props.styleRefs as StyleRefs | undefined) ?? links.styleRefs, boundVariables: (props.boundVariables as Record<string, string> | undefined) ?? links.boundVariables } as LayerNode;
    const changed = new Set(Object.keys(props));
    // Links inside paints and effects are written with them.
    for (const key of new Set([...Object.keys(before.boundVariables), ...Object.keys(after.boundVariables)])) {
      const inner = INNER.exec(key);
      if (inner && before.boundVariables[key] !== after.boundVariables[key]) changed.add(inner[1] as string);
    }
    const fields = { ...fieldsOf(after, changed, `${instance.id}/${path.join('/')}`, ctx), ...linksOf(before, after, changed, ctx) };
    if (Object.keys(fields).length > 0) Object.assign(entry(path), fields);
  };

  /** What is between a layer and the component it is in: whether an instance holds it in a slot. */
  const heldInSlot = (id: NodeId, componentId: NodeId): boolean => {
    for (let node = doc.nodes[id], step = 0; isLayer(node) && node.id !== componentId && step < 1000; node = doc.nodes[node.parentId], step++) if (node.id !== id && isFrame(node) && node.kind === 'INSTANCE') return true;
    return false;
  };
  const inside = (id: NodeId, componentId: NodeId): boolean => {
    for (let node = doc.nodes[id], step = 0; isLayer(node) && step < 1000; node = doc.nodes[node.parentId], step++) if (node.id === componentId) return true;
    return false;
  };

  /**
   * The changes of one level: those to the layers of a component. `base` is
   * what the instance in the component changes there itself, which `overrides`
   * is on top of, and `values` what the properties of the instance are set to there.
   */
  const level = (overrides: InstanceOverrides, base: InstanceOverrides, values: Props, componentId: NodeId, path: readonly NodeId[], shown: LayerNode | null, depth: number): void => {
    if (depth > 24) return;
    for (const sourceId in overrides) {
      const props = overrides[sourceId] as Props;
      const source = doc.nodes[sourceId];
      if (!isLayer(source)) continue;
      const kept = (base[sourceId] ?? {}) as Props;
      if (sourceId === componentId) {
        // The instance's own look: the outermost is named by its component, one inside by itself. It lays out as the
        // component it shows does, which one swapped for another says otherwise of itself.
        const look = Object.fromEntries(Object.entries(props).filter(([key]) => ROOT_OVERRIDABLE.includes(key) || key === 'styleRefs' || key === 'boundVariables'));
        write(path.length === 0 ? [componentId] : path, { ...(shown ?? source), ...pick(source), ...(isFrame(source) ? { layoutMode: source.layoutMode } : {}), ...kept, styleRefs: (kept.styleRefs as StyleRefs | undefined) ?? source.styleRefs, boundVariables: (kept.boundVariables as Record<string, string> | undefined) ?? source.boundVariables } as LayerNode, look);
        continue;
      }
      // Kept for a component shown before, or for a layer that is gone: they change nothing.
      if (!inside(sourceId, componentId)) continue;
      if (heldInSlot(sourceId, componentId)) {
        ctx.miss('Changes made to what instances inside a component hold in their slots');
        continue;
      }
      const { overrides: deeper, propValues, ownedSlots, ...own } = props;
      if (Array.isArray(ownedSlots) && ownedSlots.length > 0) ctx.miss('Slots changed in instances inside instances');
      const here = [...path, sourceId];
      const nested = isFrame(source) && source.kind === 'INSTANCE' ? shownIn(source, { ...kept, ...own }, values) : null;
      const inner = nested === null ? undefined : doc.nodes[nested];
      // One swapped for another component lays out as that one does.
      const before = { ...source, ...(isFrame(inner) ? { layoutMode: inner.layoutMode } : {}), ...kept, ...links(source, kept) } as LayerNode;
      write(here, before, own);
      if (!isFrame(source) || source.kind !== 'INSTANCE') continue;
      if (propValues && nested) {
        const changes = Object.fromEntries(Object.entries(propValues as Props).filter(([key, value]) => ((kept.propValues as Props | undefined)?.[key] ?? source.propValues[key]) !== value));
        const assignments = ctx.assignments(changes, nested);
        if (assignments.length > 0) entry(here).componentPropAssignments = assignments;
      }
      if (deeper && nested) level(deeper as InstanceOverrides, mergeOverrides(source.overrides, kept.overrides as InstanceOverrides | undefined), { ...source.propValues, ...(kept.propValues as Props | undefined), ...(propValues as Props | undefined) }, nested, here, before, depth + 1);
    }
  };
  /** The component a nested instance shows, with what is changed in it. */
  const shownIn = (source: FrameNode, props: Props, values: Props): NodeId | null => {
    // A value the instance it is in gives a property for it comes before what is changed on the layer.
    const ref = source.propRefs.componentId;
    const chosen = ref ? values[ref] : undefined;
    const id = typeof chosen === 'string' && isFrame(doc.nodes[chosen]) ? chosen : ((props.componentId as NodeId | undefined) ?? source.componentId);
    return id !== null && isFrame(doc.nodes[id]) ? id : null;
  };

  const component = instance.componentId === null ? undefined : doc.nodes[instance.componentId];
  if (!isFrame(component)) return [];
  level(instance.overrides, {}, instance.propValues, component.id, [], null, 0);

  // Sizes given to layers in it. A layer the layout sizes, or one its frame's new size moved, has none of its own.
  const sized = (mirrorOf: NodeId, sourceParent: NodeId, path: readonly NodeId[], owner: NodeId, settled: boolean): void => {
    for (const sourceId of getChildIds(doc, sourceParent)) {
      const source = doc.nodes[sourceId];
      const node = doc.nodes[mirrorId(owner, sourceId)];
      if (!isLayer(source) || !isLayer(node) || node.parentId !== mirrorOf) continue;
      const here = [...path, sourceId];
      let from: LayerNode = source;
      if (isFrame(source) && isFrame(node) && source.componentId !== node.componentId && node.componentId !== null) {
        const old = source.componentId === null ? undefined : doc.nodes[source.componentId];
        const now = doc.nodes[node.componentId];
        if (isLayer(old) && isLayer(now)) from = { ...source, width: source.width === old.width ? now.width : source.width, height: source.height === old.height ? now.height : source.height } as LayerNode;
      }
      const same = Math.abs(node.width - from.width) < 0.01 && Math.abs(node.height - from.height) < 0.01;
      const parent = doc.nodes[mirrorOf];
      const inFlow = isFrame(parent) && parent.layoutMode !== 'NONE' && node.layoutPositioning !== 'ABSOLUTE';
      // Hugging its content sizes only what lays out content that shows.
      const empty = isFrame(node) && getChildIds(doc, node.id).every((id) => {
        const child = doc.nodes[id];
        return isLayer(child) && (!child.visible || child.layoutPositioning === 'ABSOLUTE');
      });
      const hugs = isFrame(node) && (node.layoutMode === 'NONE' || empty) ? ['FIXED', 'HUG'] : ['FIXED'];
      // Filling a frame that hugs, a layer has a size of its own that the frame follows.
      const own = (axis: 'layoutSizingHorizontal' | 'layoutSizingVertical'): boolean => hugs.includes(node[axis]) || (node[axis] === 'FILL' && inFlow && isFrame(parent) && parent[axis] === 'HUG');
      // An instance shown as another component has that one's size, which is given to be sure of it.
      const swappedSize = from !== source && (node.width !== source.width || node.height !== source.height);
      const holds = node.type !== 'GROUP' && node.type !== 'BOOLEAN_OPERATION' && (node.type !== 'TEXT' || node.textAutoResize === 'NONE') && !(inFlow && isFrame(parent) && parent.counterAxisAlignItems === 'STRETCH');
      // One that is fixed one way and hugs the other has its own size where the fixed one differs.
      const wider = Math.abs(node.width - from.width) >= 0.01 && own('layoutSizingHorizontal');
      const taller = Math.abs(node.height - from.height) >= 0.01 && own('layoutSizingVertical');
      const free = holds && (wider || taller || (swappedSize && own('layoutSizingHorizontal') && own('layoutSizingVertical')));
      // One whose sizing is changed here, to a fixed size, has the size it had then.
      const written = entries.get(here.join('/'));
      const fixed = written !== undefined && FIG_SIZING.some((field) => written[field] !== undefined) && (node.layoutSizingHorizontal === 'FIXED' || node.layoutSizingVertical === 'FIXED');
      if ((free || (fixed && node.type !== 'TEXT')) && (settled || inFlow)) entry(here).size = { x: node.width, y: node.height };
      if (isFrame(node) && node.kind === 'INSTANCE') {
        // What an instance in it holds is that instance's, one step further along the path.
        const shown = node.componentId === null ? undefined : doc.nodes[node.componentId];
        if (isFrame(shown)) sized(node.id, shown.id, here, node.id, node.width === shown.width && node.height === shown.height);
      } else sized(node.id, sourceId, path, owner, same && (settled || inFlow));
    }
  };
  sized(instance.id, component.id, [], instance.id, instance.width === component.width && instance.height === component.height);

  // What the instance has of its own is on its node; Figma keeps it with its changes too.
  const root: KiwiObject = {};
  if (instance.name !== component.name) root.name = instance.name;
  if (instance.opacity !== component.opacity) root.opacity = instance.opacity;
  if (instance.blendMode !== component.blendMode) root.blendMode = instance.blendMode === 'NORMAL' ? 'PASS_THROUGH' : instance.blendMode;
  if (instance.visible !== component.visible) root.visible = instance.visible;
  if (instance.width !== component.width || instance.height !== component.height) root.size = { x: instance.width, y: instance.height };
  if (Object.keys(root).length > 0) Object.assign(entry([component.id]), root);
  return [...entries.values()];
}

/** What an instance takes from its component for its own look. */
const pick = (component: LayerNode): Props => Object.fromEntries(ROOT_OVERRIDABLE.filter((key) => key in component).map((key) => [key, (component as unknown as Props)[key]]));

/** A layer's links beside values already changed on it. */
function links(source: LayerNode, kept: Props): Pick<LayerNode, 'styleRefs' | 'boundVariables'> {
  const beside = refsBeside(source.styleRefs, source.boundVariables, kept);
  return { styleRefs: (kept.styleRefs as StyleRefs | undefined) ?? beside.styleRefs, boundVariables: (kept.boundVariables as Record<string, string> | undefined) ?? beside.boundVariables };
}
