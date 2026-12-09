import { describe, expect, it } from 'vitest';
import {
  addLayer,
  blurEffect,
  createDocument,
  CURRENT_SCHEMA_VERSION,
  getPages,
  glassEffect,
  gradientPaint,
  migrateFile,
  noiseEffect,
  patternPaint,
  progressiveBlur,
  repairNode,
  shaderPaint,
  solidPaint,
  textureEffect,
  type BlurEffect,
  type Document,
  type LayerNode,
  type NodeId,
} from './core';
import { cssFor } from './core/dev/code';
import { inspectLayer } from './core/dev/inspect';
import { displacementPixels, glassPixels, grainGrid, MAX_GRAINS, noisePixels, seedOf, texturePixels, type Pixels } from './engine/render/effects';
import { hash2 } from './engine/render/gpu';
import { getRenderBounds, hasAnimatedFills } from './engine/render/scene';
import { PRESET_SHADERS, shaderProgram, shaderTime, CUSTOM_SHADER_TEMPLATE } from './engine/render/shaders';
import { convertEffect } from './ui/panels/EffectsSection';
import { convertPaint } from './ui/panels/PaintList';
import { patternSources } from './ui/panels/ProceduralPaintFields';

function setup(): { doc: Document; pageId: NodeId } {
  const doc = createDocument('Effects');
  return { doc, pageId: (getPages(doc)[0] as { id: NodeId }).id };
}

function repaired(raw: Record<string, unknown>): LayerNode {
  const { doc, pageId } = setup();
  const rect = addLayer(doc, 'RECTANGLE', pageId, { x: 0, y: 0 });
  return repairNode(rect.id, { ...rect.doc.nodes[rect.id], ...raw }) as LayerNode;
}

/** Pixels of one colour, unpremultiplied, as a canvas gives them. */
function flat(width: number, height: number, rgba: [number, number, number, number]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set(rgba, i);
  return { data, width, height };
}

describe('schema 28: new effects and paints', () => {
  it('is the current version', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(28);
  });

  it('keeps valid new effects and fills in missing or out-of-range values', () => {
    const node = repaired({
      effects: [
        { type: 'LAYER_BLUR', radius: 8, blurType: 'PROGRESSIVE', startRadius: 2, startOffset: { x: 0, y: 0.5 }, endOffset: { x: 1, y: 0.5 }, visible: true },
        { type: 'NOISE', noiseType: 'DUOTONE', density: 7, noiseSize: -3, color: { r: 1, g: 0, b: 0 } },
        { type: 'TEXTURE', radius: 5 },
        { type: 'GLASS', depth: 0, refraction: 2, dispersion: 0.4, lightAngle: 30, radius: 6 },
        { type: 'GLASS', depth: 50 },
        { type: 'SPARKLE' },
      ],
    });
    expect(node.effects.map((effect) => effect.type)).toEqual(['LAYER_BLUR', 'NOISE', 'TEXTURE', 'GLASS']);
    const [blur, noise, texture, glass] = node.effects;
    expect(blur).toMatchObject({ blurType: 'PROGRESSIVE', startRadius: 2, radius: 8, startOffset: { x: 0, y: 0.5 }, endOffset: { x: 1, y: 0.5 } });
    expect(noise).toMatchObject({ noiseType: 'DUOTONE', density: 1, noiseSize: 0.1, color: { r: 1, g: 0, b: 0 }, blendMode: 'NORMAL' });
    expect(texture).toMatchObject({ radius: 5, noiseSize: 2, clipToShape: true });
    // Depth is at least 1, refraction at most 1, and only the first pane of glass is kept.
    expect(glass).toMatchObject({ depth: 1, refraction: 1, dispersion: 0.4, lightAngle: 30, radius: 6 });
  });

  it('gives an old-style blur the even kind', () => {
    const node = repaired({ effects: [{ type: 'BACKGROUND_BLUR', radius: 4, visible: true }] });
    expect(node.effects[0]).toEqual(blurEffect('BACKGROUND_BLUR', 4));
  });

  it('keeps pattern and shader fills, and drops a pattern without a source', () => {
    const node = repaired({
      fills: [
        { type: 'PATTERN', sourceNodeId: 'abc', tileType: 'VERTICAL_HEXAGONAL', scalingFactor: 0, spacing: { x: 4 } },
        { type: 'PATTERN', tileType: 'RECTANGULAR' },
        { type: 'SHADER', preset: 'WAVES', colors: [{ r: 1, g: 0, b: 0 }], scale: 99, code: 'x'.repeat(30000), animated: true },
        { type: 'SHADER', preset: 'NOT_A_SHADER' },
      ],
    });
    expect(node.fills.map((paint) => paint.type)).toEqual(['PATTERN', 'SHADER', 'SHADER']);
    expect(node.fills[0]).toMatchObject({ sourceNodeId: 'abc', tileType: 'VERTICAL_HEXAGONAL', scalingFactor: 0.01, spacing: { x: 4, y: 0 }, horizontalAlignment: 'START' });
    const shader = node.fills[1];
    if (shader?.type !== 'SHADER') throw new Error('expected a shader');
    // A shader has two to four colours; a scale and the code are kept in bounds.
    expect(shader.colors).toHaveLength(2);
    expect(shader.scale).toBe(20);
    expect(shader.code).toHaveLength(20000);
    expect(shader.animated).toBe(true);
    expect(node.fills[2]).toMatchObject({ preset: 'MESH_GRADIENT' });
  });

  it('migrates version 27 blurs on layers and in effect styles', () => {
    const { doc, pageId } = setup();
    const rect = addLayer(doc, 'RECTANGLE', pageId, {});
    const old = {
      format: 'evora',
      schemaVersion: 27,
      meta: {},
      document: {
        ...rect.doc,
        nodes: { ...rect.doc.nodes, [rect.id]: { ...rect.doc.nodes[rect.id], effects: [{ type: 'LAYER_BLUR', radius: 3, visible: true }] } },
        styles: { s1: { id: 's1', type: 'EFFECT', name: 'Soft', effects: [{ type: 'BACKGROUND_BLUR', radius: 9, visible: true }] } },
      },
    };
    const migrated = migrateFile(old) as { schemaVersion: number; document: { nodes: Record<string, { effects: BlurEffect[] }>; styles: Record<string, { effects: BlurEffect[] }> } };
    expect(migrated.schemaVersion).toBe(28);
    expect(migrated.document.nodes[rect.id]?.effects[0]).toMatchObject({ type: 'LAYER_BLUR', radius: 3, blurType: 'NORMAL', startRadius: 0 });
    expect(migrated.document.styles.s1?.effects[0]).toMatchObject({ type: 'BACKGROUND_BLUR', radius: 9, blurType: 'NORMAL' });
  });
});

