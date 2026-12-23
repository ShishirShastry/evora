import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { approximateMeasurer, documentHasSound, getDescendantIds, getPageIdOf, isLayer, isPage, prototypeFrames, safeFileName, type Document, type NodeId } from '../../core';
import { phrase } from '../../i18n/phrase';
import { exportAnimatedSvg } from '../../engine/export/animatedSvg';
import { ANIMATION_FORMATS, exportAnimation, outputSize, stepperFor, type AnimationFormat, type AnimationProgress } from '../../engine/video/exportAnimation';
import { frameAnimates, frameCount, type AnimationSource } from '../../engine/video/frameSources';
import { canEncodeVideo, type VideoQuality } from '../../engine/video/videoEncoder';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { closeAnimationExport, getAnimationExport, openAnimationExport, subscribeAnimationExport } from '../../state/animationExport';
import { Dialog } from '../components/Dialog';
import { loadSession } from '../prototype/sessionRecorder';
import { formatBytes } from '../panels/exportPreview';
import { useEditor, useEditorContext } from './EditorContext';
import { downloadBytes, exportEnvironment } from './exporting';
import { dateLocale } from '../../i18n/translate';

/**
 * Export animation (File menu, and the Export section of a frame): a
 * frame's Motion timeline with its playing fills and videos, a prototype
 * played from a frame with its interactions clicked in turn, or a session
 * recorded in the prototype viewer, as an MP4, WebM or GIF file, with a
 * progress bar and Cancel. A frame's timeline can also be an animated SVG.
 */

type SourceKind = AnimationSource['kind'];

const FPS_CHOICES = [12, 15, 24, 30, 50, 60];
const SCALES = [0.5, 1, 1.5, 2, 3];

/** The frame on the page a layer is in (itself when it is one), for a prototype's start. */
function topFrameOf(doc: Document, id: NodeId | undefined): NodeId | null {
  let node = id === undefined ? undefined : doc.nodes[id];
  for (let step = 0; node && step < 1000; step++) {
    const parent = doc.nodes[node.parentId ?? ''];
    if (isPage(parent)) return isLayer(node) && node.type === 'FRAME' ? node.id : null;
    node = parent;
  }
  return null;
}

/** The frame to start with: the one asked for, the selected frame (or the frame the selection is in), or the page's first. */
export function initialFrame(doc: Document, pageId: NodeId, asked: NodeId | null, selection: readonly NodeId[]): NodeId | null {
  if (asked && isLayer(doc.nodes[asked])) return asked;
  const first = selection[0];
  const selected = first === undefined ? undefined : doc.nodes[first];
  if (isLayer(selected) && selected.type === 'FRAME') return selected.id;
  return topFrameOf(doc, first) ?? prototypeFrames(doc, pageId)[0]?.id ?? null;
}

const hasClicks = (doc: Document, frameId: NodeId): boolean =>
  [frameId, ...getDescendantIds(doc, frameId)].some((id) => {
    const node = doc.nodes[id];
    return isLayer(node) && node.reactions.some((reaction) => reaction.trigger.type === 'ON_CLICK' || reaction.trigger.type === 'AFTER_DELAY');
  });

