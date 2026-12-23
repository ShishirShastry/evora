import { createLayer, solidPaint } from '../document/factory';
import { patchNodes, setNodes } from '../document/mutate';
import { isLayer, type Document, type FrameNode, type LayerNode, type LayerPatch, type NodeId, type Paint, type RGB, type SlideThemeId, type TextNode, type Variable, type VariableCollection } from '../document/schema';
import { insertionKeys } from '../ops/ordering';
import { getChildIds, getDescendantIds } from '../scene/tree';
import { resolveVariable } from '../tokens/tokens';
import { SLIDE_HEIGHT, SLIDE_LAYOUTS, SLIDE_WIDTH, slideOf, type LayoutPart, type SlideLayout } from './slides';

/**
 * Themes: the colours, fonts and layouts of a deck, to choose from. A slide
 * remembers its theme (`slideTheme`) and its layout (`slideLayout`), and each
 * layer of the layout which part of it it is (`slidePart`).
 *
 * The colours and the two fonts are variables: one collection, "Slide theme",
 * with a mode for each theme in use, chosen on the slide. So they are there
 * for people's own layers too, can be changed in the Variables panel for the
 * whole deck at once, and a colour or font somebody sets by hand comes off
 * its variable by itself, as with any variable. Sizes, weights and places
 * cannot be variables of a layout, so a change of theme compares them: what
 * still is as the old theme made it is made as the new one has it, and
 * whatever somebody changed stays.
 */

/** What a colour of a theme is for. */
export type ThemeColor = 'BACKGROUND' | 'TEXT' | 'QUIET' | 'ACCENT' | 'ON_ACCENT' | 'SECOND' | 'SURFACE';
type ThemeFont = 'HEADING' | 'BODY';

interface Decoration {
  name: string;
  type: 'RECTANGLE' | 'ELLIPSE';
  box: { x: number; y: number; width: number; height: number };
  color: ThemeColor;
  opacity?: number;
  radius?: number;
}

export interface SlideTheme {
  id: SlideThemeId;
  label: string;
  colors: Readonly<Record<ThemeColor, RGB>>;
  /** `tracking` is the space between letters, as a part of the font size. */
  heading: { family: string; weight: number; tracking?: number };
  body: { family: string; weight: number };
  /** What a layout's parts have another way in this theme. */
  parts?: Partial<Record<SlideLayout, Readonly<Record<string, Partial<LayoutPart>>>>>;
  /** Layouts lying on the accent colour in place of the background. */
  onAccent?: readonly SlideLayout[];
  /** Shapes behind the text, by layout. ALL: on every layout that has none of its own. */
  decorations?: Partial<Record<SlideLayout | 'ALL', readonly Decoration[]>>;
}

const hex = (value: string): RGB => ({ r: parseInt(value.slice(1, 3), 16) / 255, g: parseInt(value.slice(3, 5), 16) / 255, b: parseInt(value.slice(5, 7), 16) / 255 });
const colors = (background: string, text: string, quiet: string, accent: string, onAccent: string, second: string, surface: string): SlideTheme['colors'] => ({
  BACKGROUND: hex(background),
  TEXT: hex(text),
  QUIET: hex(quiet),
  ACCENT: hex(accent),
  ON_ACCENT: hex(onAccent),
  SECOND: hex(second),
  SURFACE: hex(surface),
});

