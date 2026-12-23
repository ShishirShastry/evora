import { useEffect, useRef, useState } from 'react';
import { loadReactScript, reactScriptNow } from '../../engine/code/reactRuntime';
import { CODE_SANDBOX, codeDocument, getWorldBounds, getWorldMatrix, isLayer, sameCodeProps, type Document, type CodePropValue, type LayerCode, type NodeId, type Rect } from '../../core';
import { CODE_MESSAGE, codeClicks } from './helper';

/** A matrix with named parts, as CSS has it. */
export interface ScreenMatrix {
  a: number;
  b: number;
  c: number;
  d: number;
  e: number;
  f: number;
}

/** A code layer that shows on the screen: where its box is, and what cuts it off, in screen pixels. */
export interface CodePlace {
  id: NodeId;
  name: string;
  width: number;
  height: number;
  /** The layer's own space (from its top left corner) to the screen. */
  matrix: ScreenMatrix;
  /** The part of the screen its frames let it show in, or null for all of it. */
  clip: Rect | null;
  opacity: number;
}

/** Where a layer is on a screen that shows page space scaled and moved. Null when it, or something it is in, is hidden or cuts it off altogether. */
export function placeOf(doc: Document, id: NodeId, view: { scale: number; x: number; y: number }): CodePlace | null {
  const node = doc.nodes[id];
  if (!isLayer(node)) return null;
  let clip: Rect | null = null;
  let opacity = 1;
  for (let at = doc.nodes[id]; isLayer(at); at = doc.nodes[at.parentId]) {
    if (!at.visible) return null;
    opacity *= at.opacity;
    if (at.id === id || at.type !== 'FRAME' || !at.clipsContent) continue;
    const box = getWorldBounds(doc, at.id);
    if (clip) {
      const x = Math.max(clip.x, box.x);
      const y = Math.max(clip.y, box.y);
      clip = { x, y, width: Math.min(clip.x + clip.width, box.x + box.width) - x, height: Math.min(clip.y + clip.height, box.y + box.height) - y };
    } else clip = box;
  }
  const own = getWorldBounds(doc, id);
  if (clip && (clip.width <= 0 || clip.height <= 0 || own.x >= clip.x + clip.width || own.y >= clip.y + clip.height || own.x + own.width <= clip.x || own.y + own.height <= clip.y)) return null;
  const [a, b, c, d, e, f] = getWorldMatrix(doc, id);
  const { scale } = view;
  return {
    id,
    name: node.name,
    width: node.width,
    height: node.height,
    matrix: { a: a * scale, b: b * scale, c: c * scale, d: d * scale, e: e * scale + view.x, f: f * scale + view.y },
    clip: clip && { x: clip.x * scale + view.x, y: clip.y * scale + view.y, width: clip.width * scale, height: clip.height * scale },
    opacity,
  };
}

/** The middle of a layer's box on the screen. */
export function middleOf(place: CodePlace): { x: number; y: number } {
  const { matrix: m, width, height } = place;
  return { x: (m.a * width) / 2 + (m.c * height) / 2 + m.e, y: (m.b * width) / 2 + (m.d * height) / 2 + m.f };
}

/** A code layer running where it is on the screen: in a frame of its own origin, with no network (src/core/code/codeLayer.ts). */
export function CodeFrame({ place, code, props }: { place: CodePlace; code: LayerCode; props?: CodeProps }) {
  const { clip, matrix: m } = place;
  const [left, top] = clip ? [clip.x, clip.y] : [0, 0];
  return (
    <div className="pointer-events-none absolute" style={clip ? { left, top, width: clip.width, height: clip.height, overflow: 'hidden' } : { left: 0, top: 0 }}>
      <CodeDocument
        title={place.name}
        code={code}
        props={props}
        className="pointer-events-auto absolute left-0 top-0 border-0 bg-white"
        style={{ width: place.width, height: place.height, opacity: place.opacity, transformOrigin: '0 0', transform: `matrix(${m.a}, ${m.b}, ${m.c}, ${m.d}, ${m.e - left}, ${m.f - top})` }}
      />
    </div>
  );
}

/** What a React component is given. */
export type CodeProps = Readonly<Record<string, CodePropValue>>;
const NO_PROPS: CodeProps = {};

