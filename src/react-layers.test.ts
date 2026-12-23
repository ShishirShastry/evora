import { readdirSync, readFileSync } from 'node:fs';
import { parseSync, transformSync } from 'rolldown/utils';
import { describe, expect, it } from 'vitest';
import {
  approximateMeasurer,
  bindableKeys,
  bindVariable,
  buildSite,
  CODE_CSP,
  codeDocument,
  codeOf,
  codePropsOf,
  componentProps,
  createCollection,
  createComponent,
  createDocument,
  createInstance,
  createLayer,
  createVariable,
  defaultSite,
  duplicateNodes,
  getDescendantIds,
  layerCode,
  layerCodeProps,
  pushOverridesToMain,
  readComponent,
  readFig,
  repairDocument,
  setVariableValue,
  sha256Hex,
  writeFig,
  type Document,
  type LayerNode,
  type NodeId,
} from './core';
import { CodeSyntaxError, jsxText, transformModule } from './core/code/jsx';
import { createEditorStore } from './state/editorStore';
import { NEW_REACT_CODE } from './ui/code/newReact';
import { savePropPicture, startCode, withCodeProp } from './state/codeLayers';

/** React components in code layers: JSX and TypeScript made into JavaScript, the props of a component, and what is kept of them. Running them is tested in a browser (e2e/react-layers.spec.ts). */

// The packages Vite is built on have a compiler, which only runs in Node: what it makes of the same source is what this one has to make.
type Tree = { type?: string; [key: string]: unknown };
const tree = (node: unknown): unknown => {
  if (Array.isArray(node)) return node.filter((entry: Tree | null) => entry?.type !== 'EmptyStatement').map(tree);
  if (node === null || typeof node !== 'object' || node instanceof RegExp) return typeof node === 'object' && node !== null ? String(node) : typeof node === 'bigint' ? String(node) : node;
  const from = node as Tree;
  if (from.type === 'ParenthesizedExpression') return tree(from.expression);
  const out: Tree = {};
  for (const key of Object.keys(from).sort()) if (!['start', 'end', 'range', 'shorthand', 'raw', 'loc', 'directive'].includes(key)) out[key] = tree(from[key]);
  const key = from.key as Tree | undefined;
  if (from.type === 'Property' && !from.computed && key?.type === 'Identifier') out.key = { type: 'Literal', value: key.name };
  // A block around one statement, which the other compiler adds for clearness.
  for (const part of ['consequent', 'alternate', 'body']) {
    const block = out[part] as Tree | undefined;
    if (block?.type === 'BlockStatement' && (block.body as unknown[]).length === 1 && !/Function|Try|Catch|Class/.test(String(from.type))) out[part] = (block.body as unknown[])[0];
  }
  const given = (out.arguments as Tree[] | undefined)?.[1];
  const properties = given?.properties as Tree[] | undefined;
  // {...props} alone may be handed on as it is.
  if (given?.type === 'ObjectExpression' && properties?.length === 1 && properties[0]?.type === 'SpreadElement') (out.arguments as unknown[])[1] = properties[0].argument;
  return out;
};
const parsed = (code: string): string => {
  const { errors, program } = parseSync('x.js', `async function* all() {${code}\n}`, {});
  if (errors.length > 0) throw new Error(`${errors[0]?.message}\n${code}`);
  return JSON.stringify(tree(program.body));
};
const END = '\nexport default function Zz() {}';
const mine = (source: string): string => transformModule(source + END).code.replace(/\n;__evora\.component = Zz;$/, '');
const theirs = (source: string): string => {
  const out = transformSync('x.tsx', `${source}\nfunction Zz() {}`, { lang: 'tsx', jsx: { runtime: 'classic', pragma: '__evora.h', pragmaFrag: '__evora.Fragment' }, typescript: { onlyRemoveTypeImports: true }, target: 'esnext' });
  if (out.errors.length > 0) throw new Error(`${out.errors[0]?.message}: ${source}`);
  return out.code;
};
const same = (source: string): void => expect(parsed(mine(source)), source).toBe(parsed(theirs(source)));

