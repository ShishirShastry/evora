import { OVERRIDABLE, ROOT_OVERRIDABLE } from '../components/instances';
import { isFrame, isLayer, type DesignNode, type LayerNode, type NodeId, type StyleRefs } from '../document/schema';
import { refsBeside, STYLE_TARGETS } from '../tokens/tokens';
import { figBindingsIn } from './figBindings';
import type { FigAssignments } from './figComponentProps';
import { FIG_SIZING, figArcIn, figSizingIn } from './figInside';
import { miterAngleOfLimit } from '../vector/strokeStyle';
import { figLanguageIn } from './figText';
import { guidKey, isNoGuid, list, num, obj, str } from './figFields';
import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * Changes made inside instances, as `.fig` files keep them, read into the
 * overrides of this application.
 *
 * An instance's `symbolData.symbolOverrides` are nodes that hold only what
 * differs, each with the path to the layer it changes (`guidPath`): the
 * layer in the component, or the instances on the way to it from the outside
 * in; the component itself stands for the instance. A layer is named by its
 * GUID or, in the components of libraries, by its `overrideKey`, which it
 * keeps from the library's own file.
 *
 * A link to a variable wins over a value given further out, until an entry
 * without a variable takes it away (`variable-override-precedence.fig`,
 * whose four cases were checked with what Figma shows).
 */

type Props = Record<string, unknown>;
type Overrides = Record<NodeId, Props>;

// ------------------------------------------------------------------ finding the layer

/** The nodes of a file, by GUID, and how paths of overrides find them. */
export class FigTree {
  private readonly byKey = new Map<string, KiwiObject>();
  private readonly inside = new Map<string, Map<string, string>>();

  constructor(
    changes: readonly KiwiObject[],
    private readonly children: ReadonlyMap<string, readonly KiwiObject[]>,
  ) {
    for (const change of changes) this.byKey.set(guidKey(change.guid), change);
  }

  node(key: string): KiwiObject | undefined {
    return this.byKey.get(key);
  }

  /** The component an instance shows. */
  symbolOf(instance: KiwiObject): string {
    return guidKey(obj(instance.symbolData).symbolID);
  }

  /** The layers of a component by what a path may call them: their GUID, or their override key. */
  private layersOf(symbol: string): Map<string, string> {
    const known = this.inside.get(symbol);
    if (known) return known;
    const guids = new Map<string, string>();
    const keys = new Map<string, string>();
    const seen = new Set<string>();
    const stack = [...(this.children.get(symbol) ?? [])];
    while (stack.length > 0) {
      const change = stack.pop() as KiwiObject;
      const key = guidKey(change.guid);
      if (seen.has(key)) continue;
      seen.add(key);
      guids.set(key, key);
      if (change.overrideKey && !isNoGuid(change.overrideKey) && !keys.has(guidKey(change.overrideKey))) keys.set(guidKey(change.overrideKey), key);
      stack.push(...(this.children.get(key) ?? []));
    }
    const out = new Map([...keys, ...guids]);
    this.inside.set(symbol, out);
    return out;
  }

  /**
   * The layers along an override's path, as GUID keys: the component's own
   * for the instance itself. `swapped` gives the component an instance on
   * the way shows instead of its own. Null when a layer is no longer there.
   */
  resolve(symbol: string, path: readonly string[], swapped: (path: readonly string[]) => string | undefined): string[] | null {
    const component = this.byKey.get(symbol);
    const isItself = (step: string, key: string, change: KiwiObject | undefined): boolean => step === key || (change?.overrideKey !== undefined && !isNoGuid(change.overrideKey) && guidKey(change.overrideKey) === step);
    if (path.length === 1 && !this.layersOf(symbol).has(path[0] as string) && isItself(path[0] as string, symbol, component)) return [symbol];
    const out: string[] = [];
    // The components the next step may be in: the one shown, and the one it was swapped for.
    let within: string[] = [symbol];
    for (let i = 0; i < path.length; i++) {
      const step = path[i] as string;
      // The component of an instance inside, at the end of a path, is that instance.
      if (i > 0 && i === path.length - 1 && within.some((key) => isItself(step, key, this.byKey.get(key)))) break;
      let key: string | undefined;
      for (const holder of within) key ??= this.layersOf(holder).get(step);
      if (!key && this.byKey.has(step)) key = step;
      if (!key) return null;
      out.push(key);
      const node = this.byKey.get(key) as KiwiObject;
      if (node.type !== 'INSTANCE') within = [];
      else {
        const other = swapped(out);
        within = [...(other ? [other] : []), this.symbolOf(node)];
      }
    }
    return out;
  }
}

