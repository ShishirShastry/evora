/**
 * The tools that work on what is already drawn, and the arrow: Arrow
 * (Shift+L), Paint bucket (Shift+B), Eraser (E) and Knife (X). Spread into
 * `COMMANDS` by commands.ts.
 */
import type { Command } from './commands';
import type { ToolId } from './editorStore';

function tool(id: ToolId, label: string, shortcut: string, key: { code: string; shift?: boolean }): Command {
  return {
    id: `tool.${id}`,
    label,
    group: 'Tools',
    shortcut,
    keys: [key],
    run: ({ store, app }) => {
      app.cancelInteraction();
      store.getState().setTool(id);
    },
  };
}

export const VECTOR_COMMANDS: readonly Command[] = [
  tool('arrow', 'Arrow', 'Shift+L', { code: 'KeyL', shift: true }),
  tool('bucket', 'Paint bucket', 'Shift+B', { code: 'KeyB', shift: true }),
  tool('eraser', 'Eraser', 'E', { code: 'KeyE' }),
  tool('cut', 'Knife', 'X', { code: 'KeyX' }),
];
