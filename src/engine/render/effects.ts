/**
 * The pixel work of the noise, texture and glass effects: the grain they are
 * made of, the GLSL that runs them on the GPU, and the same arithmetic in
 * JavaScript for where there is no GPU. The renderer (`scene.ts`) decides
 * where and when they run.
 */
import type { GlassEffect, NoiseEffect, RGB } from '../../core';
import { hash2 } from './gpu';

/** The most grains a grain picture may have; beyond it the grains are made larger. */
export const MAX_GRAINS = 2_000_000;

/** Pixels as `ImageData` has them, without needing `ImageData` itself. */
export interface Pixels {
  data: Uint8ClampedArray;
  width: number;
  height: number;
}

/** A rectangle of grains in a layer's own space: the grain at (0, 0) covers [x, x + size) × [y, y + size). */
export interface GrainGrid {
  x: number;
  y: number;
  columns: number;
  rows: number;
  size: number;
}

/**
 * The grains that cover a rectangle of a layer's own space, `size` units each,
 * lined up with the layer's origin so they stay put as the layer is panned or
 * grows. Made coarser where there would be too many.
 */
export function grainGrid(x: number, y: number, width: number, height: number, size: number): GrainGrid {
  let s = Math.max(0.05, size);
  for (let i = 0; i < 40; i++) {
    const columns = Math.ceil((x + width) / s) - Math.floor(x / s);
    const rows = Math.ceil((y + height) / s) - Math.floor(y / s);
    if (columns * rows <= MAX_GRAINS) return { x: Math.floor(x / s) * s, y: Math.floor(y / s) * s, columns: Math.max(1, columns), rows: Math.max(1, rows), size: s };
    s *= 1.5;
  }
  return { x, y, columns: 1, rows: 1, size: Math.max(width, height, 1) };
}

/** The colour of a grain of multitone noise: a bright, fully saturated hue picked by the grain. */
function hueOf(t: number): RGB {
  const h = t * 6;
  const x = 1 - Math.abs((h % 2) - 1);
  const sector = Math.floor(h) % 6;
  const table: RGB[] = [
    { r: 1, g: x, b: 0 },
    { r: x, g: 1, b: 0 },
    { r: 0, g: 1, b: x },
    { r: 0, g: x, b: 1 },
    { r: x, g: 0, b: 1 },
    { r: 1, g: 0, b: x },
  ];
  return table[sector] as RGB;
}

/**
 * The grains of a noise effect as pixels, one pixel per grain, unpremultiplied:
 * inked grains in the effect's colour (multitone: each its own), and for
 * duotone the others in the second colour; the rest clear.
 */
export function noisePixels(effect: NoiseEffect, grid: GrainGrid, seed: number): Pixels {
  const { columns, rows } = grid;
  const data = new Uint8ClampedArray(columns * rows * 4);
  const c0 = Math.floor(grid.x / grid.size);
  const r0 = Math.floor(grid.y / grid.size);
  const ink = [effect.color.r * 255, effect.color.g * 255, effect.color.b * 255, effect.opacity * 255];
  const other = [effect.secondaryColor.r * 255, effect.secondaryColor.g * 255, effect.secondaryColor.b * 255, effect.secondaryOpacity * 255];
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const gx = c0 + column;
      const gy = r0 + row;
      const inked = hash2(gx, gy, seed) < effect.density;
      const i = (row * columns + column) * 4;
      if (inked) {
        if (effect.noiseType === 'MULTITONE') {
          const hue = hueOf(hash2(gx, gy, seed + 101));
          data[i] = hue.r * 255;
          data[i + 1] = hue.g * 255;
          data[i + 2] = hue.b * 255;
          data[i + 3] = effect.opacity * 255;
        } else {
          data[i] = ink[0] as number;
          data[i + 1] = ink[1] as number;
          data[i + 2] = ink[2] as number;
          data[i + 3] = ink[3] as number;
        }
      } else if (effect.noiseType === 'DUOTONE') {
        data[i] = other[0] as number;
        data[i + 1] = other[1] as number;
        data[i + 2] = other[2] as number;
        data[i + 3] = other[3] as number;
      }
    }
  }
  return { data, width: columns, height: rows };
}

