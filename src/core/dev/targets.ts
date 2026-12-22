import { isFrame, isLayer, type Document, type FrameNode, type LayerNode, type NodeId, type Paint } from '../document/schema';
import { getChildIds } from '../scene/tree';
import { camelName, cssFor } from './code';
import { codeOptions, iosNumber, roundTo, withCodeOptions, xmlLength, type CodeOptions } from './options';
import { htmlFor, type ScreenCodeOptions } from './screen';

/**
 * More code targets, built in (Figma needs a plugin for each): Tailwind,
 * React (with Tailwind or with CSS), Vue, UIKit, Android XML and Flutter.
 * The web ones are written from the same tree and CSS as the HTML of a
 * whole frame (`htmlFor`), so every target agrees with the CSS panel.
 */

const visible = (paints: readonly Paint[]): Paint[] => paints.filter((paint) => paint.visible && paint.opacity > 0);
const shown = (doc: Document, id: NodeId): LayerNode[] =>
  getChildIds(doc, id)
    .map((child) => doc.nodes[child])
    .filter((child): child is LayerNode => isLayer(child) && child.visible);

// ------------------------------------------------------------------ Tailwind

/** A CSS value in a Tailwind arbitrary value: spaces become underscores. */
const arbitrary = (value: string): string => `[${value.trim().replace(/\s+/g, '_')}]`;

const KEYWORDS: Record<string, string> = {
  'display: flex': 'flex',
  'display: none': 'hidden',
  'flex-direction: row': 'flex-row',
  'flex-direction: column': 'flex-col',
  'flex-direction: row-reverse': 'flex-row-reverse',
  'flex-direction: column-reverse': 'flex-col-reverse',
  'flex-wrap: wrap': 'flex-wrap',
  'justify-content: flex-start': 'justify-start',
  'justify-content: center': 'justify-center',
  'justify-content: flex-end': 'justify-end',
  'justify-content: space-between': 'justify-between',
  'align-items: flex-start': 'items-start',
  'align-items: center': 'items-center',
  'align-items: flex-end': 'items-end',
  'align-items: stretch': 'items-stretch',
  'align-items: baseline': 'items-baseline',
  'align-self: stretch': 'self-stretch',
  'flex: 1 0 0': 'flex-[1_0_0]',
  'position: absolute': 'absolute',
  'position: relative': 'relative',
  'overflow: hidden': 'overflow-hidden',
  'overflow: visible': 'overflow-visible',
  'overflow: auto': 'overflow-auto',
  'box-sizing: border-box': 'box-border',
  'font-style: italic': 'italic',
  'text-align: left': 'text-left',
  'text-align: center': 'text-center',
  'text-align: right': 'text-right',
  'text-align: justify': 'text-justify',
  'text-decoration: underline': 'underline',
  'text-decoration: line-through': 'line-through',
  'text-transform: uppercase': 'uppercase',
  'text-transform: lowercase': 'lowercase',
  'text-transform: capitalize': 'capitalize',
  'white-space: pre': 'whitespace-pre',
  'white-space: pre-wrap': 'whitespace-pre-wrap',
  'width: fit-content': 'w-fit',
  'height: fit-content': 'h-fit',
  'border-radius: 50%': 'rounded-full',
  'object-fit: cover': 'object-cover',
  'object-fit: contain': 'object-contain',
  'transform-origin: 0 0': 'origin-top-left',
  'cursor: pointer': 'cursor-pointer',
  'line-height: normal': 'leading-normal',
};

const PREFIXES: Record<string, string> = {
  width: 'w',
  height: 'h',
  'min-width': 'min-w',
  'max-width': 'max-w',
  'min-height': 'min-h',
  'max-height': 'max-h',
  left: 'left',
  top: 'top',
  gap: 'gap',
  padding: 'p',
  'border-radius': 'rounded',
  opacity: 'opacity',
  'font-size': 'text',
  'font-weight': 'font',
  'line-height': 'leading',
  'letter-spacing': 'tracking',
  'box-shadow': 'shadow',
  'backdrop-filter': 'backdrop-blur',
  'mix-blend-mode': 'mix-blend',
  'font-family': 'font',
};

