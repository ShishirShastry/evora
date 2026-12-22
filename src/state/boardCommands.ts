/**
 * The tools of whiteboards (sticky note, shape with text, connector). They
 * share keys with tools of design files, so on a whiteboard page a key is
 * looked up here first (`boardCommandForKey`), and `keys` is left empty.
 */
import { pageKindById, type BoardShape } from '../core';
import { boardSettings } from './boardSettings';
import type { Command, KeyLike } from './commands';
import type { EditorState, ToolId } from './editorStore';

export const onWhiteboard = (state: Pick<EditorState, 'doc' | 'pageId'>): boolean => pageKindById(state.doc, state.pageId) === 'WHITEBOARD';

function boardTool(tool: ToolId, label: string, shortcut?: string, shape?: BoardShape): Command {
  return {
    id: shape ? `tool.${tool}.${shape.toLowerCase()}` : `tool.${tool}`,
    label,
    group: 'Tools',
    ...(shortcut ? { shortcut } : {}),
    enabled: (state) => onWhiteboard(state) && !state.readOnly,
    run: ({ store, app }) => {
      app.cancelInteraction();
      if (shape) boardSettings.setState({ shape });
      store.getState().setTool(tool);
    },
  };
}

export const BOARD_COMMANDS: readonly Command[] = [
  boardTool('sticky', 'Sticky note', 'S'),
  boardTool('boardShape', 'Rectangle with text', 'R', 'RECTANGLE'),
  boardTool('boardShape', 'Ellipse with text', 'O', 'ELLIPSE'),
  boardTool('boardShape', 'Rounded rectangle with text', undefined, 'ROUNDED'),
  boardTool('boardShape', 'Diamond with text', undefined, 'DIAMOND'),
  boardTool('connector', 'Connector', 'X'),
];

const KEYS: Readonly<Record<string, string>> = { KeyS: 'tool.sticky', KeyR: 'tool.boardShape.rectangle', KeyO: 'tool.boardShape.ellipse', KeyX: 'tool.connector' };

/** The whiteboard command a key stands for on the page that is shown, if it is a whiteboard. */
export function boardCommandForKey(event: KeyLike, state: Pick<EditorState, 'doc' | 'pageId'>): Command | undefined {
  if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !onWhiteboard(state)) return undefined;
  return BOARD_COMMANDS.find((command) => command.id === KEYS[event.code]);
}
