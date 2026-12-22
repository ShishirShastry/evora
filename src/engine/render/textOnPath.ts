import type { TextMeasurer, TextRun } from '../../core';
import { glyphEdges, type PathLayout } from '../../core/text/textOnPath';

type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * Wraps a "draw this run at this baseline" callback so that each glyph of
 * the run is drawn on its own, moved and turned onto the path. Whatever the
 * callback draws (fill, stroke, shadow, decoration) follows the path.
 */
export function glyphsOnPath(target: Ctx, layout: PathLayout, measurer: TextMeasurer, draw: (run: TextRun, baseline: number) => void): (run: TextRun, baseline: number) => void {
  return (run, baseline) => {
    for (const glyph of glyphEdges(run.text, run.x, (prefix) => measurer.width(prefix, run.style), run.direction)) {
      if (glyph.char.trim() === '') continue;
      const place = layout.place(glyph.x, glyph.advance, baseline);
      if (!place) continue;
      target.save();
      target.translate(place.x, place.y);
      target.rotate(place.angle);
      draw({ ...run, text: glyph.char, x: 0, width: glyph.advance }, 0);
      target.restore();
    }
  };
}
