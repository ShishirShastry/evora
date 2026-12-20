// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createDocument, getPages, addLayer, solidPaint, type Document, type LayerPatch, type NodeId } from '../../core';
import { codeFor } from './InspectPanel';
import { DEV_SETTINGS_KEY, getDevSettings, parseDevSettings, resetDevSettings, setDevSettings } from './devSettings';
import { Markdown } from './Markdown';

describe('developer mode settings', () => {
  it('keep the language, scope and units across selections and visits', () => {
    localStorage.clear();
    resetDevSettings();
    expect(getDevSettings()).toMatchObject({ target: 'CSS', scope: 'LAYER', options: { cssUnit: 'px', colorFormat: 'HEX' } });
    setDevSettings({ target: 'FLUTTER', options: { cssUnit: 'rem', remBase: 10 } });
    resetDevSettings();
    expect(getDevSettings()).toMatchObject({ target: 'FLUTTER', options: { cssUnit: 'rem', remBase: 10, colorFormat: 'HEX' } });
    expect(JSON.parse(localStorage.getItem(DEV_SETTINGS_KEY) ?? '{}').target).toBe('FLUTTER');
    expect(parseDevSettings('{not json')).toMatchObject({ target: 'CSS' });
    expect(parseDevSettings(JSON.stringify({ target: 'COBOL', scope: 'FRAME' }))).toMatchObject({ target: 'CSS', scope: 'FRAME' });
  });

  it('writes the code of each target from the panel', () => {
    let doc: Document = createDocument('Panel');
    const pageId = (getPages(doc)[0] as { id: NodeId }).id;
    const out = addLayer(doc, 'FRAME', pageId, { width: 100, height: 50, name: 'Card', fills: [solidPaint({ r: 1, g: 1, b: 1 })] } as LayerPatch);
    doc = out.doc;
    const options = getDevSettings().options;
    expect(codeFor(doc, out.id, 'CSS', false, { ...options, cssUnit: 'px' })).toContain('width: 100px;');
    expect(codeFor(doc, out.id, 'TAILWIND', false, options)).toContain('w-[10rem]');
    expect(codeFor(doc, out.id, 'REACT', true, options)).toContain('export function Card()');
    expect(codeFor(doc, out.id, 'FLUTTER', true, options)).toContain('Container(');
  });
});

describe('notes in Markdown', () => {
  it('reads bold, italic, code, safe links and lists, and never HTML', () => {
    const html = renderToStaticMarkup(<Markdown text={'**Bold** and *it* `code` [docs](https://example.com) [bad](javascript:alert(1))\n- one\n- two\n<b>raw</b>'} />);
    expect(html).toContain('<strong>Bold</strong>');
    expect(html).toContain('<em>it</em>');
    expect(html).toContain('<code');
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('<li>one</li><li>two</li>');
    expect(html).toContain('&lt;b&gt;raw&lt;/b&gt;');
  });
});
