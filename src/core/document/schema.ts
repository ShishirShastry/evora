/**
 * Evora document schema, version 28 (adds pattern and shader fills, progressive blur, and the noise,
 * texture and glass effects; version 27 added, on a page that holds a library, when the version it holds was published; version 26 added widgets: a frame can be a widget, whose layers a widget plugin draws from its state; version 25 added space between the paragraphs of text, and prototype triggers for the pointer leaving a layer and being let go over it; version 24: a stroke weight for each side and links in prototypes; version 23: export settings and handoff; version 22: prototyping; version 21: libraries; version 20: styles and variables; version 19: adds component sets, variants and component properties; version 18
 * added components and instances; version 17: columns of an Auto Layout frame can wrap as rows can; version 16
 * added stretching children across an Auto Layout frame; version 15 added Auto Layout itself: frames that lay out their children, and how each layer is sized and placed in one; version 14 added mirrored text and image fills, and guides on frames;
 * version 13 added justified text, lists and styles on parts of a text layer;
 * version 12 added image adjustments, version 11 boolean groups, version 10 masks; version 9 added arcs on ellipses and arrowheads on lines and vectors;
 * version 8 added the VECTOR layer type, version 7 ruler guides on pages).
 * Version 2 added the GROUP layer type, version 3 TEXT, version 4 gradient
 * paints, stroke caps/joins/dashes, per-corner radii, effects and blend
 * modes, and version 5 image paints with the document's asset table.
 * The prose description of this file is DOCUMENT_SCHEMA.md; keep the two in step.
 */
import type { RepeatSettings, StrokeBrush, TextPathSettings } from './drawTypes';
export type { RepeatSettings, StrokeBrush, TextPathSettings } from './drawTypes';

import type { BoardItem, Connector } from './boardTypes';
import type { Poll, PollResults } from './pollTypes';
export type * from './boardTypes';
export type * from './pollTypes';

import type { MotionStyleValues, Motion, PrototypeSettings } from './motionTypes';
export type * from './motionTypes';

import type { SiteSettings } from '../site/settings';
export type { SitePage, SiteSettings } from '../site/settings';

export const CURRENT_SCHEMA_VERSION = 28;
export const FILE_FORMAT = 'evora';
export const FILE_EXTENSION = '.evora';
/**
 * What files were called before the application was renamed Evora (on
 * 2026-11-17): they are opened as they always were, and saved again under the
 * new name.
 */
export const LEGACY_FILE_FORMATS: readonly string[] = ['open-design'];
export const LEGACY_FILE_EXTENSIONS: readonly string[] = ['.opendesign'];

export type NodeId = string;

export type LayerType = 'FRAME' | 'GROUP' | 'RECTANGLE' | 'ELLIPSE' | 'LINE' | 'POLYGON' | 'STAR' | 'TEXT' | 'VECTOR' | 'BOOLEAN_OPERATION' | 'SLICE';
export type NodeType = 'PAGE' | LayerType;

export const LAYER_TYPES: readonly LayerType[] = ['FRAME', 'GROUP', 'RECTANGLE', 'ELLIPSE', 'LINE', 'POLYGON', 'STAR', 'TEXT', 'VECTOR', 'BOOLEAN_OPERATION', 'SLICE'];
export const NODE_TYPES: readonly NodeType[] = ['PAGE', ...LAYER_TYPES];
/** Types that may have children. */
export const CONTAINER_TYPES: readonly NodeType[] = ['PAGE', 'FRAME', 'GROUP', 'BOOLEAN_OPERATION'];

export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface SolidPaint {
  type: 'SOLID';
  color: RGB;
  opacity: number;
  visible: boolean;
  /** How this paint is mixed with the paints and layers beneath it (optional; absent is NORMAL). Figma's paint blend mode. */
  blendMode?: BlendMode;
}

export interface GradientStop {
  /** 0 at the start of the gradient, 1 at its end. */
  position: number;
  color: RGB;
  opacity: number;
}

export type GradientType = 'GRADIENT_LINEAR' | 'GRADIENT_RADIAL' | 'GRADIENT_ANGULAR' | 'GRADIENT_DIAMOND';
export const GRADIENT_TYPES: readonly GradientType[] = ['GRADIENT_LINEAR', 'GRADIENT_RADIAL', 'GRADIENT_ANGULAR', 'GRADIENT_DIAMOND'];

/** A point in a layer's box: (0, 0) is its top-left corner and (1, 1) its bottom-right. */
export interface UnitPoint {
  x: number;
  y: number;
}

/**
 * A gradient. `from` and `to` are its two handles, in the layer's box:
 * a linear gradient runs from one to the other; for the other kinds `from`
 * is the centre and `to` sets the radius and the direction of the first stop.
 */
export interface GradientPaint {
  type: GradientType;
  /** At least two, sorted by position. */
  stops: GradientStop[];
  from: UnitPoint;
  to: UnitPoint;
  opacity: number;
  visible: boolean;
  /** Optional; absent is NORMAL. See `SolidPaint.blendMode`. */
  blendMode?: BlendMode;
}

export type ImageScaleMode = 'FILL' | 'FIT' | 'CROP' | 'TILE';
export const IMAGE_SCALE_MODES: readonly ImageScaleMode[] = ['FILL', 'FIT', 'CROP', 'TILE'];

/**
 * An image used as a fill. The image itself is an asset stored outside the
 * document; the paint refers to it by the hash of its bytes.
 */
export interface ImagePaint {
  type: 'IMAGE';
  /** SHA-256 of the image file's bytes, in lowercase hex. A key of `Document.assets`. */
  imageHash: string;
  scaleMode: ImageScaleMode;
  /** For CROP: the part of the image that is shown, in the image's unit square. */
  crop: { x: number; y: number; width: number; height: number };
  /** For TILE: the size of one tile relative to the image's natural size. */
  tileScale: number;
  /**
   * Adjustments made to the image as it is drawn, each from -1 to 1, where 0
   * leaves it as it is: darker or lighter, flatter or more contrasty, greyer
   * or more colourful. The image file itself is never changed.
   */
  exposure: number;
  contrast: number;
  saturation: number;
  /** The picture is drawn mirrored, left to right or top to bottom, inside the layer's box. Flipping the layer sets these. */
  flipX: boolean;
  flipY: boolean;
  /**
   * More adjustments, each from -1 to 1 with 0 as it is (optional; absent is 0):
   * warmer or cooler, greener or more magenta, brighter or darker highlights,
   * brighter or darker shadows. Figma's own names.
   */
  temperature?: number;
  tint?: number;
  highlights?: number;
  shadows?: number;
  /** The picture turned clockwise inside the box, in degrees (optional; absent is 0). Any angle; Figma's steps of 90 included. */
  rotation?: number;
  /**
   * A video fill (optional; absent for a still image): `imageHash` is then
   * the video's poster frame, shown on the canvas and in exports, and this
   * names the video and how it plays in prototypes. See `src/core/media/media.ts`.
   */
  video?: VideoSettings;
  opacity: number;
  visible: boolean;
  /** Optional; absent is NORMAL. See `SolidPaint.blendMode`. */
  blendMode?: BlendMode;
}

/** How a video fill plays in a prototype. */
export interface VideoSettings {
  /** SHA-256 of the video file (MP4, WebM or MOV), a key of `Document.assets`. */
  hash: string;
  /** Starts playing when its screen is shown. */
  autoplay: boolean;
  /** Starts again from the beginning when it ends. */
  loop: boolean;
  /** Plays without sound. */
  muted: boolean;
  /** Shows play, mute and a timeline over the video. */
  controls: boolean;
}

export type PatternTileType = 'RECTANGULAR' | 'HORIZONTAL_HEXAGONAL' | 'VERTICAL_HEXAGONAL';
export const PATTERN_TILE_TYPES: readonly PatternTileType[] = ['RECTANGULAR', 'HORIZONTAL_HEXAGONAL', 'VERTICAL_HEXAGONAL'];
export type PatternAlignment = 'START' | 'CENTER' | 'END';
export const PATTERN_ALIGNMENTS: readonly PatternAlignment[] = ['START', 'CENTER', 'END'];

/**
 * A fill that repeats another layer of the file as a pattern (version 28).
 * The tiles show the source layer as it looks, so a change to it changes
 * every pattern made from it. Names follow Figma's pattern paint.
 */
export interface PatternPaint {
  type: 'PATTERN';
  /** The layer that is repeated. A pattern whose source is gone paints nothing. */
  sourceNodeId: NodeId;
  /** Tiles in a grid, or in rows (horizontal) or columns (vertical) each shifted by half a tile. */
  tileType: PatternTileType;
  /** The size of a tile relative to the source layer's own size. */
  scalingFactor: number;
  /** Room between tiles, in the layer's units. */
  spacing: { x: number; y: number };
  /** Where the first tile sits across the layer. */
  horizontalAlignment: PatternAlignment;
  opacity: number;
  visible: boolean;
  /** Optional; absent is NORMAL. See `SolidPaint.blendMode`. */
  blendMode?: BlendMode;
}

export type ShaderPreset = 'MESH_GRADIENT' | 'GRAIN_GRADIENT' | 'WAVES' | 'NOISE' | 'PLASMA' | 'CUSTOM';
export const SHADER_PRESETS: readonly ShaderPreset[] = ['MESH_GRADIENT', 'GRAIN_GRADIENT', 'WAVES', 'NOISE', 'PLASMA', 'CUSTOM'];
/** The most characters of GLSL a custom shader may have. */
export const SHADER_CODE_LIMIT = 20000;

/**
 * A fill drawn by a fragment shader on the GPU (version 28): one of the
 * built-in shaders, or GLSL of the file's own (`CUSTOM`). It can stand still
 * at `time` or play in prototypes. Where WebGL is not available it is drawn as
 * a blend of its colours.
 */
export interface ShaderPaint {
  type: 'SHADER';
  preset: ShaderPreset;
  /** Two to four colours the shader is given. */
  colors: RGB[];
  /** Larger values make the pattern's features larger. */
  scale: number;
  /** Picks a different but repeatable variation. */
  seed: number;
  /** The moment shown when it stands still, in seconds. */
  time: number;
  /** Whether it plays in prototypes and presentations. */
  animated: boolean;
  /** How fast it plays: 1 is real time. */
  speed: number;
  /** For CUSTOM: GLSL ES 1.00 that sets `gl_FragColor` in `main()`. The uniforms it can use are declared for it. */
  code: string;
  opacity: number;
  visible: boolean;
  /** Optional; absent is NORMAL. See `SolidPaint.blendMode`. */
  blendMode?: BlendMode;
}

export type Paint = SolidPaint | GradientPaint | ImagePaint | PatternPaint | ShaderPaint;

export function isGradient(paint: Paint): paint is GradientPaint {
  return (GRADIENT_TYPES as readonly string[]).includes(paint.type);
}

/** Pattern and shader paints: fills drawn as a picture made for the layer. */
export function isProceduralPaint(paint: Paint): paint is PatternPaint | ShaderPaint {
  return paint.type === 'PATTERN' || paint.type === 'SHADER';
}

export function isImagePaint(paint: Paint): paint is ImagePaint {
  return paint.type === 'IMAGE';
}

