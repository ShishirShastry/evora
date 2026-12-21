/**
 * Codegen plugins, as in Figma (developers.figma.com/docs/plugins/codegen-plugins):
 * a plugin whose manifest has the "codegen" capability and its
 * `codegenLanguages` adds those languages to Dev Mode's Inspect, beside the
 * built-in ones. When one is chosen, Inspect starts the plugin's sandbox (in
 * "codegen" mode, kept while the editor is open), and asks it for the code of
 * the selected layer: the plugin's `evora.codegen.on('generate', fn)` gets
 * `{ node, language }` and returns code sections `{ title, code, language }`,
 * within 3 seconds. Its `codegenPreferences` (a unit, choices, actions) are
 * shown under the code; the choices are kept per plugin on this device and
 * given to the plugin as `evora.codegen.preferences`.
 *
 * In codegen mode a plugin may read but not change the file.
 *
 * This module holds the logic without React: the sandbox's extra runtime,
 * the API with writing turned off, the event, the results and the
 * preferences. The Inspect part is `src/ui/plugins/CodegenSection.tsx`.
 */
import { cssFor, getChildIds, isLayer, type Document, type NodeId } from '../core';
import { METHOD_PERMISSIONS, nodeInfo, PluginApi, PluginApiError, type NodeInfo, type PluginApiEnvironment } from './api';
import type { CodegenLanguage, CodegenPreference, PluginBundle, PluginManifest } from './manifest';
import { sandboxDocument } from './runtime';
import type { PluginSession } from './session';

/** How long a plugin has to answer a "generate" (Figma's limit). */
export const CODEGEN_TIMEOUT_MS = 3000;
/** The most layers given in one event's tree, and the most code a plugin may return. */
export const CODEGEN_LIMITS = { MAX_NODES: 2000, MAX_SECTIONS: 20, MAX_CODE: 500_000, MAX_TITLE: 100 } as const;

/** The languages a code section may be shown as (Figma's `CodegenResult.language`). */
export const RESULT_LANGUAGES = ['BASH', 'CPP', 'CSS', 'GO', 'GRAPHQL', 'HTML', 'JAVASCRIPT', 'JSON', 'KOTLIN', 'PLAINTEXT', 'PYTHON', 'RUBY', 'RUST', 'SQL', 'SWIFT', 'TYPESCRIPT'] as const;
export type ResultLanguage = (typeof RESULT_LANGUAGES)[number];

/** One section of a plugin's code: shown as a code block with its title. */
export interface CodegenResult {
  title: string;
  code: string;
  language: ResultLanguage;
}

/** What the plugin is told of the settings (Figma's `figma.codegen.preferences`). */
export interface CodegenPreferences {
  unit: 'PIXEL' | 'SCALED';
  scaleFactor: number;
  customSettings: Record<string, string>;
}

/** A layer as a codegen plugin gets it: the plugin API's `NodeInfo`, its CSS, and what is in it. */
export interface CodegenNode extends NodeInfo {
  css: Record<string, string>;
  childNodes: CodegenNode[];
}

export interface CodegenEvent {
  node: CodegenNode;
  language: string;
}

/** A language a plugin adds to Inspect. */
export interface PluginLanguage {
  pluginId: string;
  pluginName: string;
  label: string;
  value: string;
  /** What the language menu uses as its value. */
  key: string;
}

export const PLUGIN_LANGUAGE_PREFIX = 'plugin:';

export function isCodegenPlugin(manifest: Pick<PluginManifest, 'kind' | 'capabilities' | 'codegenLanguages'>): boolean {
  return manifest.kind === 'plugin' && !!manifest.capabilities?.includes('codegen') && (manifest.codegenLanguages?.length ?? 0) > 0;
}

export function languageKey(pluginId: string, value: string): string {
  return `${PLUGIN_LANGUAGE_PREFIX}${pluginId}:${value}`;
}

