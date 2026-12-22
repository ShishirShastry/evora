import { describe, expect, it, vi } from 'vitest';
import * as changes from './core/document/changes';
import * as C from './core/index';
import type { Document, FrameNode, LayerNode } from './core/document/schema';
import { normalizeGroups } from './core/ops/groups';
import { restoreLayout } from './core/layout/restore';

/** An icon made of combined shapes (one inside the other), and `count` instances of it, some at another size. */
function manyIcons(count: number): Document {
  let doc = C.createDocument('Icons');
  const page = C.getPages(doc)[0]!.id;
  const add = (type: 'FRAME' | 'ELLIPSE' | 'RECTANGLE', parent: string, props: object): string => {
    const out = C.addLayer(doc, type, parent, { constraints: { horizontal: 'SCALE', vertical: 'SCALE' }, ...props } as never);
    doc = out.doc;
    return out.id;
  };
  const frame = add('FRAME', page, { x: 0, y: 0, width: 24, height: 24 });
  const ring = [add('ELLIPSE', frame, { x: 2, y: 2, width: 18, height: 18 }), add('ELLIPSE', frame, { x: 6, y: 6, width: 10, height: 10 })];
  const inner = C.booleanNodes(doc, ring, 'SUBTRACT')!;
  doc = inner.doc;
  const bar = add('RECTANGLE', frame, { x: 14, y: 14, width: 9, height: 4 });
  const outer = C.booleanNodes(doc, [inner.id, bar], 'UNION')!;
  doc = outer.doc;
  const made = C.createComponent(doc, [frame])!;
  doc = made.doc;
  const placed = C.createInstance(doc, made.id, { parentId: page, at: { x: 0, y: 100 } })!;
  const instance = placed.doc.nodes[placed.id] as FrameNode;
  const nodes: Record<string, C.DesignNode> = { ...doc.nodes };
  for (let i = 0; i < count; i++) {
    const id = `icon${i}`.padEnd(16, '0');
    const size = i % 2 ? 24 : 48;
    nodes[id] = { ...instance, id, x: i * 60, width: size, height: size, order: `${instance.order}a${String(i).padStart(4, '0')}b` };
  }
  return restoreLayout(doc, { ...doc, nodes }, C.approximateMeasurer);
}

describe('many boolean groups', () => {
  it('gives every instance of an icon its own outline, at its own size', () => {
    const doc = manyIcons(6);
    const icons = Object.values(doc.nodes).filter((node) => node.type === 'BOOLEAN_OPERATION') as LayerNode[];
    const outer = icons.filter((node) => doc.nodes[node.parentId]?.type === 'FRAME');
    expect(outer).toHaveLength(7);
    expect(new Set(outer.map((node) => Math.round(node.width)))).toEqual(new Set([21, 42]));
    for (const node of outer) {
      const bounds = C.networkBounds((node as C.BooleanOperationNode).network)!;
      expect(bounds.width).toBeCloseTo(node.width, 2);
      expect(bounds.height).toBeCloseTo(node.height, 2);
    }
    expect(normalizeGroups(doc)).toBe(doc);
  });

  it('writes them all into the document in one go', () => {
    const doc = manyIcons(50);
    // Every shape in every icon is moved, so every group has to be fitted again.
    const nodes: Record<string, C.DesignNode> = {};
    for (const [id, node] of Object.entries(doc.nodes)) nodes[id] = node.type === 'ELLIPSE' ? { ...node, x: node.x + 1 } : node;
    const spy = vi.spyOn(changes, 'copyNodes');
    const next = normalizeGroups({ ...doc, nodes });
    expect(next.nodes).not.toBe(nodes);
    expect(spy).toHaveBeenCalledTimes(1);
    spy.mockRestore();
    expect(normalizeGroups(next)).toBe(next);
  });
});
