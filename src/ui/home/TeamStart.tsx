import type { ServerStatus } from '../../collab/serverStatus';
import { desktopBridge } from '../../persistence/desktop';
import { Dialog } from '../components/Dialog';
import { Icon, type IconName } from '../components/Icon';

const GUIDE = 'https://github.com/ShishirShastry/evora/blob/main/docs/self-hosting.md';

/** Asks the desktop app's part of the page (DesktopMount) to open its Collaboration settings. */
export const COLLABORATION_SETTINGS_EVENT = 'evora:collaboration-settings';

const POINTS: readonly { icon: IconName; text: string }[] = [
  { icon: 'users', text: 'Edit the same file together, and see each other’s cursors' },
  { icon: 'comment', text: 'Comment on designs and mention people' },
  { icon: 'link', text: 'Share a file or a prototype with a link' },
];

/**
 * What working together needs, for someone who asks for it (or to sign in)
 * where there is no team server yet: the way to set one up, not an error.
 */
export function TeamDialog({ status, onClose, onRetry }: { status: Exclude<ServerStatus, 'ready'>; onClose: () => void; onRetry: () => void }) {
  const desktop = desktopBridge() !== null;
  const settings = (): void => {
    onClose();
    window.dispatchEvent(new Event(COLLABORATION_SETTINGS_EVENT));
  };
  const gone = status === 'unreachable';
  return (
    <Dialog
      title={gone ? 'Your team server does not answer' : 'Work with your team'}
      onClose={onClose}
      width={460}
      footer={
        <>
          <button type="button" className="ev-button" onClick={onClose}>
            Not now
          </button>
          {(gone || !desktop) && (
            <button type="button" className="ev-button" onClick={onRetry}>
              Try again
            </button>
          )}
          {desktop ? (
            <button type="button" data-autofocus className="ev-button ev-button-primary" onClick={settings}>
              {gone ? 'Open Collaboration settings' : 'Set up a team server'}
            </button>
          ) : (
            <a data-autofocus className="ev-button ev-button-primary no-underline" href={GUIDE} target="_blank" rel="noreferrer">
              How to run a team server
            </a>
          )}
        </>
      }
    >
      {gone ? (
        <p className="m-0 leading-relaxed text-dim">Accounts and shared files are on your team server, which may be switched off or on another network. Files on this device work without it.</p>
      ) : (
        <div className="flex flex-col gap-4">
          <p className="m-0 leading-relaxed text-dim">
            {desktop
              ? 'Accounts and shared files are kept on a team server that you or your team runs. You can run one on this computer in a few seconds, or connect to one that your team already has. It is free.'
              : 'Accounts and shared files are kept on a team server, and this copy of Evora has none. Anyone can run one, for free. If your team has one, open its address instead.'}
          </p>
          <ul className="m-0 flex list-none flex-col gap-2.5 p-0">
            {POINTS.map(({ icon, text }) => (
              <li key={text} className="flex items-center gap-2.5 text-ink">
                <span aria-hidden="true" className="flex text-accent">
                  <Icon name={icon} />
                </span>
                {text}
              </li>
            ))}
          </ul>
          <p className="m-0 text-[11.5px] leading-relaxed text-dim">You do not need any of this to design: files on this device work without an account.</p>
        </div>
      )}
    </Dialog>
  );
}
