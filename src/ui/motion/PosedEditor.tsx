import { useMemo, type ReactNode } from 'react';
import { posedStore } from '../../state/motionPose';
import { EditorContext, useEditorContext } from '../editor/EditorContext';

/** What is inside works on the design as the Timeline shows it while auto-keyframing is on (see `state/motionPose.ts`). */
export function PosedEditor({ children }: { children: ReactNode }) {
  const context = useEditorContext();
  const posed = useMemo(() => ({ ...context, store: posedStore(context.store) }), [context]);
  return <EditorContext.Provider value={posed}>{children}</EditorContext.Provider>;
}