/** What the document records about an image asset. The bytes live in asset storage, keyed by hash. */
export interface AssetInfo {
  mimeType: string;
  /** Natural size in pixels. */
  width: number;
  height: number;
  /** The file name it was imported from, for display. */
  name: string;
  /** For a font file embedded in the document (optional): the face it provides. Such an asset travels with the file like an image. */
  font?: {
    family: string;
    weight: number;
    italic: boolean;
    /** A variable font's heaviest weight (optional): the face serves `weight` to `weightMax`. */
    weightMax?: number;
    /** The characters the file covers, as a CSS unicode-range (optional; absent = all): Google Fonts come in one file per script. */
    unicodeRange?: string;
    /**
     * Where it came from (optional): 'google' for a Google Fonts file, 'figma' for the icons of a `.fig` file (it is used
     * only where the real font is not installed), absent for an uploaded one.
     */
    source?: 'google' | 'figma';
  };
  /** For a video asset (optional): how long it plays, in seconds. */
  duration?: number;
  /** For a GIF asset (optional): how many frames it has. 1 is a still picture, which never plays; absent = not counted (may be animated). */
  frames?: number;
}

export type StrokeAlign = 'INSIDE' | 'CENTER' | 'OUTSIDE';
/** How the ends of open strokes and of dashes are drawn. NONE is a flat end at the endpoint. */
export type StrokeCap = 'NONE' | 'ROUND' | 'SQUARE';
export type StrokeJoin = 'MITER' | 'BEVEL' | 'ROUND';
export const STROKE_CAPS: readonly StrokeCap[] = ['NONE', 'ROUND', 'SQUARE'];
export const STROKE_JOINS: readonly StrokeJoin[] = ['MITER', 'BEVEL', 'ROUND'];

export type BlendMode =
  | 'NORMAL'
  | 'DARKEN'
  | 'MULTIPLY'
  | 'COLOR_BURN'
  | 'LIGHTEN'
  | 'SCREEN'
  | 'COLOR_DODGE'
  | 'OVERLAY'
  | 'SOFT_LIGHT'
  | 'HARD_LIGHT'
  | 'DIFFERENCE'
  | 'EXCLUSION'
  | 'HUE'
  | 'SATURATION'
  | 'COLOR'
  | 'LUMINOSITY';
export const BLEND_MODES: readonly BlendMode[] = [
  'NORMAL',
  'DARKEN',
  'MULTIPLY',
  'COLOR_BURN',
  'LIGHTEN',
  'SCREEN',
  'COLOR_DODGE',
  'OVERLAY',
  'SOFT_LIGHT',
  'HARD_LIGHT',
  'DIFFERENCE',
  'EXCLUSION',
  'HUE',
  'SATURATION',
  'COLOR',
  'LUMINOSITY',
];

/** A shadow cast outside the layer (drop) or inside its outline (inner). Offsets are in the layer's own axes. */
export interface ShadowEffect {
  type: 'DROP_SHADOW' | 'INNER_SHADOW';
  color: RGB;
  opacity: number;
  offsetX: number;
  offsetY: number;
  blur: number;
  /** Grows (positive) or shrinks the shadow's shape before it is blurred. */
  spread: number;
  visible: boolean;
}

/**
 * Blurs the layer itself (layer blur) or whatever is behind it, inside its
 * outline (background blur). A progressive blur (version 28) runs from
 * `startRadius` at `startOffset` to `radius` at `endOffset`, both points in the
 * layer's box, and stays at each end's radius beyond it.
 */
export interface BlurEffect {
  type: 'LAYER_BLUR' | 'BACKGROUND_BLUR';
  /** For a progressive blur, the radius at its end. */
  radius: number;
  blurType: 'NORMAL' | 'PROGRESSIVE';
  startRadius: number;
  startOffset: UnitPoint;
  endOffset: UnitPoint;
  visible: boolean;
}

export type NoiseType = 'MONOTONE' | 'DUOTONE' | 'MULTITONE';
export const NOISE_TYPES: readonly NoiseType[] = ['MONOTONE', 'DUOTONE', 'MULTITONE'];

/**
 * Grain laid over what the layer paints, and only there (version 28). Each
 * grain is a square `noiseSize` units across in the layer's own space; a share
 * `density` of them are inked. Monotone inks them in `color`; duotone inks the
 * rest in `secondaryColor` too; multitone gives each its own colour.
 */
export interface NoiseEffect {
  type: 'NOISE';
  noiseType: NoiseType;
  color: RGB;
  /** How strongly the grain in `color` shows. */
  opacity: number;
  secondaryColor: RGB;
  secondaryOpacity: number;
  noiseSize: number;
  /** 0 to 1. */
  density: number;
  blendMode: BlendMode;
  visible: boolean;
}

/**
 * Roughens what the layer paints by moving each grain of it up to `radius`
 * units in a random direction, as if seen through textured glass (version 28).
 * With `clipToShape` the result stays inside what the layer painted.
 */
export interface TextureEffect {
  type: 'TEXTURE';
  noiseSize: number;
  radius: number;
  clipToShape: boolean;
  visible: boolean;
}

/**
 * Makes the layer a pane of glass (version 28): what is behind it is frosted
 * (`radius`) and bent near its edges as by a lens `depth` units deep, with its
 * colours split a little (`dispersion`) and a highlight from a light at
 * `lightAngle` degrees. The layer's own fills tint the glass. One per layer.
 */
export interface GlassEffect {
  type: 'GLASS';
  /** 0 to 1. */
  lightIntensity: number;
  lightAngle: number;
  /** 0 to 1: how strongly the edge bends what is behind. */
  refraction: number;
  /** At least 1: how far in from the edge the glass is curved. */
  depth: number;
  /** 0 to 1. */
  dispersion: number;
  /** Frost: how much what is behind is blurred. */
  radius: number;
  visible: boolean;
}

export type Effect = ShadowEffect | BlurEffect | NoiseEffect | TextureEffect | GlassEffect;
export type EffectType = Effect['type'];
export const EFFECT_TYPES: readonly EffectType[] = ['DROP_SHADOW', 'INNER_SHADOW', 'LAYER_BLUR', 'BACKGROUND_BLUR', 'NOISE', 'TEXTURE', 'GLASS'];

export function isBlur(effect: Effect): effect is BlurEffect {
  return effect.type === 'LAYER_BLUR' || effect.type === 'BACKGROUND_BLUR';
}

export function isShadow(effect: Effect): effect is ShadowEffect {
  return effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW';
}

/**
 * What a layer does along one axis when the frame it is in changes size:
 * keep its distance to the near edge (MIN: left or top), to the far edge
 * (MAX: right or bottom), to the centre, to both edges by stretching, or
 * keep its position and size as a proportion of the frame.
 */
export type ConstraintType = 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'SCALE';
export const CONSTRAINT_TYPES: readonly ConstraintType[] = ['MIN', 'CENTER', 'MAX', 'STRETCH', 'SCALE'];

export interface Constraints {
  horizontal: ConstraintType;
  vertical: ConstraintType;
}

export type LayoutGridPattern = 'GRID' | 'COLUMNS' | 'ROWS';
export type LayoutGridAlignment = 'MIN' | 'CENTER' | 'MAX' | 'STRETCH';
export const LAYOUT_GRID_PATTERNS: readonly LayoutGridPattern[] = ['GRID', 'COLUMNS', 'ROWS'];
export const LAYOUT_GRID_ALIGNMENTS: readonly LayoutGridAlignment[] = ['MIN', 'CENTER', 'MAX', 'STRETCH'];

/** A guide grid shown over a frame while designing. It is not part of the design and is never exported. */
export interface LayoutGrid {
  pattern: LayoutGridPattern;
  /** GRID: the size of each square cell. */
  size: number;
  /** COLUMNS and ROWS: how many. */
  count: number;
  /** COLUMNS and ROWS: the space between them. */
  gutter: number;
  /** COLUMNS and ROWS: the margin at both ends (STRETCH) or the offset from the aligned edge (MIN, MAX). */
  offset: number;
  alignment: LayoutGridAlignment;
  /** COLUMNS and ROWS that do not stretch: the width of each column or height of each row. */
  sectionSize: number;
  color: RGB;
  opacity: number;
  visible: boolean;
}

/**
 * Whether a frame places its children itself (Auto Layout), and if so in a row, in a column, or (1.1, no
 * version bump) in the cells of a grid of rows and columns (see `src/core/layout/grid.ts`).
 */
export type LayoutMode = 'NONE' | 'HORIZONTAL' | 'VERTICAL' | 'GRID';
export const LAYOUT_MODES: readonly LayoutMode[] = ['NONE', 'HORIZONTAL', 'VERTICAL', 'GRID'];

/**
 * One row or column of a grid layout, as in Figma: a fixed size in pixels, a share of the room left over
 * (`value` is the share, as CSS `fr`), or as big as what is in it.
 */
export interface GridTrackSize {
  type: 'FIXED' | 'FLEX' | 'HUG';
  value: number;
  /**
   * The smallest and largest size the track may take, in pixels (optional; absent = no limit). A hugging
   * track is kept between them whatever it holds, a flexible one takes its share within them (what a
   * limit holds back goes to the other flexible tracks), as CSS `minmax()` does.
   */
  min?: number;
  max?: number;
}
export const GRID_TRACK_TYPES: readonly GridTrackSize['type'][] = ['FIXED', 'FLEX', 'HUG'];
/** Where a layer sits inside its grid cell along one axis. AUTO is the start. */
export type GridChildAlign = 'AUTO' | 'MIN' | 'CENTER' | 'MAX';
export const GRID_CHILD_ALIGNS: readonly GridChildAlign[] = ['AUTO', 'MIN', 'CENTER', 'MAX'];

/**
 * Whether the children of a layout carry on in a new line when they no
 * longer fit: a row in a further row beneath it, a column (from version 17)
 * in a further column beside it.
 */
export type LayoutWrap = 'NO_WRAP' | 'WRAP';
export const LAYOUT_WRAPS: readonly LayoutWrap[] = ['NO_WRAP', 'WRAP'];

/** Where children sit along the direction of the layout: at its start, middle or end, or spread out from end to end. */
/** SPACE_EVENLY and SPACE_AROUND (optional, no version bump): the Evenly and Around kinds of automatic spacing. */
export type PrimaryAxisAlign = 'MIN' | 'CENTER' | 'MAX' | 'SPACE_BETWEEN' | 'SPACE_EVENLY' | 'SPACE_AROUND';
export const PRIMARY_AXIS_ALIGNS: readonly PrimaryAxisAlign[] = ['MIN', 'CENTER', 'MAX', 'SPACE_BETWEEN', 'SPACE_EVENLY', 'SPACE_AROUND'];

/**
 * Where children sit across the direction of the layout: at its start, middle
 * or end, or (STRETCH, from version 16) made as big across it as the frame
 * has room, whatever their own sizing across says.
 */
/** BASELINE (version 24): a row's items lined up on the baseline of their first line of text; a column treats it as MIN. */
export type CounterAxisAlign = 'MIN' | 'CENTER' | 'MAX' | 'STRETCH' | 'BASELINE';
export const COUNTER_AXIS_ALIGNS: readonly CounterAxisAlign[] = ['MIN', 'CENTER', 'MAX', 'STRETCH', 'BASELINE'];

/** How the lines of a wrapping row are spaced: by the frame's line spacing, or spread out from top to bottom. */
export type CounterAxisAlignContent = 'AUTO' | 'SPACE_BETWEEN' | 'SPACE_EVENLY' | 'SPACE_AROUND';
export const COUNTER_AXIS_ALIGN_CONTENTS: readonly CounterAxisAlignContent[] = ['AUTO', 'SPACE_BETWEEN', 'SPACE_EVENLY', 'SPACE_AROUND'];

