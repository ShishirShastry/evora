import { useMemo, useState, type ComponentType } from 'react';
import { motionCss, motionJavaScript, motionJson, motionReact, type Document, type LayerNode, type Motion, type NodeId, type TextMeasurer } from '../../core';
import { getBrowserMeasurer } from '../../engine/text/measure';
import { timelineFrameOf } from '../../state/motionPose';
import { Section } from './panelParts';

type MotionCode = 'CSS' | 'REACT' | 'JS' | 'JSON';
const CODES: Record<MotionCode, { label: string; write: (doc: Document, frameId: NodeId, motion: Motion, measurer?: TextMeasurer) => string }> = {
  CSS: { label: 'CSS', write: (doc, frameId, motion, measurer) => motionCss(doc, frameId, motion, null, measurer) },
  REACT: { label: 'React (Motion)', write: motionReact },
  JS: { label: 'JavaScript (Motion)', write: motionJavaScript },
  JSON: { label: 'JSON', write: motionJson },
};

/** The kind of code last chosen, kept while the window is open. */
let lastCode: MotionCode = 'CSS';

/**
 * Dev Mode's Motion section: the keyframe animation of the frame the layer
 * is in, as CSS `@keyframes` and the `animation` that plays them, as code
 * for the Motion library (React or plain JavaScript), or as JSON.
 */
export function MotionCodeSection({ doc, layer, Block }: { doc: Document; layer: LayerNode; Block: ComponentType<{ label: string; code: string }> }) {
  const frame = timelineFrameOf(doc, [layer.id]);
  const [kind, setKind] = useState<MotionCode>(lastCode);
  const code = useMemo(() => (frame?.motion && frame.motion.tracks.length > 0 ? CODES[kind].write(doc, frame.id, frame.motion, getBrowserMeasurer() ?? undefined) : ''), [doc, frame, kind]);
  if (!frame || !code) return null;
  return (
    <Section title="Motion">
      <select
        aria-label="Animation code"
        className="ev-field"
        value={kind}
        onChange={(event) => {
          lastCode = event.currentTarget.value as MotionCode;
          setKind(lastCode);
        }}
      >
        {(Object.keys(CODES) as MotionCode[]).map((entry) => (
          <option key={entry} value={entry}>
            {CODES[entry].label}
          </option>
        ))}
      </select>
      <Block label={`${CODES[kind].label} animation of ${frame.name}`} code={code} />
    </Section>
  );
}