/** The plugin and language of a key from the language menu, or null for a built-in language. */
export function parseLanguageKey(key: string): { pluginId: string; value: string } | null {
  if (!key.startsWith(PLUGIN_LANGUAGE_PREFIX)) return null;
  const rest = key.slice(PLUGIN_LANGUAGE_PREFIX.length);
  const at = rest.indexOf(':');
  if (at <= 0 || at === rest.length - 1) return null;
  return { pluginId: rest.slice(0, at), value: rest.slice(at + 1) };
}

/** The languages the enabled codegen plugins add, in the order they were installed. */
export function pluginLanguages(installed: readonly { id: string; enabled: boolean; bundle: PluginBundle }[]): PluginLanguage[] {
  const out: PluginLanguage[] = [];
  for (const record of installed) {
    const manifest = record.bundle.manifest;
    if (!record.enabled || !isCodegenPlugin(manifest)) continue;
    for (const language of manifest.codegenLanguages as CodegenLanguage[]) {
      out.push({ pluginId: record.id, pluginName: manifest.name, label: language.label, value: language.value, key: languageKey(record.id, language.value) });
    }
  }
  return out;
}

// ------------------------------------------------------------------ preferences

/** The preferences that apply to a language. */
export function preferencesFor(manifest: Pick<PluginManifest, 'codegenPreferences'>, language: string): CodegenPreference[] {
  return (manifest.codegenPreferences ?? []).filter((item) => item.includedLanguages.includes(language));
}

/** What a person chose for a plugin's preferences, as kept on this device. */
export interface SavedPreferences {
  /** By language: SCALED or PIXEL, and the scale factor. */
  units?: Record<string, { unit: 'PIXEL' | 'SCALED'; scaleFactor: number }>;
  /** By property name. */
  custom?: Record<string, string>;
}

/** The preferences the plugin is given for a language: what was chosen, or else the manifest's defaults. */
export function resolvePreferences(manifest: Pick<PluginManifest, 'codegenPreferences'>, language: string, saved: SavedPreferences = {}): CodegenPreferences {
  const items = preferencesFor(manifest, language);
  const unit = items.find((item) => item.itemType === 'unit');
  const chosenUnit = saved.units?.[language];
  const customSettings: Record<string, string> = {};
  for (const item of items) {
    if (item.itemType !== 'select') continue;
    const chosen = saved.custom?.[item.propertyName];
    const valid = item.options.some((option) => option.value === chosen);
    customSettings[item.propertyName] = valid ? (chosen as string) : (item.options.find((option) => option.isDefault) ?? item.options[0])!.value;
  }
  if (!unit) return { unit: 'PIXEL', scaleFactor: 1, customSettings };
  const scaleFactor = chosenUnit && Number.isFinite(chosenUnit.scaleFactor) && chosenUnit.scaleFactor > 0 ? chosenUnit.scaleFactor : unit.defaultScaleFactor;
  return { unit: chosenUnit?.unit ?? (unit.default ? 'SCALED' : 'PIXEL'), scaleFactor, customSettings };
}

const PREFS_KEY = 'evora.codegen.preferences.';

export function loadSavedPreferences(pluginId: string, store: Pick<Storage, 'getItem'> | undefined = globalThis.localStorage): SavedPreferences {
  try {
    const raw = store?.getItem(PREFS_KEY + pluginId);
    const value = raw ? (JSON.parse(raw) as unknown) : null;
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as SavedPreferences) : {};
  } catch {
    return {};
  }
}

export function saveSavedPreferences(pluginId: string, value: SavedPreferences, store: Pick<Storage, 'setItem'> | undefined = globalThis.localStorage): void {
  try {
    store?.setItem(PREFS_KEY + pluginId, JSON.stringify(value));
  } catch {
    // Storage full or not available: the choice lasts until the editor closes.
  }
}

// ------------------------------------------------------------------ the event and the results

function cssRecord(doc: Document, id: NodeId): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of cssFor(doc, id).split('\n')) {
    const match = /^\s*([a-z-]+)\s*:\s*(.*?);?\s*$/.exec(line);
    if (match && match[1]) out[match[1]] = match[2] ?? '';
  }
  return out;
}

