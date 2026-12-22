/**
 * A small way of writing designs down: frames, text, shapes, components and
 * tokens as plain values, turned into a real Evora document by the app's own
 * core. It runs in a page of the app's development server (community/build.mjs),
 * because text is measured by the browser.
 */
import * as core from '/src/core/index.ts';
import { freshKeys } from '/src/core/order.ts';
import { networkFromSubpaths, parsePathData, transformSubpaths } from '/src/core/import/pathData.ts';
import { getBrowserMeasurer } from '/src/engine/text/measure.ts';
import { ICONS } from './icons.js';

const round = (n) => Math.round(n * 1e4) / 1e4;
export const hex = (h) => ({ r: round(parseInt(h.slice(1, 3), 16) / 255), g: round(parseInt(h.slice(3, 5), 16) / 255), b: round(parseInt(h.slice(5, 7), 16) / 255) });

// ------------------------------------------------------------------- paints

const gradient = (type, stops, from, to) => ({
  type, opacity: 1, visible: true, from: { x: from[0], y: from[1] }, to: { x: to[0], y: to[1] },
  stops: stops.map((s, i) => (Array.isArray(s) ? { position: s[0], color: hex(s[1]), opacity: s[2] ?? 1 } : { position: i / (stops.length - 1), color: hex(s), opacity: 1 })),
});
/** A linear gradient: colours, or [position, colour, opacity] triples. Top to bottom unless told otherwise. */
export const lin = (stops, from = [0.5, 0], to = [0.5, 1]) => gradient('GRADIENT_LINEAR', stops, from, to);
export const rad = (stops, from = [0.5, 0.5], to = [1, 0.5]) => gradient('GRADIENT_RADIAL', stops, from, to);
/** A colour with an opacity. */
export const alpha = (color, opacity) => ({ alpha: opacity, color });
export const shadow = (y = 8, blur = 24, opacity = 0.12, color = '#0b1020', spread = 0) => ({ type: 'DROP_SHADOW', visible: true, color: hex(color), opacity, offsetX: 0, offsetY: y, blur, spread });

// -------------------------------------------------------------------- specs

const flat = (kids) => kids.flat(9).filter(Boolean);
/** A frame without a layout: its children say where they are (x, y). */
export const box = (name, o = {}, ...kids) => ({ t: 'FRAME', name, o, kids: flat(kids) });
export const row = (name, o = {}, ...kids) => ({ t: 'FRAME', name, o: { dir: 'row', ...o }, kids: flat(kids) });
export const col = (name, o = {}, ...kids) => ({ t: 'FRAME', name, o: { dir: 'col', ...o }, kids: flat(kids) });
/** Text. `style` is '@Name' of a text style, or [size, weight, line height, letter spacing]. */
export const text = (characters, style, color, o = {}) => ({ t: 'TEXT', name: o.name ?? characters.slice(0, 32).replace(/\s+/g, ' ').trim(), characters, style, o: { bg: color, ...o } });
export const rect = (name, o) => ({ t: 'RECTANGLE', name, o });
export const ell = (name, o) => ({ t: 'ELLIPSE', name, o });
export const poly = (name, points, o) => ({ t: 'POLYGON', name, o: { ...o, points } });
export const star = (name, points, inner, o) => ({ t: 'STAR', name, o: { ...o, points, inner } });
/** A vector from SVG path data, moved by x, y and scaled. */
export const path = (name, d, o) => ({ t: 'VECTOR', name, d, o });
/** An icon on its 24 x 24 grid, drawn with strokes. */
export const icon = (name, size = 24, color = '#111111', o = {}) => {
  if (!(name in ICONS)) throw new Error(`No icon "${name}"`);
  const { weight = 2, ...rest } = o;
  const f = size / 24;
  return box(o.name ?? `Icon / ${name}`, { w: size, h: size, clip: false, ...rest }, ICONS[name].map((shape, i) => path(ICONS[name].length > 1 ? `Path ${i + 1}` : 'Path', shape.replace(/^!/, ''), { scale: f, constrain: 'SCALE', ...(shape.startsWith('!') ? { bg: color } : { stroke: color, sw: weight * f, cap: 'ROUND', join: 'ROUND' }) })));
};
/** A component; `props` maps a property's name to its default, e.g. { Label: 'Button', 'Show icon': true }. */
export const comp = (name, spec, props = {}, description = '') => ({ ...spec, name, comp: { props, description } });
/** A component set: variants as [{ Type: 'Primary' }, spec] pairs. */
export const set = (name, variants, props = {}, o = {}, description = '') => ({
  t: 'FRAME', name, set: { props, description }, o: { dir: 'row', wrap: true, gap: 24, lineGap: 24, p: 32, r: 16, bg: '#ffffff', stroke: '#9747ff', dash: [6, 4], ...o },
  kids: variants.map(([values, spec]) => ({ ...spec, name: Object.entries(values).map(([k, v]) => `${k}=${v}`).join(', '), variant: values, comp: { props: {} } })),
});
/** An instance. `is` picks the variant, `set` the property values, `over` changes layers by name. */
export const use = (component, o = {}) => ({ t: 'FRAME', name: o.name ?? component, use: component, o, kids: [] });

