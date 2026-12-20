import { describe, expect, it } from 'vitest';
import { createDocument, hitGuide, removeVertices, repairDocument, segmentCubic, cubicAt, type Guide, type VectorNetwork } from './core';

describe('typed, locked and coloured guides', () => {
  it('a locked guide is not picked on the canvas', () => {
    const guides: Guide[] = [
      { axis: 'X', position: 100, locked: true },
      { axis: 'X', position: 300 },
    ];
    expect(hitGuide(guides, { x: 101, y: 0 }, 4)).toBeNull();
    expect(hitGuide(guides, { x: 299, y: 0 }, 4)).toBe(1);
  });

  it('validation keeps lock and colour, drops bad colours', () => {
    const doc = createDocument('T');
    const raw = JSON.parse(JSON.stringify(doc));
    const pageId = Object.keys(raw.nodes).find((id) => raw.nodes[id].type === 'PAGE')!;
    raw.nodes[pageId].guides = [
      { axis: 'Y', position: 10, locked: true, color: '#00ff00' },
      { axis: 'X', position: 5, color: 'red' },
    ];
    const guides = (repairDocument(raw).doc.nodes[pageId] as unknown as { guides: Guide[] }).guides;
    expect(guides).toEqual([
      { axis: 'Y', position: 10, locked: true, color: '#00ff00' },
      { axis: 'X', position: 5 },
    ]);
  });
});

describe('deleting a point refits the curve', () => {
  it('keeps a half circle round when its middle point is removed', () => {
    // A half circle of radius 100 as two quarter arcs.
    const k = 55.23;
    const network: VectorNetwork = {
      vertices: [
        { x: 0, y: 100 },
        { x: 100, y: 0 },
        { x: 200, y: 100 },
      ],
      segments: [
        { start: 0, end: 1, tangentStart: { x: 0, y: -k }, tangentEnd: { x: -k, y: 0 } },
        { start: 1, end: 2, tangentStart: { x: k, y: 0 }, tangentEnd: { x: 0, y: -k } },
      ],
    };
    const healed = removeVertices(network, [1]);
    expect(healed.segments.length).toBe(1);
    const mid = cubicAt(segmentCubic(healed, 0), 0.5);
    // Without the refit the middle would sink to y ≈ 58; with it the arc stays near its top.
    expect(mid.x).toBeCloseTo(100, 0);
    expect(mid.y).toBeLessThan(12);
  });
});
