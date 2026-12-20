import { describe, expect, it } from 'vitest';
import { addLayer, copyNodes, createDocument, getChildIds, getPages, solidPaint, type Document, type LayerNode, type LayerPatch, type NodeId } from './core';
import { copyProperties, looksLikeSvg, nodesFromLink, pasteOverSelection, pasteProperties, pasteToReplace, selectionLink, stripNodeLink } from './core/ops/pasteSpecial';
import { parseRoute } from './ui/App';
import { COMMANDS as commands } from './state/commands';

/** Paste to replace, paste over selection, copy and paste properties, links to layers, pasted SVG text. */

const RED = { r: 1, g: 0, b: 0 };
const BLUE = { r: 0, g: 0, b: 1 };

function setup(): { doc: Document; pageId: NodeId; frame: NodeId; a: NodeId; b: NodeId; c: NodeId } {
  let doc = createDocument('Paste');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const frame = addLayer(doc, 'FRAME', pageId, { name: 'Frame', x: 0, y: 0, width: 400, height: 400 } as LayerPatch);
  doc = frame.doc;
  const a = addLayer(doc, 'RECTANGLE', frame.id, { name: 'A', x: 10, y: 10, width: 20, height: 20, fills: [solidPaint(RED)], cornerRadius: 4, strokeWeight: 3 } as LayerPatch);
  doc = a.doc;
  const b = addLayer(doc, 'ELLIPSE', frame.id, { name: 'B', x: 200, y: 200, width: 40, height: 40, fills: [solidPaint(BLUE)] } as LayerPatch);
  doc = b.doc;
  const c = addLayer(doc, 'RECTANGLE', frame.id, { name: 'C', x: 300, y: 50, width: 10, height: 10 } as LayerPatch);
  return { doc: c.doc, pageId, frame: frame.id, a: a.id, b: b.id, c: c.id };
}

const layer = (doc: Document, id: NodeId): LayerNode => doc.nodes[id] as LayerNode;

describe('paste to replace', () => {
  it('puts the copy where the target was, in its place in the list, and removes the target', () => {
    const { doc, frame, a, b, c } = setup();
    const payload = copyNodes(doc, [a])!;
    const out = pasteToReplace(doc, payload, [b]);
    expect(out.ids).toHaveLength(1);
    expect(out.doc.nodes[b]).toBeUndefined();
    const copy = layer(out.doc, out.ids[0] as NodeId);
    expect(copy.name).toBe('A');
    expect(copy.parentId).toBe(frame);
    // Centred where B was: B's centre is (220, 220), A is 20 wide.
    expect(copy.x).toBeCloseTo(210);
    expect(copy.y).toBeCloseTo(210);
    // B was second of three; the copy is too.
    expect(getChildIds(out.doc, frame)).toEqual([a, out.ids[0], c]);
  });
});

describe('paste over selection', () => {
  it('centres the copy over everything selected', () => {
    const { doc, pageId, a, b, c } = setup();
    const payload = copyNodes(doc, [c])!;
    const out = pasteOverSelection(doc, payload, [a, b], pageId);
    const copy = layer(out.doc, out.ids[0] as NodeId);
    // A and B together span (10,10)–(240,240): centre (125, 125).
    expect(copy.x + copy.width / 2).toBeCloseTo(125);
    expect(copy.y + copy.height / 2).toBeCloseTo(125);
  });
});

describe('copy and paste properties', () => {
  it('pastes the look each target can take', () => {
    const { doc, a, b } = setup();
    const look = copyProperties(layer(doc, a));
    expect(look.fills).toEqual([solidPaint(RED)]);
    const out = pasteProperties(doc, [b], look);
    expect(layer(out, b).fills).toEqual([solidPaint(RED)]);
    expect(layer(out, b).strokeWeight).toBe(3);
    // An ellipse has no corners to take.
    expect('cornerRadius' in layer(out, b)).toBe(false);
    // Only the chosen ones.
    const fillsOnly = pasteProperties(doc, [b], { ...look, fills: [solidPaint(BLUE)], strokeWeight: 9 }, ['fills']);
    expect(layer(fillsOnly, b).strokeWeight).toBe(layer(doc, b).strokeWeight);
  });
});

describe('links to layers', () => {
  it('writes and reads a link, and the route ignores the layers', () => {
    const link = selectionLink('https://evora.example/#/file/abc123', ['n1', 'n2']);
    expect(link).toBe('https://evora.example/#/file/abc123/node/n1,n2');
    expect(selectionLink(link, ['n3'])).toBe('https://evora.example/#/file/abc123/node/n3');
    expect(nodesFromLink('#/file/abc123/node/n1,n2')).toEqual(['n1', 'n2']);
    expect(nodesFromLink('#/file/abc123')).toEqual([]);
    expect(stripNodeLink('#/doc/xyz/node/n1')).toBe('#/doc/xyz');
    expect(parseRoute('#/file/abc123/node/n1')).toEqual({ screen: 'file', id: 'abc123' });
    expect(parseRoute('#/doc/xyz/node/n1')).toMatchObject({ screen: 'doc', id: 'xyz' });
  });
});

describe('pasted SVG text', () => {
  it('knows SVG text from other text', () => {
    expect(looksLikeSvg('<svg xmlns="http://www.w3.org/2000/svg"></svg>')).toBe(true);
    expect(looksLikeSvg('<?xml version="1.0"?>\n<!-- made by hand -->\n<svg width="1">')).toBe(true);
    expect(looksLikeSvg('Hello <svg>')).toBe(false);
  });
});

describe('commands', () => {
  it('has the new commands, each with a shortcut of its own', () => {
    const ids = ['edit.pasteToReplace', 'edit.pasteOverSelection', 'edit.copyProperties', 'edit.pasteProperties', 'edit.copyLink'];
    for (const id of ids) expect(commands.find((command) => command.id === id)).toBeTruthy();
    const keys = commands.flatMap((command) => (command.keys ?? []).map((key) => JSON.stringify(key)));
    expect(new Set(keys).size).toBe(keys.length);
  });
});
