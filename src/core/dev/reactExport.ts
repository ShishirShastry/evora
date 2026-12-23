import { isInstance, instanceOf, mirrorId, propsOf, setOf } from '../components/instances';
import { slotModifiedHere } from '../components/slots';
import { codeOf } from '../code/codeLayer';
import { isFrame, isLayer, type ComponentProp, type Document, type FrameNode, type ImagePaint, type LayerNode, type NodeId, type TextNode } from '../document/schema';
import type { Insets } from '../layout/strokeInset';
import { motionCss } from '../prototype/motion';
import { getChildIds, getDescendantIds } from '../scene/tree';
import { camelName, cssFor } from './code';
import { videoFillOf } from './mediaCode';
import { withCodeOptions, type CodeOptions } from './options';
import { textRuns } from './screen';
import { componentName, tailwindClasses } from './targets';

/**
 * A frame or a component as a React project's files: one `.tsx` for it and
 * one for each component it shows, with the component's variants and
 * properties as typed props, and its pictures as files. Written from the same
 * CSS as the Inspect tab, with what a browser needs to put things where the
 * canvas has them.
 *
 * What an instance changes beyond its properties has no prop to go through:
 * a text or a layer that is shown or hidden gets one, named after the layer;
 * the look of the instance itself goes along as its style; an instance that
 * is changed in any other way is written out where it is.
 */

export type ReactStyling = 'CSS' | 'TAILWIND';

/** A picture a layer is drawn as, to be made by the renderer: the layer upright and opaque, in its box grown by `reach`. */
export interface ReactDrawing {
  path: string;
  kind: 'SVG' | 'PNG';
  nodeId: NodeId;
  reach: Insets;
}

export interface ReactExport {
  /** The name of the component asked for. */
  name: string;
  /** The code, by path. The first file is the component asked for. */
  files: { path: string; text: string }[];
  drawings: ReactDrawing[];
  /** Images and videos to be kept as they were imported. */
  assets: { path: string; hash: string }[];
  /** What the code does not have as the design does. */
  notes: string[];
}

export interface ReactExportOptions {
  styling?: ReactStyling;
  code?: Partial<CodeOptions>;
  /** How far what is drawn of a layer reaches beyond its box. */
  reach?: (id: NodeId, vector: boolean) => Insets;
}

const NO_REACH: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
const RESERVED = new Set('className style key ref children break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static implements interface package private protected public await async arguments eval undefined'.split(' '));
const EXTENSIONS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/avif': 'avif', 'video/mp4': 'mp4', 'video/webm': 'webm', 'video/quicktime': 'mov' };

const indent = (lines: readonly string[], by = '  '): string[] => lines.map((line) => (line === '' ? line : by + line));
const quoted = (text: string): string => `'${JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'").replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')}'`;
const num = (value: number): number => Math.round(value * 100) / 100;
const kebab = (name: string): string => name.replace(/([a-z\d])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z\d]+/g, '-').replace(/^-+|-+$/g, '') || 'layer';
const shown = (doc: Document, id: NodeId): LayerNode[] => getChildIds(doc, id).map((child) => doc.nodes[child]).filter(isLayer);

/** A name that is not used yet, in capitals or not: some disks keep no difference between files that differ in that. */
function unique(name: string, used: Set<string>, between = ''): string {
  let out = name;
  for (let n = 2; used.has(out.toLowerCase()); n++) out = `${name}${between}${n}`;
  used.add(out.toLowerCase());
  return out;
}

const importLine = (what: string, source: string): string => ['import', what, 'from', `'${source}';`].join(' ');

