import type { TextRangeStyle } from '../document/schema';

/**
 * The keys of a text range that can be bound to a variable, as Figma's
 * `setRangeBoundVariable` fields are (with `color` for the characters' solid
 * fill, and `italic` for Figma's font style). Kept apart from
 * `rangeTokens.ts` so that reading a file does not load the token code.
 */
export const RANGE_BINDING_KEYS = ['fontFamily', 'fontSize', 'fontWeight', 'italic', 'lineHeight', 'letterSpacing', 'paragraphSpacing', 'color'] as const;
export type RangeBindingKey = (typeof RANGE_BINDING_KEYS)[number];

export function isRangeBindingKey(key: unknown): key is RangeBindingKey {
  return typeof key === 'string' && (RANGE_BINDING_KEYS as readonly string[]).includes(key);
}

const isId = (value: unknown): value is string => typeof value === 'string' && value.trim() !== '' && value.length <= 200;

/** A range's text style, variable bindings and paragraph spacing from a file, leaving out what is not right. */
export function readRangeTokens(raw: Record<string, unknown>): Pick<TextRangeStyle, 'textStyleId' | 'boundVariables' | 'paragraphSpacing'> {
  const out: Pick<TextRangeStyle, 'textStyleId' | 'boundVariables' | 'paragraphSpacing'> = {};
  if (isId(raw.textStyleId)) out.textStyleId = raw.textStyleId;
  if (typeof raw.boundVariables === 'object' && raw.boundVariables !== null && !Array.isArray(raw.boundVariables)) {
    const bound: Record<string, string> = {};
    for (const [key, id] of Object.entries(raw.boundVariables as Record<string, unknown>)) if (isRangeBindingKey(key) && isId(id)) bound[key] = id;
    if (Object.keys(bound).length > 0) out.boundVariables = bound;
  }
  if (typeof raw.paragraphSpacing === 'number' && Number.isFinite(raw.paragraphSpacing)) out.paragraphSpacing = Math.min(10000, Math.max(0, raw.paragraphSpacing));
  return out;
}
