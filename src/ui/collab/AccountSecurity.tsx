import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { clearAccount } from '../../collab/account';
import { api as defaultApi, errorMessage, type EvoraApi } from '../../collab/api';
import { Dialog } from '../components/Dialog';
import { Logo } from '../components/Icon';
import { useFocusSoon } from './AccountDialog';

/**
 * The account's own security: a new password, signing out everywhere,
 * deleting the account, and setting a password that was forgotten
 * (`#/reset-password/<token>`). The server's side and its rules are in
 * server/accounts.ts.
 */

const MIN_PASSWORD = 8;

interface PasswordFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  autoComplete: 'current-password' | 'new-password';
  first?: boolean;
}

function PasswordField({ label, value, onChange, autoComplete, first }: PasswordFieldProps) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-dim">{label}</span>
      <input data-autofocus={first ? true : undefined} className="ev-field" type="password" autoComplete={autoComplete} value={value} onChange={(event) => onChange(event.target.value)} />
    </label>
  );
}

const Problem = ({ children }: { children: ReactNode }) => (
  <p role="alert" className="m-0 rounded-[8px] bg-danger/10 px-3 py-2 leading-relaxed text-danger ring-1 ring-danger/30 ring-inset">
    {children}
  </p>
);

/** What is wrong with a new password typed twice, or null. */
function problemWith(password: string, again: string): string | null {
  if (password.length < MIN_PASSWORD) return 'The password must have at least 8 characters.';
  return password === again ? null : 'The two passwords are not the same.';
}

/** Account menu ▸ Change password…: ends every other session of the account. */
export function ChangePasswordDialog({ onClose, onForgot, api = defaultApi }: { onClose: () => void; onForgot: () => void; api?: EvoraApi }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const problem = problemWith(next, again);
    setError(problem);
    if (problem) return;
    setBusy(true);
    api
      .changePassword(current, next)
      .then(() => setDone(true))
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog title="Change password" onClose={onClose} width={380}>
      {done ? (
        <div className="flex flex-col gap-3">
          <p role="status" className="m-0 leading-relaxed">
            Your password is changed. You stay signed in here; every other device is signed out.
          </p>
          <button type="button" className="ev-button ev-button-primary" onClick={onClose}>
            Done
          </button>
        </div>
      ) : (
        <form className="flex flex-col gap-3" onSubmit={submit}>
          <PasswordField first label="Current password" autoComplete="current-password" value={current} onChange={setCurrent} />
          <PasswordField label="New password" autoComplete="new-password" value={next} onChange={setNext} />
          <PasswordField label="New password again" autoComplete="new-password" value={again} onChange={setAgain} />
          <p className="m-0 leading-relaxed text-dim">Every other device is signed out. An account made with Google has no password yet: leave the first field empty, having signed in in the last ten minutes.</p>
          {error && <Problem>{error}</Problem>}
          <button type="submit" className="ev-button ev-button-primary" disabled={busy || !next}>
            Change password
          </button>
          <button type="button" className="ev-button" onClick={onForgot}>
            I forgot my password
          </button>
        </form>
      )}
    </Dialog>
  );
}

/** Account menu ▸ Sign out everywhere…: this device too. */
export function SignOutEverywhereDialog({ onClose, api = defaultApi }: { onClose: () => void; api?: EvoraApi }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title="Sign out everywhere" onClose={onClose} width={380}>
      <div className="flex flex-col gap-3">
        <p className="m-0 leading-relaxed">Sign out on every device you are signed in on, this one too? If someone else may know your password, change it as well.</p>
        {error && <Problem>{error}</Problem>}
        <button
          type="button"
          data-autofocus
          className="ev-button ev-button-primary"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            api
              .logoutEverywhere()
              .then(() => {
                onClose();
                clearAccount();
              })
              .catch((cause: unknown) => {
                setError(errorMessage(cause));
                setBusy(false);
              });
          }}
        >
          Sign out everywhere
        </button>
      </div>
    </Dialog>
  );
}

type Plan = Awaited<ReturnType<EvoraApi['accountDeletion']>>;

