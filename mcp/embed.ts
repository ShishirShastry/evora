// A Vite plugin: `import data from 'file?base64'` gives the file's bytes as
// base64 text, so evora-mcp.mjs carries them in itself (the PNG renderer's
// WebAssembly and the Inter fonts) and needs nothing else installed.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Plugin } from 'vite';

// A made-up file under this folder (not node_modules), so test runners load it through Vite too.
const MARK = '.embedded';
const PREFIX = path.join(path.dirname(fileURLToPath(import.meta.url)), MARK) + '/';

export function embedBase64(): Plugin {
  const require = createRequire(import.meta.url);
  return {
    name: 'evora-embed-base64',
    enforce: 'pre',
    resolveId(source, importer) {
      if (!source.endsWith('?base64')) return null;
      const bare = source.slice(0, -'?base64'.length);
      const file = bare.startsWith('.') && importer ? path.resolve(path.dirname(importer), bare) : require.resolve(bare);
      return PREFIX + Buffer.from(file).toString('base64url') + '.js';
    },
    load(id) {
      // Vite may hand the id back relative to the project (/mcp/.embedded/...).
      const at = id.indexOf(MARK);
      if (at < 0 || !id.endsWith('.js')) return null;
      const file = Buffer.from(id.slice(at + MARK.length + 1, -3), 'base64url').toString();
      return `export default ${JSON.stringify(readFileSync(file).toString('base64'))};`;
    },
  };
}
