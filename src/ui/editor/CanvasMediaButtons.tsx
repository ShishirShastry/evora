import { useStore } from 'zustand';
import { getWorldBounds, videoOf, type NodeId } from '../../core';
import type { MemoryLevel } from '../../engine/perf/memoryGuard';
import { worldToScreen } from '../../engine/viewport';
import { canvasMedia, hasPlayableMedia, playsOnCanvas, setCanvasMedia, toggleCanvasPlayback } from '../../state/canvasMedia';
import { viewModes } from '../../state/viewModes';
import { useEditor } from './EditorContext';

/** At most this many selected layers get a button. */
const MOST = 12;
const SIZE = 32;

/**
 * A play / pause button in the middle of each selected layer with a video
 * or an animated GIF: it plays that layer on the canvas, or pauses it,
 * whatever the View settings say. Paused while memory is very short.
 */
export function CanvasMediaButtons({ memory }: { memory: MemoryLevel }) {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const viewport = useEditor((s) => s.viewport);
  const busy = useEditor((s) => s.editingTextId !== null || s.vectorEdit !== null);
  const media = useStore(canvasMedia);
  const outline = useStore(viewModes, (modes) => modes.outline);
  if (busy || outline || selection.length === 0) return null;
  const paused = memory === 'critical';
  const ids = selection.filter((id) => hasPlayableMedia(doc, doc.nodes[id])).slice(0, MOST);
  return (
    <>
      {ids.map((id: NodeId) => {
        const bounds = getWorldBounds(doc, id);
        const a = worldToScreen(viewport, { x: bounds.x, y: bounds.y });
        const b = worldToScreen(viewport, { x: bounds.x + bounds.width, y: bounds.y + bounds.height });
        if (Math.abs(b.x - a.x) < SIZE + 8 || Math.abs(b.y - a.y) < SIZE + 8) return null;
        const node = doc.nodes[id];
        const playing = playsOnCanvas(doc, pageId, id, media, paused);
        const isVideo = node !== undefined && node.type !== 'PAGE' && Boolean(videoOf(node));
        return (
          <button
            key={id}
            type="button"
            data-canvas-media={id}
            aria-label={`${playing ? 'Pause' : 'Play'} ${isVideo ? 'video' : 'GIF'} on canvas`}
            aria-pressed={playing}
            title={paused ? 'Paused while memory is very high' : playing ? `Pause this ${isVideo ? 'video' : 'GIF'}` : `Play this ${isVideo ? 'video' : 'GIF'} on the canvas`}
            className="absolute flex items-center justify-center rounded-full bg-black/55 text-[13px] text-white shadow hover:bg-black/70"
            style={{ left: (a.x + b.x) / 2 - SIZE / 2, top: (a.y + b.y) / 2 - SIZE / 2, width: SIZE, height: SIZE }}
            onPointerDown={(event) => event.stopPropagation()}
            onPointerEnter={() => {
              if (canvasMedia.getState().hoverId !== id) setCanvasMedia({ hoverId: id });
            }}
            onPointerLeave={() => {
              if (canvasMedia.getState().hoverId === id) setCanvasMedia({ hoverId: null });
            }}
            onClick={() => toggleCanvasPlayback(doc, pageId, id, paused)}
          >
            {playing ? '❚❚' : '▶'}
          </button>
        );
      })}
    </>
  );
}
