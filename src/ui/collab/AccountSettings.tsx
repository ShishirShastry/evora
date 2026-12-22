import type { User } from '../../collab/protocol';
import { Dialog } from '../components/Dialog';
import { Avatar } from './Avatar';

/** What a row of the settings opens, by its name in the account menu. */
export type AccountSetting = 'name' | 'picture' | 'email' | 'password' | 'tokens' | 'everywhere' | 'delete';

interface AccountSettingsDialogProps {
  user: User;
  onOpen: (setting: AccountSetting) => void;
  onSignOut: () => void;
  onClose: () => void;
}

function Row({ title, detail, action, danger = false, onClick }: { title: string; detail: string; action: string; danger?: boolean; onClick: () => void }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="m-0 text-[12.5px] font-medium text-ink">{title}</p>
        <p className="m-0 mt-0.5 break-words text-[11.5px] leading-snug text-dim">{detail}</p>
      </div>
      <button type="button" className={`ev-button flex-none ${danger ? 'ev-button-danger' : ''}`} onClick={onClick}>
        {action}
      </button>
    </li>
  );
}

/** Account settings: everything about the account in one place. Opened from the name at the top of the account menu. */
export function AccountSettingsDialog({ user, onOpen, onSignOut, onClose }: AccountSettingsDialogProps) {
  return (
    <Dialog title="Account settings" onClose={onClose} width={480}>
      <div className="mb-2 flex items-center gap-3">
        <Avatar name={user.name} color={user.color} picture={user.picture} size={48} />
        <div className="min-w-0">
          <p className="m-0 truncate text-[15px] font-semibold text-ink">{user.name}</p>
          <p className="m-0 truncate text-dim">{user.email}</p>
        </div>
      </div>
      <ul aria-label="Settings" className="m-0 flex list-none flex-col divide-y divide-line p-0">
        <Row title="Name" detail="What others see on your cursor, comments and files." action="Change name…" onClick={() => onOpen('name')} />
        <Row title="Picture" detail="Shown in place of your initials." action="Profile picture…" onClick={() => onOpen('picture')} />
        <Row title="Email" detail="Choose which emails you get." action="Email settings…" onClick={() => onOpen('email')} />
        <Row title="Password" detail="Needed to sign in on another device." action="Change password…" onClick={() => onOpen('password')} />
        <Row title="Access tokens" detail="Let your own scripts and tools use your account." action="Access tokens…" onClick={() => onOpen('tokens')} />
        <Row title="This device" detail="Files on this device stay when you sign out." action="Sign out" onClick={onSignOut} />
        <Row title="All devices" detail="Ends every session of your account, here too." action="Sign out everywhere…" onClick={() => onOpen('everywhere')} />
        <Row title="Delete account" detail="Removes your account for good." action="Delete account…" danger onClick={() => onOpen('delete')} />
      </ul>
    </Dialog>
  );
}
