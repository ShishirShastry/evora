import { patchNodes } from '../document/mutate';
import { isLayer, type Document, type Effect, type LayerNode, type LayerPatch, type NodeId, type Paint, type RGB, type StyleRefs, type TextNode } from '../document/schema';
import { getChildIds } from '../scene/tree';
import { applyStyle, bindVariable } from './tokens';

/**
 * Figma's "Selection colors": every colour used by the selected layers and
 * everything inside them — solid fills and strokes, each stop of a gradient,
 * the colours of shadows and noise, and the colours of parts of a text and of
 * its underline — grouped into one entry per colour. A colour that comes from
 * a style or a variable is listed as that style or variable instead, so a
 * designer can swap it for another; a raw colour can be changed everywhere in
 * the selection at once.
 */

/** Where a colour sits in a layer, as a path: "fills.0", "fills.0.stops.1", "effects.2.color", "styleRanges.3.color", "textDecorationColor". */
export interface ColorRef {
  nodeId: NodeId;
  path: string;
}

/** What a colour is used for, as Figma's list says it. */
export type ColorUse = 'fill' | 'stroke' | 'effect' | 'text';

export interface SelectionColor {
  /** "raw:rrggbbaa", "style:<id>" or "variable:<id>": stable while the colour is edited, so a row keeps its place. */
  key: string;
  kind: 'raw' | 'style' | 'variable';
  /** The colour shown: the raw colour, or the colour the style or variable gives the first layer using it. */
  color: RGB;
  opacity: number;
  /** RRGGBB, upper case. */
  hex: string;
  styleId?: string;
  variableId?: string;
  /** The style's or the variable's name. */
  name?: string;
  /** How many times the colour is used: once per paint, stop, effect or text part (a style: once per layer property that uses it). */
  count: number;
  /**
   * Each use. For a raw colour or a variable, where the colour sits; for a
   * style, the layer property that refers to it ("fills", "strokes", "effects").
   */
  refs: ColorRef[];
  /** The layers that use it, in the order they were met. */
  nodeIds: NodeId[];
  uses: ColorUse[];
  /** Some use of it is a stop of a gradient. */
  inGradient: boolean;
}

const byte = (value: number): number => Math.max(0, Math.min(255, Math.round(value * 255)));
const hex2 = (value: number): string => byte(value).toString(16).padStart(2, '0');
/** RRGGBB, upper case. */
export function colorHex(color: RGB): string {
  return `${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`.toUpperCase();
}
const rawKey = (color: RGB, opacity: number): string => `raw:${colorHex(color).toLowerCase()}${hex2(opacity)}`;

const USE_OF: Record<string, ColorUse> = { fills: 'fill', strokes: 'stroke', effects: 'effect', styleRanges: 'text', textDecorationColor: 'text' };

/** The layers of a selection and everything in them, each once, in order: hidden layers are left out, as they paint nothing. */
function layersIn(doc: Document, ids: readonly NodeId[]): LayerNode[] {
  const out: LayerNode[] = [];
  const seen = new Set<NodeId>();
  const visit = (id: NodeId): void => {
    if (seen.has(id)) return;
    seen.add(id);
    const node = doc.nodes[id];
    if (!isLayer(node) || !node.visible) return;
    out.push(node);
    for (const child of getChildIds(doc, id)) visit(child);
  };
  for (const id of ids) visit(id);
  return out;
}

/** Whether some character of a text takes the layer's fills (has no colour of its own). */
function fillsShow(node: TextNode): boolean {
  if (node.characters.length === 0) return true;
  let coloured = 0;
  for (const range of node.styleRanges) if (range.color) coloured += range.end - range.start;
  return coloured < node.characters.length;
}

