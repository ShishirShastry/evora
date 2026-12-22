import { setTable } from '../document/mutate';
import type { Document, EasingValue, Variable, VariableCollection, VariableColor, VariableType, VariableValue } from '../document/schema';
import { createId } from '../ids';
import { cssVariableName } from '../dev/code';
import { easingValueOf } from '../document/motionTypes';
import { cssTiming } from '../prototype/motion';
import { parseCubicBezier } from '../prototype/easing';
import { isEasing } from './paths';
import { blankValue, listCollections, listVariables } from '../ops/tokens';
import { baseCollectionOf, variableValueIn } from './extended';

/**
 * Design tokens in the W3C Design Tokens Community Group format (DTCG,
 * https://tr.designtokens.org/format/), the format Figma imports and exports
 * per mode, plus ready-to-use code: CSS custom properties per mode, SCSS,
 * a Tailwind theme, Swift and Kotlin constants. Figma needs plugins for the
 * code; here it is built in.
 */

type Json = Record<string, unknown>;
const isObj = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const round = (value: number, places = 4): number => Math.round(value * 10 ** places) / 10 ** places;
const DIMENSION_SCOPES = ['SIZE', 'GAP', 'RADIUS', 'WIDTH_HEIGHT', 'CORNER_RADIUS', 'STROKE_FLOAT', 'EFFECT_FLOAT', 'FONT_SIZE', 'LINE_HEIGHT', 'LETTER_SPACING', 'PARAGRAPH_SPACING', 'PARAGRAPH_INDENT'];

const byte = (v: number): string => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
export function colorHex(color: VariableColor): string {
  const alpha = color.a !== undefined && color.a < 1 ? byte(color.a) : '';
  return `#${byte(color.r)}${byte(color.g)}${byte(color.b)}${alpha}`;
}

/** A colour from text: #RGB, #RGBA, #RRGGBB, #RRGGBBAA, rgb()/rgba(), hsl()/hsla(). Null when it is none of those. */
export function parseColor(text: string): VariableColor | null {
  const source = text.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(source);
  if (hex) {
    let digits = hex[1] as string;
    if (digits.length <= 4) digits = [...digits].map((d) => d + d).join('');
    const at = (i: number): number => parseInt(digits.slice(i, i + 2), 16) / 255;
    const color: VariableColor = { r: at(0), g: at(2), b: at(4) };
    if (digits.length === 8) color.a = round(at(6));
    return color;
  }
  const fn = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(source);
  if (!fn) return null;
  const parts = (fn[2] as string).split(/[\s,/]+/).filter(Boolean);
  const value = (part: string | undefined, scale: number): number => (part === undefined ? NaN : part.endsWith('%') ? parseFloat(part) / 100 : parseFloat(part) / scale);
  let color: VariableColor;
  if ((fn[1] as string).startsWith('rgb')) color = { r: value(parts[0], 255), g: value(parts[1], 255), b: value(parts[2], 255) };
  else {
    const h = (((parseFloat(parts[0] ?? '') % 360) + 360) % 360) / 360;
    const s = value(parts[1], 100);
    const l = value(parts[2], 100);
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const channel = (t: number): number => {
      const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
      return u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p;
    };
    color = { r: channel(h + 1 / 3), g: channel(h), b: channel(h - 1 / 3) };
  }
  if (![color.r, color.g, color.b].every(Number.isFinite)) return null;
  if (parts[3] !== undefined) color.a = round(Math.min(1, Math.max(0, value(parts[3], 1))));
  return { ...color, r: round(color.r), g: round(color.g), b: round(color.b) };
}

/** An easing as the four numbers of a curve; a spring as the curve nearest it. */
const cssCurve = (value: EasingValue): number[] => parseCubicBezier(cssTiming(value)) ?? [0.42, 0, 0.58, 1];
const isAlias = (value: VariableValue | undefined): value is { alias: string } => typeof value === 'object' && value !== null && 'alias' in value;
const tokenPath = (name: string): string[] => name.split('/').map((part) => part.trim()).filter(Boolean);

