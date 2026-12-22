import { useEffect, useRef, useState } from 'react';
import { clearAccount } from '../../collab/account';
import { api } from '../../collab/api';
import { PopupMenu, type MenuItem } from '../components/Menu';
import { AccountDialog, ChangeNameDialog, type AccountMode } from './AccountDialog';
import { AccountSettingsDialog, type AccountSetting } from './AccountSettings';
import { ChangePasswordDialog, DeleteAccountDialog, ForgotPasswordDialog, SignOutEverywhereDialog } from './AccountSecurity';
import { Avatar } from './Avatar';
import { EmailSettingsDialog } from './Email';
import { AccessTokensDialog } from './AccessTokens';
import { useAccount, useGuest } from './hooks';
import { ProfilePictureDialog } from './ProfilePicture';

interface AccountMenuProps {
  /** Smaller, for the editor's panel header. */
  compact?: boolean;
}

/**
 * The person using the application: their avatar with a menu (their name and
 * address, which open Account settings, Change name…, their password, Sign out), or a "Sign in" button when nobody is
 * signed in on this device. A guest sees their guest name and can sign in.
 */
export function AccountMenu({ compact = false }: AccountMenuProps) {
  const account = useAccount();
  const guest = useGuest();
  const button = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [dialog, setDialog] = useState<AccountMode | AccountSetting | 'settings' | 'forgot' | null>(null);
  /** Whether the open dialog came from Account settings, which closing it goes back to. */
  const [fromSettings, setFromSettings] = useState(false);
  const close = (): void => setDialog(fromSettings && dialog !== 'settings' ? 'settings' : null);
  const open = (next: AccountSetting | 'settings'): void => {
    setFromSettings(next === 'settings');
    setDialog(next);
  };
  const signedIn = account !== null;
  useEffect(() => {
    // Signed out: nothing of the account stays open, or comes back at the next sign-in.
    if (signedIn) return;
    setFromSettings(false);
    setDialog((current) => (current === 'signin' || current === 'signup' || current === 'forgot' ? current : null));
  }, [signedIn]);
  const size = compact ? 24 : 28;

  const openMenu = (): void => {
    const rect = button.current?.getBoundingClientRect();
    if (rect) setMenu({ x: Math.max(8, rect.right - 220), y: rect.bottom + 6 });
  };

  const signOut = (): void => {
    // The session ends on the server too; if the server cannot be reached, it is still forgotten here.
    void api
      .logout()
      .catch(() => undefined)
      .finally(() => clearAccount());
  };

  let items: MenuItem[] = [];
  if (account) {
    items = [
      { label: account.user.name, onSelect: () => open('settings') },
      { label: account.user.email, onSelect: () => open('settings') },
      { label: 'Account settings…', onSelect: () => open('settings') },
      { type: 'separator' },
      { label: 'Change name…', onSelect: () => open('name') },
      { label: 'Profile picture…', onSelect: () => open('picture') },
      { label: 'Email settings…', onSelect: () => open('email') },
      { label: 'Access tokens…', onSelect: () => open('tokens') },
      { label: 'Change password…', onSelect: () => open('password') },
      { type: 'separator' },
      { label: 'Sign out', onSelect: signOut },
      { label: 'Sign out everywhere…', onSelect: () => open('everywhere') },
      { label: 'Delete account…', onSelect: () => open('delete') },
    ];
  } else if (guest) {
    items = [
      { label: `${guest.guest.name} (guest)`, disabled: true, onSelect: () => undefined },
      { type: 'separator' },
      { label: 'Sign in…', onSelect: () => setDialog('signin') },
      { label: 'Create an account…', onSelect: () => setDialog('signup') },
    ];
  }

  return (
    <>
      {account || guest ? (
        <button
          ref={button}
          type="button"
          className="flex flex-none items-center justify-center rounded-full border-0 bg-transparent p-0.5 transition-[box-shadow] duration-150 hover:shadow-[0_0_0_2px_var(--ev-ring)]"
          aria-label={account ? `Account: ${account.user.name}` : `Guest: ${guest?.guest.name ?? ''}`}
          aria-haspopup="menu"
          title={account ? `${account.user.name} (you)` : `${guest?.guest.name ?? ''} (you, as a guest)`}
          onClick={openMenu}
        >
          <Avatar name={account ? account.user.name : (guest?.guest.name ?? '')} color={account ? account.user.color : (guest?.guest.color ?? '#0d99ff')} picture={account?.user.picture} size={size} />
        </button>
      ) : (
        <button type="button" className={`ev-button flex-none ${compact ? '!h-7 !px-2.5' : ''}`} onClick={() => setDialog('signin')}>
          Sign in
        </button>
      )}
      {menu && <PopupMenu x={menu.x} y={menu.y} items={items} label="Account" onClose={() => setMenu(null)} />}
      {(dialog === 'signin' || dialog === 'signup') && <AccountDialog mode={dialog} onClose={() => setDialog(null)} />}
      {dialog === 'settings' && account && <AccountSettingsDialog user={account.user} onOpen={setDialog} onSignOut={signOut} onClose={close} />}
      {dialog === 'name' && account && <ChangeNameDialog current={account.user.name} onClose={close} />}
      {dialog === 'picture' && account && <ProfilePictureDialog user={account.user} onClose={close} />}
      {dialog === 'email' && account && <EmailSettingsDialog onClose={close} />}
      {dialog === 'password' && account && <ChangePasswordDialog onClose={close} onForgot={() => setDialog('forgot')} />}
      {dialog === 'forgot' && <ForgotPasswordDialog email={account?.user.email} onClose={close} />}
      {dialog === 'everywhere' && account && <SignOutEverywhereDialog onClose={close} />}
      {dialog === 'delete' && account && <DeleteAccountDialog onClose={close} />}
      {dialog === 'tokens' && account && <AccessTokensDialog onClose={close} />}
    </>
  );
}
