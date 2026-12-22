import { describe, expect, it } from 'vitest';
import { getChildIds, isLayer, type Document, type FrameNode, type LayerNode, type TextNode } from '../../core';
import type { EditorStore } from '../../state/editorStore';
import type { PluginApiEnvironment, UiOptions } from '../api';
import { parseBundle, serializeBundle } from '../manifest';
import { sandboxDocument, uiDocument } from '../runtime';
import { add, editor, memoryStorage, pageOf, settle, startFake, type FakeSandbox } from '../testing';
import { figmaBundle, figmaFiles, isFigmaManifest } from './manifest';
import { bundleFromFiles } from '../../ui/plugins/pluginFiles';

/** Every file of the sample Figma plugins (plugins/figma-examples), as text. */
const SAMPLES = import.meta.glob('../../../plugins/figma-examples/**/*', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

function sample(name: string) {
  const file = (path: string) => SAMPLES[`../../../plugins/figma-examples/${name}/${path}`];
  const manifest = file('manifest.json') as string;
  const files = figmaFiles(manifest);
  const ui = typeof files.ui === 'string' ? (file(files.ui) ?? null) : null;
  return figmaBundle(manifest, file(files.main) as string, ui);
}

const MANIFEST = { name: 'Figma test', id: '42', api: '1.0.0', main: 'code.js', editorType: ['figma'] };

async function run(store: EditorStore, code: string, options: { manifest?: Record<string, unknown>; ui?: string | null; env?: Partial<Omit<PluginApiEnvironment, 'manifest'>>; command?: string; awaitParameters?: boolean } = {}): Promise<FakeSandbox> {
  const { bundle } = figmaBundle({ ...MANIFEST, ...(options.ui ? { ui: 'ui.html' } : {}), ...options.manifest }, code, options.ui ?? null);
  const sandbox = startFake(bundle, options.command ?? bundle.manifest.commands[0]!.id, { store, storage: memoryStorage(), ...options.env }, { awaitParameters: options.awaitParameters });
  await sandbox.session.ready;
  await settle(150);
  return sandbox;
}

function errors(sandbox: FakeSandbox): string[] {
  return sandbox.console.filter((line) => line.level === 'error').map((line) => line.text);
}

function logs(sandbox: FakeSandbox): string[] {
  return sandbox.console.filter((line) => line.level === 'log').map((line) => line.text);
}

function layers(doc: Document): LayerNode[] {
  return Object.values(doc.nodes).filter(isLayer);
}

function named(doc: Document, name: string): LayerNode {
  const found = layers(doc).find((node) => node.name === name);
  if (!found) throw new Error(`No layer "${name}"`);
  return found;
}

describe('Figma manifests', () => {
  it('turns Figma\'s manifest into an Evora bundle with Evora\'s permissions and allowlist', () => {
    const { bundle, warnings } = figmaBundle(
      {
        name: 'Net plugin',
        id: '1234567890',
        api: '1.0.0',
        main: 'dist/code.js',
        ui: { main: 'ui.html', settings: 'settings.html' },
        editorType: ['figma', 'figjam'],
        networkAccess: { allowedDomains: ['api.example.com', 'https://cdn.example.com/assets/', '*.fonts.example.org', 'http://insecure.example.com', '*'], devAllowedDomains: ['http://localhost:3000'] },
        menu: [{ name: 'Do it', command: 'do.it' }, { separator: true }, { name: 'More', menu: [{ name: 'Sub', command: 'sub', parameters: [{ name: 'Size', key: 'size' }] }] }],
        relaunchButtons: [{ command: 'do.it', name: 'Again' }],
        permissions: ['currentuser'],
      },
      'figma.closePlugin()',
      { main: '<p>main</p>', settings: '<p>settings</p>' },
    );
    expect(isFigmaManifest({ name: 'x', api: '1.0.0', main: 'code.js' })).toBe(true);
    expect(isFigmaManifest({ id: 'com.example.x', kind: 'plugin', api: 1 })).toBe(false);
    expect(bundle.manifest.id).toBe('figma.1234567890');
    expect(bundle.manifest.permissions).toEqual(['read', 'write', 'export', 'ui', 'storage']);
    expect(bundle.manifest.networkAccess?.allowedDomains).toEqual(['https://api.example.com', 'https://cdn.example.com', 'https://*.fonts.example.org']);
    expect(bundle.manifest.commands).toEqual([
      { id: 'do-it', name: 'Do it' },
      { id: 'sub', name: 'More – Sub' },
    ]);
    expect(bundle.manifest.figma?.commands).toEqual([
      { id: 'do-it', command: 'do.it' },
      { id: 'sub', command: 'sub', parameters: [{ name: 'Size', key: 'size' }] },
    ]);
    expect(bundle.manifest.main).toBe('code.js');
    expect(bundle.ui).toBe('<p>main</p>');
    expect(warnings.join('\n')).toMatch(/"\*"/);
    expect(warnings.join('\n')).toMatch(/http:\/\/insecure/);
    expect(warnings.join('\n')).toMatch(/devAllowedDomains/);
    expect(warnings.join('\n')).toMatch(/2 windows/);
    // It survives being saved and installed like any other plugin.
    expect(parseBundle(serializeBundle(bundle)).manifest.figma?.relaunchButtons).toEqual([{ command: 'do.it', name: 'Again' }]);
    // The sandbox gets the figma global before the code, and the window Figma's theme variables.
    const html = sandboxDocument(bundle, 'sub');
    expect(html).toContain('"figmaCommand":"sub"');
    expect(html).toContain('window.__figmaStart');
    expect(uiDocument('<p>x</p>', 'dark', [], { figma: { themeColors: true } })).toContain('--figma-color-bg:#1c1c1f');
  });

  it('loads a Figma plugin from its files (manifest.json, code.js, ui.html), and an Evora plugin the same way', async () => {
    const file = (name: string, text: string) => ({ name, read: async () => text });
    const figma = await bundleFromFiles([
      file('ui.html', '<p>window</p>'),
      file('manifest.json', JSON.stringify({ name: 'From files', api: '1.0.0', main: 'dist/code.js', ui: 'dist/ui.html', networkAccess: { allowedDomains: ['*'] } })),
      file('code.js', 'figma.showUI(__html__)'),
    ]);
    expect(figma.figma).toBe(true);
    expect(figma.bundle.manifest).toMatchObject({ id: 'figma.from-files', main: 'code.js', ui: 'ui.html' });
    expect(figma.bundle.manifest.networkAccess).toBeUndefined();
    expect(figma.warnings).toHaveLength(1);
    const evora = await bundleFromFiles([
      file('manifest.json', JSON.stringify({ id: 'com.example.x', name: 'X', version: '1.0.0', author: 'A', kind: 'plugin', api: 1, permissions: [] })),
      file('main.js', 'evora.closePlugin()'),
    ]);
    expect(evora).toMatchObject({ figma: false, warnings: [] });
    expect(evora.bundle.manifest.figma).toBeUndefined();
    await expect(bundleFromFiles([file('manifest.json', JSON.stringify({ name: 'No code', api: '1.0.0', main: 'code.js' }))])).rejects.toThrow(/code\.js/);
  });

  it('refuses Figma widgets and plugins for other editors, with reasons', () => {
    expect(() => figmaBundle({ name: 'W', api: '1.0.0', main: 'code.js', containsWidget: true }, 'x', null)).toThrow(/Figma widget/);
    expect(() => figmaBundle({ name: 'J', api: '1.0.0', main: 'code.js', editorType: ['figjam'] }, 'x', null)).toThrow(/figjam only/);
    expect(() => figmaBundle({ name: 'U', api: '1.0.0', main: 'code.js', ui: 'ui.html' }, 'x', null)).toThrow(/HTML file/);
  });
});

describe('the figma global', () => {
  it('reads the document: root, pages, current page, selection, nodes by ID, searching', async () => {
    const store = editor();
    const frame = add(store, 'FRAME', { name: 'Card', x: 10, y: 20, width: 200, height: 100 });
    const rect = add(store, 'RECTANGLE', { name: 'Swatch', x: 5, y: 6, width: 30, height: 40 }, frame);
    add(store, 'TEXT', { name: 'Title', characters: 'Hello' } as never, frame);
    store.getState().setSelection([rect]);
    const sandbox = await run(
      store,
      `
      console.log(figma.root.type, figma.root.children.length, figma.currentPage.type, figma.currentPage.parent === figma.root);
      const sel = figma.currentPage.selection;
      console.log(sel.length, sel[0].name, sel[0].type, sel[0].parent.name, sel[0].x, sel[0].absoluteTransform[0][2]);
      console.log(figma.getNodeById(sel[0].id) === sel[0], figma.getNodeById('nope'));
      console.log(figma.currentPage.findAll((n) => n.type === 'TEXT').map((n) => n.characters).join());
      console.log(figma.root.findOne((n) => n.name === 'Card').children.length);
      console.log(figma.currentPage.findAllWithCriteria({ types: ['RECTANGLE', 'FRAME'] }).length);
      const card = await figma.getNodeByIdAsync('${frame}');
      console.log(card.findChild((n) => n.type === 'RECTANGLE').name, card.findChildren().length);
      console.log(JSON.stringify(card.absoluteBoundingBox), card.mixed === undefined, typeof figma.mixed);
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual([
      'DOCUMENT 1 PAGE true',
      '1 Swatch RECTANGLE Card 5 15',
      'true null',
      'Hello',
      '2',
      '2',
      'Swatch 2',
      '{"x":10,"y":20,"width":200,"height":100} true symbol',
    ]);
    expect(sandbox.closed).toHaveLength(1);
  });

  it('creates and changes layers at once, as one undo step in the file', async () => {
    const store = editor();
    const before = store.getState().undoStack.length;
    const sandbox = await run(
      store,
      `
      const frame = figma.createFrame();
      frame.name = 'Box';
      frame.resize(300, 200);
      frame.x = 40; frame.y = 50;
      frame.fills = [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 0.5 }];
      frame.strokes = [figma.util.solidPaint('#00FF00')];
      frame.strokeWeight = 2;
      frame.cornerRadius = 8;
      frame.topLeftRadius = 0;
      frame.effects = [{ type: 'DROP_SHADOW', color: { r: 0, g: 0, b: 0, a: 0.25 }, offset: { x: 0, y: 4 }, radius: 8, spread: 1, visible: true, blendMode: 'NORMAL' }];
      const rect = figma.createRectangle();
      frame.appendChild(rect);
      rect.x = 10;
      rect.rotation = 90;
      console.log(frame.width, frame.x, rect.parent === frame, rect.rotation, rect.x, frame.cornerRadius === figma.mixed, frame.topRightRadius);
      console.log(JSON.stringify(frame.fills[0].color), frame.fills[0].opacity, frame.effects[0].radius, frame.effects[0].color.a);
      const fills = frame.fills;
      try { fills[0].opacity = 1; } catch (e) { /* strict code throws */ }
      console.log('frozen', fills[0].opacity);
      const ellipse = figma.createEllipse();
      ellipse.arcData = { startingAngle: 0, endingAngle: Math.PI, innerRadius: 0.5 };
      frame.insertChild(0, ellipse);
      console.log(frame.children.map((n) => n.type).join());
      const line = figma.createLine();
      line.remove();
      console.log(line.removed);
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual(['300 40 true 90 10 true 8', '{"r":1,"g":0,"b":0} 0.5 8 0.25', 'frozen 0.5', 'ELLIPSE,RECTANGLE', 'true']);
    const doc = store.getState().doc;
    const box = named(doc, 'Box') as FrameNode;
    expect(box).toMatchObject({ x: 40, y: 50, width: 300, height: 200, cornerRadii: [0, 8, 8, 8], strokeWeight: 2 });
    expect(box.fills[0]).toMatchObject({ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 0.5 });
    expect(box.effects[0]).toMatchObject({ type: 'DROP_SHADOW', opacity: 0.25, offsetY: 4, blur: 8, spread: 1 });
    const kids = getChildIds(doc, box.id).map((id) => doc.nodes[id] as LayerNode);
    expect(kids.map((n) => n.type)).toEqual(['ELLIPSE', 'RECTANGLE']);
    // Figma's rotation is anticlockwise about the top-left corner; Evora's clockwise about the centre: x stays 10 in Figma's terms.
    expect(kids[1]).toMatchObject({ rotation: -90 });
    expect(kids[0]).toMatchObject({ arcStart: 0, arcSweep: 180, arcRatio: 0.5 });
    expect(layers(doc).some((n) => n.type === 'LINE')).toBe(false);
    // One plugin run, one undo step.
    expect(store.getState().undoStack.length).toBe(before + 1);
    store.getState().undo();
    expect(layers(store.getState().doc)).toHaveLength(0);
  });

  it('keeps Figma\'s gradient transform, image paints and blend modes through Evora\'s paints', async () => {
    const store = editor();
    const sandbox = await run(
      store,
      `
      const rect = figma.createRectangle();
      rect.name = 'G';
      rect.fills = [{ type: 'GRADIENT_LINEAR', gradientTransform: [[0, 1, 0], [-1, 0, 1]], gradientStops: [{ position: 0, color: { r: 1, g: 0, b: 0, a: 1 } }, { position: 1, color: { r: 0, g: 0, b: 1, a: 0.5 } }] }];
      rect.blendMode = 'MULTIPLY';
      console.log(JSON.stringify(rect.fills[0].gradientTransform), rect.fills[0].gradientStops[1].color.a, rect.blendMode);
      const frame = figma.createFrame();
      console.log(frame.blendMode);
      try { rect.fills = [{ type: 'SOLID', color: 'red' }]; } catch (e) { console.log(e.message); }
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual(['[[0,1,0],[-1,0,1]] 0.5 MULTIPLY', 'PASS_THROUGH', 'Expected paints[0].color to be a color {r, g, b} with values from 0 to 1.']);
    const g = named(store.getState().doc, 'G');
    // A gradient from top to bottom in Evora's handles.
    expect(g.fills[0]).toMatchObject({ type: 'GRADIENT_LINEAR', from: { x: 0.5, y: 0 }, to: { x: 0.5, y: 1 } });
    expect(g.blendMode).toBe('MULTIPLY');
  });

  it('needs fonts loaded before text changes, as Figma does, and handles ranges and mixed values', async () => {
    const store = editor();
    const sandbox = await run(
      store,
      `
      const text = figma.createText();
      try { text.characters = 'x'; } catch (e) { console.log(e.message); }
      await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
      await figma.loadFontAsync({ family: 'Inter', style: 'Bold' });
      text.characters = 'Hello world';
      text.fontSize = 20;
      text.setRangeFontName(0, 5, { family: 'Inter', style: 'Bold' });
      text.setRangeFills(6, 11, [figma.util.solidPaint('#FF0000')]);
      text.setRangeFontSize(6, 11, 30);
      console.log(text.name, text.fontSize === figma.mixed, text.fontName === figma.mixed, JSON.stringify(text.getRangeFontName(0, 5)), text.getRangeFontSize(6, 11));
      console.log(text.fills === figma.mixed, JSON.stringify(text.getRangeFills(6, 7)[0].color));
      console.log(JSON.stringify(text.getStyledTextSegments(['fontSize']).map((s) => [s.characters, s.fontSize])));
      text.textAlignHorizontal = 'CENTER';
      text.textAlignVertical = 'CENTER';
      text.letterSpacing = { value: 10, unit: 'PERCENT' };
      text.lineHeight = { value: 24, unit: 'PIXELS' };
      text.textAutoResize = 'HEIGHT';
      text.insertCharacters(5, ',');
      text.deleteCharacters(0, 1);
      console.log(text.characters, JSON.stringify(text.letterSpacing), JSON.stringify(text.lineHeight), text.textAlignVertical);
      try { text.setRangeFontName(0, 2, { family: 'Inter', style: 'Light' }); } catch (e) { console.log(e.message.slice(0, 35)); }
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual([
      'Cannot write to node with unloaded font "Inter Regular". Please call figma.loadFontAsync({ family: "Inter", style: "Regular" }) and await the returned promise first.',
      'Hello world true true {"family":"Inter","style":"Bold"} 30',
      'true {"r":1,"g":0,"b":0}',
      '[["Hello ",20],["world",30]]',
      'ello, world {"value":10,"unit":"PERCENT"} {"value":24,"unit":"PIXELS"} CENTER',
      'Cannot use unloaded font "Inter Lig',
    ]);
    // The layer is named after its text while the plugin made it (Figma's autoRename).
    const text = named(store.getState().doc, 'ello, world') as TextNode;
    expect(text).toMatchObject({ characters: 'ello, world', fontSize: 20, textAlign: 'CENTER', verticalAlign: 'MIDDLE', letterSpacingPercent: 10, lineHeight: 24, textAutoResize: 'HEIGHT' });
    expect(text.styleRanges).toEqual([
      { start: 0, end: 5, fontFamily: 'Inter', fontWeight: 700, italic: false },
      { start: 6, end: 11, color: { r: 1, g: 0, b: 0 }, fontSize: 30 },
    ]);
  });

  it('sets up Auto Layout with Figma\'s names', async () => {
    const store = editor();
    const sandbox = await run(
      store,
      `
      const row = figma.createFrame();
      row.name = 'Row';
      row.layoutMode = 'HORIZONTAL';
      row.resize(400, 100);
      row.primaryAxisSizingMode = 'FIXED';
      row.counterAxisSizingMode = 'AUTO';
      row.itemSpacing = 10;
      row.paddingLeft = row.paddingRight = 20;
      row.counterAxisAlignItems = 'CENTER';
      for (let i = 0; i < 3; i++) {
        const r = figma.createRectangle();
        r.resize(50, 30 + i * 10);
        row.appendChild(r);
      }
      row.children[1].layoutGrow = 1;
      console.log(row.primaryAxisSizingMode, row.counterAxisSizingMode, row.children[1].layoutSizingHorizontal, row.children[1].layoutGrow, row.children[0].layoutAlign);
      const column = figma.createFrame();
      column.name = 'Column';
      column.layoutMode = 'VERTICAL';
      column.primaryAxisSizingMode = 'AUTO';
      column.counterAxisSizingMode = 'AUTO';
      column.counterAxisAlignItems = 'MAX';
      const a = figma.createRectangle(); a.resize(80, 20); column.appendChild(a);
      const b = figma.createRectangle(); b.resize(40, 20); column.appendChild(b);
      b.layoutAlign = 'STRETCH';
      console.log(b.layoutAlign, column.counterAxisAlignItems);
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual(['FIXED AUTO FILL 1 INHERIT', 'STRETCH MAX']);
    const doc = store.getState().doc;
    const row = named(doc, 'Row') as FrameNode;
    expect(row).toMatchObject({ layoutMode: 'HORIZONTAL', layoutSizingHorizontal: 'FIXED', layoutSizingVertical: 'HUG', width: 400, height: 50, itemSpacing: 10, paddingLeft: 20, counterAxisAlignItems: 'CENTER' });
    // Evora laid it out: the growing child takes what is left (400 - 2 × 20 - 2 × 10 - 2 × 50).
    const kids = getChildIds(doc, row.id).map((id) => doc.nodes[id] as LayerNode);
    expect(kids.map((n) => n.width)).toEqual([50, 240, 50]);
    expect(kids.map((n) => n.x)).toEqual([20, 80, 330]);
    const column = named(doc, 'Column') as FrameNode;
    expect(column).toMatchObject({ layoutSizingHorizontal: 'HUG', layoutSizingVertical: 'HUG', width: 80, height: 40 });
    expect(getChildIds(doc, column.id).map((id) => (doc.nodes[id] as LayerNode).y)).toEqual([0, 20]);
  });

  it('clones, groups, ungroups, moves and searches with plugin data', async () => {
    const store = editor();
    const sandbox = await run(
      store,
      `
      const a = figma.createRectangle(); a.name = 'A'; a.x = 100; a.y = 100;
      a.setPluginData('tag', 'yes');
      a.setSharedPluginData('com.example', 'k', 'v');
      const b = a.clone(); b.name = 'B'; b.x = 300;
      console.log(b.getPluginData('tag'), b.parent === a.parent, figma.currentPage.children.indexOf(b) === figma.currentPage.children.indexOf(a) + 1);
      const group = figma.group([a, b], figma.currentPage);
      group.name = 'G';
      console.log(group.type, group.x, group.y, group.width, a.x, b.x, a.parent === group);
      const frame = figma.createFrame(); frame.name = 'F'; frame.x = 50; frame.y = 50;
      frame.appendChild(b);
      console.log(b.parent === frame, b.x, group.children.length);
      const found = figma.currentPage.findAllWithCriteria({ pluginData: { keys: ['tag'] } }).map((n) => n.name).sort().join();
      const shared = figma.currentPage.findAllWithCriteria({ sharedPluginData: { namespace: 'com.example', keys: ['k'] } }).length;
      console.log(found, shared, a.getPluginDataKeys().join());
      const kids = figma.ungroup(group);
      console.log(kids.map((n) => n.name).join(), group.removed, a.x);
      figma.root.setPluginData('doc', 'kept');
      console.log(figma.root.getPluginData('doc'));
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual(['yes true true', 'GROUP 100 100 300 100 300 true', 'true 300 1', 'A,B 2 tag', 'A true 100', 'kept']);
    const doc = store.getState().doc;
    const a = named(doc, 'A');
    const b = named(doc, 'B');
    expect(a.parentId).toBe(pageOf(store));
    expect(a).toMatchObject({ x: 100, y: 100 });
    expect(doc.nodes[b.parentId]?.name).toBe('F');
    expect(b.x).toBe(300);
    expect(b.pluginData).toMatchObject({ 'figma.42': { tag: 'yes' }, 'shared:com.example': { k: 'v' } });
    expect(layers(doc).some((n) => n.type === 'GROUP')).toBe(false);
    expect((doc.nodes[pageOf(store)] as { pluginData?: unknown }).pluginData).toEqual({ 'figma-root:figma.42': { doc: 'kept' } });
  });

  it('builds components, properties, variants and instances (the button kit sample)', async () => {
    const store = editor();
    const { bundle } = sample('component-kit');
    const sandbox = startFake(bundle, 'run', { store, storage: memoryStorage() });
    await sandbox.session.ready;
    await settle(200);
    expect(errors(sandbox)).toEqual([]);
    expect(sandbox.closed).toEqual([{ message: 'Made 4 variants' }]);
    const doc = store.getState().doc;
    const set = layers(doc).find((n): n is FrameNode => n.type === 'FRAME' && n.kind === 'COMPONENT_SET')!;
    expect(set.name).toBe('Button');
    expect(set.componentProps.map((p) => [p.name, p.type, p.defaultValue])).toEqual([['Label', 'TEXT', 'Button']]);
    const variants = getChildIds(doc, set.id).map((id) => doc.nodes[id] as FrameNode);
    expect(variants.map((v) => v.variantProps)).toEqual([
      { Size: 'Small', Style: 'Primary' },
      { Size: 'Small', Style: 'Secondary' },
      { Size: 'Large', Style: 'Primary' },
      { Size: 'Large', Style: 'Secondary' },
    ]);
    const instances = layers(doc).filter((n): n is FrameNode => n.type === 'FRAME' && n.kind === 'INSTANCE');
    expect(instances).toHaveLength(2);
    const largeSecondary = variants[3]!;
    for (const instance of instances) {
      expect(instance.componentId).toBe(largeSecondary.id);
      const label = getChildIds(doc, instance.id).map((id) => doc.nodes[id] as TextNode)[0]!;
      expect(label.characters).toBe('Save');
    }
    const root = JSON.parse((doc.nodes[pageOf(store)] as { pluginData?: Record<string, Record<string, string>> }).pluginData!['figma-root:figma.1100000000000000003']!['button-kit']!);
    expect(root).toEqual({ variants: 4, labels: 4, by: 'You' });
  });

  it('reads and changes instances, and refuses moving layers out of them', async () => {
    const store = editor();
    const sandbox = await run(
      store,
      `
      await figma.loadFontAsync({ family: 'Inter', style: 'Regular' });
      const c = figma.createComponent();
      c.name = 'Chip';
      const t = figma.createText(); t.characters = 'Chip'; c.appendChild(t);
      const key = c.addComponentProperty('Show', 'BOOLEAN', true);
      t.componentPropertyReferences = { visible: key };
      const i = c.createInstance();
      console.log(i.type, i.mainComponent === c, i.children.length, i.children[0].characters, JSON.stringify(i.componentProperties));
      i.children[0].characters = 'Changed';
      try { figma.currentPage.appendChild(i.children[0]); } catch (e) { console.log(e.message); }
      try { i.appendChild(figma.createRectangle()); } catch (e) { console.log(e.message); }
      i.setProperties({ Show: false });
      console.log(i.children[0].visible, Object.keys(c.componentPropertyDefinitions).join());
      const main = await i.getMainComponentAsync();
      console.log(main.name, (await c.getInstancesAsync()).length);
      const frame = i.detachInstance();
      console.log(frame.type);
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    const lines = logs(sandbox);
    expect(lines[0]).toMatch(/^INSTANCE true 1 Chip \{"Show#\w+":\{"type":"BOOLEAN","value":true\}\}$/);
    expect(lines.slice(1)).toEqual([
      'Cannot move node. The node is inside of an instance',
      'Cannot move node. New parent is an instance or is inside of an instance',
      expect.stringMatching(/^false Show#\w+$/) as unknown as string,
      'Chip 1',
      'FRAME',
    ]);
    const doc = store.getState().doc;
    const detached = layers(doc).find((n) => n.type === 'FRAME' && n.name === 'Chip' && (n as FrameNode).kind === 'FRAME') as FrameNode;
    expect(detached).toBeTruthy();
    const label = doc.nodes[getChildIds(doc, detached.id)[0]!] as TextNode;
    expect(label).toMatchObject({ characters: 'Changed', visible: false, sourceId: null });
  });

  it('creates variables, modes, styles and bindings (the palette sample, with its window)', async () => {
    const store = editor();
    const shown: UiOptions[] = [];
    const posted: unknown[] = [];
    const { bundle } = sample('palette');
    const storage = memoryStorage();
    const sandbox = startFake(bundle, 'run', { store, storage, showUI: (options) => shown.push(options), postToUI: (message) => posted.push(message) });
    await sandbox.session.ready;
    await settle(100);
    expect(shown).toEqual([{ width: 280, height: 220, title: 'Palette to variables', visible: true, figma: { themeColors: true } }]);
    expect(posted).toEqual([{ type: 'last', colors: [] }]);
    // The window sends a message, as its parent.postMessage({ pluginMessage }) does.
    sandbox.session.emit('message', { type: 'create', colors: ['#0D99FF', '#FF5A5F'] });
    await settle(200);
    expect(errors(sandbox)).toEqual([]);
    expect(sandbox.closed).toEqual([{ message: 'Made 2 colour variables' }]);
    expect(posted.at(-1)).toEqual({ type: 'done', count: 2 });
    expect(storage.data.get('last')).toEqual(['#0D99FF', '#FF5A5F']);
    const doc = store.getState().doc;
    const collection = Object.values(doc.variableCollections)[0]!;
    expect(collection.name).toBe('Palette');
    expect(collection.modes.map((m) => m.name)).toEqual(['Light', 'Dark']);
    const variables = Object.values(doc.variables);
    expect(variables.map((v) => v.name)).toEqual(['palette/color-1', 'palette/color-2']);
    expect(variables[0]!.scopes).toEqual(['ALL_FILLS']);
    const dark = collection.modes[1]!.id;
    expect(variables[0]!.valuesByMode[dark]).toMatchObject({ r: expect.closeTo(1 - 13 / 255, 5), a: 1 });
    const styles = Object.values(doc.styles);
    expect(styles.map((s) => s.name)).toEqual(['Palette/Color 1', 'Palette/Color 2']);
    expect(styles[0]!.boundVariables).toEqual({ 'paints.0': variables[0]!.id });
    const row = named(doc, 'Palette') as FrameNode;
    expect(row.variableModes).toEqual({ [collection.id]: dark });
    const swatches = getChildIds(doc, row.id).map((id) => doc.nodes[id] as LayerNode);
    expect(swatches.map((s) => s.boundVariables)).toEqual([{ 'fills.0': variables[0]!.id }, { 'fills.0': variables[1]!.id }]);
    // Bound in the dark mode, the swatch shows the dark value.
    expect((swatches[0]!.fills[0] as { color: { r: number } }).color.r).toBeCloseTo(1 - 13 / 255, 3);
    expect(store.getState().selection).toEqual([row.id]);
  });

  it('makes the shape grid sample: auto layout, text, relaunch data, selection and view', async () => {
    const store = editor();
    const zoomed: string[][] = [];
    const { bundle, warnings } = sample('shape-grid');
    expect(warnings).toEqual([]);
    const sandbox = startFake(bundle, 'grid', { store, storage: memoryStorage(), zoomTo: (ids) => zoomed.push(ids) });
    await sandbox.session.ready;
    await settle(200);
    expect(errors(sandbox)).toEqual([]);
    expect(sandbox.closed).toEqual([{ message: 'Made 6 cards' }]);
    const doc = store.getState().doc;
    const grid = named(doc, 'Card grid') as FrameNode;
    expect(grid).toMatchObject({ layoutMode: 'HORIZONTAL', layoutWrap: 'WRAP', itemSpacing: 16, width: 560, layoutSizingVertical: 'HUG' });
    expect(getChildIds(doc, grid.id)).toHaveLength(6);
    expect(grid.pluginData).toEqual({ 'relaunch:figma.1100000000000000001': { grid: 'Make another grid of cards' } });
    expect(store.getState().selection).toEqual([grid.id]);
    expect(zoomed).toEqual([[grid.id]]);
    const texts = layers(doc).filter((n): n is TextNode => n.type === 'TEXT');
    expect(texts.map((t) => t.characters)).toContain('#FF5A5F');
    expect(texts.find((t) => t.characters === '#FF5A5F')).toMatchObject({ fontWeight: 700, fontSize: 14 });
    // Two rows of three cards: the grid hugs them.
    expect(grid.height).toBe(24 + 120 + 16 + 120 + 24);

    // The second command tidies the selection.
    const cards = getChildIds(doc, grid.id);
    const loose = [add(store, 'RECTANGLE', { x: 0, y: 7, width: 10, height: 10 }), add(store, 'RECTANGLE', { x: 500, y: 90, width: 20, height: 10 })];
    store.getState().setSelection(loose);
    const tidy = startFake(bundle, 'row', { store, storage: memoryStorage() });
    await tidy.session.ready;
    await settle(100);
    expect(tidy.closed).toEqual([{ message: 'Tidied 2 layers' }]);
    expect(loose.map((id) => store.getState().doc.nodes[id] as LayerNode).map((n) => [n.x, n.y])).toEqual([
      [0, 7],
      [34, 7],
    ]);
    expect(cards).toHaveLength(6);
  });

  it('asks for parameters while the person types, then runs with them (quick actions)', async () => {
    const store = editor();
    const ids = [add(store, 'RECTANGLE'), add(store, 'ELLIPSE')];
    store.getState().setSelection(ids);
    const { bundle } = sample('rename-with-parameters');
    expect(bundle.manifest.figma?.commands[0]?.parameters?.map((p) => p.key)).toEqual(['pattern', 'start']);
    const sandbox = startFake(bundle, 'run', { store, storage: memoryStorage() }, { awaitParameters: true });
    await sandbox.session.ready;
    await settle(50);
    expect(await sandbox.session.request('figma.input', ['pattern', 'ca', {}])).toEqual({ suggestions: [{ name: 'Card #', data: 'Card #' }] });
    expect(await sandbox.session.request('figma.input', ['start', 'x', { pattern: 'Card #' }])).toEqual({ suggestions: [], error: 'Write a number' });
    // Nothing ran yet.
    expect(sandbox.closed).toEqual([]);
    await sandbox.session.request('figma.run', [{ pattern: 'Card #', start: '5' }]);
    await settle(80);
    expect(sandbox.closed).toEqual([{ message: 'Renamed 2 layers' }]);
    expect(ids.map((id) => store.getState().doc.nodes[id]?.name)).toEqual(['Card 5', 'Card 6']);
  });

  it('follows the editor: selectionchange, currentpagechange and documentchange, with the copy kept up to date', async () => {
    const store = editor();
    const id = add(store, 'RECTANGLE', { name: 'R' });
    const sandbox = await run(
      store,
      `
      figma.on('selectionchange', () => console.log('selection', figma.currentPage.selection.map((n) => n.name).join()));
      figma.on('documentchange', (event) => console.log('change', event.documentChanges.map((c) => c.type + ':' + c.origin + ':' + (c.properties || []).join('|')).join()));
      figma.on('currentpagechange', () => console.log('page', figma.currentPage.name));
      `,
    );
    store.getState().setSelection([id]);
    await settle();
    store.getState().apply('Rename', (doc) => ({ ...doc, nodes: { ...doc.nodes, [id]: { ...(doc.nodes[id] as LayerNode), name: 'Renamed' } } }));
    await settle();
    sandbox.session.emit('noop');
    const lines = logs(sandbox);
    expect(lines[0]).toBe('selection R');
    expect(lines[1]).toBe('change PROPERTY_CHANGE:REMOTE:name');
    expect(errors(sandbox)).toEqual([]);
  });

  it('exports, stores data, notifies and lists fonts', async () => {
    const store = editor();
    const id = add(store, 'RECTANGLE', { name: 'R', width: 50, height: 25 });
    const exported: { format: string; scale: number }[] = [];
    const notes: string[] = [];
    const sandbox = await run(
      store,
      `
      const node = figma.getNodeById('${id}');
      const png = await node.exportAsync({ format: 'PNG', constraint: { type: 'WIDTH', value: 100 } });
      const svg = await node.exportAsync({ format: 'SVG_STRING' });
      console.log(png.length, svg);
      await figma.clientStorage.setAsync('k', { a: 1 });
      console.log(JSON.stringify(await figma.clientStorage.getAsync('k')), await figma.clientStorage.getAsync('missing'), (await figma.clientStorage.keysAsync()).join());
      figma.notify('Hi', { timeout: 1000 });
      const fonts = await figma.listAvailableFontsAsync();
      console.log(fonts.some((f) => f.fontName.family === 'Inter' && f.fontName.style === 'Bold'));
      console.log(figma.base64Encode(figma.base64Decode('aGVsbG8=')), JSON.stringify(figma.util.rgba('rgba(255, 0, 0, 0.5)')), JSON.stringify(figma.util.rgb('hsl(120, 100%, 50%)')));
      figma.closePlugin();
      `,
      {
        env: {
          exporter: async (_doc, _node, format, scale) => {
            exported.push({ format, scale });
            return format === 'SVG' ? new TextEncoder().encode('<svg/>') : new Uint8Array([1, 2, 3]);
          },
          notify: (message) => notes.push(message),
        },
      },
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual(['3 <svg/>', '{"a":1} undefined k', 'true', 'aGVsbG8= {"r":1,"g":0,"b":0,"a":0.5} {"r":0,"g":1,"b":0}']);
    expect(exported).toEqual([
      { format: 'PNG', scale: 2 },
      { format: 'SVG', scale: 1 },
    ]);
    expect(notes).toEqual(['Hi']);
  });

  it('throws clear errors for what Evora does not have, and keeps Evora\'s permissions', async () => {
    const store = editor();
    const sandbox = await run(
      store,
      `
      for (const fn of [() => figma.teamLibrary, () => figma.createSticky(), () => figma.on('drop', () => {}), () => figma.createRectangle().outlineStroke(), () => figma.on('nope', () => {})]) {
        try { fn(); } catch (e) { console.log(e.message); }
      }
      try { figma.currentUser; } catch (e) { console.log(e.message); }
      await figma.importComponentByKeyAsync('x').catch((e) => console.log(e.message.slice(0, 40)));
      figma.closePlugin();
      `,
    );
    expect(logs(sandbox)).toEqual([
      expect.stringMatching(/^figma\.teamLibrary is not supported in Evora\./) as unknown as string,
      expect.stringMatching(/^figma\.createSticky \(FigJam\) is not supported in Evora\./) as unknown as string,
      expect.stringMatching(/^The "drop" event is not supported in Evora\./) as unknown as string,
      expect.stringMatching(/^outlineStroke is not supported in Evora\./) as unknown as string,
      expect.stringMatching(/^Unknown event "nope"/) as unknown as string,
      'figma.currentUser needs the "currentuser" permission in the plugin\'s manifest.',
    ]);
    expect(errors(sandbox).join('\n')).toMatch(/figma\.importComponentByKeyAsync/);

    // A plugin installed without "write" (its bundle changed by hand) can read but not change anything.
    const store2 = editor();
    add(store2, 'RECTANGLE', { name: 'Keep' });
    const { bundle } = figmaBundle(MANIFEST, `try { figma.currentPage.children[0].name = 'Lost'; } catch (e) { console.log(e.message); } console.log(figma.currentPage.children[0].name); figma.closePlugin();`, null);
    const readOnly = { ...bundle, manifest: { ...bundle.manifest, permissions: ['read' as const] } };
    const limited = startFake(readOnly, 'run', { store: store2 });
    await limited.session.ready;
    await settle(80);
    expect(logs(limited)).toEqual(['Figma test does not have the "write" permission, which name needs.', 'Keep']);

    // A file that may only be viewed refuses changes.
    const store3 = editor();
    store3.setState({ readOnly: true });
    const viewer = await run(store3, `try { figma.createRectangle(); } catch (e) { console.log(e.message); } figma.closePlugin();`);
    expect(logs(viewer)).toEqual(['This file can only be viewed here, so plugins cannot change it.']);
  });

  it('pages: create, switch, rename and background', async () => {
    const store = editor();
    const sandbox = await run(
      store,
      `
      const page = figma.createPage();
      page.name = 'Second';
      page.backgrounds = [figma.util.solidPaint('#101010')];
      await figma.setCurrentPageAsync(page);
      const r = figma.createRectangle();
      console.log(figma.currentPage.name, r.parent.name, figma.root.children.length);
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual(['Second Second 2']);
    const state = store.getState();
    const page = state.doc.nodes[state.pageId]!;
    expect(page.name).toBe('Second');
    expect((page as { backgroundColor: { r: number } }).backgroundColor.r).toBeCloseTo(16 / 255, 4);
    expect(getChildIds(state.doc, page.id)).toHaveLength(1);
  });

  it('turns layers into a component and combines booleans and vectors', async () => {
    const store = editor();
    const sandbox = await run(
      store,
      `
      const a = figma.createRectangle(); a.name = 'A';
      const b = figma.createEllipse(); b.name = 'B'; b.x = 50;
      const u = figma.union([a, b], figma.currentPage);
      console.log(u.type, u.booleanOperation, u.children.length);
      const frame = figma.createFrame(); frame.name = 'Icon';
      const comp = figma.createComponentFromNode(frame);
      console.log(comp.type, comp.id === frame.id);
      const v = figma.createVector();
      v.name = 'V';
      v.vectorPaths = [{ windingRule: 'NONZERO', data: 'M 0 0 L 10 0 L 10 10 Z' }];
      const svg = figma.createNodeFromSvg('<svg width="20" height="10" xmlns="http://www.w3.org/2000/svg"><rect width="20" height="10" fill="red"/></svg>');
      console.log(svg.type, svg.width);
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual(['BOOLEAN_OPERATION UNION 2', 'COMPONENT true', 'FRAME 20']);
    const doc = store.getState().doc;
    const boolean = layers(doc).find((n) => n.type === 'BOOLEAN_OPERATION')!;
    expect(getChildIds(doc, boolean.id).map((id) => doc.nodes[id]?.name)).toEqual(['A', 'B']);
    expect((named(doc, 'Icon') as FrameNode).kind).toBe('COMPONENT');
    expect((named(doc, 'V') as { network: { vertices: unknown[] } }).network.vertices.length).toBeGreaterThanOrEqual(3);
    expect(getChildIds(doc, named(doc, 'SVG').id).length).toBeGreaterThan(0);
  });

  it('sets how a text wraps and whether its first line is trimmed', async () => {
    const store = editor();
    const id = add(store, 'TEXT', { name: 'Title', characters: 'Hello there' } as never);
    const sandbox = await run(
      store,
      `
      const text = figma.getNodeById('${id}');
      console.log(text.textWrapStyle, text.leadingTrim);
      await figma.loadFontAsync(text.fontName);
      text.textWrapStyle = 'BALANCE';
      text.leadingTrim = 'CAP_HEIGHT';
      console.log(text.textWrapStyle, text.leadingTrim, text.getRangeTextWrapStyle(0, 3), text.getStyledTextSegments(['textWrapStyle', 'leadingTrim'])[0].leadingTrim);
      try { text.textWrapStyle = 'SIDEWAYS'; } catch (e) { console.log(e.name); }
      figma.closePlugin();
      `,
    );
    expect(errors(sandbox)).toEqual([]);
    expect(logs(sandbox)).toEqual(['AUTO NONE', 'BALANCE CAP_HEIGHT BALANCE CAP_HEIGHT', 'TypeError']);
    expect(store.getState().doc.nodes[id]).toMatchObject({ textWrap: 'BALANCE', leadingTrim: 'CAP_HEIGHT' });
  });
});
