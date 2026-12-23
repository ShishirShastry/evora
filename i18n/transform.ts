import MagicString from 'magic-string';
import { parseSync, type ESTree } from 'vite';
import {
  CODE_CONSTANTS, CODE_PROPERTIES, CONSTANTS_ONLY, DESKTOP, INTERFACE, LIBRARY, MEANINGS, MESSAGE_ARGUMENTS, NAME_TABLES, SKIPPED, TEXT_ARGUMENTS, TEXT_ATTRIBUTES, TEXT_CONSTANTS, TEXT_ERRORS, WARNING_ARGUMENTS, WORD_ARGUMENTS, hasWords, readsAsRemark, readsAsWords,
} from './rules.ts';

/**
 * Finds the English texts of a source file and makes each a call that looks
 * its translation up, so the source itself stays plain English:
 *
 *   <p>Copied {count} layer{count === 1 ? '' : 's'}.</p>
 *
 * is one text with two forms, "Copied {0} layer." and "Copied {0} layers.",
 * rather than four scraps no translator could put in order. In English every
 * call gives back exactly the text that was written.
 */

/** One text found: its forms (more than one where a word depends on a condition), and where it is. */
export interface FoundText {
  forms: string[];
  line: number;
}

type Node = ESTree.Node & { start: number; end: number; [key: string]: unknown };
type Part = { text: string } | { arg: Node } | { choice: string[]; node: Node };

/** The most forms one text may have; past it, its conditional words are left as separate texts. */
const MAX_FORMS = 8;
/** Elements that sit inside a sentence. */
const INLINE = new Set(['strong', 'b', 'em', 'i', 'code', 'kbd', 'a', 'span', 'button']);

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', hellip: '…', mdash: '—', ndash: '–', middot: '·', times: '×', rarr: '→', larr: '←', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’' };

/** The text of JSX source with its entities read, or null when one is not known. */
function decode(raw: string): string | null {
  let known = true;
  const text = raw.replace(/&(#x?[0-9a-fA-F]+|\w+);/g, (_, name: string) => {
    if (name[0] === '#') return String.fromCodePoint(name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10));
    if (!(name in ENTITIES)) known = false;
    return ENTITIES[name] ?? '';
  });
  return known ? text : null;
}

/** JSX's own rule for space: a line break and the indentation around it is nothing, or one space between words. */
function cleanJsxText(raw: string): string {
  const lines = raw.split(/\r\n|\n|\r/);
  let last = 0;
  lines.forEach((line, index) => {
    if (/[^ \t]/.test(line)) last = index;
  });
  let out = '';
  lines.forEach((line, index) => {
    let text = line.replace(/\t/g, ' ');
    if (index > 0) text = text.replace(/^ +/, '');
    if (index < lines.length - 1) text = text.replace(/ +$/, '');
    if (text) out += index < last ? `${text} ` : text;
  });
  return out;
}

const unwrap = (node: Node): Node =>
  node.type === 'ParenthesizedExpression' || node.type === 'TSAsExpression' || node.type === 'TSNonNullExpression' || node.type === 'TSSatisfiesExpression' ? unwrap(node.expression as Node) : node;

const isString = (node: Node): boolean => node.type === 'Literal' && typeof node.value === 'string';

const cooked = (quasi: Node): string => (quasi.value as { cooked: string }).cooked;

/** The strings a conditional can be, when it can only be plain strings; null when it can be anything else. */
function choices(node: Node): string[] | null {
  const bare = unwrap(node);
  if (isString(bare)) return [bare.value as string];
  if (bare.type === 'TemplateLiteral' && (bare.quasis as Node[]).length === 1) return [cooked((bare.quasis as Node[])[0] as Node)];
  if (bare.type !== 'ConditionalExpression') return null;
  const yes = choices(bare.consequent as Node);
  const no = choices(bare.alternate as Node);
  return yes && no ? [...yes, ...no] : null;
}