/** Tailwind classes for CSS declarations ("width: 40px;" → "w-[40px]"); what Tailwind has no utility for is an arbitrary property. */
export function tailwindClasses(declarations: readonly string[]): string {
  const out: string[] = [];
  for (const raw of declarations) {
    const line = raw.replace(/^\/\*[\s\S]*?\*\/\s*/, '').replace(/;\s*$/, '').trim();
    const colon = line.indexOf(':');
    if (colon < 0) continue;
    const prop = line.slice(0, colon).trim();
    const value = line.slice(colon + 1).trim();
    const keyword = KEYWORDS[`${prop}: ${value}`];
    if (keyword) {
      out.push(keyword);
      continue;
    }
    if (prop === 'margin' && value === '0') continue;
    if (prop === 'transform' && /^rotate\(([-\d.]+)deg\)$/.test(value)) {
      out.push(`rotate-[${value.slice(7, -1)}]`);
      continue;
    }
    if (prop === 'background') {
      out.push(/gradient|url\(/.test(value) ? `bg-${arbitrary(value)}` : `bg-${arbitrary(value)}`);
      continue;
    }
    if (prop === 'color') {
      out.push(`text-${arbitrary(value)}`);
      continue;
    }
    if (prop === 'border' || prop === 'outline' || prop === 'border-top') {
      const [weight, style, ...colour] = value.split(' ');
      const side = prop === 'border-top' ? 'border-t' : prop;
      out.push(`${side}-${arbitrary(weight ?? '1px')}`);
      if (style === 'dashed' || style === 'dotted') out.push(`${prop === 'outline' ? 'outline' : 'border'}-${style}`);
      if (colour.length > 0) out.push(`${prop === 'outline' ? 'outline' : 'border'}-${arbitrary(colour.join(' '))}`);
      continue;
    }
    if (prop === 'backdrop-filter' && /^blur\(([^)]+)\)$/.test(value)) {
      out.push(`backdrop-blur-${arbitrary(value.slice(5, -1))}`);
      continue;
    }
    if (prop === 'filter' && /^blur\(([^)]+)\)$/.test(value)) {
      out.push(`blur-${arbitrary(value.slice(5, -1))}`);
      continue;
    }
    if (prop === 'font-size') {
      out.push(`text-[length:${value.replace(/\s+/g, '_')}]`);
      continue;
    }
    if (prop === 'font-family') {
      out.push(`font-${arbitrary(value.replace(/"/g, "'"))}`);
      continue;
    }
    const prefix = PREFIXES[prop];
    out.push(prefix ? `${prefix}-${arbitrary(value)}` : `[${prop}:${value.replace(/\s+/g, '_')}]`);
  }
  return out.join(' ');
}

/** A layer with everything in it as HTML with Tailwind classes. */
export function tailwindFor(doc: Document, id: NodeId, options: ScreenCodeOptions = {}): string {
  return htmlFor(doc, id, { ...options, tailwind: tailwindClasses }).html;
}

/** A component name for a layer: "sign in / card" is SignInCard. */
export function componentName(name: string): string {
  const camel = camelName(name);
  return camel.charAt(0).toUpperCase() + camel.slice(1);
}

/** A layer with everything in it as a React component, styled with Tailwind classes or with a CSS file of its own. */
export function reactFor(doc: Document, id: NodeId, options: ScreenCodeOptions & { styling?: 'TAILWIND' | 'CSS' } = {}): string {
  const node = doc.nodes[id];
  if (!isLayer(node)) return '';
  const name = componentName(node.name);
  const tailwind = options.styling !== 'CSS';
  const { html, css } = htmlFor(doc, id, { ...options, jsx: true, tailwind: tailwind ? tailwindClasses : undefined });
  const body = html
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n');
  const head = tailwind ? '' : `import './${name}.css';\n\n`;
  const component = `${head}export function ${name}() {\n  return (\n${body}\n  );\n}`;
  return tailwind ? component : `${component}\n\n/* ${name}.css */\n${css}`;
}