describe('grain', () => {
  it('lines grains up with the layer and makes them coarser past the limit', () => {
    const grid = grainGrid(3.5, -2, 10, 10, 2);
    expect(grid).toEqual({ x: 2, y: -2, columns: 6, rows: 5, size: 2 });
    const huge = grainGrid(0, 0, 100000, 100000, 1);
    expect(huge.columns * huge.rows).toBeLessThanOrEqual(MAX_GRAINS);
    expect(huge.size).toBeGreaterThan(1);
  });

  it('inks about the share of grains its density asks for, the same every time', () => {
    const grid = grainGrid(0, 0, 200, 200, 1);
    const effect = { ...noiseEffect(), density: 0.3 };
    const a = noisePixels(effect, grid, 7);
    const b = noisePixels(effect, grid, 7);
    expect(a.data).toEqual(b.data);
    let inked = 0;
    for (let i = 3; i < a.data.length; i += 4) if ((a.data[i] as number) > 0) inked++;
    expect(inked / (a.width * a.height)).toBeCloseTo(0.3, 1);
    // Another seed, another grain.
    expect(noisePixels(effect, grid, 8).data).not.toEqual(a.data);
  });

  it('gives duotone noise the second colour where the first is not, and multitone its own colours', () => {
    const grid = grainGrid(0, 0, 50, 50, 1);
    const duo = noisePixels({ ...noiseEffect(), noiseType: 'DUOTONE', density: 0.5, secondaryColor: { r: 1, g: 1, b: 1 }, secondaryOpacity: 1 }, grid, 1);
    for (let i = 0; i < duo.data.length; i += 4) expect(duo.data[i + 3]).toBeGreaterThan(0);
    const multi = noisePixels({ ...noiseEffect(), noiseType: 'MULTITONE', density: 1, opacity: 1 }, grid, 1);
    const colours = new Set<string>();
    for (let i = 0; i < multi.data.length; i += 4) colours.add(`${multi.data[i]},${multi.data[i + 1]},${multi.data[i + 2]}`);
    expect(colours.size).toBeGreaterThan(50);
  });

  it('moves each grain no further than one unit in any direction', () => {
    const grid = grainGrid(0, 0, 40, 40, 1);
    const field = displacementPixels(grid, 3);
    for (let i = 0; i < field.data.length; i += 4) {
      const dx = ((field.data[i] as number) / 255) * 2 - 1;
      const dy = ((field.data[i + 1] as number) / 255) * 2 - 1;
      expect(Math.hypot(dx, dy)).toBeLessThanOrEqual(1.02);
      expect(field.data[i + 3]).toBe(255);
    }
  });

  it('seeds by layer and hashes evenly', () => {
    expect(seedOf('a')).not.toBe(seedOf('b'));
    let sum = 0;
    for (let i = 0; i < 10000; i++) sum += hash2(i, i * 7, 1);
    expect(sum / 10000).toBeCloseTo(0.5, 1);
  });
});