const CASES: Record<string, string[]> = {
  'generics against JSX': [
    'const f = <T,>(x: T) => x;',
    'const f = <T extends object>(x: T): T => x;',
    'const f = async <T,>(x: T) => <b>{x}</b>;',
    'const a = f<string>("x"), b = f<Array<Array<string>>>("x"), c = new Map<string, Set<number>>();',
    'const a = b < c, d = e > f; const g = h < i || j > (k);',
    'const x = a < b && c > d;',
    'const [s, setS] = useState<string | null>(null);',
    'const y = <Select<string> value="a" />;',
    'const t = tag<string>`x${1}`;',
    'const r = a?.<string>(1) ?? b?.[0]?.c!.d;',
  ],
  'casts and checks': [
    'const a = b as string; const c = { d: 1 } as const; const e = f satisfies G;',
    'const a = (b as unknown as C).d; const n = x as number < 5; const o = (x as any)?.y!;',
    'let v = a!; v! += 1; const w = a !== b; const z = a! !== b!;',
    'for (const k in o as Record<string, 1>) go(k as "a" | "b");',
    'const q = a as T | null ? 1 : 2;',
    'const a = b as string\nconst c = d as T\n;[1].map((x) => x)',
  ],
  'types on functions': [
    'function f(this: Window, a?: string, { b, c = 1 }: { b?: number; c: number } = {}, ...rest: string[]): asserts a is string {}',
    'const f = (a: string, b?: (x: number) => void): Promise<void> => {};',
    'const f = async (a: string): Promise<{ b: string }> => ({ b: a });',
    'const f = (x): x is string => true;',
    'function g(a: string): void;\nfunction g(a: number): void;\nfunction g(a: any) { return a; }',
    'const f = (a: { b: string; c(): void }[] = [], [d]: [string, number?]) => a;',
    'const x = a ? (b) : c; const y = a ? (b) => c : d; const z = a ? (b, c) : (d); const w = a ? (b): string => c : d;',
    'const x = a ? { b: (c) } : (d) => e; const y = a ? ((b): T => c) : d;',
    'const f = (\n  a: string,\n):\n  | string\n  | number => a;',
  ],
  'types as statements': [
    'type A = { a: string; b?: number } | null\ninterface B<T = {}> extends A, C<T> { (x: T): void; new (x: T): B; readonly [k: string]: T; get x(): T; m?<U>(u: U): void }\nlet type = 1; type = 2; let interface_ = type',
    'type F = new (...a: any[]) => object; type M = { readonly [K in keyof T as `get${K}`]-?: T[K] }; type C = T extends (infer U)[] ? U : never;',
    'type T1 = typeof a.b; type T2 = (typeof LIST)[number]["x"]; type T3 = [a: string, b?: number, ...c: X[]]; type T4 = -1 | 1n | `a${string}`; type T5 = abstract new () => void;',
    'let a = b\ninterface X {}\n(c)',
    'let a: string\n(b)',
    'declare const x: string; declare function y(): void; declare global { interface Window { a: 1 } } const z = 1;',
    'type G = <T>(x: T) => asserts x is T; type H = (a) => b; type I = (a | b)[]; type J = keyof typeof x; type K = unique symbol;',
  ],
  classes: [
    'class A<T> extends B<T> implements C, D<T> { private readonly a: string = "x"; static b?: number; #c = 1; declare d: string; constructor(a: string) { super(a); } get e(): number { return this.#c; } static { A.b = 1; } async *f<U>(x: U): AsyncGenerator<U> {} [key: string]: any; g!: string }',
    'abstract class A { abstract a: string; abstract b(): void; protected c() {} override d = () => 1 }',
    'class A { static = 1; get = 2; async = 3; readonly; "a b" = 1; 5 = 2; [x] = 3 }',
    'class A { a: string\n["b"] = 1\nc\n*d() {} }',
  ],
  'elements': [
    'const a = <div className="a" data-x aria-label=\'b "c"\' {...rest} key="k" onClick={() => go()}>text</div>;',
    'const a = <><A.B.C /><this.x /><my-part /><svg:path xlink:href="#a" /></>;',
    'const a = <A b=<i>x</i> c={<b />} />;',
    'const a = <p>{/* nothing */}{a}{...b}{" "}{`t${<i>{1}</i>}`}</p>;',
    'const a = (\n  <ul>\n    {list.map((x) => (\n      <li key={x}>{x > 1 && x < 5 ? <b>a</b> : null}</li>\n    ))}\n  </ul>\n);',
    'const a = <div // a comment\n  /* another */ a="1"\n>x</div /* end */>;',
    'const a = <a href="?a=1&amp;b=2&copy;" title="&#65;&#x42; &unknown; \\n">x</a>;',
    'function f() { return <i>a</i> }\nconst b = <i /> || 1, c = <i /> as any;',
    'const s = <style>{`a { b: c }`}</style>;',
  ],
  'text and its spaces': [
    'const a = <p>\n  one\n  two  three \n\n  four {x} five\n  {y}\n</p>;',
    'const a = <p> a </p>; const b = <p>\n</p>; const c = <p>  </p>; const d = <p>\ta\n\tb</p>;',
    'const a = <p>it\'s "quoted" // not a comment /* nor this */ &nbsp;&mdash;&lt;b&gt; `x` ä 漢 😀</p>;',
  ],
  'templates, regular expressions and division': [
    'const a = `a${`b${c}`}d${{ e: `}` }.e}`; const b = `\\`${1}\\${x}`;',
    'const a = b / c / d; const e = /[/"`{]+/g.test(f) ? 1 / 2 : /=/; const g = (h) / 2; const i = j++ / 2;',
    'const a = [/a/, !/b/.test(c)]; if (a) /c/.exec(d); const x = { y: /z/ }; return_(/}/);',
    'const a = 1_000 + 0xff + .5 + 1e3 + 5n + 1.5.toFixed(); const b = "\\u{1F600}\\\n";',
  ],
  'the rest of the language': [
    'for (let i = 0, n = a.length; i < n; i++) if (a[i]) continue; else break; for (const [k, v] of m) {} for (var x in y); do go(); while (a) b(); out: while (1) break out;',
    'try { a() } catch { b() } finally { c() } try {} catch (e: unknown) {} switch (a) { case 1: case b ? 1 : 2: go(); break; default: { stop() } }',
    'const { a, b: { c = 1 }, ["d"]: e, ...f } = g, [h, , i = 2, ...j] = k; ({ a, b: c.d = 1 } = e); [a, b] = [b, a];',
    'const o = { get a() { return 1 }, set a(v) {}, async b() {}, *c() {}, async *d() {}, [e]: 1, get: 1, set, async, "f": 2, 3: 4, if: 5 };',
    'const f = async x => await x, g = async () => {}, h = function* () { yield; yield* a; const b = yield c }; const i = new a.b.C, j = new (k())(); function l() { return new.target }',
    'a ||= b; a ??= c; a **= 2; a >>>= 1; a >>= 1; const b = c >> 1 >>> 2, d = e >= f; a = b, c = d; void 0; typeof a === "b"; delete a.b; -a ** 2',
    'let a = 1\nlet b = a\n++b\nconst c = () => {}\nconst d = function () {}\n`x`',
    'const async = 1, of = 2, as = 3, get = 4; let x = async + of; x = as; async\nfunction f() {}',
  ],
};
// Not JavaScript at all: a minus before a power.
CASES['the rest of the language']![5] = CASES['the rest of the language']![5]!.replace('; -a ** 2', '');

