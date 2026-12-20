/**
 * Shader fills: the built-in shaders, the declarations a custom shader gets,
 * and pictures of a shader fill at a size, kept for reuse.
 */
import type { RGB, ShaderPaint, ShaderPreset } from '../../core';
import { renderBudget } from '../perf/budget';
import { makeCanvas, runShader, shaderError, type GpuSource } from './gpu';

/**
 * What every shader fill can use, besides `u_size` and `pixel()` (the pixel,
 * from the top left): its colours, how many there are, its scale, its seed and
 * the time in seconds, and `uv()` (0 to 1 across the fill), `ramp(t)` (the
 * colours in order along t from 0 to 1), `hash(p)` and `noise(p)`.
 */
export const SHADER_PRELUDE = `uniform float u_time;
uniform float u_scale;
uniform float u_seed;
uniform vec3 u_c0;
uniform vec3 u_c1;
uniform vec3 u_c2;
uniform vec3 u_c3;
uniform float u_count;
vec2 uv() { return pixel() / u_size; }
vec3 ramp(float t) {
  t = clamp(t, 0.0, 1.0) * (u_count - 1.0);
  if (t < 1.0) return mix(u_c0, u_c1, t);
  if (t < 2.0) return mix(u_c1, u_c2, t - 1.0);
  return mix(u_c2, u_c3, t - 2.0);
}
float hash(vec2 p) { return fract(sin(dot(p + u_seed * 0.1234, vec2(12.9898, 78.233))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
`;

/** The built-in shaders, each the body of a GLSL program after the prelude. */
export const PRESET_SHADERS: Record<Exclude<ShaderPreset, 'CUSTOM'>, string> = {
  // Soft blobs of each colour drifting round, blended by closeness, with the space gently warped.
  MESH_GRADIENT: `void main() {
  vec2 p = uv();
  float aspect = u_size.x / u_size.y;
  p.x *= aspect;
  float t = u_time * 0.15;
  p += 0.12 / u_scale * vec2(noise(p * 2.0 / u_scale + t + u_seed), noise(p * 2.0 / u_scale - t + 3.1 + u_seed)) - 0.06 / u_scale;
  vec3 colour = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    if (float(i) >= u_count) break;
    float k = float(i);
    vec2 centre = vec2(hash(vec2(k, 1.0)) * aspect, hash(vec2(k, 2.0)));
    centre += 0.18 * vec2(sin(t * (1.0 + k * 0.3) + k * 1.7), cos(t * (0.8 + k * 0.2) + k * 2.3));
    float w = 1.0 / pow(distance(p, centre) + 0.08 * u_scale, 2.4);
    vec3 c = i == 0 ? u_c0 : i == 1 ? u_c1 : i == 2 ? u_c2 : u_c3;
    colour += c * w;
    total += w;
  }
  gl_FragColor = vec4(colour / total, 1.0);
}`,
  // A gradient across the fill, with film grain over it.
  GRAIN_GRADIENT: `void main() {
  vec2 p = uv();
  float t = (p.x + p.y) * 0.5 + 0.08 * sin(u_time * 0.5 + p.x * 3.0 / u_scale);
  t += 0.1 * (noise(p * 3.0 / u_scale + u_seed) - 0.5);
  vec3 colour = ramp(t);
  float grain = hash(pixel() + fract(u_time) * 100.0) - 0.5;
  gl_FragColor = vec4(colour + grain * 0.12, 1.0);
}`,
  // Bands of colour rolling across, as on water.
  WAVES: `void main() {
  vec2 p = uv() * vec2(u_size.x / u_size.y, 1.0) / u_scale;
  float t = u_time * 0.6;
  float v = 0.0;
  v += sin(p.x * 6.0 + t + sin(p.y * 3.0 + t * 0.7 + u_seed) * 1.5);
  v += 0.6 * sin(p.y * 9.0 - t * 1.2 + sin(p.x * 4.0 + u_seed) * 2.0);
  v += 0.4 * sin((p.x + p.y) * 12.0 + t * 0.8);
  gl_FragColor = vec4(ramp(v / 4.0 + 0.5), 1.0);
}`,
  // Clouds: layered noise through the colours.
  NOISE: `void main() {
  vec2 p = uv() * vec2(u_size.x / u_size.y, 1.0) * 4.0 / u_scale + u_seed;
  float t = u_time * 0.2;
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p + t);
    p = p * 2.03 + vec2(1.7, 9.2);
    a *= 0.5;
  }
  gl_FragColor = vec4(ramp(v * 1.1 - 0.05), 1.0);
}`,
  // The old plasma: sines in every direction, through the colours.
  PLASMA: `void main() {
  vec2 p = (uv() - 0.5) * vec2(u_size.x / u_size.y, 1.0) * 8.0 / u_scale;
  float t = u_time;
  float v = sin(p.x + t) + sin((p.y + t) * 0.5) + sin((p.x + p.y + t) * 0.5);
  vec2 c = p + vec2(sin(t / 3.0 + u_seed), cos(t / 2.0)) * 3.0;
  v += sin(sqrt(dot(c, c) + 1.0) + t);
  gl_FragColor = vec4(ramp(sin(v * 3.14159 * 0.5) * 0.5 + 0.5), 1.0);
}`,
};

