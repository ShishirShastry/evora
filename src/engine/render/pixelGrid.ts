import type { Size, Viewport } from '../viewport';

/** The zoom from which the pixel grid is drawn, as in Figma. */
export const PIXEL_GRID_ZOOM = 4;
/** Grey enough to be seen on white, on black and on colours, and faint enough to look through. */
const COLOR = 'rgba(128, 128, 128, 0.25)';

/**
 * Lines between the pixels of the page, one device pixel wide. Only what is
 * in view is drawn, as one path: at 400% that is at most a quarter as many
 * lines as the canvas is pixels wide and high, whatever the document holds.
 */
export function drawPixelGrid(ctx: CanvasRenderingContext2D, viewport: Viewport, size: Size, dpr: number): void {
  const { zoom } = viewport;
  if (zoom < PIXEL_GRID_ZOOM) return;
  const line = 1 / dpr;
  const crisp = (value: number): number => Math.round(value * dpr) / dpr;
  ctx.fillStyle = COLOR;
  ctx.beginPath();
  for (let x = Math.ceil(viewport.x); ; x++) {
    const at = (x - viewport.x) * zoom;
    if (at > size.width) break;
    ctx.rect(crisp(at), 0, line, size.height);
  }
  for (let y = Math.ceil(viewport.y); ; y++) {
    const at = (y - viewport.y) * zoom;
    if (at > size.height) break;
    ctx.rect(0, crisp(at), size.width, line);
  }
  // Nonzero winding: where lines cross they are filled once, not twice.
  ctx.fill();
}