/**
 * The grains of a texture effect as pixels, one per grain: red and green are
 * how far the grain is moved across and down, from -1 (0) to 1 (255), in a
 * direction and by an amount the grain picks. Fully opaque.
 */
export function displacementPixels(grid: GrainGrid, seed: number): Pixels {
  const { columns, rows } = grid;
  const data = new Uint8ClampedArray(columns * rows * 4);
  const c0 = Math.floor(grid.x / grid.size);
  const r0 = Math.floor(grid.y / grid.size);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const gx = c0 + column;
      const gy = r0 + row;
      const angle = hash2(gx, gy, seed) * Math.PI * 2;
      // The square root spreads the amounts evenly over the disc rather than bunching them in the middle.
      const amount = Math.sqrt(hash2(gx, gy, seed + 7));
      const i = (row * columns + column) * 4;
      data[i] = Math.round((Math.cos(angle) * amount * 0.5 + 0.5) * 255);
      data[i + 1] = Math.round((Math.sin(angle) * amount * 0.5 + 0.5) * 255);
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  return { data, width: columns, height: rows };
}

/** A whole number for a layer's grain, from its ID, so two layers with the same noise do not look the same. */
export function seedOf(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  return h >>> 0;
}

// ---------------------------------------------------------------------------
// Progressive blur: the picture blurred at up to five radii (each made as small
// as its blur allows), blended per pixel by how far along the blur's line it is.

export const PROGRESSIVE_LEVELS = 5;

export const PROGRESSIVE_SHADER = `
uniform sampler2D u_l0;
uniform vec2 u_l0_origin;
uniform vec2 u_l0_size;
uniform sampler2D u_l1;
uniform vec2 u_l1_origin;
uniform vec2 u_l1_size;
uniform sampler2D u_l2;
uniform vec2 u_l2_origin;
uniform vec2 u_l2_size;
uniform sampler2D u_l3;
uniform vec2 u_l3_origin;
uniform vec2 u_l3_size;
uniform sampler2D u_l4;
uniform vec2 u_l4_origin;
uniform vec2 u_l4_size;
uniform vec4 u_factor_a;
uniform float u_factor_b;
uniform float u_count;
uniform vec2 u_a;
uniform vec2 u_b;
vec4 level(sampler2D t, vec2 origin, vec2 size, float factor, vec2 p) { return texture2D(t, (origin + p / factor) / size); }
void main() {
  vec2 p = pixel();
  vec2 ab = u_b - u_a;
  float t = clamp(dot(p - u_a, ab) / max(dot(ab, ab), 0.0001), 0.0, 1.0);
  float x = t * (u_count - 1.0);
  vec4 c = level(u_l0, u_l0_origin, u_l0_size, u_factor_a.x, p) * max(0.0, 1.0 - abs(x));
  if (u_count > 1.0) c += level(u_l1, u_l1_origin, u_l1_size, u_factor_a.y, p) * max(0.0, 1.0 - abs(x - 1.0));
  if (u_count > 2.0) c += level(u_l2, u_l2_origin, u_l2_size, u_factor_a.z, p) * max(0.0, 1.0 - abs(x - 2.0));
  if (u_count > 3.0) c += level(u_l3, u_l3_origin, u_l3_size, u_factor_a.w, p) * max(0.0, 1.0 - abs(x - 3.0));
  if (u_count > 4.0) c += level(u_l4, u_l4_origin, u_l4_size, u_factor_b, p) * max(0.0, 1.0 - abs(x - 4.0));
  gl_FragColor = c;
}`;

// ---------------------------------------------------------------------------
// Texture: each pixel shows what is `radius` pixels away in its grain's direction.

export const TEXTURE_SHADER = `
uniform sampler2D u_src;
uniform vec2 u_src_origin;
uniform vec2 u_src_size;
uniform sampler2D u_grain;
uniform vec2 u_grain_origin;
uniform vec2 u_grain_size;
uniform float u_radius;
uniform float u_clip;
vec4 at(sampler2D t, vec2 origin, vec2 size, vec2 p) { return texture2D(t, (origin + p) / size); }
void main() {
  vec2 p = pixel();
  vec2 move = (at(u_grain, u_grain_origin, u_grain_size, p).rg * 2.0 - 1.0) * u_radius;
  vec4 colour = at(u_src, u_src_origin, u_src_size, p + move);
  if (u_clip > 0.5) colour *= at(u_src, u_src_origin, u_src_size, p).a;
  gl_FragColor = colour;
}`;