function dtcgType(variable: Variable): string {
  if (variable.type === 'COLOR') return 'color';
  if (variable.type === 'BOOLEAN') return 'boolean';
  if (variable.type === 'TIMING') return 'duration';
  if (variable.type === 'EASING') return 'cubicBezier';
  if (variable.type === 'STRING') return variable.scopes.includes('FONT_FAMILY') ? 'fontFamily' : 'string';
  if (variable.scopes.includes('FONT_WEIGHT')) return 'fontWeight';
  return variable.scopes.some((scope) => DIMENSION_SCOPES.includes(scope)) ? 'dimension' : 'number';
}

/**
 * The variables a collection has: its own, or for an extended collection
 * those of the collection it is based on (extensions.ts), whose values in
 * the extension's modes are the overrides or else the parent's.
 */
function collectionVariables(doc: Document, collection: VariableCollection): Variable[] {
  return listVariables(doc, collection.extends ? baseCollectionOf(doc, collection.id) : collection.id);
}

/** A variable's value in a mode, its own or (for a mode of an extended collection) the extension's. */
const valueIn = (doc: Document, variable: Variable, modeId: string): VariableValue | undefined => variable.valuesByMode[modeId] ?? variableValueIn(doc, variable, modeId);

/** One collection in one mode as a DTCG token tree: names split on "/" into groups. */
export function exportDtcg(doc: Document, collectionId: string, modeId?: string): Json {
  const collection = doc.variableCollections[collectionId];
  if (!collection) return {};
  const mode = modeId ?? (collection.modes[0] as { id: string }).id;
  const root: Json = {};
  const base = collection.extends ? baseCollectionOf(doc, collection.id) : collectionId;
  // An extended collection says what it extends, and which of its values are its own.
  if (collection.extends) root.$extensions = { 'com.evora.extends': { collection: doc.variableCollections[collection.extends.collectionId]?.name ?? '' } };
  for (const variable of collectionVariables(doc, collection)) {
    const path = tokenPath(variable.name);
    if (path.length === 0) continue;
    let group = root;
    for (const part of path.slice(0, -1)) {
      if (!isObj(group[part]) || '$value' in (group[part] as Json)) group[part] = {};
      group = group[part] as Json;
    }
    const value = valueIn(doc, variable, mode);
    const type = dtcgType(variable);
    const token: Json = { $type: type };
    if (isAlias(value)) {
      const target = doc.variables[value.alias];
      token.$value = target ? `{${tokenPath(target.name).join('.')}}` : null;
      if (target && target.collectionId !== base) token.$extensions = { 'com.figma.aliasData': { targetVariableName: target.name, targetVariableSetName: doc.variableCollections[target.collectionId]?.name ?? '' } };
    } else if (isEasing(value)) {
      token.$value = cssCurve(value);
      // The format has no springs, and a named easing is kept by name.
      token.$extensions = { 'com.evora.easing': value };
    } else if (type === 'duration') token.$value = { value, unit: 'ms' };
    else if (variable.type === 'COLOR' && typeof value === 'object' && value !== null) {
      token.$value = { colorSpace: 'srgb', components: [round(value.r), round(value.g), round(value.b)], alpha: value.a ?? 1, hex: colorHex({ r: value.r, g: value.g, b: value.b }) };
    } else if (type === 'dimension') token.$value = { value, unit: 'px' };
    else token.$value = value;
    if (variable.description) token.$description = variable.description;
    const extensions: Json = isObj(token.$extensions) ? token.$extensions : {};
    if (variable.scopes.length) extensions['com.figma.scopes'] = variable.scopes;
    if (variable.hiddenFromPublishing) extensions['com.figma.hiddenFromPublishing'] = true;
    if (collection.overrides?.[variable.id]?.[mode] !== undefined) extensions['com.evora.overridden'] = true;
    if (Object.keys(extensions).length) token.$extensions = extensions;
    group[path[path.length - 1] as string] = token;
  }
  return root;
}

