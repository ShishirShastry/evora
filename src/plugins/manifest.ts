/**
 * The plugin format (Phase 9): a manifest, the plugin's JavaScript and, if it
 * has one, the HTML of its window, bundled as one JSON file (`.evora-plugin`)
 * for installing. The format and the API are described for plugin makers in
 * `plugins/PLUGINS.md`.
 *
 * This file is shared by the app and the server (which checks what is
 * published to the directory), so it imports nothing and uses only erasable
 * TypeScript.
 */

/** The version of the plugin API this build provides. A plugin asks for one; a newer one than this is refused. */
export const PLUGIN_API_VERSION = 1;
/** What a bundle says it is. */
export const BUNDLE_FORMAT = 'evora-plugin';
export const BUNDLE_FORMAT_VERSION = 1;
export const BUNDLE_EXTENSION = '.evora-plugin';

/** What a plugin may be allowed to do. Each is asked for in the manifest and shown before installing. */
export const PERMISSIONS = ['read', 'write', 'export', 'ui', 'storage'] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** What each permission allows, in words, for the dialog that installs a plugin. */
export const PERMISSION_LABELS: Record<Permission, string> = {
  read: 'Read the current file: its pages, layers, selection, components, styles and variables',
  write: 'Change the current file: create, edit and delete layers, styles and variables',
  export: 'Export layers as pictures, SVG or PDF',
  ui: 'Show a window of its own',
  storage: 'Keep its own data on this device',
};

export type PluginKind = 'plugin' | 'widget';

/** A menu command of a plugin: what it is called in the Plugins menu, and the ID the plugin is given when it runs. */
export interface PluginCommand {
  id: string;
  name: string;
}

/** A widget a widget plugin offers: placed from Plugins > Widgets. */
export interface WidgetDeclaration {
  id: string;
  name: string;
}

export interface PluginManifest {
  /** Unique, lowercase, in reverse-domain style: "com.example.rename-layers". */
  id: string;
  name: string;
  /** "major.minor.patch". */
  version: string;
  description: string;
  author: string;
  kind: PluginKind;
  /** The plugin API version it was written for. */
  api: number;
  permissions: Permission[];
  /** For a plugin: its menu commands (at least one). */
  commands: PluginCommand[];
  /** For a widget plugin: its widgets (at least one). */
  widgets: WidgetDeclaration[];
  /** The file the code is in, for loading during development ("main.js"). */
  main: string;
  /** The file the window's HTML is in, if the plugin has a window ("ui.html"). */
  ui: string | null;
  /**
   * The web addresses the plugin may fetch from (optional; absent means none):
   * https origins such as "https://api.example.com", or "https://*.example.com".
   * They are shown before installing, and nothing else can be reached.
   */
  networkAccess?: { allowedDomains: string[] };
  /** What else the plugin does, as in Figma: "codegen" adds its languages to Dev Mode's Inspect (see `src/plugins/codegen.ts`). */
  capabilities?: PluginCapability[];
  /** A codegen plugin's languages in Inspect's language menu. */
  codegenLanguages?: CodegenLanguage[];
  /** A codegen plugin's settings, shown under its code. */
  codegenPreferences?: CodegenPreference[];
  /**
   * A plugin written for Figma (optional; see src/plugins/figma/): its code
   * gets Figma's `figma` global. Made from Figma's manifest.json by
   * `figmaBundle` (figma/manifest.ts).
   */
  figma?: FigmaExtras;
}

/** A parameter a Figma command asks for (Figma's manifest "parameters"). */
export interface FigmaParameter {
  name: string;
  key: string;
  description?: string;
  allowFreeform?: boolean;
  optional?: boolean;
}

/** What Evora keeps of a Figma manifest. */
export interface FigmaExtras {
  /** For each of the plugin's commands (by its ID in "commands"): Figma's command name, and its parameters. */
  commands: { id: string; command: string; parameters?: FigmaParameter[]; parameterOnly?: boolean }[];
  /** Buttons a layer's relaunch data shows (Figma's "relaunchButtons"). */
  relaunchButtons?: { command: string; name: string; multipleSelection?: boolean }[];
  /** Figma's own permissions ("currentuser", "activeusers", …). */
  permissions?: string[];
}

/** An installable plugin: the manifest with the code and the window's HTML in it. */
export interface PluginBundle {
  format: typeof BUNDLE_FORMAT;
  formatVersion: number;
  manifest: PluginManifest;
  code: string;
  ui: string | null;
}

