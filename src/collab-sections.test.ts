import { describe, expect, it } from 'vitest';
import { addLayer, createDocument, getPages, type FrameNode, type NodeId } from './core';
import { canWrapInSection, isSection, wrapInSection, wrapSelectionInSection } from './state/sections';
import { createEditorStore } from './state/editorStore';
import { repairDocument } from './core';

function page() {
  const doc = createDocument('Sections');
  const pageId = getPages(doc)[0]?.id as NodeId;
  const a = addLayer(doc, 'RECTANGLE', pageId, { x: 100, y: 100, width: 50, height: 50 });
  const b = addLayer(a.doc, 'FRAME', pageId, { x: 300, y: 200, width: 100, height: 100 });
  const inner = addLayer(b.doc, 'RECTANGLE', b.id, { x: 10, y: 10, width: 10, height: 10 });
  return { doc: inner.doc, pageId, a: a.id, b: b.id, inner: inner.id };
}

describe('sections', () => {
  it('wraps top-level layers in a section round them, keeping their place', () => {
    const { doc, a, b, pageId } = page();
    const out = wrapInSection(doc, [a, b]);
    expect(out).not.toBeNull();
    const section = out?.doc.nodes[out.id] as FrameNode;
    expect(isSection(section)).toBe(true);
    expect(section).toMatchObject({ parentId: pageId, name: 'Section 1', x: 60, y: 60, width: 380, height: 280, clipsContent: false });
    expect(out?.doc.nodes[a]).toMatchObject({ parentId: out?.id, x: 40, y: 40 });
    // A second one is numbered on, and can sit in the first.
    const nested = wrapInSection(out?.doc as never, [a]);
    expect(nested?.doc.nodes[nested.id]).toMatchObject({ name: 'Section 2', parentId: out?.id, x: 0, y: 0 });
  });

  it('only wraps layers on a page or in a section', () => {
    const { doc, a, b, inner } = page();
    expect(canWrapInSection(doc, [inner])).toBe(false);
    expect(canWrapInSection(doc, [a, inner])).toBe(false);
    expect(canWrapInSection(doc, [a, b])).toBe(true);
    expect(canWrapInSection(doc, [])).toBe(false);
  });

  it('is one undo step and selects the section; a section survives validation', () => {
    const { doc, a } = page();
    const store = createEditorStore(doc);
    store.getState().setSelection([a]);
    const id = wrapSelectionInSection(store) as NodeId;
    expect(store.getState().selection).toEqual([id]);
    const checked = repairDocument(JSON.parse(JSON.stringify(store.getState().doc)));
    expect(checked.repairs).toEqual([]);
    expect((checked.doc.nodes[id] as FrameNode).kind).toBe('SECTION');
    store.getState().undo();
    expect(store.getState().doc.nodes[id]).toBeUndefined();
  });
});

describe('sections in .fig files', () => {
  // Evora's .fig writer uses Figma's own schema, which has the SECTION node type: a section is written as one and read back as one.
  it('are written as sections, keeping their layers and name', async () => {
    const { readFig, writeFig } = await import('./core');
    const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
    const { approximateMeasurer, sha256Hex } = await import('./core');
    const env = {
      inflateRaw: async (bytes: Uint8Array) => new Uint8Array(zlib.inflateRawSync(bytes)),
      deflateRaw: async (bytes: Uint8Array) => new Uint8Array(zlib.deflateRawSync(bytes)),
      sha256Hex,
      measurer: approximateMeasurer,
    };
    const { doc, a } = page();
    const wrapped = wrapInSection(doc, [a]);
    const { bytes } = await writeFig(wrapped?.doc as never, {}, env as never);
    const read = await readFig(bytes, 'Sections', env as never);
    const frame = Object.values(read.doc.nodes).find((node) => node.name === 'Section 1');
    expect(frame).toMatchObject({ type: 'FRAME', kind: 'SECTION', clipsContent: false });
    expect(Object.values(read.doc.nodes).filter((node) => node.type !== 'PAGE' && node.parentId === frame?.id)).toHaveLength(1);
    expect(read.notConverted).toEqual([]);
  });
});
