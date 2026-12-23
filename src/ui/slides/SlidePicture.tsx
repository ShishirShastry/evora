import { useEffect, useMemo, useRef, useState } from 'react';
import { getChildIds, isLayer, slideAtStep, type DesignNode, type Document, type NodeId } from '../../core';
import type { ImageCache } from '../../engine/images/imageCache';
import { renderScene } from '../../engine/render/scene';
import { onFontsLoaded } from '../../engine/text/fonts';
import { getBrowserMeasurer } from '../../engine/text/measure';

/** Everything a slide's picture shows: the slide and the layers in it, in order. */
function contentOf(doc: Document, id: NodeId): DesignNode[] {
  const out: DesignNode[] = [];
  const walk = (nodeId: NodeId): void => {
    const node = doc.nodes[nodeId];
    if (!node) return;
    out.push(node);
    for (const child of getChildIds(doc, nodeId)) walk(child);
  };
  walk(id);
  return out;
}

const same = (a: readonly DesignNode[], b: readonly DesignNode[]): boolean => a.length === b.length && a.every((node, i) => node === b[i]);

/**
 * A still picture of a slide, `width` CSS pixels wide, drawn by the editor's
 * renderer. It is drawn when it is first scrolled into view, and again when
 * something on the slide (or an image or font it waits for) has changed.
 * With `step`, the parts that appear later in the slide show are left out.
 */
export function SlidePicture({ doc: whole, id, width, images, label, step }: { doc: Document; id: NodeId; width: number; images: ImageCache; label?: string; step?: number }) {
  const doc = useMemo(() => (step === undefined ? whole : slideAtStep(whole, id, step)), [whole, id, step]);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [seen, setSeen] = useState(typeof IntersectionObserver === 'undefined');
  const [arrived, setArrived] = useState(0);
  const drawn = useRef<{ content: DesignNode[]; width: number; arrived: number } | null>(null);
  const slide = doc.nodes[id];
  const height = isLayer(slide) && slide.width > 0 ? Math.max(1, Math.round((width * slide.height) / slide.width)) : 1;

  useEffect(() => {
    const element = canvas.current;
    if (seen || !element) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);

  useEffect(() => {
    const again = (): void => setArrived((count) => count + 1);
    const stops = [images.onChange(again), onFontsLoaded(again)];
    return () => stops.forEach((stop) => stop());
  }, [images]);

  useEffect(() => {
    const element = canvas.current;
    if (!seen || !element || !isLayer(slide) || slide.width <= 0) return;
    const content = contentOf(doc, id);
    const last = drawn.current;
    if (last && last.width === width && last.arrived === arrived && same(last.content, content)) return;
    const ctx = element.getContext('2d');
    if (!ctx) return;
    drawn.current = { content, width, arrived };
    const dpr = window.devicePixelRatio || 1;
    element.width = Math.round(width * dpr);
    element.height = Math.round(height * dpr);
    // A hidden slide (one the show skips) still has a picture.
    const shown: Document = slide.visible ? doc : { ...doc, nodes: { ...doc.nodes, [id]: { ...slide, visible: true } } };
    renderScene(ctx, shown, slide.parentId, {
      size: { width, height },
      dpr,
      viewport: { x: slide.x, y: slide.y, zoom: width / slide.width },
      measurer: getBrowserMeasurer() ?? undefined,
      images,
      background: false,
      roots: [id],
      createCanvas: (w, h) => {
        const scratch = document.createElement('canvas');
        scratch.width = w;
        scratch.height = h;
        return scratch;
      },
    });
  }, [doc, id, slide, width, height, images, seen, arrived]);

  return <canvas ref={canvas} role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} className="block" style={{ width, height }} />;
}