/** The themes, in the order they are offered. Fonts other than Inter come from Google Fonts, as in the font picker, and are kept in the file. */
export const SLIDE_THEMES: readonly SlideTheme[] = [
  {
    id: 'PLAIN',
    label: 'Plain',
    colors: colors('#ffffff', '#121217', '#5c5c66', '#2563eb', '#ffffff', '#0d9488', '#e7e7ea'),
    heading: { family: 'Inter', weight: 700 },
    body: { family: 'Inter', weight: 400 },
  },
  {
    id: 'PAPER',
    label: 'Paper',
    colors: colors('#f7f2e8', '#2b2420', '#6b5f55', '#a8452a', '#fff8ee', '#476a5b', '#e8dfcf'),
    heading: { family: 'Fraunces', weight: 600, tracking: -0.01 },
    body: { family: 'Inter', weight: 400 },
    parts: {
      TITLE: { Title: { box: { x: 140, y: 250, width: 1640, height: 340 } }, Subtitle: { box: { x: 140, y: 670, width: 1640, height: 160 } } },
      QUOTE: { Quote: { align: 'CENTER' }, Attribution: { align: 'CENTER' } },
    },
    decorations: {
      TITLE: [{ name: 'Rule', type: 'RECTANGLE', box: { x: 146, y: 622, width: 160, height: 8 }, color: 'ACCENT' }],
      SECTION: [{ name: 'Rule', type: 'RECTANGLE', box: { x: 880, y: 780, width: 160, height: 8 }, color: 'ACCENT' }],
      TITLE_BODY: [{ name: 'Rule', type: 'RECTANGLE', box: { x: 140, y: 262, width: 1640, height: 2 }, color: 'QUIET', opacity: 0.35 }],
      TWO_COLUMNS: [
        { name: 'Rule', type: 'RECTANGLE', box: { x: 140, y: 262, width: 1640, height: 2 }, color: 'QUIET', opacity: 0.35 },
        { name: 'Column rule', type: 'RECTANGLE', box: { x: 959, y: 310, width: 2, height: 630 }, color: 'QUIET', opacity: 0.35 },
      ],
    },
  },
  {
    id: 'NIGHT',
    label: 'Night',
    colors: colors('#0d1017', '#f3f5fa', '#a0a9bb', '#8aa4ff', '#0d1017', '#5fe0bf', '#1c2230'),
    heading: { family: 'Space Grotesk', weight: 700, tracking: -0.02 },
    body: { family: 'Inter', weight: 400 },
    decorations: {
      TITLE: [
        { name: 'Moon', type: 'ELLIPSE', box: { x: 1340, y: -260, width: 860, height: 860 }, color: 'ACCENT', opacity: 0.16 },
        { name: 'Small moon', type: 'ELLIPSE', box: { x: 1650, y: 520, width: 190, height: 190 }, color: 'SECOND', opacity: 0.55 },
      ],
      SECTION: [{ name: 'Moon', type: 'ELLIPSE', box: { x: 530, y: 110, width: 860, height: 860 }, color: 'ACCENT', opacity: 0.14 }],
      BIG_NUMBER: [{ name: 'Moon', type: 'ELLIPSE', box: { x: 1340, y: 420, width: 860, height: 860 }, color: 'SECOND', opacity: 0.12 }],
    },
  },
  {
    id: 'SIGNAL',
    label: 'Signal',
    colors: colors('#fff7f2', '#17120f', '#6a5b53', '#d6330f', '#ffffff', '#17120f', '#f3ded3'),
    heading: { family: 'Inter', weight: 800, tracking: -0.035 },
    body: { family: 'Inter', weight: 500 },
    onAccent: ['TITLE', 'SECTION'],
    parts: {
      TITLE: { Title: { box: { x: 140, y: 110, width: 1640, height: 560 }, size: 168, vertical: 'TOP' }, Subtitle: { box: { x: 140, y: 820, width: 1640, height: 130 }, vertical: 'BOTTOM' } },
      SECTION: { Title: { box: { x: 140, y: 140, width: 1640, height: 800 }, size: 200, align: 'LEFT', vertical: 'BOTTOM' } },
      QUOTE: { Quote: { size: 104, weight: 800 } },
      BIG_NUMBER: { Number: { size: 460, box: { x: 140, y: 160, width: 1640, height: 520 } } },
    },
  },
  {
    id: 'MEADOW',
    label: 'Meadow',
    colors: colors('#f4f8f1', '#15301f', '#4f6656', '#1f6b41', '#f4f8f1', '#e2a336', '#dbe8d8'),
    heading: { family: 'DM Sans', weight: 700, tracking: -0.02 },
    body: { family: 'DM Sans', weight: 400 },
    onAccent: ['SECTION', 'QUOTE'],
    decorations: {
      TITLE: [
        { name: 'Hill', type: 'ELLIPSE', box: { x: 900, y: 800, width: 1500, height: 900 }, color: 'ACCENT', opacity: 0.18 },
        { name: 'Sun', type: 'ELLIPSE', box: { x: 1560, y: 120, width: 200, height: 200 }, color: 'SECOND' },
      ],
      BIG_NUMBER: [{ name: 'Sun', type: 'ELLIPSE', box: { x: 1420, y: 300, width: 360, height: 360 }, color: 'SECOND' }],
    },
  },
  {
    id: 'HARBOUR',
    label: 'Harbour',
    colors: colors('#ffffff', '#10233f', '#51617a', '#0b4f8a', '#ffffff', '#e8613c', '#e3ebf3'),
    heading: { family: 'IBM Plex Sans', weight: 700, tracking: -0.01 },
    body: { family: 'IBM Plex Sans', weight: 400 },
    onAccent: ['TITLE', 'SECTION'],
    parts: {
      SECTION: { Title: { align: 'LEFT' } },
      TITLE: { Subtitle: { box: { x: 140, y: 660, width: 1640, height: 160 } } },
    },
    decorations: {
      TITLE: [{ name: 'Waterline', type: 'RECTANGLE', box: { x: 0, y: 1040, width: 1920, height: 40 }, color: 'SECOND' }],
      SECTION: [{ name: 'Waterline', type: 'RECTANGLE', box: { x: 0, y: 1040, width: 1920, height: 40 }, color: 'SECOND' }],
      IMAGE: [{ name: 'Edge', type: 'RECTANGLE', box: { x: 0, y: 0, width: 28, height: 1080 }, color: 'ACCENT' }],
      ALL: [{ name: 'Edge', type: 'RECTANGLE', box: { x: 0, y: 0, width: 28, height: 1080 }, color: 'ACCENT' }],
    },
  },
];