describe('texture and glass on the CPU', () => {
  it('leaves a picture as it is when nothing moves, and moves it when the grain says so', () => {
    const src = flat(4, 4, [200, 100, 50, 255]);
    const still = flat(4, 4, [128, 128, 128, 255]);
    expect(texturePixels(src, still, 3, false).data).toEqual(src.data);
    // Every grain says "one radius to the right": the last column reads past the edge and is clear.
    const right = flat(4, 4, [255, 128, 128, 255]);
    const moved = texturePixels(src, right, 1, false);
    expect(moved.data[3]).toBe(255);
    expect(moved.data[(0 * 4 + 2) * 4 + 3]).toBe(255);
    expect(moved.data[(0 * 4 + 3) * 4 + 3]).toBe(0);
  });

  it('keeps a clipped texture inside what was painted', () => {
    const src = flat(4, 1, [10, 20, 30, 255]);
    src.data[3 * 4 + 3] = 0;
    const left = flat(4, 1, [0, 128, 128, 255]);
    const clipped = texturePixels(src, left, 1, true);
    expect(clipped.data[3 * 4 + 3]).toBe(0);
    const free = texturePixels(src, left, 1, false);
    expect(free.data[3 * 4 + 3]).toBe(255);
  });

  it('shows what is behind, unchanged, deep inside clear glass, and nothing outside the layer', () => {
    const back = flat(9, 9, [40, 80, 160, 255]);
    const mask = flat(9, 9, [0, 0, 0, 255]);
    for (let x = 0; x < 9; x++) mask.data[x * 4 + 3] = 0;
    const soft = flat(9, 9, [0, 0, 0, 255]);
    const out = glassPixels({ back, mask, soft }, { refraction: 1, dispersion: 0.5, lightIntensity: 0, lightAngle: 0 }, 4);
    expect(out.data[3]).toBe(0);
    const middle = (4 * 9 + 4) * 4;
    expect([out.data[middle], out.data[middle + 1], out.data[middle + 2], out.data[middle + 3]]).toEqual([40, 80, 160, 255]);
  });

  it('lights the edge that faces the light', () => {
    const size = 21;
    const back = flat(size, size, [0, 0, 0, 255]);
    const mask = flat(size, size, [0, 0, 0, 255]);
    // The soft outline falls off towards the left edge only: the left is an edge, facing a light from the left.
    const soft = flat(size, size, [0, 0, 0, 255]);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) soft.data[(y * size + x) * 4 + 3] = Math.round(Math.min(1, 0.5 + x / 20) * 255);
    const lit = glassPixels({ back, mask, soft }, { refraction: 0, dispersion: 0, lightIntensity: 1, lightAngle: 180 }, 10);
    const dark = glassPixels({ back, mask, soft }, { refraction: 0, dispersion: 0, lightIntensity: 1, lightAngle: 0 }, 10);
    const at = (10 * size + 0) * 4;
    expect(lit.data[at] as number).toBeGreaterThan(dark.data[at] as number);
  });
});

describe('render bounds', () => {
  it('reach as far as a progressive blur at its stronger end, and an unclipped texture', () => {
    const { doc, pageId } = setup();
    const a = addLayer(doc, 'RECTANGLE', pageId, { x: 0, y: 0, width: 100, height: 100, effects: [{ ...progressiveBlur('LAYER_BLUR', 10), startRadius: 20 }] });
    expect(getRenderBounds(a.doc, a.id)).toEqual({ x: -60, y: -60, width: 220, height: 220 });
    const b = addLayer(a.doc, 'RECTANGLE', pageId, { x: 0, y: 0, width: 100, height: 100, effects: [{ ...textureEffect(), radius: 5, clipToShape: false }] });
    expect(getRenderBounds(b.doc, b.id)).toEqual({ x: -6, y: -6, width: 112, height: 112 });
    const c = addLayer(b.doc, 'RECTANGLE', pageId, { x: 0, y: 0, width: 100, height: 100, effects: [textureEffect(), noiseEffect(), glassEffect()] });
    expect(getRenderBounds(c.doc, c.id)).toEqual({ x: 0, y: 0, width: 100, height: 100 });
  });
});

