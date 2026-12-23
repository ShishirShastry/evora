import { useEffect, useState } from 'react';
import { codeOf, codePropsOf, getDescendantIds, sameCode, sameCodeProps, STAGE_ID, type Document, type LayerCode, type NodeId } from '../../core';
import { CodeFrame, placeOf, RunButton, type CodePlace, type CodeProps } from '../code/CodeFrames';

/** A code layer on the stage of a prototype, placed in the prototype's own pixels. */
export interface StageCode {
  place: CodePlace;
  code: LayerCode;
  /** What a React component is given, which may change while it runs. */
  props: CodeProps;
}

const byStage = new WeakMap<Document, StageCode[]>();
const NONE: StageCode[] = [];

/** The code layers that show on a stage. Kept for each stage, which is made anew when anything on it changes. */
export function codeOnStage(stage: Document): StageCode[] {
  let out = byStage.get(stage);
  if (!out) {
    out = [];
    for (const id of getDescendantIds(stage, STAGE_ID)) {
      const code = codeOf(stage.nodes[id]);
      const place = code && placeOf(stage, id, { scale: 1, x: 0, y: 0 });
      if (code && place) out.push({ place, code, props: codePropsOf(stage.nodes[id], code) });
    }
    if (out.length === 0) out = NONE;
    byStage.set(stage, out);
  }
  return out;
}

/** Whether two lists would show the same. */
export function samePlaces(a: readonly StageCode[], b: readonly StageCode[]): boolean {
  if (a === b) return true;
  return a.length === b.length && a.every((x, i) => sameCode(x.code, (b[i] as StageCode).code) && sameCodeProps(x.props, (b[i] as StageCode).props) && JSON.stringify(x.place) === JSON.stringify((b[i] as StageCode).place));
}

/** The code layers of a prototype: still until Run is pressed, since a prototype may be opened from anyone's link. */
export function PrototypeCode({ layers, scale }: { layers: readonly StageCode[]; scale: number }) {
  const [started, setStarted] = useState<ReadonlyMap<NodeId, LayerCode>>(new Map());
  // One that leaves the screen, or whose code changes, stops.
  useEffect(() => {
    setStarted((current) => {
      const kept = [...current].filter(([id, code]) => layers.some((layer) => layer.place.id === id && sameCode(layer.code, code)));
      return kept.length === current.size ? current : new Map(kept);
    });
  }, [layers]);
  return (
    <>
      {layers.map(({ place, code, props }) => {
        const { matrix: m, clip } = place;
        const scaled: CodePlace = {
          ...place,
          matrix: { a: m.a * scale, b: m.b * scale, c: m.c * scale, d: m.d * scale, e: m.e * scale, f: m.f * scale },
          clip: clip && { x: clip.x * scale, y: clip.y * scale, width: clip.width * scale, height: clip.height * scale },
        };
        const running = started.get(place.id);
        if (running && sameCode(running, code)) return <CodeFrame key={place.id} place={scaled} code={running} props={props} />;
        return <RunButton key={place.id} place={scaled} running={false} centred onClick={() => setStarted((current) => new Map(current).set(place.id, code))} />;
      })}
    </>
  );
}