/** Text as the content of an element: as it is when JSX keeps it so, in braces otherwise. */
const jsxText = (text: string): string => (/[{}<>&\n]|^\s|\s$|\s{2}|^$/.test(text) ? `{${quoted(text)}}` : text);
const attribute = (name: string, value: string): string => (/["\\&\n<>{}]/.test(value) ? `${name}={${quoted(value)}}` : `${name}="${value}"`);

type Declaration = [property: string, value: string];
const parse = (lines: readonly string[]): Declaration[] =>
  lines.flatMap((line): Declaration[] => {
    const colon = line.indexOf(':');
    if (colon < 0) return [];
    const [property, value] = [line.slice(0, colon).trim(), line.slice(colon + 1).replace(/;\s*$/, '').trim()];
    // The name of a font or a variable in somebody's file must not end the rule and begin another.
    return /^-?[a-z][a-z-]*$/.test(property) && !/[{};\n\r]|\/\*|\*\//.test(value) && (value.match(/"/g)?.length ?? 0) % 2 === 0 ? [[property, value]] : [];
  });

/** Declarations as an object for `style`. */
function styleObject(declarations: readonly Declaration[], images: readonly string[] = []): string {
  const name = (property: string): string => property.replace(/^-(webkit)-/, 'Webkit-').replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
  const parts = declarations.map(([property, value]) => `${name(property)}: ${/^-?\d+(?:\.\d+)?$/.test(value) ? value : quoted(value)}`);
  return `{ ${[...parts, ...images].join(', ')} }`;
}

/** What a component takes, and where it comes from. */
interface Prop {
  name: string;
  type: string;
  /** Its default, as an expression; none for one that is left out when not given. */
  fallback: string | null;
}
interface Component {
  /** The component, or the set of its variants. */
  id: NodeId;
  name: string;
  variants: FrameNode[];
  main: FrameNode;
  props: Map<string, Prop>;
  /** By the ID of a component property, `variant:<name>`, or `characters:`/`visible:` with a layer's name. */
  used: Set<string>;
}

class Exporter {
  private readonly components = new Map<NodeId, Component>();
  private readonly names = new Set<string>(['react', 'reactnode', 'cssproperties', 'componenttype']);
  readonly files: ReactExport['files'] = [];
  readonly drawings = new Map<string, ReactDrawing>();
  readonly assets = new Map<string, { path: string; hash: string }>();
  readonly notes = new Set<string>();
  private readonly assetPaths = new Map<string, string>();
  private readonly pathsUsed = new Set<string>();
  private readonly fitting = new Map<NodeId, boolean>();

  readonly doc: Document;
  readonly options: ReactExportOptions;
  readonly tailwind: boolean;
  constructor(doc: Document, options: ReactExportOptions) {
    this.doc = doc;
    this.options = options;
    this.tailwind = options.styling === 'TAILWIND';
  }

  run(id: NodeId): string {
    const node = this.doc.nodes[id];
    if (!isLayer(node)) return '';
    const set = isFrame(node) && node.kind === 'COMPONENT' ? (setOf(this.doc, id) ?? node) : isFrame(node) && node.kind === 'COMPONENT_SET' ? node : null;
    const wanted: { component: Component | null; name: string }[] = [];
    if (set) wanted.push({ component: this.component(set.id, id), name: this.component(set.id).name });
    else wanted.push({ component: null, name: unique(this.identifier(node.name), this.names) });
    // Every component on the way is known, with the props the instances of it need, before any is written.
    const queue: NodeId[] = set ? this.component(set.id).variants.map((variant) => variant.id) : [id];
    const seen = new Set<NodeId>();
    for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
      if (seen.has(next)) continue;
      seen.add(next);
      for (const at of [next, ...getDescendantIds(this.doc, next)]) {
        const instance = this.doc.nodes[at];
        if (!isInstance(instance) || !this.mainOf(instance)) continue;
        const component = this.component(this.familyOf(instance));
        this.changes(component, instance);
        queue.push(...component.variants.map((variant) => variant.id));
        for (const value of Object.values(instance.propValues)) if (typeof value === 'string' && isFrame(this.doc.nodes[value]) && (this.doc.nodes[value] as FrameNode).kind === 'COMPONENT') queue.push(...this.component((setOf(this.doc, value) ?? { id: value }).id).variants.map((variant) => variant.id));
      }
    }
    const first = wanted[0] as { component: Component | null; name: string };
    if (first.component) this.writeComponent(first.component);
    else new FileWriter(this, first.name).write([], [{ when: null, node }], null);
    // Those that turned out to be used, each once.
    const done = new Set<Component>(first.component ? [first.component] : []);
    for (let more = true; more; ) {
      more = false;
      for (const component of this.wanted) {
        if (done.has(component)) continue;
        done.add(component);
        this.writeComponent(component);
        more = true;
      }
    }
    return first.name;
  }
  readonly wanted = new Set<Component>();

  identifier(name: string): string {
    const plain = componentName(name.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''));
    return /^[A-Z]/.test(plain) && plain !== 'Variable' ? plain : 'Component';
  }

  mainOf(instance: FrameNode): FrameNode | null {
    const main = this.doc.nodes[instance.componentId ?? ''];
    return isFrame(main) ? main : null;
  }

  private familyOf(instance: FrameNode): NodeId {
    return (setOf(this.doc, instance.componentId as NodeId) ?? { id: instance.componentId as NodeId }).id;
  }

  component(id: NodeId, main?: NodeId): Component {
    const known = this.components.get(id);
    if (known) return known;
    const node = this.doc.nodes[id] as FrameNode;
    const variants = node.kind === 'COMPONENT_SET' ? shown(this.doc, id).filter((child): child is FrameNode => isFrame(child) && child.kind === 'COMPONENT') : [node];
    const chosen = variants.find((variant) => variant.id === main) ?? variants[0] ?? node;
    const out: Component = { id, name: unique(this.identifier(node.name), this.names), variants: variants.length > 0 ? variants : [node], main: chosen, props: new Map(), used: new Set() };
    this.components.set(id, out);
    if (node.kind === 'COMPONENT_SET') {
      const all = new Map<string, Set<string>>();
      for (const variant of out.variants) for (const [name, value] of Object.entries(variant.variantProps)) (all.get(name) ?? all.set(name, new Set()).get(name))?.add(value);
      for (const [name, values] of all) {
        const fallback = chosen.variantProps[name] ?? [...values][0] ?? '';
        const isSwitch = [...values].every((value) => /^(?:true|false)$/i.test(value));
        this.prop(out, `variant:${name}`, name, isSwitch ? 'boolean' : [...values].map(quoted).join(' | '), isSwitch ? fallback.toLowerCase() : quoted(fallback));
      }
    }
    for (const prop of propsOf(this.doc, chosen.id)) this.defined(out, prop);
    return out;
  }

  /** A property of the component as a prop, with what the component's own layers have as its default. */
  private defined(component: Component, prop: ComponentProp): void {
    const layers = component.variants.flatMap((variant) => getDescendantIds(this.doc, variant.id)).map((id) => this.doc.nodes[id]).filter(isLayer);
    if (prop.type === 'SLOT') return this.prop(component, prop.id, prop.name, 'ReactNode', null);
    const key = prop.type === 'BOOLEAN' ? 'visible' : prop.type === 'TEXT' ? 'characters' : 'componentId';
    const layer = layers.find((entry) => entry.propRefs[key] === prop.id);
    if (!layer) return;
    if (prop.type === 'BOOLEAN') return this.prop(component, prop.id, prop.name, 'boolean', String(layer.visible));
    if (prop.type === 'TEXT') return this.prop(component, prop.id, prop.name, 'string', layer.type === 'TEXT' && layer.styleRanges.length === 0 ? quoted(layer.characters) : null);
    this.prop(component, prop.id, prop.name, 'ComponentType<{ className?: string; style?: CSSProperties }>', null);
  }

  private prop(component: Component, key: string, name: string, type: string, fallback: string | null): void {
    if (component.props.has(key)) return;
    let base = camelName(name.normalize('NFKD').replace(/[\u0300-\u036f]/g, ''));
    if (type.startsWith('ComponentType')) base = base.charAt(0).toUpperCase() + base.slice(1);
    if (RESERVED.has(base)) base = `${base}Value`;
    component.props.set(key, { name: unique(base, component.used), type, fallback });
  }

  /** Props for the texts an instance says otherwise, and the layers it shows or hides, that no property of the component is for. */
  private changes(component: Component, instance: FrameNode): void {
    const main = this.mainOf(instance) as FrameNode;
    for (const sourceId of Object.keys(instance.overrides)) {
      const source = this.doc.nodes[sourceId];
      const mirror = this.doc.nodes[mirrorId(instance.id, sourceId)];
      if (!isLayer(source) || !isLayer(mirror) || sourceId === main.id) continue;
      if (source.type === 'TEXT' && mirror.type === 'TEXT' && !source.propRefs.characters && mirror.characters !== source.characters) this.prop(component, `characters:${source.name}`, source.name, 'string', null);
      if (!source.propRefs.visible && mirror.visible !== source.visible) this.prop(component, `visible:${source.name}`, `show ${source.name}`, 'boolean', null);
    }
  }

  /** The prop that decides something about a layer of a component. */
  propFor(component: Component | null, node: LayerNode, key: 'visible' | 'characters' | 'componentId' | 'slot'): Prop | null {
    if (!component) return null;
    const ref = node.propRefs[key];
    return (ref ? component.props.get(ref) : undefined) ?? (key === 'visible' || key === 'characters' ? component.props.get(`${key}:${node.name}`) : undefined) ?? null;
  }

  // What is the same in an instance as in its component.

  /** Whether an instance can be written as its component with props: nothing in it differs that those do not say. */
  fits(instance: FrameNode): boolean {
    const known = this.fitting.get(instance.id);
    if (known !== undefined) return known;
    this.fitting.set(instance.id, false);
    const main = this.mainOf(instance);
    const out = main !== null && this.rootChanges(instance) !== null && this.sameInside(instance, main, this.component(this.familyOf(instance)));
    if (main && !out) this.notes.add(`“${instance.name}” is changed beyond the properties of its component, so it is written out where it is.`);
    this.fitting.set(instance.id, out);
    return out;
  }

  private sameInside(instance: FrameNode, main: FrameNode, component: Component): boolean {
    const walk = (sourceId: NodeId): boolean =>
      shown(this.doc, sourceId).every((source) => {
        const mirror = this.doc.nodes[mirrorId(instance.id, source.id)];
        if (!isLayer(mirror)) return false;
        if (source.visible !== mirror.visible && !this.propFor(component, source, 'visible')) return false;
        if (!mirror.visible) return true;
        if (source.type === 'TEXT' && mirror.type === 'TEXT') {
          const text = this.propFor(component, source, 'characters');
          if (!text && JSON.stringify([source.characters, source.styleRanges]) !== JSON.stringify([mirror.characters, mirror.styleRanges])) return false;
          if (text && (mirror.styleRanges.length > 0) && mirror.characters !== source.characters) return false;
        }
        const look = (node: LayerNode): string => JSON.stringify(this.declarations(node, false));
        if (isInstance(source) && isInstance(mirror)) {
          const swap = this.propFor(component, source, 'componentId');
          if (source.componentId !== mirror.componentId && !swap) return false;
          if (this.fits(source) !== this.fits(mirror)) return false;
          if (this.fits(source)) {
            if (JSON.stringify(this.placement(source)) !== JSON.stringify(this.placement(mirror))) return false;
            return swap !== null || JSON.stringify(this.given(source)) === JSON.stringify(this.given(mirror));
          }
        }
        // Text is as wide as it is: only what gives it its place counts.
        if (look(source) !== look(mirror)) return false;
        return source.propRefs.slot ? true : this.isDrawn(source) ? JSON.stringify([source.width, source.height, source.fills, source.strokes]) === JSON.stringify([mirror.width, mirror.height, mirror.fills, mirror.strokes]) : walk(source.id);
      });
    return walk(main.id);
  }

  /** How the box of an instance differs from its component's, for its style. Null when a style cannot say it. */
  private rootChanges(instance: FrameNode): Declaration[] | null {
    const main = this.mainOf(instance);
    if (!main || this.background(instance).join() !== this.background(main).join()) return null;
    const own = new Map(this.declarations(main, true));
    const here = this.declarations(instance, false);
    const out = here.filter(([property, value]) => own.get(property) !== value);
    const has = new Set(here.map(([property]) => property));
    for (const property of own.keys()) {
      if (has.has(property) || property === 'position') continue;
      const none: Record<string, string> = { width: 'auto', height: 'auto', background: 'none', outline: 'none', 'outline-offset': '0', 'box-shadow': 'none', 'border-radius': '0', opacity: '1', 'min-width': '0', 'min-height': '0', 'max-width': 'none', 'max-height': 'none', padding: '0', gap: '0', filter: 'none', transform: 'none', 'mix-blend-mode': 'normal', overflow: 'visible' };
      if (none[property] === undefined) return null;
      out.push([property, none[property]]);
    }
    return out;
  }

  placement(instance: FrameNode): Declaration[] {
    return this.rootChanges(instance) ?? [];
  }

  /** What an instance gives its component, by the key of the prop: only what differs from the default. */
  given(instance: FrameNode): [Prop, string | boolean | { component: NodeId } | { slot: NodeId }][] {
    const main = this.mainOf(instance) as FrameNode;
    const component = this.component(this.familyOf(instance));
    const out: ReturnType<Exporter['given']> = [];
    for (const [key, prop] of component.props) {
      if (key.startsWith('variant:')) {
        const value = main.variantProps[key.slice(8)];
        if (value === undefined || value === component.main.variantProps[key.slice(8)]) continue;
        out.push([prop, prop.type === 'boolean' ? value.toLowerCase() === 'true' : value]);
        continue;
      }
      for (const sourceId of getDescendantIds(this.doc, main.id)) {
        const source = this.doc.nodes[sourceId];
        if (!isLayer(source)) continue;
        const mirror = this.doc.nodes[mirrorId(instance.id, sourceId)];
        if (!isLayer(mirror)) continue;
        if (this.propFor(component, source, 'visible') === prop) {
          if (String(mirror.visible) !== (prop.fallback ?? String(source.visible))) out.push([prop, mirror.visible]);
        } else if (mirror.type === 'TEXT' && source.type === 'TEXT' && this.propFor(component, source, 'characters') === prop) {
          if (prop.fallback === null ? mirror.characters !== source.characters : quoted(mirror.characters) !== prop.fallback) out.push([prop, mirror.characters]);
        } else if (isInstance(source) && isInstance(mirror) && this.propFor(component, source, 'componentId') === prop) {
          if (mirror.componentId !== source.componentId) out.push([prop, { component: mirror.componentId as NodeId }]);
        } else if (source.propRefs.slot === key) {
          if (slotModifiedHere(this.doc, instance.id, key)) out.push([prop, { slot: mirror.id }]);
        } else continue;
        break;
      }
    }
    return out;
  }

  // Layers.

  private masks(node: LayerNode): boolean {
    return (node.type === 'GROUP' || node.type === 'FRAME') && shown(this.doc, node.id).some((child) => child.visible && child.isMask);
  }

  /** Layers a browser has no element for: they are pictures. */
  isDrawn(node: LayerNode): 'SVG' | 'PNG' | null {
    const visible = node.fills.filter((paint) => paint.visible && paint.opacity > 0);
    const odd = node.effects.some((effect) => effect.visible && !['DROP_SHADOW', 'INNER_SHADOW', 'LAYER_BLUR', 'BACKGROUND_BLUR'].includes(effect.type));
    if (this.masks(node)) return 'PNG';
    if (node.type === 'TEXT') return node.textPath || (node.strokeWeight > 0 && node.strokes.some((paint) => paint.visible && paint.opacity > 0)) ? 'PNG' : null;
    if (node.type === 'FRAME' || node.type === 'GROUP') return null;
    if (codeOf(node)) return 'PNG';
    if (videoFillOf(node)) return null;
    const plain = visible.every((paint) => paint.type === 'SOLID' || paint.type === 'GRADIENT_LINEAR') || (visible.length === 1 && this.imageOf(node) !== null);
    const shape = node.type === 'RECTANGLE' || (node.type === 'ELLIPSE' && node.arcSweep === 360 && node.arcRatio === 0);
    if (shape && plain && !odd && node.dashPattern.length === 0) return null;
    return node.effects.some((effect) => effect.visible) || !visible.every((paint) => paint.type === 'SOLID' || paint.type === 'GRADIENT_LINEAR' || paint.type === 'GRADIENT_RADIAL') ? 'PNG' : 'SVG';
  }

  /** The image a layer shows, when an `<img>` shows it the same. */
  imageOf(node: LayerNode): ImagePaint | null {
    const visible = node.fills.filter((paint) => paint.visible && paint.opacity > 0);
    const only = visible[0];
    if (visible.length !== 1 || only?.type !== 'IMAGE' || only.opacity < 1 || only.video || (only.scaleMode !== 'FILL' && only.scaleMode !== 'FIT')) return null;
    const adjusted = [only.exposure, only.contrast, only.saturation, only.temperature, only.tint, only.highlights, only.shadows].some((value) => (value ?? 0) !== 0);
    return adjusted || only.flipX || only.flipY || (only.rotation ?? 0) % 360 !== 0 ? null : only;
  }

  /** The background of a layer that has an image in it, as an expression for `style`, and its assets. */
  private background(node: LayerNode): string[] {
    if (node.type !== 'FRAME') return [];
    return node.fills.flatMap((paint) => (paint.visible && paint.type === 'IMAGE' ? [paint.imageHash, paint.scaleMode] : []));
  }

  /** The CSS of a layer's own element. `isRoot`: that of the file, which has no place of its own. */
  declarations(node: LayerNode, isRoot: boolean): Declaration[] {
    const { doc } = this;
    const parent = doc.nodes[node.parentId];
    const flow = isFrame(parent) && parent.layoutMode !== 'NONE' && node.layoutPositioning !== 'ABSOLUTE';
    let own = parse(cssFor(doc, node.id).split('\n')).filter(([property, value]) => !['position', 'left', 'top', 'cursor', 'transition'].includes(property) && !(property === 'display' && value === 'none'));
    const drop = (...names: string[]): void => void (own = own.filter(([property]) => !names.includes(property)));
    const out: Declaration[] = [];
    if (isRoot) {
      // Its size by itself; whoever shows it says more.
      drop('flex', 'align-self', 'justify-self', 'grid-column', 'grid-row');
      for (const [axis, sizing, size] of [['width', node.layoutSizingHorizontal, node.width], ['height', node.layoutSizingVertical, node.height]] as const) if (sizing === 'FILL') out.push([axis, `${num(size)}px`]);
      out.push(['position', 'relative']);
    } else if (!flow) out.push(['position', 'absolute'], ['left', `${num(node.x)}px`], ['top', `${num(node.y)}px`]);
    else {
      out.push(['position', 'relative']);
      let [across, down] = [0, 0];
      if (node.rotation !== 0) {
        // A turned layer takes the room of the box round it.
        const r = (node.rotation * Math.PI) / 180;
        const [sin, cos] = [Math.abs(Math.sin(r)), Math.abs(Math.cos(r))];
        across = (node.width * cos + node.height * sin - node.width) / 2;
        down = (node.width * sin + node.height * cos - node.height) / 2;
      }
      const siblings = shown(doc, parent.id).filter((child) => child.visible && child.layoutPositioning !== 'ABSOLUTE');
      const index = siblings.findIndex((child) => child.id === node.id);
      // CSS has no gaps smaller than nothing: layers that overlap are pulled back.
      const pull = index > 0 && parent.layoutMode !== 'GRID' && parent.itemSpacing < 0 && parent.primaryAxisAlignItems !== 'SPACE_BETWEEN' ? parent.itemSpacing : 0;
      const [pullX, pullY] = parent.layoutMode === 'HORIZONTAL' ? [pull, 0] : [0, pull];
      if (across !== 0 || down !== 0 || pull !== 0) out.push(['margin', [down + pullY, across, down, across + pullX].map((value) => `${num(value)}px`).join(' ')]);
      if (parent.itemReverseZIndex && index >= 0) out.push(['z-index', String(siblings.length - index)]);
      if (isFrame(parent) && parent.layoutMode !== 'GRID') {
        // Layers keep the size they have, and those that fill share what is left however little it is.
        const along = parent.layoutMode === 'HORIZONTAL' ? 'layoutSizingHorizontal' : 'layoutSizingVertical';
        const limit = parent.layoutMode === 'HORIZONTAL' ? 'min-width' : 'min-height';
        if (node[along] !== 'FILL') out.push(['flex-shrink', '0']);
        else if (!own.some(([property]) => property === limit)) out.push([limit, '0']);
      }
    }
    if (this.isDrawn(node)) {
      const size = own.filter(([property]) => /^(?:width|height|flex|align-self|justify-self|grid-column|grid-row|min-width|max-width|min-height|max-height|transform|opacity|mix-blend-mode)$/.test(property));
      return [...out, ...size.map(([property, value]): Declaration => (value === 'fit-content' ? [property, `${num(property === 'width' ? node.width : node.height)}px`] : [property, value]))];
    }
    if (node.type === 'TEXT') return [...out, ...this.textDeclarations(node, own)];

    // A stroke takes no room in the design, so it is an outline, which takes none either.
    const line = own.find(([property]) => property === 'border' || property === 'outline');
    drop('border', 'outline');
    const shadows = own.filter(([property]) => property === 'box-shadow').map(([, value]) => value);
    if (line && node.type !== 'LINE') {
      const colour = line[1].split(' ').slice(2).join(' ');
      if (node.strokeSides) {
        const { top, right, bottom, left } = node.strokeSides;
        drop('box-shadow');
        for (const [width, x, y] of [[top, 0, 1], [right, -1, 0], [bottom, 0, -1], [left, 1, 0]] as const) if (width > 0) shadows.unshift(`inset ${x * width}px ${y * width}px 0 0 ${colour}`);
        if (shadows.length > 0) own.push(['box-shadow', shadows.join(', ')]);
      } else {
        own.push(['outline', line[1]]);
        const inwards = node.strokeAlign === 'INSIDE' ? node.strokeWeight : node.strokeAlign === 'CENTER' ? node.strokeWeight / 2 : 0;
        if (inwards > 0) own.push(['outline-offset', `${-num(inwards)}px`]);
      }
      if (isFrame(node) && node.strokesIncludedInLayout && node.layoutMode !== 'NONE' && node.strokeAlign === 'INSIDE') {
        const sides = node.strokeSides ?? { top: node.strokeWeight, right: node.strokeWeight, bottom: node.strokeWeight, left: node.strokeWeight };
        drop('padding');
        own.push(['padding', `${num(node.paddingTop + sides.top)}px ${num(node.paddingRight + sides.right)}px ${num(node.paddingBottom + sides.bottom)}px ${num(node.paddingLeft + sides.left)}px`]);
      }
    }
    const image = this.imageOf(node);
    if (node.type !== 'FRAME' && (image || videoFillOf(node))) {
      drop('background', 'object-fit');
      own.push(['display', 'block'], ['max-width', 'none'], ['object-fit', (image ?? videoFillOf(node))?.scaleMode === 'FIT' ? 'contain' : 'cover']);
    } else if (this.background(node).length > 0) drop('background', 'background-blend-mode');
    drop('box-sizing');
    if (isFrame(node) && node.layoutMode !== 'NONE' && node.layoutMode !== 'GRID' && node.itemSpacing < 0) drop('gap', 'column-gap', 'row-gap');
    if (isFrame(node) && node.itemReverseZIndex) own.push(['isolation', 'isolate']);
    if (own.some(([, value]) => value.includes('url('))) own = own.filter(([, value]) => !value.includes('url('));
    if (isFrame(node) && node.effects.some((effect) => effect.visible && ['NOISE', 'TEXTURE', 'GLASS'].includes(effect.type))) this.notes.add(`“${node.name}” has an effect that CSS does not have (noise, texture or glass).`);
    if (isFrame(node) && node.fills.some((paint) => paint.visible && ['PATTERN', 'SHADER', 'GRADIENT_DIAMOND'].includes(paint.type))) this.notes.add(`“${node.name}” has a fill that CSS only comes close to.`);
    return [...out, ...own];
  }

  private textDeclarations(node: TextNode, own: Declaration[]): Declaration[] {
    const out = own.map(([property, value]): Declaration => {
      if (property === 'line-height' && value === 'normal') return [property, `${Math.round(node.fontSize * 1.2)}px`];
      return property === 'font-family' ? [property, `${value}, sans-serif`] : [property, value];
    });
    if (!out.some(([property]) => property === 'white-space')) out.push(['white-space', node.textAutoResize === 'WIDTH_AND_HEIGHT' ? 'pre' : 'pre-wrap']);
    if (node.textAutoResize === 'NONE' && node.verticalAlign !== 'TOP' && !out.some(([property]) => property === 'display')) out.push(['display', 'grid'], ['align-content', node.verticalAlign === 'MIDDLE' ? 'center' : 'end']);
    if (node.listType !== 'NONE' || node.paragraphSpacing > 0 || node.styleRanges.some((range) => range.listType && range.listType !== 'NONE')) this.notes.add(`“${node.name}” is a list or has space between its paragraphs, which the code leaves out.`);
    return out;
  }

  // Files.

  private assetPath(key: string, name: string, extension: string): string {
    const known = this.assetPaths.get(key);
    if (known) return known;
    const stem = kebab(name.replace(/\.[A-Za-z\d]{2,5}$/, '')).slice(0, 60);
    let path = `assets/${stem}.${extension}`;
    for (let n = 2; this.pathsUsed.has(path); n++) path = `assets/${stem}-${n}.${extension}`;
    this.pathsUsed.add(path);
    this.assetPaths.set(key, path);
    return path;
  }

  fileOf(hash: string, fallback: string): string {
    const info = this.doc.assets[hash];
    const path = this.assetPath(`file:${hash}`, info?.name || fallback, EXTENSIONS[info?.mimeType ?? ''] ?? 'png');
    this.assets.set(path, { path, hash });
    return path;
  }

  drawingOf(node: LayerNode, kind: 'SVG' | 'PNG'): ReactDrawing {
    // Mirrors of one layer are one picture when nothing about them differs.
    const { id, parentId, sourceId, order, x, y, rotation, opacity, blendMode, reactions, propRefs, ...look } = node;
    const key = `drawn:${JSON.stringify([look, getDescendantIds(this.doc, node.id).map((inner) => this.doc.nodes[inner])])}`;
    const path = this.assetPath(key, node.name, kind.toLowerCase());
    const known = this.drawings.get(path);
    if (known) return known;
    const raw = this.options.reach?.(node.id, kind === 'SVG') ?? NO_REACH;
    const drawing: ReactDrawing = { path, kind, nodeId: node.id, reach: { top: Math.ceil(raw.top), right: Math.ceil(raw.right), bottom: Math.ceil(raw.bottom), left: Math.ceil(raw.left) } };
    this.drawings.set(path, drawing);
    return drawing;
  }

  private writeComponent(component: Component): void {
    const seen = new Set<string>();
    const cases = [...component.variants.filter((variant) => variant !== component.main), component.main].flatMap((variant) => {
      const tests: string[] = [];
      for (const [key, prop] of component.props) {
        if (!key.startsWith('variant:')) continue;
        const value = variant.variantProps[key.slice(8)];
        if (value !== undefined) tests.push(prop.type === 'boolean' ? (value.toLowerCase() === 'true' ? prop.name : `!${prop.name}`) : `${prop.name} === ${quoted(value)}`);
      }
      const when = variant === component.main ? null : tests.join(' && ');
      if (when === '' || (when !== null && seen.has(when))) return [];
      if (when !== null) seen.add(when);
      return [{ when, node: variant as LayerNode }];
    });
    new FileWriter(this, component.name).write([...component.props.values()], cases, component);
  }
}

