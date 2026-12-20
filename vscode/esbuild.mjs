// Bundles the extension (src/extension.ts, with the Evora code it uses from
// ../src/core) into dist/extension.js, as VS Code loads it: CommonJS for
// Node, with "vscode" left to VS Code.
//
//   node esbuild.mjs               a build with a source map
//   node esbuild.mjs --production  minified (what `vsce package` runs)
//   node esbuild.mjs --watch
import * as esbuild from 'esbuild';

const production = process.argv.includes('--production');
const watch = process.argv.includes('--watch');

const options = {
  entryPoints: ['src/extension.ts'],
  bundle: true,
  outfile: 'dist/extension.js',
  format: 'cjs',
  platform: 'node',
  target: 'node20',
  external: ['vscode'],
  sourcemap: !production,
  minify: production,
  logLevel: 'info',
  // ../src/core uses `fractional-indexing` from the root's packages.
  nodePaths: ['../node_modules'],
};

if (watch) {
  const context = await esbuild.context(options);
  await context.watch();
} else {
  await esbuild.build(options);
}
