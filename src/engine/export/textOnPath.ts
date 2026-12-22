import type { Paint, RGB } from '../../core';
import type { PathLayout } from '../../core/text/textOnPath';
import type { VectorText } from './vector';

interface SvgTools {
  fresh(prefix: string): string;
  defs: string[];
  escape(text: string): string;
  num(value: number): string;
  hex(color: RGB): string;
  paintValue(paint: Paint): string | null;
}

/**
 * Text on a path as SVG: the path (in the text layer's space, in the
 * direction the text runs) goes in `<defs>`, and each line is a `<text>`
 * with a `<textPath>` that starts where the canvas puts it. Later lines are
 * moved off the path with `dy`. Solid fills and strokes are written; a
 * gradient on text on a path is written as its first colour.
 */
export function textOnPathSvg(item: VectorText, layout: PathLayout, tools: SvgTools): string {
  const { node } = item;
  const { num, escape } = tools;
  const id = tools.fresh('textpath');
  tools.defs.push(`<path id="${id}" d="${layout.points.map((p, i) => `${i === 0 ? 'M' : 'L'}${num(p.x)} ${num(p.y)}`).join(' ')}${layout.closed ? ' Z' : ''}"/>`);
  const fill = node.fills.find((paint) => paint.visible && paint.opacity > 0 && paint.type !== 'IMAGE');
  const fillValue = fill ? tools.paintValue(fill) : null;
  const stroke = node.strokeWeight > 0 ? node.strokes.find((paint) => paint.visible && paint.opacity > 0) : undefined;
  const strokeValue = stroke ? tools.paintValue(stroke) : null;
  const paintAttrs =
    (fillValue ? ` fill="${fillValue}"${fill && fill.opacity < 1 ? ` fill-opacity="${num(fill.opacity)}"` : ''}` : ' fill="none"') +
    (strokeValue ? ` stroke="${strokeValue}" stroke-width="${num(node.strokeWeight)}" stroke-linejoin="round"` : '');
  const first = item.lines[0]?.baseline ?? 0;
  let out = '';
  for (const line of item.lines) {
    const runs = line.runs.filter((run) => run.text !== '');
    if (runs.length === 0) continue;
    const spans = runs
      .map((run) => {
        const style = run.style;
        const own = style.color ? ` fill="${tools.hex(style.color)}"` : '';
        return `<tspan font-family="${escape(`${style.fontFamily}, Arial, Helvetica, sans-serif`)}" font-size="${num(style.fontSize)}" font-weight="${style.fontWeight}"${style.italic ? ' font-style="italic"' : ''}${style.letterSpacing ? ` letter-spacing="${num(style.letterSpacing)}"` : ''}${own}>${escape(run.text)}</tspan>`;
      })
      .join('');
    // A line that runs right to left starts at its right end; the reader puts what is in it in order.
    const rtl = line.direction === 'rtl';
    const offset = layout.start + (rtl ? Math.max(...runs.map((run) => run.x + run.width)) : Math.min(...runs.map((run) => run.x)));
    const dy = line.baseline - first - (node.textPath?.baselineShift ?? 0);
    out += `<text xml:space="preserve"${node.language ? ` xml:lang="${escape(node.language)}"` : ''}${rtl ? ' direction="rtl"' : ''}${paintAttrs}${dy !== 0 ? ` dy="${num(dy)}"` : ''}><textPath href="#${id}" startOffset="${num(offset)}">${spans}</textPath></text>`;
  }
  return out;
}
