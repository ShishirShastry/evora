/**
 * Plugins written for Figma: their manifest.json (Figma's format), turned
 * into an Evora plugin bundle that runs with the `figma` global (shim.js).
 * What Figma's manifest cannot say in Evora's terms is said in `warnings`
 * (shown when the plugin is loaded), and what cannot run is refused.
 *
 * Evora's permissions still apply: such a plugin asks to read and change the
 * file, export, keep data on this device and (with a window) show one, and is
 * shown with them before it is installed. Its network access is Evora's
 * allowlist: Figma's "allowedDomains" become https origins; "*" (anywhere)
 * and plain http are not allowed, and are left out with a warning.
 */
import { makeBundle, PluginFormatError, type FigmaExtras, type FigmaParameter, type Permission, type PluginBundle } from '../manifest';

export interface FigmaBundleResult {
  bundle: PluginBundle;
  /** What was left out or changed, in words. */
  warnings: string[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Whether a manifest is Figma's rather than Evora's. */
export function isFigmaManifest(raw: unknown): boolean {
  if (!isObject(raw)) return false;
  if (raw.kind === 'plugin' || raw.kind === 'widget') return false;
  return typeof raw.api === 'string' || Array.isArray(raw.editorType) || 'documentAccess' in raw || 'menu' in raw || 'containsWidget' in raw || (typeof raw.main === 'string' && typeof raw.name === 'string' && !('permissions' in raw && Array.isArray(raw.permissions) && raw.permissions.some((p) => ['read', 'write', 'ui', 'export', 'storage'].includes(String(p)))));
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

function commandId(command: string, used: Set<string>): string {
  let id = command.replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 44) || 'command';
  const base = id;
  for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

function parametersOf(raw: unknown): FigmaParameter[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.filter(isObject).map((p) => {
    const parameter: FigmaParameter = { name: String(p.name ?? p.key ?? 'Value'), key: String(p.key ?? p.name ?? 'value') };
    if (typeof p.description === 'string') parameter.description = p.description;
    if (typeof p.allowFreeform === 'boolean') parameter.allowFreeform = p.allowFreeform;
    if (typeof p.optional === 'boolean') parameter.optional = p.optional;
    return parameter;
  });
}

const ORIGIN = /^(\*\.)?([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}(:\d{1,5})?$/;

/** Figma's network allowlist in Evora's terms: https origins only. */
function domains(raw: unknown, warnings: string[]): string[] {
  if (!isObject(raw)) return [];
  const list = Array.isArray(raw.allowedDomains) ? raw.allowedDomains : [];
  const out: string[] = [];
  for (const item of list) {
    if (typeof item !== 'string') continue;
    const value = item.trim().toLowerCase();
    if (value === 'none') continue;
    if (value === '*') {
      warnings.push('The plugin asks to reach any address ("*"). Evora lets a plugin reach only the addresses its manifest names, so it gets none.');
      continue;
    }
    const scheme = /^([a-z]+):\/\//.exec(value);
    if (scheme && scheme[1] !== 'https') {
      warnings.push(`"${item}" is left out: a plugin may reach https addresses only.`);
      continue;
    }
    const host = value.replace(/^https:\/\//, '').split('/')[0] as string;
    if (!ORIGIN.test(host)) {
      warnings.push(`"${item}" is left out: it is not an address Evora can allow.`);
      continue;
    }
    const origin = `https://${host}`;
    if (!out.includes(origin)) out.push(origin);
  }
  if (Array.isArray(raw.devAllowedDomains) && raw.devAllowedDomains.length > 0) warnings.push('"devAllowedDomains" are not used: only "allowedDomains" are.');
  if (out.length > 20) {
    warnings.push('Only the first 20 addresses are kept.');
    out.length = 20;
  }
  return out;
}

/**
 * An Evora bundle from a Figma plugin's files: manifest.json (as text or
 * parsed), the code (the file named by "main") and the window's HTML (the
 * file named by "ui", or for a manifest with several windows, each by name).
 */
export function figmaBundle(manifest: unknown, code: string, ui: string | Record<string, string> | null): FigmaBundleResult {
  let raw = manifest;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch {
      throw new PluginFormatError('manifest.json is not JSON.');
    }
  }
  if (!isObject(raw)) throw new PluginFormatError('manifest.json must be a JSON object.');
  const warnings: string[] = [];
  if (typeof raw.name !== 'string' || !raw.name.trim()) throw new PluginFormatError('The manifest has no "name".');
  if (raw.containsWidget === true || 'widgetApi' in raw) throw new PluginFormatError('This is a Figma widget. Evora runs plugins written for Figma, not Figma widgets: write an Evora widget instead (plugins/PLUGINS.md, §5).');
  const editors = Array.isArray(raw.editorType) ? raw.editorType.map(String) : ['figma'];
  if (!editors.includes('figma')) {
    throw new PluginFormatError(`This plugin is made for ${editors.join(' and ') || 'another editor'} only (its "editorType"), not for Figma's design editor, which is what Evora runs.`);
  }
  const capabilities = Array.isArray(raw.capabilities) ? raw.capabilities.map(String) : [];
  for (const capability of capabilities) {
    if (['codegen', 'inspect', 'textreview', 'vscode'].includes(capability)) warnings.push(`The "${capability}" capability is not supported: the plugin runs as an ordinary plugin.`);
  }
  if (raw.enableProposedApi === true) warnings.push('Figma\'s proposed API is not available.');

  const name = raw.name.trim().slice(0, 60);
  const id = `figma.${slug(typeof raw.id === 'string' && raw.id.trim() ? raw.id : name) || 'plugin'}`;

  // Commands: Figma's menu (with submenus and separators), or one command named after the plugin.
  const used = new Set<string>();
  const commands: { id: string; name: string }[] = [];
  const figmaCommands: FigmaExtras['commands'] = [];
  const walk = (items: unknown[], prefix: string): void => {
    for (const item of items) {
      if (!isObject(item) || item.separator === true) continue;
      const label = typeof item.name === 'string' ? item.name : 'Command';
      if (Array.isArray(item.menu)) {
        walk(item.menu, `${prefix}${label} – `);
        continue;
      }
      if (typeof item.command !== 'string') continue;
      const commandIdValue = commandId(item.command, used);
      commands.push({ id: commandIdValue, name: `${prefix}${label}`.slice(0, 100) });
      const entry: FigmaExtras['commands'][number] = { id: commandIdValue, command: item.command };
      const parameters = parametersOf(item.parameters);
      if (parameters) entry.parameters = parameters;
      if (typeof item.parameterOnly === 'boolean') entry.parameterOnly = item.parameterOnly;
      figmaCommands.push(entry);
    }
  };
  if (Array.isArray(raw.menu) && raw.menu.length > 0) walk(raw.menu, '');
  if (commands.length === 0) {
    commands.push({ id: 'run', name });
    const entry: FigmaExtras['commands'][number] = { id: 'run', command: '' };
    const parameters = parametersOf(raw.parameters);
    if (parameters) entry.parameters = parameters;
    if (typeof raw.parameterOnly === 'boolean') entry.parameterOnly = raw.parameterOnly;
    figmaCommands.push(entry);
  }
  if (commands.length > 50) throw new PluginFormatError('The manifest has more than 50 commands.');

  // The window: one HTML file, or Figma's several by name (the first, or "main", is the window).
  let html: string | null = null;
  if (typeof ui === 'string') html = ui;
  else if (ui && typeof ui === 'object') {
    const names = Object.keys(ui);
    html = ui.main ?? (names[0] ? (ui[names[0]] as string) : null);
    if (names.length > 1) warnings.push(`The manifest names ${names.length} windows; Evora shows "${ui.main !== undefined ? 'main' : names[0]}" as __html__ (and in __uiFiles__).`);
  }
  if (raw.ui !== undefined && !html) throw new PluginFormatError('The manifest names a window ("ui"), but its HTML file was not given.');
  if (raw.ui === undefined && html) html = null;

  const permissions: Permission[] = ['read', 'write', 'export', 'storage', ...(html ? (['ui'] as Permission[]) : [])];
  const figma: FigmaExtras = { commands: figmaCommands };
  if (Array.isArray(raw.relaunchButtons)) {
    figma.relaunchButtons = raw.relaunchButtons.filter(isObject).map((button) => ({
      command: String(button.command ?? ''),
      name: String(button.name ?? button.command ?? ''),
      ...(button.multipleSelection === true ? { multipleSelection: true } : {}),
    }));
  }
  if (Array.isArray(raw.permissions)) {
    figma.permissions = raw.permissions.map(String);
    for (const permission of figma.permissions) if (permission === 'payments' || permission === 'teamlibrary' || permission === 'fileusers') warnings.push(`Figma's "${permission}" permission has nothing behind it in Evora.`);
  }
  const allowed = domains(raw.networkAccess, warnings);
  const main = typeof raw.main === 'string' ? (raw.main.split(/[\\/]/).pop() as string) : 'code.js';
  const uiName = typeof raw.ui === 'string' ? (raw.ui.split(/[\\/]/).pop() as string) : html ? 'ui.html' : null;
  const evoraManifest = {
    id,
    name,
    version: '1.0.0',
    description: typeof raw.description === 'string' ? raw.description : `${name}: a plugin written for Figma.`,
    author: typeof raw.author === 'string' && raw.author.trim() ? raw.author : 'Figma plugin',
    kind: 'plugin',
    api: 1,
    permissions,
    commands,
    main: /^[A-Za-z0-9_.-]{1,100}$/.test(main) ? main : 'code.js',
    ui: html ? (uiName && /^[A-Za-z0-9_.-]{1,100}$/.test(uiName) ? uiName : 'ui.html') : null,
    ...(allowed.length > 0 ? { networkAccess: { allowedDomains: allowed } } : {}),
    figma,
  };
  return { bundle: makeBundle(evoraManifest, code, html), warnings };
}

/** The files a Figma manifest names: its code, and its window or windows. */
export function figmaFiles(manifest: unknown): { main: string; ui: string | Record<string, string> | null } {
  const raw = typeof manifest === 'string' ? (JSON.parse(manifest) as unknown) : manifest;
  if (!isObject(raw)) throw new PluginFormatError('manifest.json must be a JSON object.');
  const main = typeof raw.main === 'string' ? raw.main : 'code.js';
  if (typeof raw.ui === 'string') return { main, ui: raw.ui };
  if (isObject(raw.ui)) return { main, ui: Object.fromEntries(Object.entries(raw.ui).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) };
  return { main, ui: null };
}