/**
 * What decides a layer's size along one axis: the size it was given, what is
 * in it ("hug": frames that lay out their children, and text), or the room
 * left in the Auto Layout frame it is in ("fill").
 */
export type LayoutSizing = 'FIXED' | 'HUG' | 'FILL';
export const LAYOUT_SIZINGS: readonly LayoutSizing[] = ['FIXED', 'HUG', 'FILL'];

/** Whether an Auto Layout frame places a child (AUTO), or leaves it where it was put (ABSOLUTE). */
export type LayoutPositioning = 'AUTO' | 'ABSOLUTE';
export const LAYOUT_POSITIONINGS: readonly LayoutPositioning[] = ['AUTO', 'ABSOLUTE'];

/** Corner radii in the order top-left, top-right, bottom-right, bottom-left. */
export type CornerRadii = [number, number, number, number];

interface NodeBase {
  id: NodeId;
  type: NodeType;
  name: string;
  /** `null` only for pages. */
  parentId: NodeId | null;
  /** Fractional index among siblings. Ascending is bottom-to-top for layers. */
  order: string;
}

/**
 * A ruler guide: a vertical line at an x position ('X') or a horizontal line
 * at a y position ('Y'). A page's guides are in page space; a frame's are in
 * the frame's own space, and are lines across the frame only.
 */
export interface Guide {
  axis: 'X' | 'Y';
  position: number;
  /** A locked guide cannot be dragged or removed on the canvas (optional). */
  locked?: boolean;
  /** A colour of its own, as CSS hex (optional; absent is the usual guide colour). */
  color?: string;
}

/** What a text layer on a slide says for the deck: the slide's number, or the footer (slides/fields.ts). */
export type SlideField = 'NUMBER' | 'FOOTER';
export const SLIDE_FIELDS: readonly SlideField[] = ['NUMBER', 'FOOTER'];

/** The themes a deck can have (slides/themes.ts). */
export type SlideThemeId = 'PLAIN' | 'PAPER' | 'NIGHT' | 'SIGNAL' | 'MEADOW' | 'HARBOUR';
export const SLIDE_THEME_IDS: readonly SlideThemeId[] = ['PLAIN', 'PAPER', 'NIGHT', 'SIGNAL', 'MEADOW', 'HARBOUR'];

/** How a layer appears at its step in a slide show. */
export type StepEffect = 'APPEAR' | 'FADE';

/** Pages that are not for designs (see document/pageKind.ts). */
export type PageKind = 'WHITEBOARD' | 'SLIDES';
export const PAGE_KINDS: readonly PageKind[] = ['WHITEBOARD', 'SLIDES'];

export interface PageNode extends NodeBase {
  type: 'PAGE';
  parentId: null;
  /** Optional: what the page is for. Absent: a design. */
  pageKind?: PageKind;
  /** Optional, on a slides page (slides/fields.ts): every slide has its number, */
  slideNumbers?: boolean;
  /** and this text at its foot. */
  slideFooter?: string;
  backgroundColor: RGB;
  /** Ruler guides. Like layout grids they help while designing and are never exported. */
  guides: Guide[];
  /** The mode chosen for this page of each variable collection that has one chosen. */
  variableModes: Readonly<Record<string, string>>;
  /**
   * Set on a page that holds what was imported from a library: its
   * components, which instances in this document show. Such a page is not
   * among the document's pages: it is never shown, listed or exported.
   */
  library: LibraryRef | null;
  /** The flows of the prototype on this page: its starting frames, by name. */
  flows: Flow[];
  /** The screen the prototype of this page is shown on. */
  prototypeDevice: PrototypeDevice;
  /** Prototype settings (1.1): device model, orientation, colour, background, scaling. Optional: none (`prototypeDevice` decides). */
  prototypeSettings?: PrototypeSettings;
  /** Optional: this page as a website, once its settings were changed or it was published (site/settings.ts). Absent: made up from its frames. */
  website?: SiteSettings;
  /** The ways this page is exported as a whole. */
  exportSettings: ExportSetting[];
  /** Optional (Developer Mode): measurements kept between edges of layers on this page, shown on the canvas and in Inspect. */
  measurements?: Measurement[];
  /**
   * Optional (Developer Mode): the file's annotation categories, when they
   * were changed from the four built in. Kept the same on every page (the
   * first page that has the list is read); absent everywhere means the
   * built-in four.
   */
  annotationCategories?: AnnotationCategoryDef[];
  /** Optional: main components deleted from this page, kept so "Restore component" can bring them back (components/deletedComponents.ts). */
  deletedComponents?: DeletedComponentRecord[];
  /** Optional: data plugins keep on the page (and, on the first page, Figma plugins' document data), as on layers. */
  pluginData?: Record<string, Record<string, string>>;
}

/**
 * A main component that was deleted, as it was: its layers as JSON
 * (`nodes`), or, for a large one, the hash of an asset holding that JSON
 * raw-deflated (`asset`, components/componentCopies.ts).
 */
export interface DeletedComponentRecord {
  /** The component's ID, which it gets back. */
  id: NodeId;
  name: string;
  /** When it was deleted (ISO). */
  deletedAt: string;
  nodes?: string;
  asset?: string;
}

/** An edge of a layer, for a measurement. */
export type MeasurementSide = 'TOP' | 'BOTTOM' | 'LEFT' | 'RIGHT';
export const MEASUREMENT_SIDES: readonly MeasurementSide[] = ['TOP', 'BOTTOM', 'LEFT', 'RIGHT'];

/** One end of a measurement: an edge of a layer. */
export interface MeasurementEnd {
  nodeId: NodeId;
  side: MeasurementSide;
}

/**
 * A measurement kept in the file (Figma's Dev Mode measurements, Shift+M):
 * the distance between two parallel edges of layers (left or right with
 * left or right, top or bottom with top or bottom), always worked out from
 * where the layers are now, drawn as a line moved `offset` pixels off the
 * middle, with its own text in place of the number when `freeText` is set.
 */
export interface Measurement {
  id: string;
  start: MeasurementEnd;
  end: MeasurementEnd;
  /** How far the line is moved across itself, in page pixels. */
  offset: number;
  /** Shown in place of the distance, when set. */
  freeText?: string;
}

/** An annotation category of the file: its ID (one of the four built in, or made), its name and its colour as #rrggbb. */
export interface AnnotationCategoryDef {
  id: string;
  label: string;
  color: string;
}

interface LayerBase extends NodeBase {
  type: LayerType;
  /** Optional: live linear or radial copies of the layer (Draw tools). */
  repeat?: RepeatSettings | null;
  /** Optional, on a slide: which part of the slide's layout it is, so that another theme can restyle it (slides/themes.ts). */
  slidePart?: string;
  /** Optional, on a slide: it appears in the slide show at this step, not with the slide (slides/steps.ts), */
  slideStep?: number;
  /** at once, or (absent) fading in. */
  slideStepEffect?: StepEffect;
  /** Optional: which part of the poll it lies in this layer draws (slides/polls.ts). */
  pollPart?: string;
  parentId: NodeId;
  visible: boolean;
  locked: boolean;
  /** Unrotated box in the parent's coordinate space. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Degrees, clockwise on screen, about the box centre. */
  rotation: number;
  opacity: number;
  fills: Paint[];
  strokes: Paint[];
  strokeWeight: number;
  strokeAlign: StrokeAlign;
  strokeCap: StrokeCap;
  strokeJoin: StrokeJoin;
  /** Optional: a corner sharper than this many degrees is cut off instead of pointed (absent: about 11.5, a miter limit of 10). */
  strokeMiterAngle?: number;
  /** Alternating dash and gap lengths. Empty for a solid stroke. */
  dashPattern: number[];
  /** Optional: the ends of each dash (absent: as `strokeCap`). A dash of no length with round ends is a dot. */
  dashCap?: StrokeCap;
  /** Applied in order; the first is the bottom-most. */
  effects: Effect[];
  /** How the layer, with everything in it, is mixed with what is beneath it. */
  blendMode: BlendMode;
  /** How the layer responds when the frame it is directly inside is resized. */
  constraints: Constraints;
  /**
   * A mask is not painted itself. Instead the layers above it in the same
   * parent, up to the next mask, show only where it would have painted, as
   * strongly as it would have painted there.
   */
  isMask: boolean;
  /**
   * What decides the layer's width and height. HUG applies to frames that lay
   * out their children and to text; FILL to a layer placed by an Auto Layout
   * frame. A setting that cannot apply where the layer is, is turned into
   * FIXED by the editor (see `settleSizing`).
   */
  layoutSizingHorizontal: LayoutSizing;
  layoutSizingVertical: LayoutSizing;
  /** ABSOLUTE takes the layer out of the flow of the Auto Layout frame it is in: it stays where it is put. */
  layoutPositioning: LayoutPositioning;
  /**
   * Limits on the size Auto Layout gives the layer, or null for none. They
   * apply to frames that lay out their children and to the layers such a
   * frame places.
   */
  minWidth: number | null;
  maxWidth: number | null;
  minHeight: number | null;
  maxHeight: number | null;
  /**
   * In a grid layout (optional, no version bump): the cell the layer starts in (absent: placed in order in
   * the first free cell), how many columns and rows it covers (absent: 1), and where it sits in its cell.
   */
  gridColumnAnchorIndex?: number;
  gridRowAnchorIndex?: number;
  gridColumnSpan?: number;
  gridRowSpan?: number;
  gridChildHorizontalAlign?: GridChildAlign;
  gridChildVerticalAlign?: GridChildAlign;
  /**
   * For a layer inside an instance: the layer of the component that it
   * mirrors. Null for every layer a designer made. Such a layer is kept in
   * step with the one it mirrors (see `syncInstances`).
   */
  sourceId: NodeId | null;
  /**
   * For a layer inside a component: the component properties that decide
   * something about it in each instance. Each names a property by its ID.
   */
  propRefs: PropRefs;
  /** The styles this layer takes its paints, type settings, effects or layout grids from, by style ID. */
  styleRefs: StyleRefs;
  /** The variables that properties of this layer are bound to: a property ("width", "fills.0" for the first fill's colour) to a variable ID. */
  boundVariables: Readonly<Record<string, string>>;
  /** The mode chosen here, for this layer and everything in it, of each variable collection that has one chosen. */
  variableModes: Readonly<Record<string, string>>;
  /**
   * A stroke weight for each side, in place of `strokeWeight`, for a frame or a
   * rectangle: a line along the bottom only, say. Null for the same weight all round.
   */
  strokeSides: StrokeSides | null;
  /**
   * Corner smoothing (squircle), 0..1, for rounded corners: one value for
   * every corner, or one per corner (TL, TR, BR, BL for boxes; per point for
   * polygons). Optional; absent is 0. 0.6 is the iOS look.
   */
  cornerSmoothing?: number | number[];
  /** Optional, absent = false (no version bump): width and height keep their ratio when either is changed (the lock beside W and H). */
  constrainProportions?: boolean;
  /** For a mask: by its alpha (absent, Figma's default), its outline (VECTOR) or its brightness (LUMINANCE). Optional. */
  maskType?: 'ALPHA' | 'VECTOR' | 'LUMINANCE';
  /** For a mask: show what it does not cover (Evora only). Optional; absent is false. */
  maskInverted?: boolean;
  /** The interactions on this layer in a prototype. */
  reactions: Reaction[];
  /** What this layer does when the frame it is in scrolls in a prototype. */
  scrollBehavior: ScrollBehavior;
  /** The ways this layer is exported. */
  exportSettings: ExportSetting[];
  /** Where it stands in being handed to developers. */
  devStatus: DevStatus;
  /**
   * Optional: when, by whom and with what note the status was last set, and
   * the layer with everything in it as it was when it was marked ready, so
   * that what changed since can be compared.
   */
  devHandoff?: DevHandoff;
  /** Notes on it for developers. */
  annotations: Annotation[];
  /** Links that go with it. */
  devResources: DevResource[];
  /** How it is known in code, when it is a component that is. */
  codeConnect: CodeConnect | null;
  /**
   * Data plugins keep on the layer (optional): by plugin ID (or a shared
   * namespace, prefixed "shared:"), then by key, text only. Figma's plugin data.
   */
  pluginData?: Record<string, Record<string, string>>;
}

