import { describe, expect, it } from 'vitest';
import { addLayer, createDocument, parseFile, parseFileInTurns, toFile, type NodeId } from './core';

describe('a file parsed in turns', () => {
  const times = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
  const file = (): { raw: { document: { nodes: Record<NodeId, Record<string, unknown>> } }; ids: NodeId[] } => {
    let doc = createDocument('Test');
    const page = Object.keys(doc.nodes)[0] as NodeId;
    const ids: NodeId[] = [];
    for (let i = 0; i < 600; i++) {
      const made = addLayer(doc, i % 3 === 0 ? 'TEXT' : 'RECTANGLE', page, { x: i });
      doc = made.doc;
      ids.push(made.id);
    }
    return { raw: JSON.parse(JSON.stringify(toFile(doc, times))), ids };
  };

  it('is what it is parsed at once', async () => {
    const { raw } = file();
    const once = parseFile(raw);
    expect(once.repairs).toEqual([]);
    expect(await parseFileInTurns(raw)).toEqual(once);
  });

  it('is repaired the same, and says the same about it', async () => {
    const { raw, ids } = file();
    const [a, b, c] = ids as [NodeId, NodeId, NodeId];
    (raw.document.nodes[a] as Record<string, unknown>).opacity = 7;
    (raw.document.nodes[b] as Record<string, unknown>).parentId = 'nowhere';
    delete (raw.document.nodes[c] as Record<string, unknown>).fills;
    const once = parseFile(raw);
    expect(once.repairs).toEqual(['2 layer(s) had missing or out-of-range values that were reset.', '1 layer(s) with a missing or invalid parent were moved to the first page.']);
    expect(await parseFileInTurns(raw)).toEqual(once);
  });

  it('refuses what is not a file', async () => {
    await expect(parseFileInTurns({})).rejects.toThrow('This is not an Evora file.');
  });
});
