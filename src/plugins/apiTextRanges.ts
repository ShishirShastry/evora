import {
  bindRangeVariable,
  isRangeBindingKey,
  rangeTextStyleBetween,
  rangeVariableBetween,
  RANGE_BINDING_KEYS,
  setRangeTextStyle,
  type Document,
  type LayerNode,
  type TextNode,
} from '../core';

/**
 * Text styles and variables on part of a text, for plugins, as Figma's
 * `setRangeTextStyleIdAsync` / `getRangeTextStyleId` and
 * `setRangeBoundVariable` / `getRangeBoundVariable`:
 *
 * - `setRangeTextStyleId(nodeId, start, end, styleId | null)`
 * - `getRangeTextStyleId(nodeId, start, end)` → ID, `null` or `"mixed"`
 * - `setRangeBoundVariable(nodeId, start, end, field, variableId | null)`
 * - `getRangeBoundVariable(nodeId, start, end, field)` → ID, `null` or `"mixed"`
 *
 * `field` is one of `RANGE_BINDING_KEYS`; Figma's `fontStyle` is taken as
 * `italic` and `fills` as `color`. Positions count UTF-16 code units.
 */

export const TEXT_RANGE_METHODS = ['setRangeTextStyleId', 'getRangeTextStyleId', 'setRangeBoundVariable', 'getRangeBoundVariable'] as const;
export const TEXT_RANGE_PERMISSIONS: Readonly<Record<(typeof TEXT_RANGE_METHODS)[number], 'read' | 'write'>> = {
  setRangeTextStyleId: 'write',
  getRangeTextStyleId: 'read',
  setRangeBoundVariable: 'write',
  getRangeBoundVariable: 'read',
};

export interface TextRangeHost {
  doc(): Document;
  layer(id: unknown): LayerNode;
  change<T>(fn: (doc: Document) => { doc: Document; result: T }): T;
  fail(message: string): never;
}

const FIGMA_FIELDS: Record<string, string> = { fontStyle: 'italic', fills: 'color' };

/** Carries out one of the text range calls. */
export function textRangeCall(method: string, args: readonly unknown[], host: TextRangeHost): unknown {
  const [a, b, c, d, e] = args;
  const node = host.layer(a);
  if (node.type !== 'TEXT') host.fail(`"${node.name}" is not a text layer.`);
  const text = node as TextNode;
  const position = (value: unknown, what: string): number => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > text.characters.length) host.fail(`The ${what} must be a whole number from 0 to ${text.characters.length}.`);
    return value as number;
  };
  const start = position(b, 'start');
  const end = position(c, 'end');
  if (end < start) host.fail('The end must not be before the start.');
  const fieldOf = (value: unknown): string => {
    const field = typeof value === 'string' ? (FIGMA_FIELDS[value] ?? value) : '';
    if (!isRangeBindingKey(field)) host.fail(`A field of a text range is one of ${RANGE_BINDING_KEYS.join(', ')}.`);
    return field;
  };
  const idOrNull = (value: unknown, what: string): string | null => {
    if (value === null || value === undefined) return null;
    if (typeof value !== 'string' || !value) host.fail(`Give ${what} or null.`);
    return value as string;
  };
  switch (method) {
    case 'getRangeTextStyleId':
      return rangeTextStyleBetween(text, start, end);
    case 'getRangeBoundVariable':
      return rangeVariableBetween(text, start, end, fieldOf(d));
    case 'setRangeTextStyleId': {
      if (end === start) host.fail('Give a range of at least one character.');
      const styleId = idOrNull(d, 'a text style ID');
      if (styleId !== null && host.doc().styles[styleId]?.type !== 'TEXT') host.fail(`There is no text style with the ID "${styleId}".`);
      host.change((doc) => ({ doc: setRangeTextStyle(doc, text.id, start, end, styleId), result: null }));
      return null;
    }
    case 'setRangeBoundVariable': {
      if (end === start) host.fail('Give a range of at least one character.');
      const field = fieldOf(d);
      const variableId = idOrNull(e, 'a variable ID');
      host.change((doc) => {
        const next = bindRangeVariable(doc, text.id, start, end, field, variableId);
        if (variableId !== null && next === doc && rangeVariableBetween(text, start, end, field) !== variableId) host.fail(`"${field}" of that text cannot be bound to that variable.`);
        return { doc: next, result: null };
      });
      return null;
    }
  }
  return host.fail(`evora.${method} is not part of the plugin API.`);
}