/** The layer a codegen plugin is asked about, with what is in it (at most `CODEGEN_LIMITS.MAX_NODES` layers; deeper ones are left out). */
export function codegenNode(doc: Document, id: NodeId, budget = { left: CODEGEN_LIMITS.MAX_NODES }): CodegenNode {
  const node = doc.nodes[id];
  if (!node || !isLayer(node)) throw new PluginApiError(`There is no layer with the ID "${id}".`);
  budget.left--;
  const childNodes: CodegenNode[] = [];
  for (const childId of getChildIds(doc, id)) {
    if (budget.left <= 0) break;
    if (isLayer(doc.nodes[childId])) childNodes.push(codegenNode(doc, childId, budget));
  }
  return { ...nodeInfo(doc, node), css: cssRecord(doc, id), childNodes };
}

export function codegenEvent(doc: Document, id: NodeId, language: string): CodegenEvent {
  return { node: codegenNode(doc, id), language };
}

/** Checks what a plugin's "generate" returned: a list of code sections (one section alone is taken as a list). */
export function checkResults(raw: unknown): CodegenResult[] {
  const list = Array.isArray(raw) ? raw : raw && typeof raw === 'object' ? [raw] : null;
  if (!list) throw new PluginApiError('"generate" must return a list of code sections: [{ title, code, language }].');
  if (list.length > CODEGEN_LIMITS.MAX_SECTIONS) throw new PluginApiError(`"generate" returned more than ${CODEGEN_LIMITS.MAX_SECTIONS} sections.`);
  let total = 0;
  return list.map((item: unknown, index) => {
    if (!item || typeof item !== 'object') throw new PluginApiError(`Section ${index + 1} of the code is not an object.`);
    const section = item as Record<string, unknown>;
    if (typeof section.code !== 'string') throw new PluginApiError(`Section ${index + 1} of the code has no "code" (text).`);
    total += section.code.length;
    if (total > CODEGEN_LIMITS.MAX_CODE) throw new PluginApiError('The code is longer than 500,000 characters.');
    const title = typeof section.title === 'string' && section.title.trim() ? section.title.trim().slice(0, CODEGEN_LIMITS.MAX_TITLE) : `Code ${index + 1}`;
    const language = typeof section.language === 'string' ? section.language.toUpperCase() : 'PLAINTEXT';
    return { title, code: section.code, language: (RESULT_LANGUAGES as readonly string[]).includes(language) ? (language as ResultLanguage) : 'PLAINTEXT' };
  });
}

/** Asks a codegen plugin's sandbox for the code of a layer. */
export async function generateCode(session: Pick<PluginSession, 'request'>, doc: Document, id: NodeId, language: string, preferences: CodegenPreferences): Promise<CodegenResult[]> {
  const value = await session.request('codegen.generate', [codegenEvent(doc, id, language), preferences]);
  return checkResults(value);
}

/** Tells a codegen plugin an action preference was chosen ("preferenceschange"). */
export async function runPreferenceAction(session: Pick<PluginSession, 'request'>, propertyName: string, preferences: CodegenPreferences): Promise<void> {
  await session.request('codegen.preferenceschange', [{ propertyName }, preferences]);
}

// ------------------------------------------------------------------ the API in codegen mode

/** The plugin API of a codegen sandbox: reading and windows as usual, nothing that changes the file, and `evora.codegen.refresh()`. */
export class CodegenPluginApi extends PluginApi {
  private readonly onRefresh: () => void;

  constructor(env: PluginApiEnvironment, onRefresh: () => void) {
    super(env);
    this.onRefresh = onRefresh;
  }

  override async call(method: string, args: readonly unknown[]): Promise<unknown> {
    if (method === 'codegen.refresh') {
      this.onRefresh();
      return null;
    }
    if (method === 'batch.begin' || method === 'batch.end' || METHOD_PERMISSIONS[method] === 'write') {
      throw new PluginApiError(`evora.${method} cannot be used in codegen mode: a codegen plugin reads the file but does not change it.`);
    }
    return super.call(method, args);
  }
}

