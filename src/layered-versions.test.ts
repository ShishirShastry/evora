import { describe, expect, it } from 'vitest';
import { addLayer, approximateMeasurer, changedIds, createDocument, getChildIds, getPages, patchNode, setNodes, type Document, type NodeId } from './core/index';
import { copyNodes, idsOf, isLayered, overLayers } from './core/document/changes';
import { Draft } from './core/document/draft';
import { throughVersions } from './core/document/mutate';
import { knownInOrder } from './core/layout/autoLayout';
import { restoreLayout } from './core/layout/restore';

/** A document of more layers than are copied one by one, with a row that hugs what is in it. */
function large(): { doc: Document; row: NodeId; ids: NodeId[] } {
  let doc = createDocument();
  const page = getPages(doc)[0]!.id;
  const frame = addLayer(doc, 'FRAME', page, { width: 100, height: 100, layoutMode: 'HORIZONTAL', layoutSizingHorizontal: 'HUG', itemSpacing: 10 } as never);
  doc = frame.doc;
  const first = addLayer(doc, 'RECTANGLE', page, { width: 10, height: 10 });
  doc = first.doc;
  const model = doc.nodes[first.id]!;
  doc = setNodes(doc, Object.fromEntries(Array.from({ length: 1500 }, (_, i) => [`r${i}`, { ...model, id: `r${i}` }])));
  return { doc, row: frame.id, ids: Array.from({ length: 1500 }, (_, i) => `r${i}`) };
}

describe('versions laid over another', () => {
  it('are made only inside such a pass, and never leave it', () => {
    const { doc } = large();
    expect(isLayered(copyNodes(doc.nodes))).toBe(false);
    let between: Document | null = null;
    const out = throughVersions(() => {
      between = patchNode(doc, 'r1', { x: 5 });
      return patchNode(between, 'r2', { x: 6 });
    });
    expect(isLayered(between!.nodes)).toBe(true);
    expect(isLayered(out.nodes)).toBe(false);
    expect(Object.keys(out.nodes)).toEqual(Object.keys(doc.nodes));
    expect(out).toEqual(patchNode(patchNode(doc, 'r1', { x: 5 }), 'r2', { x: 6 }));
    expect(changedIds(doc.nodes, out.nodes).sort()).toEqual(['r1', 'r2']);
    expect(changedIds(between!.nodes, out.nodes)).toEqual(['r2']);
  });

  it('keep the order of the layers when some are added and removed, numbers for names included', () => {
    const { doc } = large();
    const model = doc.nodes.r1!;
    const steps = (): Document => {
      let next = setNodes(doc, { zz: { ...model, id: 'zz' }, 7: { ...model, id: '7' } });
      next = setNodes(next, { r3: null, zz: null });
      next = setNodes(next, { r3: { ...model, id: 'r3' }, b: { ...model, id: 'b' } });
      const draft = new Draft(next);
      draft.set({ c: { ...model, id: 'c' }, r4: { ...model, id: 'r4', x: 9 } as never });
      draft.set({ r5: null, c: null });
      draft.set({ d: { ...model, id: 'd' } });
      return draft.done();
    };
    const layered = throughVersions(steps);
    const plain = steps();
    expect(Object.keys(layered.nodes)).toEqual(Object.keys(plain.nodes));
    expect(idsOf(layered.nodes)).toEqual(Object.keys(plain.nodes));
    expect(layered).toEqual(plain);
    expect('r5' in layered.nodes).toBe(false);
    for (const page of getPages(plain)) expect(getChildIds(layered, page.id)).toEqual(getChildIds(plain, page.id));
  });

  it('are given up when the pass fails', () => {
    const { doc } = large();
    expect(() => overLayers(() => { throw new Error('stopped'); })).toThrow('stopped');
    expect(isLayered(copyNodes(doc.nodes))).toBe(false);
  });

  it('give a layout that is a whole document', () => {
    const { doc, row } = large();
    const added = addLayer(doc, 'RECTANGLE', row, { width: 40, height: 20 });
    const out = restoreLayout(doc, added.doc, approximateMeasurer);
    expect(isLayered(out.nodes)).toBe(false);
    expect(Object.keys(out.nodes)).toHaveLength(Object.keys(doc.nodes).length + 1);
    expect(out.nodes[row]).toMatchObject({ width: 40 });
  });
});

describe('a drag in a large file that was just opened', () => {
  it('puts in order what was out of order, at every step, and lays the whole file out once', () => {
    const { doc: base, row } = large();
    const inside = addLayer(base, 'RECTANGLE', row, { x: 77, y: 5, width: 40, height: 20 });
    // As read from storage: no history, and a row that does not hug what is in it.
    const opened: Document = { ...inside.doc, nodes: { ...inside.doc.nodes } };
    for (const width of [10, 60, 30]) {
      const step = restoreLayout(opened, patchNode(opened, 'r9', { width }), approximateMeasurer);
      expect(step.nodes[row]).toMatchObject({ width: 40 });
      expect(step.nodes[inside.id]).toMatchObject({ x: 0, y: 0 });
      expect(step.nodes.r9).toMatchObject({ width });
      expect(knownInOrder(opened, approximateMeasurer)).toBe(true);
    }
    const wider = restoreLayout(opened, patchNode(opened, inside.id, { width: 90 }), approximateMeasurer);
    expect(wider.nodes[row]).toMatchObject({ width: 90 });
    expect(opened.nodes[row]).toMatchObject({ width: 100 });
  });
});