export const slideThemeOf = (id: SlideThemeId | undefined): SlideTheme | null => SLIDE_THEMES.find((theme) => theme.id === id) ?? null;

/** Layout parts set in the heading font. */
const HEADINGS = new Set(['Title', 'Quote', 'Number']);

// --------------------------------------------------------------- variables

/** The collection's ID and those of its variables and modes are the same in every file, so that slides pasted into another themed deck find them. */
const COLLECTION = 'evora-slide-theme';
const modeId = (theme: SlideThemeId): string => `${COLLECTION}-${theme.toLowerCase()}`;
const variableId = (role: ThemeColor | ThemeFont): string => `${COLLECTION}-${role.toLowerCase().replace('_', '-')}`;
const ROLES: readonly [ThemeColor | ThemeFont, string][] = [
  ['BACKGROUND', 'Background'],
  ['TEXT', 'Text'],
  ['QUIET', 'Quiet text'],
  ['ACCENT', 'Accent'],
  ['ON_ACCENT', 'Text on accent'],
  ['SECOND', 'Second accent'],
  ['SURFACE', 'Surface'],
  ['HEADING', 'Heading font'],
  ['BODY', 'Body font'],
];

/** What each variable of a slide theme is for, by its ID. */
export const SLIDE_THEME_VARIABLES: Readonly<Record<string, ThemeColor | 'HEADING' | 'BODY' | undefined>> = Object.fromEntries(ROLES.map(([role]) => [variableId(role), role]));

/** The document with the theme's variables in it. What somebody changed of them stays as it is. */
function withThemeVariables(doc: Document, theme: SlideTheme): Document {
  const held = doc.variableCollections[COLLECTION];
  const mode = modeId(theme.id);
  if (held?.modes.some((each) => each.id === mode) && ROLES.every(([role]) => doc.variables[variableId(role)]?.valuesByMode[mode] !== undefined)) return doc;
  const collection: VariableCollection = held
    ? { ...held, modes: held.modes.some((each) => each.id === mode) ? held.modes : [...held.modes, { id: mode, name: theme.label }] }
    : { id: COLLECTION, name: 'Slide theme', modes: [{ id: mode, name: theme.label }], remote: null, variableOrder: ROLES.map(([role]) => variableId(role)) };
  const variables: Record<string, Variable> = { ...doc.variables };
  for (const [role, name] of ROLES) {
    const id = variableId(role);
    const value = role === 'HEADING' ? theme.heading.family : role === 'BODY' ? theme.body.family : { ...theme.colors[role] };
    const known = variables[id];
    if (known) variables[id] = known.valuesByMode[mode] === undefined ? { ...known, valuesByMode: { ...known.valuesByMode, [mode]: value } } : known;
    else {
      // One somebody deleted comes back with the values of every theme in use.
      const values = Object.fromEntries(
        collection.modes.map((each) => {
          const of = SLIDE_THEMES.find((other) => modeId(other.id) === each.id) ?? theme;
          return [each.id, role === 'HEADING' ? of.heading.family : role === 'BODY' ? of.body.family : { ...of.colors[role] }];
        }),
      );
      variables[id] = { id, name, description: '', collectionId: COLLECTION, type: role === 'HEADING' || role === 'BODY' ? 'STRING' : 'COLOR', scopes: [], valuesByMode: values, remote: null };
    }
  }
  return { ...doc, variables, variableCollections: { ...doc.variableCollections, [COLLECTION]: collection } };
}

