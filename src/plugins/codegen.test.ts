import { describe, expect, it, vi } from 'vitest';
import { getChildIds } from '../core';
import { checkResults, CODEGEN_RUNTIME_SOURCE, CodegenPluginApi, codegenEvent, generateCode, isCodegenPlugin, languageKey, parseLanguageKey, pluginLanguages, pluginSandboxDocument, preferencesFor, resolvePreferences, runPreferenceAction } from './codegen';
import { makeBundle, PluginFormatError, validateManifest } from './manifest';
import { sandboxDocument } from './runtime';
import { add, editor, example, pageOf, settle, startFake, testBundle } from './testing';

const base = { id: 'com.example.gen', name: 'Gen', version: '1.0.0', author: 'Tests', kind: 'plugin', api: 1, permissions: ['read'] };
const languages = [
  { label: 'React', value: 'react' },
  { label: 'Vue', value: 'vue' },
];

function startCodegen(code: string, manifest: Record<string, unknown> = {}, onRefresh = () => undefined) {
  const store = editor();
  const bundle = testBundle({ permissions: ['read'], capabilities: ['codegen'], codegenLanguages: languages, ...manifest }, code);
  const fake = startFake(
    bundle,
    null,
    { store },
    {
      requestTimeoutMs: 500,
      makeApi: (env) => new CodegenPluginApi(env, onRefresh),
      beforeCode: (win) => new Function('window', 'mode', CODEGEN_RUNTIME_SOURCE)(win, 'codegen'),
    },
  );
  return { store, bundle, ...fake };
}

describe('codegen manifests', () => {
  it('accept capabilities, languages and preferences, with defaults filled in', () => {
    const manifest = validateManifest({
      ...base,
      capabilities: ['codegen'],
      codegenLanguages: languages,
      codegenPreferences: [
        { itemType: 'unit', scaledUnit: 'Rem', defaultScaleFactor: 16, default: true, includedLanguages: ['react'] },
        { itemType: 'select', propertyName: 'quotes', label: 'Quotes', options: [{ label: 'Single', value: 'single' }, { label: 'Double', value: 'double', isDefault: true }] },
        { itemType: 'action', propertyName: 'settings', label: 'Settings…', includedLanguages: ['vue'] },
      ],
    });
    expect(manifest.capabilities).toEqual(['codegen']);
    expect(manifest.codegenLanguages).toEqual(languages);
    // A codegen-only plugin has no menu command.
    expect(manifest.commands).toEqual([]);
    expect(manifest.codegenPreferences?.[1]).toMatchObject({ itemType: 'select', includedLanguages: ['react', 'vue'] });
    expect(isCodegenPlugin(manifest)).toBe(true);
    expect(preferencesFor(manifest, 'react').map((p) => p.itemType)).toEqual(['unit', 'select']);
    expect(preferencesFor(manifest, 'vue').map((p) => p.itemType)).toEqual(['select', 'action']);
  });

  it('refuse what is wrong, saying what', () => {
    const bad = (extra: Record<string, unknown>) => () => validateManifest({ ...base, ...extra });
    expect(bad({ capabilities: ['teleport'] })).toThrow(/not a capability/);
    expect(bad({ capabilities: ['codegen'] })).toThrow(/codegenLanguages/);
    expect(bad({ capabilities: ['codegen'], codegenLanguages: [{ label: 'A', value: 'a b' }] })).toThrow(PluginFormatError);
    expect(bad({ capabilities: ['codegen'], codegenLanguages: [languages[0], languages[0]] })).toThrow(/same "value"/);
    expect(bad({ capabilities: ['codegen'], codegenLanguages: languages, codegenPreferences: [{ itemType: 'select', propertyName: 'x', label: 'X', options: [] }] })).toThrow(/options/);
    expect(bad({ capabilities: ['codegen'], codegenLanguages: languages, codegenPreferences: [{ itemType: 'action', propertyName: 'x', label: 'X', includedLanguages: ['swift'] }] })).toThrow(/includedLanguages/);
    expect(bad({ capabilities: ['codegen'], codegenLanguages: languages, codegenPreferences: [{ itemType: 'unit', scaledUnit: 'rem', defaultScaleFactor: 16 }, { itemType: 'unit', scaledUnit: 'em', defaultScaleFactor: 16 }] })).toThrow(/only one unit/);
    expect(() => validateManifest({ ...base, kind: 'widget', widgets: [{ id: 'w', name: 'W' }], capabilities: ['codegen'], codegenLanguages: languages })).toThrow(/widget/);
    // Plugins without the fields are as they were.
    expect(validateManifest(base)).not.toHaveProperty('capabilities');
    expect(validateManifest(base).commands).toEqual([{ id: 'run', name: 'Gen' }]);
  });
});