class FileWriter {
  private readonly rules: string[] = [];
  private readonly classes = new Set<string>();
  private readonly imports = new Map<string, string>();
  private readonly locals: Set<string>;
  private readonly classOf = new Map<NodeId, string>();
  private readonly types = new Set<string>(['CSSProperties']);
  private readonly root: string;
  private component: Component | null = null;
  private several = false;

  private readonly kit: Exporter;
  private readonly name: string;
  constructor(kit: Exporter, name: string) {
    this.kit = kit;
    this.name = name;
    this.root = kebab(name);
    this.locals = new Set([name.toLowerCase()]);
  }

  write(props: readonly Prop[], cases: readonly { when: string | null; node: LayerNode }[], component: Component | null): void {
    this.component = component;
    this.several = cases.length > 1;
    for (const prop of props) this.locals.add(prop.name.toLowerCase());
    const bodies = cases.map(({ when, node }) => {
      const lines = this.element(node, true);
      const jsx = ['return (', ...indent(lines), ');'];
      return when === null ? jsx : [`if (${when}) {`, ...indent(jsx), '}'];
    });
    for (const prop of props) for (const type of ['ReactNode', 'ComponentType']) if (prop.type.startsWith(type)) this.types.add(type);
    const motion = cases.flatMap(({ node }) => {
      if (!isFrame(node) || !node.motion || node.motion.tracks.length === 0) return [];
      // The text is written as one piece, so it moves as one.
      const { splits, sounds, ...whole } = node.motion;
      if (splits?.length) this.kit.notes.add(`Text in “${node.name}” that moves letter by letter, word by word or line by line moves as one piece in the code.`);
      if (sounds?.length) this.kit.notes.add(`The sounds of “${node.name}” are left out of the code.`);
      return [motionCss(this.kit.doc, node.id, whole, (id) => this.classOf.get(id) ?? null)];
    }).filter(Boolean);
    const css = [...(this.rules.length > 0 ? [`.${this.root},\n.${this.root} * {\n  box-sizing: border-box;\n  margin: 0;\n}`, ...this.rules] : []), ...motion].join('\n\n');
    const typed = [...props.map((prop) => `  ${prop.name}?: ${prop.type};`), '  className?: string;', '  style?: CSSProperties;'];
    const taken = [...props.map((prop) => (prop.fallback === null ? prop.name : `${prop.name} = ${prop.fallback}`)), 'className', 'style'];
    const text = [
      importLine(`type { ${[...this.types].sort().join(', ')} }`, 'react'),
      ...[...this.imports].sort(([a], [b]) => (a.startsWith('./assets') === b.startsWith('./assets') ? (a < b ? -1 : 1) : a.startsWith('./assets') ? 1 : -1)).map(([from, what]) => importLine(what, from)),
      ...(css ? [`import './${this.name}.css';`] : []),
      '',
      `export interface ${this.name}Props {`,
      ...typed,
      '}',
      '',
      `export function ${this.name}({ ${taken.join(', ')} }: ${this.name}Props) {`,
      ...indent(bodies.flat()),
      '}',
      '',
    ].join('\n');
    this.kit.files.push({ path: `${this.name}.tsx`, text }, ...(css ? [{ path: `${this.name}.css`, text: `${css}\n` }] : []));
  }