// ------------------------------------------------------------------ in the sandbox

/**
 * What a codegen-capable plugin's sandbox gets after the runtime and before
 * its code: `evora.mode` ("codegen" or "default") and `evora.codegen`
 * (`on`/`off` for "generate" and "preferenceschange", `preferences`,
 * `refresh()`), also as `figma.codegen` when a `figma` object is there.
 * The body of a function of `window` and `mode`; plain ES2020.
 */
export const CODEGEN_RUNTIME_SOURCE = String.raw`
'use strict';
var evora = window.evora;
var generators = [];
var changeListeners = [];
var withCss = function (node) {
  node.getCSSAsync = function () { return Promise.resolve(Object.assign({}, node.css)); };
  (node.childNodes || []).forEach(withCss);
  return node;
};
var codegen = {
  preferences: { unit: 'PIXEL', scaleFactor: 1, customSettings: {} },
  on: function (event, fn) {
    if (typeof fn !== 'function') throw new TypeError('evora.codegen.on needs a function');
    if (event === 'generate') generators = [fn];
    else if (event === 'preferenceschange') changeListeners.push(fn);
    else throw new Error('evora.codegen has the events "generate" and "preferenceschange", not "' + event + '"');
  },
  once: function (event, fn) {
    var wrapped = function (data) { codegen.off(event, wrapped); return fn(data); };
    codegen.on(event, wrapped);
  },
  off: function (event, fn) {
    if (event === 'generate') generators = generators.filter(function (g) { return g !== fn; });
    else changeListeners = changeListeners.filter(function (g) { return g !== fn; });
  },
  refresh: function () { return window.__evoraCall('codegen.refresh', []); },
};
evora.mode = mode;
evora.codegen = codegen;
if (window.figma && typeof window.figma === 'object') {
  if (!window.figma.codegen) window.figma.codegen = codegen;
  if (!window.figma.mode) window.figma.mode = mode;
}
var previous = window.__evoraAnswer;
window.__evoraAnswer = function (method, args) {
  if (method === 'codegen.generate') {
    if (args[1]) codegen.preferences = args[1];
    var generate = generators[0];
    if (!generate) return Promise.reject(new Error(evora.pluginName + ' has not registered evora.codegen.on("generate", …)'));
    var event = args[0] || {};
    if (event.node) withCss(event.node);
    return Promise.resolve().then(function () { return generate(event); }).then(function (value) { return value === undefined ? [] : value; });
  }
  if (method === 'codegen.preferenceschange') {
    if (args[1]) codegen.preferences = args[1];
    return Promise.all(changeListeners.map(function (fn) { return Promise.resolve().then(function () { return fn(args[0] || {}); }); })).then(function () { return null; });
  }
  return typeof previous === 'function' ? previous(method, args) : null;
};
`;

/** Text that is safe inside an inline script. */
function inScript(source: string): string {
  return source.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
}

/**
 * The sandbox document of a plugin: as `sandboxDocument`, and for a plugin
 * with the "codegen" capability the codegen runtime before its code, in the
 * mode it runs in ("codegen" when Inspect starts it, "default" from the menu).
 */
export function pluginSandboxDocument(bundle: PluginBundle, command: string | null, mode: 'codegen' | 'default' = 'default', options: { awaitParameters?: boolean } = {}): string {
  const base = sandboxDocument(bundle, command, options);
  if (!bundle.manifest.capabilities?.includes('codegen')) return base;
  const script = `<script>(function (window, mode) {${inScript(CODEGEN_RUNTIME_SOURCE)}})(window, ${JSON.stringify(mode)});</script>`;
  // After the runtime's script, before the plugin's code: the runtime's script is the first one in the head.
  const at = base.indexOf('</script>') + '</script>'.length;
  return `${base.slice(0, at)}\n${script}${base.slice(at)}`;
}
