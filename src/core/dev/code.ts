import { composeGridHead, gridChildCss, gridFrameCss, swiftGridHead } from './gridCode';
import { spreads } from '../layout/flow';
import { instanceOf, isInstance, propsOf, setOf } from '../components/instances';
import { slotCode } from '../components/slots';
import { isFrame, isGradient, isLayer, type CodeConnect, type CodePlatform, type Document, type FrameNode, type GradientPaint, type LayerNode, type NodeId, type Paint, type RGB, type TextNode, type TextRangeStyle, type Variable } from '../document/schema';
import { getChildIds } from '../scene/tree';
import { interactionCss } from './interactions';
import { swiftVideoLines, composeVideoLines, videoFiles, videoFillOf, videoObjectFit } from './mediaCode';
import { activeFeatures, featureSettingsCss, fontFeatureCss, isFeatureOn, tagNumber } from '../text/opentype';
import { paragraphDirection } from '../text/layout';
import { composeStyledText, swiftStyledText } from './rangeCode';
import { codeOptions, composeFont, composeLength, cssLength, iosNumber, outColor, withCodeOptions, type CodeOptions } from './options';

/**
 * Code for a layer, written from the layer itself: CSS, and the nearest
 * thing in SwiftUI and in Jetpack Compose. Where a property is bound to a
 * variable, the CSS names the variable and gives the value as the fallback.
 */

const round = (value: number, places = 2): number => {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
};
/** A box length in the CSS unit in force. */
const px = (value: number): string => cssLength(value, 'length');
/** A type length (font size, line height, letter spacing) in the CSS unit in force. */
const fpx = (value: number): string => cssLength(value, 'font');
const byte = (value: number): number => Math.round(Math.min(1, Math.max(0, value)) * 255);
const hex2 = (value: number): string => byte(value).toString(16).padStart(2, '0').toUpperCase();

/** A colour as CSS writes it: #RRGGBB, or rgba() when it is partly transparent. */
export function cssColor(color: RGB, opacity = 1): string {
  if (opacity >= 1) return `#${hex2(color.r)}${hex2(color.g)}${hex2(color.b)}`;
  return `rgba(${byte(color.r)}, ${byte(color.g)}, ${byte(color.b)}, ${round(opacity)})`;
}

/** The name of a variable as a CSS custom property: "Brand/Primary 500" is --brand-primary-500. */
export function cssVariableName(name: string): string {
  const cleaned = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return `--${cleaned || 'variable'}`;
}

/** A name in lower camel case: "Brand/Primary 500" is brandPrimary500. */
export function camelName(name: string): string {
  const words = name.trim().split(/[^A-Za-z0-9]+/).filter(Boolean);
  const joined = words.map((word, index) => (index === 0 ? word.charAt(0).toLowerCase() + word.slice(1) : word.charAt(0).toUpperCase() + word.slice(1))).join('');
  const safe = joined || 'variable';
  return /^[0-9]/.test(safe) ? `v${safe}` : safe;
}

/**
 * How code names a variable on a platform: its code syntax when it has one,
 * else a name made from its own (`var(--brand-500)`, `Color.brand500`,
 * `AppTheme.brand500`). The web name is a whole expression (`var(...)` is
 * added to a bare custom property name).
 */
export function variableCodeName(variable: Variable, platform: CodePlatform): string {
  const given = variable.codeSyntax?.[platform];
  if (platform === 'WEB') {
    if (!given) return `var(${cssVariableName(variable.name)})`;
    return given.startsWith('--') ? `var(${given})` : given;
  }
  if (given) return given;
  const camel = camelName(variable.name);
  return platform === 'iOS' ? (variable.type === 'COLOR' ? `Color.${camel}` : `Theme.${camel}`) : `AppTheme.${camel}`;
}

/** Whether a variable has a name of its own on a platform (not one made up from its name). */
export const hasCodeSyntax = (variable: Variable, platform: CodePlatform): boolean => Boolean(variable.codeSyntax?.[platform]);

function gradientCss(paint: GradientPaint, width: number, height: number): string {
  const stops = paint.stops.map((stop) => `${outColor(stop.color, stop.opacity * paint.opacity)} ${round(stop.position * 100)}%`).join(', ');
  if (paint.type === 'GRADIENT_LINEAR') {
    // The angle CSS counts from "to top", clockwise; the handles give the direction in the layer's own pixels.
    const angle = (Math.atan2((paint.to.y - paint.from.y) * height, (paint.to.x - paint.from.x) * width) * 180) / Math.PI + 90;
    return `linear-gradient(${round(((angle % 360) + 360) % 360, 1)}deg, ${stops})`;
  }
  const at = `${round(paint.from.x * 100)}% ${round(paint.from.y * 100)}%`;
  if (paint.type === 'GRADIENT_ANGULAR') return `conic-gradient(from ${round((Math.atan2(paint.to.y - paint.from.y, paint.to.x - paint.from.x) * 180) / Math.PI + 90, 1)}deg at ${at}, ${stops})`;
  // A diamond gradient has no CSS of its own; a radial one is the nearest.
  return `radial-gradient(ellipse at ${at}, ${stops})`;
}