// ------------------------------------------------------------------- looks

const BLACK: RGB = { r: 0.07, g: 0.07, b: 0.09 };
const WHITE: RGB = { r: 1, g: 1, b: 1 };

/** How a theme (or none: the look slides have without one) makes a part of a layout. */
interface Look {
  type: 'TEXT' | 'RECTANGLE' | 'ELLIPSE';
  /** Properties compared, and written, one by one. */
  props: Readonly<Record<string, number | string>>;
  /** Of the theme; null without one, when the slide's ink decides. */
  color: ThemeColor | null;
  /** The opacity of the paint. */
  paint: number;
  font: ThemeFont | null;
}

interface Size {
  width: number;
  height: number;
}

const close = (a: unknown, b: unknown): boolean => a === b || (typeof a === 'number' && typeof b === 'number' && Math.abs(a - b) < 0.02);

const onAccent = (theme: SlideTheme | null, layout: SlideLayout | undefined): boolean => layout !== undefined && theme?.onAccent?.includes(layout) === true;

/** The colour text has on a slide of a layout. */
const inkOf = (theme: SlideTheme, layout: SlideLayout | undefined, quiet: boolean): ThemeColor => (onAccent(theme, layout) ? 'ON_ACCENT' : quiet ? 'QUIET' : 'TEXT');

/** The parts of a layout as a theme makes them, by name, behind to in front. */
function looksOf(theme: SlideTheme | null, layout: SlideLayout | undefined, size: Size): Map<string, Look> {
  const looks = new Map<string, Look>();
  const sx = size.width / SLIDE_WIDTH;
  const sy = size.height / SLIDE_HEIGHT;
  const boxOf = (box: Decoration['box']): Record<string, number> => ({ x: box.x * sx, y: box.y * sy, width: box.width * sx, height: box.height * sy });
  if (theme && layout !== undefined) {
    for (const each of theme.decorations?.[layout] ?? theme.decorations?.ALL ?? []) {
      looks.set(`${DECORATION}${each.name}`, { type: each.type, props: { ...boxOf(each.box), ...(each.type === 'RECTANGLE' ? { cornerRadius: (each.radius ?? 0) * Math.min(sx, sy) } : {}) }, color: each.color, paint: each.opacity ?? 1, font: null });
    }
  }
  for (const base of SLIDE_LAYOUTS.find((entry) => entry.id === layout)?.parts ?? []) {
    const own = theme?.parts?.[layout as SlideLayout]?.[base.name];
    const part: LayoutPart = { ...base, ...own };
    if (part.text === undefined) {
      looks.set(part.name, { type: 'RECTANGLE', props: boxOf(part.box), color: theme ? 'SURFACE' : null, paint: theme ? 1 : 0.12, font: null });
      continue;
    }
    const heading = HEADINGS.has(part.name);
    const fontSize = Math.max(1, Math.round((part.size ?? 44) * Math.min(sx, sy)));
    looks.set(part.name, {
      type: 'TEXT',
      props: {
        ...boxOf(part.box),
        fontSize,
        // A part whose own weight is lighter than a heading's (a quote) keeps it without a theme.
        fontWeight: theme ? (own?.weight ?? (heading ? Math.min(theme.heading.weight, base.weight === 500 ? 600 : 900) : theme.body.weight)) : (part.weight ?? 400),
        letterSpacing: heading ? (theme?.heading.tracking ?? 0) * fontSize : 0,
        textAlign: part.align ?? 'LEFT',
        verticalAlign: part.vertical ?? 'TOP',
        ...(theme ? {} : { fontFamily: 'Inter' }),
      },
      color: theme ? inkOf(theme, layout, part.quiet === true) : null,
      paint: theme ? (part.quiet && onAccent(theme, layout) ? 0.85 : 1) : part.quiet ? 0.65 : 1,
      font: theme ? (heading ? 'HEADING' : 'BODY') : null,
    });
  }
  return looks;
}

