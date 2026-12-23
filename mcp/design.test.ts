// The enhanced MCP tools: whole designs in one call, every property and
// operation reachable, pictures to check the result, and the live link to the
// running app.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDocument, EFFECT_TYPES, getChildIds, getPages, LAYER_TYPES, listCollections, listComponents, listVariables, parseFileText, repairDocument, serializeFile, toFile, type Document } from '../src/core';
import { startMcpBridge } from '../electron/mcpBridge';
import { AppLink } from './live.ts';
import { OPERATIONS } from './ops.ts';
import { INTERNAL_KEYS, layerDefaults, newContext, paintFrom, effectFrom, patchFrom, PAINT_TYPES } from './specs.ts';
import { createTools, Workspace, type Tool, type ToolResult } from './tools.ts';

// A 4 x 4 PNG, checked red and blue.
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAG0lEQVR4nGOwqfj//3+UzX8YzYDMAdEMBFUAAJAnKjGmrQdYAAAAAElFTkSuQmCC';

let root: string;
let tools: Tool[];
beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), 'evora-mcp-design-'));
  tools = createTools(new Workspace(root), new AppLink([path.join(root, 'no-app.json')]));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const textOf = (r: ToolResult) => (r.content.find((c) => c.type === 'text') as { text: string } | undefined)?.text ?? '';
async function call(name: string, args: Record<string, unknown> = {}, list = tools) {
  return list.find((t) => t.name === name)!.run(args);
}
async function json(name: string, args: Record<string, unknown> = {}, list = tools) {
  return JSON.parse(textOf(await call(name, args, list)));
}
const load = (file: string): Document => {
  const { file: parsed, repairs } = parseFileText(readFileSync(path.join(root, file), 'utf8'));
  expect(repairs).toEqual([]);
  return parsed.document;
};

