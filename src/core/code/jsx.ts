import { decodeEntities } from './entities';

/**
 * JSX and TypeScript turned into JavaScript, for React components in code
 * layers. There is no compiler that runs in the browser among Evora's
 * packages, so this reads the whole grammar of a module once, without making
 * a tree, and writes down what to change: types become spaces, JSX becomes
 * calls. Everything keeps the line it was on, so that the lines of errors at
 * run time are those the person wrote.
 *
 * It decides nothing about safety: what it writes runs in the sandboxed frame
 * of `codeLayer.ts`. It may be given any text at all, and is stopped when
 * reading that takes too long.
 *
 * Not taken: what needs code of its own to be made (`enum`, `namespace`,
 * decorators, parameter properties), and modules other than React.
 */

/** What is wrong with the code, and where (counted from 1). */
export class CodeSyntaxError extends Error {
  readonly line: number;
  readonly column: number;
  constructor(message: string, line: number, column: number) {
    super(message);
    this.name = 'CodeSyntaxError';
    this.line = line;
    this.column = column;
  }
}

/** As much of a type as is needed to know which values a prop takes. */
export type TypeShape =
  | { kind: 'name'; name: string; args: TypeShape[] }
  | { kind: 'value'; value: string | number | boolean }
  | { kind: 'union' | 'both'; of: TypeShape[] }
  | { kind: 'object'; members: { name: string; optional: boolean; type: TypeShape }[] }
  | { kind: 'other' };

/** The first parameter of a function: its type, and the names it takes apart with what they are when absent. */
export interface FunctionShape {
  start: number;
  name: string | null;
  type: TypeShape | null;
  fields: { name: string; fallback: string | null }[] | null;
}

export interface TransformedModule {
  /** The body of a function that is given `__evora`. */
  code: string;
  /** The name of the component, or null for a default export without one. */
  name: string | null;
  /** What the component is given, when it could be read. */
  parameter: FunctionShape | null;
  /** The type arguments of the component's own type: the `Props` of `React.FC<Props>`. */
  annotation: TypeShape | null;
  types: ReadonlyMap<string, TypeShape>;
}

type TokenKind = 'name' | 'private' | 'number' | 'string' | 'template' | 'punct' | 'end';
interface Token {
  kind: TokenKind;
  text: string;
  start: number;
  end: number;
  /** Whether a line ended before it. */
  nl: boolean;
}
interface Edit {
  start: number;
  end: number;
  text: string;
}

const OTHER: TypeShape = { kind: 'other' };
const RESERVED = new Set('break case catch class const continue debugger default delete do else export extends finally for function if import in instanceof new return super switch this throw try typeof var void while with enum null true false'.split(' '));
/** Reserved words that are, or start, an expression. */
const VALUES = new Set(['this', 'super', 'null', 'true', 'false']);
const UNARY = new Set(['typeof', 'void', 'delete', 'await']);
const MODIFIERS = new Set(['public', 'private', 'protected', 'readonly', 'override', 'abstract', 'declare', 'static', 'accessor']);
const KEYWORD_TYPES = new Set('any unknown never string number boolean bigint symbol object undefined'.split(' '));
const PUNCTUATORS = ['...', '===', '!==', '**=', '<<=', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '**'];
const BINARY = new Set(['===', '!==', '==', '!=', '<', '>', '<=', '>=', '<<', '>>', '>>>', '&&', '||', '??', '+', '-', '*', '/', '%', '**', '&', '|', '^']);
const ASSIGN = new Set(['=', '+=', '-=', '*=', '/=', '%=', '**=', '<<=', '>>=', '>>>=', '&=', '|=', '^=', '&&=', '||=', '??=']);

const ID_START = /[\p{ID_Start}$_]/u;
const ID_PART = /[\p{ID_Continue}$\u200c\u200d]/u;
const SPACE = /[\s\ufeff]/;
const isLineEnd = (c: string): boolean => c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029';
const lines = (text: string): string => '\n'.repeat(text.split('\n').length - 1);

/** Reading stops after this many tokens; a component is a few thousand. */
const MOST_TOKENS = 3_000_000;

const REACT_MODULES = new Set(['react', 'react-dom']);

/** JSX text as React has it: lines trimmed and joined with a space, blank ones left out. */
export function jsxText(raw: string): string {
  const parts = raw.split(/\r\n|\n|\r/);
  if (parts.length === 1) return decodeEntities(raw);
  const out: string[] = [];
  parts.forEach((part, index) => {
    let text = part;
    if (index > 0) text = text.replace(/^[ \t]+/, '');
    if (index < parts.length - 1) text = text.replace(/[ \t]+$/, '');
    if (text !== '') out.push(decodeEntities(text));
  });
  return out.join(' ');
}

/** Text as a string in JavaScript. */
const quoted = (text: string): string => JSON.stringify(text).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

class Transformer {
  private readonly source: string;
  private edits: Edit[] = [];
  private tok: Token = { kind: 'end', text: '', start: 0, end: 0, nl: false };
  /** Where the token before the present one ended. */
  private last = 0;
  private count = 0;
  /** In the first part of a `for`, where `in` is not an operator. */
  private noIn = false;
  /** Between `?` and `:`, where `(a): b => c` is only a function when a `:` follows. */
  private inChoice = false;
  private depth = 0;
  private generator = false;
  private readonly refused = new Set<string>();
  private functions: FunctionShape[] = [];
  private readonly types = new Map<string, TypeShape>();
  /** The module's own functions and classes with a capital: what may be the component. */
  private components: { name: string; start: number; end: number; exported: boolean; annotation: TypeShape | null }[] = [];
  private chosen: { name: string | null; start: number; end: number } | null = null;

  constructor(source: string) {
    this.source = source;
  }

  run(): TransformedModule {
    this.next();
    while (this.tok.kind !== 'end') this.statement(true);
    const last = this.components.findLast((entry) => entry.exported) ?? this.components.at(-1);
    const chosen = this.chosen ?? last;
    if (!chosen) this.mistake('There is no component here. Write a function whose name starts with a capital letter, such as: export default function Card() { return <p>Hello</p>; }', this.source.length);
    const own = this.components.find((entry) => entry.name === chosen.name) ?? chosen;
    const parameter = this.functions.filter((entry) => entry.start >= own.start && entry.start < own.end).sort((a, b) => a.start - b.start)[0] ?? null;
    const annotation = 'annotation' in own ? (own as { annotation: TypeShape | null }).annotation : null;
    return {
      code: this.write() + (chosen.name ? `\n;__evora.component = ${chosen.name};` : ''),
      name: chosen.name,
      parameter,
      annotation: annotation?.kind === 'name' ? (annotation.args[0] ?? null) : null,
      types: this.types,
    };
  }

  private write(): string {
    const out: string[] = [];
    let at = 0;
    const ordered = this.edits.map((edit, index) => ({ edit, index })).sort((a, b) => a.edit.start - b.edit.start || a.index - b.index);
    for (const { edit } of ordered) {
      out.push(this.source.slice(at, edit.start), edit.text);
      at = Math.max(at, edit.end);
    }
    out.push(this.source.slice(at));
    return out.join('');
  }

  // Errors, edits and going back.

  private mistake(message: string, at = this.tok.start): never {
    const before = this.source.slice(0, at);
    const start = before.lastIndexOf('\n') + 1;
    throw new CodeSyntaxError(message, before.split('\n').length, at - start + 1);
  }

  private unexpected(): never {
    return this.mistake(this.tok.kind === 'end' ? 'The code ends too early: something is not closed.' : this.tok.kind === 'string' ? 'Unexpected text.' : `Unexpected “${this.tok.text.slice(0, 40)}”.`);
  }

  private replace(start: number, end: number, text: string): Edit {
    const edit = { start, end, text: text + lines(this.source.slice(start, end)) };
    this.edits.push(edit);
    return edit;
  }