describe('plugin languages and preferences', () => {
  const bundle = makeBundle({ ...base, capabilities: ['codegen'], codegenLanguages: languages, codegenPreferences: [{ itemType: 'unit', scaledUnit: 'rem', defaultScaleFactor: 16 }, { itemType: 'select', propertyName: 'q', label: 'Q', options: [{ label: 'A', value: 'a' }, { label: 'B', value: 'b', isDefault: true }] }] }, 'x', null);

  it('are listed for enabled codegen plugins only, with keys that read back', () => {
    const list = pluginLanguages([
      { id: bundle.manifest.id, enabled: true, bundle },
      { id: 'off', enabled: false, bundle },
      { id: 'other', enabled: true, bundle: example('rename-layers') },
    ]);
    expect(list.map((l) => l.key)).toEqual(['plugin:com.example.gen:react', 'plugin:com.example.gen:vue']);
    expect(parseLanguageKey(languageKey('com.example.gen', 'vue'))).toEqual({ pluginId: 'com.example.gen', value: 'vue' });
    expect(parseLanguageKey('CSS')).toBeNull();
  });

  it('resolve to the defaults, or to what was chosen when it is still valid', () => {
    expect(resolvePreferences(bundle.manifest, 'react')).toEqual({ unit: 'PIXEL', scaleFactor: 16, customSettings: { q: 'b' } });
    expect(resolvePreferences(bundle.manifest, 'react', { units: { react: { unit: 'SCALED', scaleFactor: 10 } }, custom: { q: 'a' } })).toEqual({ unit: 'SCALED', scaleFactor: 10, customSettings: { q: 'a' } });
    expect(resolvePreferences(bundle.manifest, 'react', { custom: { q: 'gone' } }).customSettings).toEqual({ q: 'b' });
  });
});

describe('the generate event and results', () => {
  it('gives the layer with its CSS and the layers in it', () => {
    const store = editor();
    const frame = add(store, 'FRAME', { name: 'Card', width: 200, height: 100 });
    add(store, 'TEXT', { name: 'Title', characters: 'Hello' }, frame);
    const event = codegenEvent(store.getState().doc, frame, 'react');
    expect(event.language).toBe('react');
    expect(event.node).toMatchObject({ id: frame, name: 'Card', type: 'FRAME', width: 200 });
    expect(event.node.css.width).toBe('200px');
    expect(event.node.childNodes).toHaveLength(1);
    expect(event.node.childNodes[0]).toMatchObject({ type: 'TEXT', characters: 'Hello' });
    expect(() => codegenEvent(store.getState().doc, pageOf(store), 'react')).toThrow();
  });

  it('checks and tidies what a plugin returns', () => {
    expect(checkResults([{ title: ' A ', code: 'x', language: 'typescript' }, { code: 'y', language: 'COBOL' }])).toEqual([
      { title: 'A', code: 'x', language: 'TYPESCRIPT' },
      { title: 'Code 2', code: 'y', language: 'PLAINTEXT' },
    ]);
    expect(checkResults({ code: 'one', language: 'CSS', title: 'One' })).toHaveLength(1);
    expect(() => checkResults('code')).toThrow(/list of code sections/);
    expect(() => checkResults([{ title: 'x' }])).toThrow(/no "code"/);
    expect(() => checkResults([{ code: 'x'.repeat(600_000) }])).toThrow(/longer/);
  });
});

