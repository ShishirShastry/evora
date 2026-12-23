import { describe, expect, it } from 'vitest';
import { transformSource } from './transform';

const texts = (source: string, file = 'src/ui/Sample.tsx'): string[] => transformSource(file, source).texts.flatMap((text) => text.forms);
const code = (source: string, file = 'src/ui/Sample.tsx'): string => transformSource(file, source).code?.toString() ?? source;

describe('finding the texts of the interface', () => {
  it('takes the words between tags and in attributes people read, and leaves the rest', () => {
    const source = `export const A = () => <button className="flex items-center" title="Close window" data-kind="Some thing">Close</button>;`;
    expect(texts(source)).toEqual(['Close window', 'Close']);
    expect(code(source)).toContain('className="flex items-center"');
    expect(code(source)).toContain('title={__t("Close window")}');
  });

  it('makes one text with its values in place of a template or a sentence', () => {
    expect(texts('export const f = (name: string, n: number) => { toast(`Copied ${name} to page ${n}.`); };')).toEqual(['Copied {0} to page {1}.']);
    expect(texts('export const A = ({ name }: { name: string }) => <p>Delete <strong>{name}</strong> for good?</p>;')).toEqual(['Delete {0} for good?']);
  });

  it('gives each ending of a word a text of its own', () => {
    const source = `export const A = ({ n }: { n: number }) => <p>{n} layer{n === 1 ? '' : 's'} selected</p>;`;
    expect(texts(source)).toEqual(['{0} layer selected', '{0} layers selected']);
  });

  it('leaves what the code relies on: comparisons, keys, names of commands and steps in the history', () => {
    const source = `
      export function f(kind: string, store: Store) {
        if (kind === 'Rename layer') store.apply('Rename layer', () => undefined);
        return ['Enter key', 'Escape key'].includes(kind) ? { id: 'some words', type: 'Other words' } : null;
      }`;
    expect(texts(source, 'src/ui/sample.ts')).toEqual([]);
  });

  it('takes the parts of a text that is joined, but not the class names', () => {
    expect(texts("export const f = (library: string) => ['ev-row', `From the library “${library}”.`].filter(Boolean).join(' ');", 'src/ui/sample.ts')).toEqual(['From the library “{0}”.']);
  });

  it('lets the language decide about capitals in words that are shown, and nowhere else', () => {
    expect(code('export const A = (p: { name: string }) => <p title={`Add ${p.name.toLowerCase()}`} />;')).toContain('__l(p.name)');
    const plain = `
      export function f(query: string, shape: string) {
        const wanted = query.trim().toLowerCase();
        const tool = { icon: 'shape', command: \`tool.shape.\${shape.toLowerCase()}\` };
        return [wanted, tool, query.toLowerCase()];
      }`;
    expect(code(plain)).not.toContain('__l(');
  });

  it('leaves CSS and selectors', () => {
    expect(texts(`const A = 'input:not([type="checkbox"]), [contenteditable="true"] and more';`)).toEqual([]);
    expect(texts('const A = <style>{`[data-mode="true"] canvas { cursor: ${cursor} !important; }`}</style>;')).toEqual([]);
  });

  it('takes words marked as such, and messages that have code in them, by the function they are given to', () => {
    expect(texts("const KINDS = { FRAME: phrase('frame') }; export const f = (n: string) => phrase(`Undid: ${n}`);", 'src/ui/sample.ts')).toEqual(['frame', 'Undid: {0}']);
    expect(texts("export function f(this: Parser, tag: string) { this.mistake(`<${tag}> is not closed.`); this.note(`<${tag}> is a tag.`); }", 'src/core/sample.ts')).toEqual(['<{0}> is not closed.']);
  });

  it('takes only errors and remarks from the files that are not the interface', () => {
    const source = `
      const name = 'Drop shadow';
      export function read(warnings: Set<string>) { warnings.add('Masks were left out.'); throw new Error('This file is damaged.'); }`;
    expect(texts(source, 'src/core/sample.ts')).toEqual(['Masks were left out.', 'This file is damaged.']);
  });

  it('writes the meaning of an ambiguous word into its text', () => {
    expect(texts('export const A = () => <span title="Fit" />;', 'src/ui/panels/PaintList.tsx')).toEqual(['Fit##how an image fits: all of it shows']);
  });
});