  private insert(at: number, text: string): void {
    this.edits.push({ start: at, end: at, text });
  }

  private erase(start: number, end: number): void {
    // A space, so that what was apart stays apart.
    if (end > start) this.replace(start, end, ' ');
  }

  /** Tries to read something; when it is not that (null, or an error), goes back. */
  private attempt<T>(key: string, read: () => T | null): T | null {
    const memory = `${key}${this.tok.start}`;
    if (this.refused.has(memory)) return null;
    const { tok, last, edits, functions, noIn, inChoice, depth, generator } = this;
    const [e, f] = [edits.length, functions.length];
    try {
      const out = read();
      if (out !== null) return out;
    } catch (error) {
      if (!(error instanceof CodeSyntaxError) || this.count > MOST_TOKENS) throw error;
    }
    edits.length = e;
    functions.length = f;
    Object.assign(this, { tok, last, noIn, inChoice, depth, generator });
    this.refused.add(memory);
    return null;
  }

  /** Reads something in brackets of its own, where what holds around them does not. */
  private inside<T>(read: () => T): T {
    const { noIn, inChoice } = this;
    this.noIn = false;
    this.inChoice = false;
    const out = read();
    this.noIn = noIn;
    this.inChoice = inChoice;
    return out;
  }

  // Tokens.

  private next(): void {
    this.last = this.tok.end;
    this.tok = this.read(this.tok.end);
  }

  private goTo(at: number): void {
    this.tok = this.read(at);
    this.last = at;
  }

  private peek(): Token {
    return this.read(this.tok.end);
  }

  private skipSpace(at: number): { at: number; nl: boolean } {
    const { source } = this;
    let nl = false;
    for (;;) {
      const c = source[at];
      if (c === undefined) return { at, nl };
      if (c === '/' && source[at + 1] === '/') {
        while (at < source.length && !isLineEnd(source[at] as string)) at++;
      } else if (c === '/' && source[at + 1] === '*') {
        const end = source.indexOf('*/', at + 2);
        if (end < 0) this.mistake('This comment is not closed.', at);
        if (/[\n\r\u2028\u2029]/.test(source.slice(at, end))) nl = true;
        at = end + 2;
      } else if (SPACE.test(c)) {
        if (isLineEnd(c)) nl = true;
        at++;
      } else return { at, nl };
    }
  }

  private identifierEnd(at: number): number {
    const { source } = this;
    let first = true;
    for (;;) {
      if (source[at] === '\\') {
        const escape = /^\\u(?:[\da-f]{4}|\{[\da-f]{1,6}\})/i.exec(source.slice(at, at + 12));
        if (!escape) return at;
        at += escape[0].length;
      } else {
        const code = source.codePointAt(at);
        if (code === undefined) return at;
        const c = String.fromCodePoint(code);
        if (!(first ? ID_START : ID_PART).test(c)) return at;
        at += c.length;
      }
      first = false;
    }
  }

  private read(from: number): Token {
    if (++this.count > MOST_TOKENS) this.mistake('This code is too long to be read.', 0);
    const { source } = this;
    const { at, nl } = this.skipSpace(from);
    const token = (kind: TokenKind, end: number): Token => ({ kind, text: source.slice(at, end), start: at, end, nl });
    const c = source[at];
    if (c === undefined) return token('end', at);
    if (c === '"' || c === "'") return token('string', this.stringEnd(at));
    if (c === '`') return token('template', at + 1);
    if (/\d/.test(c) || (c === '.' && /\d/.test(source[at + 1] ?? ''))) {
      const number = /^(?:0[xX][\da-fA-F_]+n?|0[oO][0-7_]+n?|0[bB][01_]+n?|(?:\d[\d_]*)?(?:\.[\d_]*)?(?:[eE][+-]?\d[\d_]*)?n?)/.exec(source.slice(at, at + 400)) as RegExpExecArray;
      const end = at + number[0].length;
      if (this.identifierEnd(end) > end) this.mistake('This number is not written right.', at);
      return token('number', end);
    }
    if (c === '#') {
      const end = this.identifierEnd(at + 1);
      if (end > at + 1) return token('private', end);
    }
    const end = this.identifierEnd(at);
    if (end > at) return token('name', end);
    if (c === '@') this.mistake('Decorators cannot be used here.', at);
    const three = source.slice(at, at + 3);
    for (const punct of PUNCTUATORS) {
      if (!three.startsWith(punct)) continue;
      if (punct === '?.' && /\d/.test(source[at + 2] ?? '')) continue;
      return token('punct', at + punct.length);
    }
    if ('{}()[];,<>+-*/%&|^!~?:=.'.includes(c)) return token('punct', at + 1);
    return this.mistake(`Unexpected “${String.fromCodePoint(source.codePointAt(at) as number)}”.`, at);
  }

  private stringEnd(at: number): number {
    const { source } = this;
    const quote = source[at];
    for (let i = at + 1; i < source.length; i++) {
      const c = source[i] as string;
      if (c === quote) return i + 1;
      if (c === '\\') {
        if (source[i + 1] === '\r' && source[i + 2] === '\n') i++;
        i++;
      } else if (c === '\n' || c === '\r') break;
    }
    return this.mistake('This text is not closed: its last quotation mark is missing.', at);
  }

  private is(text: string): boolean {
    return this.tok.text === text && (this.tok.kind === 'punct' || this.tok.kind === 'name');
  }

  private take(text: string): boolean {
    if (!this.is(text)) return false;
    this.next();
    return true;
  }

  private expect(text: string): void {
    if (!this.take(text)) this.mistake(this.tok.kind === 'end' ? `The code ends too early: “${text}” is missing.` : `“${text}” was expected here, not “${this.tok.text.slice(0, 40)}”.`);
  }

  /** `>` is read alone, since types end with it; in an expression it may be part of a longer one. */
  private operator(): string {
    if (!this.is('>')) return this.tok.kind === 'punct' ? this.tok.text : '';
    const whole = (/^(?:>>>=|>>>|>>=|>>|>=|>)/.exec(this.source.slice(this.tok.start, this.tok.start + 4)) as RegExpExecArray)[0];
    this.tok = { ...this.tok, text: whole, end: this.tok.start + whole.length };
    return whole;
  }

  /** The end of a statement, written out where the line's end was it: what is erased could otherwise join two. */
  private semicolon(): void {
    if (this.take(';')) return;
    if (this.tok.kind !== 'end' && !this.is('}') && !this.tok.nl) this.unexpected();
    this.insert(this.last, ';');
  }

  /** Whether nothing is left. */
  private ended(): boolean {
    return this.tok.kind === 'end';
  }

  private name(ofFunction = false): string {
    const { kind, text } = this.tok;
    if (kind !== 'name' || RESERVED.has(text)) this.mistake(kind === 'end' ? 'The code ends too early: something is not closed.' : `${ofFunction ? 'The name of a function' : 'A name'} was expected here, not “${text.slice(0, 40)}”.`);
    this.next();
    return text;
  }

  // Statements.

  private block(): void {
    this.expect('{');
    while (!this.is('}')) {
      if (this.tok.kind === 'end') this.expect('}');
      this.statement(false);
    }
    this.next();
  }