// ------------------------------------------------------------------ one change

/** What the reader of a file gives for reading a change: the same conversions its layers are read with. */
export interface FigOverrideContext {
  tree: FigTree;
  nodes: Readonly<Record<NodeId, DesignNode>>;
  /** The variables of the file. */
  hasVariable(id: string): boolean;
  idOf(key: string): NodeId;
  aliasOf(data: KiwiValue | undefined): string | null;
  styleRef(value: KiwiValue | undefined): string | undefined;
  /** Paints and effects; their links to variables go in `bound`. */
  paints(values: KiwiValue | undefined, key: 'fills' | 'strokes', bound: Record<string, string>): Promise<unknown[]>;
  effects(values: KiwiValue | undefined, bound: Record<string, string>): unknown[];
  grids(values: KiwiValue | undefined, bound: Record<string, string>): unknown[];
  /** The type settings, text and styled parts of a text's node. */
  text(change: KiwiObject): Promise<Props>;
  blendMode(change: KiwiObject): unknown;
  modes(change: KiwiObject): Record<string, string>;
  reactions(values: KiwiValue | undefined): unknown[];
  assignments(values: KiwiValue | undefined): FigAssignments;
  miss(what: string): void;
}

/** What Figma works out for itself again (geometry, measured text, versions), or changes nothing that shows: not a change of the designer's. */
const DERIVED = new Set(['guid', 'guidPath', 'derivedTextData', 'fillGeometry', 'strokeGeometry', 'fontVersion', 'textUserLayoutVersion', 'textExplicitLayoutVersion', 'fontVariations', 'textBidiVersion', 'textTracking', 'autoRename', 'emojiImageSet', 'editInfo', 'overrideLevel', 'overrideKey', 'stackLayoutVersion', 'userFacingVersion', 'version', 'thumbnailInfo', 'derivedSymbolData', 'derivedSymbolDataLayoutVersion']);

/** What a text's own fields decide here. */
const TEXT_FIELDS: Record<string, readonly string[]> = {
  textData: ['characters', 'listType', 'styleRanges'],
  fontName: ['fontFamily', 'fontWeight', 'italic'],
  fontSize: ['fontSize'],
  lineHeight: ['lineHeight'],
  letterSpacing: ['letterSpacing'],
  textDecoration: ['textDecoration'],
  textCase: ['textCase'],
  paragraphSpacing: ['paragraphSpacing'],
  textAlignHorizontal: ['textAlign'],
  textAlignVertical: ['verticalAlign'],
  textAutoResize: ['textAutoResize'],
  hyperlink: ['styleRanges'],
};
/** What a change often repeats as it was, which is then no change: kept out, so that the component goes on deciding it. */
const REPEATED = ['layoutSizingHorizontal', 'layoutSizingVertical', 'locked', 'cornerSmoothing', 'arcStart', 'arcSweep', 'arcRatio'] as const;
/** Properties that one change of Figma's gives together. */
const TOGETHER = [['characters', 'listType', 'styleRanges'], ['fontFamily', 'fontWeight', 'italic'], ['cornerRadius', 'cornerRadii']] as const;
const CORNERS = ['rectangleTopLeftCornerRadius', 'rectangleTopRightCornerRadius', 'rectangleBottomRightCornerRadius', 'rectangleBottomLeftCornerRadius'] as const;
const BORDERS = ['borderTopWeight', 'borderRightWeight', 'borderBottomWeight', 'borderLeftWeight'] as const;
const STYLE_FIELDS: Record<string, keyof StyleRefs> = { styleIdForFill: 'fills', styleIdForStrokeFill: 'strokes', styleIdForText: 'text', styleIdForEffect: 'effects', styleIdForGrid: 'grids' };

