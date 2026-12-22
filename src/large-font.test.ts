import { expect, it } from 'vitest';
import { buildTrueType, type OutlineCommand, type SubsetGlyph } from './core/text/sfnt';

it('writes a font with more bytes than a call takes arguments', () => {
  const glyphs = Array.from({ length: 6000 }, (_, i): SubsetGlyph => ({
    commands: [
      { command: 'moveTo', args: [0, 0] },
      ...Array.from({ length: 40 }, (_, k): OutlineCommand => ({ command: 'lineTo', args: [(k * 37 + i) % 900, (k * 53 + i * 7) % 900] })),
      { command: 'closePath', args: [] },
    ],
    advanceWidth: 1000,
  }));
  const font = buildTrueType({ familyName: 'Icons', unitsPerEm: 1000, ascent: 800, descent: -200, glyphs, cmap: new Map(glyphs.map((_, i) => [0xe000 + i, i])) });
  expect(font.length).toBeGreaterThan(500_000);
});