describe('shader fills', () => {
  it('has a program for each built-in shader and a template for custom ones', () => {
    for (const preset of Object.keys(PRESET_SHADERS)) {
      const program = shaderProgram({ preset: preset as never, code: '' });
      expect(program).toContain('void main()');
      expect(program).toContain('uniform float u_time;');
    }
    expect(shaderProgram({ preset: 'CUSTOM', code: '' })).toContain(CUSTOM_SHADER_TEMPLATE);
    expect(shaderProgram({ preset: 'CUSTOM', code: 'void main() { gl_FragColor = vec4(1.0); }' })).toContain('vec4(1.0)');
  });

  it('stands still at its moment unless it plays', () => {
    const paint = { ...shaderPaint(), time: 2 };
    expect(shaderTime(paint, 10)).toBe(2);
    expect(shaderTime({ ...paint, animated: true, speed: 0.5 }, 10)).toBe(7);
    expect(shaderTime({ ...paint, animated: true }, undefined)).toBe(2);
  });

  it('tells a player whether anything plays', () => {
    const { doc, pageId } = setup();
    const still = addLayer(doc, 'RECTANGLE', pageId, { fills: [shaderPaint()] });
    expect(hasAnimatedFills(still.doc)).toBe(false);
    const playing = addLayer(still.doc, 'RECTANGLE', pageId, { fills: [{ ...shaderPaint(), animated: true }] });
    expect(hasAnimatedFills(playing.doc)).toBe(true);
  });
});

describe('panel conversions', () => {
  it('turns any effect into each new kind, keeping its strength where it can', () => {
    const blur = blurEffect('LAYER_BLUR', 12);
    expect(convertEffect(blur, 'GLASS')).toMatchObject({ type: 'GLASS', radius: 12 });
    expect(convertEffect(blur, 'NOISE')).toEqual(noiseEffect());
    expect(convertEffect({ ...glassEffect(), radius: 7, visible: false }, 'BACKGROUND_BLUR')).toEqual({ ...blurEffect('BACKGROUND_BLUR', 7), visible: false });
    expect(convertEffect(progressiveBlur('LAYER_BLUR', 9), 'BACKGROUND_BLUR')).toMatchObject({ type: 'BACKGROUND_BLUR', blurType: 'PROGRESSIVE', radius: 9 });
  });

  it('turns a gradient into a shader with its colours, and anything else into one with its own', () => {
    const solid = convertPaint(solidPaint({ r: 0, g: 0, b: 1 }, 0.5), 'SHADER');
    expect(solid).toEqual({ ...shaderPaint(), opacity: 0.5 });
    const gradient = convertPaint(gradientPaint('GRADIENT_LINEAR', { r: 1, g: 0, b: 0 }, { r: 0, g: 1, b: 0 }), 'SHADER');
    if (gradient.type !== 'SHADER') throw new Error('expected a shader');
    expect(gradient.colors).toEqual([{ r: 1, g: 0, b: 0 }, { r: 0, g: 1, b: 0 }]);
  });

  it('offers as pattern sources the layers of the page other than those being filled and what is in them', () => {
    const { doc, pageId } = setup();
    const frame = addLayer(doc, 'FRAME', pageId, { name: 'Card' });
    const inner = addLayer(frame.doc, 'ELLIPSE', frame.id, { name: 'Dot' });
    const star = addLayer(inner.doc, 'STAR', pageId, { name: 'Star' });
    expect(patternSources(star.doc, pageId, [frame.id]).map((s) => s.name.trim())).toEqual(['Star']);
    expect(patternSources(star.doc, pageId, [star.id]).map((s) => s.name.trim())).toEqual(['Card', 'Dot']);
  });
});

describe('handoff', () => {
  it('writes CSS for the new effects and fills', () => {
    const { doc, pageId } = setup();
    const source = addLayer(doc, 'STAR', pageId, { name: 'Star' });
    const a = addLayer(source.doc, 'RECTANGLE', pageId, {
      fills: [shaderPaint()],
      effects: [glassEffect(), { ...progressiveBlur('BACKGROUND_BLUR', 12) }],
    });
    const css = cssFor(a.doc, a.id);
    expect(css).toContain('linear-gradient(135deg');
    expect(css).toContain('backdrop-filter: blur(4px) saturate(1.4)');
    expect(css).toContain('mask-image: linear-gradient(180deg, transparent, #000)');
    const b = addLayer(a.doc, 'RECTANGLE', pageId, { fills: [patternPaint(source.id)] });
    expect(cssFor(b.doc, b.id)).toContain('url("Star.png")');
  });

  it('names the new effects in Inspect', () => {
    const { doc, pageId } = setup();
    const a = addLayer(doc, 'RECTANGLE', pageId, { effects: [glassEffect(), noiseEffect(), textureEffect(), progressiveBlur('LAYER_BLUR', 8)] });
    const sections = inspectLayer(a.doc, a.id);
    const effects = sections.find((section) => section.title === 'Effects');
    expect(effects?.rows.map((row) => row.label)).toEqual(['Glass', 'Noise', 'Texture', 'Layer blur (progressive)']);
  });
});