interface Converted {
  props: Props;
  /** Links to styles given or taken away (null). */
  styles: Partial<Record<keyof StyleRefs, string | null>>;
  /** Links to variables given, and those taken away. */
  bound: Record<string, string>;
  cleared: string[];
}

/** The direction of a layer's own layout, and of the frame it is in. */
interface FigLayoutRound {
  mode: string;
  parentMode: string;
}

/**
 * Reads one change. `before` is the layer's node with the changes further in
 * laid over it. `layout` is null for the instance itself, whose sizing,
 * lock and smoothing are on its own node as well.
 */
async function convert(override: KiwiObject, before: KiwiObject, target: LayerNode, layout: FigLayoutRound | null, ctx: FigOverrideContext): Promise<Converted> {
  const merged: KiwiObject = { ...before, ...override };
  const props: Props = {};
  const styles: Converted['styles'] = {};
  const read = new Set<string>(['size', 'variableConsumptionMap', 'parameterConsumptionMap', 'componentPropAssignments']);
  const has = (key: string): boolean => {
    if (override[key] === undefined) return false;
    read.add(key);
    return true;
  };
  const { bound, cleared } = figBindingsIn({ ...override, rectangleCornerRadiiIndependent: merged.rectangleCornerRadiiIndependent as KiwiValue, borderStrokeWeightsIndependent: merged.borderStrokeWeightsIndependent as KiwiValue }, ctx.aliasOf, ctx.miss);

  if (has('name')) props.name = str(override.name);
  if (has('visible')) props.visible = override.visible !== false;
  if (has('opacity')) props.opacity = num(override.opacity, 1);
  if (has('blendMode')) props.blendMode = ctx.blendMode(override);
  if (has('locked') && layout) props.locked = override.locked === true;
  if (has('cornerSmoothing') && layout) props.cornerSmoothing = Math.min(1, Math.max(0, num(override.cornerSmoothing)));
  if (FIG_SIZING.map(has).some(Boolean) && layout) Object.assign(props, figSizingIn(override, merged, layout.mode, layout.parentMode));
  if (target.type === 'ELLIPSE' && has('arcData')) {
    const at = obj(before.transform);
    Object.assign(props, figArcIn(override, num(at.m00, 1) * num(at.m11, 1) - num(at.m01) * num(at.m10) < 0));
  }
  if (has('strokeWeight')) props.strokeWeight = num(override.strokeWeight, 1);
  if (has('strokeAlign')) props.strokeAlign = ['INSIDE', 'OUTSIDE', 'CENTER'].includes(str(override.strokeAlign)) ? str(override.strokeAlign) : 'INSIDE';
  if (has('strokeCap')) props.strokeCap = ['ROUND', 'SQUARE'].includes(str(override.strokeCap)) ? str(override.strokeCap) : 'NONE';
  if (has('strokeJoin')) props.strokeJoin = ['ROUND', 'BEVEL'].includes(str(override.strokeJoin)) ? str(override.strokeJoin) : 'MITER';
  if (has('miterLimit')) props.strokeMiterAngle = Math.round(miterAngleOfLimit(Math.max(1, num(override.miterLimit, 10))) * 1000) / 1000;
  if (has('dashPattern')) props.dashPattern = list(override.dashPattern).map((value) => num(value));
  if (has('stackPositioning')) props.layoutPositioning = str(override.stackPositioning) === 'ABSOLUTE' ? 'ABSOLUTE' : 'AUTO';
  if (has('frameMaskDisabled')) props.clipsContent = override.frameMaskDisabled !== true;
  if (has('prototypeInteractions')) props.reactions = ctx.reactions(override.prototypeInteractions);
  if (has('overriddenSymbolID') && !isNoGuid(override.overriddenSymbolID)) props.componentId = ctx.idOf(guidKey(override.overriddenSymbolID));
  if (has('variableModeBySetMap')) props.variableModes = ctx.modes(override);

  // The weights of the sides count only where the sides are independent: by this change, or already in the component.
  const sides = BORDERS.map((key) => has(key)).some(Boolean);
  if (has('borderStrokeWeightsIndependent') && override.borderStrokeWeightsIndependent === false) props.strokeSides = null;
  else if (override.borderStrokeWeightsIndependent === true || (target.strokeSides !== null && sides)) {
    // A side that neither names has no stroke, as in the component itself.
    const base = target.strokeSides ?? { top: num(before.borderTopWeight), right: num(before.borderRightWeight), bottom: num(before.borderBottomWeight), left: num(before.borderLeftWeight) };
    props.strokeSides = { top: num(override.borderTopWeight, base.top), right: num(override.borderRightWeight, base.right), bottom: num(override.borderBottomWeight, base.bottom), left: num(override.borderLeftWeight, base.left) };
  }
  const corners = CORNERS.map((key) => has(key)).some(Boolean);
  if (has('cornerRadius')) props.cornerRadius = num(override.cornerRadius);
  if (has('rectangleCornerRadiiIndependent') || corners) {
    const radii = CORNERS.map((key) => num(merged[key], num(merged.cornerRadius)));
    if (merged.rectangleCornerRadiiIndependent === true) props.cornerRadii = radii;
    else {
      if (override.rectangleCornerRadiiIndependent === false) props.cornerRadii = null;
      // Four corners changed alike, without the radius for all of them.
      if (corners && override.cornerRadius === undefined && radii.every((radius) => radius === radii[0])) props.cornerRadius = radii[0];
    }
  }

  if (has('fillPaints')) props.fills = await ctx.paints(override.fillPaints, 'fills', bound);
  if (has('strokePaints')) props.strokes = await ctx.paints(override.strokePaints, 'strokes', bound);
  if (has('effects')) props.effects = ctx.effects(override.effects, bound);
  if (has('layoutGrids') && target.type === 'FRAME') props.layoutGrids = ctx.grids(override.layoutGrids, bound);
  for (const field in STYLE_FIELDS) {
    if (!has(field)) continue;
    const ref = STYLE_FIELDS[field] as keyof StyleRefs;
    const style = ctx.styleRef(override[field]);
    if (style) styles[ref] = style;
    else if (isNoGuid(obj(override[field]).guid) || !obj(override[field]).guid) styles[ref] = null;
  }

  if (Object.keys(TEXT_FIELDS).map(has).some(Boolean) && target.type === 'TEXT') {
    const text = await ctx.text(merged);
    for (const [field, keys] of Object.entries(TEXT_FIELDS)) if (override[field] !== undefined) for (const key of keys) props[key] = text[key];
    if (override.textData !== undefined && text.direction !== (target.direction ?? 'AUTO')) props.direction = text.direction;
    // Spacing and leading kept as a share of the font's size follow it.
    if (override.fontSize !== undefined) {
      for (const field of ['lineHeight', 'letterSpacing']) if (['PERCENT', 'RAW'].includes(str(obj(merged[field]).units)) && text[field] !== null) props[field] = text[field];
    }
  }

  if (target.type === 'TEXT') {
    const language = figLanguageIn(override);
    if (language !== undefined) {
      props.language = language;
      read.add('textLanguage').add('pluginData');
    }
  }

  if (target.type === 'FRAME') {
    if (has('stackSpacing')) props.itemSpacing = num(override.stackSpacing);
    if (has('stackCounterSpacing')) props.counterAxisSpacing = num(override.stackCounterSpacing);
    if (has('gridColumnGap')) props.itemSpacing = num(override.gridColumnGap);
    if (has('gridRowGap')) props.counterAxisSpacing = num(override.gridRowGap);
    // A right or bottom padding that the file does not give is 0, whatever the left and top ones are.
    if (has('stackHorizontalPadding')) {
      props.paddingLeft = num(override.stackHorizontalPadding);
      if (merged.stackPaddingRight === undefined) props.paddingRight = 0;
    }
    if (has('stackVerticalPadding')) {
      props.paddingTop = num(override.stackVerticalPadding);
      if (merged.stackPaddingBottom === undefined) props.paddingBottom = 0;
    }
    if (has('stackPaddingRight')) props.paddingRight = num(override.stackPaddingRight);
    if (has('stackPaddingBottom')) props.paddingBottom = num(override.stackPaddingBottom);
    if (has('stackPrimaryAlignItems')) {
      const align = str(override.stackPrimaryAlignItems);
      props.primaryAxisAlignItems = align.startsWith('SPACE') ? 'SPACE_BETWEEN' : ['CENTER', 'MAX'].includes(align) ? align : 'MIN';
    }
    if (has('stackCounterAlignItems')) {
      const align = str(override.stackCounterAlignItems);
      props.counterAxisAlignItems = ['CENTER', 'MAX', 'STRETCH', 'BASELINE'].includes(align) ? align : 'MIN';
    }
    if (target.kind === 'INSTANCE' || target.kind === 'COMPONENT') {
      if (has('stackCounterAlignContent')) props.counterAxisAlignContent = str(override.stackCounterAlignContent) === 'SPACE_BETWEEN' ? 'SPACE_BETWEEN' : 'AUTO';
    }
  }

  for (const key of Object.keys(override)) {
    if (override[key] === undefined || DERIVED.has(key) || read.has(key)) continue;
    ctx.miss(`Changes made inside instances to “${key}” (shown as their component has them)`);
  }
  return { props, styles, bound, cleared };
}