describe('building whole designs', () => {
  it('builds a landing page, a component set with variants, tokens with modes and a prototype, and draws it', async () => {
    const { pages } = await json('create_file', { path: 'site.evora', name: 'Site' });
    const page = pages[0].id;

    const { added } = await json('add_layers', {
      path: 'site.evora',
      parentId: page,
      layers: [
        {
          type: 'FRAME', name: 'Landing', ref: 'landing', width: 1440, height: 900, heightSizing: 'HUG', fill: '#0B0B10',
          layout: { direction: 'VERTICAL', crossAlign: 'CENTER', padding: [24, 120, 96, 120], gap: 64 },
          children: [
            {
              type: 'FRAME', name: 'Nav', widthSizing: 'FILL', heightSizing: 'HUG', fill: 'none', layout: { direction: 'HORIZONTAL', gap: 'auto', crossAlign: 'CENTER' },
              children: [
                { type: 'TEXT', text: 'Lumen', fontSize: 22, fontWeight: 800, fill: 'white' },
                { type: 'VECTOR', name: 'Menu', width: 24, height: 24, path: 'M3 6 H21 M3 12 H21 M3 18 H21', fill: 'none', stroke: { color: '#FFFFFF', weight: 2, cap: 'ROUND' } },
              ],
            },
            {
              type: 'TEXT', name: 'Headline', text: 'Design at the speed of thought', width: 880, textAlign: 'center', fontSize: 72, fontWeight: 800, lineHeight: 80, letterSpacing: -2, fill: '#FFFFFF',
              textRanges: [{ match: 'speed of thought', color: '#9D85FF' }],
            },
            {
              type: 'FRAME', name: 'Primary button', ref: 'cta', cornerRadius: [12, 12, 12, 12], widthSizing: 'HUG', heightSizing: 'HUG', layout: { direction: 'HORIZONTAL', padding: [16, 28] },
              fill: { type: 'GRADIENT_LINEAR', colors: ['#7C5CFF', '#5C8CFF'], angle: 90 }, shadow: { y: 12, blur: 32, color: '#7C5CFF66' },
              children: [{ type: 'TEXT', text: 'Start free', fontSize: 16, fontWeight: 600, fill: '#FFFFFF' }],
            },
            {
              type: 'FRAME', name: 'Glass card', width: 400, height: 200, cornerRadius: 24, fill: '#FFFFFF1A',
              effects: [{ type: 'GLASS', radius: 12, refraction: 0.6, depth: 20 }, { type: 'NOISE', density: 0.4, opacity: 0.08 }, { type: 'BACKGROUND_BLUR', progressive: true, radius: 24 }],
              children: [{ type: 'RECTANGLE', name: 'Shader', width: 120, height: 80, fill: { type: 'SHADER', preset: 'mesh_gradient', colors: ['#7C5CFF', '#00C2FF', '#FF5CA8'] } }],
            },
            { type: 'RECTANGLE', name: 'Shot', width: 600, height: 300, cornerRadius: 20, image: { src: PNG, scaleMode: 'FILL' }, blendMode: 'normal', strokeAlign: 'OUTSIDE', stroke: '#FFFFFF1F' },
            { type: 'ELLIPSE', name: 'Ring', width: 80, height: 80, arcSweep: 270, arcRatio: 0.6, fill: '#34C759' },
            { type: 'STAR', name: 'Star', width: 40, height: 40, pointCount: 5, innerRadius: 0.4, fill: '#FFCC00' },
            { type: 'BOOLEAN_OPERATION', name: 'Cut', operation: 'SUBTRACT', children: [{ type: 'RECTANGLE', width: 60, height: 60, fill: '#FF3B30' }, { type: 'ELLIPSE', x: 20, y: 20, width: 30, height: 30 }] },
            { type: 'GROUP', name: 'Pair', children: [{ type: 'RECTANGLE', width: 20, height: 20 }, { type: 'RECTANGLE', x: 30, width: 20, height: 20 }] },
          ],
        },
        { type: 'FRAME', name: 'Pricing', ref: 'pricing', x: 1600, width: 1440, height: 900, fill: '#FFFFFF' },
      ],
    });
    const landing = added[0].id;
    const pricing = added[1].id;
    const cta = added[0].children[2].id;

    let doc = load('site.evora');
    expect(repairDocument(JSON.parse(JSON.stringify(doc))).repairs).toEqual([]);
    const headline = Object.values(doc.nodes).find((n) => n.name === 'Headline');
    expect(headline && 'styleRanges' in headline && headline.styleRanges[0]).toMatchObject({ start: 14, end: 30 });
    expect(Object.keys(doc.assets)).toHaveLength(1);
    expect(JSON.parse(readFileSync(path.join(root, 'site.evora'), 'utf8')).assetData).toBeTruthy();

    // A component set with variants and a text property, instances, tokens with two modes, an interaction.
    const { done } = await json('edit_design', {
      path: 'site.evora',
      operations: [
        { op: 'add', parent: page, layers: [
          { type: 'FRAME', name: 'State=Default', ref: 'b1', y: 1200, fill: '#7C5CFF', cornerRadius: 10, widthSizing: 'HUG', heightSizing: 'HUG', layout: { direction: 'HORIZONTAL', padding: [12, 20] }, children: [{ type: 'TEXT', ref: 'label', text: 'Button', fill: '#FFFFFF' }] },
          { type: 'FRAME', name: 'State=Hover', ref: 'b2', x: 200, y: 1200, fill: '#6A48F5', cornerRadius: 10, widthSizing: 'HUG', heightSizing: 'HUG', layout: { direction: 'HORIZONTAL', padding: [12, 20] }, children: [{ type: 'TEXT', text: 'Button', fill: '#FFFFFF' }] },
        ] },
        { op: 'create_component', ids: ['$b1'], as: 'c1' },
        { op: 'create_component', ids: ['$b2'], as: 'c2' },
        { op: 'create_component_set', ids: ['$c1', '$c2'], name: 'Button', as: 'set' },
        { op: 'add_component_property', component: '$set', type: 'TEXT', name: 'Label', bind: ['$label'] },
        { op: 'create_instance', component: '$c1', parent: pricing, x: 40, y: 40, variant: { State: 'Hover' }, props: { Label: 'Buy now' }, as: 'buy' },
        { op: 'create_collection', name: 'Colors', modes: ['Light', 'Dark'] },
        { op: 'create_variable', collection: 'Colors', type: 'COLOR', name: 'bg', values: { Light: '#FFFFFF', Dark: '#0B0B10' }, as: 'bg' },
        { op: 'bind_variable', ids: [pricing], property: 'fills', variable: '$bg' },
        { op: 'set_mode', id: pricing, collection: 'Colors', mode: 'Dark' },
        { op: 'create_style', from: '$c1', kind: 'fills', name: 'Brand/Primary' },
        { op: 'add_interaction', id: cta, trigger: { type: 'ON_CLICK' }, actions: [{ type: 'NAVIGATE', destination: pricing, transition: { type: 'SMART_ANIMATE', duration: 400, easing: 'EASE_OUT' } }] },
        { op: 'add_flow', frame: landing, name: 'Main' },
        { op: 'set_dev_status', ids: [landing], status: 'READY' },
        { op: 'annotate', id: cta, text: 'Opens pricing' },
      ],
    });
    expect(done).toHaveLength(15);

    doc = load('site.evora');
    expect(listComponents(doc)).toHaveLength(2);
    const collection = listCollections(doc)[0]!;
    expect(collection.modes.map((m) => m.name)).toEqual(['Light', 'Dark']);
    expect(listVariables(doc)[0]!.name).toBe('bg');
    const system = await json('get_design_system', { path: 'site.evora' });
    expect(system.components[0].props).toEqual([{ name: 'Label', type: 'TEXT' }]);
    expect(system.styles[0].name).toBe('Brand/Primary');

    // All or nothing: a failing operation changes nothing.
    const before = readFileSync(path.join(root, 'site.evora'), 'utf8');
    await expect(call('edit_design', { path: 'site.evora', operations: [{ op: 'add_page', name: 'X' }, { op: 'group', ids: ['nope'] }] })).rejects.toThrow(/operations\[1\] \(group\)/);
    expect(readFileSync(path.join(root, 'site.evora'), 'utf8')).toBe(before);

    // A picture to check the result.
    const picture = await call('render', { path: 'site.evora', id: landing });
    const image = picture.content.find((c) => c.type === 'image') as { data: string; mimeType: string };
    expect(image.mimeType).toBe('image/png');
    expect(Buffer.from(image.data, 'base64').subarray(1, 4).toString()).toBe('PNG');
    expect(textOf(picture)).toMatch(/Simplified here/);
    if (process.env.EVORA_SAVE_RENDER) (await import('node:fs')).writeFileSync(process.env.EVORA_SAVE_RENDER, Buffer.from(image.data, 'base64'));

    expect(textOf(await call('export_code', { path: 'site.evora', id: added[0].children[2].id }))).toContain('border-radius');

    // The same page as React: shown, and written to a folder with its pictures; never outside the workspace.
    const shown = textOf(await call('export_code', { path: 'site.evora', id: pricing, language: 'react', styling: 'tailwind' }));
    expect(shown).toContain("state?: 'Default' | 'Hover';");
    expect(shown).toContain('<Button state="Hover"');
    const written = textOf(await call('export_code', { path: 'site.evora', id: landing, language: 'react', saveTo: 'src/landing' }));
    expect(written).toMatch(/^Landing: \d+ files written to src\/landing: Landing\.tsx, Landing\.css/);
    expect(readFileSync(path.join(root, 'src/landing/Landing.tsx'), 'utf8')).toContain('export function Landing(');
    for (const picture of written.match(/assets\/[\w.-]+/g) ?? []) {
      const bytes = readFileSync(path.join(root, 'src/landing', picture));
      expect(picture.endsWith('.svg') ? bytes.toString('utf8') : bytes.subarray(1, 4).toString()).toMatch(picture.endsWith('.svg') ? /^<svg|^<\?xml/ : /PNG/);
    }
    await expect(call('export_code', { path: 'site.evora', id: landing, language: 'react', saveTo: '../out' })).rejects.toThrow(/outside the workspace/);
    expect((await json('find_nodes', { path: 'site.evora', name: 'button' })).found.length).toBeGreaterThan(0);
    expect(textOf(await call('get_design_guide', { topic: 'type' }))).toContain('Type');
    // Loading the PNG renderer (WebAssembly) and fonts takes a while on a slow machine.
  }, 120_000);
});

