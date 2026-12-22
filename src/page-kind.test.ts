import { describe, expect, it } from 'vitest';
import { addPage, createDocument, duplicatePage, fileKind, getPages, pageKindById, parseFile, serializeFile, toFile } from './core';
import { createFile, listFiles, openFile } from './persistence/files';
import { MemoryStorage } from './persistence/storage';

const meta = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };

describe('kinds of file', () => {
  it('leaves a design without a kind, and names a file after its kind', () => {
    const design = createDocument();
    expect(fileKind(design)).toBe('DESIGN');
    expect('pageKind' in (getPages(design)[0] as object)).toBe(false);
    expect(design.name).toBe('Untitled');
    const board = createDocument(undefined, 'WHITEBOARD');
    expect(fileKind(board)).toBe('WHITEBOARD');
    expect(board.name).toBe('Untitled whiteboard');
  });

  it('gives a page added to a whiteboard, or copied from one, the same kind', () => {
    const board = createDocument(undefined, 'WHITEBOARD');
    const added = addPage(board);
    expect(pageKindById(added.doc, added.id)).toBe('WHITEBOARD');
    const copy = duplicatePage(board, getPages(board)[0]!.id)!;
    expect(pageKindById(copy.doc, copy.id)).toBe('WHITEBOARD');
    const design = addPage(createDocument());
    expect(pageKindById(design.doc, design.id)).toBe('DESIGN');
  });

  it('keeps the kind in a saved file and drops one it does not know', () => {
    const board = createDocument('Ideas', 'WHITEBOARD');
    const text = serializeFile(toFile(board, meta));
    expect(fileKind(parseFile(JSON.parse(text)).file.document)).toBe('WHITEBOARD');
    expect(fileKind(parseFile(JSON.parse(text.replace('"WHITEBOARD"', '"TELEPATHY"'))).file.document)).toBe('DESIGN');
  });

  it('says the kind in the list of files, for designs too by leaving it out', async () => {
    const storage = new MemoryStorage();
    const board = await createFile(storage, undefined, 'WHITEBOARD');
    const design = await createFile(storage);
    const kinds = Object.fromEntries((await listFiles(storage)).map((file) => [file.id, file.kind]));
    expect(kinds).toEqual({ [board.id]: 'WHITEBOARD', [design.id]: undefined });
    expect(fileKind((await openFile(storage, board.id))!.doc)).toBe('WHITEBOARD');
  });
});
