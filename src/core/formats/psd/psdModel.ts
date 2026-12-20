/**
 * The parts of a Photoshop document that Evora reads and writes, as plain
 * data. The shapes follow the open-source `ag-psd` library (MIT), which does
 * the binary reading and writing in `src/persistence/formats/psd.ts`; the core
 * only sees these objects, so it needs no package of its own.
 */

export interface PsdPixels {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray | Uint16Array | Float32Array;
}

/** Any of ag-psd's colour forms. */
export interface PsdColor {
  r?: number;
  g?: number;
  b?: number;
  a?: number;
  fr?: number;
  fg?: number;
  fb?: number;
  h?: number;
  s?: number;
  k?: number;
  c?: number;
  m?: number;
  y?: number;
}

export interface PsdUnits {
  units: string;
  value: number;
}

export interface PsdShadow {
  enabled?: boolean;
  present?: boolean;
  size?: PsdUnits;
  angle?: number;
  distance?: PsdUnits;
  color?: PsdColor;
  blendMode?: string;
  opacity?: number;
  choke?: PsdUnits;
  useGlobalLight?: boolean;
}

export interface PsdStrokeEffect {
  enabled?: boolean;
  present?: boolean;
  size?: PsdUnits;
  position?: 'inside' | 'center' | 'outside';
  fillType?: 'color' | 'gradient' | 'pattern';
  opacity?: number;
  color?: PsdColor;
  blendMode?: string;
}

export interface PsdSolidFillEffect {
  enabled?: boolean;
  present?: boolean;
  color?: PsdColor;
  opacity?: number;
  blendMode?: string;
}

export interface PsdEffects {
  disabled?: boolean;
  dropShadow?: PsdShadow[];
  innerShadow?: PsdShadow[];
  outerGlow?: PsdShadow & { size?: PsdUnits };
  innerGlow?: PsdShadow & { size?: PsdUnits };
  stroke?: PsdStrokeEffect[];
  solidFill?: PsdSolidFillEffect[];
  bevel?: unknown;
  satin?: unknown;
  gradientOverlay?: unknown[];
  patternOverlay?: unknown;
}

export interface PsdKnot {
  linked?: boolean;
  /** Preceding handle, anchor, leaving handle: x, y each, in the document's pixels. */
  points: number[];
}

export interface PsdPath {
  open: boolean;
  operation?: 'exclude' | 'combine' | 'subtract' | 'intersect';
  knots: PsdKnot[];
  fillRule?: 'even-odd' | 'non-zero';
}

export interface PsdVectorMask {
  paths: PsdPath[];
  invert?: boolean;
  disable?: boolean;
}

export interface PsdGradientStop {
  color: PsdColor;
  location: number;
  midpoint?: number;
}

export interface PsdOpacityStop {
  opacity: number;
  location: number;
  midpoint?: number;
}

export type PsdVectorContent =
  | { type: 'color'; color: PsdColor }
  | { type: 'solid'; name?: string; colorStops: PsdGradientStop[]; opacityStops: PsdOpacityStop[]; style?: string; angle?: number; reverse?: boolean }
  | { type: string; [key: string]: unknown };

export interface PsdVectorStroke {
  strokeEnabled?: boolean;
  fillEnabled?: boolean;
  lineWidth?: PsdUnits;
  lineCapType?: 'butt' | 'round' | 'square';
  lineJoinType?: 'miter' | 'round' | 'bevel';
  lineAlignment?: 'inside' | 'center' | 'outside';
  lineDashSet?: PsdUnits[];
  opacity?: number;
  content?: PsdVectorContent;
}

export interface PsdTextStyle {
  font?: { name: string };
  fontSize?: number;
  fauxBold?: boolean;
  fauxItalic?: boolean;
  autoLeading?: boolean;
  leading?: number;
  tracking?: number;
  underline?: boolean;
  strikethrough?: boolean;
  fillColor?: PsdColor;
  fontCaps?: number;
}

export interface PsdText {
  text: string;
  transform?: number[];
  style?: PsdTextStyle;
  styleRuns?: { length: number; style: PsdTextStyle }[];
  paragraphStyle?: { justification?: string };
  shapeType?: 'point' | 'box';
  boxBounds?: number[];
  orientation?: string;
  warp?: { style?: string };
}

export interface PsdMask {
  top?: number;
  left?: number;
  bottom?: number;
  right?: number;
  defaultColor?: number;
  disabled?: boolean;
  imageData?: PsdPixels;
}

export interface PsdLayer {
  name?: string;
  top?: number;
  left?: number;
  bottom?: number;
  right?: number;
  blendMode?: string;
  opacity?: number;
  fillOpacity?: number;
  hidden?: boolean;
  clipping?: boolean;
  children?: PsdLayer[];
  imageData?: PsdPixels;
  mask?: PsdMask;
  effects?: PsdEffects;
  text?: PsdText;
  vectorFill?: PsdVectorContent;
  vectorStroke?: PsdVectorStroke;
  vectorMask?: PsdVectorMask;
  vectorOrigination?: { keyDescriptorList: { keyOriginType?: number; keyOriginRRectRadii?: Record<'topRight' | 'topLeft' | 'bottomLeft' | 'bottomRight', PsdUnits>; keyOriginShapeBoundingBox?: Record<'top' | 'left' | 'bottom' | 'right', PsdUnits> }[] };
  adjustment?: { type: string };
  placedLayer?: unknown;
  artboard?: { rect: { top: number; left: number; bottom: number; right: number }; color?: PsdColor; backgroundType?: number };
  sectionDivider?: { type: number };
  opened?: boolean;
}

export interface PsdDocument {
  width: number;
  height: number;
  bitsPerChannel?: number;
  colorMode?: number;
  children?: PsdLayer[];
  imageData?: PsdPixels;
}

/** Evora blend modes as Photoshop names them. */
export const PSD_BLEND_MODES: Record<string, string> = {
  NORMAL: 'normal',
  DARKEN: 'darken',
  MULTIPLY: 'multiply',
  COLOR_BURN: 'color burn',
  LIGHTEN: 'lighten',
  SCREEN: 'screen',
  COLOR_DODGE: 'color dodge',
  OVERLAY: 'overlay',
  SOFT_LIGHT: 'soft light',
  HARD_LIGHT: 'hard light',
  DIFFERENCE: 'difference',
  EXCLUSION: 'exclusion',
  HUE: 'hue',
  SATURATION: 'saturation',
  COLOR: 'color',
  LUMINOSITY: 'luminosity',
};
