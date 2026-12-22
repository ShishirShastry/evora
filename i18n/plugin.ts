import path from 'node:path';
import type { Plugin } from 'vite';
import { transformSource } from './transform.ts';

/**
 * Makes the English texts of the source look up their translations while the
 * app is built or served (see `transform.ts`). Tests run through it too, so
 * what they check is what is shipped.
 */
export function translateTexts(): Plugin {
  let root = process.cwd();
  return {
    name: 'evora-translate-texts',
    enforce: 'pre',
    configResolved(config) {
      root = config.root;
    },
    transform: {
      filter: { id: /\/src\/.*\.tsx?$/ },
      handler(source, id) {
        const file = path.relative(root, id).split(path.sep).join('/');
        if (!file.startsWith('src/')) return null;
        const runtime = path.posix.relative(path.posix.dirname(file), 'src/i18n');
        const { code } = transformSource(file, source, runtime.startsWith('.') ? runtime : `./${runtime}`);
        return code ? { code: code.toString(), map: code.generateMap({ source: id, hires: 'boundary' }) } : null;
      },
    },
  };
}