// ------------------------------------------------------- export and handoff

export type ExportFormat = 'PNG' | 'JPG' | 'WEBP' | 'AVIF' | 'SVG' | 'PDF';
export const EXPORT_FORMATS: readonly ExportFormat[] = ['PNG', 'JPG', 'WEBP', 'AVIF', 'SVG', 'PDF'];

/**
 * One way a layer or a page is exported: a format, a size, and a suffix for
 * the file's name. A layer may have several (the same picture at 1x, 2x and
 * 3x, say). Every setting has every field; the format says which count.
 */
export interface ExportSetting {
  format: ExportFormat;
  /** How big: a scale of the design's size, or a width or height in pixels that the other side follows. */
  constraint: { type: 'SCALE' | 'WIDTH' | 'HEIGHT'; value: number };
  /** Added to the layer's name to make the file's name: "@2x". */
  suffix: string;
  /** Paint the page's background behind what is exported. Without it PNG, SVG and PDF are transparent; a JPG is on white. */
  background: boolean;
  /** JPG: how much is kept, from 0.1 to 1. */
  quality: number;
  /** SVG: give each layer's element an `id` made from its name. */
  svgIds: boolean;
  /** SVG (optional, TEXT): text as text, as glyph outlines, or as text with its fonts embedded (subset, base64). */
  svgText?: 'TEXT' | 'OUTLINE' | 'EMBED';
  /** PDF: shapes as vectors, or the whole thing as one picture (which keeps shadows and blurs). */
  pdfContent: 'VECTOR' | 'PICTURE';
  /** Vector PDF: text as text in the nearest standard font (it can be selected), or as pictures of the text (it looks exactly as designed). */
  pdfText: 'TEXT' | 'PICTURE';
  /**
   * Optional, Figma's export options; absent means the default in brackets.
   * Only the layer and what is in it (true), or everything that overlaps its area on the page.
   */
  contentsOnly?: boolean;
  /** The layer's own box (true), or the area it paints, shadows and strokes included (false). */
  useAbsoluteBounds?: boolean;
  /** Pictures: the colour space they are made in (SRGB). */
  colorProfile?: 'SRGB' | 'DISPLAY_P3';
  /** Pictures: how images are resampled, smoothly or by nearest pixel (DETAILED). */
  resampling?: 'DETAILED' | 'BASIC';
}

/**
 * Where a layer stands in being handed to developers. CHANGED is set by the
 * editor when a layer marked ready (or completed), or anything in it, is
 * edited after it was marked.
 */
export type DevStatus = 'NONE' | 'READY' | 'CHANGED' | 'COMPLETED';
export const DEV_STATUSES: readonly DevStatus[] = ['NONE', 'READY', 'CHANGED', 'COMPLETED'];

/** The record of a layer's handoff: the note left with its status, when it was set, and what it was like when marked ready. */
export interface DevHandoff {
  /** Why the status was set: "Done with changes: the button is now 48 high". */
  note: string;
  /** When the status was last set, as an ISO time. */
  markedAt: string;
  /** Who set it, when known. */
  markedBy?: string;
  /** The layer and everything in it when it was marked ready: JSON of their nodes, by ID. */
  snapshot?: string;
}

/** The four categories built in. */
export type BuiltInAnnotationCategory = 'DEVELOPMENT' | 'INTERACTION' | 'ACCESSIBILITY' | 'CONTENT';
/** A category of a note: one built in, or the ID of one the file made (see `AnnotationCategoryDef`). */
export type AnnotationCategory = BuiltInAnnotationCategory | (string & {});
export const ANNOTATION_CATEGORIES: readonly BuiltInAnnotationCategory[] = ['DEVELOPMENT', 'INTERACTION', 'ACCESSIBILITY', 'CONTENT'];

/** A property of a layer pinned to a note, shown with its live value: width, fills, font size… */
export type AnnotationProperty =
  | 'width'
  | 'height'
  | 'minWidth'
  | 'maxWidth'
  | 'minHeight'
  | 'maxHeight'
  | 'fills'
  | 'strokes'
  | 'strokeWeight'
  | 'effects'
  | 'cornerRadius'
  | 'opacity'
  | 'fontFamily'
  | 'fontSize'
  | 'fontWeight'
  | 'lineHeight'
  | 'letterSpacing'
  | 'textAlign'
  | 'textStyle'
  | 'itemSpacing'
  | 'padding'
  | 'layoutMode'
  | 'alignItems'
  | 'mainComponent';
export const ANNOTATION_PROPERTIES: readonly AnnotationProperty[] = [
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'fills',
  'strokes',
  'strokeWeight',
  'effects',
  'cornerRadius',
  'opacity',
  'fontFamily',
  'fontSize',
  'fontWeight',
  'lineHeight',
  'letterSpacing',
  'textAlign',
  'textStyle',
  'itemSpacing',
  'padding',
  'layoutMode',
  'alignItems',
  'mainComponent',
];

/** A note on a layer for whoever builds it. Its text may use Markdown (bold, italic, code, links, lists). */
export interface Annotation {
  id: string;
  text: string;
  /** Optional: what kind of note it is, which sets its colour and lets notes be filtered. */
  category?: AnnotationCategory;
  /** Optional: properties of the layer shown with the note, always with their current values. */
  properties?: AnnotationProperty[];
}

/** A link that goes with a layer: its documentation, its ticket, its source file. */
export interface DevResource {
  id: string;
  name: string;
  url: string;
}

/**
 * How a component is known in code: its name there, where it is imported
 * from, and a snippet that uses it, in which `{Name}` stands for the value
 * an instance has for the variant or component property of that name.
 */
export interface CodeConnect {
  component: string;
  source: string;
  snippet: string;
}

// ---------------------------------------------------------------- prototyping

/**
 * What sets an interaction off. MOUSE_ENTER and ON_PRESS last while the
 * pointer hovers or presses and are undone after; MOUSE_LEAVE (the pointer
 * leaves the layer) and MOUSE_UP (the pointer is let go over it) happen once
 * and are kept.
 */
export type TriggerType = 'ON_CLICK' | 'ON_DRAG' | 'MOUSE_ENTER' | 'ON_PRESS' | 'AFTER_DELAY' | 'ON_KEY' | 'MOUSE_LEAVE' | 'MOUSE_UP' | 'MOUSE_ENTER_ONCE' | 'MOUSE_DOWN' | 'AFTER_VIDEO_ENDS' | 'VIDEO_HITS_TIME';
/**
 * MOUSE_ENTER_ONCE (Figma's one-way "Mouse enter") and MOUSE_DOWN (Figma's
 * "Mouse down" / "Touch down") happen once and are kept, like MOUSE_LEAVE.
 */
export const TRIGGER_TYPES: readonly TriggerType[] = ['ON_CLICK', 'ON_DRAG', 'MOUSE_ENTER', 'ON_PRESS', 'AFTER_DELAY', 'ON_KEY', 'MOUSE_LEAVE', 'MOUSE_UP', 'MOUSE_ENTER_ONCE', 'MOUSE_DOWN', 'AFTER_VIDEO_ENDS', 'VIDEO_HITS_TIME'];
/** The one-way pointer triggers, which can wait (`Trigger.wait`) before they run. */
export const POINTER_DELAY_TRIGGERS: readonly TriggerType[] = ['MOUSE_ENTER_ONCE', 'MOUSE_LEAVE', 'MOUSE_DOWN', 'MOUSE_UP'];

export interface Trigger {
  type: TriggerType;
  /** AFTER_DELAY: how long after the screen is shown, in milliseconds. */
  delay: number;
  /**
   * ON_KEY: the key, as the keyboard names it ("Enter", "ArrowRight", "a"),
   * after the modifier keys held with it, if any, in the order Ctrl, Alt,
   * Shift, Meta ("Ctrl+K", "Shift+Enter", "Ctrl+Alt+S"): see `normalizeKeyCombo`.
   */
  key: string;
  /**
   * Mouse enter (one-way), mouse leave, mouse down and mouse up: how long, in
   * milliseconds, to wait before running. A wait for mouse enter is called
   * off when the pointer leaves first; one for mouse down when it is let go
   * first. Optional: none.
   */
  wait?: number;
  /** VIDEO_HITS_TIME (on a layer with a video fill): the moment of the video, in seconds. Optional: 0. */
  videoTime?: number;
}

/** A key with the modifier keys held while it is pressed. */
export interface KeyCombo {
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  meta: boolean;
  /** The key itself, as the keyboard names it. */
  key: string;
}

const MODIFIER_NAMES: Record<string, 'ctrl' | 'alt' | 'shift' | 'meta'> = { ctrl: 'ctrl', control: 'ctrl', alt: 'alt', option: 'alt', shift: 'shift', meta: 'meta', cmd: 'meta', command: 'meta', win: 'meta', super: 'meta' };

/**
 * Reads a key as a trigger writes it: modifiers joined to the key by "+"
 * ("Ctrl+K", "shift+enter", "Ctrl++" for the plus key). Text whose parts
 * before the last "+" are not all modifier names is a key on its own.
 */
export function parseKeyCombo(text: string): KeyCombo {
  const combo: KeyCombo = { ctrl: false, alt: false, shift: false, meta: false, key: text };
  if (text.length < 2) return combo;
  const plusKey = text.endsWith('++');
  const cut = plusKey ? text.length - 2 : text.lastIndexOf('+');
  if (cut <= 0) return combo;
  const names = text.slice(0, cut).split('+').map((name) => name.trim().toLowerCase());
  if (!names.every((name) => MODIFIER_NAMES[name] !== undefined)) return combo;
  for (const name of names) combo[MODIFIER_NAMES[name] as 'ctrl' | 'alt' | 'shift' | 'meta'] = true;
  combo.key = plusKey ? '+' : text.slice(cut + 1);
  return combo;
}

/** Writes a key and its modifiers the one way triggers keep them: Ctrl, Alt, Shift, Meta, then the key (a letter in capitals after a modifier). */
export function formatKeyCombo(combo: KeyCombo): string {
  const names = [combo.ctrl && 'Ctrl', combo.alt && 'Alt', combo.shift && 'Shift', combo.meta && 'Meta'].filter(Boolean) as string[];
  if (names.length === 0) return combo.key;
  const key = /^[a-z]$/i.test(combo.key) ? combo.key.toUpperCase() : combo.key;
  return [...names, key].join('+');
}

/** A key as a trigger keeps it, however it was written: "control+shift+k" is "Ctrl+Shift+K". */
export function normalizeKeyCombo(text: string): string {
  return formatKeyCombo(parseKeyCombo(text));
}

/**
 * The key a keyboard event names, with the modifiers held. Shift counts only
 * for keys it does not already change: letters and named keys such as Enter
 * ("!" is Shift and 1 on many keyboards, and is the key "!").
 */