function paintCss(paint: Paint, node: LayerNode, doc: Document): string {
  if (paint.type === 'SOLID') return outColor(paint.color, paint.opacity);
  if (paint.type === 'IMAGE') {
    // A video's background is its poster frame; the <video> element plays it.
    const name = paint.video ? videoFiles(doc, { ...paint, video: paint.video }).poster : (doc.assets[paint.imageHash]?.name ?? 'image');
    const size = paint.scaleMode === 'FIT' ? 'contain' : paint.scaleMode === 'TILE' ? 'auto' : 'cover';
    return `url("${name}") center / ${size} ${paint.scaleMode === 'TILE' ? 'repeat' : 'no-repeat'}`;
  }
  if (paint.type === 'PATTERN') {
    const source = doc.nodes[paint.sourceNodeId];
    return `url("${source?.name ?? 'pattern'}.png") 0 0 / auto repeat`;
  }
  // A shader has no CSS: export it as an image, or draw it with WebGL. The nearest CSS is a blend of its colours.
  if (paint.type === 'SHADER') return `linear-gradient(135deg, ${paint.colors.map((color) => outColor(color, paint.opacity)).join(', ')})`;
  return gradientCss(paint, node.width, node.height);
}

/** The variable a property of a layer is bound to, as `var(--name, fallback)`, or the value alone when it is not bound. */
function bound(doc: Document, node: LayerNode, key: string, value: string): string {
  const variable = doc.variables[node.boundVariables[key] ?? ''];
  if (!variable || !codeOptions().variables) return value;
  const named = variableCodeName(variable, 'WEB');
  // A var() takes the value as its fallback; any other expression the code syntax gives stands alone.
  return /^var\(--[^,()]+\)$/.test(named) ? `${named.slice(0, -1)}, ${value})` : named;
}

/** A property bound to a variable on iOS or Android: the variable's name there when it has a code syntax (or always, when `always`), else the value. */
function boundNative(doc: Document, node: LayerNode, key: string, platform: 'iOS' | 'ANDROID', value: string): string {
  const variable = doc.variables[node.boundVariables[key] ?? ''];
  if (!variable || !codeOptions().variables || !hasCodeSyntax(variable, platform)) return value;
  return variableCodeName(variable, platform);
}

const visiblePaints = (paints: readonly Paint[]): Paint[] => paints.filter((paint) => paint.visible && paint.opacity > 0);

/** The CSS of a layer, one declaration a line, in the units and colour format of `options` (or those in force). */
export function cssFor(doc: Document, id: NodeId, options?: Partial<CodeOptions>): string {
  return withCodeOptions(options, () => cssOf(doc, id));
}