  private statement(top: boolean): void {
    if (this.tok.kind === 'punct') {
      if (this.is('{')) return this.inside(() => this.block());
      if (this.take(';')) return;
    }
    if (this.tok.kind === 'name') {
      const { text, start } = this.tok;
      const edits = this.edits.length;
      switch (text) {
        case 'var':
        case 'const':
          if (text === 'const' && this.peek().text === 'enum') this.noEnum();
          this.variables(top, false);
          return this.semicolon();
        case 'let': {
          const after = this.peek();
          if ((after.kind === 'name' && after.text !== 'in' && after.text !== 'instanceof') || after.text === '{' || after.text === '[') {
            this.variables(top, false);
            return this.semicolon();
          }
          break;
        }
        case 'function':
          return void this.functionDeclaration(top, false);
        case 'async': {
          const after = this.peek();
          if (after.text === 'function' && !after.nl) return void this.functionDeclaration(top, false);
          break;
        }
        case 'class':
          return void this.classDeclaration(top);
        case 'if':
          this.next();
          this.condition();
          this.statement(false);
          if (this.take('else')) this.statement(false);
          return;
        case 'while':
          this.next();
          this.condition();
          return this.statement(false);
        case 'do':
          this.next();
          this.statement(false);
          this.expect('while');
          this.condition();
          this.take(';');
          return;
        case 'for':
          return this.loop();
        case 'switch':
          this.next();
          this.condition();
          this.expect('{');
          while (!this.take('}')) {
            if (this.take('case')) this.inside(() => this.expression());
            else if (!this.take('default')) {
              if (this.ended()) this.expect('}');
              this.statement(false);
              continue;
            }
            this.expect(':');
          }
          return;
        case 'try':
          this.next();
          this.block();
          if (this.take('catch')) {
            if (this.take('(')) {
              this.binding();
              this.annotation();
              this.expect(')');
            }
            this.block();
          }
          if (this.take('finally')) this.block();
          return;
        case 'return':
          if (this.depth === 0) this.mistake('“return” can only be used in a function.');
          this.next();
          if (!this.is(';') && !this.is('}') && !this.tok.nl && !this.ended()) this.expression();
          return this.semicolon();
        case 'throw':
          this.next();
          this.expression();
          return this.semicolon();
        case 'break':
        case 'continue':
          this.next();
          if ((this.tok.kind as TokenKind) === 'name' && !this.tok.nl && !RESERVED.has(this.tok.text)) this.next();
          return this.semicolon();
        case 'debugger':
          this.next();
          return this.semicolon();
        case 'import':
          if (this.peek().text !== '(' && this.peek().text !== '.') {
            if (!top) this.mistake('“import” can only be used at the top of the code.');
            return this.importStatement();
          }
          break;
        case 'export':
          if (!top) this.mistake('“export” can only be used at the top of the code.');
          return this.exportStatement();
        case 'enum':
          return this.noEnum();
      }
      const after = this.peek();
      if (after.text === ':' && !RESERVED.has(text)) {
        this.next();
        this.next();
        return this.statement(false);
      }
      if (after.kind === 'name' && !after.nl) {
        if ((text === 'type' || text === 'interface') && !RESERVED.has(after.text) && this.typeDeclaration(top)) return this.replaceStatement(start, edits);
        if (text === 'abstract' && after.text === 'class') {
          this.erase(start, this.tok.end);
          this.next();
          return void this.classDeclaration(top);
        }
        if (text === 'declare') return this.declared(start);
        if (text === 'namespace' || text === 'module') this.mistake('Namespaces cannot be used here.');
      }
    }
    this.expression();
    this.semicolon();
  }

  private noEnum(): never {
    return this.mistake("“enum” cannot be used here. A choice of texts does the same: type Tone = 'calm' | 'loud'.");
  }

  /** What was read since `start` is only about types: a semicolon is left of it. */
  private replaceStatement(start: number, edits: number): void {
    this.edits.length = edits;
    this.replace(start, this.last, ';');
  }

  /** `type X = …` or `interface X {…}`, read but not yet taken out. False when it is neither. */
  private typeDeclaration(top: boolean): boolean {
    const kind = this.tok.text;
    this.next();
    const name = this.name();
    this.typeParameters();
    let shape: TypeShape;
    if (kind === 'type') {
      this.expect('=');
      shape = this.type();
      if (!this.take(';') && this.tok.kind !== 'end' && !this.is('}') && !this.tok.nl) this.unexpected();
    } else {
      const of: TypeShape[] = [];
      if (this.take('extends')) do of.push(this.type()); while (this.take(','));
      if (!this.is('{')) this.expect('{');
      of.push(this.objectType());
      shape = { kind: 'both', of };
    }
    if (top) {
      const before = this.types.get(name);
      // Interfaces of one name add up.
      this.types.set(name, before && kind === 'interface' ? { kind: 'both', of: [before, shape] } : shape);
    }
    return true;
  }

  private declared(start: number): void {
    this.next();
    const edits = this.edits.length;
    if (this.is('global') || this.is('module') || this.is('namespace')) {
      while (!this.is('{')) {
        if (this.tok.kind === 'end') this.unexpected();
        this.next();
      }
      this.skipBraces();
    } else if (this.is('enum')) this.noEnum();
    else if (this.is('type') || this.is('interface')) this.typeDeclaration(true);
    else if (this.is('const') || this.is('let') || this.is('var')) {
      this.variables(false, false, true);
      if (!this.take(';') && !this.tok.nl && this.tok.kind !== 'end') this.unexpected();
    } else if (this.is('function') || this.is('async')) this.functionDeclaration(false, true);
    else {
      this.take('abstract');
      this.classDeclaration(false);
    }
    this.replaceStatement(start, edits);
  }

  private skipBraces(): void {
    let depth = 0;
    do {
      if (this.tok.kind === 'end') this.unexpected();
      if (this.is('{')) depth++;
      else if (this.is('}')) depth--;
      this.next();
    } while (depth > 0);
  }

  private condition(): void {
    this.expect('(');
    this.inside(() => this.expression());
    this.expect(')');
  }

  private loop(): void {
    this.next();
    this.take('await');
    this.expect('(');
    this.inside(() => {
      if (!this.is(';')) {
        this.noIn = true;
        const after = this.peek();
        if (this.is('var') || this.is('const') || (this.is('let') && (after.kind === 'name' || after.text === '{' || after.text === '['))) this.variables(false, true);
        else this.expression();
        this.noIn = false;
      }
      if (this.take('of') || this.take('in')) this.expression();
      else {
        this.expect(';');
        if (!this.is(';')) this.expression();
        this.expect(';');
        if (!this.is(')')) this.expression();
      }
    });
    this.expect(')');
    this.statement(false);
  }

  private variables(top: boolean, inLoop: boolean, declared = false): void {
    this.next();
    do {
      const { text: name, start, kind } = this.tok;
      this.binding();
      if (this.is('!')) {
        this.erase(this.tok.start, this.tok.end);
        this.next();
      }
      const annotation = this.annotation();
      let made = false;
      if (this.take('=')) {
        const from = this.tok.start;
        this.assignment();
        // A constant is a component when it is a function, or one of React's wrappers around one.
        made = this.functions.some((entry) => entry.start === from) || /^(?:React\s*\.\s*)?(?:memo|forwardRef)\b/.test(this.source.slice(from, from + 60));
      } else if (!declared && kind === 'punct' && !inLoop) this.mistake('“=” was expected here.');
      if (top && kind === 'name' && made) this.candidate(name, start, annotation);
    } while (this.take(','));
  }

  private candidate(name: string, start: number, annotation: TypeShape | null = null): void {
    if (!/^\p{Lu}/u.test(name)) return;
    this.components.push({ name, start, end: this.last, exported: this.exporting, annotation });
  }
  private exporting = false;