/**
 * A frame that runs code. Until the browser has drawn a new frame, which runs
 * in a process of its own, for the first time, it does not know that there is
 * a page to click on there (seen in Chrome 159 for
 * clicks within about a tenth of a second): the click then lands on
 * the frame's element in this page, where a frame that is known never lets
 * one through. Such a click is handed on to the page in the frame, once that
 * has loaded.
 */
export function CodeDocument({ title, code, props = NO_PROPS, helper, className, style, onMessage }: { title: string; code: LayerCode; props?: CodeProps; helper?: string; className?: string; style?: React.CSSProperties; onMessage?: (data: unknown) => void }) {
  const ref = useRef<HTMLIFrameElement>(null);
  const loaded = useRef(false);
  const [first] = useState(props);
  const [script, setScript] = useState(() => (code.react ? reactScriptNow() : ''));
  // Made once: a change of it would start the code again.
  const written = useRef<string | null>(null);
  if (written.current === null && script !== null) written.current = codeDocument(code, codeClicks() + (helper ?? ''), code.react ? { script, props: first } : undefined);
  const source = written.current;
  useEffect(() => {
    if (script !== null) return;
    let open = true;
    void loadReactScript().then(
      (text) => open && setScript(text),
      () => open && onMessage?.({ tag: CODE_MESSAGE, type: 'error', message: 'React could not be loaded. Try again.' }),
    );
    return () => {
      open = false;
    };
  }, [script, onMessage]);
  // Other props reach the running component, which keeps its state.
  const given = useRef(first);
  const latest = useRef(props);
  latest.current = props;
  const give = (): void => {
    if (!loaded.current || !code.react || sameCodeProps(given.current, latest.current)) return;
    given.current = latest.current;
    ref.current?.contentWindow?.postMessage({ tag: CODE_MESSAGE, type: 'props', props: latest.current }, '*');
  };
  useEffect(give);
  const early = useRef<{ x: number; y: number }[]>([]);
  const handOn = (at: { x: number; y: number }): void => {
    // The frame has an origin of its own that no address names.
    if (loaded.current) ref.current?.contentWindow?.postMessage({ tag: CODE_MESSAGE, type: 'click', ...at }, '*');
    else early.current.push(at);
  };
  useEffect(() => {
    if (!onMessage) return;
    const listen = (event: MessageEvent): void => {
      if (event.source && event.source === ref.current?.contentWindow) onMessage(event.data);
    };
    window.addEventListener('message', listen);
    return () => window.removeEventListener('message', listen);
  }, [onMessage]);
  if (source === null) return <div className={className} style={style} />;
  return (
    <iframe
      ref={ref}
      title={title}
      sandbox={CODE_SANDBOX}
      referrerPolicy="no-referrer"
      srcDoc={source}
      className={className}
      style={style}
      onLoad={() => {
        loaded.current = true;
        give();
        for (const at of early.current.splice(0)) handOn(at);
      }}
      // Not for what is under the frame, a canvas or a prototype.
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isTrusted) handOn({ x: event.nativeEvent.offsetX, y: event.nativeEvent.offsetY });
      }}
    />
  );
}

/** Run or Stop, above the top right corner of a layer so that it hides none of it, or in its middle. */
export function RunButton({ place, running, centred = false, onClick }: { place: CodePlace; running: boolean; centred?: boolean; onClick: () => void }) {
  const middle = middleOf(place);
  const { matrix: m } = place;
  const corner = { x: m.a * place.width + m.e, y: m.b * place.width + m.f };
  return (
    <button
      type="button"
      data-code-run={place.id}
      aria-label={`${running ? 'Stop' : 'Run'} ${place.name}`}
      title={running ? 'Stop this code' : 'Run this code'}
      className="absolute flex h-7 items-center justify-center whitespace-nowrap rounded-full bg-black/65 px-3 text-[11px] font-medium text-white shadow hover:bg-black/80"
      style={!centred ? { left: corner.x, top: corner.y, transform: 'translate(-100%, calc(-100% - 6px))' } : { left: middle.x, top: middle.y, transform: 'translate(-50%, -50%)' }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={onClick}
    >
      {running ? 'Stop' : 'Run'}
    </button>
  );
}
