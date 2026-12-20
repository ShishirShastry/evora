import { describe, expect, it } from 'vitest';
import { addLayer, composeFor, createDocument, getPages, styledRuns, swiftFor, type Document, type LayerPatch, type NodeId, type PageNode, type TextNode } from './core';
import { composeScreenFor, swiftScreenFor } from './core/dev/screen';

/** Per-range text styles in SwiftUI (AttributedString) and Compose (buildAnnotatedString) code (src/core/dev/rangeCode.ts). */

function textDoc(patch: Partial<TextNode>): { doc: Document; id: NodeId; frame: NodeId } {
  const doc = createDocument('Code');
  const pageId = (getPages(doc)[0] as PageNode).id;
  const frame = addLayer(doc, 'FRAME', pageId, { name: 'Screen', width: 300, height: 200 });
  const text = addLayer(frame.doc, 'TEXT', frame.id, { name: 'Copy', characters: 'Hello bold world "x" $y', fontFamily: 'Inter', fontSize: 16, fontWeight: 400, ...patch } as LayerPatch);
  return { doc: text.doc, id: text.id, frame: frame.id };
}

const ranges = [
  { start: 6, end: 10, fontWeight: 700, color: { r: 1, g: 0, b: 0 } },
  { start: 11, end: 16, italic: true, textDecoration: 'UNDERLINE' as const, hyperlink: 'https://example.com/a?b="c"' },
  { start: 17, end: 20, fontSize: 20, letterSpacing: 2, lineHeight: 30, fontFamily: 'Roboto Mono' },
  { start: 21, end: 23, fontWeight: 400 },
];

describe('styled runs', () => {
  it('cuts the text where its style changes, keeps only what differs from the layer, and joins neighbours alike', () => {
    const { doc, id } = textDoc({ styleRanges: ranges });
    const runs = styledRuns(doc.nodes[id] as TextNode);
    expect(runs.map((run) => run.text)).toEqual(['Hello ', 'bold', ' ', 'world', ' ', '"x"', ' $y']);
    expect(runs[1]!.style).toEqual({ fontWeight: 700, color: { r: 1, g: 0, b: 0 } });
    // The same weight as the layer's is no change.
    expect(runs[6]!.style).toEqual({});
  });
});

describe('SwiftUI', () => {
  it('writes an AttributedString part by part, with fonts, colours, decorations, kerning and links', () => {
    const { doc, id } = textDoc({ styleRanges: ranges });
    const code = swiftFor(doc, id);
    expect(code).toContain('Text({\n    var text = AttributedString()\n    text += AttributedString("Hello ")');
    expect(code).toContain('var part2 = AttributedString("bold")\n    part2.font = .custom("Inter", size: 16).weight(.bold)\n    part2.foregroundColor = Color(red: 1, green: 0, blue: 0)\n    text += part2');
    expect(code).toContain('part4.font = .custom("Inter", size: 16).italic()');
    expect(code).toContain('part4.underlineStyle = .single');
    expect(code).toContain('part4.link = URL(string: "https://example.com/a?b=\\"c\\"")');
    expect(code).toContain('part6.font = .custom("Roboto Mono", size: 20)');
    expect(code).toContain('part6.kern = 2');
    expect(code).toContain('// “"x"”: line height 30 (SwiftUI cannot set it for part of a text)');
    expect(code).toContain('    return text\n}())\n    .font(.custom("Inter", size: 16))');
  });

  it('writes a text styled all alike as before', () => {
    const { doc, id } = textDoc({});
    expect(swiftFor(doc, id).split('\n')[0]).toBe('Text("Hello bold world \\"x\\" $y")');
  });
});

describe('Jetpack Compose', () => {
  it('writes buildAnnotatedString with a SpanStyle a part, and links as LinkAnnotation.Url', () => {
    const { doc, id } = textDoc({ styleRanges: ranges });
    const code = composeFor(doc, id);
    expect(code).toContain('Text(\n    text = buildAnnotatedString {\n        append("Hello ")\n        withStyle(SpanStyle(color = Color(0xFFFF0000), fontWeight = FontWeight.W700)) {\n            append("bold")\n        }');
    expect(code).toContain('        withLink(LinkAnnotation.Url("https://example.com/a?b=\\"c\\"")) {\n            withStyle(SpanStyle(fontStyle = FontStyle.Italic, textDecoration = TextDecoration.Underline)) {\n                append("world")\n            }\n        }');
    expect(code).toContain('withStyle(SpanStyle(fontSize = 20.sp, fontFamily = FontFamily(Font(R.font.roboto_mono)), letterSpacing = 2.sp)) {');
    expect(code).toContain('append(" \\$y")');
    expect(code).toContain('    },\n    color = ');
  });

  it('writes a text styled all alike as before', () => {
    const { doc, id } = textDoc({});
    expect(composeFor(doc, id).split('\n')[1]).toBe('    text = "Hello bold world \\"x\\" \\$y",');
  });
});

describe('whole-frame code', () => {
  it('uses the parts in SwiftUI and Compose screens too', () => {
    const { doc, frame } = textDoc({ styleRanges: ranges });
    expect(swiftScreenFor(doc, frame)).toContain('AttributedString("bold")');
    expect(composeScreenFor(doc, frame)).toContain('buildAnnotatedString {');
  });
});
