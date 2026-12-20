/**
 * A small WebGL runner for the renderer: it draws one fragment shader over a
 * rectangle of pixels, with up to four canvases as its inputs, on the GPU.
 * Shader fills, glass and texture use it. The canvas 2D renderer stays in
 * charge of everything else; what this draws is placed with `drawImage`.
 *
 * The output canvas is shared: whoever calls `runShader` draws the result
 * somewhere at once, before the next call. Where WebGL is not available (an
 * old browser, a test) `runShader` returns null and callers fall back to
 * drawing on the CPU.
 *
 * Shaders are GLSL ES 1.00, whose loops must have a fixed bound, so a shader
 * from a shared file cannot loop for ever; a GPU that is kept busy too long is
 * reset by the browser, and the canvas is made again on the next call.
 */

export type GpuSource = HTMLCanvasElement | OffscreenCanvas;

/** An input: a canvas, of which the part at `origin` (in its own pixels) lines up with the output's top-left corner. */
export interface GpuInput {
  name: string;
  source: GpuSource;
  origin?: { x: number; y: number };
  /**
   * The part of the source the shader reads, in its pixels. Only that part is
   * sent to the GPU, which matters when the source is a whole-screen canvas
   * and the effect covers a corner of it.
   */
  crop?: { x: number; y: number; w: number; h: number };
}

export type GpuUniform = number | readonly number[];

/** Declared for every shader: the output's size in pixels, and helpers to read an input at an output pixel. */
const HEADER = `precision highp float;
uniform vec2 u_size;
vec2 pixel() { return vec2(gl_FragCoord.x, u_size.y - gl_FragCoord.y); }
`;

const VERTEX = `attribute vec2 a_pos;
varying vec2 v_uv;
void main() {
  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5);
  gl_Position = vec4(a_pos, 0.0, 1.0);
}`;

interface Gpu {
  canvas: GpuSource;
  gl: WebGLRenderingContext;
  buffer: WebGLBuffer;
  programs: Map<string, { program: WebGLProgram; uniforms: Map<string, WebGLUniformLocation | null> } | { error: string }>;
  textures: WebGLTexture[];
  /** A canvas per input for the cropped part of its source. */
  staging: GpuSource[];
}

let gpu: Gpu | null | undefined;
/** For tests and for a browser that should not use the GPU. */
let disabled = false;

export function setGpuEnabled(enabled: boolean): void {
  disabled = !enabled;
}

/** A canvas of the given size: an offscreen one where the browser has them. Null outside a browser. */
export function makeCanvas(width: number, height: number): GpuSource | null {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    return canvas;
  }
  return null;
}

function context(): Gpu | null {
  if (disabled) return null;
  if (gpu && !gpu.gl.isContextLost()) return gpu;
  gpu = null;
  const canvas = makeCanvas(1, 1);
  if (!canvas) return null;
  let gl: WebGLRenderingContext | null = null;
  try {
    gl = canvas.getContext('webgl', { premultipliedAlpha: true, preserveDrawingBuffer: true, antialias: false }) as WebGLRenderingContext | null;
  } catch {
    gl = null;
  }
  if (!gl) return null;
  const buffer = gl.createBuffer();
  if (!buffer) return null;
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
  gpu = { canvas, gl, buffer, programs: new Map(), textures: [], staging: [] };
  return gpu;
}

/** Whether shaders can run here. */
export function gpuAvailable(): boolean {
  return context() !== null;
}

function compile(g: Gpu, fragment: string): { program: WebGLProgram; uniforms: Map<string, WebGLUniformLocation | null> } | { error: string } {
  const cached = g.programs.get(fragment);
  if (cached) return cached;
  const { gl } = g;
  const shader = (type: number, source: string): WebGLShader | string => {
    const s = gl.createShader(type);
    if (!s) return 'The GPU could not make a shader.';
    gl.shaderSource(s, source);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(s) ?? 'The shader could not be compiled.';
      gl.deleteShader(s);
      return log.trim();
    }
    return s;
  };
  const vs = shader(gl.VERTEX_SHADER, VERTEX);
  const fs = shader(gl.FRAGMENT_SHADER, HEADER + fragment);
  let entry: { program: WebGLProgram; uniforms: Map<string, WebGLUniformLocation | null> } | { error: string };
  if (typeof vs === 'string' || typeof fs === 'string') {
    entry = { error: typeof fs === 'string' ? fs : (vs as string) };
  } else {
    const program = gl.createProgram();
    if (!program) entry = { error: 'The GPU could not make a program.' };
    else {
      gl.attachShader(program, vs);
      gl.attachShader(program, fs);
      gl.bindAttribLocation(program, 0, 'a_pos');
      gl.linkProgram(program);
      entry = gl.getProgramParameter(program, gl.LINK_STATUS) ? { program, uniforms: new Map() } : { error: (gl.getProgramInfoLog(program) ?? 'The shader could not be linked.').trim() };
    }
  }
  // Keep the cache small: custom shaders are edited a character at a time.
  if (g.programs.size > 48) {
    const first = g.programs.keys().next().value as string;
    g.programs.delete(first);
  }
  g.programs.set(fragment, entry);
  return entry;
}

