// A Vite plugin: `import script from 'virtual:evora-react-sandbox'` gives, as
// text, one small script with React and what runs a component in a code
// layer's frame (src/ui/code/reactSandbox.ts). The frame has no network, so
// the script is written into it.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'vite';

const NAME = 'virtual:evora-react-sandbox';
// A made-up file here rather than a \0 name, so that test runners load it through Vite too.
const FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'react-sandbox.js').replace(/\\/g, '/');
const ENTRY = fileURLToPath(new URL('../src/ui/code/reactSandbox.ts', import.meta.url));

let made: Promise<string> | null = null;

async function script(): Promise<string> {
  const mode = process.env.NODE_ENV;
  try {
    const out = await build({
      configFile: false,
      logLevel: 'error',
      publicDir: false,
      mode: 'production',
      define: { 'process.env.NODE_ENV': '"production"' },
      build: { write: false, target: 'es2022', minify: true, lib: { entry: ENTRY, formats: ['iife'], name: 'evoraReactSandbox', fileName: 'sandbox' } },
    });
    const output = (Array.isArray(out) ? out : [out]).flatMap((entry) => ('output' in entry ? entry.output : []));
    const chunk = output.find((entry) => entry.type === 'chunk');
    if (!chunk || chunk.type !== 'chunk') throw new Error('The React sandbox was not built.');
    return chunk.code.trim();
  } finally {
    // The build sets it for itself.
    if (mode === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = mode;
  }
}

export function reactSandbox(): Plugin {
  return {
    name: 'evora-react-sandbox',
    enforce: 'pre',
    // The development server looks for packages without asking plugins to load files. Without this it
    // fails on this module, finds the packages one by one later, and reloads the page for each.
    config: () => ({ optimizeDeps: { exclude: [NAME] } }),
    resolveId: (source) => (source === NAME ? FILE : null),
    async load(id) {
      if (!id.replace(/\\/g, '/').endsWith('/scripts/react-sandbox.js')) return null;
      return `export default ${JSON.stringify(await (made ??= script()))};`;
    },
  };
}