// ------------------------------------------------------------------ all the changes of the file

/** An instance of the file whose changes are read. */
export interface FigInstance {
  id: NodeId;
  /** Its GUID, as a key. */
  key: string;
  change: KiwiObject;
}

export interface FigInstanceRead {
  overrides: Overrides;
  values: Record<string, boolean | string>;
  /** Slots of the instance with content of their own, with the GUID of the frame that holds it. */
  slots: FigAssignments['slots'];
  /** Sizes given to layers inside: the path of mirrors to the layer. */
  sizes: { chain: NodeId[]; width: number; height: number }[];
}

interface Entry {
  path: string[];
  raw: KiwiObject;
  assignments: FigAssignments | null;
  converted?: Converted;
}

type Links = { refs: StyleRefs; bound: Record<string, string> };

/** Reads the changes made in each instance of a file. */
export class FigOverrideReader {
  private readonly entries = new Map<string, Map<string, Entry>>();
  private readonly own = new Map<string, FigAssignments>();

  constructor(private readonly ctx: FigOverrideContext) {}

  /** The values an instance's own node gives its properties. */
  private assignments(key: string): FigAssignments {
    let out = this.own.get(key);
    if (!out) {
      out = this.ctx.assignments(this.ctx.tree.node(key)?.componentPropAssignments);
      this.own.set(key, out);
    }
    return out;
  }