/** Every collection in every mode, as files named "<collection>.<mode>.tokens.json". */
export function exportDtcgFiles(doc: Document): Record<string, string> {
  const out: Record<string, string> = {};
  for (const collection of listCollections(doc)) {
    for (const mode of collection.modes) out[`${collection.name}.${mode.name}.tokens.json`] = `${JSON.stringify(exportDtcg(doc, collection.id, mode.id), null, 2)}\n`;
  }
  return out;
}

// ---------------------------------------------------------------- import

export interface TokenFile {
  /** The mode the file is for ("Light"). */
  modeName: string;
  json: unknown;
}

export interface ImportReport {
  created: string[];
  updated: string[];
  skipped: { name: string; reason: string }[];
  collectionId: string | null;
}

interface Parsed {
  name: string;
  type: VariableType;
  value: VariableValue | { ref: string; collection?: string };
  description: string;
  scopes: string[];
}

function parseValue(type: string, raw: unknown): { type: VariableType; value: VariableValue; scope?: string } | null {
  if (type === 'color') {
    if (typeof raw === 'string') {
      const color = parseColor(raw);
      return color ? { type: 'COLOR', value: color } : null;
    }
    if (isObj(raw)) {
      if (Array.isArray(raw.components) && (raw.colorSpace === undefined || raw.colorSpace === 'srgb') && raw.components.every((c) => typeof c === 'number')) {
        const [r, g, b] = raw.components as number[];
        const color: VariableColor = { r: r ?? 0, g: g ?? 0, b: b ?? 0 };
        if (typeof raw.alpha === 'number' && raw.alpha < 1) color.a = raw.alpha;
        return { type: 'COLOR', value: color };
      }
      if (typeof raw.hex === 'string') {
        const color = parseColor(raw.hex);
        if (color && typeof raw.alpha === 'number' && raw.alpha < 1) color.a = raw.alpha;
        return color ? { type: 'COLOR', value: color } : null;
      }
    }
    return null;
  }
  if (type === 'dimension' || type === 'duration') {
    let value: number;
    let unit: string;
    if (isObj(raw) && typeof raw.value === 'number') {
      value = raw.value;
      unit = typeof raw.unit === 'string' ? raw.unit : type === 'duration' ? 'ms' : 'px';
    } else if (typeof raw === 'string' || typeof raw === 'number') {
      const match = /^(-?[\d.]+)\s*([a-z%]*)$/i.exec(String(raw).trim());
      if (!match) return null;
      value = parseFloat(match[1] as string);
      unit = (match[2] as string) || (type === 'duration' ? 'ms' : 'px');
    } else return null;
    // rem and em as 16px; seconds as milliseconds.
    const factor = unit === 'rem' || unit === 'em' ? 16 : unit === 's' ? 1000 : 1;
    return Number.isFinite(value) ? (type === 'duration' ? { type: 'TIMING', value: Math.max(0, round(value * factor)) } : { type: 'FLOAT', value: round(value * factor) }) : null;
  }
  if (type === 'cubicBezier') {
    return Array.isArray(raw) && raw.length === 4 && raw.every((n) => typeof n === 'number' && Number.isFinite(n)) ? { type: 'EASING', value: easingValueOf({ easing: 'CUSTOM', bezier: raw }) } : null;
  }
  if (type === 'number' || type === 'fontWeight') {
    const weights: Record<string, number> = { thin: 100, hairline: 100, 'extra-light': 200, light: 300, normal: 400, regular: 400, medium: 500, 'semi-bold': 600, bold: 700, 'extra-bold': 800, black: 900 };
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' ? (weights[raw.toLowerCase()] ?? parseFloat(raw)) : NaN;
    return Number.isFinite(value) ? { type: 'FLOAT', value, scope: type === 'fontWeight' ? 'FONT_WEIGHT' : undefined } : null;
  }
  if (type === 'fontFamily') {
    const value = Array.isArray(raw) ? raw[0] : raw;
    return typeof value === 'string' ? { type: 'STRING', value, scope: 'FONT_FAMILY' } : null;
  }
  if (type === 'boolean') return typeof raw === 'boolean' ? { type: 'BOOLEAN', value: raw } : raw === 0 || raw === 1 ? { type: 'BOOLEAN', value: raw === 1 } : null;
  if (type === 'string') return typeof raw === 'string' ? { type: 'STRING', value: raw } : null;
  return null;
}