describe('JSX and TypeScript as JavaScript', () => {
  for (const [name, sources] of Object.entries(CASES)) it(`reads ${name} as another compiler does`, () => sources.forEach(same));

  it('makes the same of Evora’s own components as another compiler does, on the same lines', () => {
    const folder = new URL('./ui/panels/', import.meta.url);
    let count = 0;
    for (const name of readdirSync(folder).filter((entry) => entry.endsWith('.tsx'))) {
      const source = readFileSync(new URL(name, folder), 'utf8').replace(/\r\n/g, '\n');
      const chars = source.split('');
      const blank = (from: number, to: number): void => {
        for (let i = from; i < to; i++) if (chars[i] !== '\n') chars[i] = ' ';
      };
      for (const node of parseSync(name, source, {}).program.body as unknown as { type: string; start: number; end: number; declaration?: { start: number } }[]) {
        if (node.type === 'ImportDeclaration' || (node.type.startsWith('Export') && !node.declaration)) blank(node.start, node.end);
        else if (node.type === 'ExportNamedDeclaration') blank(node.start, node.declaration?.start ?? node.end);
      }
      const plain = chars.join('');
      const code = mine(plain);
      expect(parsed(code) === parsed(theirs(plain)), name).toBe(true);
      expect(code.split('\n').length, name).toBe((plain + END).split('\n').length);
      count++;
    }
    expect(count).toBeGreaterThan(30);
  });

  it('keeps every token on its line', () => {
    const source = 'type A = {\n a: 1\n}\nconst f = async <\n T,\n>(\n  a: T\n):\n  Promise<\n   T> =>\n  <p\n   title="a\n b"\n  >\n   text\n   more\n   {a}\n  </p\n  >;\nconst MARK = 1;';
    const code = mine(source);
    expect(code.split('\n').findIndex((line) => line.includes('MARK'))).toBe(source.split('\n').findIndex((line) => line.includes('MARK')));
    parsed(code);
  });

  it('takes React from the sandbox, and nothing else', () => {
    const code = (source: string): string => transformModule(source).code;
    expect(code("import React, { useState as s, type FC, memo } from 'react';\nexport default () => <A/>")).toContain('const { default: React, useState: s, memo: memo } = __evora.module("react");');
    expect(code("import * as R from 'react'; export default () => 1")).toContain('const R = __evora.module("react");');
    expect(code("import type { X } from './anywhere'; import { type Y } from 'react'; export default () => 1")).not.toContain('anywhere');
    for (const bad of ["import x from 'lodash'", "import './a.css'", "export * from 'react'", "const a = import('react')", 'import.meta.url']) expect(() => transformModule(`${bad};\nexport default () => 1`), bad).toThrow(CodeSyntaxError);
  });

  it('finds the component', () => {
    const name = (source: string): string | null => transformModule(source).name;
    expect(name('export default function Card() {}')).toBe('Card');
    expect(name('function A() {} function B() {}')).toBe('B');
    expect(name('export function A() {} const B = () => 1; const Sizes = [1].map((x) => x);')).toBe('A');
    expect(name('const A = memo(() => 1); export default A;')).toBe('A');
    expect(name('class A {} export { A as default }')).toBe('A');
    expect(name('export default () => 1')).toBeNull();
    expect(transformModule('export default function () { return 1 }').code).toBe('__evora.component = function () { return 1; };');
    expect(() => name('const a = 1;')).toThrow(/no component/);
  });

  it('says what is wrong, and on which line', () => {
    const at = (source: string): string => {
      try {
        transformModule(source);
      } catch (error) {
        if (error instanceof CodeSyntaxError) return `${error.line}: ${error.message}`;
        throw error;
      }
      return 'fine';
    };
    expect(at('function A() {\n  return (\n    <div>\n      <b>x</i>\n    </div>\n  );\n}')).toMatch(/^4: <\/i> does not fit <b>/);
    expect(at('function A() {\n  return <div>\n}')).toMatch(/^3: Write \{'\}'\}/);
    expect(at('function A() {\n  return <div>x;')).toMatch(/^2: <div> is not closed/);
    expect(at('function A() {\n  const a = ;\n}')).toMatch(/^2: Unexpected “;”/);
    expect(at("function A() {\n  const a = 'x;\n}")).toMatch(/^2: This text is not closed/);
    expect(at('function A() {\n  a(\n')).toMatch(/^3: .*too early/);
    expect(at('enum A { B }')).toMatch(/^1: “enum”/);
    expect(at('class A { constructor(private a: string) {} }')).toMatch(/^1: “private”/);
    expect(at('return 1')).toMatch(/^1: “return”/);
    expect(at('const a = 1 2')).toMatch(/^1: Unexpected “2”/);
  });

  it('is not held up by what is made to hold it up', () => {
    const started = performance.now();
    for (const [open, close] of [['(', ')'], ['[', ']'], ['a ? (', ') : b'], ['<a>', '</a>'], ['(a = ', ') => 1'], ['a<', '>(1)'], ['{', '}'], ['`${', '}`']] as const) {
      for (const count of [40, 3000]) {
        try {
          transformModule(`const A = () => ${open.repeat(count)}x${close.repeat(count)};`);
        } catch (error) {
          expect(error).toBeInstanceOf(CodeSyntaxError);
        }
      }
    }
    expect(performance.now() - started).toBeLessThan(10_000);
  });

  it('has the rules of React for text', () => {
    expect(jsxText('  a  ')).toBe('  a  ');
    expect(jsxText('\n  a\n  b\n')).toBe('a b');
    expect(jsxText('\n   \n')).toBe('');
    expect(jsxText('&nbsp;&#8212;&bogus;&#x110000;')).toBe('\u00a0—&bogus;&#x110000;');
  });
});