  /** The component a layer is swapped for by the values its instance gives properties. */
  private byProperty(layer: string, values: Record<string, boolean | string> | undefined): string | undefined {
    const node = this.ctx.nodes[this.ctx.idOf(layer)];
    const ref = isLayer(node) ? node.propRefs.componentId : undefined;
    const value = ref ? values?.[ref] : undefined;
    return typeof value === 'string' ? this.symbolKeys.get(value) : undefined;
  }
  /** The GUIDs of the file's components, by their IDs here. */
  private readonly symbolKeys = new Map<NodeId, string>();
  noteSymbol(id: NodeId, key: string): void {
    this.symbolKeys.set(id, key);
  }

  /** The changes an instance holds, by the path to each layer. */
  private entriesOf(key: string): Map<string, Entry> {
    const known = this.entries.get(key);
    if (known) return known;
    const out = new Map<string, Entry>();
    this.entries.set(key, out);
    const change = this.ctx.tree.node(key);
    if (!change) return out;
    const symbol = this.ctx.tree.symbolOf(change);
    const swapped = (path: readonly string[]): string | undefined => {
      const at = out.get(path.join('/'))?.raw.overriddenSymbolID;
      if (at && !isNoGuid(at)) return guidKey(at);
      const layer = path[path.length - 1] as string;
      const holder = path.slice(0, -1);
      const values = holder.length === 0 ? this.assignments(key).values : { ...this.assignments(holder[holder.length - 1] as string).values, ...out.get(holder.join('/'))?.assignments?.values };
      return this.byProperty(layer, values);
    };
    // Shorter paths first: what an instance is swapped for decides what the paths through it mean.
    const raws = list(obj(change.symbolData).symbolOverrides)
      .map(obj)
      .map((raw) => ({ raw, guids: list(obj(raw.guidPath).guids).map(guidKey) }))
      .filter((entry) => entry.guids.length > 0)
      .sort((a, b) => a.guids.length - b.guids.length);
    for (const { raw, guids } of raws) {
      const path = this.ctx.tree.resolve(symbol, guids, swapped);
      // A change to a layer the component no longer has: Figma keeps it, and shows nothing of it.
      if (!path) continue;
      const at = path.join('/');
      const before = out.get(at);
      out.set(at, { path, raw: before ? { ...before.raw, ...raw } : raw, assignments: raw.componentPropAssignments ? this.ctx.assignments(raw.componentPropAssignments) : (before?.assignments ?? null) });
    }
    // An instance swapped for another component is sized in Auto Layout as that one is, where the swap does not say how:
    // what an instance further in gave it was for the component shown there.
    for (const [at, entry] of out) {
      const { raw } = entry;
      if (!raw.overriddenSymbolID || isNoGuid(raw.overriddenSymbolID)) continue;
      const further = this.levels(entry).filter((level) => level.raw.overriddenSymbolID && !isNoGuid(level.raw.overriddenSymbolID) && guidKey(level.raw.overriddenSymbolID) !== guidKey(raw.overriddenSymbolID as KiwiValue));
      const shown = this.ctx.tree.node(guidKey(raw.overriddenSymbolID));
      if (!shown || !['HORIZONTAL', 'VERTICAL'].includes(str(shown.stackMode))) continue;
      const sizing: KiwiObject = {};
      for (const [field, usual] of [['stackPrimarySizing', 'RESIZE_TO_FIT'], ['stackCounterSizing', 'FIXED']] as const) {
        if (raw[field] === undefined && further.some((level) => level.raw[field] !== undefined)) sizing[field] = shown[field] ?? usual;
      }
      if (Object.keys(sizing).length > 0) out.set(at, { ...entry, raw: { ...raw, ...sizing } });
    }
    return out;
  }