export function keyComboOf(event: { key: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; metaKey?: boolean }): string {
  const shiftCounts = event.key.length > 1 || /^[a-z]$/i.test(event.key);
  return formatKeyCombo({ ctrl: event.ctrlKey === true, alt: event.altKey === true, shift: event.shiftKey === true && shiftCounts, meta: event.metaKey === true, key: event.key });
}

/** Whether a key pressed is the key of a trigger: the same modifiers exactly, and the same key whatever its case. */
export function keyCombosMatch(trigger: string, pressed: string): boolean {
  const a = parseKeyCombo(trigger);
  const b = parseKeyCombo(pressed);
  return a.ctrl === b.ctrl && a.alt === b.alt && a.shift === b.shift && a.meta === b.meta && a.key.toLowerCase() === b.key.toLowerCase();
}

export type TransitionType = 'INSTANT' | 'DISSOLVE' | 'SMART_ANIMATE' | 'MOVE_IN' | 'MOVE_OUT' | 'PUSH' | 'SLIDE_IN' | 'SLIDE_OUT';
export const TRANSITION_TYPES: readonly TransitionType[] = ['INSTANT', 'DISSOLVE', 'SMART_ANIMATE', 'MOVE_IN', 'MOVE_OUT', 'PUSH', 'SLIDE_IN', 'SLIDE_OUT'];
/** The way things move in a transition. */
export type TransitionDirection = 'LEFT' | 'RIGHT' | 'TOP' | 'BOTTOM';
export const TRANSITION_DIRECTIONS: readonly TransitionDirection[] = ['LEFT', 'RIGHT', 'TOP', 'BOTTOM'];
export type EasingType =
  | 'LINEAR'
  | 'EASE_IN'
  | 'EASE_OUT'
  | 'EASE_IN_OUT'
  | 'CUSTOM'
  | 'EASE_IN_BACK'
  | 'EASE_OUT_BACK'
  | 'EASE_IN_OUT_BACK'
  | 'GENTLE'
  | 'QUICK'
  | 'BOUNCY'
  | 'SLOW'
  | 'CUSTOM_SPRING';
export const EASING_TYPES: readonly EasingType[] = ['LINEAR', 'EASE_IN', 'EASE_OUT', 'EASE_IN_OUT', 'EASE_IN_BACK', 'EASE_OUT_BACK', 'EASE_IN_OUT_BACK', 'CUSTOM', 'GENTLE', 'QUICK', 'BOUNCY', 'SLOW', 'CUSTOM_SPRING'];
/** The easings that are springs: their time is how long the spring takes to settle. */
export const SPRING_EASINGS: readonly EasingType[] = ['GENTLE', 'QUICK', 'BOUNCY', 'SLOW', 'CUSTOM_SPRING'];

/** A damped spring, as Figma and the web's spring libraries describe one. */
export interface Spring {
  mass: number;
  stiffness: number;
  damping: number;
}

export interface Transition {
  type: TransitionType;
  direction: TransitionDirection;
  /** Milliseconds. */
  duration: number;
  /** Milliseconds before it starts. */
  delay: number;
  easing: EasingType;
  /** CUSTOM: the two control points of a cubic Bézier curve, as in CSS. */
  bezier: [number, number, number, number];
  /** CUSTOM_SPRING: the spring. Optional: a gentle one. */
  spring?: Spring;
  /**
   * Move, push and slide: layers of the same name on both screens are
   * Smart-Animated between them while the rest moves the transition's way.
   * Optional: false.
   */
  matchLayers?: boolean;
}

/** OPEN_LINK opens the web address in `expression`. */
export type ActionType = 'NAVIGATE' | 'OPEN_OVERLAY' | 'SWAP_OVERLAY' | 'CLOSE_OVERLAY' | 'SCROLL_TO' | 'BACK' | 'CHANGE_TO' | 'SET_VARIABLE' | 'CONDITIONAL' | 'INPUT' | 'OPEN_LINK' | 'SET_VARIABLE_MODE' | 'VIDEO' | 'PLAY_ANIMATION';
/** SET_VARIABLE_MODE switches a variable collection (`collectionId`) to a mode (`modeId`), or to its next mode when none is named. */
export const ACTION_TYPES: readonly ActionType[] = ['NAVIGATE', 'OPEN_OVERLAY', 'SWAP_OVERLAY', 'CLOSE_OVERLAY', 'SCROLL_TO', 'BACK', 'CHANGE_TO', 'SET_VARIABLE', 'CONDITIONAL', 'INPUT', 'OPEN_LINK', 'SET_VARIABLE_MODE', 'VIDEO', 'PLAY_ANIMATION'];
/** VIDEO: what is done to the video of the layer `destinationId` (none: the layer with the interaction). Figma's video actions. */
export type VideoActionType = 'PLAY' | 'PAUSE' | 'TOGGLE_PLAY' | 'MUTE' | 'UNMUTE' | 'TOGGLE_MUTE' | 'JUMP_TO' | 'JUMP_FORWARD' | 'JUMP_BACKWARD';
export const VIDEO_ACTION_TYPES: readonly VideoActionType[] = ['PLAY', 'PAUSE', 'TOGGLE_PLAY', 'MUTE', 'UNMUTE', 'TOGGLE_MUTE', 'JUMP_TO', 'JUMP_FORWARD', 'JUMP_BACKWARD'];

