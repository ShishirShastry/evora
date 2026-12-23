import type { CodePropValue, DesignNode, LayerCode } from '../document/schema';
import { CodeSyntaxError, literalText, transformModule, type TransformedModule, type TypeShape } from './jsx';

/**
 * React components in code layers. The component's source, in TSX, is the
 * layer's `code.js`, marked with `code.react`; what the layer gives the
 * component is in `codeProps`, a plain record beside the code, so that an
 * instance can change a value and still follow the component's code.
 *
 * Which props there are is read from the source (its types and defaults)
 * without running it. Values come from files, so they are untrusted: only
 * those that fit a prop the source names are handed on (`codePropsOf`).
 */

export type CodePropKind = 'string' | 'number' | 'boolean' | 'color' | 'choice';

export interface CodeProp {
  name: string;
  kind: CodePropKind;
  /** The values of a choice. */
  options?: string[];
  /** What the component takes when it is given none, when that is plain to see. */
  fallback?: CodePropValue;
}

export interface CodeComponent {
  /** The component as the body of a function that is given `__evora`; empty when it cannot be read. */
  code: string;
  name: string | null;
  props: CodeProp[];
  error: { message: string; line: number } | null;
}

/** The most props a layer keeps, and the most characters of a text among them. */
export const CODE_PROPS_MAX = 100;
export const CODE_PROP_TEXT_MAX = 10_000;
const NAME = /^[\p{ID_Start}$_][\p{ID_Continue}$-]{0,99}$/u;
/** What React keeps for itself, or would take as markup. */
const NOT_PROPS = new Set(['key', 'ref', 'dangerouslySetInnerHTML', '__proto__', 'constructor', 'prototype']);

const HEX = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i;
const COLOR_TYPE = /^(?:\w+\.)*(?:css)?colou?r(?:value|string)?$/i;
const COLOR_NAME = /colou?r$/i;

/** A value that a prop may have, from untrusted data. */
export function codePropValue(value: unknown): CodePropValue | undefined {
  if (typeof value === 'string') return value.slice(0, CODE_PROP_TEXT_MAX);
  if (typeof value === 'boolean') return value;
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/** The values a layer keeps for its component, from untrusted data; undefined when there are none. */
export function layerCodeProps(raw: unknown): Record<string, CodePropValue> | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, CodePropValue> = {};
  let count = 0;
  for (const name of Object.keys(raw)) {
    if (count >= CODE_PROPS_MAX) break;
    if (!NAME.test(name) || NOT_PROPS.has(name)) continue;
    const value = codePropValue((raw as Record<string, unknown>)[name]);
    if (value === undefined) continue;
    out[name] = value;
    count++;
  }
  return count > 0 ? out : undefined;
}

/** Whether a value fits a prop. */
export function fitsProp(prop: CodeProp, value: CodePropValue): boolean {
  if (prop.kind === 'number' || prop.kind === 'boolean') return typeof value === prop.kind;
  if (typeof value !== 'string') return false;
  if (prop.kind === 'choice') return prop.options?.includes(value) ?? false;
  return prop.kind !== 'color' || HEX.test(value);
}