  /** The changes to a layer from the inside out: those of each instance on the way to it, then `entry`. */
  private levels(entry: Entry): Entry[] {
    const out: Entry[] = [];
    for (let i = entry.path.length - 2; i >= 0; i--) {
      const holder = entry.path[i] as string;
      const rest = entry.path.slice(i + 1);
      const inner = this.entriesOf(holder);
      const found = inner.get(rest.join('/'));
      if (found) out.push(found);
    }
    // An instance inside: the changes its own node makes to itself.
    const last = entry.path[entry.path.length - 1] as string;
    const node = this.ctx.tree.node(last);
    if (node?.type === 'INSTANCE') {
      const itself = this.entriesOf(last).get(this.ctx.tree.symbolOf(node));
      if (itself) out.unshift(itself);
    }
    return out;
  }

  private async converted(entry: Entry, before: KiwiObject, target: LayerNode, layout: FigLayoutRound | null): Promise<Converted> {
    entry.converted ??= await convert(entry.raw, before, target, layout, this.ctx);
    return entry.converted;
  }

  /** The links of a layer after a change, and the values of the change that a link still wins over. */
  private apply(links: Links, change: Converted): { links: Links; stale: Set<string> } {
    const bound = { ...links.bound };
    for (const key of change.cleared) delete bound[key];
    // Paints, effects and grids carry their links: new ones replace them.
    for (const key in bound) {
      const prop = key.split('.')[0] as string;
      if (['fills', 'strokes', 'effects', 'layoutGrids'].includes(prop) && prop in change.props) delete bound[key];
    }
    Object.assign(bound, change.bound);
    const stale = new Set<string>();
    for (const key in bound) {
      const prop = key.split('.')[0] as string;
      if (prop in change.props && !['fills', 'strokes', 'effects', 'layoutGrids'].includes(prop) && this.ctx.hasVariable(bound[key] as string)) stale.add(prop);
    }
    // A radius for each corner that is not linked keeps its value.
    for (const prop of ['cornerRadii', 'strokeSides']) if (stale.has(prop)) stale.delete(prop);
    const refs: StyleRefs = { ...links.refs };
    for (const ref in STYLE_TARGETS) {
      const name = ref as keyof StyleRefs;
      if (STYLE_TARGETS[name].keys.some((key) => key in change.props && !stale.has(key))) delete refs[name];
      const given = change.styles[name];
      if (given) refs[name] = given;
      else if (given === null) delete refs[name];
    }
    return { links: { refs, bound }, stale };
  }