const DECORATION = 'Decoration: ';

// ---------------------------------------------------------------- writing

/** What sets a layer's fill, and font, to those of a theme: the bindings, and the values they have on this slide. */
function bound(doc: Document, slideId: NodeId, layer: LayerNode, color: ThemeColor | null, paint: number, font: ThemeFont | null): LayerPatch {
  const boundVariables: Record<string, string> = { ...layer.boundVariables };
  const patch: LayerPatch = {};
  if (color) {
    for (const key of Object.keys(boundVariables)) if (key.startsWith('fills.')) delete boundVariables[key];
    boundVariables['fills.0'] = variableId(color);
    const value = resolveVariable(doc, variableId(color), slideId) as RGB | null;
    patch.fills = [solidPaint(value ? { r: value.r, g: value.g, b: value.b } : BLACK, paint)];
  }
  if (font && layer.type === 'TEXT') {
    boundVariables.fontFamily = variableId(font);
    const value = resolveVariable(doc, variableId(font), slideId);
    if (typeof value === 'string') patch.fontFamily = value;
  }
  patch.boundVariables = boundVariables;
  return patch;
}

const sameColor = (a: RGB, b: RGB): boolean => close(a.r, b.r) && close(a.g, b.g) && close(a.b, b.b);

/** Whether a fill is the ink text and shapes have that nobody coloured: the slide's near-black or white, or the black a new text starts with. */
function isPlainInk(fills: readonly Paint[], opacity?: number): boolean {
  const [paint] = fills;
  if (fills.length !== 1 || paint?.type !== 'SOLID' || !paint.visible) return false;
  if (opacity !== undefined && !close(paint.opacity, opacity)) return false;
  return [BLACK, WHITE, { r: 0, g: 0, b: 0 }].some((color) => sameColor(paint.color, color));
}

/** Whether the fill of a layer is still what a look gave it. */
function hasLookFill(layer: LayerNode, look: Look): boolean {
  if (look.color === null) return layer.boundVariables['fills.0'] === undefined && isPlainInk(layer.fills, look.paint);
  const [paint] = layer.fills;
  return layer.fills.length === 1 && layer.boundVariables['fills.0'] === variableId(look.color) && paint?.type === 'SOLID' && paint.visible && close(paint.opacity, look.paint);
}

/** The layer a look makes. */
function layerFrom(doc: Document, slide: FrameNode, order: string, part: string, look: Look, text?: Partial<TextNode>): LayerNode {
  const decoration = part.startsWith(DECORATION);
  const base = createLayer(look.type, slide.id, order, {
    name: decoration ? part.slice(DECORATION.length) : part,
    ...(look.props as LayerPatch),
    slidePart: part,
    constraints: { horizontal: 'SCALE', vertical: 'SCALE' },
    // Behind everything and out of the way of the pointer.
    ...(decoration ? { locked: true } : {}),
    ...(look.type === 'TEXT' ? { textAutoResize: 'NONE' as const, ...text } : {}),
  });
  return { ...base, ...bound(doc, slide.id, base, look.color, look.paint, look.font) } as LayerNode;
}

/** The slide fields that say which theme a slide has: its own ID, and the mode of the collection that has its colours. */
const themeFields = (slide: FrameNode, theme: SlideThemeId): LayerPatch => ({ slideTheme: theme, variableModes: { ...slide.variableModes, [COLLECTION]: modeId(theme) } });

