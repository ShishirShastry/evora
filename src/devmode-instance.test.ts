import { describe, expect, it } from 'vitest';
import { addComponentProp, addLayer, approximateMeasurer, bindProp, createComponent, createDocument, createInstance, getPages, instanceChanges, mirrorId, outermostInstance, patchNode, restoreLayout, setInstanceProp, setLayerBox, swapInstances, type Document, type NodeId } from './core';

/** An instance beside its main component: what was changed in it, in words, and the component's way of it. */

const solid = (r: number, g: number, b: number) => ({ type: 'SOLID' as const, color: { r, g, b }, opacity: 1, visible: true });

function card() {
  let doc: Document = createDocument('Compare');
  const page = getPages(doc)[0]!.id;
  const put = (change: (d: Document) => Document): void => {
    doc = restoreLayout(doc, change(doc), approximateMeasurer);
  };
  const add = (type: Parameters<typeof addLayer>[1], parent: NodeId, props: object): NodeId => {
    let id = '';
    put((d) => {
      const out = addLayer(d, type, parent, props as never);
      id = out.id;
      return out.doc;
    });
    return id;
  };
  const icon = (name: string, x: number): NodeId => {
    const id = add('FRAME', page, { name, x, y: 500, width: 24, height: 24 });
    add('RECTANGLE', id, { name: `${name} shape`, width: 20, height: 20 });
    put((d) => createComponent(d, [id])!.doc);
    return id;
  };
  const [star, moon] = [icon('Star', 0), icon('Moon', 100)];
  const main = add('FRAME', page, { name: 'Card', width: 200, height: 100, fills: [solid(1, 1, 1)] });
  const title = add('TEXT', main, { name: 'Title', characters: 'Title' });
  const label = add('TEXT', main, { name: 'Label', characters: 'Label', y: 30 });
  const badge = add('RECTANGLE', main, { name: 'Badge', x: 100, width: 20, height: 20 });
  let nested = '';
  put((d) => {
    const out = createInstance(d, star, { parentId: main, at: { x: 150, y: 10 } })!;
    nested = out.id;
    return out.doc;
  });
  put((d) => createComponent(d, [main])!.doc);
  let prop = '';
  put((d) => {
    const out = addComponentProp(d, main, 'TEXT', 'Caption')!;
    prop = out.id;
    return bindProp(out.doc, label, 'TEXT', prop);
  });
  let instance = '';
  put((d) => {
    const out = createInstance(d, main)!;
    instance = out.id;
    return out.doc;
  });
  return { page, put, main, title, label, badge, nested, star, moon, prop, instance, at: (source: NodeId) => mirrorId(instance, source), get doc() { return doc; } };
}

describe('an instance compared with its main component', () => {
  it('says nothing of an instance as it was placed', () => {
    const c = card();
    expect(instanceChanges(c.doc, c.instance, approximateMeasurer)!.changes).toEqual([]);
    expect(instanceChanges(c.doc, c.badge, approximateMeasurer)).toBeNull();
  });

  it('lists text, colour, size, visibility, a swapped part and properties, each once', () => {
    const c = card();
    c.put((d) => patchNode(d, c.at(c.title), { characters: 'Hello' }));
    c.put((d) => patchNode(d, c.instance, { fills: [solid(1, 0, 0)] }));
    c.put((d) => patchNode(d, c.at(c.badge), { visible: false }));
    c.put((d) => setLayerBox(d, c.instance, { width: 300 }));
    c.put((d) => swapInstances(d, [c.at(c.nested)], c.moon));
    c.put((d) => setInstanceProp(d, [c.instance], c.prop, 'New'));
    const kept = c.doc;
    const { before, changes } = instanceChanges(c.doc, c.instance, approximateMeasurer)!;
    expect(changes.map((change) => [change.kind, change.layerName, change.label, change.before, change.after])).toEqual([
      ['PROPERTY', 'Card', 'Caption', 'Label', 'New'],
      ['SIZE', 'Card', 'Size', '200 × 100', '300 × 100'],
      ['COLOUR', 'Card', 'Fill', '#FFFFFF', '#FF0000'],
      ['TEXT', 'Title', 'Text', 'Title', 'Hello'],
      ['VISIBILITY', 'Badge', 'Visibility', 'Shown', 'Hidden'],
      ['SWAP', changes[5]!.layerName, 'Swapped', 'Star', 'Moon'],
    ]);
    // The other side is the instance in its place with nothing changed; the file is as it was.
    expect(before.nodes[c.instance]).toMatchObject({ width: 200, x: (c.doc.nodes[c.instance] as { x: number }).x });
    expect(before.nodes[c.at(c.title)]).toMatchObject({ characters: 'Title' });
    expect(c.doc).toBe(kept);
    // Asked about one layer of it: that layer's changes.
    expect(instanceChanges(c.doc, c.at(c.title), approximateMeasurer)!.changes.map((change) => change.label)).toEqual(['Text']);
  });

  it('knows the instance on the page from one inside it', () => {
    const c = card();
    expect(outermostInstance(c.doc, c.at(c.nested))?.id).toBe(c.instance);
    expect(outermostInstance(c.doc, c.nested)?.id).toBe(c.nested);
    expect(outermostInstance(c.doc, c.title)).toBeNull();
  });
});
