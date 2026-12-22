import type { BoardOverlay } from '../input/boardTool';

/** The dots round a selected layer of a whiteboard, and the places a connector being drawn can be fastened to. */
export function drawBoardOverlay(ctx: CanvasRenderingContext2D, overlay: BoardOverlay, accent: string): void {
  const dot = (x: number, y: number, radius: number, solid: boolean): void => {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = solid ? accent : '#ffffff';
    ctx.fill();
    ctx.strokeStyle = solid ? '#ffffff' : accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  };
  for (const { side, screen } of overlay.dots?.points ?? []) {
    const hot = overlay.dots?.hot === side;
    dot(screen.x, screen.y, hot ? 8 : 4.5, hot);
    if (!hot) continue;
    // Clicked, it makes the next one: a plus says so.
    ctx.beginPath();
    ctx.moveTo(screen.x - 3.5, screen.y);
    ctx.lineTo(screen.x + 3.5, screen.y);
    ctx.moveTo(screen.x, screen.y - 3.5);
    ctx.lineTo(screen.x, screen.y + 3.5);
    ctx.stroke();
  }
  for (const { side, screen } of overlay.sides?.points ?? []) dot(screen.x, screen.y, overlay.sides?.hot === side ? 6 : 4, overlay.sides?.hot === side);
}