/** The tokens of a DTCG tree, with names as "a/b/c". */
function walk(tree: unknown, skipped: ImportReport['skipped']): Parsed[] {
  const out: Parsed[] = [];
  const visit = (node: Json, path: string[], inherited: string | undefined): void => {
    const groupType = typeof node.$type === 'string' ? node.$type : inherited;
    if ('$value' in node) {
      const name = path.join('/');
      const raw = node.$value;
      const extensions = isObj(node.$extensions) ? node.$extensions : {};
      const scopes = Array.isArray(extensions['com.figma.scopes']) ? (extensions['com.figma.scopes'] as unknown[]).filter((s): s is string => typeof s === 'string') : [];
      const description = typeof node.$description === 'string' ? node.$description : '';
      const figmaType = extensions['com.figma.type'];
      if (typeof raw === 'string' && /^\{[^}]+\}$/.test(raw.trim())) {
        const alias = isObj(extensions['com.figma.aliasData']) ? extensions['com.figma.aliasData'] : {};
        const ref = raw.trim().slice(1, -1).split('.').join('/');
        const type: VariableType = groupType === 'color' ? 'COLOR' : groupType === 'boolean' || figmaType === 'boolean' ? 'BOOLEAN' : groupType === 'string' || groupType === 'fontFamily' ? 'STRING' : groupType === 'duration' ? 'TIMING' : groupType === 'cubicBezier' ? 'EASING' : 'FLOAT';
        out.push({ name, type, value: { ref: typeof alias.targetVariableName === 'string' ? alias.targetVariableName : ref, collection: typeof alias.targetVariableSetName === 'string' ? alias.targetVariableSetName : undefined }, description, scopes });
        return;
      }
      let type = figmaType === 'boolean' ? 'boolean' : groupType;
      if (type === undefined) type = typeof raw === 'number' ? 'number' : typeof raw === 'boolean' ? 'boolean' : typeof raw === 'string' && parseColor(raw) ? 'color' : typeof raw === 'string' ? 'string' : undefined;
      const parsed = type ? parseValue(type, raw) : null;
      if (!parsed) {
        skipped.push({ name, reason: `unsupported ${type ?? 'type'}` });
        return;
      }
      if (parsed.type === 'EASING' && isObj(extensions['com.evora.easing'])) parsed.value = easingValueOf(extensions['com.evora.easing']);
      if (parsed.scope && !scopes.includes(parsed.scope)) scopes.push(parsed.scope);
      out.push({ name, type: parsed.type, value: parsed.value, description, scopes });
      return;
    }
    for (const key of Object.keys(node)) {
      if (key.startsWith('$')) continue;
      const child = node[key];
      if (isObj(child)) visit(child, [...path, key], groupType);
    }
  };
  if (isObj(tree)) visit(tree, [], undefined);
  return out;
}

/**
 * Imports DTCG token files, one per mode, into a collection: a new one named
 * `collectionName`, or an existing one (`collectionId`) where tokens with the
 * same name and type are updated and modes are matched by name (or added).
 * As in Figma, a new collection only gets tokens present in every file with
 * the same type. Aliases ("{a.b}") are resolved after all tokens exist, to
 * imported tokens or to variables already in the document. One undo step.
 */