  private importStatement(): void {
    const { start } = this.tok;
    this.next();
    const from = (): string => {
      if (this.tok.kind !== 'string') this.mistake('The name of a module was expected here, in quotation marks.');
      const module = this.source.slice(this.tok.start + 1, this.tok.end - 1);
      if (!REACT_MODULES.has(module)) this.mistake(`“${module.slice(0, 60)}” cannot be imported: only “react” and “react-dom” are here.`);
      this.next();
      return module;
    };
    const finish = (text: string): void => {
      if (!this.take(';') && !this.tok.nl && this.tok.kind !== 'end') this.unexpected();
      this.replace(start, this.last, text);
    };
    if (this.tok.kind === 'string') {
      from();
      return finish(';');
    }
    let onlyTypes = false;
    if (this.is('type')) {
      const after = this.peek();
      if (after.text !== ',' && after.text !== 'from') onlyTypes = true;
      else if (after.text === 'from' && this.read(after.end).text === 'from') onlyTypes = true;
      if (onlyTypes) this.next();
    }
    const parts: string[] = [];
    let whole: string | null = null;
    if (this.tok.kind === 'name') {
      parts.push(`default: ${this.name()}`);
      if (!this.is('from')) this.expect(',');
    }
    if (this.take('*')) {
      this.expect('as');
      whole = this.name();
    } else if (this.is('{')) {
      parts.push(...this.specifiers().flatMap((entry) => (entry.type ? [] : [`${entry.from}: ${entry.to}`])));
    }
    this.expect('from');
    if (onlyTypes) {
      if ((this.tok as Token).kind !== 'string') this.unexpected();
      this.next();
      return finish(';');
    }
    const module = quoted(from());
    finish(`${whole ? `const ${whole} = __evora.module(${module});` : ''}${parts.length > 0 || !whole ? `const { ${parts.join(', ')} } = __evora.module(${module});` : ''}`);
  }

  /** `{ a, b as c, type D }` of an import or an export. */
  private specifiers(): { from: string; to: string; type: boolean }[] {
    const out: { from: string; to: string; type: boolean }[] = [];
    const word = (): string => {
      if (this.tok.kind !== 'name' && this.tok.kind !== 'string') this.unexpected();
      const { text } = this.tok;
      this.next();
      return text;
    };
    this.expect('{');
    while (!this.take('}')) {
      let type = false;
      if (this.is('type') && ![',', '}', 'as'].includes(this.peek().text)) {
        type = true;
        this.next();
      }
      const from = word();
      out.push({ from, to: this.take('as') ? word() : from, type });
      if (!this.is('}')) this.expect(',');
    }
    return out;
  }

  private exportStatement(): void {
    const { start, end } = this.tok;
    const after = this.peek();
    if (after.text === 'default') {
      this.next();
      const word = this.tok;
      this.next();
      const from = this.tok.start;
      const follows = this.peek();
      if (this.is('interface')) {
        const edits = this.edits.length;
        this.typeDeclaration(true);
        return this.replaceStatement(start, edits);
      }
      if (this.is('abstract') && follows.text === 'class') {
        this.erase(this.tok.start, this.tok.end);
        this.next();
      }
      const isFunction = this.is('function') || (this.is('async') && follows.text === 'function' && !follows.nl);
      if (isFunction || this.is('class')) {
        const edit = this.replace(start, word.end, '');
        const name = isFunction ? this.functionDeclaration(true, false) : this.classDeclaration(true);
        if (name === null) {
          edit.text = `__evora.component =${edit.text}`;
          this.insert(this.last, ';');
        }
        this.chosen = { name, start: from, end: this.last };
        return;
      }
      this.replace(start, word.end, '__evora.component =');
      const name = this.tok.kind === 'name' && (follows.text === ';' || follows.nl || follows.kind === 'end') ? this.tok.text : null;
      this.assignment();
      this.semicolon();
      this.chosen = { name, start: from, end: this.last };
      return;
    }
    if (after.text === '{' || (after.text === 'type' && this.read(after.end).text === '{')) {
      this.next();
      const types = this.take('type');
      const names = this.specifiers();
      if (this.is('from')) this.mistake('Other modules cannot be used here.');
      if (!this.take(';') && !this.tok.nl && !this.ended()) this.unexpected();
      this.replace(start, this.last, ';');
      const chosen = names.find((entry) => entry.to === 'default');
      if (chosen && !types) this.chosen = { name: chosen.from, start: 0, end: 0 };
      return;
    }
    if (after.text === '*' || after.text === '=' || after.text === 'as') this.mistake('Other modules cannot be used here.', after.start);
    this.next();
    this.erase(start, end);
    if (this.is('{') || this.tok.kind !== 'name' || !/^(?:var|let|const|function|async|class|type|interface|abstract|declare|enum|namespace)$/.test(this.tok.text)) this.unexpected();
    this.exporting = true;
    this.statement(true);
    this.exporting = false;
  }

  // Functions and classes.

  private functionDeclaration(top: boolean, declared: boolean): string | null {
    const { start } = this.tok;
    const edits = this.edits.length;
    this.take('async');
    this.next();
    const generator = this.take('*');
    const name = this.is('(') || this.is('<') ? null : this.name(true);
    const hasBody = this.functionRest(start, name, generator, true);
    if (!hasBody) {
      if (!declared && !this.tok.nl && !this.is(';') && this.tok.kind !== 'end') this.expect('{');
      this.take(';');
      // One of the forms of a function that is written after it.
      if (!declared) this.replaceStatement(start, edits);
      return name;
    }
    if (top && name) this.candidate(name, start);
    return name;
  }

  /** From the type parameters on. False when there is no body, which only types may leave out. */
  private functionRest(start: number, name: string | null, generator: boolean, mayLackBody: boolean, isConstructor = false): boolean {
    this.typeParameters();
    this.parameters(start, name, isConstructor);
    this.returnType();
    if (mayLackBody && !this.is('{')) return false;
    this.functionBody(generator);
    return true;
  }

  private functionBody(generator: boolean): void {
    const before = this.generator;
    this.generator = generator;
    this.depth++;
    this.inside(() => this.block());
    this.depth--;
    this.generator = before;
  }

  private returnType(): void {
    if (!this.is(':')) return;
    const { start } = this.tok;
    this.next();
    this.typeOrPredicate();
    this.erase(start, this.last);
  }