export class PluginFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PluginFormatError';
  }
}

export const MAX_CODE_LENGTH = 2_000_000;
export const MAX_UI_LENGTH = 2_000_000;
const ID = /^[a-z0-9]+([.-][a-z0-9]+)+$/;
const VERSION = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})$/;
const PART_ID = /^[A-Za-z0-9_-]{1,50}$/;
const FILE = /^[A-Za-z0-9_.-]{1,100}$/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function str(raw: Record<string, unknown>, key: string, max: number, required = true): string {
  const value = raw[key];
  if (value === undefined && !required) return '';
  if (typeof value !== 'string') throw new PluginFormatError(`The manifest's "${key}" must be text.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new PluginFormatError(`The manifest's "${key}" is empty.`);
  if (trimmed.length > max) throw new PluginFormatError(`The manifest's "${key}" is longer than ${max} characters.`);
  return trimmed;
}

function parts<T extends { id: string; name: string }>(raw: unknown, what: string): T[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) throw new PluginFormatError(`The manifest's "${what}" must be a list.`);
  if (raw.length > 50) throw new PluginFormatError(`The manifest has more than 50 ${what}.`);
  const seen = new Set<string>();
  return raw.map((item) => {
    if (!isObject(item) || typeof item.id !== 'string' || !PART_ID.test(item.id)) {
      throw new PluginFormatError(`Each of the manifest's ${what} needs an "id" of letters, digits, "-" and "_".`);
    }
    if (seen.has(item.id)) throw new PluginFormatError(`The manifest has two ${what} with the ID "${item.id}".`);
    seen.add(item.id);
    if (typeof item.name !== 'string' || !item.name.trim() || item.name.trim().length > 60) {
      throw new PluginFormatError(`The ${what.replace(/s$/, '')} "${item.id}" needs a "name" of 1 to 60 characters.`);
    }
    return { id: item.id, name: item.name.trim() } as T;
  });
}

/** Checks a manifest and returns it tidied, or throws a `PluginFormatError` that says what is wrong. */
export function validateManifest(raw: unknown): PluginManifest {
  if (!isObject(raw)) throw new PluginFormatError('The manifest must be a JSON object.');
  const id = str(raw, 'id', 100);
  if (!ID.test(id)) throw new PluginFormatError(`The plugin ID "${id}" must be lowercase letters and digits in parts joined by "." or "-", like "com.example.my-plugin".`);
  const name = str(raw, 'name', 60);
  const version = str(raw, 'version', 20);
  if (!VERSION.test(version)) throw new PluginFormatError(`The version "${version}" must be written as major.minor.patch, like "1.0.0".`);
  const description = str(raw, 'description', 1000, false);
  const author = str(raw, 'author', 100);
  const kind = raw.kind;
  if (kind !== 'plugin' && kind !== 'widget') throw new PluginFormatError('The manifest\'s "kind" must be "plugin" or "widget".');
  const api = raw.api;
  if (typeof api !== 'number' || !Number.isInteger(api) || api < 1) throw new PluginFormatError('The manifest\'s "api" must be the API version it was written for (1).');
  if (api > PLUGIN_API_VERSION) throw new PluginFormatError(`This plugin needs version ${api} of the plugin API; this version of Evora has version ${PLUGIN_API_VERSION}. Update Evora to use it.`);
  if (!Array.isArray(raw.permissions)) throw new PluginFormatError('The manifest\'s "permissions" must be a list (it may be empty).');
  const permissions: Permission[] = [];
  for (const item of raw.permissions) {
    if (!(PERMISSIONS as readonly unknown[]).includes(item)) throw new PluginFormatError(`"${String(item)}" is not a permission. The permissions are: ${PERMISSIONS.join(', ')}.`);
    if (!permissions.includes(item as Permission)) permissions.push(item as Permission);
  }
  permissions.sort((a, b) => PERMISSIONS.indexOf(a) - PERMISSIONS.indexOf(b));
  const commands = parts<PluginCommand>(raw.commands, 'commands');
  const widgets = parts<WidgetDeclaration>(raw.widgets, 'widgets');
  const codegen = codegenFields(raw, kind);
  if (kind === 'plugin' && commands.length === 0 && !codegen.capabilities?.includes('codegen')) commands.push({ id: 'run', name: name });
  if (kind === 'widget' && widgets.length === 0) throw new PluginFormatError('A widget plugin must list at least one widget in "widgets".');
  const main = raw.main === undefined ? 'main.js' : str(raw, 'main', 100);
  if (!FILE.test(main)) throw new PluginFormatError('The manifest\'s "main" must be a file name, like "main.js".');
  const ui = raw.ui === undefined || raw.ui === null ? null : str(raw, 'ui', 100);
  if (ui !== null && !FILE.test(ui)) throw new PluginFormatError('The manifest\'s "ui" must be a file name, like "ui.html".');
  if (ui !== null && !permissions.includes('ui')) throw new PluginFormatError('A plugin with a window ("ui") must ask for the "ui" permission.');
  const networkAccess = allowedDomains(raw.networkAccess);
  return { id, name, version, description, author, kind, api, permissions, commands, widgets, main, ui, ...(networkAccess.length > 0 ? { networkAccess: { allowedDomains: networkAccess } } : {}), ...codegen };
  const figma = figmaExtras(raw.figma, commands);
  return { id, name, version, description, author, kind, api, permissions, commands, widgets, main, ui, ...(networkAccess.length > 0 ? { networkAccess: { allowedDomains: networkAccess } } : {}), ...(figma ? { figma } : {}) };
}