  /** Reads one instance: what is changed in it, and what its properties are set to. */
  async read(instance: FigInstance): Promise<FigInstanceRead> {
    const { ctx } = this;
    const overrides: Overrides = {};
    const sizes: FigInstanceRead['sizes'] = [];
    const symbol = ctx.tree.symbolOf(instance.change);
    for (const entry of this.entriesOf(instance.key).values()) {
      const { path, raw } = entry;
      const targetKey = path[path.length - 1] as string;
      const itself = path.length === 1 && targetKey === symbol;
      const source = ctx.nodes[ctx.idOf(targetKey)];
      if (!isLayer(source)) continue;
      const ids = path.map((key) => ctx.idOf(key));
      // The place and size of a layer in an instance belong to the instance, so it is given once its layers are made.
      if (raw.size && !itself) sizes.push({ chain: [instance.id, ...ids], width: Math.max(0.01, num(obj(raw.size).x, 1)), height: Math.max(0.01, num(obj(raw.size).y, 1)) });

      // The layer's node and links as they are before this change.
      const levels = this.levels(entry);
      let before: KiwiObject = ctx.tree.node(targetKey) ?? {};
      // An instance's own look is kept by the component it shows; whether it shows, its name and the like by the layer.
      const shown = isFrame(source) && source.kind === 'INSTANCE' ? this.shownBy(instance.key, path, raw) : null;
      const outer = itself ? ctx.nodes[instance.id] : source;
      // What such an instance's node does not say is as its component has it.
      if (shown) before = { ...ctx.tree.node(shown), ...before };
      const own = shown ? ctx.tree.node(shown) : before;
      const layout = itself ? null : { mode: str(own?.stackMode, 'NONE'), parentMode: str(ctx.tree.node(guidKey(obj(before.parentIndex).guid))?.stackMode, 'NONE') };
      // One swapped for another component has that one's look: what its own node says is the look of the one it showed
      // there, apart from what it changed itself (which `levels` holds).
      const swapped = shown !== null && shown !== ctx.tree.symbolOf(ctx.tree.node(targetKey) as KiwiObject);
      let links: Links = itself || shown ? withLook(isLayer(outer) ? outer : source, itself ? source : ctx.nodes[ctx.idOf(shown as string)], !itself && !swapped) : { refs: source.styleRefs, bound: { ...source.boundVariables } };
      for (const level of levels) {
        links = this.apply(links, await this.converted(level, before, source, layout)).links;
        before = { ...before, ...level.raw };
      }
      const change = await this.converted(entry, before, source, layout);
      const after = this.apply(links, change);
      const props: Props = {};
      for (const key in change.props) if (!after.stale.has(key)) props[key] = change.props[key];
      // Its links are given whole, where they are not what the component's become beside the changed values.
      const implied = levels.length === 0 ? refsBeside(links.refs, links.bound, props) : { styleRefs: links.refs, boundVariables: links.bound };
      if (!same(implied.styleRefs, after.links.refs)) props.styleRefs = after.links.refs;
      if (!same(implied.boundVariables, after.links.bound)) props.boundVariables = after.links.bound;

      if (entry.assignments && !itself) {
        // An override holds every value the instance has there: those the component or a change further in gave stay.
        const further = levels.map((level) => level.assignments?.values ?? {});
        if (Object.keys(entry.assignments.values).length > 0) props.propValues = Object.assign({}, this.assignments(targetKey).values, ...further, entry.assignments.values) as Props;
        if (entry.assignments.slots.length > 0) ctx.miss('Slots filled in instances inside other instances (shown as their component has them)');
      }

      // Figma changes a font, or a text with its lists, as one: what stays as it was is not a change here.
      const component = shown ? ctx.nodes[ctx.idOf(shown)] : undefined;
      for (const bundle of TOGETHER) {
        const alike: string[] = [];
        for (const key of bundle) {
          if (!(key in props)) continue;
          // What it is before this change: as an instance further in has it, or as in the component.
          let value = ((component && ROOT_OVERRIDABLE.includes(key) ? component : source) as unknown as Props)[key];
          for (const level of levels) if (level.converted && key in level.converted.props) value = level.converted.props[key];
          if (JSON.stringify(props[key]) === JSON.stringify(value)) alike.push(key);
        }
        if (alike.length < bundle.filter((key) => key in props).length) for (const key of alike) delete props[key];
      }

      for (const key of raw.hyperlink !== undefined && raw.textData === undefined ? [...REPEATED, 'styleRanges'] : REPEATED) {
        if (!(key in props)) continue;
        let value = (source as unknown as Props)[key];
        for (const level of levels) if (level.converted && key in level.converted.props) value = level.converted.props[key];
        if (JSON.stringify(props[key]) === JSON.stringify(value) || (key === 'cornerSmoothing' && !props[key] && !value)) delete props[key];
      }

      const look: Props = {};
      const rest: Props = {};
      for (const key in props) {
        if (itself || shown) {
          if (ROOT_OVERRIDABLE.includes(key) || key === 'styleRefs' || key === 'boundVariables') look[key] = props[key];
          else if (!itself && OVERRIDABLE.includes(key)) rest[key] = props[key];
        } else rest[key] = props[key];
      }
      if (itself) put(overrides, ids, look);
      else {
        put(overrides, ids, rest);
        if (shown) put(overrides, [...ids, ctx.idOf(shown)], look);
      }
    }
    const assigned = this.assignments(instance.key);
    return { overrides, values: { ...assigned.values }, slots: assigned.slots, sizes };
  }