/** A layer with everything in it as a Vue single-file component: a template, and scoped CSS unless Tailwind is used. */
export function vueFor(doc: Document, id: NodeId, options: ScreenCodeOptions & { styling?: 'TAILWIND' | 'CSS' } = {}): string {
  const tailwind = options.styling === 'TAILWIND';
  const { html, css } = htmlFor(doc, id, { ...options, tailwind: tailwind ? tailwindClasses : undefined });
  if (html === '') return '';
  const template = `<template>\n${html
    .split('\n')
    .map((line) => `  ${line}`)
    .join('\n')}\n</template>`;
  return tailwind ? template : `${template}\n\n<style scoped>\n${css}\n</style>`;
}

// -------------------------------------------------------------------- UIKit

const uiColor = (paint: Paint | undefined): string | null => (paint?.type === 'SOLID' ? `UIColor(red: ${roundTo(paint.color.r, 3)}, green: ${roundTo(paint.color.g, 3)}, blue: ${roundTo(paint.color.b, 3)}, alpha: ${roundTo(paint.opacity)})` : null);

/** A layer as UIKit: the view it is nearest to, its frame, and its look set on its layer. */
export function uikitFor(doc: Document, id: NodeId, options?: Partial<CodeOptions>): string {
  return withCodeOptions(options, () => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return '';
    const v = camelName(node.name);
    const out: string[] = [];
    const fill = visible(node.fills)[0];
    const frame = `CGRect(x: ${iosNumber(node.x)}, y: ${iosNumber(node.y)}, width: ${iosNumber(node.width)}, height: ${iosNumber(node.height)})`;
    if (node.type === 'TEXT') {
      out.push(`let ${v} = UILabel(frame: ${frame})`, `${v}.text = ${JSON.stringify(node.characters)}`, `${v}.numberOfLines = 0`);
      const weight = { 100: 'ultraLight', 200: 'thin', 300: 'light', 400: 'regular', 500: 'medium', 600: 'semibold', 700: 'bold', 800: 'heavy', 900: 'black' }[node.fontWeight] ?? 'regular';
      out.push(`${v}.font = UIFont(name: ${JSON.stringify(node.fontFamily)}, size: ${iosNumber(node.fontSize)}) ?? .systemFont(ofSize: ${iosNumber(node.fontSize)}, weight: .${weight})`);
      const colour = uiColor(fill);
      if (colour) out.push(`${v}.textColor = ${colour}`);
      if (node.textAlign !== 'LEFT') out.push(`${v}.textAlignment = .${node.textAlign === 'CENTER' ? 'center' : node.textAlign === 'RIGHT' ? 'right' : 'justified'}`);
    } else {
      const stack = isFrame(node) && node.layoutMode !== 'NONE';
      out.push(stack ? `let ${v} = UIStackView(frame: ${frame})` : `let ${v} = UIView(frame: ${frame})`);
      if (stack) {
        const f = node as FrameNode;
        out.push(`${v}.axis = .${f.layoutMode === 'HORIZONTAL' ? 'horizontal' : 'vertical'}`, `${v}.spacing = ${iosNumber(f.itemSpacing)}`);
        out.push(`${v}.alignment = .${{ MIN: f.layoutMode === 'HORIZONTAL' ? 'top' : 'leading', CENTER: 'center', MAX: f.layoutMode === 'HORIZONTAL' ? 'bottom' : 'trailing', STRETCH: 'fill', BASELINE: 'firstBaseline' }[f.counterAxisAlignItems]}`);
        if (f.primaryAxisAlignItems === 'SPACE_BETWEEN') out.push(`${v}.distribution = .equalSpacing`);
        if (f.paddingTop || f.paddingLeft || f.paddingBottom || f.paddingRight) {
          out.push(`${v}.isLayoutMarginsRelativeArrangement = true`, `${v}.directionalLayoutMargins = NSDirectionalEdgeInsets(top: ${iosNumber(f.paddingTop)}, leading: ${iosNumber(f.paddingLeft)}, bottom: ${iosNumber(f.paddingBottom)}, trailing: ${iosNumber(f.paddingRight)})`);
        }
      }
      const colour = uiColor(fill);
      if (colour) out.push(`${v}.backgroundColor = ${colour}`);
      const radius = node.type === 'ELLIPSE' ? Math.min(node.width, node.height) / 2 : node.type === 'FRAME' || node.type === 'RECTANGLE' ? node.cornerRadius : 0;
      if (radius > 0) out.push(`${v}.layer.cornerRadius = ${iosNumber(radius)}`);
      if (isFrame(node) && node.clipsContent) out.push(`${v}.clipsToBounds = true`);
    }
    const stroke = visible(node.strokes)[0];
    if (stroke?.type === 'SOLID' && node.strokeWeight > 0 && node.type !== 'TEXT') out.push(`${v}.layer.borderWidth = ${iosNumber(node.strokeWeight)}`, `${v}.layer.borderColor = ${uiColor(stroke)}.cgColor`);
    for (const effect of node.effects) {
      if (!effect.visible || effect.type !== 'DROP_SHADOW') continue;
      out.push(`${v}.layer.shadowColor = UIColor(red: ${roundTo(effect.color.r, 3)}, green: ${roundTo(effect.color.g, 3)}, blue: ${roundTo(effect.color.b, 3)}, alpha: 1).cgColor`, `${v}.layer.shadowOpacity = ${roundTo(effect.opacity)}`, `${v}.layer.shadowOffset = CGSize(width: ${iosNumber(effect.offsetX)}, height: ${iosNumber(effect.offsetY)})`, `${v}.layer.shadowRadius = ${iosNumber(effect.blur / 2)}`);
      break;
    }
    if (node.opacity < 1) out.push(`${v}.alpha = ${roundTo(node.opacity)}`);
    if (node.rotation !== 0) out.push(`${v}.transform = CGAffineTransform(rotationAngle: ${roundTo((node.rotation * Math.PI) / 180, 4)})`);
    return out.join('\n');
  });
}