function text(value: unknown, what: string, max: number): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max) throw new PluginFormatError(`${what} must be text of 1 to ${max} characters.`);
  return value;
}

/** The Figma part of a manifest, checked: its commands must be the plugin's. */
function figmaExtras(raw: unknown, commands: PluginCommand[]): FigmaExtras | null {
  if (raw === undefined || raw === null) return null;
  if (!isObject(raw) || !Array.isArray(raw.commands)) throw new PluginFormatError('The manifest\'s "figma" must be { "commands": [...] }.');
  const out: FigmaExtras = {
    commands: raw.commands.slice(0, 50).map((item) => {
      if (!isObject(item) || !commands.some((command) => command.id === item.id)) throw new PluginFormatError('Each of "figma.commands" must name one of the plugin\'s commands.');
      const entry: FigmaExtras['commands'][number] = { id: item.id as string, command: typeof item.command === 'string' ? item.command.slice(0, 200) : '' };
      if (Array.isArray(item.parameters)) {
        entry.parameters = item.parameters.slice(0, 20).map((p) => {
          if (!isObject(p)) throw new PluginFormatError('A Figma parameter must be { "name", "key" }.');
          const parameter: FigmaParameter = { name: text(p.name, 'A parameter\'s "name"', 100), key: text(p.key, 'A parameter\'s "key"', 100) };
          if (typeof p.description === 'string') parameter.description = p.description.slice(0, 300);
          if (typeof p.allowFreeform === 'boolean') parameter.allowFreeform = p.allowFreeform;
          if (typeof p.optional === 'boolean') parameter.optional = p.optional;
          return parameter;
        });
      }
      if (typeof item.parameterOnly === 'boolean') entry.parameterOnly = item.parameterOnly;
      return entry;
    }),
  };
  if (Array.isArray(raw.relaunchButtons)) {
    out.relaunchButtons = raw.relaunchButtons.slice(0, 20).map((b) => {
      if (!isObject(b)) throw new PluginFormatError('A relaunch button must be { "command", "name" }.');
      const button: NonNullable<FigmaExtras['relaunchButtons']>[number] = { command: text(b.command, 'A relaunch button\'s "command"', 100), name: text(b.name, 'A relaunch button\'s "name"', 100) };
      if (b.multipleSelection === true) button.multipleSelection = true;
      return button;
    });
  }
  if (Array.isArray(raw.permissions)) out.permissions = raw.permissions.filter((p): p is string => typeof p === 'string' && /^[a-z]{1,30}$/.test(p)).slice(0, 10);
  return out;
}