/** Why a shader cannot run, or null when it compiles (or there is no GPU to say). */
export function shaderError(fragment: string): string | null {
  const g = context();
  if (!g) return null;
  const entry = compile(g, fragment);
  return 'error' in entry ? entry.error : null;
}

/**
 * Draws `fragment` over a `width` × `height` rectangle and returns the canvas
 * it is on, at its top-left, or null where it cannot run. Inputs are
 * `sampler2D`s of the same name, with `<name>_origin` and `<name>_size`
 * uniforms for finding a pixel in them: see `at()` in the effect shaders.
 */
export function runShader(fragment: string, width: number, height: number, inputs: readonly GpuInput[] = [], uniforms: Readonly<Record<string, GpuUniform>> = {}): GpuSource | null {
  const g = context();
  if (!g || width < 1 || height < 1) return null;
  const entry = compile(g, fragment);
  if ('error' in entry) return null;
  const { gl, canvas } = g;
  const w = Math.ceil(width);
  const h = Math.ceil(height);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  gl.viewport(0, 0, w, h);
  gl.useProgram(entry.program);
  const location = (name: string): WebGLUniformLocation | null => {
    if (!entry.uniforms.has(name)) entry.uniforms.set(name, gl.getUniformLocation(entry.program, name));
    return entry.uniforms.get(name) ?? null;
  };
  const set = (name: string, value: GpuUniform): void => {
    const at = location(name);
    if (!at) return;
    if (typeof value === 'number') gl.uniform1f(at, value);
    else if (value.length === 2) gl.uniform2f(at, value[0] as number, value[1] as number);
    else if (value.length === 3) gl.uniform3f(at, value[0] as number, value[1] as number, value[2] as number);
    else if (value.length === 4) gl.uniform4f(at, value[0] as number, value[1] as number, value[2] as number, value[3] as number);
    else gl.uniform1fv(at, value as number[]);
  };
  set('u_size', [w, h]);
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  inputs.forEach((input, unit) => {
    const sent = upload(g, unit, input);
    if (!sent) return;
    const at = location(input.name);
    if (at) gl.uniform1i(at, unit);
    set(`${input.name}_origin`, [sent.origin.x, sent.origin.y]);
    set(`${input.name}_size`, [sent.size.w, sent.size.h]);
  });
  for (const name in uniforms) set(name, uniforms[name] as GpuUniform);
  gl.bindBuffer(gl.ARRAY_BUFFER, g.buffer);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  gl.disable(gl.BLEND);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT);
  gl.drawArrays(gl.TRIANGLES, 0, 6);
  return canvas;
}

