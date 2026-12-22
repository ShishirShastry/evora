import type { BlendMode } from '../../core';

const BLEND_LABELS: Record<BlendMode, string> = {
  NORMAL: 'Normal',
  DARKEN: 'Darken',
  MULTIPLY: 'Multiply',
  COLOR_BURN: 'Color burn',
  LIGHTEN: 'Lighten',
  SCREEN: 'Screen',
  COLOR_DODGE: 'Color dodge',
  OVERLAY: 'Overlay',
  SOFT_LIGHT: 'Soft light',
  HARD_LIGHT: 'Hard light',
  DIFFERENCE: 'Difference',
  EXCLUSION: 'Exclusion',
  HUE: 'Hue',
  SATURATION: 'Saturation',
  COLOR: 'Color',
  LUMINOSITY: 'Luminosity',
};

/** Every blend mode with its name, in the order the menus list them. */
export const BLEND_NAMES = Object.entries(BLEND_LABELS) as unknown as readonly (readonly [BlendMode, string])[];