const CARD = `type Tone = 'calm' | 'loud';
interface Base { id?: string; onClose?: () => void }
type Props = Base & { label: string; size?: number; tone?: Tone; open?: boolean; accent?: Color; shade?: string; items?: string[]; children?: React.ReactNode; key?: string };
export default function Card({ label = 'Hi \\'there\\'', size = 1_0, tone = 'calm', open = !0, accent, shade = '#ff0000', ...rest }: Props) { return <p>{label}</p>; }`;

describe('the props of a component', () => {
  it('are read from its types and defaults', () => {
    expect(readComponent(CARD).props).toEqual([
      { name: 'id', kind: 'string' },
      { name: 'label', kind: 'string', fallback: "Hi 'there'" },
      { name: 'size', kind: 'number', fallback: 10 },
      { name: 'tone', kind: 'choice', options: ['calm', 'loud'], fallback: 'calm' },
      { name: 'open', kind: 'boolean' },
      { name: 'accent', kind: 'color' },
      { name: 'shade', kind: 'color', fallback: '#ff0000' },
      { name: 'children', kind: 'string' },
    ]);
    const props = (source: string): string => readComponent(source).props.map((prop) => `${prop.name}:${prop.kind}`).join();
    expect(props('type P = { a: string }; const Card: React.FC<P> = ({ a }) => <p>{a}</p>;')).toBe('a:string');
    expect(props('type P = { a: number }; export default memo(function Card(props: P) { return null })')).toBe('a:number');
    expect(props('function Card({ a, b = 2, c = true, d = "x", bgColor, onPick }) {}')).toBe('a:string,b:number,c:boolean,d:string,bgColor:color');
    expect(props('type P = P; type Q = { a: P; b: Q }; function Card(p: Q) {}')).toBe('');
    expect(readComponent('nonsense(')).toMatchObject({ props: [], error: { line: 1 } });
  });

  it('are untrusted', () => {
    const raw = JSON.parse(`{"label":"a","size":"no","tone":"rude","accent":"red;x","open":true,"__proto__":{"x":1},"dangerouslySetInnerHTML":"x","a b":1,"nested":{},"huge":1e999}`) as unknown;
    expect(layerCodeProps(raw)).toEqual({ label: 'a', size: 'no', tone: 'rude', accent: 'red;x', open: true });
    for (const none of [null, [], 'x', 5, {}]) expect(layerCodeProps(none)).toBeUndefined();
    expect(Object.keys(layerCodeProps(Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`p${i}`, i]))) ?? {})).toHaveLength(100);
    const { doc, id } = design({ codeProps: raw });
    expect(codePropsOf(doc.nodes[id], codeOf(doc.nodes[id]))).toEqual({ label: 'a', open: true });
  });
});

