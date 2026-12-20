import { useMemo, type ComponentType } from 'react';
import type { Document, LayerNode } from '../../core';
import { motionCss } from '../../core/prototype/motion';
import { timelineFrameOf } from '../motion/TimelinePanel';
import { Section } from './panelParts';

/**
 * Dev Mode's Motion section (1.1): the keyframe animation of the frame the
 * layer is in, as CSS `@keyframes` and the `animation` that plays them.
 */
export function MotionCodeSection({ doc, layer, Block }: { doc: Document; layer: LayerNode; Block: ComponentType<{ label: string; code: string }> }) {
  const frame = timelineFrameOf(doc, [layer.id]);
  const css = useMemo(() => (frame?.motion && frame.motion.tracks.length > 0 ? motionCss(doc, frame.id, frame.motion) : ''), [doc, frame]);
  if (!frame || !css) return null;
  return (
    <Section title="Motion">
      <Block label={`CSS animation of ${frame.name}`} code={css} />
    </Section>
  );
}
