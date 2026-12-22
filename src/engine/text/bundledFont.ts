/**
 * The files of the font that ships with the application (Inter), for a
 * website that is to look the same where Inter is not installed: one file
 * for each weight, slant and script, of which a site takes those its text
 * needs.
 */

/** The characters each script's files cover: `unicode.json` of @fontsource/inter. */
const SCRIPTS: Record<string, string> = {
  'cyrillic-ext': 'U+0460-052F,U+1C80-1C8A,U+20B4,U+2DE0-2DFF,U+A640-A69F,U+FE2E-FE2F',
  cyrillic: 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116',
  'greek-ext': 'U+1F00-1FFF',
  greek: 'U+0370-0377,U+037A-037F,U+0384-038A,U+038C,U+038E-03A1,U+03A3-03FF',
  vietnamese: 'U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB',
  'latin-ext': 'U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF',
  latin: 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD',
};

/** Whether a CSS unicode-range has any of some characters. An unreadable range is taken to. */
export function rangeCovers(range: string | undefined, codes: Iterable<number>): boolean {
  if (!range) return true;
  const parts: [number, number][] = [];
  for (const part of range.split(',')) {
    const match = /^\s*U\+([0-9A-F?]{1,6})(?:-([0-9A-F]{1,6}))?\s*$/i.exec(part);
    if (!match) return true;
    const from = match[1] as string;
    parts.push([parseInt(from.replace(/\?/g, '0'), 16), parseInt(match[2] ?? from.replace(/\?/g, 'F'), 16)]);
  }
  for (const code of codes) if (parts.some(([from, to]) => code >= from && code <= to)) return true;
  return false;
}

function files(): Record<string, string> {
  try {
    return import.meta.glob('/node_modules/@fontsource/inter/files/inter-*.woff2', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
  } catch {
    // Outside Vite there is no list of the files.
    return {};
  }
}

/** Every file of Inter as a font face, still to be loaded: for a worker, which has no style sheet to say what there is. */
export function bundledFontFaces(): { script: string; face: FontFace }[] {
  const all = files();
  const out: { script: string; face: FontFace }[] = [];
  for (const path in all) {
    const match = /inter-([a-z-]+)-(\d+)-(normal|italic)\.woff2$/.exec(path);
    if (!match || !SCRIPTS[match[1] as string]) continue;
    const url = new URL(all[path] as string, self.location.href).href;
    out.push({ script: match[1] as string, face: new FontFace('Inter', `url(${JSON.stringify(url)})`, { weight: match[2], style: match[3], unicodeRange: SCRIPTS[match[1] as string] }) });
  }
  return out;
}

/** The files Inter needs for some characters in a weight and slant, scripts less used first. */
export async function bundledFontFiles(weight: number, italic: boolean, codes: ReadonlySet<number>): Promise<{ weight: number; unicodeRange: string; bytes: Uint8Array }[]> {
  const nearest = Math.min(900, Math.max(100, Math.round(weight / 100) * 100));
  const all = files();
  const out: { weight: number; unicodeRange: string; bytes: Uint8Array }[] = [];
  for (const [script, unicodeRange] of Object.entries(SCRIPTS)) {
    const url = all[`/node_modules/@fontsource/inter/files/inter-${script}-${nearest}-${italic ? 'italic' : 'normal'}.woff2`];
    if (!url || !rangeCovers(unicodeRange, codes)) continue;
    const response = await fetch(url).catch(() => null);
    if (response?.ok) out.push({ weight: nearest, unicodeRange, bytes: new Uint8Array(await response.arrayBuffer()) });
  }
  return out;
}