describe('a codegen plugin in its sandbox', () => {
  it('answers "generate" with code sections, and reads the preferences it was given', async () => {
    const { store, session } = startCodegen(`
      evora.codegen.on('generate', async ({ node, language }) => {
        const css = await node.getCSSAsync();
        return [{ title: language + ' ' + evora.mode, language: 'CSS', code: node.name + ' ' + css.width + ' ' + evora.codegen.preferences.customSettings.q }];
      });
    `);
    const rect = add(store, 'RECTANGLE', { name: 'Box', width: 40, height: 10 });
    const result = await generateCode(session, store.getState().doc, rect, 'react', { unit: 'PIXEL', scaleFactor: 1, customSettings: { q: 'b' } });
    expect(result).toEqual([{ title: 'react codegen', language: 'CSS', code: 'Box 40px b' }]);
    session.close();
  });

  it('reports a plugin that registered no callback, or threw', async () => {
    const quiet = startCodegen('// nothing');
    const id = add(quiet.store, 'RECTANGLE', {});
    await expect(generateCode(quiet.session, quiet.store.getState().doc, id, 'react', { unit: 'PIXEL', scaleFactor: 1, customSettings: {} })).rejects.toThrow(/has not registered/);
    const broken = startCodegen(`evora.codegen.on('generate', () => { throw new Error('Oops'); });`);
    const other = add(broken.store, 'RECTANGLE', {});
    await expect(generateCode(broken.session, broken.store.getState().doc, other, 'react', { unit: 'PIXEL', scaleFactor: 1, customSettings: {} })).rejects.toThrow('Oops');
  });

  it('cannot change the file, but can read it and ask for a refresh', async () => {
    const onRefresh = vi.fn();
    const { store, console: lines } = startCodegen(
      `
      evora.createRectangle({}).then(() => console.log('made'), (e) => console.log('refused: ' + e.message));
      evora.getPages().then((pages) => console.log('pages ' + pages.length));
      evora.codegen.refresh();
    `,
      {},
      onRefresh,
    );
    await settle();
    expect(lines.map((l) => l.text)).toEqual(expect.arrayContaining(['pages 1', expect.stringMatching(/^refused: .*codegen mode/)]));
    expect(getChildIds(store.getState().doc, pageOf(store))).toHaveLength(0);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('is told of an action preference', async () => {
    const { session, console: lines } = startCodegen(`evora.codegen.on('preferenceschange', (event) => console.log('changed ' + event.propertyName));`);
    await runPreferenceAction(session, 'settings', { unit: 'PIXEL', scaleFactor: 1, customSettings: {} });
    await settle();
    expect(lines.map((l) => l.text)).toContain('changed settings');
  });

  it('runs the sample plugin: JSX with inline styles or classes, and HTML with CSS, in px or rem', async () => {
    const sample = example('jsx-codegen');
    expect(sample.manifest.codegenLanguages?.map((l) => l.value)).toEqual(['react', 'html']);
    const store = editor();
    const { session } = startFake(sample, null, { store }, { makeApi: (env) => new CodegenPluginApi(env, () => undefined), beforeCode: (win) => new Function('window', 'mode', CODEGEN_RUNTIME_SOURCE)(win, 'codegen') });
    const frame = add(store, 'FRAME', { name: 'Price card', width: 320, height: 160 });
    add(store, 'TEXT', { name: 'Title', characters: 'Pro <plan>' }, frame);
    const doc = store.getState().doc;
    const react = await generateCode(session, doc, frame, 'react', resolvePreferences(sample.manifest, 'react'));
    expect(react).toHaveLength(1);
    expect(react[0]!.code).toContain('export function PriceCard()');
    expect(react[0]!.code).toContain('width: "320px"');
    expect(react[0]!.code).toContain('Pro &lt;plan&gt;');
    const classes = await generateCode(session, doc, frame, 'react', resolvePreferences(sample.manifest, 'react', { custom: { styling: 'classes' }, units: { react: { unit: 'SCALED', scaleFactor: 16 } } }));
    expect(classes.map((s) => s.title)).toEqual(['Component', 'Stylesheet']);
    expect(classes[0]!.code).toContain('className="price-card"');
    expect(classes[1]!.code).toContain('width: 20rem;');
    const html = await generateCode(session, doc, frame, 'html', resolvePreferences(sample.manifest, 'html'));
    expect(html.map((s) => s.language)).toEqual(['HTML', 'CSS']);
    expect(html[0]!.code).toContain('<div class="price-card">');
    session.close();
  });
});

describe('the sandbox document', () => {
  it('adds the codegen runtime, in its mode, only for codegen plugins', () => {
    const gen = makeBundle({ ...base, capabilities: ['codegen'], codegenLanguages: languages }, 'evora.codegen.on("generate", () => [])', null);
    const doc = pluginSandboxDocument(gen, null, 'codegen');
    expect(doc).toContain('evora.codegen = codegen');
    expect(doc).toContain('(window, "codegen")');
    // After the runtime, before the plugin's code.
    expect(doc.indexOf('window.__evoraCall = call')).toBeLessThan(doc.indexOf('evora.codegen = codegen'));
    expect(doc.indexOf('evora.codegen = codegen')).toBeLessThan(doc.indexOf('evora.codegen.on("generate"'));
    const plain = example('rename-layers');
    expect(pluginSandboxDocument(plain, 'rename')).toBe(sandboxDocument(plain, 'rename'));
  });
});