  private parameters(start: number, name: string | null, isConstructor = false): void {
    const shape: FunctionShape = { start, name, type: null, fields: null };
    this.functions.push(shape);
    this.expect('(');
    this.inside(() => {
      for (let index = 0; !this.is(')'); index++) {
        if (this.is('this')) {
          const from = this.tok.start;
          this.next();
          if (this.take(':')) this.type();
          this.take(',');
          this.erase(from, this.last);
          index--;
          continue;
        }
        if (this.tok.kind === 'name' && MODIFIERS.has(this.tok.text) && ['name', 'punct'].includes(this.peek().kind) && !/^[,)=:?]$/.test(this.peek().text)) {
          this.mistake(isConstructor ? `“${this.tok.text}” cannot be used before a parameter here. Declare a field and set it in the constructor.` : `Unexpected “${this.tok.text}”.`);
        }
        this.take('...');
        const fields = this.binding();
        if (this.is('?')) {
          this.erase(this.tok.start, this.tok.end);
          this.next();
        }
        const type = this.annotation();
        if (index === 0) Object.assign(shape, { type, fields });
        if (this.take('=')) this.assignment();
        if (!this.is(')')) this.expect(',');
      }
    });
    this.next();
  }

  /** A name, or a pattern that takes something apart. The names of an object pattern are given, with what they are when absent. */
  private binding(): FunctionShape['fields'] {
    if (this.take('[')) {
      this.inside(() => {
        while (!this.is(']')) {
          if (this.take(',')) continue;
          this.take('...');
          this.binding();
          if (this.take('=')) this.assignment();
          if (!this.is(']')) this.expect(',');
        }
      });
      this.next();
      return null;
    }
    if (!this.is('{')) {
      this.name();
      return null;
    }
    this.next();
    const fields: NonNullable<FunctionShape['fields']> = [];
    this.inside(() => {
      while (!this.is('}')) {
        if (this.take('...')) this.name();
        else {
          const { kind, text } = this.tok;
          const name = kind === 'name' ? text : kind === 'string' ? this.stringValue(this.tok) : null;
          this.propertyName();
          if (this.take(':')) this.binding();
          else if (kind !== 'name' || RESERVED.has(text)) this.unexpected();
          let fallback: string | null = null;
          if (this.take('=')) {
            const from = this.tok.start;
            this.assignment();
            fallback = this.source.slice(from, this.last);
          }
          if (name !== null) fields.push({ name, fallback });
        }
        if (!this.is('}')) this.expect(',');
      }
    });
    this.next();
    return fields;
  }

  private stringValue(token: Token): string {
    const inner = this.source.slice(token.start + 1, token.end - 1);
    return literalText(inner) ?? inner;
  }

  /** `: type` after a name, which goes. */
  private annotation(): TypeShape | null {
    if (!this.is(':')) return null;
    const { start } = this.tok;
    this.next();
    const type = this.type();
    this.erase(start, this.last);
    return type;
  }

  private propertyName(): void {
    if (this.take('[')) {
      this.inside(() => this.assignment());
      return this.expect(']');
    }
    if (this.tok.kind !== 'name' && this.tok.kind !== 'string' && this.tok.kind !== 'number' && this.tok.kind !== 'private') this.unexpected();
    this.next();
  }

  private classDeclaration(top: boolean): string | null {
    const { start } = this.tok;
    this.next();
    const name = this.tok.kind === 'name' && !['extends', 'implements'].includes(this.tok.text) ? this.name() : null;
    this.typeParameters();
    if (this.take('extends')) {
      this.inside(() => this.leftSide());
      if (this.is('<')) this.typeArguments(true);
    }
    if (this.is('implements')) {
      const from = this.tok.start;
      this.next();
      do this.type(); while (this.take(','));
      this.erase(from, this.last);
    }
    this.expect('{');
    this.inside(() => {
      while (!this.is('}')) {
        if (this.tok.kind === 'end') this.expect('}');
        this.member();
      }
    });
    this.next();
    if (top && name) this.components.push({ name, start, end: this.last, exported: this.exporting, annotation: null });
    return name;
  }

  private member(): void {
    if (this.take(';')) return;
    const { start } = this.tok;
    const edits = this.edits.length;
    let onlyTypes = false;
    const isName = (token: Token): boolean => /^[(<=;:?!},]$/.test(token.text) || token.kind === 'end';
    while (this.tok.kind === 'name' && MODIFIERS.has(this.tok.text)) {
      const after = this.peek();
      if (isName(after) || (after.nl && this.tok.text !== 'static')) break;
      if (this.is('static') && after.text === '{') {
        this.next();
        this.depth++;
        this.block();
        this.depth--;
        return;
      }
      if (this.is('declare') || this.is('abstract')) onlyTypes = true;
      if (!this.is('static') && !this.is('accessor')) this.erase(this.tok.start, this.tok.end);
      this.next();
    }
    // [key: string]: type
    if (this.is('[')) {
      const key = this.peek();
      if (key.kind === 'name' && this.read(key.end).text === ':') {
        this.next();
        this.next();
        this.next();
        this.type();
        this.expect(']');
        this.expect(':');
        this.type();
        this.take(';');
        return this.replaceStatement(start, edits);
      }
    }
    let after = this.peek();
    if (this.is('async') && !isName(after) && !after.nl) this.next();
    const generator = this.take('*');
    after = this.peek();
    if ((this.is('get') || this.is('set')) && !isName(after)) this.next();
    const { text, start: nameStart } = this.tok;
    this.propertyName();
    if (this.is('?') || this.is('!')) {
      this.erase(this.tok.start, this.tok.end);
      this.next();
    }
    if (this.is('(') || this.is('<')) {
      const hasBody = this.functionRest(nameStart, text, generator, true, text === 'constructor');
      if (!hasBody || onlyTypes) {
        this.take(';');
        this.replaceStatement(start, edits);
      }
      return;
    }
    this.annotation();
    if (this.take('=')) {
      this.depth++;
      this.assignment();
      this.depth--;
    }
    this.semicolon();
    if (onlyTypes) this.replaceStatement(start, edits);
  }

  // Expressions.

  private expression(): void {
    do this.assignment(); while (this.take(','));
  }

  private assignment(): void {
    const { tok } = this;
    if (tok.kind === 'name') {
      if (tok.text === 'yield' && this.generator) {
        this.next();
        if (this.tok.nl || /^[)\]},;:]$/.test(this.tok.text) || this.ended()) return;
        this.take('*');
        return this.assignment();
      }
      const after = this.peek();
      if (tok.text === 'async' && !after.nl) {
        if (after.kind === 'name' && !RESERVED.has(after.text) && this.read(after.end).text === '=>') {
          this.next();
          return this.simpleArrow(tok.start);
        }
        if ((after.text === '(' || after.text === '<') && this.arrow(true)) return;
      }
      if (after.text === '=>' && !RESERVED.has(tok.text)) return this.simpleArrow(tok.start);
    } else if (tok.text === '(') {
      if (this.arrow(false)) return;
    } else if (tok.text === '<' && this.startsGenericArrow()) {
      if (this.arrow(false)) return;
    }
    this.choice();
    if (ASSIGN.has(this.operator())) {
      this.next();
      this.assignment();
    }
  }

  private simpleArrow(start: number): void {
    this.functions.push({ start, name: null, type: null, fields: null });
    this.name();
    this.arrowBody();
  }

  private arrowBody(): void {
    if (this.tok.nl) this.mistake('“=>” has to be on the same line as what is before it.');
    this.expect('=>');
    if (this.is('{')) this.functionBody(false);
    else {
      const before = this.generator;
      this.generator = false;
      this.assignment();
      this.generator = before;
    }
  }

  /** In TSX `<T,>` and `<T extends …>` start a function; any other `<` starts an element. */
  private startsGenericArrow(): boolean {
    let name = this.peek();
    if (name.text === 'const') name = this.read(name.end);
    if (name.kind !== 'name') return false;
    const after = this.read(name.end);
    if (after.text === ',') return true;
    return after.text === 'extends' && !/^[=>/]$/.test(this.read(after.end).text);
  }

  private arrow(isAsync: boolean): boolean {
    const { start } = this.tok;
    const { inChoice } = this;
    const read = (): true | null => {
      const edits = this.edits.length;
      if (isAsync) this.next();
      this.typeParameters();
      this.parameters(start, null);
      const typed = this.is(':');
      this.returnType();
      // A type before "=>" may have had several lines, but no line may end there.
      if (!this.is('=>')) return null;
      if (this.tok.nl && !typed) return null;
      const lost = this.edits.slice(edits).filter((edit) => edit.text.trim() === '' && edit.text.includes('\n') && (isAsync || edit.end === this.last));
      if (typed || lost.length > 0) {
        let count = 0;
        for (const edit of lost) {
          count += edit.text.split('\n').length - 1;
          edit.text = ' ';
        }
        if (this.tok.nl) {
          const gap = this.source.slice(this.last, this.tok.start);
          count += gap.split('\n').length - 1;
          this.edits.push({ start: this.last, end: this.tok.start, text: ' ' });
          this.tok = { ...this.tok, nl: false };
        }
        if (count > 0) this.insert(this.tok.end, '\n'.repeat(count));
      }
      if (inChoice && typed) {
        this.arrowBody();
        return this.is(':') ? true : null;
      }
      return true;
    };
    if (!this.attempt(inChoice ? 'choice' : 'arrow', read)) return false;
    if (this.is('=>')) this.arrowBody();
    return true;
  }

  private choice(): void {
    this.binary();
    if (!this.is('?')) return;
    this.next();
    const { noIn, inChoice } = this;
    this.noIn = false;
    this.inChoice = true;
    this.assignment();
    this.noIn = noIn;
    this.inChoice = inChoice;
    this.expect(':');
    this.assignment();
  }

  private binary(): void {
    for (;;) {
      this.unary();
      // "as" and "satisfies" may follow each other, and come before another operator.
      while (this.tok.kind === 'name' && !this.tok.nl && (this.tok.text === 'as' || this.tok.text === 'satisfies')) {
        const { start } = this.tok;
        this.next();
        if (this.is('const')) this.next();
        else this.type();
        this.erase(start, this.last);
      }
      if (this.tok.kind === 'name' ? this.tok.text === 'instanceof' || (this.tok.text === 'in' && !this.noIn) : BINARY.has(this.operator())) this.next();
      else return;
    }
  }

  private unary(): void {
    while ((this.tok.kind === 'punct' && ['+', '-', '!', '~', '++', '--'].includes(this.tok.text)) || (this.tok.kind === 'name' && UNARY.has(this.tok.text))) this.next();
    this.leftSide();
    if ((this.is('++') || this.is('--')) && !this.tok.nl) this.next();
  }

  private leftSide(): void {
    if (this.is('new')) {
      this.next();
      if (this.take('.')) this.name();
      else this.leftSideOfNew();
    } else this.primary();
    this.after(true);
  }

  private leftSideOfNew(): void {
    if (this.is('new')) {
      this.next();
      this.leftSideOfNew();
    } else this.primary();
    this.after(false);
    if (this.is('(')) this.args();
  }

  /** What follows a value: its members, calls and templates. */
  private after(calls: boolean): void {
    for (;;) {
      if (this.take('.')) {
        if (this.tok.kind !== 'name' && this.tok.kind !== 'private') this.unexpected();
        this.next();
      } else if (calls && this.take('?.')) {
        if (this.is('<')) this.typeArguments(true);
        if (this.is('(')) this.args();
        else if (this.is('[')) this.index();
        else if (this.tok.kind === 'name' || this.tok.kind === 'private') this.next();
        else this.unexpected();
      } else if (this.is('[')) this.index();
      else if (this.is('(') && calls) this.args();
      else if (this.tok.kind === 'template') this.template(false);
      else if (this.is('!') && !this.tok.nl) {
        // Something is there: nothing is written of it. "!=" is a token of its own.
        this.erase(this.tok.start, this.tok.end);
        this.next();
      } else if (this.is('<')) {
        if (!this.attempt('arguments', () => this.callTypes())) return;
      } else return;
    }
  }

  /** `<string>` before a call, told from "less than" by what follows it. */
  private callTypes(): true | null {
    this.typeArguments(true);
    if (this.is('(') || this.tok.kind === 'template') return true;
    if (this.tok.kind === 'punct' && /^[<>+\-]$/.test(this.tok.text)) return null;
    if (this.tok.nl || this.tok.kind === 'end') return true;
    if (this.tok.kind === 'punct') return /^[{[!~/]$|^(?:\+\+|--)$/.test(this.tok.text) ? null : true;
    return this.tok.kind === 'name' && /^(?:in|instanceof|as|satisfies)$/.test(this.tok.text) ? true : null;
  }

  private index(): void {
    this.next();
    this.inside(() => this.expression());
    this.expect(']');
  }

  private args(): void {
    this.next();
    this.inside(() => this.list(')'));
  }

  private list(end: string): void {
    while (!this.is(end)) {
      if (end === ']' && this.take(',')) continue;
      this.take('...');
      this.assignment();
      if (!this.is(end)) this.expect(',');
    }
    this.next();
  }

  private primary(): void {
    const { kind, text, start } = this.tok;
    if (kind === 'number' || kind === 'string') return this.next();
    if (kind === 'template') return this.template(false);
    if (kind === 'private') return this.next();
    if (kind === 'name') {
      if (text === 'function' || (text === 'async' && this.peek().text === 'function' && !this.peek().nl)) {
        this.take('async');
        this.next();
        const generator = this.take('*');
        const name = this.is('(') || this.is('<') ? null : this.name();
        this.functionRest(start, name, generator, false);
        return;
      }
      if (text === 'class') return void this.classDeclaration(false);
      if (text === 'import') this.mistake('Nothing can be loaded here: “import()” and “import.meta” cannot be used.');
      if (RESERVED.has(text) && !VALUES.has(text)) this.unexpected();
      return this.next();
    }
    switch (text) {
      case '(':
        this.next();
        this.inside(() => this.expression());
        return this.expect(')');
      case '[':
        this.next();
        return this.inside(() => this.list(']'));
      case '{':
        return this.object();
      case '<':
        this.goTo(this.element(start));
        return;
      case '/':
      case '/=':
        return this.regex();
    }
    this.unexpected();
  }

  private regex(): void {
    const { source } = this;
    const { start } = this.tok;
    let inClass = false;
    for (let i = start + 1; ; i++) {
      const c = source[i];
      if (c === undefined || isLineEnd(c)) this.mistake('This regular expression is not closed.', start);
      if (c === '\\') i++;
      else if (c === '[') inClass = true;
      else if (c === ']') inClass = false;
      else if (c === '/' && !inClass) return this.goTo(this.flagsEnd(i + 1));
    }
  }

  private flagsEnd(at: number): number {
    while (/[a-z]/i.test(this.source[at] ?? '')) at++;
    return at;
  }

  private object(): void {
    this.next();
    this.inside(() => {
      while (!this.is('}')) {
        if (this.take('...')) this.assignment();
        else {
          const ends = (token: Token): boolean => /^[(<,:}=]$/.test(token.text);
          if (this.is('async') && !ends(this.peek())) this.next();
          const generator = this.take('*');
          if ((this.is('get') || this.is('set')) && !ends(this.peek())) this.next();
          const { kind, text, start } = this.tok;
          this.propertyName();
          if (this.is('(') || this.is('<')) this.functionRest(start, null, generator, false);
          else if (this.take(':')) this.assignment();
          else {
            if (kind !== 'name' || RESERVED.has(text)) this.unexpected();
            // Only in a pattern: ({ a = 1 } = b).
            if (this.take('=')) this.assignment();
          }
        }
        if (!this.is('}')) this.expect(',');
      }
    });
    this.next();
  }

  /** A template, as a value or as a type. */
  private template(asType: boolean): void {
    const { source } = this;
    const { start } = this.tok;
    let at = this.tok.end;
    for (;;) {
      const c = source[at];
      if (c === undefined) this.mistake('This template is not closed: its last ` is missing.', start);
      if (c === '\\') at += 2;
      else if (c === '`') return this.goTo(at + 1);
      else if (c === '$' && source[at + 1] === '{') {
        this.goTo(at + 2);
        if (asType) this.type();
        else this.inside(() => this.expression());
        if (!this.is('}')) this.expect('}');
        at = this.tok.end;
      } else at++;
    }
  }

  // JSX. Read by the character, since text and names have other rules there.

  /** An element that starts at `<`; gives where it ends. */
  private element(start: number): number {
    const { source } = this;
    if (++this.count > MOST_TOKENS) this.mistake('This code is too long to be read.', 0);
    let at = this.skipSpace(start + 1).at;
    const opening = this.elementName(at);
    const tag = source.slice(at, opening).replace(/\s+/g, '');
    if (tag === '' && source[at] !== '>') this.mistake('The name of an element was expected here. For “less than”, put a value before it.', at);
    at = opening;
    const isText = /^[a-z][^.]*$/.test(tag) || tag.includes('-') || tag.includes(':');
    const head = this.replace(start, at, `__evora.h(${tag === '' ? '__evora.Fragment' : isText ? quoted(tag) : tag}, `);
    if (source[at] === '<') {
      this.goTo(at);
      this.typeArguments(true);
      // Back to where the types ended, before any token that was read ahead.
      at = this.last;
    }
    let some = false;
    for (;;) {
      at = this.skipSpace(at).at;
      const c = source[at];
      if (c === undefined) this.mistake(`<${tag}> is not closed.`, start);
      if (c === '>' || (c === '/' && source[this.skipSpace(at + 1).at] === '>')) break;
      if (tag === '') this.unexpectedAt(at);
      some = true;
      at = this.attribute(at);
      this.insert(at, ',');
    }
    head.text = head.text.replace(/(\n*)$/, `${some ? '{' : 'null'}$1`);
    if (source[at] === '/') {
      const end = this.skipSpace(at + 1).at + 1;
      this.replace(at, end, some ? '})' : ')');
      return end;
    }
    this.replace(at, at + 1, some ? '}' : '');
    return this.children(at + 1, tag, start);
  }

  private unexpectedAt(at: number): never {
    return this.mistake(`Unexpected “${String.fromCodePoint(this.source.codePointAt(at) as number)}”.`, at);
  }

  /** The end of an element's name: `div`, `my-part`, `svg:path`, `Menu.Item`. */
  private elementName(at: number): number {
    const part = (from: number): number => {
      let end = this.identifierEnd(from);
      if (end > from) for (;;) {
        if (this.source[end] === '-') end++;
        else if (ID_PART.test(this.source[end] ?? ' ')) end++;
        else break;
      }
      return end;
    };
    let end = part(at);
    if (end === at) return at;
    while (this.source[end] === '.' || this.source[end] === ':') {
      const after = part(end + 1);
      if (after === end + 1) this.mistake('A name was expected here.', after);
      end = after;
    }
    return end;
  }

  private attribute(at: number): number {
    const { source } = this;
    if (source[at] === '{') {
      this.goTo(at + 1);
      if (!this.is('...')) this.mistake('Properties are written name={value}, or {...values} for all of an object.');
      this.next();
      this.inside(() => this.assignment());
      if (!this.is('}')) this.expect('}');
      const { start, end } = this.tok;
      this.replace(at, at + 1, '');
      this.replace(start, end, '');
      return end;
    }
    const end = this.elementName(at);
    if (end === at) this.unexpectedAt(at);
    const name = source.slice(at, end);
    // Written plainly, this name would set what the object inherits from.
    const key = name === '__proto__' ? '["__proto__"]' : quoted(name);
    const equals = this.skipSpace(end).at;
    if (source[equals] !== '=') {
      this.replace(at, end, `${key}: true`);
      return end;
    }
    this.replace(at, equals + 1, `${key}: `);
    const value = this.skipSpace(equals + 1).at;
    const c = source[value];
    if (c === '"' || c === "'") {
      const close = source.indexOf(c, value + 1);
      if (close < 0) this.mistake('This text is not closed: its last quotation mark is missing.', value);
      this.replace(value, close + 1, quoted(jsxAttribute(source.slice(value + 1, close))));
      return close + 1;
    }
    if (c === '{') return this.container(value, '(', false);
    if (c === '<') return this.element(value);
    return this.mistake('A value was expected here: text in quotation marks, or {something}.', value);
  }

  /** `{…}` as a value; gives where it ends. */
  private container(at: number, before: string, mayBeEmpty: boolean): number {
    this.goTo(at + 1);
    if (this.is('}')) {
      if (!mayBeEmpty) this.mistake('There has to be a value between { and }.');
      const { end } = this.tok;
      this.erase(at, end);
      return end;
    }
    const spread = mayBeEmpty && this.is('...');
    if (spread) {
      this.replace(this.tok.start, this.tok.end, '');
      this.next();
    }
    this.replace(at, at + 1, spread ? ', ...(' : before);
    this.inside(() => this.expression());
    if (!this.is('}')) this.expect('}');
    const { start, end } = this.tok;
    this.replace(start, end, ')');
    return end;
  }

  private children(from: number, tag: string, opened: number): number {
    const { source } = this;
    let at = from;
    for (;;) {
      let end = at;
      while (end < source.length && source[end] !== '<' && source[end] !== '{') {
        if (source[end] === '>' || source[end] === '}') this.mistake(`Write {'${source[end]}'} for “${source[end]}” in text.`, end);
        end++;
      }
      if (end > at) {
        const text = jsxText(source.slice(at, end));
        this.replace(at, end, text === '' ? '' : `, ${quoted(text)}`);
      }
      at = end;
      if (at >= source.length) this.mistake(tag === '' ? '<> is not closed: </> is missing.' : `<${tag}> is not closed: </${tag}> is missing.`, opened);
      if (source[at] === '{') {
        // Between the parentheses of the element, where a comma comes before each child.
        at = this.container(at, ', (', true);
        continue;
      }
      const inner = this.skipSpace(at + 1).at;
      if (source[inner] === '/') {
        const nameAt = this.skipSpace(inner + 1).at;
        const nameEnd = this.elementName(nameAt);
        const name = source.slice(nameAt, nameEnd);
        const close = this.skipSpace(nameEnd).at;
        if (name !== tag) this.mistake(`</${name}> does not fit <${tag}>, which is open here.`, at);
        if (source[close] !== '>') this.mistake('“>” was expected here.', close);
        this.replace(at, close + 1, ')');
        return close + 1;
      }
      this.insert(at, ', ');
      at = this.element(at);
    }
  }

  // Types: read, and taken out by whoever asked for them.

  private typeParameters(): void {
    if (!this.is('<')) return;
    const { start } = this.tok;
    this.next();
    while (!this.is('>')) {
      while (this.is('const') || ((this.is('in') || this.is('out')) && this.peek().kind === 'name')) this.next();
      this.name();
      if (this.take('extends')) this.type();
      if (this.take('=')) this.type();
      if (!this.is('>')) this.expect(',');
    }
    this.next();
    this.erase(start, this.last);
  }

  private typeArguments(erase: boolean): TypeShape[] {
    const { start } = this.tok;
    const out: TypeShape[] = [];
    this.expect('<');
    do out.push(this.type()); while (this.take(','));
    if (!this.is('>')) this.expect('>');
    if (erase) {
      const { end } = this.tok;
      this.erase(start, end);
    }
    this.next();
    return out;
  }

  private typeOrPredicate(): void {
    if (this.is('asserts') && this.peek().kind === 'name' && this.peek().text !== 'is' && !this.peek().nl) {
      this.next();
      this.next();
      if (this.take('is')) this.type();
      return;
    }
    if (this.tok.kind === 'name' && this.peek().text === 'is' && !this.peek().nl) {
      this.next();
      this.next();
    }
    this.type();
  }

  private noConditional = false;

  private type(): TypeShape {
    if (++this.count > MOST_TOKENS) this.mistake('This code is too long to be read.', 0);
    if (this.startsFunctionType()) return this.functionType();
    const checked = this.union();
    if (this.noConditional || !this.is('extends') || this.tok.nl) return checked;
    this.next();
    const before = this.noConditional;
    this.noConditional = true;
    this.type();
    this.noConditional = before;
    this.expect('?');
    this.type();
    this.expect(':');
    this.type();
    return OTHER;
  }

  private startsFunctionType(): boolean {
    if (this.is('<') || this.is('new')) return true;
    if (this.is('abstract') && this.peek().text === 'new') return true;
    if (!this.is('(')) return false;
    let token = this.peek();
    const isPunct = (text: string): boolean => token.kind === 'punct' && token.text === text;
    if (isPunct(')') || isPunct('...')) return true;
    if (token.kind === 'name') token = this.read(token.end);
    else if (isPunct('{') || isPunct('[')) {
      let depth = 0;
      do {
        if (token.kind === 'end' || token.kind === 'template') return false;
        if (isPunct('{') || isPunct('[')) depth++;
        else if (isPunct('}') || isPunct(']')) depth--;
        token = this.read(token.end);
      } while (depth > 0);
    } else return false;
    if ([':', ',', '?', '='].some(isPunct)) return true;
    return isPunct(')') && this.read(token.end).text === '=>';
  }

  private functionType(): TypeShape {
    this.take('abstract');
    this.take('new');
    this.signature();
    this.expect('=>');
    this.typeOrPredicate();
    return OTHER;
  }

  /** Type parameters and parameters, of which nothing is kept: they are taken out with the type they are in. */
  private signature(): void {
    const { length } = this.edits;
    const functions = this.functions.length;
    const before = this.noConditional;
    this.noConditional = false;
    this.typeParameters();
    this.parameters(this.tok.start, null);
    this.noConditional = before;
    this.edits.length = length;
    this.functions.length = functions;
  }

  private union(): TypeShape {
    this.take('|');
    const of = [this.intersection()];
    while (this.take('|')) of.push(this.intersection());
    return of.length === 1 ? (of[0] as TypeShape) : { kind: 'union', of };
  }

  private intersection(): TypeShape {
    this.take('&');
    const of = [this.typeOperator()];
    while (this.take('&')) of.push(this.typeOperator());
    return of.length === 1 ? (of[0] as TypeShape) : { kind: 'both', of };
  }

  private typeOperator(): TypeShape {
    if (this.startsFunctionType()) return this.functionType();
    if (this.tok.kind === 'name' && /^(?:keyof|unique|readonly|infer)$/.test(this.tok.text)) {
      const after = this.peek();
      const { text } = this.tok;
      if (['name', 'string', 'template', 'number'].includes(after.kind) || /^[([{]$/.test(after.text)) {
        this.next();
        if (text !== 'infer') return this.typeOperator() && OTHER;
        this.name();
        // `infer X extends Y` only when it is not the question of a conditional type.
        if (this.is('extends') && this.noConditional) {
          this.attempt('infer', () => {
            this.next();
            this.type();
            return this.is('?') ? null : true;
          });
        }
        return OTHER;
      }
    }
    let type = this.typePrimary();
    while (this.is('[') && !this.tok.nl) {
      this.next();
      if (!this.is(']')) this.insideType(() => this.type());
      this.expect(']');
      type = OTHER;
    }
    return type;
  }

  private insideType<T>(read: () => T): T {
    const before = this.noConditional;
    this.noConditional = false;
    const out = read();
    this.noConditional = before;
    return out;
  }

  private typePrimary(): TypeShape {
    const { kind, text } = this.tok;
    if (kind === 'string') {
      const value = this.stringValue(this.tok);
      this.next();
      return { kind: 'value', value };
    }
    if (kind === 'number') {
      this.next();
      return { kind: 'value', value: Number(text.replace(/_/g, '')) };
    }
    if (kind === 'template') {
      this.insideType(() => this.template(true));
      return OTHER;
    }
    if (kind === 'punct') {
      if (this.take('-')) {
        if ((this.tok.kind as TokenKind) !== 'number') this.unexpected();
        this.next();
        return { kind: 'name', name: 'number', args: [] };
      }
      if (this.take('(')) {
        const type = this.insideType(() => this.type());
        this.expect(')');
        return type;
      }
      if (this.take('[')) {
        this.insideType(() => {
          while (!this.is(']')) {
            this.take('...');
            if (this.tok.kind === 'name') {
              const after = this.peek();
              if (after.text === ':' || (after.text === '?' && this.read(after.end).text === ':')) {
                this.next();
                this.take('?');
                this.next();
              }
            }
            this.type();
            this.take('?');
            if (!this.is(']')) this.expect(',');
          }
        });
        this.next();
        return OTHER;
      }
      if (this.is('{')) return this.insideType(() => this.objectType());
      this.mistake(this.tok.text === '' ? 'A type was expected here.' : `A type was expected here, not “${text}”.`);
    }
    if (kind !== 'name') this.mistake('A type was expected here.');
    if (text === 'true' || text === 'false') {
      this.next();
      return { kind: 'value', value: text === 'true' };
    }
    if (text === 'typeof') {
      this.next();
      if (this.is('import')) return this.importType();
      return this.typeName() && OTHER;
    }
    if (text === 'import') return this.importType();
    if (text === 'null' || text === 'void' || text === 'this') {
      this.next();
      return { kind: 'name', name: text, args: [] };
    }
    if (RESERVED.has(text)) this.mistake(`A type was expected here, not “${text}”.`);
    return this.typeName();
  }

  private importType(): TypeShape {
    this.next();
    this.expect('(');
    if (this.tok.kind !== 'string') this.unexpected();
    this.next();
    this.expect(')');
    if (this.take('.')) this.typeName();
    return OTHER;
  }

  private typeName(): TypeShape {
    let name = this.tok.text;
    if (this.tok.kind !== 'name') this.unexpected();
    this.next();
    while (this.is('.')) {
      this.next();
      name += `.${this.tok.text}`;
      if (this.tok.kind !== 'name' && this.tok.kind !== 'private') this.unexpected();
      this.next();
    }
    // What these are is known: a "<" after one is "less than", as in `size as number < 5`.
    const args = this.is('<') && !this.tok.nl && !KEYWORD_TYPES.has(name) ? this.insideType(() => this.typeArguments(false)) : [];
    return { kind: 'name', name, args };
  }

  private objectType(): TypeShape {
    const members: { name: string; optional: boolean; type: TypeShape }[] = [];
    this.expect('{');
    while (!this.is('}')) {
      if (this.take(',') || this.take(';')) continue;
      if (this.tok.kind === 'end') this.expect('}');
      if ((this.is('+') || this.is('-')) && this.peek().text === 'readonly') this.next();
      const ends = (token: Token): boolean => /^[(<,:};?]$/.test(token.text) || token.nl;
      while ((this.is('readonly') || this.is('get') || this.is('set')) && !ends(this.peek())) this.next();
      if (this.is('(') || this.is('<') || (this.is('new') && /^[(<]$/.test(this.peek().text))) {
        this.take('new');
        this.signature();
        if (this.take(':')) this.typeOrPredicate();
      } else {
        let name: string | null = null;
        if (this.take('[')) {
          const after = this.peek();
          if (this.tok.kind === 'name' && after.text === ':') {
            this.next();
            this.next();
            this.type();
          } else if (this.tok.kind === 'name' && after.text === 'in') {
            this.next();
            this.next();
            this.type();
            if (this.take('as')) this.type();
          } else this.inside(() => this.assignment());
          this.expect(']');
        } else {
          name = this.tok.kind === 'string' ? this.stringValue(this.tok) : this.tok.text;
          this.propertyName();
        }
        if (!this.take('-')) this.take('+');
        const optional = this.take('?');
        if (this.is('(') || this.is('<')) {
          this.signature();
          if (this.take(':')) this.typeOrPredicate();
          name = null;
        } else {
          const type = this.take(':') ? this.type() : OTHER;
          if (name !== null) members.push({ name, optional, type });
        }
      }
      if (!this.is('}') && !this.is(',') && !this.is(';') && !this.tok.nl) this.expect(';');
    }
    this.next();
    return { kind: 'object', members };
  }
}

/** The value of a property written as text: characters by name are written out, and lines are kept. */
const jsxAttribute = (raw: string): string => decodeEntities(raw);

/** The text between the quotation marks of a string in JavaScript, when it is plain enough to be read without running it. */
export function literalText(inner: string): string | null {
  if (!inner.includes('\\')) return inner;
  const simple: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', v: '\v', '0': '\0' };
  return inner.replace(/\\(?:u\{([\da-f]{1,6})\}|u([\da-f]{4})|x([\da-f]{2})|(\r\n|[\s\S]))/gi, (_, long?: string, four?: string, two?: string, one?: string) => {
    const hex = long ?? four ?? two;
    if (hex !== undefined) {
      const code = parseInt(hex, 16);
      return code > 0x10ffff ? '' : String.fromCodePoint(code);
    }
    return one === undefined || /[\r\n]/.test(one) ? '' : (simple[one] ?? one);
  });
}

/** Turns a module with one React component into the body of a function. Throws a `CodeSyntaxError` for what cannot be read. */
export function transformModule(source: string): TransformedModule {
  try {
    return new Transformer(source.replace(/\r\n?/g, '\n')).run();
  } catch (error) {
    if (error instanceof RangeError) throw new CodeSyntaxError('This code has too many things inside one another.', 1, 1);
    throw error;
  }
}