  private asset(path: string): string {
    const from = `./${path}`;
    const known = this.imports.get(from);
    if (known) return known;
    let name = camelName(path.replace(/^assets\//, '').replace(/\.\w+$/, ''));
    if (RESERVED.has(name)) name = `${name}File`;
    if (this.locals.has(name.toLowerCase())) name = `${name}File`;
    name = unique(name, this.locals);
    this.imports.set(from, name);
    return name;
  }

  private use(component: Component): string {
    if (component.name !== this.name) {
      this.kit.wanted.add(component);
      this.imports.set(`./${component.name}`, `{ ${component.name} }`);
    }
    return component.name;
  }

  /** The class of an element, with its rules in the stylesheet or as Tailwind's own classes. */
  private styled(node: LayerNode, declarations: readonly Declaration[], label: string, isRoot: boolean): string {
    const lines = declarations.map(([property, value]) => `${property}: ${value};`);
    const animated = this.moves.has(node.id);
    if (this.kit.tailwind && !animated) return tailwindClasses(lines);
    // The variants of a set each have a class of their own beside the one they share.
    const variant = isFrame(node) ? kebab(Object.values(node.variantProps).join(' ')) : '';
    const name = unique(isRoot ? (this.several ? `${this.root}--${variant}` : this.root) : `${this.root}__${kebab(label)}`, this.classes, '-');
    this.classOf.set(node.id, name);
    if (this.kit.tailwind) return `${name} ${tailwindClasses(lines)}`;
    if (lines.length > 0) this.rules.push(`.${name} {\n${lines.map((line) => `  ${line}`).join('\n')}\n}`);
    return isRoot && name !== this.root ? `${this.root} ${name}` : name;
  }
  private readonly moves = new Set<NodeId>();

  /** The class and style attributes; those of the root let whoever shows it add theirs. */
  private attributes(className: string, isRoot: boolean, images: readonly string[] = []): string {
    if (!isRoot) return `${attribute('className', className)}${images.length > 0 ? ` style={{ ${images.join(', ')} }}` : ''}`;
    return `className={className ? \`${className.replace(/[`\\]|\$\{/g, '\\$&')} \${className}\` : ${quoted(className)}} style={${images.length > 0 ? `{ ${images.join(', ')}, ...style }` : 'style'}}`;
  }