// ------------------------------------------------------------------ builder

export class Kit {
  constructor(slug, title, kind = 'DESIGN') {
    this.slug = slug;
    this.count = 0;
    this.doc = { ...core.createDocument(title, 'DESIGN'), id: this.id(), nodes: {} };
    this.kind = kind;
    this.styles = {};
    this.vars = {};
    this.modes = {};
    this.effects = {};
    this.named = {};
    this.components = {};
    this.pages = [];
    this.links = [];
    this.uses = [];
  }

  /** IDs that are the same at every build, so that rebuilding changes nothing that was not changed. */
  id() {
    let out = '';
    for (let part = 0; out.length < 16; part++) {
      let h = (0x811c9dc5 ^ (part * 0x9e3779b1)) >>> 0;
      for (const ch of `${this.slug}/${this.count}`) h = Math.imul(h ^ ch.charCodeAt(0), 0x01000193) >>> 0;
      for (let i = 0; i < 5 && out.length < 16; i++) { out += '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'[h % 62]; h = Math.floor(h / 62); }
    }
    this.count++;
    (this.given ??= new Set()).add(out);
    return out;
  }

  /** Text styles: { 'Heading/Large': [size, weight, line height, letter spacing] }. */
  textStyles(styles) {
    for (const [name, [fontSize, fontWeight, lineHeight = null, letterSpacing = 0, description = '']] of Object.entries(styles)) {
      const id = this.id();
      this.styles[name] = id;
      this.doc.styles[id] = { id, name, description, type: 'TEXT', paints: [], effects: [], grids: [], text: { fontFamily: 'Inter', fontSize, fontWeight, italic: false, lineHeight, letterSpacing, textDecoration: 'NONE', textCase: 'ORIGINAL', paragraphSpacing: 0 } };
    }
  }

  effectStyles(styles) {
    for (const [name, effects] of Object.entries(styles)) {
      const id = this.id();
      this.effects[name] = { id, effects };
      this.doc.styles[id] = { id, name, description: '', type: 'EFFECT', paints: [], text: { fontFamily: 'Inter', fontSize: 16, fontWeight: 400, italic: false, lineHeight: null, letterSpacing: 0, textDecoration: 'NONE', textCase: 'ORIGINAL', paragraphSpacing: 0 }, effects, grids: [] };
    }
  }