/** The colours of a layer's effects, each with its path. */
function effectColors(effects: readonly Effect[]): { path: string; color: RGB; opacity: number }[] {
  const out: { path: string; color: RGB; opacity: number }[] = [];
  effects.forEach((effect, index) => {
    if (!effect.visible) return;
    if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') out.push({ path: `effects.${index}.color`, color: effect.color, opacity: effect.opacity });
    if (effect.type === 'NOISE' && effect.noiseType !== 'MULTITONE') {
      out.push({ path: `effects.${index}.color`, color: effect.color, opacity: effect.opacity });
      if (effect.noiseType === 'DUOTONE') out.push({ path: `effects.${index}.secondaryColor`, color: effect.secondaryColor, opacity: effect.secondaryOpacity });
    }
  });
  return out;
}

/** The colours of a list of paints, each with its path: solid paints and every stop of a gradient. Hidden paints are left out. */
function paintColors(prop: 'fills' | 'strokes', paints: readonly Paint[]): { path: string; color: RGB; opacity: number; stop: boolean }[] {
  const out: { path: string; color: RGB; opacity: number; stop: boolean }[] = [];
  paints.forEach((paint, index) => {
    if (!paint.visible) return;
    if (paint.type === 'SOLID') out.push({ path: `${prop}.${index}`, color: paint.color, opacity: paint.opacity, stop: false });
    else if ('stops' in paint) paint.stops.forEach((stop, at) => out.push({ path: `${prop}.${index}.stops.${at}`, color: stop.color, opacity: stop.opacity, stop: true }));
  });
  return out;
}

/** Whether a style property of a layer paints anything (a fill style on a text coloured entirely by its parts does not). */
function styledShows(node: LayerNode, ref: keyof StyleRefs): boolean {
  if (ref === 'fills') return node.type !== 'GROUP' && node.type !== 'LINE' && (node.type !== 'TEXT' || fillsShow(node)) && node.fills.some((paint) => paint.visible);
  if (ref === 'strokes') return node.type !== 'GROUP' && node.strokes.some((paint) => paint.visible);
  if (ref === 'effects') return effectColors(node.effects).length > 0;
  return false;
}

/**
 * Every colour used in the selected layers and everything in them, most used
 * first (then in the order met). Styles and variables come as themselves.
 */