  private element(node: LayerNode, isRoot: boolean): string[] {
    const { kit } = this;
    if (isRoot && isFrame(node) && node.motion) for (const track of node.motion.tracks) this.moves.add(track.nodeId);
    if (!isRoot && isInstance(node) && kit.fits(node)) return this.instance(node);
    const drawn = kit.isDrawn(node);
    const own = kit.declarations(node, isRoot);
    if (drawn) {
      const { path, reach } = kit.drawingOf(node, drawn);
      const picture = this.asset(path);
      const exact = reach.top + reach.right + reach.bottom + reach.left === 0 && !isRoot;
      if (exact) return [`<img ${this.attributes(this.styled(node, [...own, ['display', 'block'], ['max-width', 'none']], node.name, false), false)} src={${picture}} ${attribute('alt', node.name)} />`];
      const around: Declaration[] = [['position', 'absolute'], ['left', `${-reach.left}px`], ['top', `${-reach.top}px`], ['width', `calc(100% + ${reach.left + reach.right}px)`], ['height', `calc(100% + ${reach.top + reach.bottom}px)`], ['max-width', 'none']];
      const outer = this.styled(node, own, node.name, isRoot);
      const inner = this.styled({ ...node, id: `${node.id}-picture` }, around, `${node.name} picture`, false);
      return [`<div ${this.attributes(outer, isRoot)}>`, `  <img ${attribute('className', inner)} src={${picture}} ${attribute('alt', node.name)} />`, '</div>'];
    }
    const className = this.styled(node, own, node.name, isRoot);
    const video = videoFillOf(node);
    if (video) {
      const flags = [video.video.autoplay ? 'autoPlay' : '', video.video.loop ? 'loop' : '', video.video.muted ? 'muted' : '', 'playsInline', video.video.controls ? 'controls' : ''].filter(Boolean).join(' ');
      return [`<video ${this.attributes(className, isRoot)} src={${this.asset(kit.fileOf(video.video.hash, node.name))}} poster={${this.asset(kit.fileOf(video.imageHash, `${node.name} poster`))}} ${flags} />`];
    }
    const image = kit.imageOf(node);
    if (image && node.type !== 'FRAME') return [`<img ${this.attributes(className, isRoot)} src={${this.asset(kit.fileOf(image.imageHash, node.name))}} ${attribute('alt', node.name)} />`];
    if (node.type === 'TEXT') return this.text(node, className, isRoot);

    const images: string[] = [];
    if (node.type === 'FRAME') {
      const pictures = node.fills.filter((paint) => paint.visible && paint.opacity > 0);
      if (pictures.some((paint) => paint.type === 'IMAGE')) {
        const layers = [...pictures].reverse().flatMap((paint) => {
          if (paint.type === 'IMAGE') {
            if (!kit.imageOf({ ...node, fills: [paint] })) kit.notes.add(`The picture behind “${node.name}” is cropped or adjusted, which the code leaves out.`);
            return [`url(\${${this.asset(kit.fileOf(paint.imageHash, node.name))}}) center / ${paint.scaleMode === 'FIT' ? 'contain' : paint.scaleMode === 'TILE' ? 'auto' : 'cover'} ${paint.scaleMode === 'TILE' ? 'repeat' : 'no-repeat'}`];
          }
          const alone = parse(cssFor({ ...kit.doc, nodes: { ...kit.doc.nodes, [node.id]: { ...node, fills: [paint] } } }, node.id).split('\n')).find(([property]) => property === 'background');
          return alone ? [paint.type === 'SOLID' ? `linear-gradient(${alone[1]}, ${alone[1]})` : alone[1]] : [];
        });
        images.push(`background: \`${layers.join(', ')}\``);
      }
    }
    const attributes = this.attributes(className, isRoot, images);
    const inner = this.inside(node);
    return inner.length === 0 ? [`<div ${attributes} />`] : [`<div ${attributes}>`, ...indent(inner), '</div>'];
  }