describe('coverage: nothing Evora can do is out of reach', () => {
  it('accepts every property of every layer type by its schema name', () => {
    for (const type of LAYER_TYPES) {
      const defaults = layerDefaults(type) as unknown as Record<string, unknown>;
      for (const [key, value] of Object.entries(defaults)) {
        if (INTERNAL_KEYS.has(key) || key === 'network') continue;
        expect(() => patchFrom({ [key]: value }, type, newContext()), `${type}.${key}`).not.toThrow();
      }
    }
  });

  it('makes every paint and effect type', () => {
    const ctx = newContext();
    ctx.refs.set('src', 'some-layer');
    ctx.images.set('img', 'a'.repeat(64));
    for (const type of PAINT_TYPES) {
      const spec = type.startsWith('GRADIENT') ? { type, colors: ['#000', '#fff'] } : type === 'IMAGE' ? { type, src: 'img' } : type === 'PATTERN' ? { type, source: '$src' } : type === 'SHADER' ? { type, colors: ['#123456', '#abcdef'] } : { type, color: '#123456' };
      expect(paintFrom(spec, ctx).type).toBe(type);
    }
    for (const type of EFFECT_TYPES) expect(effectFrom({ type }).type).toBe(type);
  });

  it('offers every operation through edit_design', () => {
    const edit = tools.find((t) => t.name === 'edit_design')!;
    const ops = ((edit.inputSchema.properties as Record<string, { items: { properties: { op: { enum: string[] } } } }>).operations).items.properties.op.enum;
    expect(ops).toEqual(Object.keys(OPERATIONS));
    for (const required of ['group', 'boolean', 'create_component_set', 'create_variable', 'bind_variable', 'create_style', 'add_interaction', 'import_svg', 'align', 'distribute', 'wrap_in_auto_layout', 'code_connect', 'add_export']) expect(ops).toContain(required);
  });
});