  /** A collection of variables: names to one value for each mode (or one value for all). Colours are '#rrggbb', numbers numbers, '$name' an alias. */
  variables(name, modes, values, scopes = {}) {
    const collectionId = this.id();
    const list = modes.map((mode) => ({ id: this.id(), name: mode }));
    this.doc.variableCollections[collectionId] = { id: collectionId, name, modes: list };
    for (const mode of list) this.modes[mode.name] = { collectionId, modeId: mode.id };
    for (const [key, value] of Object.entries(values)) {
      const id = this.id();
      const each = Array.isArray(value) ? value : modes.map(() => value);
      const type = typeof each[0] === 'number' ? 'FLOAT' : typeof each[0] === 'string' && !/^[#$]/.test(each[0]) ? 'STRING' : 'COLOR';
      const scope = Object.entries(scopes).find(([prefix]) => key.startsWith(prefix))?.[1] ?? [];
      this.vars[key] = { id, value: each[0] };
      this.doc.variables[id] = {
        id, name: key, description: '', collectionId, type, scopes: scope,
        valuesByMode: Object.fromEntries(list.map((mode, i) => [mode.id, typeof each[i] === 'string' && each[i].startsWith('$') ? { alias: this.vars[each[i].slice(1)].id } : type === 'COLOR' ? hex(each[i]) : each[i]])),
      };
    }
  }

  valueOf(token) {
    const found = this.vars[token.slice(1)];
    if (!found) throw new Error(`No variable "${token}" in ${this.slug}`);
    return typeof found.value === 'string' && found.value.startsWith('$') ? this.valueOf(found.value) : found.value;
  }

  paints(value, key, bound) {
    if (value === undefined || value === null) return [];
    return (Array.isArray(value) ? value : [value]).map((paint, i) => {
      if (typeof paint === 'string' || 'alpha' in paint) {
        const color = typeof paint === 'string' ? paint : paint.color;
        const opacity = typeof paint === 'string' ? 1 : paint.alpha;
        if (color.startsWith('$')) {
          const value_ = this.valueOf(color);
          bound[`${key}.${i}`] = this.vars[color.slice(1)].id;
          return core.solidPaint(hex(value_), opacity);
        }
        return core.solidPaint(hex(color), opacity);
      }
      return paint;
    });
  }

  number(value, key, bound) {
    if (typeof value !== 'string') return value;
    bound[key] = this.vars[value.slice(1)].id;
    return this.valueOf(value);
  }

  /** Adds a page. `rows` is a list of rows of frames, set out with even gaps once their sizes are known. */
  page(name, rows, { bg = '#e9eaee', gap = 100, kind = this.kind, device = 'NONE', flows = [] } = {}) {
    const id = this.id();
    const keys = freshKeys(this.pages.length + 1);
    const list = rows.map((r) => (Array.isArray(r) ? r : [r]));
    const page = { ...core.createPage(name, keys[keys.length - 1], kind), id, backgroundColor: hex(bg), prototypeDevice: device };
    this.doc.nodes[id] = page;
    const kids = list.flat();
    const order = freshKeys(kids.length);
    this.pages.push({ id, name, flows, gap, rows: null });
    const ids = kids.map((spec, i) => { const made = this.add(spec, id, order[i], null); (this.top ??= {})[spec.name] ??= made; return made; });
    let at = 0;
    this.pages[this.pages.length - 1].rows = list.map((r) => ids.slice(at, (at += r.length)));
    return id;
  }

  add(spec, parentId, order, owner, inLayout = null) {
    const o = spec.o ?? {};
    const bound = {};
    const props = { name: spec.name, id: this.id() };
    const isText = spec.t === 'TEXT';
    const isVector = spec.t === 'VECTOR';
    props.fills = this.paints(o.bg, 'fills', bound);
    if (o.stroke !== undefined) props.strokes = this.paints(o.stroke, 'strokes', bound);
    else if (isVector) props.strokes = [];
    if (o.sw !== undefined) props.strokeWeight = o.sw;
    if (o.sides) props.strokeSides = { top: o.sides[0], right: o.sides[1], bottom: o.sides[2], left: o.sides[3] };
    if (o.strokeAlign) props.strokeAlign = o.strokeAlign;
    if (o.cap) props.strokeCap = o.cap;
    if (o.join) props.strokeJoin = o.join;
    if (o.dash) props.dashPattern = o.dash;
    if (o.opacity !== undefined) props.opacity = o.opacity;
    if (o.blend) props.blendMode = o.blend;
    if (o.rot) props.rotation = o.rot;
    if (o.hidden) props.visible = false;
    if (o.mask) props.isMask = true;
    if (o.fixed) props.scrollBehavior = 'FIXED';
    if (o.x !== undefined) props.x = o.x;
    if (o.y !== undefined) props.y = o.y;
    if (o.shadow) {
      if (typeof o.shadow === 'string') { props.effects = this.effects[o.shadow].effects; props.styleRefs = { effects: this.effects[o.shadow].id }; }
      else props.effects = Array.isArray(o.shadow) ? o.shadow : [o.shadow];
    }
    if (o.blur) props.effects = [...(props.effects ?? []), core.blurEffect('LAYER_BLUR', o.blur)];
    for (const key of ['minWidth', 'maxWidth', 'minHeight', 'maxHeight']) if (o[key] !== undefined) props[key] = o[key];
    if (o.r !== undefined) {
      if (Array.isArray(o.r)) props.cornerRadii = o.r;
      else props.cornerRadius = this.number(o.r, 'cornerRadius', bound);
    }
    if (o.abs) props.layoutPositioning = 'ABSOLUTE';
    if (o.constrain) props.constraints = { horizontal: Array.isArray(o.constrain) ? o.constrain[0] : o.constrain, vertical: Array.isArray(o.constrain) ? o.constrain[1] : o.constrain };
    if (o.mode) props.variableModes = Object.fromEntries((Array.isArray(o.mode) ? o.mode : [o.mode]).map((m) => [this.modes[m].collectionId, this.modes[m].modeId]));
    const size = (value, axis, key) => {
      if (value === undefined) return;
      const sizing = axis === 'w' ? 'layoutSizingHorizontal' : 'layoutSizingVertical';
      if (value === 'fill') { if (!inLayout && !spec.use) throw new Error(`"${spec.name}" fills, but nothing lays it out`); props[sizing] = 'FILL'; if (!isText) props[key] = (axis === 'w' ? o.from : undefined) ?? 40; }
      else if (value === 'hug') props[sizing] = 'HUG';
      else { props[sizing] = 'FIXED'; props[key] = this.number(value, key, bound); }
    };

    if (spec.t === 'FRAME') {
      props.clipsContent = o.clip ?? (!o.dir && !spec.use);
      if (o.dir) {
        const [t, rr, b, l] = Array.isArray(o.p) ? (o.p.length === 2 ? [o.p[0], o.p[1], o.p[0], o.p[1]] : o.p) : [o.p ?? 0, o.p ?? 0, o.p ?? 0, o.p ?? 0];
        Object.assign(props, {
          layoutMode: o.dir === 'row' ? 'HORIZONTAL' : 'VERTICAL',
          paddingTop: this.number(t, 'paddingTop', bound), paddingRight: this.number(rr, 'paddingRight', bound), paddingBottom: this.number(b, 'paddingBottom', bound), paddingLeft: this.number(l, 'paddingLeft', bound),
          itemSpacing: o.gap === 'auto' ? 0 : this.number(o.gap ?? 0, 'itemSpacing', bound),
          primaryAxisAlignItems: o.gap === 'auto' ? 'SPACE_BETWEEN' : { start: 'MIN', center: 'CENTER', end: 'MAX' }[o.justify ?? 'start'],
          counterAxisAlignItems: { start: 'MIN', center: 'CENTER', end: 'MAX', baseline: 'BASELINE' }[o.align ?? 'start'],
          layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG',
        });
        if (o.wrap) { props.layoutWrap = 'WRAP'; props.counterAxisSpacing = o.lineGap ?? o.gap ?? 0; }
      }
      if (o.overflow) props.overflow = o.overflow;
      if (o.overlay) Object.assign(props, { overlayPosition: o.overlay, overlayBackground: { color: hex('#000000'), opacity: 0.45 } });
      if (o.grid) props.layoutGrids = [o.grid];
      if (o.notes) props.slideNotes = o.notes;
    }
    if (isText) {
      props.characters = spec.characters;
      if (typeof spec.style === 'string') {
        const styleId = this.styles[spec.style.slice(1)];
        if (!styleId) throw new Error(`No text style "${spec.style}" in ${this.slug}`);
        props.styleRefs = { text: styleId };
        Object.assign(props, this.doc.styles[styleId].text);
      } else {
        const [fontSize, fontWeight = 400, lineHeight = null, letterSpacing = 0] = spec.style;
        Object.assign(props, { fontSize, fontWeight, lineHeight, letterSpacing });
      }
      if (o.align) props.textAlign = { left: 'LEFT', center: 'CENTER', right: 'RIGHT' }[o.align];
      if (o.upper) props.textCase = 'UPPER';
      if (o.deco) props.textDecoration = o.deco;
      if (o.italic) props.italic = true;
      if (o.w !== undefined) props.textAutoResize = 'HEIGHT';
      if (o.max) { props.maxLines = o.max; props.textTruncation = 'ENDING'; }
      if (o.ranges) props.styleRanges = o.ranges.map(([part, style]) => { const start = spec.characters.indexOf(part); if (start < 0) throw new Error(`"${part}" is not in "${spec.characters}"`); return { start, end: start + part.length, ...style, ...(style.color ? { color: hex(style.color) } : {}) }; });
    }
    if (spec.t === 'ELLIPSE' && o.arc) [props.arcStart, props.arcSweep, props.arcRatio] = o.arc;
    if (o.points) props.pointCount = o.points;
    if (o.inner) props.innerRadius = o.inner;
    if (isVector) {
      const s = o.scale ?? 1;
      props.network = networkFromSubpaths(transformSubpaths(parsePathData(spec.d), [Array.isArray(s) ? s[0] : s, 0, 0, Array.isArray(s) ? s[1] : s, 0, 0]));
      for (const v of props.network.vertices) { v.x = round(v.x); v.y = round(v.y); }
      if (o.evenodd) props.windingRule = 'EVENODD';
      if (o.arrow) props.endArrow = o.arrow;
    }
    size(o.w, 'w', 'width');
    size(o.h, 'h', 'height');
    if (isText && o.w === undefined) props.layoutSizingHorizontal = 'HUG';
    if (isText) props.layoutSizingVertical = 'HUG';

    // Components
    let inside = owner;
    const propsFor = (defs, target) => {
      props.componentProps = Object.entries(defs).map(([name, value]) => {
        const prop = { id: this.id(), name, type: typeof value === 'boolean' ? 'BOOLEAN' : typeof value === 'object' ? 'INSTANCE_SWAP' : 'TEXT', defaultValue: value };
        if (prop.type === 'INSTANCE_SWAP') { prop.defaultValue = undefined; prop.swap = value; }
        return prop;
      });
      target.props = Object.fromEntries(props.componentProps.map((prop) => [prop.name, prop]));
    };
    if (spec.set) {
      props.kind = 'COMPONENT_SET';
      props.description = spec.set.description;
      inside = { id: props.id, name: spec.name, variants: [], props: {} };
      propsFor(spec.set.props, inside);
      this.components[spec.name] = inside;
    } else if (spec.comp) {
      props.kind = 'COMPONENT';
      props.description = spec.comp.description ?? '';
      if (spec.variant) { props.variantProps = spec.variant; this.named[`${owner.name}/${spec.name}`] = props.id; owner.variants.push({ id: props.id, values: spec.variant, layers: {} }); inside = { ...owner, layers: owner.variants[owner.variants.length - 1].layers }; }
      else { inside = { id: props.id, props: {}, layers: {} }; propsFor(spec.comp.props, inside); this.components[spec.name] = inside; }
    }
    if (o.prop) {
      const refs = typeof o.prop === 'string' ? { [isText ? 'characters' : 'visible']: o.prop } : o.prop;
      props.propRefs = Object.fromEntries(Object.entries(refs).map(([key, name]) => {
        if (!inside?.props[name]) throw new Error(`"${spec.name}" is bound to "${name}", which its component does not have`);
        const prop = inside.props[name];
        if (key === 'visible' && prop.defaultValue === false) props.visible = false;
        if (key === 'characters') props.characters = prop.defaultValue;
        return [key, prop.id];
      }));
    }
    if (inside?.layers && owner && spec.name) (inside.layers[spec.name] ??= props.id);
    props.boundVariables = bound;

    const { id, ...rest } = props;
    const type = spec.t;
    const node = { ...core.createLayer(type, parentId, order, rest), id };
    if (type === 'FRAME' && o.bg === undefined && !spec.use) node.fills = [];
    this.doc.nodes[id] = node;
    if (!owner || spec.set || spec.comp) this.named[spec.name] ??= id;
    if (o.as) this.named[o.as] = id;
    if (spec.use) this.uses.push({ id, component: spec.use, o, given: o });
    if (o.link) this.links.push({ id, link: o.link });
    const keys = freshKeys(spec.kids?.length ?? 0);
    (spec.kids ?? []).forEach((kid, i) => this.add(kid, id, keys[i], inside, o.dir ?? null));
    return id;
  }

  /** The component an instance shows: a plain one, or the variant of a set that fits best. */
  find(name, is = {}) {
    const entry = this.components[name];
    if (!entry) throw new Error(`No component "${name}" in ${this.slug}`);
    if (!entry.variants) return { id: entry.id, entry, layers: entry.layers };
    for (const [key, value] of Object.entries(is)) if (!entry.variants.some((v) => v.values[key] === value)) throw new Error(`${name} has no variant ${key}=${value}`);
    const wanted = { ...entry.variants[0].values, ...is };
    const variant = entry.variants.find((v) => Object.entries(wanted).every(([k, x]) => v.values[k] === x)) ?? entry.variants.find((v) => Object.entries(is).every(([k, x]) => v.values[k] === x));
    if (!variant) throw new Error(`${name} has no variant ${JSON.stringify(wanted)}`);
    return { id: variant.id, entry, layers: variant.layers };
  }

  finish() {
    const nodes = this.doc.nodes;
    for (const page of this.pages) void page;
    // Instances of what is now known, whatever the order things were written in.
    for (const { id, component, o } of this.uses) {
      const { id: componentId, entry, layers } = this.find(component, o.is);
      const main = nodes[componentId];
      const node = nodes[id];
      const values = {};
      for (const [name, value] of Object.entries(o.set ?? {})) {
        const prop = entry.props[name];
        if (!prop) throw new Error(`${component} has no property "${name}"`);
        values[prop.id] = typeof value === 'object' ? this.find(value.use, value.is).id : value;
      }
      const overrides = {};
      for (const [layer, change] of Object.entries(o.over ?? {})) {
        const target = layer === 'self' ? componentId : layers[layer];
        if (!target) throw new Error(`${component} has no layer "${layer}"`);
        const bound = {};
        const out = {};
        if (change.bg !== undefined) { out.fills = this.paints(change.bg, 'fills', bound); out.boundVariables = bound; }
        if (change.stroke !== undefined) out.strokes = this.paints(change.stroke, 'strokes', bound);
        if (change.text !== undefined) out.characters = change.text;
        if (change.hidden !== undefined) out.visible = !change.hidden;
        if (change.inner) {
          const within = this.find(change.of.use, change.of.is).layers;
          out.overrides = Object.fromEntries(Object.entries(change.inner).map(([n, c]) => { const b = {}; return [within[n], { strokes: this.paints(c.stroke, 'strokes', b), boundVariables: b }]; }));
        }
        if (change.is || change.set) {
          const inner = this.uses.find((u) => u.id === target);
          const innerFound = this.find(inner.component, { ...inner.o.is, ...change.is });
          if (change.is) out.componentId = innerFound.id;
          if (change.set) out.propValues = { ...nodes[target].propValues, ...Object.fromEntries(Object.entries(change.set).map(([n, v]) => [innerFound.entry.props[n].id, typeof v === 'object' ? this.find(v.use, v.is).id : v])) };
        }
        overrides[target] = out;
      }
      nodes[id] = {
        ...node, kind: 'INSTANCE', componentId, propValues: values, overrides,
        fills: main.fills, clipsContent: main.clipsContent,
        width: o.w === undefined || typeof o.w === 'string' ? main.width : node.width,
        height: o.h === undefined || typeof o.h === 'string' ? main.height : node.height,
        layoutSizingHorizontal: o.w === undefined ? (main.layoutSizingHorizontal === 'HUG' ? 'HUG' : 'FIXED') : node.layoutSizingHorizontal,
        layoutSizingVertical: o.h === undefined ? (main.layoutSizingVertical === 'HUG' ? 'HUG' : 'FIXED') : node.layoutSizingVertical,
      };
    }
    // What instance-swap properties start with.
    for (const entry of Object.values(this.components)) {
      const owner = nodes[entry.id];
      owner.componentProps = owner.componentProps.map(({ swap, ...prop }) => (swap ? { ...prop, defaultValue: this.find(swap.use, swap.is).id } : prop));
    }
    for (const { id, link } of this.links) {
      const list = (Array.isArray(link) ? link : [link]).map((l) => (typeof l === 'string' ? { to: l } : l));
      nodes[id] = { ...nodes[id], reactions: list.map((l) => {
        const destinationId = l.to ? this.top[l.to] ?? this.named[l.to] : null;
        if (l.to && !destinationId) throw new Error(`A link goes to "${l.to}", which is not there`);
        const transition = { ...core.DEFAULT_TRANSITION, type: l.anim ?? 'DISSOLVE', direction: l.dir ?? 'LEFT', duration: l.ms ?? 300, easing: l.ease ?? 'EASE_OUT' };
        const type = l.back ? 'BACK' : l.close ? 'CLOSE_OVERLAY' : l.overlay ? 'OPEN_OVERLAY' : l.change ? 'CHANGE_TO' : 'NAVIGATE';
        return { id: this.id(), trigger: core.newTrigger(l.on ?? 'ON_CLICK', l.delay ? { delay: l.delay } : {}), actions: [core.newAction(type, { destinationId, transition })] };
      }) };
    }
    for (const page of this.pages) nodes[page.id].flows = page.flows.map(([name, frame, description]) => ({ id: this.id(), name, startId: this.top[frame], ...(description ? { description } : {}) }));

    let doc = { ...this.doc, nodes: { ...nodes } };
    this.after?.forEach((change) => { doc = change(doc); });
    doc = core.restoreLayout({ ...doc, nodes: {} }, doc, getBrowserMeasurer());
    // A component laid out late reaches its instances in the next pass.
    for (let i = 0; i < 6; i++) {
      const next = core.restoreLayout({ ...doc, nodes: {} }, doc, getBrowserMeasurer());
      const moved = Object.keys(next.nodes).some((id) => ['x', 'y', 'width', 'height'].some((k) => Math.abs((next.nodes[id][k] ?? 0) - (doc.nodes[id]?.[k] ?? 0)) > 0.01));
      doc = next;
      if (!moved) break;
      if (i === 5) console.warn(`${this.slug}: the layout has not settled`);
    }
    if (this.kind !== 'WHITEBOARD') {
      const placed = { ...doc.nodes };
      for (const page of this.pages) {
        let y = 0;
        for (const ids of page.rows) {
          let x = 0;
          let height = 0;
          for (const id of ids) {
            placed[id] = { ...placed[id], x, y };
            x += placed[id].width + page.gap;
            height = Math.max(height, placed[id].height);
          }
          y += height + page.gap;
        }
      }
      doc = { ...doc, nodes: placed };
    }
    if (this.kind === 'SLIDES') doc = core.arrangeSlides(doc);
    // What the core itself added (notes, shapes, connectors) has IDs of its own making: give those the same ones at every build too.
    const made = Object.keys(doc.nodes).filter((id) => !this.given.has(id) && !doc.nodes[id].sourceId);
    if (made.length === 0) return doc;
    const ids = new Map(made.map((id) => [id, this.id()]));
    return JSON.parse(JSON.stringify(doc).replace(/"([0-9A-Za-z]{16})"/g, (all, id) => (ids.has(id) ? `"${ids.get(id)}"` : all)));
  }
}

// ----------------------------------------------------------------- the file

/** Leaves out of each layer what opening the file puts back by itself, which makes a file several times smaller. */
export function compactFile(doc, date) {
  const file = core.toFile(doc, { createdAt: date, updatedAt: date });
  const full = core.parseFile(JSON.parse(core.serializeFile(file)));
  const document = full.file.document;
  const defaults = {};
  const defaultsOf = (node) => {
    const key = node.type;
    if (!defaults[key]) {
      const page = core.createPage('Page', 'a0');
      const bare = node.type === 'PAGE' ? { ...page, id: 'x' } : { id: 'x', type: node.type, name: '', parentId: page.id, order: 'a0' };
      const parsed = core.repairDocument({ id: 'd', name: 'd', nodes: node.type === 'PAGE' ? { x: { id: 'x', type: 'PAGE', name: 'Page', parentId: null, order: 'a0' } } : { [page.id]: page, x: bare }, assets: {}, styles: {}, variables: {}, variableCollections: {}, publication: null });
      defaults[key] = parsed.doc.nodes.x ?? {};
    }
    return defaults[key];
  };
  const keep = new Set(['id', 'type', 'name', 'parentId', 'order', 'x', 'y', 'width', 'height']);
  const nodes = {};
  for (const [id, node] of Object.entries(document.nodes)) {
    const base = defaultsOf(node);
    nodes[id] = Object.fromEntries(Object.entries(node).filter(([key, value]) => keep.has(key) || JSON.stringify(value) !== JSON.stringify(base[key])));
  }
  const small = JSON.stringify({ ...full.file, document: { ...document, nodes } });
  const back = core.parseFileText(small);

  const same = (a, b) => (a === b ? true : typeof a !== 'object' || typeof b !== 'object' || !a || !b ? false : [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => same(a[k], b[k])));
  if (!same(back.file.document, document)) {
    const bad = Object.keys(document.nodes).find((id) => !same(back.file.document.nodes[id], document.nodes[id]));
    console.warn(`the short file does not read back the same (${bad && document.nodes[bad].name}); writing the long one`);
    return JSON.stringify(full.file);
  }
  return small;
}

/** Things a careful designer would not leave in: text cut off by its frame, or running into its neighbour. */
export function inspect(doc) {
  const out = [];
  const children = {};
  for (const node of Object.values(doc.nodes)) if (node.parentId) (children[node.parentId] ??= []).push(node);
  const pathOf = (node) => (node.parentId && doc.nodes[node.parentId]?.parentId ? `${pathOf(doc.nodes[node.parentId])} > ` : '') + node.name;
  for (const node of Object.values(doc.nodes)) {
    if (node.type === 'PAGE' || node.visible === false || node.sourceId) continue;
    const parent = doc.nodes[node.parentId];
    if (parent.type !== 'FRAME' || node.rotation) continue;
    const over = Math.max(node.x + node.width - parent.width, node.y + node.height - parent.height, -node.x, -node.y);
    if ((node.type === 'TEXT' || parent.layoutMode !== 'NONE') && node.layoutPositioning === 'AUTO' && over > 1 && !(node.type === 'VECTOR') && parent.overflow === 'NONE') out.push(`${pathOf(node)}: ${Math.round(over)} px outside its frame`);
  }
  for (const list of Object.values(children)) {
    const texts = list.filter((n) => n.type === 'TEXT' && n.visible !== false && !n.rotation);
    texts.forEach((a, i) => texts.slice(i + 1).forEach((b) => {
      const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
      const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
      if (w > 1 && h > 2) out.push(`${pathOf(a)} overlaps ${b.name}`);
    }));
  }
  return out;
}