export function AnimationExportDialog({ frameId: asked, onClose }: { frameId: NodeId | null; onClose: () => void }) {
  const { storage, images } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const [frameId, setFrameId] = useState<NodeId | null>(() => initialFrame(doc, pageId, asked, selection));
  const frames = useMemo(() => {
    const list = prototypeFrames(doc, frameId ? (getPageIdOf(doc, frameId) ?? pageId) : pageId).map((frame) => ({ id: frame.id, name: frame.name }));
    const own = frameId ? doc.nodes[frameId] : undefined;
    if (own && !list.some((entry) => entry.id === own.id)) list.unshift({ id: own.id, name: own.name });
    return list;
  }, [doc, pageId, frameId]);
  const startId = topFrameOf(doc, frameId ?? undefined);
  const session = useMemo(() => (startId ? loadSession(startId) : null), [startId]);
  const moves = frameId ? frameAnimates(doc, frameId) : { motion: false, fills: false, sound: false };
  const clicks = startId ? hasClicks(doc, startId) : false;
  const videoOk = canEncodeVideo();

  const [kind, setKind] = useState<SourceKind>(() => (moves.motion || moves.sound || moves.fills || !clicks ? 'FRAME' : 'PROTOTYPE'));
  const [chosenFormat, setFormat] = useState<AnimationFormat | 'SVG'>(() => (videoOk ? 'MP4' : 'GIF'));
  // SVG is only for a frame's timeline.
  const svgOk = kind === 'FRAME' && moves.motion;
  const format = chosenFormat === 'SVG' && !svgOk ? 'GIF' : chosenFormat;
  const [fps, setFps] = useState(30);
  const [scale, setScale] = useState(1);
  const [quality, setQuality] = useState<VideoQuality>('NORMAL');
  const [dither, setDither] = useState(false);
  const [loop, setLoop] = useState(true);
  const [showTaps, setShowTaps] = useState(true);
  const [seconds, setSeconds] = useState<string>('');
  const [progress, setProgress] = useState<AnimationProgress | null>(null);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const source: AnimationSource | null =
    kind === 'FRAME' ? (frameId ? { kind, frameId } : null) : kind === 'PROTOTYPE' ? (startId ? { kind, startId } : null) : session ? { kind, session } : null;
  const measurer = useMemo(() => getBrowserMeasurer() ?? approximateMeasurer, []);
  // The source's own length and size, worked out once per source (a prototype walk is played through to time it).
  const natural = useMemo(() => {
    if (!source) return null;
    try {
      const stepper = stepperFor(doc, source, measurer);
      return { duration: stepper.duration, size: stepper.size };
    } catch {
      return null;
    }
  }, [doc, kind, frameId, startId, session, measurer]);
  useEffect(() => {
    if (natural) setSeconds(String(Math.round(natural.duration / 100) / 10));
  }, [natural]);

  const busy = progress !== null;
  const duration = Math.max(0.1, Number.parseFloat(seconds) || (natural ? natural.duration / 1000 : 3)) * 1000;
  const pixels = natural ? outputSize(natural.size, scale, format !== 'GIF' && format !== 'SVG') : null;
  const vector = format === 'SVG';
  // A prototype can go to any frame that has sound.
  const silent = (format === 'GIF' || vector) && (kind === 'FRAME' ? moves.sound : documentHasSound(doc));
  const formatLabel = vector ? 'SVG' : (ANIMATION_FORMATS.find((entry) => entry.id === format)?.label ?? format);
  const effectiveFps = format === 'GIF' ? Math.min(50, fps) : fps;
  const name = frameId ? (doc.nodes[frameId]?.name ?? 'animation') : 'animation';

  const exportSvgFile = async (signal: AbortSignal, id: NodeId) => {
    const { file, warnings } = await exportAnimatedSvg(
      doc,
      { frameId: id, duration, fps: effectiveFps, loop, scale, name: safeFileName(name) || 'animation' },
      exportEnvironment(storage, images),
      { signal, onProgress: (frame, of) => setProgress({ frame, frames: of, fraction: (frame / of) * 0.95, stage: 'PAINTING' }) },
    );
    return { ...file, note: ['plays by itself', ...warnings.map((warning) => warning.replace(/\.$/, ''))].join('; ') };
  };

  const run = (): void => {
    if (!source || busy) return;
    const controller = new AbortController();
    abort.current = controller;
    setResult(null);
    setProgress({ frame: 0, frames: frameCount(duration, effectiveFps), fraction: 0, stage: 'PAINTING' });
    const made: Promise<{ name: string; mimeType: string; bytes: Uint8Array; width: number; height: number; note: string }> = format === 'SVG' && frameId ? exportSvgFile(controller.signal, frameId) : exportAnimation(
      doc,
      { source, format: format as AnimationFormat, fps: effectiveFps, duration, scale, quality, dither, loop, showTaps, name: kind === 'FRAME' ? name : `${name} prototype` },
      {
        measurer,
        images,
        load: (hash) => storage.loadAsset(hash),
        createCanvas(width, height) {
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          return canvas;
        },
      },
      { signal: controller.signal, onProgress: setProgress },
    ).then((file) => ({ ...file, note: [`${file.frames} frames`, ...(file.soundCodec ? ['with sound'] : []), ...file.warnings.map((warning) => warning.replace(/\.$/, ''))].join('; ') }));
    made
      .then((file) => {
        downloadBytes(file.name, file.mimeType, file.bytes);
        setResult({ ok: true, text: phrase(`Saved ${file.name}: ${file.note}, ${file.width} × ${file.height}, ${formatBytes(file.bytes.length)}.`) });
      })
      .catch((error: unknown) => {
        const cancelled = error instanceof Error && error.name === 'AbortError';
        setResult({ ok: cancelled, text: cancelled ? 'Cancelled.' : error instanceof Error ? error.message : 'The export failed.' });
      })
      .finally(() => {
        abort.current = null;
        setProgress(null);
      });
  };

  const radio = (value: SourceKind, label: string, enabled: boolean, note: string) => (
    <label className={`flex items-start gap-2 rounded-[8px] px-2 py-1.5 ${enabled ? 'cursor-pointer hover:bg-hover' : 'text-dim'}`}>
      <input type="radio" name="animation-source" className="mt-0.5" checked={kind === value} disabled={!enabled || busy} onChange={() => setKind(value)} />
      <span className="flex flex-col">
        <span>{label}</span>
        <span className="text-[11px] text-faint">{note}</span>
      </span>
    </label>
  );

  return (
    <Dialog
      title="Export animation"
      width={500}
      onClose={() => {
        abort.current?.abort();
        onClose();
      }}
      footer={
        <>
          {busy ? (
            <button type="button" className="ev-button" onClick={() => abort.current?.abort()}>
              Cancel
            </button>
          ) : (
            <button type="button" className="ev-button" onClick={onClose}>
              Close
            </button>
          )}
          <button type="button" className="ev-button ev-button-primary" data-autofocus disabled={busy || !source || (format !== 'GIF' && !vector && !videoOk)} onClick={run}>
            {busy ? 'Exporting…' : `Export ${formatLabel}`}
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-3 text-[12px]">
        <label className="flex items-center gap-2">
          <span className="w-20 flex-none text-dim">Frame</span>
          <select aria-label="Frame" className="ev-field min-w-0 flex-1" value={frameId ?? ''} disabled={busy} onChange={(event) => setFrameId(event.currentTarget.value || null)}>
            {frames.length === 0 && <option value="">No frames on this page</option>}
            {frames.map((frame) => (
              <option key={frame.id} value={frame.id}>
                {frame.name}
              </option>
            ))}
          </select>
        </label>
        <fieldset className="m-0 flex flex-col gap-0.5 border-0 p-0" aria-label="What to export">
          {radio('FRAME', 'Frame animation', frameId !== null, moves.motion ? 'Its timeline, with shader fills, videos and GIFs playing.' : moves.sound ? 'The sound on its timeline, with a still picture.' : moves.fills ? 'Its shader fills, videos and GIFs playing.' : 'It has no timeline or moving fills: a still video.')}
          {radio('PROTOTYPE', 'Prototype flow', startId !== null, clicks ? 'Played from this frame: each interaction clicked in turn, with its transition.' : 'No click interactions start here.')}
          {radio('SESSION', 'Recorded session', session !== null, session ? `Recorded ${new Date(session.recordedAt).toLocaleString(dateLocale())}, ${Math.round(session.duration / 1000)} s.` : 'Present the prototype from this frame and press Record to make one.')}
        </fieldset>
        <div className="grid grid-cols-2 gap-x-4 gap-y-2">
          <label className="flex items-center gap-2">
            <span className="w-20 flex-none text-dim">Format</span>
            <select aria-label="Format" className="ev-field min-w-0 flex-1" value={format} disabled={busy} onChange={(event) => setFormat(event.currentTarget.value as AnimationFormat | 'SVG')}>
              {ANIMATION_FORMATS.map((entry) => (
                <option key={entry.id} value={entry.id} disabled={entry.id !== 'GIF' && !videoOk}>
                  {entry.label}
                </option>
              ))}
              <option value="SVG" disabled={!svgOk}>
                SVG (animated)
              </option>
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="w-20 flex-none text-dim">Frame rate</span>
            <select aria-label="Frame rate" className="ev-field min-w-0 flex-1" value={fps} disabled={busy} onChange={(event) => setFps(Number(event.currentTarget.value))}>
              {FPS_CHOICES.map((value) => (
                <option key={value} value={value} disabled={format === 'GIF' && value > 50}>
                  {value} fps
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="w-20 flex-none text-dim">Size</span>
            <select aria-label="Size" className="ev-field min-w-0 flex-1" value={scale} disabled={busy} onChange={(event) => setScale(Number(event.currentTarget.value))}>
              {SCALES.map((value) => (
                <option key={value} value={value}>
                  {value}x
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2">
            <span className="w-20 flex-none text-dim">Duration</span>
            <input aria-label="Duration in seconds" className="ev-field min-w-0 flex-1" inputMode="decimal" value={seconds} disabled={busy} onChange={(event) => setSeconds(event.currentTarget.value)} />
            <span className="text-faint">s</span>
          </label>
          {format === 'GIF' || vector ? (
            <>
              {!vector && (
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={dither} disabled={busy} onChange={(event) => setDither(event.currentTarget.checked)} />
                  <span>Dither colours</span>
                </label>
              )}
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={loop} disabled={busy} onChange={(event) => setLoop(event.currentTarget.checked)} />
                <span>Loop</span>
              </label>
            </>
          ) : (
            <label className="flex items-center gap-2">
              <span className="w-20 flex-none text-dim">Quality</span>
              <select aria-label="Quality" className="ev-field min-w-0 flex-1" value={quality} disabled={busy} onChange={(event) => setQuality(event.currentTarget.value as VideoQuality)}>
                <option value="NORMAL">Normal</option>
                <option value="HIGH">High</option>
              </select>
            </label>
          )}
          {kind !== 'FRAME' && (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={showTaps} disabled={busy} onChange={(event) => setShowTaps(event.currentTarget.checked)} />
              <span>Show taps</span>
            </label>
          )}
        </div>
        <p className="m-0 text-[11px] text-faint">
          {pixels ? `${pixels.width} × ${pixels.height} px, ${frameCount(duration, effectiveFps)} frames.` : 'Choose a frame.'}
          {silent && ` ${formatLabel} files have no sound: export an MP4 or WebM video to keep it.`}
          {!videoOk && ' This browser cannot encode video (no WebCodecs); GIF still works.'}
        </p>
        {progress && (
          <div className="flex items-center gap-2">
            <progress aria-label="Export progress" className="h-2 flex-1" max={1} value={progress.fraction} />
            <span role="status" className="w-28 flex-none text-right text-[11px] text-dim">
              {progress.stage === 'FINISHING' ? 'Finishing…' : `Frame ${progress.frame} of ${progress.frames}`}
            </span>
          </div>
        )}
        {result && (
          <p role="status" aria-label="Animation export result" className={`m-0 text-[11px] ${result.ok ? 'text-dim' : 'text-[#e5484d]'}`}>
            {result.text}
          </p>
        )}
      </div>
    </Dialog>
  );
}

/** Mounted once in the editor: shows the dialog while it is open. */
export function AnimationExportHost() {
  const state = useSyncExternalStore(subscribeAnimationExport, getAnimationExport, getAnimationExport);
  if (!state.open) return null;
  return <AnimationExportDialog frameId={state.frameId} onClose={closeAnimationExport} />;
}

/** The Export section's entry for a frame. */
export function AnimationExportButton({ frameId }: { frameId: NodeId }) {
  return (
    <button type="button" className="ev-button !h-7 min-w-0" title="Export the frame's animation, or its prototype, as MP4, WebM, GIF or SVG" onClick={() => openAnimationExport(frameId)}>
      <span className="min-w-0 truncate">Export animation…</span>
    </button>
  );
}
