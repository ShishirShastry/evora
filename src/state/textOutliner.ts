import { forgetTextOutlines, networkFromSubpaths, setTextOutliner, type TextMeasurer } from '../core';
import { textStylesOf } from '../engine/export/fontExport';
import { onFontDataChange, prepareFontData } from '../engine/text/fontData';
import { subpathsOf, textOutline } from './outlineText';

/**
 * Lets boolean groups use the letters of text layers. A font that is not here
 * yet is asked for; when it arrives the editor fits its text again
 * (`refitText`), which brings the boolean groups up to date too. Returns what
 * undoes it.
 */
export function provideTextOutlines(measurer: TextMeasurer): () => void {
  setTextOutliner((node) => {
    const commands = textOutline(node, measurer);
    if (commands) return networkFromSubpaths(subpathsOf(commands));
    // Asking again for a font that was asked for already does nothing.
    void prepareFontData(textStylesOf({ nodes: { [node.id]: node } } as never, [node.id]));
    return null;
  });
  const stop = onFontDataChange(forgetTextOutlines);
  return () => {
    stop();
    setTextOutliner(null);
  };
}