/** The weight of a stroke on each side of a box. */
export interface StrokeSides {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * One thing an interaction does. Every action has every field; which ones
 * count depends on its type: a destination (a frame to go to or open, a
 * layer to scroll to, a variant to change to), a transition, a variable
 * with the expression for its new value (or, for INPUT, the variable that
 * typing goes into), or a condition (`expression`) with the actions for
 * when it holds (`then`) and when it does not (`otherwise`).
 */
export interface Action {
  type: ActionType;
  destinationId: NodeId | null;
  transition: Transition;
  variableId: string | null;
  expression: string;
  then: Action[];
  otherwise: Action[];
  /** SET_VARIABLE_MODE: the collection, and the mode to switch it to (none: the next one, round to the first). */
  collectionId?: string;
  modeId?: string;
  /**
   * OPEN_OVERLAY and SWAP_OVERLAY of a frame placed MANUAL: where its
   * top-left corner goes, from the top-left of the layer that opened it
   * (from the screen's, when no layer did). Optional: (0, 0).
   */
  overlayOffset?: { x: number; y: number };
  /** NAVIGATE: frames of the same name on both screens keep how far they are scrolled. Optional: false. */
  preserveScroll?: boolean;
  /** NAVIGATE: instances on the destination go back to the variant they were designed as. Optional: false (they remember). */
  resetComponents?: boolean;
  /** OPEN_LINK: false opens it in place of the prototype. Optional: true, a new tab. */
  newTab?: boolean;
  /** VIDEO: what to do. Optional: TOGGLE_PLAY. */
  videoAction?: VideoActionType;
  /** VIDEO with JUMP_TO (the moment) or JUMP_FORWARD / JUMP_BACKWARD (how far), in seconds. Optional: 0 for JUMP_TO, 5 for the jumps. */
  videoTime?: number;
}

/** An interaction on a layer: when the trigger happens, the actions run in order. */
export interface Reaction {
  id: string;
  trigger: Trigger;
  actions: Action[];
}

/** A named way through a prototype, from the frame it starts on. */
export interface Flow {
  id: string;
  name: string;
  startId: NodeId;
  /** What the flow is for, shown beside the prototype: a task for a usability test, say. Optional: none. */
  description?: string;
}

/** Which way the content of a frame scrolls in a prototype when there is more of it than fits. */
export type Overflow = 'NONE' | 'HORIZONTAL' | 'VERTICAL' | 'BOTH';
export const OVERFLOWS: readonly Overflow[] = ['NONE', 'HORIZONTAL', 'VERTICAL', 'BOTH'];
/** What a layer does when the frame it is in scrolls: go with the content, stay where it is, or stop at the top. */
export type ScrollBehavior = 'SCROLLS' | 'FIXED' | 'STICKY';
export const SCROLL_BEHAVIORS: readonly ScrollBehavior[] = ['SCROLLS', 'FIXED', 'STICKY'];
/** Where a frame sits when it is opened as an overlay. */
export type OverlayPosition = 'CENTER' | 'TOP_LEFT' | 'TOP_CENTER' | 'TOP_RIGHT' | 'BOTTOM_LEFT' | 'BOTTOM_CENTER' | 'BOTTOM_RIGHT' | 'MANUAL';
/** MANUAL: beside the layer that opened it, by the action's `overlayOffset`, kept on the screen. */
export const OVERLAY_POSITIONS: readonly OverlayPosition[] = ['CENTER', 'TOP_LEFT', 'TOP_CENTER', 'TOP_RIGHT', 'BOTTOM_LEFT', 'BOTTOM_CENTER', 'BOTTOM_RIGHT', 'MANUAL'];
/** The screen a prototype is shown on. NONE: as big as the frame. */
export type PrototypeDevice = 'NONE' | 'PHONE' | 'TABLET' | 'DESKTOP';
export const PROTOTYPE_DEVICES: readonly PrototypeDevice[] = ['NONE', 'PHONE', 'TABLET', 'DESKTOP'];

export type StyleType = 'PAINT' | 'TEXT' | 'EFFECT' | 'GRID' | 'MOTION';
export const STYLE_TYPES: readonly StyleType[] = ['PAINT', 'TEXT', 'EFFECT', 'GRID', 'MOTION'];

/** What a text style sets on a text layer. */
export interface TextStyleValues {
  fontFamily: string;
  fontSize: number;
  fontWeight: number;
  italic: boolean;
  lineHeight: number | null;
  letterSpacing: number;
  textDecoration: TextDecoration;
  textCase: TextCase;
  /** Space between paragraphs, in pixels. Optional: a style without it (made before version 25) sets it to 0. */
  paragraphSpacing?: number;
}

/**
 * A named look that layers can share: paints (for fills or strokes), type
 * settings, effects or layout grids. Only the part that goes with its type
 * is used.
 */
export interface Style {
  id: string;
  name: string;
  description: string;
  type: StyleType;
  paints: Paint[];
  text: TextStyleValues;
  effects: Effect[];
  grids: LayoutGrid[];
  /** MOTION: the animation. Layers use it on a frame's timeline (`Motion.styles`), not by `styleRefs`. */
  motion?: MotionStyleValues;
  /** The library (a document ID) this style was imported from; null for a style of this document. */
  remote: string | null;
  /**
   * Optional: parts of the style bound to variables, by path ("paints.0",
   * "paints.0.stops.1", "effects.0.color", "text.fontSize", "grids.0.count").
   * They resolve in the mode of each layer that uses the style.
   */
  boundVariables?: Readonly<Record<string, string>>;
  /** Optional: kept out of the library when the document is published. */
  hiddenFromPublishing?: boolean;
}

/** Which style a layer uses for what. */
export interface StyleRefs {
  fills?: string;
  strokes?: string;
  text?: string;
  effects?: string;
  grids?: string;
}

/** EASING and TIMING are for motion: an easing, and a length of time in milliseconds. */
export type VariableType = 'COLOR' | 'FLOAT' | 'STRING' | 'BOOLEAN' | 'EASING' | 'TIMING';
export const VARIABLE_TYPES: readonly VariableType[] = ['COLOR', 'FLOAT', 'STRING', 'BOOLEAN', 'EASING', 'TIMING'];

/** An easing as a variable holds it: a named one, or CUSTOM with its curve, or CUSTOM_SPRING with its spring. */
export interface EasingValue {
  easing: EasingType;
  bezier?: [number, number, number, number];
  spring?: Spring;
}

/** A value of a variable in one mode: a colour, number, string, switch or easing, or another variable that it stands for. */
export type VariableValue = VariableColor | EasingValue | number | string | boolean | { alias: string };

/** A colour variable's value: a colour with an optional alpha (0..1), which sets the opacity of what it is bound to. */
export interface VariableColor extends RGB {
  a?: number;
}

/** A named value that properties of layers can be bound to, with a value for each mode of its collection. */
export interface Variable {
  id: string;
  name: string;
  description: string;
  collectionId: string;
  type: VariableType;
  /** The kinds of property it is offered for. Empty for all. */
  scopes: string[];
  valuesByMode: Readonly<Record<string, VariableValue>>;
  /** The library this variable was imported from; null for a variable of this document. */
  remote: string | null;
  /** Optional: kept out of the library when the document is published. */
  hiddenFromPublishing?: boolean;
  /**
   * How code names the variable on each platform: `var(--brand-500)` on the
   * web, `AppTheme.colors.brand500` on Android, `Color.brand500` on iOS.
   * Optional: a platform without one gets a name made from the variable's.
   */
  codeSyntax?: VariableCodeSyntax;
}

export type CodePlatform = 'WEB' | 'ANDROID' | 'iOS';
export const CODE_PLATFORMS: readonly CodePlatform[] = ['WEB', 'ANDROID', 'iOS'];
export type VariableCodeSyntax = Partial<Record<CodePlatform, string>>;

/** A group of variables that share modes: "Light" and "Dark", say. The first mode is the one that applies where none is chosen. */
export interface VariableCollection {
  id: string;
  name: string;
  modes: { id: string; name: string }[];
  /** The library this collection was imported from; null for a collection of this document. */
  remote: string | null;
  /** Optional: the order its variables are listed in, by ID; those not named follow by name. */
  variableOrder?: string[];
  /** Optional: kept out of the library (with its variables) when the document is published. */
  hiddenFromPublishing?: boolean;
  /**
   * Optional (1.1): an extended collection (multi-brand theming). It has the
   * variables of the collection it extends, which stay linked to it (and to
   * the library it may come from), with values of its own where it overrides
   * them. Each of its modes stands for a mode of that collection (`modes`:
   * its mode ID to the parent's). A frame chooses one of its modes under the
   * parent collection's ID in `variableModes`.
   */
  extends?: { collectionId: string; modes: Record<string, string> };
  /** Optional (1.1), for an extended collection: values it overrides, by variable ID, then by its own mode ID. */
  overrides?: Record<string, Record<string, VariableValue>>;
}

/** Which library a page holds, and which published version of it. */
export interface LibraryRef {
  /** The ID of the library's document. */
  id: string;
  name: string;
  version: number;
  /**
   * When that version was published (ISO), when known. A library that is
   * unpublished and published again counts its versions from 1 again: a later
   * publishing date then tells that a lower version is still the newer one.
   */
  publishedAt?: string;
}

/**
 * What a document offers other documents as a library: its components, with
 * the components they use, and its styles and variables, as they were when
 * it was last published. Changes made since then reach nobody until it is
 * published again.
 */
export interface Publication {
  /** Counts up with every publishing. */
  version: number;
  publishedAt: string;
  /** The components and component sets, by ID. Their `parentId` is empty. */
  roots: NodeId[];
  /** Those and every layer in them, except the layers instances hold as mirrors. */
  nodes: Readonly<Record<NodeId, LayerNode>>;
  styles: Readonly<Record<string, Style>>;
  variables: Readonly<Record<string, Variable>>;
  variableCollections: Readonly<Record<string, VariableCollection>>;
  /** The image assets those use. */
  assets: Readonly<Record<string, AssetInfo>>;
  /** Optional: what the publisher wrote about this version. */
  notes?: string;
  /** Optional: the names of what was added, changed and removed since the version before. */
  changes?: PublicationChanges;
}

export interface PublicationChanges {
  added: string[];
  modified: string[];
  removed: string[];
}

/** What a component property can decide about a layer: whether it shows, what a text says, which component an instance shows. */
export interface PropRefs {
  visible?: string;
  characters?: string;
  componentId?: string;
  /** Optional (1.1): on a frame inside a component, the SLOT property that makes it a slot (see components/slots.ts). */
  slot?: string;
}

export type ComponentPropType = 'BOOLEAN' | 'TEXT' | 'INSTANCE_SWAP' | 'SLOT';
export const COMPONENT_PROP_TYPES: readonly ComponentPropType[] = ['BOOLEAN', 'TEXT', 'INSTANCE_SWAP', 'SLOT'];

/**
 * A property of a component that every instance can set for itself: a
 * switch, a text or a component. What it starts as in an instance is what
 * the layers it is bound to have in the component.
 */
export interface ComponentProp {
  id: string;
  name: string;
  type: ComponentPropType;
  /** Optional: the value instances start with (written to the bound layers in the component too). */
  defaultValue?: boolean | string;
  /** Optional: what the property is for, shown beside it on instances. */
  description?: string;
  /** Optional, instance swap and slot: the components offered first, by ID, or by name pattern ("Icons/*"). */
  preferred?: string[];
  /** Optional, slot: the fewest layers it should hold (a guide, as in Figma: breaking it warns). */
  minChildren?: number;
  /** Optional, slot: the most layers it should hold. */
  maxChildren?: number;
  /** Optional, slot: it should hold only instances of its preferred components. */
  allowPreferredValuesOnly?: boolean;
}

/** A titled link from a component to its documentation (Storybook, a spec, a site). */
export interface DocLink {
  title: string;
  url: string;
}

/**
 * What a frame is, as far as components go: an ordinary frame, the original
 * of a component, or an instance that shows a component somewhere else.
 */
export type FrameKind = 'FRAME' | 'COMPONENT' | 'COMPONENT_SET' | 'INSTANCE' | 'SECTION';
export const FRAME_KINDS: readonly FrameKind[] = ['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION'];

/**
 * What differs in an instance from its component: for a layer of the
 * component (by its ID; the component's own ID stands for the instance
 * itself), the properties that have another value here.
 */
export type InstanceOverrides = Readonly<Record<NodeId, Readonly<Record<string, unknown>>>>;

export interface FrameNode extends LayerBase {
  type: 'FRAME';
  /** Keyframe animation of this frame and its layers (1.1). Optional: none. */
  motion?: Motion;
  /** On a slide (core/slides/slides.ts), all optional: the speaker notes, */
  slideNotes?: string;
  /** how it gives way to the next slide in the slide show (absent: at once), */
  slideTransition?: Transition;
  /** and whether the slide show passes over it. */
  slideSkipped?: boolean;
  /** Optional, on a slide: its theme, and which of the layouts it began with (slides/themes.ts, SLIDE_LAYOUTS). */
  slideTheme?: SlideThemeId;
  slideLayout?: string;
  /** Whether this frame is a component, an instance of one, or neither. */
  kind: FrameKind;
  /** A component's description, shown where it is chosen. */
  description: string;
  /** An instance's component. Null for anything that is not an instance. */
  componentId: NodeId | null;
  /** An instance's overrides. Empty for anything that is not an instance. */
  overrides: InstanceOverrides;
  /** The properties of a component, or of a component set, where they are shared by all its variants. */
  componentProps: ComponentProp[];
  /** For a component in a component set: which variant it is, as a value for each of the set's variant properties. */
  variantProps: Readonly<Record<string, string>>;
  /** An instance's values for its component's properties, by property ID. A property not named here is as the component has it. */
  propValues: Readonly<Record<string, boolean | string>>;
  /** Optional, on a component or set: links to its documentation, shown on every instance. */
  docLinks?: DocLink[];
  /** Optional, on an instance inside a component: false hides its properties from instances of the outer component (they show by default). */
  exposeProps?: boolean;
  /** Optional, on a component or set: left out when the file is published as a library. */
  hiddenFromPublishing?: boolean;
  clipsContent: boolean;
  /** Which way the frame's content scrolls in a prototype. */
  overflow: Overflow;
  /** When the frame is opened as an overlay: where it sits, */
  overlayPosition: OverlayPosition;
  /** whether a click outside it closes it, */
  overlayCloseOutside: boolean;
  /** and what covers the screen behind it, if anything. */
  overlayBackground: { color: RGB; opacity: number; /** Blurs the screen behind it, in pixels. Optional: 0. */ blur?: number } | null;
  cornerRadius: number;
  /** One radius per corner; when null, `cornerRadius` applies to all four. */
  cornerRadii: CornerRadii | null;
  layoutGrids: LayoutGrid[];
  /** Ruler guides of this frame, at positions in its own space. They move with it and are never exported. */
  guides: Guide[];
  /** Auto Layout: NONE leaves the children where they are; otherwise the frame places them in a row or a column. */
  layoutMode: LayoutMode;
  /** Whether the layout carries on in new lines: further rows under a row, further columns beside a column. */
  layoutWrap: LayoutWrap;
  primaryAxisAlignItems: PrimaryAxisAlign;
  counterAxisAlignItems: CounterAxisAlign;
  counterAxisAlignContent: CounterAxisAlignContent;
  /** The space between neighbouring children along the direction of the layout. May be negative, which overlaps them. */
  itemSpacing: number;
  /** The space between the lines of a layout that wraps: between its rows, or between its columns. */
  counterAxisSpacing: number;
  /** The space kept free between each edge of the frame and its children. */
  paddingLeft: number;
  paddingRight: number;
  paddingTop: number;
  paddingBottom: number;
  /** Lays the children out from the top of the stack to the bottom, instead of from the bottom to the top. */
  itemsReversed: boolean;
  /**
   * Optional, absent = false (no version bump). The frame's own stroke takes room inside it, as padding does:
   * an inside stroke its whole weight, a centred one half of it (Figma's "Include strokes in layout").
   */
  strokesIncludedInLayout?: boolean;
  /** Optional, absent = false. Canvas stacking: the first item of the flow is drawn on top, not the last. */
  itemReverseZIndex?: boolean;
  /**
   * Grid layout (layoutMode GRID; optional, no version bump): the columns and the rows. Absent: two flexible
   * columns and two rows that hug. The gap between columns is `itemSpacing`, between rows `counterAxisSpacing`.
   * Rows are added as needed (hugging) when the children do not fit the cells.
   */
  gridColumnSizes?: GridTrackSize[];
  gridRowSizes?: GridTrackSize[];
  /**
   * A widget (schema 26): this frame is drawn by a widget plugin from the
   * widget's state, and its children are the layers the plugin's render made
   * from it. Null for every frame that is not a widget.
   */
  widget: WidgetData | null;
  /** Optional: a sticky note or a shape with text, of a whiteboard (see board/items.ts). */
  board?: BoardItem;
  /** Optional, on a slide (slides/polls.ts): this frame is a poll, */
  poll?: Poll;
  /** and these are its results from when it was last closed. */
  pollResults?: PollResults;
}

/** A JSON value: what a widget's state may hold. */
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

/** A frame that is a widget: which plugin and widget draw it, the widget's state, and which of its layers run which click handler. */
export interface WidgetData {
  /** The plugin's ID, from its manifest. */
  pluginId: string;
  /** Which of the plugin's widgets this is. */
  widgetId: string;
  /** The widget's state, as the plugin's handlers left it. */
  state: JsonValue;
  /** Counts up with every change of state. */
  version: number;
  /**
   * Click handlers by the path of the layer they are on: child indices from
   * the widget frame down, joined with "." ("0.1" is the second child of the
   * first child; "" is the widget frame itself). Paths, not IDs, so that a copy of the widget works too.
   */
  handlers: Readonly<Record<string, string>>;
}

/**
 * A group has no appearance of its own. Its box is always the bounding box of
 * its children and is kept that way automatically (see `normalizeGroups`).
 */
export interface GroupNode extends LayerBase {
  type: 'GROUP';
}

/**
 * A slice: a region of the canvas kept only to be exported (Figma's slice).
 * It paints nothing and holds nothing; exporting it gives everything visible
 * inside its box, whatever layers those are. Its fills, strokes and effects
 * are always empty. No schema version bump: older files simply have none.
 */
export interface SliceNode extends LayerBase {
  type: 'SLICE';
}

export interface RectangleNode extends LayerBase {
  type: 'RECTANGLE';
  cornerRadius: number;
  /** One radius per corner; when null, `cornerRadius` applies to all four. */
  cornerRadii: CornerRadii | null;
  /** Optional: what makes it a code layer. Its picture is an image fill. See `src/core/code/codeLayer.ts`. */
  code?: LayerCode;
  /** Optional: what a React component in a code layer is given, by the name of the prop. A colour is `#rrggbb`. */
  codeProps?: Readonly<Record<string, CodePropValue>>;
}

export type CodePropValue = string | number | boolean;

/** The code of a code layer: a page's body, its styles and its script, each up to `CODE_MAX` characters. */
export interface LayerCode {
  html: string;
  css: string;
  js: string;
  /** The script is a React component in TSX (`src/core/code/reactLayer.ts`). */
  react?: true;
}

/**
 * An ellipse, or part of one. The angles are in degrees, clockwise on screen
 * from three o'clock. A sweep of less than 360 leaves a slice; a ratio above
 * zero cuts a hole of that proportion out of the middle, which makes a ring,
 * or with a sweep a piece of one. The layer's box is always the whole ellipse's.
 */
export interface EllipseNode extends LayerBase {
  type: 'ELLIPSE';
  /** Where the arc starts. */
  arcStart: number;
  /** How far round it goes, 1..360. 360 is the whole ellipse. */
  arcSweep: number;
  /** The inner radius as a fraction of the outer one, 0..0.99. */
  arcRatio: number;
}

/** What is drawn at a loose end of a stroke. */
export type ArrowType = 'NONE' | 'LINE' | 'TRIANGLE' | 'TRIANGLE_REVERSED' | 'CIRCLE' | 'DIAMOND';
export const ARROW_TYPES: readonly ArrowType[] = ['NONE', 'LINE', 'TRIANGLE', 'TRIANGLE_REVERSED', 'CIRCLE', 'DIAMOND'];

export interface LineNode extends LayerBase {
  type: 'LINE';
  /** The arrowhead at the line's left end (its start) and at its right end, before rotation. */
  startArrow: ArrowType;
  endArrow: ArrowType;
  /** Optional: how the stroke ends at each of them (absent: as the rest of the stroke). */
  startCap?: StrokeCap;
  endCap?: StrokeCap;
}

export interface PolygonNode extends LayerBase {
  type: 'POLYGON';
  pointCount: number;
  /** Rounds every corner (optional; absent is 0). */
  cornerRadius?: number;
}

export interface StarNode extends LayerBase {
  type: 'STAR';
  pointCount: number;
  /** Inner radius as a fraction of the outer radius, 0..1. */
  innerRadius: number;
  /** Rounds every corner, inner and outer (optional; absent is 0). */
  cornerRadius?: number;
}

export type TextAlign = 'LEFT' | 'CENTER' | 'RIGHT' | 'JUSTIFIED';
export type VerticalAlign = 'TOP' | 'MIDDLE' | 'BOTTOM';
/** Which of the layer's dimensions follow its content: both, the height only, or neither. */
export type TextAutoResize = 'WIDTH_AND_HEIGHT' | 'HEIGHT' | 'NONE';
export type TextDecoration = 'NONE' | 'UNDERLINE' | 'STRIKETHROUGH';
export type TextCase = 'ORIGINAL' | 'UPPER' | 'LOWER' | 'TITLE';
/** Whether the paragraphs of a text layer are the items of a list, and what stands in front of each. */
export type TextListType = 'NONE' | 'BULLETED' | 'NUMBERED';

export const TEXT_ALIGNS: readonly TextAlign[] = ['LEFT', 'CENTER', 'RIGHT', 'JUSTIFIED'];
export const TEXT_LIST_TYPES: readonly TextListType[] = ['NONE', 'BULLETED', 'NUMBERED'];
export const VERTICAL_ALIGNS: readonly VerticalAlign[] = ['TOP', 'MIDDLE', 'BOTTOM'];
export const TEXT_AUTO_RESIZES: readonly TextAutoResize[] = ['WIDTH_AND_HEIGHT', 'HEIGHT', 'NONE'];
export const TEXT_DECORATIONS: readonly TextDecoration[] = ['NONE', 'UNDERLINE', 'STRIKETHROUGH'];
export const TEXT_CASES: readonly TextCase[] = ['ORIGINAL', 'UPPER', 'LOWER', 'TITLE'];
/** How an underline or strikethrough is drawn (optional; SOLID when absent). */
export type TextDecorationStyle = 'SOLID' | 'DOTTED' | 'DASHED' | 'WAVY' | 'DOUBLE';
export const TEXT_DECORATION_STYLES: readonly TextDecorationStyle[] = ['SOLID', 'DOTTED', 'DASHED', 'WAVY', 'DOUBLE'];
/** How wrapped lines are balanced: as they fall, evened out, or without a lone last word. */
export type TextWrapStyle = 'AUTO' | 'BALANCE' | 'PRETTY';
export const TEXT_WRAP_STYLES: readonly TextWrapStyle[] = ['AUTO', 'BALANCE', 'PRETTY'];
/** Whether the first line's box starts at the cap height and the last ends at the baseline (vertical trim). */
export type LeadingTrim = 'NONE' | 'CAP_HEIGHT';
export const LEADING_TRIMS: readonly LeadingTrim[] = ['NONE', 'CAP_HEIGHT'];
/** Which way the text of a layer runs; AUTO follows the first strong letter of each paragraph. */
export type TextDirection = 'AUTO' | 'LTR' | 'RTL';
export const TEXT_DIRECTIONS: readonly TextDirection[] = ['AUTO', 'LTR', 'RTL'];

/**
 * Typography details a layer and a range can both have. All optional, so
 * files without them read as before: line height and letter spacing as a
 * percentage of the font size (in place of pixels), and how decorations look.
 */
export interface TextDetailStyle {
  /** Line height as a % of the font size; wins over the pixel value. */
  lineHeightPercent?: number;
  /** Letter spacing as a % of the font size; wins over the pixel value. */
  letterSpacingPercent?: number;
  textDecorationStyle?: TextDecorationStyle;
  /** Thickness of the decoration line in px; absent for automatic. */
  textDecorationThickness?: number;
  /** Distance of an underline below the baseline in px; absent for automatic. */
  textDecorationOffset?: number;
  /** Colour of the decoration; absent to use the text's colour. */
  textDecorationColor?: RGB;
  /** Whether the underline breaks around descenders (on when absent). */
  textDecorationSkipInk?: boolean;
  /** OpenType features, tag → 0 (off) or 1.. (on); absent = the font's defaults (see `core/text/opentype.ts`). */
  fontFeatures?: Record<string, number>;
  /** Variable font axes, tag → value (wght, wdth, slnt, opsz, custom); absent = the font's defaults. */
  fontVariations?: Record<string, number>;
}

/**
 * What part of a text layer can have that differs from the rest of it. A key
 * that is absent means "as the layer has it".
 */
export interface TextRangeStyle extends TextDetailStyle {
  fontFamily?: string;
  fontSize?: number;
  fontWeight?: number;
  italic?: boolean;
  letterSpacing?: number;
  textDecoration?: TextDecoration;
  /** A solid colour for the glyphs, in place of the layer's fills. */
  color?: RGB;
  /** Line height of these characters in px. */
  lineHeight?: number;
  /** A link: a URL (https:, mailto:, tel:) or `#<layer id>` for a frame in the file. */
  hyperlink?: string;
  /** For a paragraph, read at its first character: its list type, in place of the layer's. */
  listType?: TextListType;
  /** For a paragraph, read at its first character: how deep it is nested (0..4). */
  indentLevel?: number;
  /** Optional. For a paragraph, read at its first character: the space after it in px, in place of the layer's `paragraphSpacing`. */
  paragraphSpacing?: number;
  /**
   * Optional: the text style (by ID) these characters use. Its values are
   * written into this range's own keys after every change (see
   * `core/text/rangeTokens.ts`), so everything else just reads the range.
   */
  textStyleId?: string;
  /**
   * Optional: keys of this range bound to variables, key → variable ID
   * (`fontFamily`, `fontSize`, `fontWeight`, `italic`, `lineHeight`,
   * `letterSpacing`, `paragraphSpacing`, `color`). Resolved in the mode that
   * applies to the layer and written into the range's own keys.
   */
  boundVariables?: Record<string, string>;
}

/**
 * A stretch of a text layer's characters with a style of its own, from
 * `start` up to but not including `end`, counted as string indices are
 * (UTF-16 code units).
 */
export interface TextStyleRange extends TextRangeStyle {
  start: number;
  end: number;
}

/**
 * A text layer. Its font properties are the style of all of its text, except
 * where a range in `styleRanges` changes some of them. Its fills colour the
 * glyphs that have no colour of their own.
 */
export interface TextNode extends LayerBase, TextDetailStyle {
  type: 'TEXT';
  /** Optional: the text runs along a vector layer's path (Draw tools). */
  textPath?: TextPathSettings | null;
  /** Optional, on a slide: this text is the slide's number or the deck's footer. */
  slideField?: SlideField;
  characters: string;
  fontFamily: string;
  fontSize: number;
  /** 100..900 in steps of 100. */
  fontWeight: number;
  italic: boolean;
  /** Line height in pixels, or null for automatic (1.2 × the font size). */
  lineHeight: number | null;
  /** Extra space between characters, in pixels. */
  letterSpacing: number;
  textAlign: TextAlign;
  verticalAlign: VerticalAlign;
  textAutoResize: TextAutoResize;
  textDecoration: TextDecoration;
  textCase: TextCase;
  /** The glyphs are drawn mirrored, left to right or top to bottom, inside the layer's box. Flipping the layer sets these. */
  flipX: boolean;
  flipY: boolean;
  /** A list makes every paragraph an item, with a bullet or its number in front and its lines set in. */
  listType: TextListType;
  /** Extra space between paragraphs (after a line break, not after a line that wraps), in pixels. */
  paragraphSpacing: number;
  /**
   * The parts of the text that differ from the layer's own style: in order,
   * not overlapping, not empty, inside the text, each changing something,
   * and no two neighbours alike.
   */
  styleRanges: TextStyleRange[];
  /**
   * Optional, absent = DISABLED (no version bump). How text that does not fit is cut short with an ellipsis:
   * at its end (ENDING, as Figma) or in its middle (MIDDLE, for file names and paths).
   */
  textTruncation?: TextTruncation;
  /** Optional, absent = null. The most lines the text shows; the rest is cut (with an ellipsis when truncating). */
  maxLines?: number | null;
  /** First-line indent of each paragraph, in px (optional, 0). Negative hangs the first line. */
  paragraphIndent?: number;
  /** Extra space between the items of a list, in px (optional, 0). */
  listSpacing?: number;
  /** Quotes and bullets at the start of a line hang into the margin (optional, off). */
  hangingPunctuation?: boolean;
  /** How lines wrap (optional, AUTO). */
  textWrap?: TextWrapStyle;
  /** Vertical trim (optional, NONE). */
  leadingTrim?: LeadingTrim;
  /** Direction of the text (optional, AUTO). */
  direction?: TextDirection;
  /** The language of the text, a BCP 47 tag such as "ar" or "pt-BR" (optional; absent or empty when not said). */
  language?: string;
}

export type TextTruncation = 'DISABLED' | 'ENDING' | 'MIDDLE';
export const TEXT_TRUNCATIONS: readonly TextTruncation[] = ['DISABLED', 'ENDING', 'MIDDLE'];

/** A point of a vector layer, in the layer's own space: (0, 0) is the top-left corner of its box. */
export interface VectorVertex {
  x: number;
  y: number;
  /** This point's own corner radius, in place of the layer's (optional). */
  cornerRadius?: number;
}

/**
 * A curve between two points of a vector layer. The tangents are its Bézier
 * control handles, each given relative to its own end point; when both are
 * zero the segment is a straight line.
 */
export interface VectorSegment {
  /** Indices into the network's `vertices`. */
  start: number;
  end: number;
  tangentStart: { x: number; y: number };
  tangentEnd: { x: number; y: number };
}

/**
 * Points and the curves between them. A point may have any number of
 * segments, so a network can branch and share edges, which a path cannot.
 */
export interface VectorNetwork {
  vertices: VectorVertex[];
  segments: VectorSegment[];
}

/** Which overlapping regions a fill covers: everything enclosed, or every other nesting level (which makes holes). */
export type WindingRule = 'NONZERO' | 'EVENODD';
export const WINDING_RULES: readonly WindingRule[] = ['NONZERO', 'EVENODD'];

/**
 * A freely drawn shape. Its box is always the bounding box of its curves and
 * is kept that way automatically (see `fitVectors`).
 */
export interface VectorNode extends LayerBase {
  type: 'VECTOR';
  network: VectorNetwork;
  windingRule: WindingRule;
  /** Rounds every corner between two straight segments (optional; absent is 0). Points may have their own. */
  cornerRadius?: number;
  /** Live, non-destructive Offset path and Simplify (optional): the points stay as edited. */
  pathEffects?: { offset?: number; simplify?: number };
  /** The arrowheads at the loose ends of its open paths: where each was started, and where it ended. */
  startArrow: ArrowType;
  endArrow: ArrowType;
  /** Optional: how the stroke ends at each of them (absent: as the rest of the stroke). */
  startCap?: StrokeCap;
  endCap?: StrokeCap;
  /**
   * Optional (added without a schema version change; absent means a stroke of
   * even width). The stroke's width along each run of the path, as multiples
   * of `strokeWeight`: a taper, a bulge, or what a pen's pressure drew.
   */
  strokeWidthProfile?: WidthPoint[] | null;
  /** Optional: a stretch or scatter brush painted along the path (Draw tools; absent is a plain stroke). */
  strokeBrush?: StrokeBrush | null;
  /** Optional: a line of a whiteboard that joins layers and follows them (see board/connectors.ts). */
  connector?: Connector;
  /** Optional: regions of the network with fills of their own, in place of `fills` (the Paint bucket). */
  regionFills?: RegionFill[];
}

/** The fills of one region of a vector network: solid colours and gradients, or none at all. */
export interface RegionFill {
  /** The segments that bound the region, those of the holes in it included: indices into the network's `segments`, ascending. */
  segments: number[];
  fills: Paint[];
}

/** A point of a width profile: how far along the path (0..1), and the width there as a multiple of the stroke weight (0..20). */
export interface WidthPoint {
  position: number;
  width: number;
}

/** How a boolean group combines the shapes in it. */
export type BooleanOperation = 'UNION' | 'SUBTRACT' | 'INTERSECT' | 'EXCLUDE';
export const BOOLEAN_OPERATIONS: readonly BooleanOperation[] = ['UNION', 'SUBTRACT', 'INTERSECT', 'EXCLUDE'];

/**
 * A boolean group shows the result of combining the shapes it holds: their
 * union, the bottom-most with the others taken out of it, what they all
 * share, or what an odd number of them cover. The shapes stay in it as its
 * children and can still be moved and edited; they are not painted
 * themselves. `network` is that result, in the group's own space, and the
 * group's box is the result's bounding box; both are kept up to date
 * automatically (see `refreshBoolean`) and are never edited directly.
 */
export interface BooleanOperationNode extends LayerBase {
  type: 'BOOLEAN_OPERATION';
  operation: BooleanOperation;
  /** Whether what the layers' strokes cover counts too, instead of only the areas their outlines enclose. Absent: no. */
  includeStrokes?: boolean;
  /** Whether the letters of text layers count too. Absent: text counts for nothing. */
  includeText?: boolean;
  network: VectorNetwork;
}

export type LayerNode =
  | FrameNode
  | GroupNode
  | RectangleNode
  | EllipseNode
  | LineNode
  | PolygonNode
  | StarNode
  | TextNode
  | VectorNode
  | BooleanOperationNode
  | SliceNode;
export type DesignNode = PageNode | LayerNode;

export type NodeMap = Readonly<Record<NodeId, DesignNode>>;

export interface Document {
  id: string;
  name: string;
  nodes: NodeMap;
  /** Image assets used by this document, by hash. Entries are only ever added. */
  assets: Readonly<Record<string, AssetInfo>>;
  /** The document's styles, by ID. */
  styles: Readonly<Record<string, Style>>;
  /** The document's variables, by ID. */
  variables: Readonly<Record<string, Variable>>;
  /** The collections the variables are in, by ID. */
  variableCollections: Readonly<Record<string, VariableCollection>>;
  /** What this document has published as a library, or null when it has not been published. */
  publication: Publication | null;
}

export interface FileMeta {
  createdAt: string;
  updatedAt: string;
}

/** The native file container, as stored on disk and in local storage. */
export interface EvoraFile {
  format: typeof FILE_FORMAT;
  schemaVersion: number;
  meta: FileMeta;
  document: Document;
  /**
   * Only in files exported to disk: the bytes of every asset the document
   * uses, base64-encoded, by hash, so that the file is complete on its own.
   * Local storage keeps assets separately and never sets this.
   */
  assetData?: Record<string, string>;
}

export function isPage(node: DesignNode | undefined): node is PageNode {
  return node !== undefined && node.type === 'PAGE';
}

export function isLayer(node: DesignNode | undefined): node is LayerNode {
  return node !== undefined && node.type !== 'PAGE';
}

export function isFrame(node: DesignNode | undefined): node is FrameNode {
  return node !== undefined && node.type === 'FRAME';
}

export function isGroup(node: DesignNode | undefined): node is GroupNode {
  return node !== undefined && node.type === 'GROUP';
}

export function isText(node: DesignNode | undefined): node is TextNode {
  return node !== undefined && node.type === 'TEXT';
}

export function isVector(node: DesignNode | undefined): node is VectorNode {
  return node !== undefined && node.type === 'VECTOR';
}

export function isBoolean(node: DesignNode | undefined): node is BooleanOperationNode {
  return node !== undefined && node.type === 'BOOLEAN_OPERATION';
}

export function isSlice(node: DesignNode | undefined): node is SliceNode {
  return node !== undefined && node.type === 'SLICE';
}

/** Groups and boolean groups: containers whose box follows what is in them, and whose children move with them. */
export function isGroupLike(node: DesignNode | undefined): node is GroupNode | BooleanOperationNode {
  return node !== undefined && (node.type === 'GROUP' || node.type === 'BOOLEAN_OPERATION');
}

export function isContainer(node: DesignNode | undefined): node is PageNode | FrameNode | GroupNode | BooleanOperationNode {
  return node !== undefined && (node.type === 'PAGE' || node.type === 'FRAME' || node.type === 'GROUP' || node.type === 'BOOLEAN_OPERATION');
}

export function hasCornerRadius(node: DesignNode | undefined): node is FrameNode | RectangleNode {
  return node !== undefined && (node.type === 'FRAME' || node.type === 'RECTANGLE');
}

/** A partial update for a layer. Type-specific keys only make sense on the matching node types. */
export type LayerPatch = Partial<Omit<LayerBase, 'id' | 'type'>> & {
  slideNotes?: string;
  slideTransition?: Transition;
  slideSkipped?: boolean;
  slideTheme?: SlideThemeId;
  slideLayout?: string;
  code?: LayerCode;
  codeProps?: Readonly<Record<string, CodePropValue>>;
  clipsContent?: boolean;
  overflow?: Overflow;
  overlayPosition?: OverlayPosition;
  overlayCloseOutside?: boolean;
  overlayBackground?: { color: RGB; opacity: number; blur?: number } | null;
  cornerRadius?: number;
  cornerRadii?: CornerRadii | null;
  layoutGrids?: LayoutGrid[];
  guides?: Guide[];
  kind?: FrameKind;
  description?: string;
  componentId?: NodeId | null;
  overrides?: InstanceOverrides;
  componentProps?: ComponentProp[];
  variantProps?: Readonly<Record<string, string>>;
  propValues?: Readonly<Record<string, boolean | string>>;
  docLinks?: DocLink[];
  exposeProps?: boolean;
  hiddenFromPublishing?: boolean;
  layoutMode?: LayoutMode;
  layoutWrap?: LayoutWrap;
  primaryAxisAlignItems?: PrimaryAxisAlign;
  counterAxisAlignItems?: CounterAxisAlign;
  counterAxisAlignContent?: CounterAxisAlignContent;
  itemSpacing?: number;
  counterAxisSpacing?: number;
  paddingLeft?: number;
  paddingRight?: number;
  paddingTop?: number;
  paddingBottom?: number;
  itemsReversed?: boolean;
  strokesIncludedInLayout?: boolean;
  itemReverseZIndex?: boolean;
  gridColumnSizes?: GridTrackSize[];
  gridRowSizes?: GridTrackSize[];
  widget?: WidgetData | null;
  board?: BoardItem;
  poll?: Poll;
  pollResults?: PollResults;
  connector?: Connector;
  pointCount?: number;
  innerRadius?: number;
  network?: VectorNetwork;
  windingRule?: WindingRule;
  operation?: BooleanOperation;
  includeStrokes?: boolean;
  includeText?: boolean;
  arcStart?: number;
  arcSweep?: number;
  arcRatio?: number;
  startArrow?: ArrowType;
  endArrow?: ArrowType;
  startCap?: StrokeCap;
  endCap?: StrokeCap;
  strokeWidthProfile?: WidthPoint[] | null;
  strokeBrush?: StrokeBrush | null;
  regionFills?: RegionFill[];
} & Partial<Omit<TextNode, keyof LayerBase>>;

export type PagePatch = Partial<Pick<PageNode, 'name' | 'order' | 'backgroundColor' | 'guides' | 'variableModes' | 'flows' | 'prototypeDevice' | 'prototypeSettings' | 'website' | 'exportSettings' | 'measurements' | 'annotationCategories' | 'slideNumbers' | 'slideFooter'>>;

export type NodePatch = LayerPatch | PagePatch;