  /** What is in a layer, or, for a slot, what is given for it. */
  private inside(node: LayerNode): string[] {
    const slot = node.sourceId === null ? this.kit.propFor(this.component, node, 'slot') : null;
    const lines = shown(this.kit.doc, node.id).flatMap((child) => this.child(child));
    if (!slot) return lines;
    return lines.length === 0 ? [`{${slot.name}}`] : [`{${slot.name} ?? (`, '  <>', ...indent(lines, '    '), '  </>', ')}'];
  }

  private child(node: LayerNode): string[] {
    const when = node.sourceId === null || this.isOwn(node) ? this.kit.propFor(this.component, node, 'visible') : null;
    if (!when) return node.visible ? this.element(node, false) : [];
    const test = when.fallback === null ? `(${when.name} ?? ${String(node.visible)})` : when.name;
    const lines = this.element({ ...node, visible: true }, false);
    // What is an expression itself (one of two components) goes in without its braces.
    const inner = lines[0]?.startsWith('{') ? lines.map((line, index) => line.slice(index === 0 ? 1 : 0, index === lines.length - 1 ? -1 : undefined)) : lines;
    return [`{${test} && (`, ...indent(inner), ')}'];
  }

  /** Whether a layer is one the component's props speak about: one of its own, not one inside an instance written out in it. */
  private isOwn(node: LayerNode): boolean {
    return this.component !== null && instanceOf(this.kit.doc, node.id) === null;
  }