export function importDtcg(doc: Document, files: readonly TokenFile[], target: { collectionId?: string; collectionName?: string } = {}): { doc: Document; report: ImportReport } {
  const report: ImportReport = { created: [], updated: [], skipped: [], collectionId: null };
  if (files.length === 0) return { doc, report };
  const perFile = files.map((file) => ({ modeName: file.modeName.trim() || 'Mode 1', tokens: walk(file.json, report.skipped) }));
  const existing = target.collectionId ? doc.variableCollections[target.collectionId] : undefined;
  if (existing?.remote) {
    report.skipped.push({ name: existing.name, reason: 'the collection is from a library' });
    return { doc, report };
  }

  // The collection and its modes.
  let collection: VariableCollection = existing
    ? { ...existing, modes: [...existing.modes] }
    : { id: createId(), name: uniqueCollectionName(doc, target.collectionName?.trim() || 'Tokens'), modes: [], remote: null };
  const modeOf: string[] = [];
  for (const file of perFile) {
    let mode = collection.modes.find((entry) => entry.name.toLowerCase() === file.modeName.toLowerCase());
    if (!mode) {
      mode = { id: createId(), name: file.modeName };
      collection = { ...collection, modes: [...collection.modes, mode] };
    }
    modeOf.push(mode.id);
  }
  const newModes = collection.modes.filter((mode) => !existing?.modes.some((entry) => entry.id === mode.id));

  // Which tokens: for a new collection, those in every file with the same type.
  const first = perFile[0]?.tokens ?? [];
  const names = new Map<string, VariableType>();
  for (const token of first) if (!names.has(token.name)) names.set(token.name, token.type);
  if (!existing) {
    for (const file of perFile.slice(1)) {
      for (const [name, type] of [...names]) {
        if (!file.tokens.some((token) => token.name === name && token.type === type)) {
          names.delete(name);
          report.skipped.push({ name, reason: 'not in every mode with the same type' });
        }
      }
    }
  } else {
    for (const file of perFile.slice(1)) for (const token of file.tokens) if (!names.has(token.name)) names.set(token.name, token.type);
  }

  const variables: Record<string, Variable> = {};
  const inCollection = existing ? listVariables(doc, existing.id) : [];
  for (const [name, type] of names) {
    const found = inCollection.find((variable) => variable.name === name);
    if (found && found.type !== type) {
      report.skipped.push({ name, reason: `is a ${found.type.toLowerCase()} already` });
      continue;
    }
    if (found?.remote) continue;
    const base: Variable = found
      ? { ...found, valuesByMode: { ...found.valuesByMode } }
      : { id: createId(), name, description: '', collectionId: collection.id, type, scopes: [], valuesByMode: {}, remote: null };
    variables[name] = base;
    (found ? report.updated : report.created).push(name);
  }

  // A value for every mode: from the file for that mode, else (a new mode) the first mode's.
  const refs: { variable: Variable; modeId: string; ref: string; collection?: string }[] = [];
  perFile.forEach((file, index) => {
    const modeId = modeOf[index] as string;
    for (const token of file.tokens) {
      const variable = variables[token.name];
      if (!variable || token.type !== variable.type) continue;
      if (token.description) variable.description = token.description;
      if (token.scopes.length) variable.scopes = token.scopes;
      if (isObj(token.value) && 'ref' in token.value) refs.push({ variable, modeId, ref: token.value.ref as string, collection: token.value.collection as string | undefined });
      else (variable.valuesByMode as Record<string, VariableValue>)[modeId] = token.value as VariableValue;
    }
  });
  const all = Object.values(variables);
  // Aliases, now every variable exists.
  for (const { variable, modeId, ref, collection: setName } of refs) {
    const target =
      all.find((entry) => entry.name === ref) ??
      Object.values(doc.variables).find((entry) => entry.name === ref && (!setName || doc.variableCollections[entry.collectionId]?.name === setName));
    if (!target || target.type !== variable.type || target.id === variable.id) {
      report.skipped.push({ name: variable.name, reason: `alias to "${ref}" not found` });
      continue;
    }
    (variable.valuesByMode as Record<string, VariableValue>)[modeId] = { alias: target.id };
  }
  const firstMode = (collection.modes[0] as { id: string }).id;
  for (const variable of all) {
    const values = variable.valuesByMode as Record<string, VariableValue>;
    const ordered: Record<string, VariableValue> = {};
    // In the collection's mode order, as a document stores them.
    for (const mode of collection.modes) ordered[mode.id] = values[mode.id] ?? values[modeOf[0] as string] ?? values[firstMode] ?? blankValue(variable.type);
    variable.valuesByMode = ordered;
  }
  // Variables of an existing collection that the files did not name get a value in the modes just added.
  const others: Record<string, Variable> = {};
  for (const variable of inCollection) {
    if (all.some((entry) => entry.id === variable.id) || newModes.length === 0 || variable.remote) continue;
    const values = { ...variable.valuesByMode };
    for (const mode of newModes) values[mode.id] = values[firstMode] ?? blankValue(variable.type);
    others[variable.id] = { ...variable, valuesByMode: values };
  }
  let next = setTable(doc, 'variableCollections', { [collection.id]: collection });
  next = setTable(next, 'variables', { ...others, ...Object.fromEntries(all.map((variable) => [variable.id, variable])) });
  report.collectionId = collection.id;
  return { doc: next, report };
}