describe('the live link to the Evora app', () => {
  it('builds in the open design through the bridge, as one step, and retries when the person changed it', async () => {
    // A stand-in for the app: it holds a design and answers as src/ui/desktop/mcpHandler.ts does.
    let doc = createDocument('Live');
    let revision = 1;
    let commits = 0;
    let interfere = true;
    const stop = await startMcpBridge({
      dataDir: root,
      version: 'test',
      async handle(method, params) {
        if (method === 'status') return { editor: true, fileId: doc.id, name: doc.name, path: null, pageId: getPages(doc)[0]!.id, selection: [], version: 'test' };
        if (method === 'getDocument') return { editor: true, name: doc.name, text: serializeFile(toFile(doc, { createdAt: '', updatedAt: '' })), revision };
        if (method === 'commit') {
          if (interfere) {
            // The person changed something while the agent worked.
            interfere = false;
            revision++;
            const error = new Error('changed');
            error.name = 'McpConflict';
            throw error;
          }
          if (params.revision !== revision) throw Object.assign(new Error('stale'), { name: 'McpConflict' });
          doc = parseFileText(String(params.text)).file.document;
          revision++;
          commits++;
          return { revision };
        }
        throw new Error('no');
      },
    });
    try {
      const live = createTools(new Workspace(root), new AppLink([path.join(root, 'mcp-bridge.json')]));
      const status = await json('status', {}, live);
      expect(status.app.running).toBe(true);
      const page = getPages(doc)[0]!.id;
      await json('add_layers', { parentId: page, layers: [{ type: 'FRAME', name: 'Live frame', width: 100, height: 100 }] }, live);
      expect(commits).toBe(1);
      expect(getChildIds(doc, page).map((id) => doc.nodes[id]!.name)).toEqual(['Live frame']);

      // Without the secret, the bridge refuses.
      const info = JSON.parse(readFileSync(path.join(root, 'mcp-bridge.json'), 'utf8'));
      const refused = await fetch(`http://127.0.0.1:${info.port}/rpc`, { method: 'POST', body: JSON.stringify({ method: 'status' }) });
      expect(refused.status).toBe(401);
    } finally {
      stop();
    }
    await expect(new AppLink([path.join(root, 'mcp-bridge.json')]).running()).resolves.toBe(false);
  });
});
