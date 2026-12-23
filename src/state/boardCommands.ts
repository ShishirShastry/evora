/**
 * The tools of whiteboards (sticky note, shape with text, connector, stamp). They
 * share keys with tools of design files, so on a whiteboard page a key is
 * looked up here first (`boardCommandForKey`), and `keys` is left empty.
 */
import { pageKindById, type BoardShape } from '../core';
import { boardSettings } from './boardSettings';
import type { Command, KeyLike } from './commands';
import type { EditorState, ToolId } from './editorStore';

export const onWhiteboard = (state: Pick<EditorState, 'doc' | 'pageId'>): boolean => pageKindById(state.doc, state.pageId) === 'WHITEBOARD';

function tool(id: ToolId, label: string, shortcut?: string, shape?: BoardShape): Command {
  return {
    id: shape ? `tool.${id}.${shape.toLowerCase()}` : `tool.${id}`,
    label,
    group: 'Tools',
    ...(shortcut ? { shortcut } : {}),
    enabled: (state) => onWhiteboard(state) && !state.readOnly,
    run: ({ store, app }) => {
      app.cancelInteraction();
      if (shape) boardSettings.setState({ shape });
      store.getState().setTool(id);
    },
  };
}

export const BOARD_COMMANDS: readonly Command[] = [
  tool('sticky', 'Sticky note', 'S'),
  tool('boardShape', 'Rectangle with text', 'R', 'RECTANGLE'),
  tool('boardShape', 'Ellipse with text', 'O', 'ELLIPSE'),
  tool('boardShape', 'Rounded rectangle with text', undefined, 'ROUNDED'),
  tool('boardShape', 'Diamond with text', undefined, 'DIAMOND'),
  tool('boardShape', 'Triangle with text', undefined, 'TRIANGLE'),
  tool('boardShape', 'Triangle pointing down with text', undefined, 'TRIANGLE_DOWN'),
  tool('boardShape', 'Parallelogram with text', undefined, 'PARALLELOGRAM'),
  tool('boardShape', 'Trapezoid with text', undefined, 'TRAPEZOID'),
  tool('boardShape', 'Pentagon with text', undefined, 'PENTAGON'),
  tool('boardShape', 'Hexagon with text', undefined, 'HEXAGON'),
  tool('boardShape', 'Octagon with text', undefined, 'OCTAGON'),
  tool('boardShape', 'Star with text', undefined, 'STAR'),
  tool('boardShape', 'Plus with text', undefined, 'PLUS'),
  tool('boardShape', 'Chevron with text', undefined, 'CHEVRON'),
  tool('boardShape', 'Left arrow with text', undefined, 'ARROW_LEFT'),
  tool('boardShape', 'Right arrow with text', undefined, 'ARROW_RIGHT'),
  tool('boardShape', 'Database with text', undefined, 'CYLINDER'),
  tool('boardShape', 'Document with text', undefined, 'DOCUMENT'),
  tool('boardShape', 'Folder with text', undefined, 'FOLDER'),
  tool('boardShape', 'Predefined process with text', undefined, 'PROCESS'),
  tool('boardShape', 'Manual input with text', undefined, 'MANUAL_INPUT'),
  tool('boardShape', 'Shield with text', undefined, 'SHIELD'),
  tool('boardShape', 'Speech bubble with text', undefined, 'SPEECH'),
  tool('connector', 'Connector', 'X'),
  tool('stamp', 'Stamp', 'E'),
];

const KEYS: Readonly<Record<string, string>> = { KeyS: 'tool.sticky', KeyR: 'tool.boardShape.rectangle', KeyO: 'tool.boardShape.ellipse', KeyX: 'tool.connector', KeyE: 'tool.stamp' };

/** The whiteboard command a key stands for on the page that is shown, if it is a whiteboard. */
export function boardCommandForKey(event: KeyLike, state: Pick<EditorState, 'doc' | 'pageId'>): Command | undefined {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !onWhiteboard(state)) return undefined;
  return BOARD_COMMANDS.find((command) => command.id === KEYS[event.code]);
}