function uniqueCollectionName(doc: Document, wanted: string): string {
  const taken = Object.values(doc.variableCollections).map((entry) => entry.name);
  let name = wanted;
  for (let n = 2; taken.includes(name); n++) name = `${wanted} ${n}`;
  return name;
}

/** Imports CSS custom properties ("--brand: #f80; --space-2: 8px;") as variables, one mode. */
export function importCssVariables(doc: Document, css: string, collectionName = 'CSS'): { doc: Document; report: ImportReport } {
  const tree: Json = {};
  for (const match of css.matchAll(/--([\w-]+)\s*:\s*([^;}]+)/g)) {
    const name = match[1] as string;
    const raw = (match[2] as string).trim();
    const color = parseColor(raw);
    const dimension = /^-?[\d.]+(px|rem|em)?$/.test(raw);
    if (color) tree[name] = { $type: 'color', $value: raw };
    else if (dimension) tree[name] = { $type: 'dimension', $value: raw };
    else tree[name] = { $type: 'string', $value: raw.replace(/^["']|["']$/g, '') };
  }
  return importDtcg(doc, [{ modeName: 'Default', json: tree }], { collectionName });
}

// ---------------------------------------------------------------- code

function valueOf(doc: Document, variable: Variable, modeId: string, seen = 0): Exclude<VariableValue, { alias: string }> | null {
  const value = valueIn(doc, variable, modeId);
  if (!isAlias(value)) return value ?? null;
  const target = doc.variables[value.alias];
  if (!target || seen > 30) return null;
  const collection = doc.variableCollections[target.collectionId];
  const mode = target.collectionId === variable.collectionId ? modeId : (collection?.modes[0]?.id ?? '');
  return valueOf(doc, target, mode, seen + 1);
}

function cssValue(doc: Document, variable: Variable, modeId: string): string {
  const raw = valueIn(doc, variable, modeId);
  if (isAlias(raw)) {
    const target = doc.variables[raw.alias];
    return target ? `var(${cssVariableName(target.name)})` : 'initial';
  }
  const value = valueOf(doc, variable, modeId);
  if (value === null) return 'initial';
  if (isEasing(value)) return cssTiming(value);
  if (typeof value === 'object') return colorHex(value);
  if (variable.type === 'TIMING') return `${round(value as number)}ms`;
  if (typeof value === 'number') return dtcgType(variable) === 'dimension' ? `${round(value)}px` : String(round(value));
  if (typeof value === 'string') return variable.scopes.includes('FONT_FAMILY') ? JSON.stringify(value) : JSON.stringify(value);
  return value ? '1' : '0';
}

const slug = (text: string): string => cssVariableName(text).slice(2);

/**
 * CSS custom properties: every collection's default mode in `:root`, and
 * each other mode in a `[data-<collection>="<mode>"]` block, so a theme is
 * switched by an attribute on any element.
 */
export function exportCss(doc: Document): string {
  const blocks: string[] = [];
  const root: string[] = [];
  for (const collection of listCollections(doc)) {
    const variables = collectionVariables(doc, collection);
    collection.modes.forEach((mode, index) => {
      const lines = variables.map((variable) => `  ${cssVariableName(variable.name)}: ${cssValue(doc, variable, mode.id)};`);
      // An extended collection's modes are themes to switch to, never the defaults.
      if (index === 0 && !collection.extends) root.push(`  /* ${collection.name} */`, ...lines);
      else blocks.push(`[data-${slug(collection.name)}="${slug(mode.name)}"] {\n${lines.join('\n')}\n}`);
    });
  }
  return [`:root {\n${root.join('\n')}\n}`, ...blocks].join('\n\n') + '\n';
}

/** SCSS variables with each collection's default-mode values, and a map per mode. */
export function exportScss(doc: Document): string {
  const out: string[] = [];
  for (const collection of listCollections(doc)) {
    const variables = collectionVariables(doc, collection);
    const first = collection.modes[0]?.id ?? '';
    out.push(`// ${collection.name}`);
    if (!collection.extends) for (const variable of variables) out.push(`$${slug(variable.name)}: ${cssValue(doc, variable, first).replace(/^var\(--([\w-]+)\)$/, '$$$1')};`);
    for (const mode of collection.modes) {
      out.push(`$${slug(collection.name)}-${slug(mode.name)}: (`);
      for (const variable of variables) {
        const value = valueOf(doc, variable, mode.id);
        out.push(`  '${slug(variable.name)}': ${value === null ? 'null' : isEasing(value) ? cssTiming(value) : variable.type === 'TIMING' ? `${round(value as number)}ms` : typeof value === 'object' ? colorHex(value) : typeof value === 'string' ? JSON.stringify(value) : dtcgType(variable) === 'dimension' ? `${round(value as number)}px` : String(value)},`);
      }
      out.push(');');
    }
  }
  return out.join('\n') + '\n';
}

/** A Tailwind theme (`theme.extend`) whose values are the CSS custom properties, so modes switch at runtime. */
export function exportTailwind(doc: Document): string {
  const theme: Record<string, Record<string, string>> = {};
  const put = (section: string, name: string, value: string): void => {
    (theme[section] ??= {})[name] = value;
  };
  for (const variable of listVariables(doc)) {
    const name = slug(variable.name);
    const value = `var(${cssVariableName(variable.name)})`;
    const scopes = variable.scopes;
    if (variable.type === 'COLOR') put('colors', name, value);
    else if (variable.type === 'FLOAT') {
      if (scopes.includes('RADIUS') || scopes.includes('CORNER_RADIUS')) put('borderRadius', name, value);
      else if (scopes.includes('FONT_SIZE')) put('fontSize', name, value);
      else if (scopes.includes('FONT_WEIGHT')) put('fontWeight', name, value);
      else if (scopes.includes('OPACITY')) put('opacity', name, value);
      else put('spacing', name, value);
    } else if (variable.type === 'TIMING') put('transitionDuration', name, value);
    else if (variable.type === 'EASING') put('transitionTimingFunction', name, value);
    else if (variable.type === 'STRING' && scopes.includes('FONT_FAMILY')) put('fontFamily', name, value);
  }
  return `/** @type {import('tailwindcss').Config} */\nexport default ${JSON.stringify({ theme: { extend: theme } }, null, 2)};\n`;
}

const camel = (text: string): string => {
  const words = text.split(/[^A-Za-z0-9]+/).filter(Boolean);
  const out = words.map((word, i) => (i === 0 ? word.charAt(0).toLowerCase() + word.slice(1) : word.charAt(0).toUpperCase() + word.slice(1))).join('');
  return /^[0-9]/.test(out) ? `_${out}` : out || 'token';
};
const pascal = (text: string): string => {
  const c = camel(text);
  return c.charAt(0).toUpperCase() + c.slice(1);
};

/** SwiftUI constants: an enum per collection with one enum per mode. */
export function exportSwift(doc: Document): string {
  const out = ['import SwiftUI', ''];
  for (const collection of listCollections(doc)) {
    out.push(`enum ${pascal(collection.name)} {`);
    for (const mode of collection.modes) {
      out.push(`  enum ${pascal(mode.name)} {`);
      for (const variable of collectionVariables(doc, collection)) {
        const value = valueOf(doc, variable, mode.id);
        if (value === null) continue;
        const literal =
          isEasing(value)
            ? `UnitCurve.bezier(startControlPoint: UnitPoint(x: ${cssCurve(value)[0]}, y: ${cssCurve(value)[1]}), endControlPoint: UnitPoint(x: ${cssCurve(value)[2]}, y: ${cssCurve(value)[3]}))`
            : variable.type === 'TIMING'
              ? `Duration.milliseconds(${round(value as number)})`
          : typeof value === 'object'
            ? `Color(red: ${round(value.r, 3)}, green: ${round(value.g, 3)}, blue: ${round(value.b, 3)}, opacity: ${round(value.a ?? 1, 3)})`
            : typeof value === 'number'
              ? `CGFloat(${round(value)})`
              : typeof value === 'string'
                ? JSON.stringify(value)
                : String(value);
        out.push(`    static let ${camel(variable.name)} = ${literal}`);
      }
      out.push('  }');
    }
    out.push('}', '');
  }
  return out.join('\n');
}

/** Jetpack Compose constants: an object per collection with one object per mode. */
export function exportKotlin(doc: Document): string {
  const out = [...(Object.values(doc.variables).some((variable) => variable.type === 'EASING') ? ['import androidx.compose.animation.core.CubicBezierEasing'] : []), 'import androidx.compose.ui.graphics.Color', 'import androidx.compose.ui.unit.dp', ''];
  for (const collection of listCollections(doc)) {
    out.push(`object ${pascal(collection.name)} {`);
    for (const mode of collection.modes) {
      out.push(`    object ${pascal(mode.name)} {`);
      for (const variable of collectionVariables(doc, collection)) {
        const value = valueOf(doc, variable, mode.id);
        if (value === null) continue;
        const literal =
          isEasing(value)
            ? `CubicBezierEasing(${cssCurve(value).map((n) => `${n}f`).join(', ')})`
            : variable.type === 'TIMING'
              ? `${Math.round(value as number)}`
          : typeof value === 'object'
            ? `Color(0x${(byte(value.a ?? 1) + byte(value.r) + byte(value.g) + byte(value.b)).toUpperCase()})`
            : typeof value === 'number'
              ? dtcgType(variable) === 'dimension'
                ? `${round(value)}.dp`
                : `${round(value)}f`
              : typeof value === 'string'
                ? JSON.stringify(value)
                : String(value);
        out.push(`        val ${camel(variable.name)} = ${literal}`);
      }
      out.push('    }');
    }
    out.push('}', '');
  }
  return out.join('\n');
}

export type TokenCodeFormat = 'dtcg' | 'css' | 'scss' | 'tailwind' | 'swift' | 'kotlin';

/** Every token export as one call: a file name and its text. */
export function exportTokens(doc: Document, format: TokenCodeFormat): { name: string; text: string }[] {
  if (format === 'dtcg') return Object.entries(exportDtcgFiles(doc)).map(([name, text]) => ({ name, text }));
  if (format === 'css') return [{ name: 'tokens.css', text: exportCss(doc) }];
  if (format === 'scss') return [{ name: '_tokens.scss', text: exportScss(doc) }];
  if (format === 'tailwind') return [{ name: 'tailwind.tokens.js', text: exportTailwind(doc) }];
  if (format === 'swift') return [{ name: 'Tokens.swift', text: exportSwift(doc) }];
  return [{ name: 'Tokens.kt', text: exportKotlin(doc) }];
}