// --------------------------------------------------------------- Android XML

const argb = (paint: Paint | undefined): string | null => {
  if (paint?.type !== 'SOLID') return null;
  const h = (v: number): string => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0').toUpperCase();
  return `#${paint.opacity < 1 ? h(paint.opacity) : ''}${h(paint.color.r)}${h(paint.color.g)}${h(paint.color.b)}`;
};
const xmlEscape = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/\n/g, '\\n');

function xmlView(doc: Document, node: LayerNode, isRoot: boolean): string[] {
  const attrs: string[] = [];
  const parent = doc.nodes[node.parentId];
  const inLayout = isFrame(parent) && parent.layoutMode !== 'NONE';
  const size = (axis: 'layoutSizingHorizontal' | 'layoutSizingVertical', value: number): string => (node[axis] === 'HUG' ? 'wrap_content' : node[axis] === 'FILL' && inLayout ? 'match_parent' : xmlLength(value));
  attrs.push(`android:id="@+id/${camelName(node.name)}"`, `android:layout_width="${size('layoutSizingHorizontal', node.width)}"`, `android:layout_height="${size('layoutSizingVertical', node.height)}"`);
  if (!isRoot && !inLayout) attrs.push(`android:layout_marginStart="${xmlLength(node.x)}"`, `android:layout_marginTop="${xmlLength(node.y)}"`);
  if (inLayout && node.layoutSizingHorizontal === 'FILL' && isFrame(parent) && parent.layoutMode === 'HORIZONTAL') attrs.push('android:layout_weight="1"');
  const fill = visible(node.fills)[0];
  if (node.opacity < 1) attrs.push(`android:alpha="${roundTo(node.opacity)}"`);
  if (node.rotation !== 0) attrs.push(`android:rotation="${roundTo(-node.rotation)}"`);
  const element = (tag: string, children: string[]): string[] => {
    const head = isRoot ? [`<${tag} xmlns:android="http://schemas.android.com/apk/res/android"`] : [`<${tag}`];
    const lines = [...head, ...attrs.map((attr) => `    ${attr}`)];
    if (children.length === 0) return [...lines.slice(0, -1), `${lines[lines.length - 1]} />`];
    return [...lines.slice(0, -1), `${lines[lines.length - 1]}>`, ...children.map((line) => `    ${line}`), `</${tag}>`];
  };
  if (node.type === 'TEXT') {
    attrs.push(`android:text="${xmlEscape(node.characters)}"`, `android:textSize="${xmlLength(node.fontSize, 'font')}"`);
    if (node.fontWeight >= 600 || node.italic) attrs.push(`android:textStyle="${[node.fontWeight >= 600 ? 'bold' : '', node.italic ? 'italic' : ''].filter(Boolean).join('|')}"`);
    if (node.fontWeight !== 400) attrs.push(`android:textFontWeight="${node.fontWeight}"`);
    const colour = argb(fill);
    if (colour) attrs.push(`android:textColor="${colour}"`);
    if (node.letterSpacing !== 0) attrs.push(`android:letterSpacing="${roundTo(node.letterSpacing / node.fontSize, 3)}"`);
    if (node.lineHeight !== null) attrs.push(`android:lineHeight="${xmlLength(node.lineHeight, 'font')}"`);
    if (node.textAlign !== 'LEFT') attrs.push(`android:textAlignment="${node.textAlign === 'CENTER' ? 'center' : node.textAlign === 'RIGHT' ? 'viewEnd' : 'viewStart'}"`);
    return element('TextView', []);
  }
  const colour = argb(fill);
  const radius = node.type === 'FRAME' || node.type === 'RECTANGLE' ? node.cornerRadius : 0;
  if (colour) attrs.push(radius > 0 || node.type === 'ELLIPSE' ? `android:background="@drawable/${camelName(node.name)}_background"` : `android:background="${colour}"`);
  const children = isFrame(node) ? shown(doc, node.id) : node.type === 'GROUP' ? shown(doc, node.id) : [];
  if (isFrame(node) && node.layoutMode !== 'NONE') {
    attrs.push(`android:orientation="${node.layoutMode === 'HORIZONTAL' ? 'horizontal' : 'vertical'}"`);
    const gravity = [{ MIN: 'start', CENTER: 'center', MAX: 'end', SPACE_BETWEEN: 'start', SPACE_AROUND: 'start', SPACE_EVENLY: 'start' }[node.primaryAxisAlignItems]];
    if (node.paddingTop || node.paddingLeft || node.paddingBottom || node.paddingRight) attrs.push(`android:paddingStart="${xmlLength(node.paddingLeft)}"`, `android:paddingTop="${xmlLength(node.paddingTop)}"`, `android:paddingEnd="${xmlLength(node.paddingRight)}"`, `android:paddingBottom="${xmlLength(node.paddingBottom)}"`);
    if (gravity[0] !== 'start' || node.counterAxisAlignItems === 'CENTER') attrs.push(`android:gravity="${node.counterAxisAlignItems === 'CENTER' ? 'center_vertical|' : ''}${gravity[0]}"`.replace('center_vertical|center', 'center'));
    const spaced = node.itemSpacing > 0 && node.primaryAxisAlignItems !== 'SPACE_BETWEEN';
    const inner = children.flatMap((child, index) => [...(spaced && index > 0 ? [`<Space android:layout_${node.layoutMode === 'HORIZONTAL' ? 'width' : 'height'}="${xmlLength(node.itemSpacing)}" android:layout_${node.layoutMode === 'HORIZONTAL' ? 'height' : 'width'}="0dp" />`] : []), ...xmlView(doc, child, false)]);
    return element('LinearLayout', inner);
  }
  if (children.length > 0) return element('FrameLayout', children.flatMap((child) => xmlView(doc, child, false)));
  if (node.type === 'VECTOR' || node.type === 'BOOLEAN_OPERATION' || node.type === 'STAR' || node.type === 'POLYGON') {
    attrs.push(`android:src="@drawable/${camelName(node.name)}"`);
    return element('ImageView', []);
  }
  return element('View', []);
}

