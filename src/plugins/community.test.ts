import { describe, expect, it } from 'vitest';
import { getLayer, getNode, listStyles, type Document, type LayerNode, type TextNode } from '../core';
import type { EditorStore } from '../state/editorStore';
import { parseBundle, type PluginBundle } from './manifest';
import { add, editor, pageOf, settle, startFake, type FakeSandbox } from './testing';
import { placeWidget, runWidgetClick } from './widgetActions';
import { drawWidget } from './widgets';

/** The bundles of the Community page (public/community/plugins) and what they were made from (plugins/build-community.mjs). */
const BUNDLES = import.meta.glob('../../public/community/plugins/*.evora-plugin', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const SOURCES = import.meta.glob(['../../plugins/community/*/main.js', '../../plugins/examples/*/main.js'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const SHARED = import.meta.glob('../../plugins/community/*.js', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

const slugOf = (path: string): string => path.replace(/^.*\/([^/]+)\.evora-plugin$/, '$1');

function community(slug: string): PluginBundle {
  const text = BUNDLES[`../../public/community/plugins/${slug}.evora-plugin`];
  if (text === undefined) throw new Error(`There is no community plugin "${slug}"`);
  return parseBundle(text);
}

const docOf = (store: EditorStore): Document => store.getState().doc;
const layer = (store: EditorStore, id: string): LayerNode => getLayer(docOf(store), id)!;
const named = (store: EditorStore, name: string): LayerNode[] => (Object.values(docOf(store).nodes) as LayerNode[]).filter((node) => node.name === name);
const solid = (r: number, g: number, b: number) => [{ type: 'SOLID' as const, color: { r, g, b }, opacity: 1, visible: true }];

/** Starts a plugin's command and waits for it to settle; what its window was sent is collected in `sent`. */
async function run(slug: string, store: EditorStore, command?: string) {
  const bundle = community(slug);
  const sent: Record<string, unknown>[] = [];
  const said: string[] = [];
  const sandbox = startFake(bundle, command ?? bundle.manifest.commands[0]!.id, { store, postToUI: (message) => void sent.push(message as Record<string, unknown>), notify: (message) => void said.push(message) });
  await settle();
  const post = async (message: Record<string, unknown>): Promise<void> => {
    sandbox.session.emit('message', message);
    await settle(400);
  };
  const last = (type: string) => sent.filter((message) => message.type === type).at(-1) as Record<string, any>;
  return { sandbox, said, post, last };
}

const steps = (store: EditorStore): number => store.getState().undoStack.length;

describe('the community bundles', () => {
  it('are made from the plugins as they are now, by Evora, and reach no network', () => {
    expect(Object.keys(BUNDLES).map(slugOf).sort()).toEqual(Object.keys(SOURCES).map((path) => path.split('/').at(-2)).sort());
    for (const path in BUNDLES) {
      const slug = slugOf(path);
      const bundle = community(slug);
      expect(bundle.manifest.id).toBe(`org.evora.${slug}`);
      expect(bundle.manifest.author).toBe('Evora');
      expect(bundle.manifest.networkAccess).toBeUndefined();
      // Run plugins/build-community.mjs when this fails.
      const source = SOURCES[`../../plugins/community/${slug}/main.js`] ?? SOURCES[`../../plugins/examples/${slug}/main.js`]!;
      expect(bundle.code).toBe(source.replace(/^\/\/ include \.\.\/(\S+)$/m, (_, file: string) => SHARED[`../../plugins/community/${file}`]!.trim()));
      expect(bundle.ui ?? '').not.toContain('include ../');
    }
  });
});

describe('the community plugins', () => {
  it('"Contrast checker" measures a text on what is behind it, and moves a colour until it passes', async () => {
    const store = editor();
    const card = add(store, 'FRAME', { width: 200, height: 100, fills: solid(1, 1, 1) });
    const pale = add(store, 'TEXT', { characters: 'Pale', x: 10, y: 10, fontSize: 14, fills: solid(0.7, 0.7, 0.7) }, card);
    add(store, 'TEXT', { characters: 'Dark', x: 10, y: 40, fontSize: 14, fills: solid(0, 0, 0) }, card);
    const { post, last } = await run('contrast-checker', store);
    expect(last('results')).toMatchObject({ total: 2, failing: 1 });
    expect(last('results').items[1]).toMatchObject({ text: 'Dark', ratio: 21, passes: true });
    const before = steps(store);
    await post({ type: 'fix', ids: [pale] });
    expect(steps(store)).toBe(before + 1);
    await post({ type: 'settings', scope: 'page', level: 'AA', canvas: '#ffffff' });
    expect(last('results')).toMatchObject({ failing: 0 });
    expect(last('results').items.find((item: { text: string }) => item.text === 'Pale').ratio).toBeLessThan(4.8);
    store.getState().undo();
    expect((layer(store, pale).fills[0] as { color: unknown }).color).toEqual({ r: 0.7, g: 0.7, b: 0.7 });
  });

  it('"Colour palette" keeps the colour it starts from, goes from light to dark, and adds swatches or styles', async () => {
    const store = editor();
    const { post, last } = await run('colour-palette', store);
    await post({ type: 'preview', hex: '#0d99ff', kind: 'shades' });
    const colours = last('palette').colours as { name: string; hex: string }[];
    expect(colours.map((c) => c.name)).toEqual(['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950']);
    expect(colours.some((c) => c.hex === '#0d99ff')).toBe(true);
    const light = colours.map((c) => [1, 3, 5].reduce((sum, at, i) => sum + parseInt(c.hex.slice(at, at + 2), 16) * [0.3, 0.59, 0.11][i]!, 0));
    expect(light).toEqual([...light].sort((a, b) => b - a));
    const before = steps(store);
    await post({ type: 'styles', hex: '#0d99ff', kind: 'triadic', name: 'Brand' });
    expect(steps(store)).toBe(before + 1);
    expect(listStyles(docOf(store)).map((style) => style.name)).toEqual(['Brand/1', 'Brand/2', 'Brand/3']);
    await post({ type: 'swatches', hex: '#ffffff', kind: 'shades', name: 'White' });
    expect(named(store, 'Swatches')).toHaveLength(1);
  });

  it('"Find and replace text" counts, minds case and whole words, and keeps the styles of the rest', async () => {
    const store = editor();
    const id = add(store, 'TEXT', { characters: 'Cat, cat and category', styleRanges: [{ start: 9, end: 12, fontWeight: 700 }] });
    const { post, last } = await run('find-replace-text', store);
    const query = { find: 'cat', replace: 'tiger $&', scope: 'page', matchCase: false, wholeWord: false };
    await post({ type: 'search', query });
    expect(last('results').total).toBe(3);
    await post({ type: 'search', query: { ...query, wholeWord: true } });
    expect(last('results').total).toBe(2);
    const before = steps(store);
    await post({ type: 'replace', query: { ...query, wholeWord: true } });
    const text = layer(store, id) as TextNode;
    expect(text.characters).toBe('tiger $&, tiger $& and category');
    expect(text.styleRanges.map((range) => text.characters.slice(range.start, range.end))).toEqual(['and']);
    expect(steps(store)).toBe(before + 1);
  });

  it('"Content filler" goes by the layers\' names, and makes tables', async () => {
    const store = editor();
    const card = add(store, 'FRAME', {});
    const name = add(store, 'TEXT', { name: 'Full name', characters: 'x' }, card);
    const email = add(store, 'TEXT', { name: 'Email', characters: 'x' }, card);
    const other = add(store, 'TEXT', { name: 'Zzz', characters: 'x' }, card);
    store.getState().setSelection([card]);
    const { post, last } = await run('content-filler', store, 'fill');
    expect(last('count').count).toBe(3);
    await post({ type: 'fill', kind: 'auto' });
    const says = (id: string): string => (layer(store, id) as TextNode).characters;
    expect(says(email)).toBe(`${says(name).toLowerCase().replace(' ', '.')}@example.com`);
    expect(says(other)).toBe('x');

    const table = await run('content-filler', store, 'table');
    const before = steps(store);
    await table.post({ type: 'table', rows: 3, columns: ['name', 'price', ''] });
    expect(steps(store)).toBe(before + 1);
    expect(named(store, 'Cell')).toHaveLength(8);
    // Filled again by name: the headings stay.
    store.getState().setSelection([named(store, 'Table')[0]!.id]);
    await post({ type: 'fill', kind: 'auto' });
    expect(named(store, 'Heading').map((node) => (node as TextNode).characters)).toEqual(['Name', 'Price']);
  });

  it('"Chart maker" reads pasted numbers, and draws columns to scale, on both sides of zero', async () => {
    const store = editor();
    const { post, said } = await run('chart-maker', store);
    await post({ type: 'draw', kind: 'column', theme: 'light', title: 'T', data: 'Month, 2026\nJan, 100\nFeb, -50\nMar, $1,000' });
    const height = (name: string): number => named(store, name)[0]!.height - 4;
    expect(height('Mar: 1,000') / height('Jan: 100')).toBeCloseTo(10, 1);
    expect(height('Feb: -50') / height('Jan: 100')).toBeCloseTo(0.5, 1);
    expect(getNode(docOf(store), named(store, 'Feb: -50')[0]!.parentId!)).toMatchObject({ name: 'Columns below zero' });
    await post({ type: 'draw', kind: 'donut', theme: 'dark', title: '', data: Array.from({ length: 9 }, (_, i) => `P${i}, ${i + 1}`).join('\n') });
    // Seven colours at most: the rest is one part.
    expect(named(store, 'Other').length).toBeGreaterThan(0);
    await post({ type: 'draw', kind: 'line', theme: 'light', title: '', data: 'nothing' });
    expect(said.at(-1)).toContain('Write a label and a number');
  });

  it('"Layer cleaner" names, rounds and deletes what it says, in one step', async () => {
    const store = editor();
    const frame = add(store, 'FRAME', { name: 'Frame 12', x: 10.4, y: 3, fills: solid(1, 1, 1) });
    add(store, 'TEXT', { name: 'Text 1', characters: 'Sign in' }, frame);
    const empty = add(store, 'FRAME', { name: 'Leftover', fills: [], strokes: [] });
    const hidden = add(store, 'RECTANGLE', { name: 'Old', visible: false });
    const { post, last } = await run('layer-cleaner', store);
    expect(last('found').counts).toEqual({ names: 2, empty: 1, hidden: 1, pixels: 1 });
    const before = steps(store);
    await post({ type: 'clean', kinds: ['names', 'pixels', 'empty'] });
    expect(layer(store, frame)).toMatchObject({ name: 'Sign in', x: 10 });
    expect(getLayer(docOf(store), empty)).toBeUndefined();
    expect(getLayer(docOf(store), hidden)).toBeDefined();
    expect(steps(store)).toBe(before + 1);
  });

  it('"Pattern maker" draws every pattern as one vector at the size of the selected layer', async () => {
    const store = editor();
    const id = add(store, 'RECTANGLE', { width: 160, height: 90 });
    const { post } = await run('pattern-maker', store);
    for (const kind of ['dots', 'grid', 'stripes', 'chequers', 'zigzag', 'waves', 'crosses', 'triangles']) {
      store.getState().setSelection([id]);
      await settle();
      await post({ type: 'add', kind, step: 24, weight: 2, colour: '#5b5bd6', background: '#ffffff' });
      const made = named(store, `Pattern, ${kind}`)[0]!;
      expect(made).toMatchObject({ width: 160, height: 90 });
      expect(Object.values(docOf(store).nodes).filter((node) => (node as LayerNode).parentId === made.id)).toHaveLength(2);
    }
  });

  it('"Icon inserter" puts an icon in the middle of the selected frame', async () => {
    const store = editor();
    const frame = add(store, 'FRAME', { width: 100, height: 100 });
    store.getState().setSelection([frame]);
    const { post } = await run('icon-inserter', store);
    await post({ type: 'insert', name: 'Plus', body: '<path d="M5 12h14"/><path d="M12 5v14"/>', size: 48, stroke: 2, colour: '#ff0000' });
    const icon = named(store, 'Icon / Plus')[0]!;
    expect(icon).toMatchObject({ parentId: frame, x: 26, y: 26, width: 48, height: 48 });
    const parts = (Object.values(docOf(store).nodes) as LayerNode[]).filter((node) => node.parentId === icon.id);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toMatchObject({ strokeWeight: 4 });
  });

  it('"QR code" makes the code of the standard\'s size, and refuses what does not fit', async () => {
    const store = editor();
    const { post, last } = await run('qr-code', store);
    const base = { type: 'preview', level: 'M', size: 200, colour: '#000000', background: '#ffffff' };
    await post({ ...base, text: 'HELLO' });
    expect(last('preview').note).toBe('21 × 21 squares');
    await post({ ...base, text: 'é'.repeat(100) });
    expect(last('preview').note).toBe('57 × 57 squares');
    await post({ ...base, text: 'x'.repeat(3000) });
    expect(last('preview').svg).toBeNull();
    await post({ ...base, type: 'add', text: 'HELLO' });
    expect(named(store, 'QR code, HELLO')).toHaveLength(1);
  });
});

describe('the community widgets', () => {
  async function widget(slug: string, id: string) {
    const store = editor();
    const bundle = community(slug);
    const sent: Record<string, unknown>[] = [];
    const begin = (): FakeSandbox => startFake(bundle, null, { store, showUI: () => undefined, closeUI: () => undefined, postToUI: (message) => void sent.push(message as Record<string, unknown>) });
    let sandbox = begin();
    await sandbox.session.ready;
    const frame = await placeWidget(store, sandbox.session, bundle.manifest, id, { x: 0, y: 0 }, pageOf(store));
    const data = () => (layer(store, frame) as { widget?: NonNullable<Parameters<typeof drawWidget>[4]> & { state: any; version: number; handlers: Record<string, string> } }).widget!;
    /** Clicks the part at a path, or the nth part with a handler. */
    const click = async (handler: string, nth = 0): Promise<void> => {
      // Saving its texts closes a widget's plugin; the app starts it again at the next click.
      if (sandbox.session.closed) sandbox = begin();
      const path = Object.entries(data().handlers).filter(([, name]) => name === handler)[nth]![0];
      await runWidgetClick(store, sandbox.session, 'Click', { frameId: frame, widget: data() as never, handler, path });
    };
    /** Presses Edit, and saves these texts in the window. */
    const edit = async (values: Record<string, string>): Promise<Record<string, any>> => {
      await click('edit');
      await settle();
      const fields = sent.at(-1)!;
      sandbox.session.emit('message', { type: 'save', values });
      await settle(200);
      expect(sandbox.session.closed).toBe(true);
      return fields;
    };
    return { store, edit, state: () => data().state, click };
  }

  it('"Checklist" ticks, adds and removes, and keeps what was typed in its window', async () => {
    const { store, state, click, edit } = await widget('checklist', 'checklist');
    const fields = await edit({ 'Item 1': 'Buy milk', Title: 'Shopping' });
    expect(fields.fields[0]).toEqual({ name: 'Title', label: 'Title', value: 'Checklist' });
    expect((named(store, 'Item 1')[0] as TextNode).characters).toBe('Buy milk');
    await click('toggle');
    expect(state()).toMatchObject({ title: 'Shopping', items: [{ text: 'Buy milk', done: true }, { done: true }, { done: false }] });
    await click('add');
    await click('remove', 1);
    expect(state().items.map((item: { text: string }) => item.text)).toEqual(['Buy milk', 'Add more below', 'New item']);
    store.getState().undo();
    expect(state().items).toHaveLength(4);
  });

  it('"Progress tracker" goes to the step clicked, and back a step from the one it is at', async () => {
    const { state, click } = await widget('progress-tracker', 'progress');
    await click('set', 6);
    expect(state().value).toBe(7);
    await click('set', 6);
    expect(state().value).toBe(6);
  });

  it('"Dot voting" counts votes and reactions', async () => {
    const vote = await widget('dot-voting', 'dot-vote');
    await vote.click('vote', 1);
    await vote.click('vote', 1);
    await vote.click('less', 1);
    await vote.click('less', 0);
    expect(vote.state().ideas.map((idea: { votes: number }) => idea.votes)).toEqual([0, 1, 0]);
    await vote.click('clear');
    expect(vote.state().ideas[1].votes).toBe(0);
    const reactions = await widget('dot-voting', 'reactions');
    await reactions.click('react', 2);
    expect(reactions.state().counts).toEqual([0, 0, 1, 0, 0, 0]);
  });

  it('"Status label" goes round its statuses, and "Simple table" grows and shrinks with its cells kept', async () => {
    const label = await widget('status-label', 'status');
    for (let i = 0; i < 5; i++) await label.click('next');
    expect(label.state()).toEqual({ status: 0 });
    const table = await widget('simple-table', 'table');
    await table.edit({ 'Cell 2.2': 'Ada', 'Cell 1.3': '' });
    await table.click('addRow');
    await table.click('addColumn');
    expect(table.state().cells).toHaveLength(4);
    expect(table.state().cells[1].slice(0, 2)).toEqual(['Press Edit', 'Ada']);
    expect(table.state().cells[0]).toHaveLength(4);
    await table.click('removeRow');
    await table.click('removeColumn');
    expect(table.state().cells).toHaveLength(3);
  });
});