/** Sends an input to the GPU as the texture of a unit, only the part that is read: what it is and where that part starts in it. */
function upload(g: Gpu, unit: number, input: GpuInput): { texture: WebGLTexture; origin: { x: number; y: number }; size: { w: number; h: number } } | null {
  const { gl } = g;
  {
    let texture = g.textures[unit];
    if (!texture) {
      texture = gl.createTexture() as WebGLTexture;
      g.textures[unit] = texture;
    }
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    let source: GpuSource = input.source;
    let origin = input.origin ?? { x: 0, y: 0 };
    const crop = input.crop;
    if (crop && crop.w > 0 && crop.h > 0 && crop.w * crop.h < source.width * source.height * 0.7) {
      let stage: GpuSource | undefined = g.staging[unit];
      if (!stage || stage.width < crop.w || stage.height < crop.h) {
        stage = makeCanvas(Math.max(crop.w, stage?.width ?? 0), Math.max(crop.h, stage?.height ?? 0)) ?? undefined;
        if (stage) g.staging[unit] = stage;
      }
      const c = stage?.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null | undefined;
      if (stage && c) {
        c.globalCompositeOperation = 'copy';
        c.drawImage(source, crop.x, crop.y, crop.w, crop.h, 0, 0, crop.w, crop.h);
        c.globalCompositeOperation = 'source-over';
        source = stage;
        origin = { x: origin.x - crop.x, y: origin.y - crop.y };
      }
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return { texture, origin, size: { w: source.width, h: source.height } };
  }
}

// ---------------------------------------------------------------------------
// Blur on the GPU: the picture is halved in size until the blur is a few
// pixels wide, blurred across and down with a Gaussian there, and drawn back
// at full size. However wide the blur, it costs about the same.

const DOWN = `
uniform sampler2D u_src;
uniform vec2 u_src_origin;
uniform vec2 u_src_size;
uniform vec2 u_step;
void main() { gl_FragColor = texture2D(u_src, (u_src_origin + gl_FragCoord.xy * u_step) / u_src_size); }`;

const GAUSS = `
uniform sampler2D u_src;
uniform vec2 u_src_size;
uniform vec2 u_dir;
uniform float u_sigma;
void main() {
  vec2 p = gl_FragCoord.xy;
  float reach = ceil(u_sigma * 3.0);
  vec4 sum = vec4(0.0);
  float total = 0.0;
  for (int i = -32; i <= 32; i++) {
    float x = float(i);
    if (abs(x) > reach) continue;
    float w = exp(-x * x / (2.0 * u_sigma * u_sigma));
    sum += texture2D(u_src, (p + u_dir * x) / u_src_size) * w;
    total += w;
  }
  gl_FragColor = sum / total;
}`;

const UP = `
uniform sampler2D u_src;
uniform vec2 u_src_size;
uniform float u_factor;
uniform vec4 u_tint;
uniform float u_tinted;
void main() {
  vec4 c = texture2D(u_src, (pixel() / u_factor) / u_src_size);
  gl_FragColor = u_tinted > 0.5 ? u_tint * c.a : c;
}`;

interface Target {
  texture: WebGLTexture;
  fbo: WebGLFramebuffer;
  w: number;
  h: number;
}

const targets = new Map<string, Target>();

function targetOf(g: Gpu, name: string, w: number, h: number): Target | null {
  const key = `${name}:${w}x${h}`;
  const found = targets.get(key);
  if (found) return found;
  const { gl } = g;
  const texture = gl.createTexture();
  const fbo = gl.createFramebuffer();
  if (!texture || !fbo) return null;
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return null;
  }
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  // Targets come in few sizes: those of the levels of the blurs being drawn. Old sizes are let go.
  if (targets.size > 64) {
    for (const [k, t] of targets) {
      gl.deleteTexture(t.texture);
      gl.deleteFramebuffer(t.fbo);
      targets.delete(k);
      if (targets.size <= 32) break;
    }
  }
  const target = { texture, fbo, w, h };
  targets.set(key, target);
  return target;
}

/**
 * Lets go of what the GPU keeps between calls (blur targets, input textures,
 * the canvases inputs are cropped onto, the output's pixels), for when memory
 * is short. Compiled programs stay; everything else is made again when next needed.
 */
export function releaseGpuMemory(): void {
  const g = gpu;
  if (!g || g.gl.isContextLost()) {
    targets.clear();
    return;
  }
  const { gl } = g;
  for (const target of targets.values()) {
    gl.deleteTexture(target.texture);
    gl.deleteFramebuffer(target.fbo);
  }
  targets.clear();
  for (const texture of g.textures) if (texture) gl.deleteTexture(texture);
  g.textures = [];
  for (const stage of g.staging) {
    if (!stage) continue;
    stage.width = 1;
    stage.height = 1;
  }
  g.staging = [];
  g.canvas.width = 1;
  g.canvas.height = 1;
}

/** Roughly how many bytes the GPU's targets and staging canvases take. */
export function gpuBytes(): number {
  let bytes = 0;
  for (const target of targets.values()) bytes += target.w * target.h * 4;
  for (const stage of gpu?.staging ?? []) if (stage) bytes += stage.width * stage.height * 4;
  return bytes;
}

let blurEnabled = true;
/** For comparing, and for a machine where the GPU's blur is the slower: blurs go back to the canvas's own. */
export function setGpuBlurEnabled(enabled: boolean): void {
  blurEnabled = enabled;
}

/**
 * Blurs a part of a canvas on the GPU with a Gaussian of standard deviation
 * `sigma` pixels (the radius CSS's blur() takes), and returns the canvas the
 * result is on, at its top-left, `width` × `height`: draw it at once. With
 * `tint`, the result is the tint where the picture was, as strongly as it was
 * there: a shadow (premultiplied: [r·a, g·a, b·a, a]). Null where there is no
 * GPU, or the blur is too small to be worth it.
 */
