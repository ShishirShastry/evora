import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { reactDesigns } from '../e2e/react-designs';
import { approximateMeasurer, bindVariable, createCollection, createVariable, exportReact, type ReactExport, type ReactStyling } from './core';

const { doc, ids } = reactDesigns(approximateMeasurer, { hash: 'f'.repeat(64), info: { mimeType: 'image/png', width: 120, height: 80, name: 'photo.png' } });
const make = (name: string, styling: ReactStyling = 'CSS'): ReactExport => exportReact(doc, ids[name] as string, { styling });
const file = (made: ReactExport, name: string): string => made.files.find((entry) => entry.path === name)?.text ?? '';

/** What the repository's own TypeScript says about the files, as strictly as a new project has it. */
function compiled(sets: Record<string, ReactExport>): string {
  const root = path.resolve('node_modules/.cache');
  mkdirSync(root, { recursive: true });
  const folder = mkdtempSync(path.join(root, 'react-export-'));
  try {
    for (const [name, made] of Object.entries(sets)) {
      mkdirSync(path.join(folder, name));
      for (const { path: at, text } of made.files) writeFileSync(path.join(folder, name, at), text);
    }
    writeFileSync(path.join(folder, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', lib: ['ES2022', 'DOM'], module: 'ESNext', moduleResolution: 'bundler', jsx: 'react-jsx', strict: true, noUnusedLocals: true, noUnusedParameters: true, verbatimModuleSyntax: true, isolatedModules: true, noEmit: true, types: [] }, include: ['.'] }));
    execFileSync(process.execPath, [path.resolve('node_modules/typescript/bin/tsc'), '-p', folder], { encoding: 'utf8', stdio: 'pipe' });
    return '';
  } catch (error) {
    return String((error as { stdout?: string }).stdout || error);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

describe('React export', () => {
  it('compiles, in CSS and in Tailwind', () => {
    const sets: Record<string, ReactExport> = {};
    for (const name of Object.keys(ids)) for (const styling of ['CSS', 'TAILWIND'] as const) sets[`${name}-${styling}`] = make(name, styling);
    expect(compiled(sets)).toBe('');
  }, 60_000);

  it('writes variants and component properties as typed props', () => {
    const button = file(make('button'), 'Button.tsx');
    for (const line of ["size?: 'Small' | 'Large';", 'disabled?: boolean;', 'label?: string;', 'hasIcon?: boolean;', 'Icon?: ComponentType<{ className?: string; style?: CSSProperties }>;', "size = 'Small'", 'disabled = false', "label = 'Button'", 'hasIcon = true', "if (size === 'Large' && !disabled) {", '{hasIcon && (', '>{label}</p>']) expect(button).toContain(line);
  });

  it('keeps the look of one variant out of the others', () => {
    const made = make('button');
    expect(file(made, 'Button.tsx')).toContain("'button button--large-false'");
    expect(file(made, 'Button.css')).not.toMatch(/^\.button \{/m);
  });

  it('writes nested instances as components of their own, with what they say', () => {
    const made = make('screen');
    expect(made.files.map((entry) => entry.path)).toEqual(expect.arrayContaining(['PlanScreen.tsx', 'PlanScreen.css', 'Button.tsx', 'Button.css', 'IconStar.tsx', 'IconDot.tsx', 'assets.d.ts']));
    const screen = file(made, 'PlanScreen.tsx');
    expect(screen).toContain("import { Button } from './Button';");
    expect(screen).toContain('size="Large"');
    expect(screen).toContain('Icon={IconDot}');
    expect(screen).toContain('hasIcon={false}');
    expect(screen).toContain("{'Every plan has all of the features, with <braces> {and} more than one line of text to wrap.'}");
    expect(made.notes).toEqual([]);
    expect(made.assets).toEqual([{ path: 'assets/photo.png', hash: 'f'.repeat(64) }]);
  });

  it('gives texts and layers changed without a property a prop, and writes out what goes further', () => {
    const made = make('list');
    const list = file(made, 'SettingsList.tsx');
    expect(file(made, 'SettingRow.tsx')).toMatch(/name\?: string;[^]*showBadge\?: boolean;|showBadge\?: boolean;[^]*name\?: string;/);
    expect(file(made, 'SettingRow.tsx')).toContain('trailing?: ReactNode;');
    expect(list).toContain("name={'Sounds & haptics'}");
    expect(list).toContain('showBadge={false}');
    expect(list).toContain('trailing={');
    expect(made.notes).toEqual(['“Setting row” is changed beyond the properties of its component, so it is written out where it is.']);
  });

  it('makes pictures of what a browser has no element for', () => {
    const made = make('poster');
    expect(made.drawings.map((drawing) => [drawing.path, drawing.kind])).toEqual([['assets/star.svg', 'SVG'], ['assets/pie.svg', 'SVG'], ['assets/round-photo.png', 'PNG']]);
  });

  it('has the animation of the frame, under the names its elements have', () => {
    for (const styling of ['CSS', 'TAILWIND'] as const) {
      const made = make('mover', styling);
      const css = file(made, 'Loader.css');
      expect(css).toContain('@keyframes');
      expect(css).toMatch(/\.loader__ball \{[^}]*animation/);
      expect(file(made, 'Loader.tsx')).toContain('loader__ball');
    }
  });

  it('lets no font name put rules of its own into the stylesheet', () => {
    const nodes = Object.fromEntries(Object.entries(doc.nodes).map(([id, node]) => [id, node.type === 'TEXT' ? { ...node, fontFamily: 'A"; } body { background: url(//evil.test) } x { y: "\n@import "//evil.test";' } : node]));
    for (const styling of ['CSS', 'TAILWIND'] as const) for (const { text } of exportReact({ ...doc, nodes } as typeof doc, ids.screen as string, { styling }).files) expect(text).not.toContain('evil');
  });

  it('gives what a variable decides its value too, for a project that does not have the variable', () => {
    const out = createCollection(doc, 'Colours');
    const made = createVariable(out.doc, out.id, 'COLOR', 'Brand');
    const bound = bindVariable(made?.doc as typeof doc, [ids.screen as string], 'fills', made?.id as string);
    const css = file(exportReact(bound, ids.screen as string), 'PlanScreen.css');
    expect(css).toMatch(/background: (?:var\(--[\w-]+, #[\dA-F]{6}\)|#[\dA-F]{6});/);
  });

  it('keeps names and texts from a file harmless', () => {
    const hostile = '*/ `${alert(1)}` </script> "\'\\ {x} ../../etc';
    const nodes = Object.fromEntries(Object.entries(doc.nodes).map(([id, node]) => [id, 'characters' in node ? { ...node, name: hostile, characters: hostile, styleRanges: [] } : node.type === 'PAGE' ? node : { ...node, name: `${hostile}${id}` }]));
    const sets: Record<string, ReactExport> = {};
    for (const [name, id] of Object.entries(ids)) sets[name] = exportReact({ ...doc, nodes } as typeof doc, id);
    for (const made of Object.values(sets)) for (const { path: at } of [...made.files, ...made.assets, ...made.drawings]) expect(at).toMatch(/^(?:assets\/[a-z\d-]+\.[a-z\d]+|[A-Za-z\d]+\.tsx|[A-Za-z\d]+\.css|assets\.d\.ts)$/);
    expect(compiled(sets)).toBe('');
  }, 60_000);
});