/** Dresses a slide that was just made: its background, and the parts of its layout, in a theme. Returns the document with the slide and its layers. */
export function addThemedSlide(doc: Document, slide: FrameNode, layout: SlideLayout, themeId: SlideThemeId): Document {
  const theme = slideThemeOf(themeId) as SlideTheme;
  let next = setNodes(withThemeVariables(doc, theme), { [slide.id]: { ...slide, slideLayout: layout, ...themeFields(slide, themeId) } as FrameNode });
  const made = next.nodes[slide.id] as FrameNode;
  next = patchNodes(next, { [slide.id]: bound(next, slide.id, made, onAccent(theme, layout) ? 'ACCENT' : 'BACKGROUND', 1, null) });
  const parts = SLIDE_LAYOUTS.find((entry) => entry.id === layout)?.parts ?? [];
  const layers: Record<NodeId, LayerNode> = {};
  [...looksOf(theme, layout, slide)].forEach(([name, look], i) => {
    const part = parts.find((each) => each.name === name);
    const layer = layerFrom(next, made, `a${i}`, name, look, { characters: part?.text ?? '', listType: part?.bulleted ? 'BULLETED' : 'NONE' });
    layers[layer.id] = layer;
  });
  return setNodes(next, layers);
}

/** The layout of a slide made before slides remembered theirs: the one with the most parts, all of which are on it by name. */
export function guessLayout(doc: Document, slide: FrameNode): SlideLayout | undefined {
  if (slide.slideLayout) return slide.slideLayout as SlideLayout;
  const children = getChildIds(doc, slide.id).map((id) => doc.nodes[id] as LayerNode);
  const has = (part: LayoutPart): boolean => children.some((child) => child.name === part.name && (part.text === undefined ? child.type === 'RECTANGLE' : child.type === 'TEXT'));
  let best: SlideLayout | undefined;
  let most = 0;
  for (const { id, parts } of SLIDE_LAYOUTS) {
    if (parts.length > most && parts.every(has)) {
      best = id;
      most = parts.length;
    }
  }
  return best;
}

/** Gives one slide a theme, leaving alone whatever somebody changed by hand. The variables are in the document. */
function restyle(doc: Document, slideId: NodeId, theme: SlideTheme): Document {
  const slide = slideOf(doc, slideId);
  if (slide?.id !== slideId) return doc;
  const old = slideThemeOf(slide.slideTheme);
  const layout = guessLayout(doc, slide);
  const was = looksOf(old, layout, slide);
  const will = looksOf(theme, layout, slide);
  const oldGround = variableId(onAccent(old, layout) ? 'ACCENT' : 'BACKGROUND');
  // Without a theme, a slide nobody coloured is white.
  const [ground] = slide.fills;
  const plainGround = old ? slide.fills.length === 1 && slide.boundVariables['fills.0'] === oldGround : slide.fills.length === 1 && ground?.type === 'SOLID' && ground.visible && sameColor(ground.color, WHITE) && slide.boundVariables['fills.0'] === undefined;
  let next = patchNodes(doc, { [slideId]: { ...themeFields(slide, theme.id), ...(layout ? { slideLayout: layout } : {}) } });
  if (plainGround) next = patchNodes(next, { [slideId]: bound(next, slideId, next.nodes[slideId] as FrameNode, onAccent(theme, layout) ? 'ACCENT' : 'BACKGROUND', 1, null) });

  const patches: Record<NodeId, LayerPatch> = {};
  const gone: Record<NodeId, null> = {};
  const seen = new Set<string>();
  let keptDecoration = false;
  for (const id of getDescendantIds(next, slideId)) {
    const layer = next.nodes[id];
    if (!isLayer(layer) || layer.sourceId !== null) continue;
    const part = layer.slidePart ?? (slide.slideTheme === undefined && layer.parentId === slideId && was.has(layer.name) && !seen.has(layer.name) ? layer.name : undefined);
    const before = part === undefined || layer.parentId !== slideId || seen.has(part) ? undefined : was.get(part);
    if (part !== undefined && before && before.type === layer.type) {
      seen.add(part);
      const props = layer as unknown as Record<string, unknown>;
      const after = will.get(part);
      if (part.startsWith(DECORATION)) {
        const untouched = hasLookFill(layer, before) && Object.entries(before.props).every(([key, value]) => close(props[key], value));
        if (untouched) gone[id] = null;
        else keptDecoration = true;
        continue;
      }
      if (!after) continue;
      const patch: Record<string, unknown> = { slidePart: part };
      for (const [key, value] of Object.entries(after.props)) if (key in before.props ? close(props[key], before.props[key]) : true) patch[key] = value;
      const fill = hasLookFill(layer, before);
      const font = layer.type === 'TEXT' && (before.font ? layer.boundVariables.fontFamily === variableId(before.font) : layer.boundVariables.fontFamily === undefined && layer.fontFamily === 'Inter');
      Object.assign(patch, bound(next, slideId, layer, fill ? after.color : null, after.paint, font ? after.font : null));
      patches[id] = patch as LayerPatch;
      continue;
    }
    // Somebody's own text: only what they left as it came.
    if (layer.type !== 'TEXT') continue;
    const quiet = layer.slideField !== undefined;
    const paint = layer.fills[0]?.opacity ?? 1;
    const inks = old ? [variableId(inkOf(old, layout, true)), variableId(inkOf(old, layout, false))] : [];
    const held = layer.boundVariables['fills.0'];
    const fill = old ? held !== undefined && inks.includes(held) : held === undefined && isPlainInk(layer.fills);
    const font = layer.boundVariables.fontFamily === undefined && layer.fontFamily === 'Inter' && !old;
    if (fill || font) patches[id] = bound(next, slideId, layer, fill ? inkOf(theme, layout, old ? held === variableId('QUIET') || quiet : quiet || paint < 1) : null, quiet || !old ? 1 : paint, font ? 'BODY' : null);
  }
  next = setNodes(patchNodes(next, patches), gone);

  // The new theme's own shapes, unless somebody deleted or changed those of the old one.
  const hadDecorations = [...was.keys()].some((name) => name.startsWith(DECORATION));
  if (keptDecoration || (hadDecorations && Object.keys(gone).length === 0)) return next;
  const shapes = [...will].filter(([name]) => name.startsWith(DECORATION));
  if (shapes.length === 0) return next;
  const { keys, rekeyed } = insertionKeys(next, slideId, 0, shapes.length);
  next = patchNodes(next, rekeyed);
  return setNodes(next, Object.fromEntries(shapes.map(([name, look], i) => layerFrom(next, next.nodes[slideId] as FrameNode, keys[i] as string, name, look)).map((layer) => [layer.id, layer])));
}