  private text(node: TextNode, className: string, isRoot: boolean): string[] {
    const prop = this.isOwn(node) ? this.kit.propFor(this.component, node, 'characters') : null;
    const runs = textRuns(node, this.kit.doc);
    const inner = runs
      .map((run) => {
        const text = jsxText(run.text);
        const style = run.declarations.length > 0 ? ` className=${/["\\&]/.test(run.declarations.join()) && this.kit.tailwind ? `{${quoted(this.span(node, run.declarations))}}` : `"${this.span(node, run.declarations)}"`}` : '';
        if (run.href) return `<a${style} ${attribute('href', run.href)}>${text}</a>`;
        return style ? `<span${style}>${text}</span>` : text;
      })
      .join('');
    // Beside elements, spaces at the ends of the line would be lost: jsxText has them in braces.
    const content = !prop ? inner : prop.fallback !== null ? `{${prop.name}}` : runs.length > 1 || runs[0]?.href || (runs[0]?.declarations.length ?? 0) > 0 ? `{${prop.name} ?? <>${inner}</>}` : `{${prop.name} ?? ${quoted(node.characters)}}`;
    return [`<p ${this.attributes(className, isRoot)}${node.language ? ` ${attribute('lang', node.language)}` : ''}>${content}</p>`];
  }

