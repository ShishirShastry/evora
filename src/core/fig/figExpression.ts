import type { Document, Variable } from '../document/schema';
import { ExpressionError, expressionTokens, type ExpressionToken } from '../prototype/expression';
import type { KiwiObject } from './kiwi';

/**
 * Prototype expressions as Figma keeps them: a tree of functions
 * (`Expression { expressionFunction, expressionArguments }`), each argument a
 * value, an alias to a variable or another expression, with the type it
 * gives. Evora writes expressions as text (prototype/expression.ts), with the
 * same precedence as here.
 */

type Kind = 'BOOLEAN' | 'FLOAT' | 'STRING' | 'COLOR';
interface Part {
  data: KiwiObject;
  kind: Kind;
  /** Its value, when it is written out. */
  literal?: number | string;
}

const FUNCTIONS: Record<string, string> = { '+': 'ADDITION', '-': 'SUBTRACTION', '*': 'MULTIPLY', '/': 'DIVIDE', '==': 'EQUALS', '!=': 'NOT_EQUAL', '<': 'LESS_THAN', '<=': 'LESS_THAN_OR_EQUAL', '>': 'GREATER_THAN', '>=': 'GREATER_THAN_OR_EQUAL', and: 'AND', '&&': 'AND', or: 'OR', '||': 'OR' };

const call = (name: string, args: readonly Part[], kind: Kind): Part => ({
  data: { value: { expressionValue: { expressionFunction: name, expressionArguments: args.map((arg) => arg.data) } }, dataType: 'EXPRESSION', resolvedDataType: kind },
  kind,
});
const text = (value: string): Part => ({ data: { value: { textValue: value }, dataType: 'STRING', resolvedDataType: 'STRING' }, kind: 'STRING', literal: value });
const number = (value: number): Part => ({ data: { value: { floatValue: value }, dataType: 'FLOAT', resolvedDataType: 'FLOAT' }, kind: 'FLOAT', literal: value });
const truth = (part: Part): Part => (part.kind === 'BOOLEAN' ? part : call('IS_TRUTHY', [part], 'BOOLEAN'));

/** The variable an expression means by a name: the first of that name, or "Collection/Name", as the player finds it. */
export function variableNamed(doc: Document, name: string): Variable | undefined {
  const all = Object.values(doc.variables);
  return all.find((variable) => variable.name === name) ?? all.find((variable) => `${doc.variableCollections[variable.collectionId]?.name}/${variable.name}` === name);
}

/**
 * An expression as Figma's `VariableData`, or null when it cannot be read or
 * uses what Figma's expressions do not have (the remainder `%`, a variable's
 * value in a named mode). With `condition`, what it gives is true or false.
 */
export function figExpressionOut(source: string, doc: Document, guid: (key: string) => KiwiObject, condition = false): KiwiObject | null {
  let tokens: ExpressionToken[];
  try {
    tokens = expressionTokens(source);
  } catch (error) {
    if (error instanceof ExpressionError) return null;
    throw error;
  }
  let at = 0;
  const take = (...ops: string[]): string | null => {
    const token = tokens[at];
    if (!token || (token.kind !== 'op' && token.kind !== 'word') || !ops.includes(token.value)) return null;
    at++;
    return token.value;
  };
  // Each step gives null when the expression cannot be written.
  const primary = (): Part | null => {
    const token = tokens[at++];
    if (!token) return null;
    if (token.kind === 'number') return number(token.value);
    if (token.kind === 'string') return text(token.value);
    if (token.kind === 'colour') return { data: { value: { colorValue: { ...token.value, a: 1 } }, dataType: 'COLOR', resolvedDataType: 'COLOR' }, kind: 'COLOR' };
    if (token.kind === 'variable') {
      const variable = variableNamed(doc, token.value);
      // An expression has nothing to work out with an easing or a timing.
      if (!variable || variable.type === 'EASING' || variable.type === 'TIMING') return null;
      return { data: { value: { alias: { guid: guid(variable.id) } }, dataType: 'ALIAS', resolvedDataType: variable.type }, kind: variable.type };
    }
    if (token.value === 'true' || token.value === 'false') return { data: { value: { boolValue: token.value === 'true' }, dataType: 'BOOLEAN', resolvedDataType: 'BOOLEAN' }, kind: 'BOOLEAN' };
    if (token.value !== '(') return null;
    const inner = or();
    return inner && take(')') ? inner : null;
  };
  const unary = (): Part | null => {
    if (!take('-')) return primary();
    const value = unary();
    if (!value) return null;
    return typeof value.literal === 'number' ? number(-value.literal) : call('NEGATE', [value], 'FLOAT');
  };
  const binary = (next: () => Part | null, ops: readonly string[], join: (op: string, a: Part, b: Part) => Part | null): Part | null => {
    let left = next();
    for (let op = take(...ops); left && op; op = take(...ops)) {
      const right = next();
      left = right ? join(op, left, right) : null;
    }
    return left;
  };
  const product = (): Part | null => binary(unary, ['*', '/', '%'], (op, a, b) => (op === '%' ? null : call(FUNCTIONS[op] as string, [a, b], 'FLOAT')));
  const sum = (): Part | null =>
    binary(product, ['+', '-'], (op, a, b) => {
      if (op === '-' || (a.kind !== 'STRING' && b.kind !== 'STRING')) return call(FUNCTIONS[op] as string, [a, b], 'FLOAT');
      const words = (part: Part): Part => (part.kind === 'STRING' ? part : call('STRINGIFY', [part], 'STRING'));
      // An empty text joined to something is how that something is made a text.
      if (a.literal === '') return words(b);
      if (b.literal === '') return words(a);
      return call('ADDITION', [words(a), words(b)], 'STRING');
    });
  const comparison = (): Part | null => {
    const left = sum();
    const op = left ? take('==', '!=', '<=', '>=', '<', '>') : null;
    if (!left || !op) return left;
    const right = sum();
    return right ? call(FUNCTIONS[op] as string, [left, right], 'BOOLEAN') : null;
  };
  const not = (): Part | null => {
    if (!take('!', 'not')) return comparison();
    const value = not();
    return value ? call('NOT', [truth(value)], 'BOOLEAN') : null;
  };
  const and = (): Part | null => binary(not, ['&&', 'and'], (op, a, b) => call(FUNCTIONS[op] as string, [truth(a), truth(b)], 'BOOLEAN'));
  function or(): Part | null {
    return binary(and, ['||', 'or'], (op, a, b) => call(FUNCTIONS[op] as string, [truth(a), truth(b)], 'BOOLEAN'));
  }
  const result = or();
  if (!result || at < tokens.length) return null;
  return (condition ? truth(result) : result).data;
}
