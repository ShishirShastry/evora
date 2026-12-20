import { describe, expect, it } from 'vitest';
import { addLayer, createDocument, getPages, type Document, type NodeId, type TextNode } from './core';
import { composeFor, cssFor, swiftFor } from './core/dev/code';
import { fontFeatureCss, tagNumber } from './core/text/opentype';

/** Dev Mode code for OpenType features and variable axes. */

function textDoc(props: Partial<TextNode>): { doc: Document; id: NodeId } {
  const doc = createDocument('Dev');
  const pageId = (getPages(doc)[0] as { id: NodeId }).id;
  const out = addLayer(doc, 'TEXT', pageId, { characters: '1/2 Office', fontSize: 16, ...props } as never);
  return { doc: out.doc, id: out.id };
}

describe('CSS for OpenType features', () => {
  it('uses font-variant keywords where they say exactly what the features do', () => {
    expect(fontFeatureCss({ tnum: 1, lnum: 1, zero: 1, smcp: 1, c2sc: 1, sups: 1, dlig: 1 }, undefined)).toEqual([
      ['font-variant-ligatures', 'discretionary-ligatures'],
      ['font-variant-numeric', 'lining-nums tabular-nums slashed-zero'],
      ['font-variant-caps', 'all-small-caps'],
      ['font-variant-position', 'super'],
    ]);
    expect(fontFeatureCss({ liga: 0, clig: 0, calt: 0, kern: 0 }, undefined)).toEqual([
      ['font-variant-ligatures', 'no-common-ligatures no-contextual'],
      ['font-kerning', 'none'],
    ]);
  });

  it('writes the rest as font-feature-settings, and axes as font-variation-settings', () => {
    expect(fontFeatureCss({ ss01: 1, cv05: 2, liga: 0, salt: 3, frac: 1 }, { wght: 650, wdth: 87.5 })).toEqual([
      ['font-variant-numeric', 'diagonal-fractions'],
      ['font-feature-settings', '"cv05" 2, "liga" 0, "salt" 3, "ss01" 1'],
      ['font-variation-settings', '"wdth" 87.5, "wght" 650'],
    ]);
    // Features at their defaults write nothing.
    expect(fontFeatureCss({ liga: 1, kern: 1, ss02: 0 }, {})).toEqual([]);
    // Two numeric choices of one kind cannot both be a keyword.
    expect(fontFeatureCss({ tnum: 1, pnum: 1 }, undefined)).toEqual([['font-feature-settings', '"pnum" 1, "tnum" 1']]);
  });

  it('appear in Dev Mode CSS for a text layer', () => {
    const { doc, id } = textDoc({ fontFeatures: { tnum: 1, ss03: 1 }, fontVariations: { wght: 560 } });
    const css = cssFor(doc, id);
    expect(css).toContain('font-variant-numeric: tabular-nums;');
    expect(css).toContain('font-feature-settings: "ss03" 1;');
    expect(css).toContain('font-variation-settings: "wght" 560;');
    expect(cssFor(textDoc({}).doc, textDoc({}).id)).not.toMatch(/font-variant|font-feature|font-variation/);
  });
});

describe('SwiftUI and Compose for OpenType features', () => {
  it('SwiftUI uses its own modifiers where it has them, and a font descriptor for the rest', () => {
    const plain = textDoc({ fontFamily: 'Inter', fontFeatures: { tnum: 1, smcp: 1 } });
    expect(swiftFor(plain.doc, plain.id)).toContain('.font(.custom("Inter", size: 16).monospacedDigit().lowercaseSmallCaps())');
    const { doc, id } = textDoc({ fontFamily: 'Inter', fontFeatures: { ss01: 1, tnum: 1 }, fontVariations: { wght: 650 } });
    const swift = swiftFor(doc, id);
    expect(swift).toContain('// OpenType features ss01; axes wght 650');
    expect(swift).toContain('kCTFontOpenTypeFeatureTag as String): "ss01"');
    expect(swift).toContain(`kCTFontVariationAttribute as String): [${tagNumber('wght')}: 650]`);
    expect(swift).toContain('size: 16)).monospacedDigit())');
    expect(tagNumber('wght')).toBe(0x77676874);
  });

  it('Compose passes features in CSS syntax and axes as variation settings', () => {
    const { doc, id } = textDoc({ fontFamily: 'Inter', fontFeatures: { ss01: 1, tnum: 1 }, fontVariations: { wght: 650, opsz: 14 } });
    const compose = composeFor(doc, id);
    expect(compose).toContain('style = LocalTextStyle.current.copy(fontFeatureSettings = "\\"ss01\\" 1, \\"tnum\\" 1"),');
    expect(compose).toContain('Font(R.font.inter, variationSettings = FontVariation.Settings(FontVariation.Setting("opsz", 14f), FontVariation.Setting("wght", 650f)))');
    const none = textDoc({ fontFamily: 'Inter' });
    expect(composeFor(none.doc, none.id)).not.toMatch(/fontFeatureSettings|variationSettings/);
  });
});