  /** The component an instance inside another shows there. */
  private shownBy(key: string, path: readonly string[], raw: KiwiObject): string | null {
    const last = path[path.length - 1] as string;
    if (raw.overriddenSymbolID && !isNoGuid(raw.overriddenSymbolID)) return guidKey(raw.overriddenSymbolID);
    for (let i = path.length - 2; i >= 0; i--) {
      const inner = this.entriesOf(path[i] as string).get(path.slice(i + 1).join('/'))?.raw.overriddenSymbolID;
      if (inner && !isNoGuid(inner)) return guidKey(inner);
    }
    const holder = path.length > 1 ? (path[path.length - 2] as string) : null;
    const values = holder === null ? this.assignments(key).values : { ...this.assignments(holder).values, ...this.entriesOf(key).get(path.slice(0, -1).join('/'))?.assignments?.values };
    const node = this.ctx.tree.node(last);
    return this.byProperty(last, values) ?? (node ? this.ctx.tree.symbolOf(node) : null);
  }
}

/** The links of an instance: its own, with those of its component for what it takes from it (`ownFirst`: where it has none). */
function withLook(instance: LayerNode, component: DesignNode | undefined, ownFirst: boolean): Links {
  const isLook = (key: string): boolean => ROOT_OVERRIDABLE.includes(key.split('.')[0] as string);
  const refs: StyleRefs = { ...instance.styleRefs };
  const bound: Record<string, string> = { ...instance.boundVariables };
  if (!ownFirst) {
    for (const ref of ['fills', 'strokes', 'effects'] as const) delete refs[ref];
    for (const key in bound) if (isLook(key)) delete bound[key];
  }
  if (isLayer(component)) {
    for (const ref of ['fills', 'strokes', 'effects'] as const) if (component.styleRefs[ref]) refs[ref] ??= component.styleRefs[ref];
    for (const key in component.boundVariables) if (isLook(key)) bound[key] ??= component.boundVariables[key] as string;
  }
  return { refs, bound };
}

const sorted = (value: object): string => JSON.stringify(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1)));
const same = (a: object, b: object): boolean => sorted(a) === sorted(b);

/** Lays properties over what a path of overrides has: { [inner]: { overrides: { [layer]: … } } }. */
function put(overrides: Overrides, path: readonly NodeId[], props: Props): void {
  if (Object.keys(props).length === 0) return;
  let level = overrides;
  for (const step of path.slice(0, -1)) {
    const entry = { ...(level[step] ?? {}) };
    const deeper: Overrides = { ...((entry.overrides as Overrides | undefined) ?? {}) };
    entry.overrides = deeper;
    level[step] = entry;
    level = deeper;
  }
  const last = path[path.length - 1] as NodeId;
  level[last] = { ...(level[last] ?? {}), ...props };
}
