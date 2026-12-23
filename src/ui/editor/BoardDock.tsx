import { useEffect, type ReactNode } from 'react';
import { useStore } from 'zustand';
import { boardSettings } from '../../state/boardSettings';
import { getCommand, type Command } from '../../state/commands';
import type { ToolId } from '../../state/editorStore';
import { CommentToolButton, useReadOnly } from '../collab/EditorChrome';
import { useAccount, useGuest } from '../collab/hooks';
import { BoardButtons } from '../board/BoardPanels';
import { TemplateOffer, TemplatesButton } from '../board/BoardTemplates';
import { useCollab, useCollabState } from '../collab/CollabContext';
import { BoardColors, BoardShapes, BoardStamps, ConnectorRoutes, ShapeIcon } from '../components/BoardOptions';
import { Icon, type IconName } from '../components/Icon';
import { useEditor, useRunCommand } from './EditorContext';

/** The tools someone who may only look and comment can still use. */
const VIEWER_TOOLS: readonly ToolId[] = ['move', 'hand'];

/** The tools of a whiteboard, floating at the foot of the canvas, with the choices of the one in use above them. */
export function BoardDock() {
  const run = useRunCommand();
  const session = useCollab();
  const tool = useEditor((s) => s.tool);
  const commentMode = useCollabState((s) => s.commentMode);
  const readOnly = useReadOnly();
  const settings = useStore(boardSettings);
  const account = useAccount();
  const guest = useGuest();
  // A guest has a name in shared files only.
  const author = account?.user.name ?? (session.docId ? guest?.guest.name : undefined) ?? null;
  useEffect(() => boardSettings.setState({ author }), [author]);
  const groups: { tool: ToolId; icon: IconName | ReactNode; command?: string; label?: string }[][] = [
    [
      { tool: 'move', icon: 'move' },
      { tool: 'hand', icon: 'hand' },
    ],
    [
      { tool: 'sticky', icon: 'sticky' },
      // One button for all shapes: it draws the one chosen last.
      { tool: 'boardShape', icon: <ShapeIcon shape={settings.shape} />, command: `tool.boardShape.${settings.shape.toLowerCase()}`, label: 'Shape with text' },
      { tool: 'connector', icon: 'connector' },
      { tool: 'stamp', icon: 'stamp' },
    ],
    [
      { tool: 'pencil', icon: 'pencil' },
      { tool: 'text', icon: 'text' },
    ],
  ];
  const choices =
    readOnly || commentMode ? null : tool === 'sticky' ? (
      <BoardColors label="Sticky note color" value={settings.stickyColor} onChange={(stickyColor) => boardSettings.setState({ stickyColor })} />
    ) : tool === 'boardShape' ? (
      <>
        <BoardShapes value={settings.shape} onChange={(shape) => boardSettings.setState({ shape })} />
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
        <BoardColors label="Shape color" value={settings.shapeColor} onChange={(shapeColor) => boardSettings.setState({ shapeColor })} />
      </>
    ) : tool === 'connector' ? (
      <ConnectorRoutes value={settings.route} onChange={(route) => boardSettings.setState({ route })} />
    ) : tool === 'stamp' ? (
      <BoardStamps value={settings.stamp} onChange={(stamp) => boardSettings.setState({ stamp })} />
    ) : null;
  return (
    <div className="pointer-events-none absolute inset-x-0 bottom-3 z-20 flex flex-col items-center gap-2">
      {!choices && !commentMode && tool === 'move' && <TemplateOffer />}
      {choices && (
        <div role="group" aria-label="Tool options" className="ev-dock pointer-events-auto flex items-center gap-1 !px-2.5">
          {choices}
        </div>
      )}
      <div role="toolbar" aria-label="Tools" className="ev-dock pointer-events-auto flex items-center gap-0.5">
        {groups.map((group, index) => (
          <div key={index} className="flex items-center gap-0.5">
            {index > 0 && <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />}
            {group.map(({ tool: id, icon, command: commandId, label }) => {
              const command = getCommand(commandId ?? `tool.${id}`) as Command;
              const name = label ?? command.label;
              const disabled = readOnly && !VIEWER_TOOLS.includes(id);
              const tip = command.shortcut ? `${name} (${command.shortcut})` : name;
              return (
                <button
                  key={id}
                  type="button"
                  className="ev-icon-button !h-8 !w-8 !rounded-[9px]"
                  aria-label={name}
                  aria-pressed={tool === id && !commentMode}
                  title={disabled ? `${tip}: you can view and comment on this file` : tip}
                  disabled={disabled}
                  onClick={() => {
                    // Picking up another tool puts the Comment tool down.
                    session.setCommentMode(false);
                    run(command);
                  }}
                >
                  {typeof icon === 'string' ? <Icon name={icon as IconName} /> : icon}
                </button>
              );
            })}
          </div>
        ))}
        <span aria-hidden="true" className="mx-1 h-5 w-px bg-line" />
        <TemplatesButton />
        <CommentToolButton />
        <BoardButtons />
      </div>
    </div>
  );
}