/** Reads a pixel, premultiplied, with what is off the edge clear. */
function read(src: Pixels, x: number, y: number, out: number[]): void {
  const xi = Math.round(x);
  const yi = Math.round(y);
  if (xi < 0 || yi < 0 || xi >= src.width || yi >= src.height) {
    out[0] = out[1] = out[2] = out[3] = 0;
    return;
  }
  const i = (yi * src.width + xi) * 4;
  const a = (src.data[i + 3] as number) / 255;
  out[0] = (src.data[i] as number) * a;
  out[1] = (src.data[i + 1] as number) * a;
  out[2] = (src.data[i + 2] as number) * a;
  out[3] = a;
}

function write(dst: Pixels, i: number, r: number, g: number, b: number, a: number): void {
  const alpha = Math.min(1, Math.max(0, a));
  dst.data[i + 3] = Math.round(alpha * 255);
  if (alpha <= 0) {
    dst.data[i] = dst.data[i + 1] = dst.data[i + 2] = 0;
    return;
  }
  dst.data[i] = Math.round(r / alpha);
  dst.data[i + 1] = Math.round(g / alpha);
  dst.data[i + 2] = Math.round(b / alpha);
}

/** The texture effect on the CPU: `src` and `grain` the same size, unpremultiplied as canvases give them. */
export function texturePixels(src: Pixels, grain: Pixels, radius: number, clip: boolean): Pixels {
  const out: Pixels = { data: new Uint8ClampedArray(src.data.length), width: src.width, height: src.height };
  const c = [0, 0, 0, 0];
  for (let y = 0; y < src.height; y++) {
    for (let x = 0; x < src.width; x++) {
      const i = (y * src.width + x) * 4;
      const dx = (((grain.data[i] as number) / 255) * 2 - 1) * radius;
      const dy = (((grain.data[i + 1] as number) / 255) * 2 - 1) * radius;
      read(src, x + dx, y + dy, c);
      const keep = clip ? (src.data[i + 3] as number) / 255 : 1;
      write(out, i, (c[0] as number) * keep, (c[1] as number) * keep, (c[2] as number) * keep, (c[3] as number) * keep);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Glass: what is behind, frosted, bent near the edge, with its colours split
// a little and a highlight on the side facing the light.
//
// The edge is found from the layer's outline blurred by the glass's depth:
// deep inside it is 1, on the outline about 0.5, so `rim` is 1 on the outline
// and 0 a depth in. Its slope points inwards, which bends what is seen.

export const GLASS_SHADER = `
uniform sampler2D u_back;
uniform vec2 u_back_origin;
uniform vec2 u_back_size;
uniform sampler2D u_mask;
uniform vec2 u_mask_origin;
uniform vec2 u_mask_size;
uniform sampler2D u_soft;
uniform vec2 u_soft_origin;
uniform vec2 u_soft_size;
uniform float u_depth;
uniform float u_refraction;
uniform float u_dispersion;
uniform float u_light;
uniform vec2 u_light_dir;
vec4 at(sampler2D t, vec2 origin, vec2 size, vec2 p) { return texture2D(t, (origin + p) / size); }
void main() {
  vec2 p = pixel();
  float cover = at(u_mask, u_mask_origin, u_mask_size, p).a;
  if (cover <= 0.0) { gl_FragColor = vec4(0.0); return; }
  float d = max(1.0, u_depth * 0.08);
  float s = at(u_soft, u_soft_origin, u_soft_size, p).a;
  vec2 slope = vec2(
    at(u_soft, u_soft_origin, u_soft_size, p + vec2(d, 0.0)).a - at(u_soft, u_soft_origin, u_soft_size, p - vec2(d, 0.0)).a,
    at(u_soft, u_soft_origin, u_soft_size, p + vec2(0.0, d)).a - at(u_soft, u_soft_origin, u_soft_size, p - vec2(0.0, d)).a);
  float len = length(slope);
  vec2 inward = len > 0.0001 ? slope / len : vec2(0.0);
  float rim = clamp((1.0 - s) * 2.0, 0.0, 1.0);
  vec2 bend = -inward * pow(rim, 1.5) * u_refraction * u_depth * 1.5;
  float split = u_dispersion * 0.35;
  float r = at(u_back, u_back_origin, u_back_size, p + bend * (1.0 + split)).r;
  vec4 g = at(u_back, u_back_origin, u_back_size, p + bend);
  float b = at(u_back, u_back_origin, u_back_size, p + bend * (1.0 - split)).b;
  vec3 colour = vec3(r, g.g, b);
  float facing = max(0.0, dot(-inward, u_light_dir));
  float away = max(0.0, dot(inward, u_light_dir));
  float shine = u_light * pow(rim, 3.0) * (0.25 + 1.2 * facing + 0.4 * away);
  colour = colour + (vec3(g.a) - colour) * clamp(shine, 0.0, 1.0) + vec3(0.05 * u_light) * g.a;
  float alpha = max(g.a, clamp(shine, 0.0, 1.0));
  gl_FragColor = vec4(colour, alpha) * cover;
}`;

export interface GlassInputs {
  back: Pixels;
  mask: Pixels;
  soft: Pixels;
}

/** Light from `angle` degrees, as a direction on the screen (y down): -45° is from the top left. */
export function lightDirection(angle: number): [number, number] {
  const r = (angle * Math.PI) / 180;
  return [Math.cos(r), Math.sin(r)];
}

/** The glass effect on the CPU, the same arithmetic as `GLASS_SHADER`. All inputs the same size; `depth` in pixels. */
export function glassPixels(inputs: GlassInputs, effect: Pick<GlassEffect, 'refraction' | 'dispersion' | 'lightIntensity' | 'lightAngle'>, depth: number): Pixels {
  const { back, mask, soft } = inputs;
  const { width, height } = back;
  const out: Pixels = { data: new Uint8ClampedArray(back.data.length), width, height };
  const alphaAt = (src: Pixels, x: number, y: number): number => {
    const xi = Math.min(width - 1, Math.max(0, Math.round(x)));
    const yi = Math.min(height - 1, Math.max(0, Math.round(y)));
    return (src.data[(yi * width + xi) * 4 + 3] as number) / 255;
  };
  const [lx, ly] = lightDirection(effect.lightAngle);
  const step = Math.max(1, depth * 0.08);
  const split = effect.dispersion * 0.35;
  const c = [0, 0, 0, 0];
  const clampRead = (x: number, y: number): void => read(back, Math.min(width - 1, Math.max(0, x)), Math.min(height - 1, Math.max(0, y)), c);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const cover = (mask.data[i + 3] as number) / 255;
      if (cover <= 0) continue;
      const s = alphaAt(soft, x, y);
      const sx = alphaAt(soft, x + step, y) - alphaAt(soft, x - step, y);
      const sy = alphaAt(soft, x, y + step) - alphaAt(soft, x, y - step);
      const len = Math.hypot(sx, sy);
      const ix = len > 0.0001 ? sx / len : 0;
      const iy = len > 0.0001 ? sy / len : 0;
      const rim = Math.min(1, Math.max(0, (1 - s) * 2));
      const bend = Math.pow(rim, 1.5) * effect.refraction * depth * 1.5;
      const bx = -ix * bend;
      const by = -iy * bend;
      clampRead(x + bx * (1 + split), y + by * (1 + split));
      const r = c[0] as number;
      clampRead(x + bx * (1 - split), y + by * (1 - split));
      const b = c[2] as number;
      clampRead(x + bx, y + by);
      const g = c[1] as number;
      const a = c[3] as number;
      const facing = Math.max(0, -ix * lx - iy * ly);
      const away = Math.max(0, ix * lx + iy * ly);
      const shine = Math.min(1, Math.max(0, effect.lightIntensity * Math.pow(rim, 3) * (0.25 + 1.2 * facing + 0.4 * away)));
      const lift = 0.05 * effect.lightIntensity * a * 255;
      const alpha = Math.max(a, shine);
      write(out, i, (r + (a * 255 - r) * shine + lift) * cover, (g + (a * 255 - g) * shine + lift) * cover, (b + (a * 255 - b) * shine + lift) * cover, alpha * cover);
    }
  }
  return out;
}