function containsJsx(node: unknown): boolean {
  if (!node || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(containsJsx);
  const { type } = node as Node;
  if (type === 'JSXElement' || type === 'JSXFragment') return true;
  return Object.values(node).some((value) => typeof value === 'object' && containsJsx(value));
}

export interface Transformed {
  texts: FoundText[];
  /** The rewritten source, when anything was found. */
  code: MagicString | null;
}

/** `file` is the path from the repository's root, with forward slashes; `runtime` is the way from it to `src/i18n`. */
export function transformSource(file: string, source: string, runtime = '/src/i18n'): Transformed {
  const none: Transformed = { texts: [], code: null };
  const inInterface = INTERFACE.test(file) || DESKTOP.test(file);
  const constantsOnly = CONSTANTS_ONLY.test(file);
  if (SKIPPED.test(file) || (!inInterface && !LIBRARY.test(file))) return none;
  const parsed = parseSync(file, source);
  if (parsed.errors.length > 0) return none;

  const out = new MagicString(source);
  const texts: FoundText[] = [];
  let usesRich = false;
  let usesLower = false;

  const record = (forms: string[], at: number): void => {
    texts.push({ forms, line: source.slice(0, at).split('\n').length });
  };

  const meanings = MEANINGS[file] ?? {};
  const withMeaning = (text: string): string => (Object.hasOwn(meanings, text) ? `${text}##${meanings[text]}` : text);

  /** The forms of a text made of parts, and how the arguments choose among them. */
  function formsOf(parts: Part[]): { forms: string[]; counts: number[] } {
    let forms = [''];
    const counts: number[] = [];
    let index = 0;
    for (const part of parts) {
      if ('text' in part) forms = forms.map((form) => form + part.text);
      else if ('arg' in part) {
        forms = forms.map((form) => `${form}{${index}}`);
        counts.push(0);
        index += 1;
      } else {
        forms = forms.flatMap((form) => part.choice.map((word) => form + word));
        counts.push(part.choice.length);
        index += 1;
      }
    }
    return { forms, counts };
  }

  const literal = (value: unknown): string => JSON.stringify(value).replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

  /** The opening of the call for a text: its one form, or its forms with how many each argument chooses from (0: it is a value). */
  const opening = (name: string, parts: Part[]): string => {
    const { forms: bare, counts } = formsOf(parts);
    const forms = bare.map(withMeaning);
    return forms.length === 1 ? `${name}(${literal(forms[0])}` : `${name}([${literal(forms)}, ${literal(counts)}]`;
  };

  /** Rewrites a conditional of plain strings as the number of the one it picks. */
  function numberChoices(node: Node, from = 0): number {
    const bare = unwrap(node);
    if (bare.type !== 'ConditionalExpression') {
      out.overwrite(node.start, node.end, String(from));
      return from + 1;
    }
    visit(bare.test as Node);
    return numberChoices(bare.alternate as Node, numberChoices(bare.consequent as Node, from));
  }

  /** Splits what a template's or sentence's `${…}` holds into a part: words it chooses from, or a value. */
  function partOf(node: Node, forms: number): Part {
    const words = choices(node);
    if (words && words.length > 1 && forms * words.length <= MAX_FORMS && words.some((word) => /\p{L}/u.test(word))) return { choice: words, node };
    return { arg: node };
  }

  function emitPart(part: Part): void {
    if ('choice' in part) numberChoices(part.node);
    else if ('arg' in part) show(part.arg);
  }

  /** A template literal in a place that shows words. Returns whether it was taken. */
  function takeTemplate(node: Node, wanted: (text: string) => boolean): boolean {
    const quasis = node.quasis as Node[];
    const expressions = node.expressions as Node[];
    const parts: Part[] = [];
    let forms = 1;
    quasis.forEach((quasi, index) => {
      const text = cooked(quasi);
      if (text) parts.push({ text });
      const expression = expressions[index];
      if (!expression) return;
      const part = partOf(expression, forms);
      if ('choice' in part) forms *= part.choice.length;
      parts.push(part);
    });
    const made = formsOf(parts).forms;
    if (!made.some(wanted)) return false;
    record(made.map(withMeaning), node.start);
    if (expressions.length === 0) {
      out.overwrite(node.start, node.end, `${opening('__t', parts)})`);
      return true;
    }
    // `Copied ${count} of ${all}` becomes __t("Copied {0} of {1}", count, all), piece by piece, so what is inside keeps its place.
    let cursor = node.start;
    expressions.forEach((expression, index) => {
      out.overwrite(cursor, expression.start, index === 0 ? `${opening('__t', parts)}, ` : ', ');
      cursor = expression.end;
    });
    out.overwrite(cursor, node.end, ')');
    for (const part of parts) emitPart(part);
    return true;
  }

  /** An expression in a place that shows words: its strings are texts, through conditions and fallbacks. */
  function show(node: Node, wanted: (text: string) => boolean = hasWords): void {
    switch (node.type) {
      case 'Literal':
        if (typeof node.value === 'string' && wanted(node.value)) {
          const text = withMeaning(node.value);
          record([text], node.start);
          out.overwrite(node.start, node.end, `__t(${literal(text)})`);
        }
        return;
      case 'TemplateLiteral':
        if (!takeTemplate(node, wanted)) (node.expressions as Node[]).forEach((expression) => show(expression, wanted));
        return;
      case 'ConditionalExpression':
        visit(node.test as Node);
        show(node.consequent as Node, wanted);
        show(node.alternate as Node, wanted);
        return;
      case 'LogicalExpression':
        if (node.operator === '&&') visit(node.left as Node);
        else show(node.left as Node, wanted);
        show(node.right as Node, wanted);
        return;
      case 'ParenthesizedExpression':
      case 'TSAsExpression':
      case 'TSNonNullExpression':
      case 'TSSatisfiesExpression':
        show(node.expression as Node, wanted);
        return;
      case 'CallExpression': {
        // `${name.toLowerCase()}` in a sentence: German keeps its nouns' capitals, so the language decides.
        // Only where words are sure to be shown: elsewhere it may be a search, a file's name or a command's id.
        const callee = node.callee as Node;
        if (wanted === hasWords && callee.type === 'MemberExpression' && !callee.computed && !callee.optional && (callee.property as Node).name === 'toLowerCase' && (node.arguments as Node[]).length === 0) {
          usesLower = true;
          out.appendLeft(node.start, '__l(');
          out.overwrite((callee.object as Node).end, node.end, ')');
          show(callee.object as Node, wanted);
          return;
        }
        visit(node);
        return;
      }
      default:
        visit(node);
    }
  }

  // ------------------------------------------------------------ JSX children

  /** Children of an element: runs of words, values and inline elements become one text each. */
  function children(nodes: Node[]): void {
    let run: Node[] = [];
    const flush = (): void => {
      if (run.length > 0) sentence(run);
      run = [];
    };
    for (const child of nodes) {
      if (child.type === 'JSXText' || isInline(child) || isValue(child)) run.push(child);
      else {
        flush();
        visit(child);
      }
    }
    flush();
  }

  function isInline(node: Node): boolean {
    if (node.type !== 'JSXElement') return false;
    const name = (node.openingElement as Node).name as Node;
    return name.type === 'JSXIdentifier' && INLINE.has(name.name as string);
  }

  /** `{…}` that gives a word or a number, not elements. */
  function isValue(node: Node): boolean {
    if (node.type !== 'JSXExpressionContainer') return false;
    const expression = node.expression as Node;
    return expression.type !== 'JSXEmptyExpression' && !containsJsx(expression) && !(expression.type === 'CallExpression' && ((expression.callee as Node).property as Node | undefined)?.name === 'map');
  }

  function sentence(run: Node[]): void {
    const texts: (string | null)[] = run.map((node) => (node.type === 'JSXText' ? decode(cleanJsxText(node.value as string)) : isBlank(node) ? ' ' : null));
    // Text that could not be read: leave the run as it is.
    if (run.some((node, index) => node.type === 'JSXText' && texts[index] === null)) return run.forEach((node) => node.type !== 'JSXText' && visit(node));
    let first = 0;
    let last = run.length - 1;
    // An element or value on a line of its own beside the words (an icon, a count in a badge) is not part of the sentence.
    const joined = (index: number, side: 1 | -1): boolean => {
      const beside = texts[index + side];
      if (beside === null || beside === undefined) return false;
      return side === 1 ? beside !== '' && !/^\s*\n/.test(rawOf(run[index + 1] as Node)) : beside !== '' && !/\n\s*$/.test(rawOf(run[index - 1] as Node));
    };
    const words = (index: number): boolean => texts[index] !== null && (texts[index] as string).trim() !== '';
    while (first <= last && !words(first) && !(texts[first] === null && joined(first, 1) && hasWordsAhead(first))) {
      if (texts[first] === null) visit(run[first] as Node);
      first += 1;
    }
    while (last >= first && !words(last) && !(texts[last] === null && joined(last, -1))) {
      if (texts[last] === null) visit(run[last] as Node);
      last -= 1;
    }
    function hasWordsAhead(from: number): boolean {
      return run.slice(from).some((_, offset) => words(from + offset));
    }
    if (first > last) return;
    const taken = run.slice(first, last + 1);
    const parts: Part[] = [];
    let forms = 1;
    taken.forEach((node, offset) => {
      const text = texts[first + offset];
      if (text !== null && text !== undefined) {
        if (text) parts.push({ text });
        return;
      }
      if (node.type === 'JSXElement') {
        parts.push({ arg: node });
        return;
      }
      const expression = node.expression as Node;
      const part = partOf(expression, forms);
      if ('choice' in part) forms *= part.choice.length;
      parts.push(part);
    });
    const made = formsOf(parts).forms;
    if (!made.some(hasWords) || !parts.some((part) => 'text' in part || 'choice' in part)) {
      taken.forEach((node) => node.type !== 'JSXText' && visit(node));
      return;
    }
    record(made.map(withMeaning), (taken[0] as Node).start);
    const rich = parts.some((part) => 'arg' in part);
    if (rich) usesRich = true;
    // Each node of the run becomes one argument (or nothing, for words); the first also opens the call.
    let opened = false;
    const open = (): string => {
      if (opened) return ', ';
      opened = true;
      return `{${opening(rich ? '__x' : '__t', parts)}, `;
    };
    taken.forEach((node, offset) => {
      if (texts[first + offset] !== null) {
        const lead = opened ? '' : `{${opening(rich ? '__x' : '__t', parts)}`;
        opened = true;
        out.overwrite(node.start, node.end, lead || ' ');
        return;
      }
      const lead = opened ? ', ' : open();
      if (node.type === 'JSXElement') {
        out.appendLeft(node.start, lead);
        visit(node);
        return;
      }
      const expression = node.expression as Node;
      out.overwrite(node.start, expression.start, lead);
      out.overwrite(expression.end, node.end, ' ');
      const part = partOf(expression, 1);
      const chosen = parts.find((candidate) => 'choice' in candidate && candidate.node === expression);
      if (chosen && 'choice' in part) numberChoices(expression);
      else show(expression);
    });
    out.appendRight((taken[taken.length - 1] as Node).end, ')}');
  }

  const rawOf = (node: Node): string => source.slice(node.start, node.end);

  /** `{' '}`: a space written out. */
  function isBlank(node: Node): boolean {
    return node.type === 'JSXExpressionContainer' && isString(node.expression as Node) && /^\s+$/.test((node.expression as Node).value as string);
  }

  // ------------------------------------------------------------ everything else

  /** The name a call goes by: `setError`, or `add` of `warnings.add`. */
  function calleeName(node: Node): string {
    const callee = unwrap(node.callee as Node);
    if (callee.type === 'Identifier') return callee.name as string;
    if (callee.type === 'MemberExpression' && !callee.computed) return (callee.property as Node).name as string;
    if (callee.type === 'ChainExpression') return '';
    return '';
  }

  function propertyName(node: Node): string {
    const key = node.key as Node;
    return key.type === 'Identifier' ? (key.name as string) : String(key.value ?? '');
  }

  function visitAll(value: unknown): void {
    if (Array.isArray(value)) value.forEach((item) => visitAll(item));
    else if (value && typeof value === 'object' && 'type' in value) visit(value as Node);
  }

  function visitChildren(node: Node): void {
    for (const [key, value] of Object.entries(node)) if (value && typeof value === 'object' && key !== 'loc') visitAll(value);
  }

  /** Shows a value if it reads like words, and looks inside it otherwise. */
  const maybe = (node: Node | null | undefined): void => {
    if (node) show(node, readsAsWords);
  };

  function visit(node: Node): void {
    const { type } = node;
    if (type.startsWith('TS') && !/^TS(As|Satisfies|NonNull|Instantiation)/.test(type)) return;
    switch (type) {
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
        return;
      case 'JSXElement': {
        const opening = node.openingElement as Node;
        (opening.attributes as Node[]).forEach((attribute) => visit(attribute));
        children(node.children as Node[]);
        return;
      }
      case 'JSXFragment':
        children(node.children as Node[]);
        return;
      case 'JSXExpressionContainer':
        if ((node.expression as Node).type !== 'JSXEmptyExpression') show(node.expression as Node);
        return;
      case 'JSXAttribute': {
        const name = (node.name as Node).name;
        const value = node.value as Node | null;
        if (!value) return;
        if (typeof name !== 'string' || !TEXT_ATTRIBUTES.has(name)) {
          if (value.type === 'JSXExpressionContainer') visit(value.expression as Node);
          return;
        }
        if (value.type === 'JSXExpressionContainer') return show(value.expression as Node);
        if (!isString(value)) return visit(value);
        const text = decode(value.value as string);
        if (text === null || !hasWords(text)) return;
        record([withMeaning(text)], value.start);
        out.overwrite(value.start, value.end, `{__t(${literal(withMeaning(text))})}`);
        return;
      }
      case 'Property': {
        const name = node.computed ? '' : propertyName(node);
        if (node.computed) visit(node.key as Node);
        const value = node.value as Node;
        if (CODE_PROPERTIES.has(name)) visitCode(value);
        else if (inInterface || /^(label|title|hint|message|detail|note|description|reason)$/.test(name)) maybe(value);
        else visit(value);
        return;
      }
      case 'CallExpression':
      case 'NewExpression': {
        const name = calleeName(node);
        visit(node.callee as Node);
        const table = inInterface ? TEXT_ARGUMENTS : WARNING_ARGUMENTS;
        const shown = type === 'NewExpression' ? (TEXT_ERRORS.test(name) ? [0, 1] : []) : Object.hasOwn(table, name) ? (table[name] as readonly number[]) : [];
        (node.arguments as Node[]).forEach((argument, index) => {
          if (inInterface && Object.hasOwn(WORD_ARGUMENTS, name) && WORD_ARGUMENTS[name]?.includes(index)) show(argument);
          else if (!inInterface && Object.hasOwn(MESSAGE_ARGUMENTS, name) && MESSAGE_ARGUMENTS[name]?.includes(index)) show(argument);
          else if (!shown.includes(index)) visitCode(argument);
          else show(argument, type === 'NewExpression' || !inInterface ? readsAsRemark : readsAsWords);
        });
        return;
      }
      case 'VariableDeclarator': {
        const id = node.id as Node;
        if (!node.init) return;
        const name = id.type === 'Identifier' ? (id.name as string) : '';
        if (id.type !== 'Identifier') visit(id);
        if (TEXT_CONSTANTS.test(name)) {
          const table = unwrap(node.init as Node);
          if (table.type === 'ObjectExpression') (table.properties as Node[]).forEach((property) => property.type === 'Property' && show(property.value as Node));
          else show(table);
          return;
        }
        if (constantsOnly) return;
        // A table of names, whose keys can be any word (also "type" or "style").
        if (inInterface && NAME_TABLES.test(name) && !CODE_CONSTANTS.test(name)) {
          const table = unwrap(node.init as Node);
          if (table.type === 'ObjectExpression') {
            (table.properties as Node[]).forEach((property) => (property.type === 'Property' ? maybe(property.value as Node) : visit(property)));
            return;
          }
        }
        if (CODE_CONSTANTS.test(name) || /^(name|key|id|className|css|style|label)$/i.test(name) && !inInterface) visitCode(node.init as Node);
        else if (inInterface) maybe(node.init as Node);
        else visit(node.init as Node);
        return;
      }
      case 'ReturnStatement':
        if (inInterface) maybe(node.argument as Node | null);
        else if (node.argument) visit(node.argument as Node);
        return;
      case 'ArrowFunctionExpression':
        visitAll(node.params);
        if (inInterface && (node.body as Node).type !== 'BlockStatement') maybe(node.body as Node);
        else visit(node.body as Node);
        return;
      case 'AssignmentExpression':
        visit(node.left as Node);
        if (inInterface && node.operator === '=') maybe(node.right as Node);
        else visit(node.right as Node);
        return;
      case 'AssignmentPattern':
        visit(node.left as Node);
        if (inInterface) maybe(node.right as Node);
        else visit(node.right as Node);
        return;
      case 'ArrayExpression': {
        (node.elements as (Node | null)[]).forEach((element) => {
          if (!element) return;
          if (inInterface) maybe(element);
          else visit(element);
        });
        return;
      }
      case 'MemberExpression':
        // ['Enter', 'Escape'].includes(key): a list to look in, not to show. One that is mapped, filtered or joined is made into something.
        if ((node.object as Node).type === 'ArrayExpression' && !['map', 'filter', 'join'].includes((node.property as Node).name as string)) visitCode(node.object as Node);
        else visit(node.object as Node);
        if (node.computed) visit(node.property as Node);
        return;
      default:
        visitChildren(node);
    }
  }

  /** Something that is not shown itself; what is inside it (a function, an object, elements) is still looked at. */
  function visitCode(node: Node): void {
    const bare = unwrap(node);
    if (bare.type === 'Literal') return;
    if (bare.type === 'TemplateLiteral') return (bare.expressions as Node[]).forEach(visitCode);
    if (bare.type === 'ConditionalExpression') {
      visit(bare.test as Node);
      visitCode(bare.consequent as Node);
      visitCode(bare.alternate as Node);
      return;
    }
    if (bare.type === 'LogicalExpression') {
      visitCode(bare.left as Node);
      visitCode(bare.right as Node);
      return;
    }
    if (bare.type === 'ArrayExpression') return (bare.elements as (Node | null)[]).forEach((element) => element && visitCode(element));
    visit(bare);
  }

  const body = (parsed.program as unknown as Node).body as Node[];
  if (constantsOnly) {
    for (const statement of body) {
      const declaration = statement.type === 'ExportNamedDeclaration' ? (statement.declaration as Node | null) : statement;
      if (declaration?.type === 'VariableDeclaration') visitAll(declaration.declarations);
    }
  } else visitAll(body);
  if (texts.length === 0) return none;
  // Imports may stand anywhere at the top level; at the end they move no line.
  out.append(`\nimport { translate as __t${usesLower ? ', lowerCase as __l' : ''} } from ${literal(`${runtime}/translate`)};\n`);
  if (usesRich) out.append(`import { translateRich as __x } from ${literal(`${runtime}/rich`)};\n`);
  return { texts, code: out };
}
