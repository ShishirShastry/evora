/**
 * A plugin from the files chosen for it: an Evora plugin (manifest.json,
 * main.js, ui.html) or a plugin written for Figma (Figma's manifest.json,
 * code.js, ui.html), told apart by the manifest. Files are matched by the
 * names the manifest gives them, without their folders ("dist/code.js" is
 * code.js), else by their kind.
 */
import { makeBundle, type PluginBundle } from '../../plugins/manifest';
import { figmaBundle, isFigmaManifest } from '../../plugins/figma/manifest';

export interface PluginFile {
  name: string;
  read(): Promise<string>;
}

export interface FilesBundle {
  bundle: PluginBundle;
  /** For a plugin written for Figma: what was left out or changed. */
  warnings: string[];
  figma: boolean;
}

const base = (path: string): string => path.split(/[\\/]/).pop() ?? path;

export function manifestOf(files: readonly PluginFile[]): PluginFile {
  const manifest = files.find((file) => base(file.name) === 'manifest.json') ?? files.find((file) => file.name.endsWith('.json'));
  if (!manifest) throw new Error('Choose the plugin\'s manifest.json together with its code (and its window\'s HTML, if it has one).');
  return manifest;
}

export async function bundleFromFiles(files: readonly PluginFile[]): Promise<FilesBundle> {
  const manifestFile = manifestOf(files);
  const text = await manifestFile.read();
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new Error('manifest.json is not valid JSON.');
  }
  const figma = isFigmaManifest(parsed);
  const find = (name: string, kind: RegExp): PluginFile | undefined => files.find((file) => base(file.name) === base(name)) ?? files.find((file) => file !== manifestFile && kind.test(file.name));
  const main = typeof parsed.main === 'string' ? parsed.main : figma ? 'code.js' : 'main.js';
  const codeFile = find(main, /\.m?js$/);
  if (!codeFile) throw new Error(`The code (${main}) was not among the files chosen.`);
  const code = await codeFile.read();
  if (figma) {
    let ui: string | Record<string, string> | null = null;
    if (typeof parsed.ui === 'string') {
      const uiFile = find(parsed.ui, /\.html?$/);
      if (!uiFile) throw new Error(`The window's HTML (${parsed.ui}) was not among the files chosen.`);
      ui = await uiFile.read();
    } else if (parsed.ui && typeof parsed.ui === 'object') {
      ui = {};
      for (const [key, name] of Object.entries(parsed.ui as Record<string, unknown>)) {
        if (typeof name !== 'string') continue;
        const uiFile = files.find((file) => base(file.name) === base(name));
        if (!uiFile) throw new Error(`The window's HTML (${name}) was not among the files chosen.`);
        ui[key] = await uiFile.read();
      }
    }
    const made = figmaBundle(parsed, code, ui);
    return { bundle: made.bundle, warnings: made.warnings, figma: true };
  }
  const uiName = typeof parsed.ui === 'string' ? parsed.ui : null;
  const uiFile = uiName ? find(uiName, /\.html?$/) : undefined;
  if (uiName && !uiFile) throw new Error(`The window's HTML (${uiName}) was not among the files chosen.`);
  return { bundle: makeBundle(parsed, code, uiFile ? await uiFile.read() : null), warnings: [], figma: false };
}
