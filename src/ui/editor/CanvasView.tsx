import { useEffect, useRef, useState } from 'react';
import { COMPONENT_DRAG_TYPE, dropComponent } from '../../state/componentActions';
import { InteractionController, type PointerInput } from '../../engine/input/controller';
import { renderOverlay } from '../../engine/render/overlay';
import { renderScene } from '../../engine/render/scene';
import { TileCache } from '../../engine/render/tiles';
import { setGpuBlurEnabled } from '../../engine/render/gpu';
import { addMemoryEstimator, currentLevel, maxTilesFor, subscribe as watchMemory, type MemoryLevel } from '../../engine/perf/memoryGuard';
import { screenToWorld } from '../../engine/viewport';
import { renderBudget } from '../../engine/perf/budget';
import { MediaPlayback } from '../../engine/media/playback';
import { layersAtPoint, visionFilterValues, VISION_SIMULATIONS } from '../../core';
import { canvasMedia, canvasPlayback, hasPlayableMedia, mediaLayersOnPage, setCanvasMedia } from '../../state/canvasMedia';
import { CanvasCodeLayers } from './CanvasCodeLayers';
import { CanvasMediaButtons } from './CanvasMediaButtons';
import { onFontsLoaded } from '../../engine/text/fonts';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { registerEmbeddedFonts } from '../../engine/text/localFonts';
import { useGoogleFontSync } from './useGoogleFontSync';
import { zoomToFit } from '../../state/commands';
import { PopupMenu, type MenuItem } from '../components/Menu';
import { useEditor, useEditorContext } from './EditorContext';
import { PosedEditor } from '../motion/PosedEditor';
import { paintedDocument } from '../../state/motionPose';
import { getTimeline, setTimeline, subscribeTimeline } from '../../state/timeline';
import { CollabCanvasLayer } from '../collab/CanvasLayer';
import { VotesLayer } from '../board/VotesLayer';
import { canvasMenu, layerMenu } from './menus';
import { TextEditor } from './TextEditor';
import { SpacingValueEditor } from './SpacingValueEditor';
import { LabelEditor } from './LabelEditor';
import type { FrameLabel } from '../../engine/render/overlay';
import type { SpacingEditRequest } from '../../engine/input/spacingHandles';
import { toast } from '../plugins/state';
import { FindBar } from './FindBar';
import { useStore } from 'zustand';
import { useReaderOn } from '../reader/useReader';
import { CanvasMirror } from '../reader/CanvasMirror';
import { enhancedContrast, viewModes } from '../../state/viewModes';

const DOUBLE_CLICK_MS = 400;
const DOUBLE_CLICK_DISTANCE = 6;

function toPointer(event: PointerEvent | MouseEvent, rect: DOMRect): PointerInput {
  return {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
    button: event.button,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    ctrlKey: event.ctrlKey || event.metaKey,
    detail: event.detail,
    // A pen's pressure: the Pencil draws it as a stroke of varying width.
    ...('pointerType' in event && event.pointerType === 'pen' ? { pressure: event.pressure } : {}),
  };
}

/**
 * Hosts the two canvases (design and overlay), feeds input to the interaction
 * controller and repaints when the store changes. It holds no design state.
 */
export function CanvasView() {
  return (
    <PosedEditor>
      <CanvasHost />
    </PosedEditor>
  );
}