const REACT = { html: '', css: '', js: CARD, react: true as const };
function design(props: Record<string, unknown> = {}): { doc: Document; pageId: NodeId; frameId: NodeId; id: NodeId } {
  const empty = createDocument('Test');
  const pageId = Object.values(empty.nodes).find((node) => node.type === 'PAGE')?.id as NodeId;
  const frame = createLayer('FRAME', pageId, 'a0', { name: 'Home', width: 400, height: 300 } as never) as LayerNode;
  const layer = createLayer('RECTANGLE', frame.id, 'a0', { name: 'Card', width: 200, height: 100, code: REACT, ...props } as never) as LayerNode;
  return { doc: { ...empty, nodes: { ...empty.nodes, [frame.id]: frame, [layer.id]: layer } }, pageId, frameId: frame.id, id: layer.id };
}
const given = (doc: Document, id: NodeId): object => codePropsOf(doc.nodes[id], codeOf(doc.nodes[id]));

describe('a React layer', () => {
  it('is kept with its props in a file, a copy and a .fig', async () => {
    const { doc, id } = design({ codeProps: { label: 'One', size: 3 } });
    const read = repairDocument(JSON.parse(JSON.stringify(doc))).doc;
    expect(read.nodes[id]).toMatchObject({ code: REACT, codeProps: { label: 'One', size: 3 } });
    expect(layerCode({ js: 'x', react: 'yes' })).toEqual({ html: '', css: '', js: 'x' });
    const copy = duplicateNodes(doc, [id]);
    expect(given(copy.doc, copy.ids[0] as NodeId)).toEqual({ label: 'One', size: 3 });
    const zlib = (await import('node:zlib' as string)) as { deflateRawSync(bytes: Uint8Array): Uint8Array; inflateRawSync(bytes: Uint8Array): Uint8Array };
    const env = { inflateRaw: async (b: Uint8Array) => new Uint8Array(zlib.inflateRawSync(b)), deflateRaw: async (b: Uint8Array) => new Uint8Array(zlib.deflateRawSync(b)), sha256Hex, measurer: approximateMeasurer };
    const fig = await readFig((await writeFig(doc, {}, env)).bytes, 'Test', env);
    const card = Object.values(fig.doc.nodes).find((node) => node.name === 'Card') as LayerNode;
    expect(given(fig.doc, card.id)).toEqual({ label: 'One', size: 3 });
  });

  it('is under the same policy, with React and its props before it', () => {
    const html = codeDocument(REACT, 'helper()', { script: 'REACT("</script>")', props: { label: '</script><!--' } });
    expect(html).toContain(CODE_CSP);
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('helper()'));
    expect(html.match(/<\/script>/g)).toHaveLength(4);
    const before = Number(/"before":(\d+)/.exec(html)?.[1]);
    expect(html.split('\n')[before + 3]).toContain('function Card(');
    expect(codeDocument({ ...REACT, js: 'broken(' }, '', { script: 'x', props: {} })).not.toContain('broken');
  });

  it('has its props set one by one, undone with their picture', () => {
    const { doc, id } = design();
    const store = createEditorStore(doc);
    const before = store.getState().historyMark();
    store.getState().apply('Change prop', (d) => withCodeProp(d, id, 'label', 'Two'));
    const node = store.getState().doc.nodes[id];
    expect(withCodeProp(store.getState().doc, id, 'tone', 'rude')).toBe(store.getState().doc);
    startCode(store.getState().doc, id);
    savePropPicture(store, id, { code: codeOf(node) as never, props: { label: 'Two' } }, { hash: 'a'.repeat(64), info: { mimeType: 'image/png', width: 1, height: 1, name: 'Code.png' } }, before);
    expect((store.getState().doc.nodes[id] as LayerNode).fills.at(-1)).toMatchObject({ type: 'IMAGE' });
    store.getState().undo();
    expect(given(store.getState().doc, id)).toEqual({});
    expect((store.getState().doc.nodes[id] as LayerNode).fills.some((paint) => paint.type === 'IMAGE')).toBe(false);
  });

  it('has props of its own in an instance, one by one', () => {
    const { doc, frameId, id } = design({ codeProps: { label: 'Main', size: 1 } });
    const store = createEditorStore(doc);
    let main = frameId;
    store.getState().apply('c', (d) => {
      const out = createComponent(d, [frameId]);
      main = (out as { id?: NodeId }).id ?? frameId;
      return (out as { doc: Document }).doc;
    });
    let instance = '';
    store.getState().apply('i', (d) => {
      const out = createInstance(d, main) as { doc: Document; id: NodeId };
      instance = out.id;
      return out.doc;
    });
    const inner = getDescendantIds(store.getState().doc, instance).find((entry) => codeOf(store.getState().doc.nodes[entry])) as NodeId;
    const now = (entry: NodeId): object => given(store.getState().doc, entry);
    expect(now(inner)).toEqual({ label: 'Main', size: 1 });
    store.getState().apply('p', (d) => withCodeProp(d, inner, 'label', 'Mine'));
    store.getState().apply('p', (d) => withCodeProp(d, id, 'size', 9));
    store.getState().apply('p', (d) => withCodeProp(d, id, 'label', 'Changed'));
    expect(now(inner)).toEqual({ label: 'Mine', size: 9 });
    // Taken away, it follows the main component again.
    store.getState().apply('p', (d) => withCodeProp(d, inner, 'label', undefined));
    expect(now(inner)).toEqual({ label: 'Changed', size: 9 });
    store.getState().apply('p', (d) => withCodeProp(d, inner, 'open', true));
    store.getState().apply('push', (d) => pushOverridesToMain(d, instance));
    expect(now(id)).toEqual({ label: 'Changed', size: 9, open: true });
    const read = repairDocument(JSON.parse(JSON.stringify(store.getState().doc))).doc;
    expect(given(read, inner)).toEqual({ label: 'Changed', size: 9, open: true });
  });

  it('takes a prop from a variable', () => {
    const { doc, id } = design();
    const collection = createCollection(doc, 'Texts');
    const text = createVariable(collection.doc, collection.id, 'STRING', 'Title') as { doc: Document; id: string };
    const mode = text.doc.variableCollections[collection.id]?.modes[0]?.id as string;
    const store = createEditorStore(setVariableValue(text.doc, text.id, mode, 'From a variable'));
    expect(bindableKeys(doc.nodes[id] as LayerNode).filter((entry) => entry.key.startsWith('codeProps.')).map((entry) => `${entry.key}:${entry.type}`)).toContain('codeProps.accent:COLOR');
    store.getState().apply('b', (d) => bindVariable(d, [id], 'codeProps.size', text.id));
    expect(given(store.getState().doc, id)).toEqual({});
    store.getState().apply('b', (d) => bindVariable(d, [id], 'codeProps.label', text.id));
    expect(given(store.getState().doc, id)).toEqual({ label: 'From a variable' });
    store.getState().apply('v', (d) => setVariableValue(d, text.id, mode, 'Changed'));
    expect(given(store.getState().doc, id)).toEqual({ label: 'Changed' });
    // Another prop set by hand leaves the variable; this one set by hand does not.
    store.getState().apply('p', (d) => withCodeProp(d, id, 'size', 4));
    expect((store.getState().doc.nodes[id] as LayerNode).boundVariables).toEqual({ 'codeProps.label': text.id });
    store.getState().apply('p', (d) => withCodeProp(d, id, 'label', 'Mine'));
    expect((store.getState().doc.nodes[id] as LayerNode).boundVariables).toEqual({});
    expect(given(store.getState().doc, id)).toEqual({ label: 'Mine', size: 4 });
  });

  it('runs on a website with React in its own frame', () => {
    const { doc, pageId } = design({ codeProps: { label: 'Web' } });
    const nothing = { top: 0, right: 0, bottom: 0, left: 0 };
    const { pages } = buildSite(doc, pageId, defaultSite(doc, pageId), { measurer: approximateMeasurer, reach: () => nothing, maskedBox: () => ({ x: 0, y: 0, width: 1, height: 1 }), reactScript: 'REACT_IS_HERE' });
    expect(pages[0]?.html).toContain('REACT_IS_HERE');
    expect(pages[0]?.html).toContain('{&quot;label&quot;:&quot;Web&quot;}');
  });

  it('starts from a component that can be read', () => {
    expect(readComponent(NEW_REACT_CODE.js)).toMatchObject({ name: 'Counter', error: null });
    expect(componentProps(NEW_REACT_CODE).map((prop) => prop.name)).toEqual(['label', 'color', 'step']);
  });
});

it('React for the sandbox is one script with nothing to load', async () => {
  const { default: script } = await import('virtual:evora-react-sandbox');
  expect(script.length).toBeGreaterThan(100_000);
  expect(script.length).toBeLessThan(300_000);
  expect(script).not.toMatch(/\bimport\s*\(|\beval\(|new Function|process\.env/);
  expect(script).toContain('__evoraReact');
}, 120_000);