export function collectSelectionColors(doc: Document, ids: readonly NodeId[]): SelectionColor[] {
  const found = new Map<string, SelectionColor>();
  let order = 0;
  const firstSeen = new Map<string, number>();
  const add = (key: string, make: () => Omit<SelectionColor, 'count' | 'refs' | 'nodeIds' | 'uses' | 'inGradient'>, ref: ColorRef, stop: boolean, text = false): void => {
    let entry = found.get(key);
    if (!entry) {
      entry = { ...make(), count: 0, refs: [], nodeIds: [], uses: [], inGradient: false };
      found.set(key, entry);
      firstSeen.set(key, order++);
    }
    entry.count++;
    entry.refs.push(ref);
    if (!entry.nodeIds.includes(ref.nodeId)) entry.nodeIds.push(ref.nodeId);
    // A text's fills are the colour of its glyphs: Figma lists them as text.
    const use = text && ref.path.startsWith('fills') ? 'text' : USE_OF[ref.path.split('.')[0] as string];
    if (use && !entry.uses.includes(use)) entry.uses.push(use);
    if (stop) entry.inGradient = true;
  };
  const raw = (color: RGB, opacity: number) => () => ({ key: rawKey(color, opacity), kind: 'raw' as const, color, opacity, hex: colorHex(color) });

  for (const node of layersIn(doc, ids)) {
    const styled = new Set<keyof StyleRefs>();
    for (const ref of ['fills', 'strokes', 'effects'] as const) {
      const styleId = node.styleRefs[ref];
      const style = styleId ? doc.styles[styleId] : undefined;
      if (!style || (ref === 'effects' ? style.type !== 'EFFECT' : style.type !== 'PAINT')) continue;
      styled.add(ref);
      if (!styledShows(node, ref)) continue;
      const first = ref === 'effects' ? effectColors(node.effects)[0] : paintColors(ref, node[ref])[0];
      const color = first?.color ?? { r: 0, g: 0, b: 0 };
      const opacity = first?.opacity ?? 1;
      add(`style:${style.id}`, () => ({ key: `style:${style.id}`, kind: 'style', color, opacity, hex: colorHex(color), styleId: style.id, name: style.name }), { nodeId: node.id, path: ref }, ref !== 'effects' && paintColors(ref, node[ref]).some((each) => each.stop), node.type === 'TEXT');
    }

    const place = (path: string, color: RGB, opacity: number, stop: boolean): void => {
      const variableId = node.boundVariables[path];
      const variable = variableId ? doc.variables[variableId] : undefined;
      if (variable && variable.type === 'COLOR') {
        add(`variable:${variable.id}`, () => ({ key: `variable:${variable.id}`, kind: 'variable', color, opacity, hex: colorHex(color), variableId: variable.id, name: variable.name }), { nodeId: node.id, path }, stop, node.type === 'TEXT');
      } else {
        add(rawKey(color, opacity), raw(color, opacity), { nodeId: node.id, path }, stop, node.type === 'TEXT');
      }
    };

    if (node.type !== 'GROUP') {
      const textFills = node.type !== 'TEXT' || fillsShow(node);
      if (!styled.has('fills') && node.type !== 'LINE' && textFills) for (const each of paintColors('fills', node.fills)) place(each.path, each.color, each.opacity, each.stop);
      if (!styled.has('strokes')) for (const each of paintColors('strokes', node.strokes)) place(each.path, each.color, each.opacity, each.stop);
    }
    if (!styled.has('effects')) for (const each of effectColors(node.effects)) place(each.path, each.color, each.opacity, false);
    if (node.type === 'TEXT') {
      const underlined = (decoration: string | undefined): boolean => decoration !== undefined && decoration !== 'NONE';
      if (node.textDecorationColor && underlined(node.textDecoration)) place('textDecorationColor', node.textDecorationColor, 1, false);
      node.styleRanges.forEach((range, index) => {
        if (range.color) place(`styleRanges.${index}.color`, range.color, 1, false);
        if (range.textDecorationColor && underlined(range.textDecoration ?? node.textDecoration)) place(`styleRanges.${index}.textDecorationColor`, range.textDecorationColor, 1, false);
      });
    }
  }
  return [...found.values()].sort((a, b) => b.count - a.count || (firstSeen.get(a.key) as number) - (firstSeen.get(b.key) as number));
}

/** Whether the "Selection colours" section applies: several layers, or a layer with others in it. */
export function showsSelectionColors(doc: Document, ids: readonly NodeId[]): boolean {
  return ids.length > 1 || ids.some((id) => getChildIds(doc, id).length > 0);
}

type Props = Record<string, unknown>;

/** Writes a colour (and, where the place has one, an opacity) at a path of a layer. Returns the patch, or null where the path holds no colour. */
function writeColor(node: LayerNode, path: string, color: RGB, opacity: number | undefined): LayerPatch | null {
  const parts = path.split('.');
  const [prop, indexText, field, sub] = parts;
  const index = Number(indexText);
  if (prop === 'fills' || prop === 'strokes') {
    const paints = [...node[prop]];
    const paint = paints[index];
    if (!paint) return null;
    if (field === undefined && paint.type === 'SOLID') paints[index] = { ...paint, color, ...(opacity === undefined ? {} : { opacity }) };
    else if (field === 'stops' && 'stops' in paint && paint.stops[Number(sub)]) {
      const stops = paint.stops.map((stop, at) => (at === Number(sub) ? { ...stop, color, ...(opacity === undefined ? {} : { opacity }) } : stop));
      paints[index] = { ...paint, stops };
    } else return null;
    return { [prop]: paints } as LayerPatch;
  }
  if (prop === 'effects') {
    const effects = [...node.effects];
    const effect = effects[index] as (Effect & Props) | undefined;
    if (!effect || (field !== 'color' && field !== 'secondaryColor') || !(field in effect)) return null;
    const opacityKey = field === 'color' ? 'opacity' : 'secondaryOpacity';
    effects[index] = { ...effect, [field]: color, ...(opacity === undefined ? {} : { [opacityKey]: opacity }) } as Effect;
    return { effects };
  }
  if (node.type !== 'TEXT') return null;
  if (prop === 'textDecorationColor') return { textDecorationColor: color } as LayerPatch;
  if (prop === 'styleRanges' && (field === 'color' || field === 'textDecorationColor')) {
    const ranges = [...node.styleRanges];
    const range = ranges[index];
    if (!range) return null;
    ranges[index] = { ...range, [field]: color };
    return { styleRanges: ranges } as LayerPatch;
  }
  return null;
}

