/**
 * Design tokens for hovers: every variable of the loaded Evora files (and
 * their colour, text and effect styles), found by any of the names code
 * uses for them: `--color-primary` (CSS), `$color-primary` (SCSS),
 * `color.primary`, `color/primary` (Evora's own), `colorPrimary`,
 * `ColorPrimary` and `color_primary`.
 */
import { colorHex, cssTiming, cssVariableName, type Document, type Variable, type VariableValue } from '../../../src/core';

export interface DesignToken {
  /** The name in Evora ("color/primary"). */
  name: string;
  kind: 'variable' | 'style';
  type: string;
  /** The value in each mode, as text ("#0d99ff", "16"). */
  values: { mode: string; value: string }[];
  /** The CSS name ("--color-primary"). */
  css: string;
  /** The file it is in. */
  file: string;
  description: string;
}

/** A name squeezed to letters and digits, lower case: what every spelling of a token has in common. */
export function compactName(text: string): string {
  return text
    .replace(/^var\(\s*/, '')
    .replace(/\)$/, '')
    .replace(/^(--|\$|@)/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function valueText(doc: Document, value: VariableValue | undefined, depth = 0): string {
  if (value === undefined) return '—';
  if (typeof value === 'object' && 'alias' in value) {
    const target = doc.variables[value.alias];
    if (!target || depth > 8) return 'an alias';
    const first = doc.variableCollections[target.collectionId]?.modes[0]?.id ?? Object.keys(target.valuesByMode)[0];
    return `→ ${target.name} (${valueText(doc, first ? target.valuesByMode[first] : undefined, depth + 1)})`;
  }
  if (typeof value === 'object' && 'easing' in value) return cssTiming(value);
  if (typeof value === 'object') return colorHex(value);
  return String(value);
}

function variableToken(doc: Document, variable: Variable, file: string): DesignToken {
  const modes = doc.variableCollections[variable.collectionId]?.modes ?? [];
  const values = modes.length > 0 ? modes.map((mode) => ({ mode: mode.name, value: valueText(doc, variable.valuesByMode[mode.id]) })) : Object.entries(variable.valuesByMode).map(([mode, value]) => ({ mode, value: valueText(doc, value) }));
  return { name: variable.name, kind: 'variable', type: variable.type, values, css: cssVariableName(variable.name), file, description: variable.description ?? '' };
}

export class TokenIndex {
  private readonly byName = new Map<string, DesignToken[]>();

  get size(): number {
    let n = 0;
    for (const list of this.byName.values()) n += list.length;
    return n;
  }

  add(doc: Document, file: string): void {
    for (const variable of Object.values(doc.variables)) this.put(variableToken(doc, variable, file));
    for (const style of Object.values(doc.styles)) {
      const solid = style.paints.find((paint) => paint.type === 'SOLID');
      const value = solid && solid.type === 'SOLID' ? colorHex(solid.color) : style.type.toLowerCase();
      this.put({ name: style.name, kind: 'style', type: style.type, values: [{ mode: '', value }], css: cssVariableName(style.name), file, description: style.description ?? '' });
    }
  }

  private put(token: DesignToken): void {
    const key = compactName(token.name);
    if (!key) return;
    const list = this.byName.get(key) ?? [];
    list.push(token);
    this.byName.set(key, list);
  }

  /** The tokens a word in code names, if any. */
  find(word: string): DesignToken[] {
    const key = compactName(word);
    return key.length >= 2 ? (this.byName.get(key) ?? []) : [];
  }
}

/** The word under the cursor that could name a token: a run of letters, digits and `-_./$@`. */
export function tokenWordAt(line: string, character: number): { word: string; start: number; end: number } | null {
  const re = /[$@]?[A-Za-z0-9_][A-Za-z0-9_\-./]*/g;
  for (let match = re.exec(line); match; match = re.exec(line)) {
    const start = match.index;
    const end = start + match[0].length;
    if (character >= start && character <= end) {
      const word = match[0].replace(/[./-]+$/, '');
      // A CSS custom property: the "--" in front belongs to it.
      const dashes = line.slice(Math.max(0, start - 2), start) === '--' ? 2 : 0;
      return { word: `${dashes ? '--' : ''}${word}`, start: start - dashes, end: start + word.length };
    }
  }
  return null;
}

/** The hover text (Markdown) for tokens. */
export function hoverMarkdown(tokens: readonly DesignToken[]): string {
  return tokens
    .map((token) => {
      const lines = [`**${token.name}** — Evora ${token.kind === 'variable' ? `${token.type.toLowerCase()} variable` : `${token.type.toLowerCase()} style`} · ${token.file}`, ''];
      for (const value of token.values) lines.push(`- ${value.mode ? `${value.mode}: ` : ''}\`${value.value}\``);
      lines.push('', `CSS: \`var(${token.css})\``);
      if (token.description) lines.push('', token.description);
      return lines.join('\n');
    })
    .join('\n\n---\n\n');
}