/** A literal written in the source as its value; undefined for anything that would have to be run. */
function literal(source: string | null): CodePropValue | undefined {
  const text = source?.trim() ?? '';
  if (text === 'true' || text === 'false') return text === 'true';
  if (/^-?(?:\d[\d_]*\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) return codePropValue(Number(text.replace(/_/g, '')));
  const quoted = /^(['"`])([\s\S]*)\1$/.exec(text);
  if (!quoted) return undefined;
  const [, mark, inner] = quoted as unknown as [string, string, string];
  // One text, not two that are added together.
  if (new RegExp(`(?:^|[^\\\\])${mark}`).test(inner) || (mark === '`' && inner.includes('${'))) return undefined;
  return codePropValue(literalText(inner) ?? undefined);
}

function propsOf(module: TransformedModule): CodeProp[] {
  const { types, parameter } = module;
  /** A name followed to what it stands for. */
  const follow = (shape: TypeShape, depth = 0): TypeShape => {
    if (shape.kind !== 'name' || depth > 12) return shape;
    if (/^(?:React\.)?(?:PropsWithChildren|Readonly|Required|Partial)$/.test(shape.name) && shape.args[0]) return follow(shape.args[0], depth + 1);
    const known = types.get(shape.name);
    return known && !COLOR_TYPE.test(shape.name) ? follow(known, depth + 1) : shape;
  };
  const members = new Map<string, TypeShape>();
  const collect = (shape: TypeShape | null, depth = 0): void => {
    if (!shape || depth > 12) return;
    const found = follow(shape);
    if (found.kind === 'both') for (const part of found.of) collect(part, depth + 1);
    else if (found.kind === 'object') for (const member of found.members) if (members.size < 500) members.set(member.name, member.type);
  };
  collect(parameter?.type ?? module.annotation);

  const choices = (shape: TypeShape, depth = 0): (TypeShape & { kind: 'name' | 'value' })[] | null => {
    const found = follow(shape);
    if (found.kind === 'name') return found.name === 'undefined' || found.name === 'null' ? [] : [found];
    if (found.kind === 'value') return [found];
    if (found.kind !== 'union' || depth > 12) return null;
    const out: (TypeShape & { kind: 'name' | 'value' })[] = [];
    for (const part of found.of) {
      const inner = choices(part, depth + 1);
      if (!inner || out.length + inner.length > 200) return null;
      out.push(...inner);
    }
    return out;
  };
  const kindOf = (name: string, shape: TypeShape, fallback: CodePropValue | undefined): Pick<CodeProp, 'kind' | 'options'> | null => {
    const all = choices(shape);
    if (!all || all.length === 0) return null;
    const values = all.flatMap((entry) => (entry.kind === 'value' ? [entry.value] : []));
    if (values.length === all.length) {
      if (values.every((value) => typeof value === 'string')) return { kind: 'choice', options: [...new Set(values as string[])] };
      if (values.every((value) => typeof value === 'boolean')) return { kind: 'boolean' };
      return values.every((value) => typeof value === 'number') ? { kind: 'number' } : null;
    }
    const names = new Set(all.map((entry) => (entry.kind === 'name' ? entry.name : typeof entry.value)));
    if ([...names].some((entry) => COLOR_TYPE.test(entry))) return { kind: 'color' };
    if (names.has('string') || names.has('ReactNode') || names.has('React.ReactNode')) {
      return { kind: (typeof fallback === 'string' && HEX.test(fallback)) || (COLOR_NAME.test(name) && fallback === undefined) ? 'color' : 'string' };
    }
    if (names.has('number')) return { kind: 'number' };
    return names.has('boolean') ? { kind: 'boolean' } : null;
  };

  const fallbacks = new Map((parameter?.fields ?? []).map((field) => [field.name, literal(field.fallback)]));
  const out: CodeProp[] = [];
  const add = (name: string, kind: Pick<CodeProp, 'kind' | 'options'> | null): void => {
    if (!kind || !NAME.test(name) || NOT_PROPS.has(name) || out.length >= CODE_PROPS_MAX) return;
    const fallback = fallbacks.get(name);
    out.push({ name, ...kind, ...(fallback !== undefined && fitsProp({ name, ...kind }, fallback) ? { fallback } : {}) });
  };
  if (members.size > 0) for (const [name, shape] of members) add(name, kindOf(name, shape, fallbacks.get(name)));
  else if (!parameter?.type && !module.annotation) {
    // Without types, a default says what a prop is.
    for (const { name, fallback: written } of parameter?.fields ?? []) {
      const fallback = fallbacks.get(name);
      if (typeof fallback === 'number' || typeof fallback === 'boolean') add(name, { kind: typeof fallback as 'number' | 'boolean' });
      else if (typeof fallback === 'string') add(name, { kind: HEX.test(fallback) ? 'color' : 'string' });
      else if (written === null && !/^on[A-Z]/.test(name)) add(name, { kind: COLOR_NAME.test(name) ? 'color' : 'string' });
    }
  }
  return out;
}

const read = new Map<string, CodeComponent>();

/** A component's source, read: what runs, and which props it takes. The last few are kept. */
export function readComponent(source: string): CodeComponent {
  const known = read.get(source);
  if (known) return known;
  let out: CodeComponent;
  try {
    const module = transformModule(source);
    out = { code: module.code, name: module.name, props: propsOf(module), error: null };
  } catch (error) {
    if (!(error instanceof CodeSyntaxError)) throw error;
    out = { code: '', name: null, props: [], error: { message: error.message, line: error.line } };
  }
  if (read.size >= 30) read.delete(read.keys().next().value as string);
  read.set(source, out);
  return out;
}

/** The props of a layer's component; none for a layer that is not one. */
export const componentProps = (code: LayerCode | null | undefined): CodeProp[] => (code?.react ? readComponent(code.js).props : []);

const NONE: Readonly<Record<string, CodePropValue>> = Object.freeze({});

/** What a layer gives its component: its values that fit the props the component has now. */
export function codePropsOf(node: DesignNode | undefined, code: LayerCode | null): Readonly<Record<string, CodePropValue>> {
  if (node?.type !== 'RECTANGLE' || !code?.react || !node.codeProps) return NONE;
  // What an instance changes is not checked when a file is read, so it is here.
  const kept = layerCodeProps(node.codeProps);
  if (!kept) return NONE;
  const out: Record<string, CodePropValue> = {};
  for (const prop of componentProps(code)) {
    const value = Object.hasOwn(kept, prop.name) ? kept[prop.name] : undefined;
    if (value !== undefined && fitsProp(prop, value)) out[prop.name] = value;
  }
  return out;
}

export const sameCodeProps = (a: Readonly<Record<string, CodePropValue>>, b: Readonly<Record<string, CodePropValue>>): boolean => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
};
