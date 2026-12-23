import { useEffect } from 'react';
import { useStore } from 'zustand';
import { codeOf, codePropsOf, getPageIdOf, sameCode } from '../../core';
import { worldToScreen } from '../../engine/viewport';
import { codeRuns, startCode, stopCode } from '../../state/codeLayers';
import { viewModes } from '../../state/viewModes';
import { CodeFrame, placeOf, RunButton } from '../code/CodeFrames';
import { useEditor } from './EditorContext';

/** At most this many selected layers get a button. */
const MOST = 12;

/** The code layers that run on the canvas, and Run and Stop for them and the selected ones. */
export function CanvasCodeLayers() {
  const doc = useEditor((s) => s.doc);
  const pageId = useEditor((s) => s.pageId);
  const selection = useEditor((s) => s.selection);
  const viewport = useEditor((s) => s.viewport);
  const outline = useStore(viewModes, (modes) => modes.outline);
  const { running } = useStore(codeRuns);

  // Code that changed since it was started, or is gone, stops: only what someone chose to run runs.
  useEffect(() => {
    for (const [id, code] of running) {
      const now = codeOf(doc.nodes[id]);
      if (!now || !sameCode(now, code)) stopCode(id);
    }
  }, [doc, running]);
  // Nothing keeps running in a file that is closed.
  useEffect(() => () => stopCode(), []);

  if (outline) return null;
  const origin = worldToScreen(viewport, { x: 0, y: 0 });
  const view = { scale: worldToScreen(viewport, { x: 1, y: 0 }).x - origin.x, x: origin.x, y: origin.y };
  const live = [...running].flatMap(([id, code]) => {
    const now = codeOf(doc.nodes[id]);
    const place = now && sameCode(now, code) && getPageIdOf(doc, id) === pageId ? placeOf(doc, id, view) : null;
    return place ? [{ place, code, props: codePropsOf(doc.nodes[id], code) }] : [];
  });
  const still = selection
    .filter((id) => !running.has(id) && codeOf(doc.nodes[id]))
    .slice(0, MOST)
    .flatMap((id) => placeOf(doc, id, view) ?? []);
  return (
    <>
      {live.map(({ place, code, props }) => (
        <CodeFrame key={place.id} place={place} code={code} props={props} />
      ))}
      {live.map(({ place }) => (
        <RunButton key={place.id} place={place} running onClick={() => stopCode(place.id)} />
      ))}
      {still.map((place) => (
        <RunButton key={place.id} place={place} running={false} onClick={() => startCode(doc, place.id)} />
      ))}
    </>
  );
}