/** Account menu ▸ Delete account…: says what goes and what stays, and asks for the password. */
export function DeleteAccountDialog({ onClose, api = defaultApi }: { onClose: () => void; api?: EvoraApi }) {
  const [plan, setPlan] = useState<Plan | null>(null);
  const [password, setPassword] = useState('');
  const [sure, setSure] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let current = true;
    api
      .accountDeletion()
      .then((found) => current && setPlan(found))
      .catch((cause: unknown) => current && setError(errorMessage(cause)));
    return () => {
      current = false;
    };
  }, [api]);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (!sure) return;
    setBusy(true);
    setError(null);
    api
      .deleteAccount(password)
      .then(() => {
        onClose();
        clearAccount();
        window.location.hash = '#/';
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause));
        setBusy(false);
      });
  };
  return (
    <Dialog title="Delete account" onClose={onClose} width={440}>
      <form className="flex flex-col gap-3 leading-relaxed" onSubmit={submit}>
        {plan === null && !error && <p className="m-0 text-dim">Loading…</p>}
        {plan && plan.blocked.length > 0 && (
          <div role="alert" className="flex flex-col gap-1">
            <p className="m-0">Other people work in these workspaces, and you are their only owner. Make someone else an owner first (Members), or delete the workspace:</p>
            <ul className="m-0 pl-5">
              {plan.blocked.map((workspace) => (
                <li key={workspace.id}>
                  <a className="text-accent" href={`#/workspace/${workspace.id}`} onClick={onClose}>
                    {workspace.name}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
        {plan && plan.blocked.length === 0 && (
          <>
            {plan.workspaces.length > 0 && (
              <div>
                <p className="m-0">These workspaces, which only you are in, are deleted with all their files:</p>
                <ul aria-label="Workspaces that are deleted" className="m-0 pl-5">
                  {plan.workspaces.map((workspace) => (
                    <li key={workspace.id}>
                      {workspace.name} <span className="text-dim">({workspace.files === 1 ? '1 file' : `${workspace.files} files`})</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <p className="m-0 text-dim">
              What you published in the Community goes too. Files you made in other people’s workspaces stay there, and your comments stay without your name. Files kept on this device are not touched.
            </p>
            {plan.password ? (
              <PasswordField first label="Your password" autoComplete="current-password" value={password} onChange={setPassword} />
            ) : (
              <p className="m-0 text-dim">You must have signed in with Google in the last ten minutes.</p>
            )}
            <label className="flex items-start gap-2">
              <input type="checkbox" className="mt-[3px]" checked={sure} onChange={(event) => setSure(event.target.checked)} />
              <span>I understand that this cannot be undone</span>
            </label>
            <button type="submit" className="ev-button !text-danger" disabled={busy || !sure || (plan.password && !password)}>
              Delete my account
            </button>
          </>
        )}
        {error && <Problem>{error}</Problem>}
      </form>
    </Dialog>
  );
}

/** "Forgot your password?": a link by email, or how to get one where the server sends none. */
export function ForgotPasswordDialog({ onClose, email: known = '', api = defaultApi }: { onClose: () => void; email?: string; api?: EvoraApi }) {
  const [byEmail, setByEmail] = useState<boolean | null>(null);
  const [email, setEmail] = useState(known);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useFocusSoon(field, byEmail);
  useEffect(() => {
    let current = true;
    api
      .authProviders()
      .then((found) => current && setByEmail(found.resetByEmail === true))
      .catch((cause: unknown) => current && setError(errorMessage(cause)));
    return () => {
      current = false;
    };
  }, [api]);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    api
      .forgotPassword(email.trim())
      .then(() => setSent(true))
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setBusy(false));
  };
  return (
    <Dialog title="Forgot your password?" onClose={onClose} width={380}>
      <div className="flex flex-col gap-3 leading-relaxed">
        {byEmail === false && (
          <p className="m-0">This server does not send email. Ask the person who runs it for a link to set a new password: they can make one for your address, and it works once.</p>
        )}
        {byEmail && sent && (
          <p role="status" className="m-0">
            If there is an account with that address, a link to set a new password is on its way to it. It works once, for one hour. Look in the spam folder too.
          </p>
        )}
        {byEmail && !sent && (
          <form className="flex flex-col gap-3" onSubmit={submit}>
            <label className="flex flex-col gap-1">
              <span className="text-dim">Email</span>
              <input ref={field} className="ev-field" type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
            <button type="submit" className="ev-button ev-button-primary" disabled={busy || !email.trim()}>
              Send me a link
            </button>
          </form>
        )}
        {error && <Problem>{error}</Problem>}
      </div>
    </Dialog>
  );
}

/** `#/reset-password/<token>`: choosing a new password with a one-time link. */
export function ResetPasswordScreen({ token, onHome, api = defaultApi }: { token: string; onHome: () => void; api?: EvoraApi }) {
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  useEffect(() => {
    // The token leaves the address bar and the history.
    if (window.location.hash === `#/reset-password/${token}`) window.history.replaceState(null, '', '#/');
  }, [token]);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const problem = problemWith(next, again);
    setError(problem);
    if (problem) return;
    setBusy(true);
    api
      .resetPassword(token, next)
      .then((answer) => {
        // Whoever was signed in on this device was signed out with every other session of the account.
        clearAccount();
        setEmail(answer.email);
      })
      .catch((cause: unknown) => setError(errorMessage(cause)))
      .finally(() => setBusy(false));
  };
  return (
    <main className="flex h-full items-center justify-center bg-bg p-6">
      <section aria-label="Choose a new password" className="ev-panel flex w-full max-w-[380px] flex-col gap-4 px-8 pb-8 pt-9">
        <Logo size={40} />
        <h1 className="m-0 text-[16px] font-semibold">Choose a new password</h1>
        {email !== null ? (
          <>
            <p role="status" className="m-0 leading-relaxed">
              The password of <span className="break-all font-semibold">{email}</span> is changed, and every device is signed out. Sign in with the new one.
            </p>
            <button type="button" className="ev-button ev-button-primary" onClick={onHome}>
              Go to your files
            </button>
          </>
        ) : (
          <form className="flex flex-col gap-3" onSubmit={submit}>
            <PasswordField first label="New password" autoComplete="new-password" value={next} onChange={setNext} />
            <PasswordField label="New password again" autoComplete="new-password" value={again} onChange={setAgain} />
            {error && <Problem>{error}</Problem>}
            <button type="submit" className="ev-button ev-button-primary" disabled={busy || !next}>
              Set the password
            </button>
            <button type="button" className="ev-button" onClick={onHome}>
              Back to files
            </button>
          </form>
        )}
      </section>
    </main>
  );
}