/** A layer with everything in it as an Android XML layout: LinearLayout for Auto Layout, FrameLayout for the rest, TextView for text. */
export function androidXmlFor(doc: Document, id: NodeId, options?: Partial<CodeOptions>): string {
  return withCodeOptions(options, () => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return '';
    return ['<?xml version="1.0" encoding="utf-8"?>', ...xmlView(doc, node, true)].join('\n');
  });
}

// ------------------------------------------------------------------- Flutter

const flutterColor = (paint: Paint | undefined): string | null => {
  if (paint?.type !== 'SOLID') return null;
  const h = (v: number): string => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0').toUpperCase();
  return `Color(0x${h(paint.opacity)}${h(paint.color.r)}${h(paint.color.g)}${h(paint.color.b)})`;
};
/** Flutter counts in logical pixels, which the dp scale stands for. */
const lp = (value: number): number => roundTo(value / codeOptions().androidScale);
const dartString = (text: string): string => `'${text.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\$/g, '\\$').replace(/\n/g, '\\n')}'`;

function flutterWidget(doc: Document, node: LayerNode, isRoot: boolean): string[] {
  const fill = visible(node.fills)[0];
  if (node.type === 'TEXT') {
    const style = [`fontFamily: ${dartString(node.fontFamily)}`, `fontSize: ${lp(node.fontSize)}`];
    if (node.fontWeight !== 400) style.push(`fontWeight: FontWeight.w${node.fontWeight}`);
    if (node.italic) style.push('fontStyle: FontStyle.italic');
    const colour = flutterColor(fill);
    if (colour) style.push(`color: ${colour}`);
    if (node.lineHeight !== null) style.push(`height: ${roundTo(node.lineHeight / node.fontSize, 3)}`);
    if (node.letterSpacing !== 0) style.push(`letterSpacing: ${lp(node.letterSpacing)}`);
    const align = node.textAlign !== 'LEFT' ? [`  textAlign: TextAlign.${node.textAlign === 'CENTER' ? 'center' : node.textAlign === 'RIGHT' ? 'right' : 'justify'},`] : [];
    return [`Text(`, `  ${dartString(node.characters)},`, ...align, `  style: TextStyle(${style.join(', ')}),`, `)`];
  }
  const decoration: string[] = [];
  const colour = flutterColor(fill);
  if (colour) decoration.push(`color: ${colour}`);
  const radius = node.type === 'FRAME' || node.type === 'RECTANGLE' ? node.cornerRadius : 0;
  if (node.type === 'ELLIPSE') decoration.push('shape: BoxShape.circle');
  else if (radius > 0) decoration.push(`borderRadius: BorderRadius.circular(${lp(radius)})`);
  const stroke = visible(node.strokes)[0];
  const strokeColour = flutterColor(stroke);
  if (strokeColour && node.strokeWeight > 0) decoration.push(`border: Border.all(color: ${strokeColour}, width: ${lp(node.strokeWeight)})`);
  const shadows = node.effects.filter((effect) => effect.visible && effect.type === 'DROP_SHADOW');
  if (shadows.length > 0) {
    decoration.push(
      `boxShadow: [${shadows
        .map((effect) => (effect.type === 'DROP_SHADOW' ? `BoxShadow(color: ${flutterColor({ type: 'SOLID', color: effect.color, opacity: effect.opacity, visible: true, blendMode: 'NORMAL' } as Paint)}, offset: Offset(${lp(effect.offsetX)}, ${lp(effect.offsetY)}), blurRadius: ${lp(effect.blur)}, spreadRadius: ${lp(effect.spread)})` : ''))
        .join(', ')}]`,
    );
  }
  const children = isFrame(node) || node.type === 'GROUP' ? shown(doc, node.id) : [];
  let child: string[] | null = null;
  if (isFrame(node) && node.layoutMode !== 'NONE' && children.length > 0) {
    const kind = node.layoutMode === 'HORIZONTAL' ? 'Row' : 'Column';
    const main = { MIN: 'start', CENTER: 'center', MAX: 'end', SPACE_BETWEEN: 'spaceBetween', SPACE_AROUND: 'spaceAround', SPACE_EVENLY: 'spaceEvenly' }[node.primaryAxisAlignItems];
    const cross = { MIN: 'start', CENTER: 'center', MAX: 'end', STRETCH: 'stretch', BASELINE: 'baseline' }[node.counterAxisAlignItems];
    const spaced = node.itemSpacing > 0 && node.primaryAxisAlignItems !== 'SPACE_BETWEEN';
    const items = children.flatMap((each, index) => {
      const widget = flutterWidget(doc, each, false);
      const fills = (node.layoutMode === 'HORIZONTAL' ? each.layoutSizingHorizontal : each.layoutSizingVertical) === 'FILL';
      const wrapped = fills ? ['Expanded(', ...widget.map((line, i) => (i === 0 ? `  child: ${line}` : `  ${line}`)), ')'] : widget;
      const gap = spaced && index > 0 ? [`SizedBox(${node.layoutMode === 'HORIZONTAL' ? 'width' : 'height'}: ${lp(node.itemSpacing)}),`] : [];
      return [...gap, ...wrapped.slice(0, -1), `${wrapped[wrapped.length - 1]},`];
    });
    child = [`${kind}(`, `  mainAxisAlignment: MainAxisAlignment.${main},`, `  crossAxisAlignment: CrossAxisAlignment.${cross},`, `  mainAxisSize: MainAxisSize.min,`, '  children: [', ...items.map((line) => `    ${line}`), '  ],', ')'];
  } else if (children.length > 0) {
    const items = children.flatMap((each) => {
      const widget = flutterWidget(doc, each, false);
      const placed = ['Positioned(', `  left: ${lp(each.x)},`, `  top: ${lp(each.y)},`, ...widget.map((line, i) => (i === 0 ? `  child: ${line}` : `  ${line}`)), ')'];
      return [...placed.slice(0, -1), `${placed[placed.length - 1]},`];
    });
    child = ['Stack(', '  children: [', ...items.map((line) => `    ${line}`), '  ],', ')'];
  }
  const fixedW = node.layoutSizingHorizontal !== 'HUG' && !(node.layoutSizingHorizontal === 'FILL' && !isRoot);
  const fixedH = node.layoutSizingVertical !== 'HUG' && !(node.layoutSizingVertical === 'FILL' && !isRoot);
  const lines = ['Container('];
  if (fixedW) lines.push(`  width: ${lp(node.width)},`);
  if (fixedH) lines.push(`  height: ${lp(node.height)},`);
  if (isFrame(node) && node.layoutMode !== 'NONE' && (node.paddingTop || node.paddingLeft || node.paddingBottom || node.paddingRight)) lines.push(`  padding: EdgeInsets.fromLTRB(${lp(node.paddingLeft)}, ${lp(node.paddingTop)}, ${lp(node.paddingRight)}, ${lp(node.paddingBottom)}),`);
  if (decoration.length > 0) lines.push(`  decoration: BoxDecoration(${decoration.join(', ')}),`);
  if (isFrame(node) && node.clipsContent && children.length > 0) lines.push('  clipBehavior: Clip.hardEdge,');
  if (child) lines.push(...child.map((line, i) => (i === 0 ? `  child: ${line}` : `  ${line}`)).map((line, i, all) => (i === all.length - 1 ? `${line},` : line)));
  lines.push(')');
  let widget = lines;
  if (node.opacity < 1) widget = ['Opacity(', `  opacity: ${roundTo(node.opacity)},`, ...widget.map((line, i) => (i === 0 ? `  child: ${line}` : `  ${line}`)).map((line, i, all) => (i === all.length - 1 ? `${line},` : line)), ')'];
  if (node.rotation !== 0) widget = ['Transform.rotate(', `  angle: ${roundTo((-node.rotation * Math.PI) / 180, 4)},`, ...widget.map((line, i) => (i === 0 ? `  child: ${line}` : `  ${line}`)).map((line, i, all) => (i === all.length - 1 ? `${line},` : line)), ')'];
  return widget;
}