function CanvasHost() {
  const context = useEditorContext();
  const { store } = context;
  // Font files embedded in the document are registered with the browser, so its text is drawn in them.
  const assets = useEditor((s) => s.doc.assets);
  useEffect(() => {
    void registerEmbeddedFonts({ assets }, context.storage);
  }, [assets, context.storage]);
  useGoogleFontSync(store, context.storage);
  const hostRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [spacingEdit, setSpacingEdit] = useState<SpacingEditRequest | null>(null);
  const [labelEdit, setLabelEdit] = useState<FrameLabel | null>(null);
  const editingTextId = useEditor((s) => s.editingTextId);
  const [memory, setMemory] = useState<MemoryLevel>(currentLevel);
  const reading = useReaderOn();
  const simulation = useStore(viewModes, (modes) => modes.simulation);

  useEffect(() => {
    const host = hostRef.current;
    const scene = sceneRef.current;
    const overlay = overlayRef.current;
    if (!host || !scene || !overlay) return;
    const sceneCtx = scene.getContext('2d');
    const overlayCtx = overlay.getContext('2d');
    if (!sceneCtx || !overlayCtx) return;

    let frame = 0;
    let dpr = window.devicePixelRatio || 1;
    let lastScene: { nodes: unknown; pageId: string; viewport: unknown; width: number; height: number; dpr: number; editing: string | null; outline: boolean } | null = null;
    const measurer = getBrowserMeasurer() ?? undefined;
    const createCanvas = (w: number, h: number): HTMLCanvasElement => {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      return canvas;
    };
    // The page is kept as tiles, drawn again only where something changed. Off with localStorage "evora.tiles" = "off".
    const setting = (key: string): string | null => {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    };
    const tiled = setting('evora.tiles') !== 'off';
    // Blurs and shadows on the GPU; off with localStorage "evora.gpuBlur" = "off", to compare.
    setGpuBlurEnabled(setting('evora.gpuBlur') !== 'off');
    const tiles = new TileCache(createCanvas);
    // Videos and animated GIFs that play on the canvas (src/state/canvasMedia.ts), each layer on its own.
    const media = new MediaPlayback({ images: context.images, load: context.images.load, onChange: () => schedule() });
    const nothing = { playing: new Set<string>(), kept: new Set<string>() };
    // The memory limiter (src/engine/perf/memoryGuard.ts): fewer tiles when memory is short, and lower-quality effects when it is very short.
    tiles.setMaxTiles(maxTilesFor(currentLevel()));
    const stopEstimating = addMemoryEstimator(() => tiles.bytes);
    const stopWatchingMemory = watchMemory((level, previous) => {
      tiles.setMaxTiles(maxTilesFor(level));
      if (level === 'critical') tiles.dropHidden();
      // Effects are drawn at another quality on the way into or out of critical: draw them again.
      if (level === 'critical' || previous === 'critical') {
        tiles.invalidateAll();
        lastScene = null;
      }
      if (level === 'critical') toast('Memory is high — Evora reduced effects quality', false, 5000);
      else if (level === 'normal' && previous === 'critical') toast('Memory is back to normal — full quality restored');
      setMemory(level);
      schedule();
    });
    setMemory(currentLevel());
    // A zoom gesture: zooms that follow each other within this long show the tiles scaled until it settles.
    const ZOOM_SETTLE_MS = 160;
    let lastZoom = store.getState().viewport.zoom;
    let lastZoomAt = -Infinity;
    let settle = 0;
    // Pages that already have a viewport; a page seen for the first time is zoomed to fit.
    const visited = new Set(Object.keys(store.getState().viewports));

    // The field for a padding or gap opens on the second press of a double-click, before the browser's
    // mousedown that follows it would focus the canvas and so close the field at once: that one mousedown
    // is told not to move the focus.
    let keepFieldFocused = false;
    const controller = new InteractionController(store, {
      requestRender: () => schedule(),
      setCursor: (cursor) => {
        overlay.style.cursor = cursor;
      },
      editSpacing: (request) => {
        keepFieldFocused = true;
        setSpacingEdit(request);
      },
      renameLabel: (label) => {
        keepFieldFocused = true;
        setLabelEdit(label);
      },
    });
    context.controller.current = controller;

    const paint = (): void => {
      frame = 0;
      const state = store.getState();
      // The design, or the moment of its animation that the Timeline is on.
      const doc = paintedDocument(state.doc, state.selection);
      const size = state.canvasSize;
      if (size.width === 0 || size.height === 0) return;
      const sceneKey = {
        nodes: doc.nodes,
        pageId: state.pageId,
        viewport: state.viewport,
        width: size.width,
        height: size.height,
        dpr,
        editing: state.editingTextId,
        outline: viewModes.getState().outline,
      };
      // What plays on the canvas: nothing in outline mode; paused where it is while memory is very short.
      const wanted = sceneKey.outline ? nothing : canvasPlayback(doc, state.pageId, canvasMedia.getState(), renderBudget().pauseAnimation);
      media.syncCanvas(doc, state.pageId, wanted.playing, wanted.kept);
      const live = [...media.liveIds(), ...media.takeReleased()];
      const sceneChanged =
        live.length > 0 ||
        !lastScene ||
        lastScene.nodes !== sceneKey.nodes ||
        lastScene.pageId !== sceneKey.pageId ||
        lastScene.viewport !== sceneKey.viewport ||
        lastScene.width !== sceneKey.width ||
        lastScene.height !== sceneKey.height ||
        lastScene.dpr !== sceneKey.dpr ||
        lastScene.editing !== sceneKey.editing ||
        lastScene.outline !== sceneKey.outline;
      if (sceneChanged) {
        // The text being edited is drawn by the canvas as always, so it does not move when editing starts
        // or ends: the in-place editor over it only shows the caret and the selection.
        const hiddenIds: Set<string> | undefined = undefined;
        if (tiled) {
          const now = performance.now();
          let zooming = false;
          if (state.viewport.zoom !== lastZoom) {
            zooming = now - lastZoomAt < ZOOM_SETTLE_MS;
            lastZoom = state.viewport.zoom;
            lastZoomAt = now;
          }
          if (lastScene && lastScene.outline !== sceneKey.outline) tiles.invalidateAll();
          // Only the tiles over layers whose picture moves are drawn again.
          tiles.invalidateLayers(doc, state.pageId, live);
          const stats = tiles.draw(sceneCtx, doc, state.pageId, { size, dpr, viewport: state.viewport, measurer, images: media, hiddenIds, zooming, outline: sceneKey.outline });
          window.clearTimeout(settle);
          if (stats.preview) {
            // Drawn sharp once the zoom has stopped changing.
            settle = window.setTimeout(() => {
              lastZoomAt = -Infinity;
              lastScene = null;
              schedule();
            }, ZOOM_SETTLE_MS);
          }
        } else {
          renderScene(sceneCtx, doc, state.pageId, { size, dpr, viewport: state.viewport, measurer, images: media, hiddenIds, createCanvas, outline: sceneKey.outline });
        }
        lastScene = sceneKey;
      }
      // A video or GIF playing: the next frame is drawn with the renderer's next frame.
      if (live.length > 0) schedule();
      const result = renderOverlay(overlayCtx, {
        doc,
        pageId: state.pageId,
        viewport: state.viewport,
        size,
        dpr,
        selection: state.selection,
        hoveredId: state.hoveredId,
        marquee: controller.marquee,
        guides: controller.guides,
        distances: controller.distances,
        insertion: controller.insertion,
        spacing: controller.spacing,
        even: controller.even,
        quickAdd: controller.quickAdd,
        grid: controller.grid,
        gridDrop: controller.gridDrop,
        distanceGuides: controller.distanceGuides,
        showLayoutGrids: state.showLayoutGrids,
        showRulers: state.showRulers,
        showPixelGrid: state.showPixelGrid,
        showMaskOutlines: state.showMaskOutlines === true,
        theme: state.theme,
        contrast: enhancedContrast(),
        // A vector whose points are being edited shows those instead of the box handles.
        showHandles: !controller.isTransforming && state.editingTextId === null && state.vectorEdit === null,
        vector: controller.vectorOverlay(),
        // Out of the way while the layer itself is moved or resized.
        board: controller.isTransforming && !controller.board.isBusy ? null : controller.board.overlay(),
        paintEdit: state.paintEdit,
        images: media,
        prototype: state.rightTab === 'prototype' ? { connecting: controller.connecting } : null,
        inspect: state.rightTab === 'inspect',
        annotations: state.showAnnotations,
        annotationCategories: state.annotationCategories,
        measure: state.rightTab === 'inspect' ? { selected: state.selectedMeasurement, hover: controller.measureHover, pending: controller.measuring } : null,
      });
      controller.labels = result.labels;
    };

    const schedule = (): void => {
      if (frame === 0) frame = requestAnimationFrame(paint);
    };

    const resize = (): void => {
      const rect = host.getBoundingClientRect();
      dpr = window.devicePixelRatio || 1;
      const width = Math.max(1, Math.floor(rect.width));
      const height = Math.max(1, Math.floor(rect.height));
      for (const canvas of [scene, overlay]) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }
      const first = store.getState().canvasSize.width === 0;
      store.getState().setCanvasSize({ width, height });
      if (first) showPage(store.getState().pageId);
      lastScene = null;
      tiles.invalidateAll();
      schedule();
    };

    const showPage = (pageId: string): void => {
      if (visited.has(pageId)) return;
      visited.add(pageId);
      zoomToFit(store);
    };

    // Repaint when an image finishes decoding.
    const stopWatchingImages = context.images.onChange(() => {
      lastScene = null;
      tiles.invalidateAll();
      schedule();
    });
    // Repaint when a font face finishes loading: text drawn before then was drawn in a fallback font.
    const stopWatchingFonts = onFontsLoaded(() => {
      lastScene = null;
      tiles.invalidateAll();
      schedule();
    });

    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    const stopModes = viewModes.subscribe(() => schedule());
    const stopMedia = canvasMedia.subscribe(() => schedule());
    const stopTimeline = subscribeTimeline(() => schedule());
    const unsubscribe = store.subscribe((state, previous) => {
      if (state.pageId !== previous.pageId && state.canvasSize.width > 0) showPage(state.pageId);
      if (state.tool !== previous.tool && !controller.isBusy) overlay.style.cursor = controller.idleCursor();
      schedule();
    });

    const rectOf = (): DOMRect => overlay.getBoundingClientRect();

    // Pointer events do not carry a click count (their `detail` is always 0),
    // so double-clicks are recognised here: a second press of the same button
    // soon after the first and in nearly the same place.
    let lastPress = { time: -Infinity, x: 0, y: 0, button: -1, count: 0 };

    const onPointerDown = (event: PointerEvent): void => {
      keepFieldFocused = false;
      if (event.button === 2) return;
      // Leave any focused text field so its value is committed before the edit.
      (document.activeElement as HTMLElement | null)?.blur?.();
      overlay.setPointerCapture(event.pointerId);
      if (event.button === 1) event.preventDefault();
      // A press on the canvas stops the animation, so that what is pressed is what is there.
      if (getTimeline().playing) setTimeline({ playing: false });
      const input = toPointer(event, rectOf());
      const repeat =
        event.button === lastPress.button &&
        event.timeStamp - lastPress.time < DOUBLE_CLICK_MS &&
        Math.hypot(input.x - lastPress.x, input.y - lastPress.y) < DOUBLE_CLICK_DISTANCE;
      input.detail = repeat ? lastPress.count + 1 : 1;
      lastPress = { time: event.timeStamp, x: input.x, y: input.y, button: event.button, count: input.detail };
      controller.pointerDown(input);
    };
    // The video or GIF under the pointer plays while it is there, when the preview is on.
    const hoverMedia = (input: PointerInput | null): void => {
      const settings = canvasMedia.getState();
      let id: string | null = null;
      if (input && settings.hoverPreview && !controller.isBusy) {
        const state = store.getState();
        if (mediaLayersOnPage(state.doc, state.pageId).length > 0) {
          const under = layersAtPoint(state.doc, state.pageId, screenToWorld(state.viewport, input)).filter((candidate) => hasPlayableMedia(state.doc, state.doc.nodes[candidate]));
          id = under.find((candidate) => { const type = state.doc.nodes[candidate]?.type; return type !== 'FRAME' && type !== 'GROUP'; }) ?? under[0] ?? null;
        }
      }
      if (settings.hoverId !== id) setCanvasMedia({ hoverId: id });
    };
    const onPointerMove = (event: PointerEvent): void => {
      const input = toPointer(event, rectOf());
      controller.pointerMove(input);
      hoverMedia(input);
    };
    const onMouseDown = (event: MouseEvent): void => {
      if (!keepFieldFocused) return;
      keepFieldFocused = false;
      event.preventDefault();
    };
    const onPointerUp = (event: PointerEvent): void => {
      if (overlay.hasPointerCapture(event.pointerId)) overlay.releasePointerCapture(event.pointerId);
      controller.pointerUp(toPointer(event, rectOf()));
    };
    const onPointerCancel = (): void => void controller.cancel();
    const onPointerLeave = (): void => {
      controller.pointerLeave();
      hoverMedia(null);
    };
    const onWheel = (event: WheelEvent): void => {
      event.preventDefault();
      const rect = rectOf();
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? rect.height : 1;
      controller.wheel({
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        deltaX: event.deltaX * scale,
        deltaY: event.deltaY * scale,
        ctrlKey: event.ctrlKey || event.metaKey,
        shiftKey: event.shiftKey,
      });
    };
    const onContextMenu = (event: MouseEvent): void => {
      event.preventDefault();
      if (controller.isBusy) return;
      const pointer = toPointer(event, rectOf());
      const target = controller.contextTarget(pointer);
      const env = { store, app: context.app };
      const state = store.getState();
      // Every layer under the pointer, for the "Select layer" submenu.
      const under = layersAtPoint(state.doc, state.pageId, screenToWorld(state.viewport, pointer), 3 / state.viewport.zoom);
      const items = target || state.selection.length > 0 ? layerMenu(env, state, under) : canvasMenu(env, state);
      setMenu({ x: event.clientX, y: event.clientY, items });
    };

    // Image files dragged in from outside are placed where they are dropped; so is a component dragged from the Components list.
    const onDragOver = (event: DragEvent): void => {
      if (event.dataTransfer && [...event.dataTransfer.types].includes(COMPONENT_DRAG_TYPE)) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        return;
      }
      if (!event.dataTransfer || ![...event.dataTransfer.types].includes('Files')) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
    };
    const onDrop = (event: DragEvent): void => {
      const componentId = event.dataTransfer?.getData(COMPONENT_DRAG_TYPE);
      if (componentId) {
        event.preventDefault();
        const box = rectOf();
        const point = screenToWorld(store.getState().viewport, { x: event.clientX - box.left, y: event.clientY - box.top });
        // With Alt held, the instance under the pointer is swapped for it (Figma's Alt-drag).
        dropComponent(store, componentId, point, event.altKey);
        return;
      }
      const files = [...(event.dataTransfer?.files ?? [])];
      if (files.length === 0) return;
      event.preventDefault();
      const rect = rectOf();
      const at = screenToWorld(store.getState().viewport, { x: event.clientX - rect.left, y: event.clientY - rect.top });
      void context.placeFiles(files, { x: Math.round(at.x), y: Math.round(at.y) });
    };

    overlay.addEventListener('dragover', onDragOver);
    overlay.addEventListener('drop', onDrop);
    overlay.addEventListener('pointerdown', onPointerDown);
    overlay.addEventListener('mousedown', onMouseDown);
    overlay.addEventListener('pointermove', onPointerMove);
    overlay.addEventListener('pointerup', onPointerUp);
    overlay.addEventListener('pointercancel', onPointerCancel);
    overlay.addEventListener('pointerleave', onPointerLeave);
    overlay.addEventListener('wheel', onWheel, { passive: false });
    overlay.addEventListener('contextmenu', onContextMenu);

    return () => {
      observer.disconnect();
      stopWatchingImages();
      stopWatchingFonts();
      stopWatchingMemory();
      stopEstimating();
      overlay.removeEventListener('dragover', onDragOver);
      overlay.removeEventListener('drop', onDrop);
      unsubscribe();
      stopModes();
      stopMedia();
      stopTimeline();
      media.dispose();
      if (canvasMedia.getState().hoverId !== null) setCanvasMedia({ hoverId: null });
      if (frame !== 0) cancelAnimationFrame(frame);
      window.clearTimeout(settle);
      tiles.invalidateAll();
      overlay.removeEventListener('pointerdown', onPointerDown);
      overlay.removeEventListener('mousedown', onMouseDown);
      overlay.removeEventListener('pointermove', onPointerMove);
      overlay.removeEventListener('pointerup', onPointerUp);
      overlay.removeEventListener('pointercancel', onPointerCancel);
      overlay.removeEventListener('pointerleave', onPointerLeave);
      overlay.removeEventListener('wheel', onWheel);
      overlay.removeEventListener('contextmenu', onContextMenu);
      controller.cancel();
      if (context.controller.current === controller) context.controller.current = null;
    };
  }, [store, context]);

  return (
    <div ref={hostRef} className="relative h-full min-w-0 flex-1 overflow-hidden bg-bg">
      <canvas
        lang="en"
        ref={sceneRef}
        className="absolute left-0 top-0 block"
        aria-hidden="true"
        data-simulation={simulation === 'NONE' ? undefined : simulation.toLowerCase()}
        style={simulation === 'NONE' ? undefined : { filter: `url(#ev-vision-${simulation.toLowerCase()})` }}
      />
      {/* Colour-vision simulation (View menu): a colour matrix in linear RGB over the design, never over the editor's own overlays. */}
      <svg width="0" height="0" className="absolute" aria-hidden="true" focusable="false">
        <defs>
          {VISION_SIMULATIONS.filter((kind) => kind !== 'NONE').map((kind) => (
            <filter key={kind} id={`ev-vision-${kind.toLowerCase()}`} colorInterpolationFilters="linearRGB">
              <feColorMatrix type="matrix" values={visionFilterValues(kind as Exclude<typeof kind, 'NONE'>)} />
            </filter>
          ))}
        </defs>
      </svg>
      {simulation !== 'NONE' && (
        <div role="status" className="pointer-events-none absolute left-2 top-2 rounded bg-[var(--ev-elevated)] px-2 py-1 text-[11px] text-dim shadow">
          Simulating {simulation.toLowerCase()}
        </div>
      )}
      <canvas
        lang="en"
        ref={overlayRef}
        className="absolute left-0 top-0 block touch-none outline-none"
        role="application"
        aria-label="Design canvas"
        aria-keyshortcuts="Control+Alt+Z"
        aria-description="Press Ctrl+Alt+Z to turn on screen reader support, which lets the layers be read"
        // With screen reader support on, the mirror stands in for it, and takes the focus it is given.
        aria-hidden={reading ? true : undefined}
        tabIndex={reading ? -1 : 0}
      />
      {reading && <CanvasMirror canvas={overlayRef} />}
      <CanvasCodeLayers />
      <CanvasMediaButtons memory={memory} />
      <FindBar />
      {spacingEdit && (
        <SpacingValueEditor
          key={`${spacingEdit.id}:${spacingEdit.screen.x}:${spacingEdit.screen.y}`}
          store={store}
          request={spacingEdit}
          onDone={() => {
            setSpacingEdit(null);
            overlayRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {labelEdit && (
        <LabelEditor
          key={labelEdit.id}
          store={store}
          label={labelEdit}
          onDone={() => {
            setLabelEdit(null);
            overlayRef.current?.focus({ preventScroll: true });
          }}
        />
      )}
      {editingTextId && (
        <TextEditor key={editingTextId} id={editingTextId} onDone={() => overlayRef.current?.focus({ preventScroll: true })} />
      )}
      {/* Others' cursors and selections, comment pins and threads: DOM laid over the canvases. */}
      <CollabCanvasLayer host={hostRef} />
      {/* A whiteboard's votes, on the layers they are for. */}
      <VotesLayer host={hostRef} />
      {memory !== 'normal' && (
        <div
          role="status"
          className="pointer-events-none absolute bottom-2 left-2 rounded-full bg-panel px-2 py-0.5 text-[11px] text-dim shadow-[var(--ev-shadow-panel)]"
          title={memory === 'critical' ? 'Memory is very high: Evora keeps fewer tiles and draws blurs and shader fills at lower quality.' : 'Memory is high: Evora keeps fewer canvas tiles.'}
        >
          {memory === 'critical' ? 'Reduce memory: effects lowered' : 'Reduce memory: on'}
        </div>
      )}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={menu.items} label="Canvas menu" onClose={() => setMenu(null)} />}
    </div>
  );
}