function cssOf(doc: Document, id: NodeId): string {
  const node = doc.nodes[id];
  if (!isLayer(node)) return '';
  const out: string[] = [];
  const add = (property: string, value: string): void => {
    out.push(`${property}: ${value};`);
  };
  const parent = doc.nodes[node.parentId];
  const inLayout = isFrame(parent) && parent.layoutMode !== 'NONE' && node.layoutPositioning !== 'ABSOLUTE';

  // Where it is and how big.
  if (isFrame(parent) && !inLayout) {
    add('position', 'absolute');
    add('left', px(node.x));
    add('top', px(node.y));
  }
  const fills = (axis: 'layoutSizingHorizontal' | 'layoutSizingVertical'): boolean => inLayout && node[axis] === 'FILL';
  const hugs = (axis: 'layoutSizingHorizontal' | 'layoutSizingVertical'): boolean => node[axis] === 'HUG';
  if (node.type !== 'LINE' || node.width > 0) {
    if (fills('layoutSizingHorizontal') && isFrame(parent) && parent.layoutMode === 'GRID') {
      // Placed by gridChildCss as a stretch.
    } else if (fills('layoutSizingHorizontal')) add(isFrame(parent) && parent.layoutMode === 'HORIZONTAL' ? 'flex' : 'align-self', isFrame(parent) && parent.layoutMode === 'HORIZONTAL' ? '1 0 0' : 'stretch');
    else add('width', hugs('layoutSizingHorizontal') ? 'fit-content' : bound(doc, node, 'width', px(node.width)));
  }
  if (node.type !== 'LINE') {
    if (fills('layoutSizingVertical') && isFrame(parent) && parent.layoutMode === 'GRID') {
      // Placed by gridChildCss as a stretch.
    } else if (fills('layoutSizingVertical')) add(isFrame(parent) && parent.layoutMode === 'VERTICAL' ? 'flex' : 'align-self', isFrame(parent) && parent.layoutMode === 'VERTICAL' ? '1 0 0' : 'stretch');
    else add('height', hugs('layoutSizingVertical') ? 'fit-content' : bound(doc, node, 'height', px(node.height)));
  }
  for (const [limit, property] of [['minWidth', 'min-width'], ['maxWidth', 'max-width'], ['minHeight', 'min-height'], ['maxHeight', 'max-height']] as const) {
    const value = node[limit];
    if (value !== null) add(property, px(value));
  }
  if (inLayout && isFrame(parent) && parent.layoutMode === 'GRID') for (const [property, value] of gridChildCss(doc, node)) add(property, value);
  if (node.rotation !== 0) add('transform', `rotate(${round(node.rotation)}deg)`);
  if (node.opacity < 1) add('opacity', bound(doc, node, 'opacity', String(round(node.opacity))));
  if (!node.visible) add('display', 'none');

  // Auto Layout is flexbox; a grid is CSS grid (its padding below is shared).
  if (isFrame(node) && node.layoutMode === 'GRID') for (const [property, value] of gridFrameCss(node)) add(property, value);
  if (isFrame(node) && node.layoutMode !== 'NONE' && node.layoutMode !== 'GRID') {
    add('display', 'flex');
    add('flex-direction', `${node.layoutMode === 'HORIZONTAL' ? 'row' : 'column'}${node.itemsReversed ? '-reverse' : ''}`);
    if (node.layoutWrap === 'WRAP') add('flex-wrap', 'wrap');
    const justify = { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', SPACE_BETWEEN: 'space-between', SPACE_EVENLY: 'space-evenly', SPACE_AROUND: 'space-around' }[node.primaryAxisAlignItems];
    const align = { MIN: 'flex-start', CENTER: 'center', MAX: 'flex-end', STRETCH: 'stretch', BASELINE: node.layoutMode === 'HORIZONTAL' ? 'baseline' : 'flex-start' }[node.counterAxisAlignItems];
    add('justify-content', justify);
    add('align-items', align);
    if (node.strokesIncludedInLayout && node.strokes.length > 0) add('box-sizing', 'border-box');
    if (node.layoutWrap === 'WRAP' && node.counterAxisAlignContent !== 'AUTO') add('align-content', node.counterAxisAlignContent.toLowerCase().replace('_', '-'));
    if (!spreads(node.primaryAxisAlignItems) && node.itemSpacing !== 0) {
      const gap = bound(doc, node, 'itemSpacing', px(node.itemSpacing));
      add('gap', node.layoutWrap === 'WRAP' && node.counterAxisSpacing !== node.itemSpacing ? (node.layoutMode === 'HORIZONTAL' ? `${px(node.counterAxisSpacing)} ${gap}` : `${gap} ${px(node.counterAxisSpacing)}`) : gap);
    }
    const sides = [bound(doc, node, 'paddingTop', px(node.paddingTop)), bound(doc, node, 'paddingRight', px(node.paddingRight)), bound(doc, node, 'paddingBottom', px(node.paddingBottom)), bound(doc, node, 'paddingLeft', px(node.paddingLeft))];
    if (sides.some((side) => side !== '0')) {
      const [top, right, bottom, left] = sides as [string, string, string, string];
      add('padding', top === right && right === bottom && bottom === left ? top : top === bottom && left === right ? `${top} ${right}` : `${top} ${right} ${bottom} ${left}`);
    }
  }
  if (isFrame(node) && node.layoutMode === 'GRID' && (node.paddingTop || node.paddingRight || node.paddingBottom || node.paddingLeft)) add('padding', `${px(node.paddingTop)} ${px(node.paddingRight)} ${px(node.paddingBottom)} ${px(node.paddingLeft)}`);
  if (isFrame(node) && node.clipsContent && getChildIds(doc, id).length > 0) add('overflow', node.overflow === 'NONE' ? 'hidden' : node.overflow === 'HORIZONTAL' ? 'auto hidden' : node.overflow === 'VERTICAL' ? 'hidden auto' : 'auto');

  // What it looks like.
  const paints = visiblePaints(node.fills);
  if (node.type === 'TEXT') {
    const first = paints[0];
    if (first?.type === 'SOLID') add('color', bound(doc, node, 'fills.0', outColor(first.color, first.opacity)));
    else if (first && first.type !== 'IMAGE') {
      add('background', paintCss(first, node, doc));
      add('-webkit-background-clip', 'text');
      add('color', 'transparent');
    }
    add('font-family', bound(doc, node, 'fontFamily', /^[A-Za-z0-9-]+$/.test(node.fontFamily) ? node.fontFamily : `"${node.fontFamily}"`));
    add('font-size', bound(doc, node, 'fontSize', fpx(node.fontSize)));
    add('font-weight', bound(doc, node, 'fontWeight', String(node.fontWeight)));
    if (node.italic) add('font-style', 'italic');
    add('line-height', node.lineHeight === null ? 'normal' : bound(doc, node, 'lineHeight', fpx(node.lineHeight)));
    if (node.letterSpacing !== 0) add('letter-spacing', bound(doc, node, 'letterSpacing', fpx(node.letterSpacing)));
    // Evora's alignment is by side; CSS starts right-to-left text at the right unless it is told.
    const rtl = paragraphDirection(node.characters, node.direction) === 'rtl';
    if (rtl) add('direction', 'rtl');
    if (node.textAlign !== 'LEFT' || rtl) add('text-align', { CENTER: 'center', RIGHT: 'right', JUSTIFIED: 'justify', LEFT: 'left' }[node.textAlign]);
    if (node.textDecoration !== 'NONE') add('text-decoration', node.textDecoration === 'UNDERLINE' ? 'underline' : 'line-through');
    if (node.textCase !== 'ORIGINAL') add('text-transform', { UPPER: 'uppercase', LOWER: 'lowercase', TITLE: 'capitalize', ORIGINAL: 'none' }[node.textCase]);
    // OpenType features and variable axes.
    for (const [property, value] of fontFeatureCss(node.fontFeatures, node.fontVariations)) add(property, value);
    // Truncation: one line is text-overflow; more is a line clamp. CSS cannot cut in the middle, so that is cut at the end.
    const truncating = (node.textTruncation ?? 'DISABLED') !== 'DISABLED';
    if (node.maxLines === 1 && truncating) {
      add('white-space', 'nowrap');
      add('overflow', 'hidden');
      add('text-overflow', 'ellipsis');
    } else if (node.maxLines) {
      add('display', '-webkit-box');
      add('-webkit-box-orient', 'vertical');
      add('-webkit-line-clamp', String(node.maxLines));
      add('overflow', 'hidden');
    } else if (truncating) {
      add('overflow', 'hidden');
      add('text-overflow', 'ellipsis');
    }
  } else if (node.type !== 'LINE' && node.type !== 'GROUP' && paints.length > 0) {
    // CSS paints the first background on top; the document paints the last fill on top.
    const layers = [...paints].reverse().map((paint, index) => {
      const key = `fills.${node.fills.indexOf(paint)}`;
      const css = paintCss(paint, node, doc);
      // Only the bottom layer of a CSS background may be a plain colour.
      if (paint.type === 'SOLID' && index < paints.length - 1) return `linear-gradient(${css}, ${css})`;
      return paint.type === 'SOLID' ? bound(doc, node, key, css) : css;
    });
    add('background', layers.join(', '));
    // Each paint's own blend mode, in the same order as the backgrounds (top first).
    if (paints.some((paint) => paint.blendMode && paint.blendMode !== 'NORMAL')) add('background-blend-mode', [...paints].reverse().map((paint) => (paint.blendMode ?? 'NORMAL') === 'NORMAL' ? 'normal' : (paint.blendMode as string).toLowerCase().replace(/_/g, '-')).join(', '));
  }
  if ((node.type === 'FRAME' || node.type === 'RECTANGLE') && (node.cornerRadii || node.cornerRadius > 0)) {
    const radii = node.cornerRadii;
    add('border-radius', radii ? radii.map(px).join(' ') : bound(doc, node, 'cornerRadius', px(node.cornerRadius)));
  }
  if (node.type === 'ELLIPSE') add('border-radius', '50%');
  const strokes = visiblePaints(node.strokes);
  const stroke = strokes[strokes.length - 1];
  if (stroke && node.strokeWeight > 0 && node.type !== 'TEXT') {
    const colour = stroke.type === 'SOLID' ? bound(doc, node, `strokes.${node.strokes.indexOf(stroke)}`, outColor(stroke.color, stroke.opacity)) : isGradient(stroke) ? outColor((stroke.stops[0] as GradientPaint['stops'][number]).color) : stroke.type === 'SHADER' ? outColor(stroke.colors[0] ?? { r: 0, g: 0, b: 0 }) : 'currentColor';
    const style = node.dashPattern.length === 0 ? 'solid' : node.dashPattern[0] === 0 && node.dashPattern.length === 2 ? 'dotted' : 'dashed';
    const weight = bound(doc, node, 'strokeWeight', px(node.strokeWeight));
    if (node.type === 'LINE') add('border-top', `${weight} ${style} ${colour}`);
    else if (node.strokeAlign === 'OUTSIDE') add('outline', `${weight} ${style} ${colour}`);
    else add('border', `${weight} ${style} ${colour}`);
    if (node.strokeAlign === 'INSIDE' && node.type !== 'LINE') add('box-sizing', 'border-box');
  }
  const shadows: string[] = [];
  const filters: string[] = [];
  for (const effect of node.effects) {
    if (!effect.visible) continue;
    if (effect.type === 'DROP_SHADOW' || effect.type === 'INNER_SHADOW') {
      // A shadow of text has no spread and cannot be inside the letters.
      if (node.type === 'TEXT') shadows.push(`${px(effect.offsetX)} ${px(effect.offsetY)} ${px(effect.blur)} ${outColor(effect.color, effect.opacity)}`);
      else shadows.push(`${effect.type === 'INNER_SHADOW' ? 'inset ' : ''}${px(effect.offsetX)} ${px(effect.offsetY)} ${px(effect.blur)} ${px(effect.spread)} ${outColor(effect.color, effect.opacity)}`);
    } else if (effect.type === 'LAYER_BLUR') {
      // CSS has no progressive blur: the nearest is the stronger end, with a note.
      if (effect.blurType === 'PROGRESSIVE') add('/* progressive blur */ filter', `blur(${px(Math.max(effect.radius, effect.startRadius))})`);
      else filters.push(`blur(${px(effect.radius)})`);
    } else if (effect.type === 'BACKGROUND_BLUR') {
      if (effect.blurType === 'PROGRESSIVE') {
        // A blur behind that fades out along a mask is how the web draws a progressive background blur.
        const angle = Math.round((Math.atan2(effect.endOffset.y - effect.startOffset.y, effect.endOffset.x - effect.startOffset.x) * 180) / Math.PI + 90);
        add('backdrop-filter', `blur(${px(Math.max(effect.radius, effect.startRadius))})`);
        add('mask-image', `linear-gradient(${angle}deg, ${effect.startRadius > effect.radius ? '#000, transparent' : 'transparent, #000'})`);
      } else add('backdrop-filter', `blur(${px(effect.radius)})`);
    } else if (effect.type === 'GLASS') {
      // The web has no refraction; frost and a highlight on the edge come closest.
      add('backdrop-filter', `blur(${px(effect.radius)}) saturate(1.4)`);
      shadows.push(`inset 0 1px 0 rgba(255, 255, 255, ${Math.round(effect.lightIntensity * 60) / 100})`);
    } else if (effect.type === 'NOISE' || effect.type === 'TEXTURE') {
      add(`/* ${effect.type === 'NOISE' ? 'noise' : 'texture'} */ background-image`, 'url("noise.png")');
    }
  }
  if (shadows.length > 0) add(node.type === 'TEXT' ? 'text-shadow' : 'box-shadow', shadows.join(', '));
  for (const line of interactionCss(node)) out.push(line);
  if (filters.length > 0) add('filter', filters.join(' '));
  if (node.blendMode !== 'NORMAL') add('mix-blend-mode', node.blendMode.toLowerCase().replace(/_/g, '-'));
  const video = videoFillOf(node);
  if (video) add('object-fit', videoObjectFit(video));
  return out.join('\n');
}

/** A font family as CSS writes it: bare when it is one plain word, quoted otherwise. */
const cssFamily = (family: string): string => (/^[A-Za-z0-9-]+$/.test(family) ? family : `"${family.replace(/"/g, '\\"')}"`);

const DECORATION_STYLE_CSS = { SOLID: 'solid', DOTTED: 'dotted', DASHED: 'dashed', WAVY: 'wavy', DOUBLE: 'double' } as const;

/**
 * The CSS of a stretch of a text layer styled differently from the rest:
 * only what the stretch changes, for a `<span>` inside the text's element
 * (whose own CSS has the rest). Empty when the stretch changes nothing CSS
 * can say. A link is not CSS: the caller makes it an `<a>`.
 */
export function rangeCssFor(node: TextNode, range: TextRangeStyle, options?: Partial<CodeOptions>, doc?: Document): string[] {
  return withCodeOptions(options, () => {
    const out: string[] = [];
    const add = (property: string, value: string): void => {
      out.push(`${property}: ${value};`);
    };
    // A key bound to a variable (with the document given) is written as the variable, and written even where it equals the layer's.
    const bound = range.boundVariables ?? {};
    const v = (key: string, value: string): string => {
      const variable = doc?.variables[bound[key] ?? ''];
      if (!variable || !codeOptions().variables) return value;
      const named = variableCodeName(variable, 'WEB');
      return /^var\(--[^,()]+\)$/.test(named) ? `${named.slice(0, -1)}, ${value})` : named;
    };
    const differs = (key: keyof TextRangeStyle & keyof TextNode): boolean => range[key] !== undefined && (range[key] !== node[key] || (doc !== undefined && bound[key] !== undefined));
    if (range.color) add('color', v('color', outColor(range.color)));
    if (differs('fontFamily')) add('font-family', v('fontFamily', cssFamily(range.fontFamily as string)));
    if (differs('fontSize')) add('font-size', v('fontSize', fpx(range.fontSize as number)));
    if (differs('fontWeight')) add('font-weight', v('fontWeight', String(range.fontWeight)));
    if (range.italic !== undefined && range.italic !== node.italic) add('font-style', range.italic ? 'italic' : 'normal');
    if (range.lineHeightPercent !== undefined) add('line-height', `${round(range.lineHeightPercent)}%`);
    else if (differs('lineHeight')) add('line-height', v('lineHeight', fpx(range.lineHeight as number)));
    if (range.letterSpacingPercent !== undefined) add('letter-spacing', `${round(range.letterSpacingPercent / 100, 4)}em`);
    else if (differs('letterSpacing')) add('letter-spacing', v('letterSpacing', fpx(range.letterSpacing as number)));
    if (range.textDecoration !== undefined && range.textDecoration !== node.textDecoration) add('text-decoration', range.textDecoration === 'UNDERLINE' ? 'underline' : range.textDecoration === 'STRIKETHROUGH' ? 'line-through' : 'none');
    if (range.textDecorationStyle) add('text-decoration-style', DECORATION_STYLE_CSS[range.textDecorationStyle]);
    if (range.textDecorationColor) add('text-decoration-color', outColor(range.textDecorationColor));
    if (range.textDecorationThickness !== undefined) add('text-decoration-thickness', px(range.textDecorationThickness));
    if (range.textDecorationOffset !== undefined) add('text-underline-offset', px(range.textDecorationOffset));
    if (range.textDecorationSkipInk === false) add('text-decoration-skip-ink', 'none');
    const features = Object.entries(range.fontFeatures ?? {});
    if (features.length > 0) add('font-feature-settings', features.map(([tag, value]) => `"${tag}" ${value}`).join(', '));
    const axes = Object.entries(range.fontVariations ?? {});
    if (axes.length > 0) add('font-variation-settings', axes.map(([tag, value]) => `"${tag}" ${round(value)}`).join(', '));
    return out;
  });
}

export const swiftColor = (color: RGB, opacity = 1): string => `Color(red: ${round(color.r, 3)}, green: ${round(color.g, 3)}, blue: ${round(color.b, 3)}${opacity < 1 ? `, opacity: ${round(opacity)}` : ''})`;
export const swiftString = (text: string): string => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n')}"`;
const SWIFT_WEIGHTS: Record<number, string> = { 100: 'ultraLight', 200: 'thin', 300: 'light', 400: 'regular', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'heavy', 900: 'black' };

/** A layer as SwiftUI would make it: the view it is nearest to, with modifiers for its size and look. */
export function swiftFor(doc: Document, id: NodeId, options?: Partial<CodeOptions>): string {
  return withCodeOptions(options, () => swiftOf(doc, id));
}

/**
 * SwiftUI's font line for a text: `.monospacedDigit()` and the small-caps
 * modifiers where SwiftUI has them; other features and variable axes through
 * a UIFont built from a font descriptor with Core Text's OpenType keys.
 */
function swiftFontLines(family: string, size: number, features: Record<string, number> | undefined, variations: Record<string, number> | undefined): string[] {
  const active = { ...activeFeatures(features) };
  const modifiers: string[] = [];
  const take = (tag: string): boolean => {
    if (active[tag] !== 1) return false;
    delete active[tag];
    return true;
  };
  if (take('tnum')) modifiers.push('.monospacedDigit()');
  if (isFeatureOn(active, 'smcp') && isFeatureOn(active, 'c2sc') && take('smcp') && take('c2sc')) modifiers.push('.smallCaps()');
  else if (take('smcp')) modifiers.push('.lowercaseSmallCaps()');
  else if (take('c2sc')) modifiers.push('.uppercaseSmallCaps()');
  const rest = Object.keys(active).sort();
  const axes = Object.keys(variations ?? {}).sort();
  if (rest.length === 0 && axes.length === 0) return [`    .font(.custom(${swiftString(family)}, size: ${iosNumber(size)})${modifiers.join('')})`];
  const attributes: string[] = [`.family: ${swiftString(family)}`];
  if (rest.length > 0) {
    attributes.push(`.featureSettings: [${rest.map((tag) => `[UIFontDescriptor.FeatureKey(rawValue: kCTFontOpenTypeFeatureTag as String): "${tag}", UIFontDescriptor.FeatureKey(rawValue: kCTFontOpenTypeFeatureValue as String): ${active[tag]}]`).join(', ')}]`);
  }
  if (axes.length > 0) {
    // Core Text keys axes by the tag as a number.
    attributes.push(`UIFontDescriptor.AttributeName(rawValue: kCTFontVariationAttribute as String): [${axes.map((tag) => `${tagNumber(tag)}: ${round((variations as Record<string, number>)[tag] as number, 3)}`).join(', ')}]`);
  }
  return [
    `    // OpenType ${[rest.length > 0 ? `features ${rest.join(', ')}` : '', axes.length > 0 ? `axes ${axes.map((tag) => `${tag} ${round((variations as Record<string, number>)[tag] as number, 3)}`).join(', ')}` : ''].filter(Boolean).join('; ')}`,
    `    .font(Font(UIFont(descriptor: UIFontDescriptor(fontAttributes: [${attributes.join(', ')}]), size: ${iosNumber(size)}))${modifiers.join('')})`,
  ];
}

function swiftOf(doc: Document, id: NodeId): string {
  const node = doc.nodes[id];
  if (!isLayer(node)) return '';
  const lines: string[] = [];
  const fill = visiblePaints(node.fills)[0];
  const colour = fill?.type === 'SOLID' ? boundNative(doc, node, `fills.${node.fills.indexOf(fill)}`, 'iOS', swiftColor(fill.color, fill.opacity)) : fill && isGradient(fill) ? `LinearGradient(colors: [${fill.stops.map((stop) => swiftColor(stop.color, stop.opacity)).join(', ')}], startPoint: UnitPoint(x: ${round(fill.from.x)}, y: ${round(fill.from.y)}), endPoint: UnitPoint(x: ${round(fill.to.x)}, y: ${round(fill.to.y)}))` : null;
  const radius = (node.type === 'FRAME' || node.type === 'RECTANGLE') && !node.cornerRadii ? node.cornerRadius : 0;
  const shape = node.type === 'ELLIPSE' ? 'Ellipse()' : radius > 0 ? `RoundedRectangle(cornerRadius: ${iosNumber(radius)})` : 'Rectangle()';
  if (node.type === 'TEXT') {
    // Parts styled differently: an AttributedString (rangeCode.ts).
    lines.push(...(swiftStyledText(node) ?? [`Text(${swiftString(node.characters)})`]));
    lines.push(...swiftFontLines(node.fontFamily, node.fontSize, node.fontFeatures, node.fontVariations));
    if (node.fontWeight !== 400) lines.push(`    .fontWeight(.${SWIFT_WEIGHTS[node.fontWeight] ?? 'regular'})`);
    if (node.italic) lines.push('    .italic()');
    if (colour) lines.push(`    .foregroundStyle(${colour})`);
    if (node.letterSpacing !== 0) lines.push(`    .kerning(${iosNumber(node.letterSpacing)})`);
    if (node.lineHeight !== null) lines.push(`    .lineSpacing(${iosNumber(Math.max(0, node.lineHeight - node.fontSize * 1.2))})`);
    if (node.textAlign !== 'LEFT') lines.push(`    .multilineTextAlignment(.${node.textAlign === 'CENTER' ? 'center' : node.textAlign === 'RIGHT' ? 'trailing' : 'leading'})`);
    if (node.textDecoration === 'UNDERLINE') lines.push('    .underline()');
    if (node.textDecoration === 'STRIKETHROUGH') lines.push('    .strikethrough()');
  } else if (isFrame(node) && getChildIds(doc, id).length > 0) {
    const children = getChildIds(doc, id).map((childId) => doc.nodes[childId]?.name ?? '');
    const stack = node.layoutMode === 'GRID' ? swiftGridHead(node) : node.layoutMode === 'HORIZONTAL' ? `HStack(spacing: ${iosNumber(node.itemSpacing)})` : node.layoutMode === 'VERTICAL' ? `VStack(spacing: ${iosNumber(node.itemSpacing)})` : 'ZStack(alignment: .topLeading)';
    lines.push(`${stack} {`);
    for (const child of children) lines.push(`    // ${child}`);
    lines.push('}');
    if (node.layoutMode !== 'NONE' && (node.paddingTop || node.paddingLeft || node.paddingBottom || node.paddingRight)) {
      lines.push(`    .padding(EdgeInsets(top: ${iosNumber(node.paddingTop)}, leading: ${iosNumber(node.paddingLeft)}, bottom: ${iosNumber(node.paddingBottom)}, trailing: ${iosNumber(node.paddingRight)}))`);
    }
    if (colour) lines.push(`    .background(${colour})`);
    if (radius > 0) lines.push(`    .clipShape(${shape})`);
    else if (node.clipsContent) lines.push('    .clipped()');
  } else if (videoFillOf(node)) {
    const video = swiftVideoLines(doc, videoFillOf(node) as NonNullable<ReturnType<typeof videoFillOf>>);
    lines.push(...video.head, ...video.modifiers.map((line) => `    ${line}`));
  } else {
    lines.push(shape);
    if (colour) lines.push(`    .fill(${colour})`);
  }
  const stroke = visiblePaints(node.strokes)[0];
  if (stroke?.type === 'SOLID' && node.strokeWeight > 0 && node.type !== 'TEXT') lines.push(`    .overlay(${shape}.stroke(${swiftColor(stroke.color, stroke.opacity)}, lineWidth: ${iosNumber(node.strokeWeight)}))`);
  if (node.type !== 'TEXT' || node.layoutSizingHorizontal === 'FIXED') lines.push(`    .frame(width: ${iosNumber(node.width)}, height: ${iosNumber(node.height)})`);
  if (videoFillOf(node)) lines.push(`    .${shape === 'Rectangle()' ? 'clipped()' : `clipShape(${shape})`}`);
  for (const effect of node.effects) {
    if (!effect.visible) continue;
    if (effect.type === 'DROP_SHADOW') lines.push(`    .shadow(color: ${swiftColor(effect.color, effect.opacity)}, radius: ${iosNumber(effect.blur / 2)}, x: ${iosNumber(effect.offsetX)}, y: ${iosNumber(effect.offsetY)})`);
    else if (effect.type === 'LAYER_BLUR') lines.push(`    .blur(radius: ${iosNumber(effect.radius)})`);
  }
  if (node.opacity < 1) lines.push(`    .opacity(${round(node.opacity)})`);
  if (node.rotation !== 0) lines.push(`    .rotationEffect(.degrees(${round(node.rotation)}))`);
  return lines.join('\n');
}

export const composeColor = (color: RGB, opacity = 1): string => `Color(0x${hex2(opacity)}${hex2(color.r)}${hex2(color.g)}${hex2(color.b)})`;
export const kotlinString = (text: string): string => `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\$/g, '\\$').replace(/\n/g, '\\n')}"`;
const dp = (value: number): string => composeLength(value);
const sp = (value: number): string => composeFont(value);

/** A layer as Jetpack Compose would make it. */
export function composeFor(doc: Document, id: NodeId, options?: Partial<CodeOptions>): string {
  return withCodeOptions(options, () => composeOf(doc, id));
}

function composeOf(doc: Document, id: NodeId): string {
  const node = doc.nodes[id];
  if (!isLayer(node)) return '';
  const fill = visiblePaints(node.fills)[0];
  const brush = fill?.type === 'SOLID' ? boundNative(doc, node, `fills.${node.fills.indexOf(fill)}`, 'ANDROID', composeColor(fill.color, fill.opacity)) : fill && isGradient(fill) ? `Brush.linearGradient(listOf(${fill.stops.map((stop) => composeColor(stop.color, stop.opacity)).join(', ')}))` : null;
  const radius = (node.type === 'FRAME' || node.type === 'RECTANGLE') && !node.cornerRadii ? node.cornerRadius : 0;
  const shape = node.type === 'ELLIPSE' ? 'CircleShape' : radius > 0 ? `RoundedCornerShape(${dp(radius)})` : 'RectangleShape';
  if (node.type === 'TEXT') {
    // Parts styled differently: buildAnnotatedString (rangeCode.ts).
    const lines = [`Text(`, ...(composeStyledText(node) ?? [`    text = ${kotlinString(node.characters)},`])];
    if (fill?.type === 'SOLID') lines.push(`    color = ${boundNative(doc, node, `fills.${node.fills.indexOf(fill)}`, 'ANDROID', composeColor(fill.color, fill.opacity))},`);
    lines.push(`    fontSize = ${sp(node.fontSize)},`, `    fontWeight = FontWeight.W${node.fontWeight},`);
    if (node.italic) lines.push('    fontStyle = FontStyle.Italic,');
    const axes = Object.keys(node.fontVariations ?? {}).sort();
    const variation = axes.length > 0 ? `, variationSettings = FontVariation.Settings(${axes.map((tag) => `FontVariation.Setting("${tag}", ${round((node.fontVariations as Record<string, number>)[tag] as number, 3)}f)`).join(', ')})` : '';
    lines.push(`    fontFamily = FontFamily(Font(R.font.${node.fontFamily.toLowerCase().replace(/[^a-z0-9]+/g, '_')}${variation})),`);
    // Compose takes OpenType features in CSS's own syntax.
    const features = featureSettingsCss(node.fontFeatures);
    if (features) lines.push(`    style = LocalTextStyle.current.copy(fontFeatureSettings = ${kotlinString(features)}),`);
    if (node.lineHeight !== null) lines.push(`    lineHeight = ${sp(node.lineHeight)},`);
    if (node.letterSpacing !== 0) lines.push(`    letterSpacing = ${sp(node.letterSpacing)},`);
    if (node.textAlign !== 'LEFT') lines.push(`    textAlign = TextAlign.${node.textAlign === 'CENTER' ? 'Center' : node.textAlign === 'RIGHT' ? 'End' : 'Justify'},`);
    if (node.textDecoration !== 'NONE') lines.push(`    textDecoration = TextDecoration.${node.textDecoration === 'UNDERLINE' ? 'Underline' : 'LineThrough'},`);
    if (node.opacity < 1) lines.push(`    modifier = Modifier.alpha(${round(node.opacity)}f),`);
    lines.push(')');
    return lines.join('\n');
  }
  const modifiers = [`.size(width = ${dp(node.width)}, height = ${dp(node.height)})`];
  for (const effect of node.effects) if (effect.visible && effect.type === 'DROP_SHADOW') modifiers.push(`.shadow(elevation = ${dp(effect.blur / 2)}, shape = ${shape})`);
  if (node.rotation !== 0) modifiers.push(`.rotate(${round(node.rotation)}f)`);
  if (node.opacity < 1) modifiers.push(`.alpha(${round(node.opacity)}f)`);
  if (brush) modifiers.push(`.background(${brush}, ${shape})`);
  const stroke = visiblePaints(node.strokes)[0];
  if (stroke?.type === 'SOLID' && node.strokeWeight > 0) modifiers.push(`.border(${dp(node.strokeWeight)}, ${composeColor(stroke.color, stroke.opacity)}, ${shape})`);
  if (isFrame(node) && node.clipsContent && radius > 0) modifiers.push(`.clip(${shape})`);
  if (isFrame(node) && node.layoutMode !== 'NONE' && (node.paddingTop || node.paddingLeft || node.paddingBottom || node.paddingRight)) {
    modifiers.push(`.padding(start = ${dp(node.paddingLeft)}, top = ${dp(node.paddingTop)}, end = ${dp(node.paddingRight)}, bottom = ${dp(node.paddingBottom)})`);
  }
  const modifier = `modifier = Modifier\n${modifiers.map((entry) => `        ${entry}`).join('\n')}`;
  if (isFrame(node) && getChildIds(doc, id).length > 0) {
    const children = getChildIds(doc, id).map((childId) => `    // ${doc.nodes[childId]?.name ?? ''}`);
    const align = { MIN: 'Start', CENTER: 'Center', MAX: 'End', SPACE_BETWEEN: 'SpaceBetween', SPACE_EVENLY: 'SpaceEvenly', SPACE_AROUND: 'SpaceAround' }[node.primaryAxisAlignItems];
    const spaced = spreads(node.primaryAxisAlignItems) ? `Arrangement.${align}` : node.itemSpacing !== 0 ? `Arrangement.spacedBy(${dp(node.itemSpacing)})` : `Arrangement.${align === 'Start' ? (node.layoutMode === 'VERTICAL' ? 'Top' : 'Start') : align === 'End' ? (node.layoutMode === 'VERTICAL' ? 'Bottom' : 'End') : 'Center'}`;
    const head = node.layoutMode === 'GRID' ? composeGridHead(node, modifier) : node.layoutMode === 'HORIZONTAL' ? `Row(\n    horizontalArrangement = ${spaced},\n    ${modifier},\n) {` : node.layoutMode === 'VERTICAL' ? `Column(\n    verticalArrangement = ${spaced},\n    ${modifier},\n) {` : `Box(\n    ${modifier},\n) {`;
    return [head, ...children, '}'].join('\n');
  }
  const video = videoFillOf(node);
  if (video) {
    const lines = ['modifier = Modifier', ...[...modifiers, `.clip(${shape})`].map((entry) => `    ${entry}`)];
    lines[lines.length - 1] += ',';
    return composeVideoLines(doc, video, lines).join('\n');
  }
  return `Box(\n    ${modifier},\n)`;
}

/**
 * How the component a layer is, or is an instance of, is used in code: the
 * snippet a designer or developer gave it, with each `{Name}` replaced by
 * the instance's value for the variant or component property of that name.
 * Null when the component has no such mapping.
 */
export function codeConnectFor(doc: Document, id: NodeId): { connect: CodeConnect; code: string } | null {
  const node = doc.nodes[id];
  if (!isLayer(node)) return null;
  const instance = isInstance(node) ? node : instanceOf(doc, id);
  const componentId = instance?.componentId ?? (isFrame(node) && node.kind !== 'FRAME' ? node.id : null);
  if (componentId === null) return null;
  const component = doc.nodes[componentId];
  if (!isFrame(component)) return null;
  // A variant without a mapping of its own uses its set's.
  const connect = component.codeConnect ?? setOf(doc, componentId)?.codeConnect ?? null;
  if (!connect) return null;
  const values: Record<string, string> = { ...component.variantProps };
  for (const prop of propsOf(doc, componentId)) {
    if (prop.type === 'SLOT') {
      // A slot gives the code of what it holds (slots.ts).
      if (instance) values[prop.name] = slotCode(doc, instance.id, prop.id, (layerId) => codeConnectFor(doc, layerId)?.code ?? null);
      continue;
    }
    const value = (instance as FrameNode | null)?.propValues[prop.id];
    if (value !== undefined) values[prop.name] = prop.type === 'INSTANCE_SWAP' ? (doc.nodes[String(value)]?.name ?? '') : String(value);
  }
  const code = connect.snippet.replace(/\{([^{}]+)\}/g, (whole, name: string) => values[name.trim()] ?? whole);
  // The line that brings the component in, written in pieces so that it is not read as a line of this file's own.
  const bringsIn = ['import', `{ ${connect.component} }`, 'from', `'${connect.source}';`].join(' ');
  return { connect, code: connect.source ? `${bringsIn}\n\n${code}` : code };
}