/**
 * Changes a colour wherever it is used: every place in `refs` gets `color`,
 * and `opacity` where the place has an opacity of its own (text colours do
 * not). One document change, so one undo step.
 */
export function recolor(doc: Document, refs: readonly ColorRef[], color: RGB, opacity?: number): Document {
  const patched = new Map<NodeId, LayerNode>();
  for (const ref of refs) {
    const node = patched.get(ref.nodeId) ?? doc.nodes[ref.nodeId];
    if (!isLayer(node)) continue;
    const patch = writeColor(node, ref.path, color, opacity);
    if (patch) patched.set(ref.nodeId, { ...node, ...patch } as LayerNode);
  }
  const patches: Record<NodeId, LayerPatch> = {};
  for (const [id, node] of patched) {
    const before = doc.nodes[id] as unknown as Props;
    const patch: Props = {};
    for (const key of ['fills', 'strokes', 'effects', 'styleRanges', 'textDecorationColor']) {
      const value = (node as unknown as Props)[key];
      if (value !== before[key]) patch[key] = value;
    }
    patches[id] = patch as LayerPatch;
  }
  return patches && Object.keys(patches).length > 0 ? patchNodes(doc, patches) : doc;
}

/** Swaps a style for another of the same kind on every layer property in `refs` (a style entry's refs), or with null detaches it (the layers keep its look). */
export function swapStyle(doc: Document, refs: readonly ColorRef[], styleId: string | null): Document {
  let next = doc;
  for (const ref of refs) {
    if (ref.path !== 'fills' && ref.path !== 'strokes' && ref.path !== 'effects') continue;
    next = applyStyle(next, [ref.nodeId], ref.path, styleId);
  }
  return next;
}

/** Binds every place in `refs` that can take a variable to a colour variable, or with null unbinds them (they keep their colour). */
export function swapVariable(doc: Document, refs: readonly ColorRef[], variableId: string | null): Document {
  let next = doc;
  for (const ref of refs) {
    const key = bindingKey(ref.path);
    if (key) next = bindVariable(next, [ref.nodeId], key, variableId);
  }
  return next;
}

/** The variable binding key of a colour's place, or null where a variable cannot be bound (the colours of parts of a text). */
export function bindingKey(path: string): string | null {
  if (/^(fills|strokes)\.\d+(\.stops\.\d+)?$/.test(path)) return path;
  if (/^effects\.\d+\.color$/.test(path)) return path;
  return null;
}

/**
 * Gives a colour style to the layers that use a raw colour as a solid fill or
 * stroke. As in Figma, a style decides a layer's whole list of fills (or
 * strokes), so it takes the place of the others in that list.
 */
export function applyStyleToColor(doc: Document, refs: readonly ColorRef[], styleId: string): Document {
  const style = doc.styles[styleId];
  if (!style || style.type !== 'PAINT') return doc;
  let next = doc;
  for (const ref of refs) {
    const match = /^(fills|strokes)\.\d+$/.exec(ref.path);
    if (match) next = applyStyle(next, [ref.nodeId], match[1] as 'fills' | 'strokes', styleId);
  }
  return next;
}