export function gpuBlur(input: Omit<GpuInput, 'name'>, width: number, height: number, sigma: number, tint?: readonly [number, number, number, number]): GpuSource | null {
  if (!blurEnabled || sigma < 1.5) return null;
  const g = context();
  if (!g || width < 1 || height < 1) return null;
  const down = compile(g, DOWN);
  const gauss = compile(g, GAUSS);
  const up = compile(g, UP);
  if ('error' in down || 'error' in gauss || 'error' in up) return null;
  const { gl, canvas } = g;
  const w = Math.ceil(width);
  const h = Math.ceil(height);
  // Halvings: the blur is done where it is 2 to 4 pixels wide.
  const halvings = Math.max(0, Math.min(6, Math.floor(Math.log2(sigma / 2))));
  const factor = 2 ** halvings;
  const uniform = (program: { program: WebGLProgram; uniforms: Map<string, WebGLUniformLocation | null> }, name: string): WebGLUniformLocation | null => {
    if (!program.uniforms.has(name)) program.uniforms.set(name, gl.getUniformLocation(program.program, name));
    return program.uniforms.get(name) ?? null;
  };
  const draw = (target: Target | null, tw: number, th: number): void => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null);
    gl.viewport(0, 0, tw, th);
    gl.bindBuffer(gl.ARRAY_BUFFER, g.buffer);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.disable(gl.BLEND);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
  };
  const bindSource = (texture: WebGLTexture): void => {
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
  };

  // The picture, sent to the GPU (only the part that is read).
  const uploaded = upload(g, 0, { name: 'u_src', ...input });
  if (!uploaded) return null;
  let source = { texture: uploaded.texture, w: uploaded.size.w, h: uploaded.size.h, origin: uploaded.origin };
  // Halve it, level by level; the first level reads the picture where the part starts.
  let lw = w;
  let lh = h;
  const levelSize = (n: number, by: number): number => Math.max(1, Math.ceil(n / by));
  if (halvings === 0) {
    const t = targetOf(g, 'l0', w, h);
    if (!t) return null;
    gl.useProgram(down.program);
    bindSource(source.texture);
    gl.uniform1i(uniform(down, 'u_src'), 0);
    gl.uniform2f(uniform(down, 'u_src_origin'), source.origin.x, source.origin.y);
    gl.uniform2f(uniform(down, 'u_src_size'), source.w, source.h);
    gl.uniform2f(uniform(down, 'u_step'), 1, 1);
    gl.uniform2f(uniform(down, 'u_size'), w, h);
    draw(t, w, h);
    source = { texture: t.texture, w, h, origin: { x: 0, y: 0 } };
  }
  for (let k = 1; k <= halvings; k++) {
    const nw = levelSize(w, 2 ** k);
    const nh = levelSize(h, 2 ** k);
    const t = targetOf(g, `l${k}`, nw, nh);
    if (!t) return null;
    gl.useProgram(down.program);
    bindSource(source.texture);
    gl.uniform1i(uniform(down, 'u_src'), 0);
    gl.uniform2f(uniform(down, 'u_src_origin'), source.origin.x, source.origin.y);
    gl.uniform2f(uniform(down, 'u_src_size'), source.w, source.h);
    gl.uniform2f(uniform(down, 'u_step'), 2, 2);
    gl.uniform2f(uniform(down, 'u_size'), nw, nh);
    draw(t, nw, nh);
    source = { texture: t.texture, w: nw, h: nh, origin: { x: 0, y: 0 } };
    lw = nw;
    lh = nh;
  }
  // Across, then down.
  const small = sigma / factor;
  const across = targetOf(g, `a${halvings}`, lw, lh);
  const downward = targetOf(g, `b${halvings}`, lw, lh);
  if (!across || !downward) return null;
  gl.useProgram(gauss.program);
  gl.uniform1i(uniform(gauss, 'u_src'), 0);
  gl.uniform2f(uniform(gauss, 'u_src_size'), lw, lh);
  gl.uniform1f(uniform(gauss, 'u_sigma'), small);
  gl.uniform2f(uniform(gauss, 'u_size'), lw, lh);
  bindSource(source.texture);
  gl.uniform2f(uniform(gauss, 'u_dir'), 1, 0);
  draw(across, lw, lh);
  bindSource(across.texture);
  gl.uniform2f(uniform(gauss, 'u_dir'), 0, 1);
  draw(downward, lw, lh);
  // Back to full size, onto the canvas.
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  gl.useProgram(up.program);
  bindSource(downward.texture);
  gl.uniform1i(uniform(up, 'u_src'), 0);
  gl.uniform2f(uniform(up, 'u_src_size'), lw, lh);
  gl.uniform1f(uniform(up, 'u_factor'), factor);
  gl.uniform2f(uniform(up, 'u_size'), w, h);
  gl.uniform1f(uniform(up, 'u_tinted'), tint ? 1 : 0);
  if (tint) gl.uniform4f(uniform(up, 'u_tint'), tint[0], tint[1], tint[2], tint[3]);
  draw(null, w, h);
  return canvas;
}

/** A repeatable random number from 0 to 1 for a pair of whole numbers: the same in GLSL (`hash`) and here. */
export function hash2(x: number, y: number, seed = 0): number {
  // Integer mixing, so neighbours are unrelated and nothing repeats over the sizes a design has.
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 2246822519)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