const DOMAIN = /^https:\/\/(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(:\d{1,5})?$/;

/** The addresses a manifest's "networkAccess" allows, checked: https only, no paths, a wildcard only as the first part of a name. */
function allowedDomains(raw: unknown): string[] {
  if (raw === undefined || raw === null) return [];
  if (!isObject(raw) || !Array.isArray(raw.allowedDomains)) throw new PluginFormatError('The manifest\'s "networkAccess" must be { "allowedDomains": ["https://…"] }.');
  if (raw.allowedDomains.length > 20) throw new PluginFormatError('A plugin may name at most 20 addresses in "networkAccess".');
  const out: string[] = [];
  for (const item of raw.allowedDomains) {
    const domain = typeof item === 'string' ? item.trim().toLowerCase().replace(/\/$/, '') : '';
    if (!DOMAIN.test(domain)) throw new PluginFormatError(`"${String(item)}" is not an address a plugin may reach: write an https origin, like "https://api.example.com".`);
    if (!out.includes(domain)) out.push(domain);
  }
  return out;
}

/** Makes a bundle from a manifest and the contents of its files, checking all of it. */
export function makeBundle(manifest: unknown, code: string, ui: string | null): PluginBundle {
  const checked = validateManifest(manifest);
  if (typeof code !== 'string' || !code.trim()) throw new PluginFormatError('The plugin has no code.');
  if (code.length > MAX_CODE_LENGTH) throw new PluginFormatError('The plugin\'s code is larger than 2 MB.');
  if (checked.ui !== null && (typeof ui !== 'string' || !ui.trim())) throw new PluginFormatError(`The manifest names a window ("${checked.ui}") but the plugin has no HTML for it.`);
  if (checked.ui === null && ui) throw new PluginFormatError('The plugin has HTML for a window, but its manifest has no "ui".');
  if (ui && ui.length > MAX_UI_LENGTH) throw new PluginFormatError('The plugin\'s window is larger than 2 MB.');
  return { format: BUNDLE_FORMAT, formatVersion: BUNDLE_FORMAT_VERSION, manifest: checked, code, ui: checked.ui === null ? null : ui };
}

/** Reads a bundle: the text of a `.evora-plugin` file, or its JSON already parsed. */
export function parseBundle(input: unknown): PluginBundle {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch {
      throw new PluginFormatError('This is not an Evora plugin: the file is not JSON.');
    }
  }
  if (!isObject(raw) || raw.format !== BUNDLE_FORMAT) throw new PluginFormatError('This is not an Evora plugin (.evora-plugin).');
  if (typeof raw.formatVersion !== 'number' || raw.formatVersion > BUNDLE_FORMAT_VERSION) {
    throw new PluginFormatError('This plugin was bundled for a newer version of Evora. Update Evora to install it.');
  }
  if (typeof raw.code !== 'string') throw new PluginFormatError('The plugin has no code.');
  return makeBundle(raw.manifest, raw.code, typeof raw.ui === 'string' ? raw.ui : null);
}