/** What a new custom shader starts as: the mesh gradient, to change. */
export const CUSTOM_SHADER_TEMPLATE = `// Set gl_FragColor for each pixel. You have uv() (0 to 1 across the fill),
// pixel(), u_size, u_time (seconds), u_scale, u_seed, the colours u_c0 to u_c3
// (u_count of them), ramp(t), hash(p) and noise(p).
void main() {
  vec2 p = uv();
  float v = noise(p * 6.0 / u_scale + u_time * 0.3);
  gl_FragColor = vec4(ramp(v), 1.0);
}
`;

/** The whole fragment shader a fill runs. */
export function shaderProgram(paint: Pick<ShaderPaint, 'preset' | 'code'>): string {
  const body = paint.preset === 'CUSTOM' ? paint.code || CUSTOM_SHADER_TEMPLATE : PRESET_SHADERS[paint.preset];
  return SHADER_PRELUDE + body;
}

/** Why a custom shader does not run, or null. */
export function shaderFillError(paint: Pick<ShaderPaint, 'preset' | 'code'>): string | null {
  return paint.preset === 'CUSTOM' ? shaderError(shaderProgram(paint)) : null;
}

const colourOf = (colors: readonly RGB[], index: number): [number, number, number] => {
  const c = colors[Math.min(index, colors.length - 1)] ?? { r: 0, g: 0, b: 0 };
  return [c.r, c.g, c.b];
};

const pictures = new Map<string, GpuSource>();

/**
 * A picture of a shader fill `width` × `height` pixels at `time` seconds,
 * kept for the next frame that asks for the same. Where there is no GPU, or a
 * custom shader does not compile, its colours are drawn as a gradient instead.
 */
export function shaderPicture(paint: ShaderPaint, width: number, height: number, time: number): GpuSource | null {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const key = `${paint.preset}|${paint.preset === 'CUSTOM' ? paint.code : ''}|${JSON.stringify(paint.colors)}|${paint.scale}|${paint.seed}|${time}|${w}x${h}`;
  const cached = pictures.get(key);
  if (cached) {
    pictures.delete(key);
    pictures.set(key, cached);
    return cached;
  }
  const canvas = makeCanvas(w, h);
  const c = canvas?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
  if (!canvas || !c) return null;
  const colors = paint.colors;
  const drawn = runShader(shaderProgram(paint), w, h, [], {
    u_time: time,
    u_scale: Math.max(0.05, paint.scale),
    u_seed: paint.seed,
    u_c0: colourOf(colors, 0),
    u_c1: colourOf(colors, 1),
    u_c2: colourOf(colors, 2),
    u_c3: colourOf(colors, 3),
    u_count: Math.max(2, Math.min(4, colors.length)),
  });
  if (drawn) c.drawImage(drawn, 0, 0);
  else {
    const gradient = c.createLinearGradient(0, 0, w, h);
    colors.forEach((color, i) => gradient.addColorStop(i / Math.max(1, colors.length - 1), `rgb(${Math.round(color.r * 255)}, ${Math.round(color.g * 255)}, ${Math.round(color.b * 255)})`));
    c.fillStyle = gradient;
    c.fillRect(0, 0, w, h);
  }
  pictures.set(key, canvas);
  trimShaderPictures();
  return canvas;
}

/**
 * Lets go of the pictures used longest ago beyond the budget: a few dozen
 * normally, enough for the fills on screen; fewer when memory is short.
 */
export function trimShaderPictures(): void {
  const most = Math.max(1, renderBudget().shaderPictures);
  while (pictures.size > most) pictures.delete(pictures.keys().next().value as string);
}

/** Roughly how many bytes the kept shader pictures take. */
export function shaderPictureBytes(): number {
  let bytes = 0;
  for (const picture of pictures.values()) bytes += picture.width * picture.height * 4;
  return bytes;
}

/** The moment a shader fill shows: where it stands still, or, while playing, `clock` seconds in at its speed. */
export function shaderTime(paint: ShaderPaint, clock: number | undefined): number {
  if (!paint.animated || clock === undefined) return paint.time;
  // Rounded to frames, so a picture made for this frame can be found again.
  return Math.round((paint.time + clock * paint.speed) * 60) / 60;
}