/** A layer with everything in it as Flutter widgets: Row and Column for Auto Layout, Stack for the rest, Container for each box. */
export function flutterFor(doc: Document, id: NodeId, options?: Partial<CodeOptions>): string {
  return withCodeOptions(options, () => {
    const node = doc.nodes[id];
    if (!isLayer(node)) return '';
    return flutterWidget(doc, node, true).join('\n');
  });
}

/** Every code target Inspect offers, built in. */
export type CodeTarget = 'CSS' | 'TAILWIND' | 'REACT' | 'REACT_CSS' | 'VUE' | 'SWIFT' | 'UIKIT' | 'COMPOSE' | 'ANDROID_XML' | 'FLUTTER';
export const CODE_TARGETS: readonly CodeTarget[] = ['CSS', 'TAILWIND', 'REACT', 'REACT_CSS', 'VUE', 'SWIFT', 'UIKIT', 'COMPOSE', 'ANDROID_XML', 'FLUTTER'];
export const CODE_TARGET_LABELS: Record<CodeTarget, string> = {
  CSS: 'CSS',
  TAILWIND: 'Tailwind',
  REACT: 'React (Tailwind)',
  REACT_CSS: 'React (CSS)',
  VUE: 'Vue',
  SWIFT: 'iOS (SwiftUI)',
  UIKIT: 'iOS (UIKit)',
  COMPOSE: 'Android (Compose)',
  ANDROID_XML: 'Android (XML)',
  FLUTTER: 'Flutter',
};
/** The platform whose variable names a target uses. */
export const TARGET_PLATFORM: Record<CodeTarget, 'WEB' | 'iOS' | 'ANDROID'> = { CSS: 'WEB', TAILWIND: 'WEB', REACT: 'WEB', REACT_CSS: 'WEB', VUE: 'WEB', SWIFT: 'iOS', UIKIT: 'iOS', COMPOSE: 'ANDROID', ANDROID_XML: 'ANDROID', FLUTTER: 'ANDROID' };

/** The per-layer code of the targets whose code is per layer (the web frameworks write the layer with what is in it). */
export function layerCodeFor(doc: Document, id: NodeId, target: CodeTarget, options?: Partial<CodeOptions>, screen: ScreenCodeOptions = {}): string {
  switch (target) {
    case 'CSS':
      return cssFor(doc, id, options);
    case 'TAILWIND':
      return withCodeOptions(options, () => tailwindClasses(cssFor(doc, id).split('\n')));
    case 'REACT':
      return reactFor(doc, id, { ...screen, code: options, styling: 'TAILWIND' });
    case 'REACT_CSS':
      return reactFor(doc, id, { ...screen, code: options, styling: 'CSS' });
    case 'VUE':
      return vueFor(doc, id, { ...screen, code: options });
    case 'UIKIT':
      return uikitFor(doc, id, options);
    case 'ANDROID_XML':
      return androidXmlFor(doc, id, options);
    case 'FLUTTER':
      return flutterFor(doc, id, options);
    default:
      return '';
  }
}