export function serializeBundle(bundle: PluginBundle): string {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

/** Compares two "major.minor.patch" versions: negative when `a` is older. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

// ------------------------------------------------------------------ codegen (Figma's codegen plugins)

export const CAPABILITIES = ['codegen', 'inspect', 'vscode'] as const;
export type PluginCapability = (typeof CAPABILITIES)[number];

/** A language a codegen plugin writes: shown as `label` in Inspect, given to the plugin as `value`. */
export interface CodegenLanguage {
  label: string;
  value: string;
}

/** A codegen setting, as in Figma's `codegenPreferences`: a unit (pixels or a scaled unit), a choice, or an action that opens the plugin's window. */
export type CodegenPreference =
  | { itemType: 'unit'; scaledUnit: string; defaultScaleFactor: number; default: boolean; includedLanguages: string[] }
  | { itemType: 'select'; propertyName: string; label: string; options: { label: string; value: string; isDefault: boolean }[]; includedLanguages: string[] }
  | { itemType: 'action'; propertyName: string; label: string; includedLanguages: string[] };

const LANGUAGE_VALUE = /^[A-Za-z0-9_.+#-]{1,40}$/;

function label(value: unknown, what: string, max = 60): string {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) throw new PluginFormatError(`${what} needs a "label" of 1 to ${max} characters.`);
  return value.trim();
}

/** The codegen fields of a manifest, checked: `capabilities`, `codegenLanguages`, `codegenPreferences`. */
function codegenFields(raw: Record<string, unknown>, kind: PluginKind): Pick<PluginManifest, 'capabilities' | 'codegenLanguages' | 'codegenPreferences'> {
  if (raw.capabilities === undefined || raw.capabilities === null) return {};
  if (!Array.isArray(raw.capabilities)) throw new PluginFormatError('The manifest\'s "capabilities" must be a list, like ["codegen"].');
  const capabilities: PluginCapability[] = [];
  for (const item of raw.capabilities) {
    if (!(CAPABILITIES as readonly unknown[]).includes(item)) throw new PluginFormatError(`"${String(item)}" is not a capability. The capabilities are: ${CAPABILITIES.join(', ')}.`);
    if (!capabilities.includes(item as PluginCapability)) capabilities.push(item as PluginCapability);
  }
  if (!capabilities.includes('codegen')) return capabilities.length > 0 ? { capabilities } : {};
  if (kind !== 'plugin') throw new PluginFormatError('Only a plugin (not a widget) can have the "codegen" capability.');
  if (!Array.isArray(raw.codegenLanguages) || raw.codegenLanguages.length === 0) throw new PluginFormatError('A codegen plugin must list its languages in "codegenLanguages", like [{ "label": "React", "value": "react" }].');
  if (raw.codegenLanguages.length > 20) throw new PluginFormatError('A codegen plugin may have at most 20 languages.');
  const languages: CodegenLanguage[] = raw.codegenLanguages.map((item: unknown) => {
    if (!isObject(item) || typeof item.value !== 'string' || !LANGUAGE_VALUE.test(item.value)) throw new PluginFormatError('Each of "codegenLanguages" needs a "value" of letters, digits and "_.+#-" (at most 40).');
    return { label: label(item.label, `The language "${item.value}"`), value: item.value };
  });
  const values = languages.map((language) => language.value);
  if (new Set(values).size !== values.length) throw new PluginFormatError('Two of "codegenLanguages" have the same "value".');
  const included = (item: Record<string, unknown>, what: string): string[] => {
    if (item.includedLanguages === undefined) return [...values];
    if (!Array.isArray(item.includedLanguages) || item.includedLanguages.some((value) => !values.includes(value as string))) throw new PluginFormatError(`${what}: "includedLanguages" must list values from "codegenLanguages".`);
    return [...new Set(item.includedLanguages as string[])];
  };
  const prefs = raw.codegenPreferences ?? [];
  if (!Array.isArray(prefs)) throw new PluginFormatError('The manifest\'s "codegenPreferences" must be a list.');
  if (prefs.length > 30) throw new PluginFormatError('A codegen plugin may have at most 30 preferences.');
  const names = new Set<string>();
  const units = new Set<string>();
  const preferences: CodegenPreference[] = prefs.map((item: unknown, index: number): CodegenPreference => {
    if (!isObject(item)) throw new PluginFormatError('Each of "codegenPreferences" must be an object.');
    const what = `Preference ${index + 1}`;
    if (item.itemType === 'unit') {
      const scaledUnit = typeof item.scaledUnit === 'string' ? item.scaledUnit.trim() : '';
      if (!scaledUnit || scaledUnit.length > 20) throw new PluginFormatError(`${what} (a unit) needs a "scaledUnit" of 1 to 20 characters, like "Rem".`);
      const factor = item.defaultScaleFactor;
      if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 0 || factor > 10_000) throw new PluginFormatError(`${what} (a unit) needs a "defaultScaleFactor" above 0.`);
      const langs = included(item, what);
      for (const language of langs) {
        if (units.has(language)) throw new PluginFormatError(`${what}: a language may have only one unit preference.`);
        units.add(language);
      }
      return { itemType: 'unit', scaledUnit, defaultScaleFactor: factor, default: item.default === true, includedLanguages: langs };
    }
    if (item.itemType !== 'select' && item.itemType !== 'action') throw new PluginFormatError(`${what}: "itemType" must be "unit", "select" or "action".`);
    if (typeof item.propertyName !== 'string' || !PART_ID.test(item.propertyName)) throw new PluginFormatError(`${what} needs a "propertyName" of letters, digits, "-" and "_".`);
    if (names.has(item.propertyName)) throw new PluginFormatError(`Two preferences have the "propertyName" "${item.propertyName}".`);
    names.add(item.propertyName);
    const common = { propertyName: item.propertyName, label: label(item.label, what), includedLanguages: included(item, what) };
    if (item.itemType === 'action') return { itemType: 'action', ...common };
    if (!Array.isArray(item.options) || item.options.length === 0 || item.options.length > 50) throw new PluginFormatError(`${what} (a select) needs 1 to 50 "options".`);
    const options = item.options.map((option: unknown) => {
      if (!isObject(option) || typeof option.value !== 'string' || option.value.length > 100) throw new PluginFormatError(`${what}: each option needs a "value" (text).`);
      return { label: label(option.label, `${what}'s option "${option.value}"`), value: option.value, isDefault: option.isDefault === true };
    });
    return { itemType: 'select', ...common, options };
  });
  return { capabilities, codegenLanguages: languages, ...(preferences.length > 0 ? { codegenPreferences: preferences } : {}) };
}