/** Gives slides a theme: its colours, fonts and layouts. Whatever somebody styled or moved by hand stays as it is. */
export function setSlideTheme(doc: Document, slideIds: readonly NodeId[], themeId: SlideThemeId): Document {
  const theme = slideThemeOf(themeId);
  const slides = slideIds.filter((id) => slideOf(doc, id)?.id === id && slideOf(doc, id)?.slideTheme !== themeId);
  if (!theme || slides.length === 0) return doc;
  let next = withThemeVariables(doc, theme);
  for (const id of slides) next = restyle(next, id, theme);
  return next;
}

/** What a new text has on a slide with a theme: its text colour and its body font. Nothing anywhere else. */
export function themedText(doc: Document, parentId: NodeId): LayerPatch {
  const slide = slideOf(doc, parentId);
  const theme = slideThemeOf(slide?.slideTheme);
  if (!slide || !theme || !doc.variableCollections[COLLECTION]) return {};
  const { fills, fontFamily, boundVariables } = bound(doc, slide.id, createLayer('TEXT', parentId, ''), inkOf(theme, slide.slideLayout as SlideLayout | undefined, false), 1, 'BODY');
  return { fills, boundVariables, ...(fontFamily ? { fontFamily } : {}) };
}

/** The colour and font a slide number or footer has on a slide with a theme. One copied from another slide (`from`) keeps what somebody set by hand. */
export function themedField(doc: Document, slide: FrameNode, layer: TextNode, from?: FrameNode): TextNode {
  const theme = slideThemeOf(slide.slideTheme);
  if (!theme || !doc.variableCollections[COLLECTION]) return layer;
  const quiet = (of: FrameNode): ThemeColor => inkOf(slideThemeOf(of.slideTheme) ?? theme, of.slideLayout as SlideLayout | undefined, true);
  const fill = !from || layer.boundVariables['fills.0'] === variableId(quiet(from));
  const font = !from || layer.boundVariables.fontFamily === variableId('BODY');
  return { ...layer, ...bound(doc, slide.id, layer, fill ? quiet(slide) : null, quiet(slide) === 'ON_ACCENT' ? 0.85 : 1, font ? 'BODY' : null) } as TextNode;
}