  private span(node: TextNode, declarations: readonly string[]): string {
    const own = parse(declarations);
    // A bigger or smaller part has lines as high as it needs, where the text does not say how high they are.
    const size = own.find(([property]) => property === 'font-size')?.[1];
    if (size && node.lineHeight === null && !own.some(([property]) => property === 'line-height')) own.push(['line-height', /px$/.test(size) ? `${Math.round(parseFloat(size) * 1.2)}px` : '1.2']);
    return this.styled({ ...node, id: `${node.id}-span-${this.classes.size}` }, own, `${node.name} part`, false);
  }

  private instance(node: FrameNode): string[] {
    const { kit } = this;
    const swap = this.isOwn(node) ? kit.propFor(this.component, node, 'componentId') : null;
    const placed = kit.placement(node);
    const animated = this.moves.has(node.id) ? [attribute('className', this.styled(node, [], node.name, false))] : [];
    const style = placed.length > 0 ? [`style={${styleObject(placed)}}`] : [];
    const attributes = this.given(node);
    const target = this.use(kit.component((setOf(kit.doc, node.componentId as NodeId) ?? { id: node.componentId as NodeId }).id));
    const own = this.tag(target, [...attributes, ...animated, ...style]);
    if (!swap) return own;
    return [`{${swap.name} ? <${[swap.name, ...animated, ...style].join(' ')} /> : (`, ...indent(own), ')}'];
  }

  private tag(name: string, attributes: readonly string[]): string[] {
    const long = attributes.join(' ').length > 110 || attributes.some((entry) => entry.includes('\n'));
    if (!long) return [`<${[name, ...attributes].join(' ')} />`];
    return [`<${name}`, ...indent(attributes.flatMap((entry) => entry.split('\n'))), '/>'];
  }

  private given(node: FrameNode): string[] {
    return this.kit.given(node).map(([prop, value]) => {
      if (typeof value === 'boolean') return value ? prop.name : `${prop.name}={false}`;
      if (typeof value === 'string') return attribute(prop.name, value);
      if ('component' in value) return `${prop.name}={${this.componentValue(value.component)}}`;
      const lines = shown(this.kit.doc, value.slot).flatMap((child) => (child.visible ? this.element(child, false) : []));
      return [`${prop.name}={`, '  <>', ...indent(lines, '    '), '  </>', '}'].join('\n');
    });
  }

  /** A component as a value: itself, or a function that gives it the variant that is meant. */
  private componentValue(id: NodeId): string {
    const component = this.kit.component((setOf(this.kit.doc, id) ?? { id }).id);
    const name = this.use(component);
    const node = this.kit.doc.nodes[id] as FrameNode;
    const props = [...component.props].flatMap(([key, prop]) => {
      const value = key.startsWith('variant:') ? node.variantProps[key.slice(8)] : undefined;
      if (value === undefined || value === component.main.variantProps[key.slice(8)]) return [];
      return [prop.type === 'boolean' ? `${prop.name}={${value.toLowerCase()}}` : attribute(prop.name, value)];
    });
    return props.length === 0 ? name : `(props) => <${[name, ...props].join(' ')} {...props} />`;
  }
}

/**
 * Declarations that make the imports of pictures and stylesheets known to
 * TypeScript. They have no body, so that they get along with those a project
 * has already (Vite's, for example).
 */
const declarations = (extensions: readonly string[]): string => `${extensions.map((extension) => `declare module '*.${extension}';`).join('\n')}\n`;

/** A frame, a component or any other layer as files for a React project. */
export function exportReact(doc: Document, id: NodeId, options: ReactExportOptions = {}): ReactExport {
  return withCodeOptions(options.code ?? {}, () => {
    const kit = new Exporter(doc, options);
    const name = kit.run(id);
    const drawings = [...kit.drawings.values()];
    const assets = [...kit.assets.values()];
    const extensions = [...new Set([...drawings, ...assets].map(({ path }) => path.slice(path.lastIndexOf('.') + 1)))].sort();
    const css = kit.files.some((file) => file.path.endsWith('.css'));
    const files = extensions.length > 0 || css ? [...kit.files, { path: 'assets.d.ts', text: declarations([...(css ? ['css'] : []), ...extensions]) }] : kit.files;
    return { name, files, drawings, assets, notes: [...kit.notes] };
  });
}
