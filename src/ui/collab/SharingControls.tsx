import { useEffect, useState } from 'react';
import { errorMessage, type EvoraApi } from '../../collab/api';
import type { DocInfo, LinkAccess, Member, Role } from '../../collab/protocol';
import {
  embedCode,
  fromLocalInput,
  parseOrigins,
  sharingApi,
  toLocalInput,
  type AccessRequest,
  type EmbedMode,
  type SharingChanges,
  type SharingSettings,
} from '../../collab/sharing';
import { Icon } from '../components/Icon';
import { Avatar } from './Avatar';
import { RoleSelect } from './Members';
import { copyText } from './hooks';

interface SharingControlsProps {
  api: EvoraApi;
  info: DocInfo;
  /** The role of the person looking: owners and editors change the settings; only an owner transfers the file. */
  role: Role | null;
  linkAccess: LinkAccess;
  /** Where links point (the app's origin). */
  origin: string;
  /** The people who could become the file's owner: its members and its workspace's. */
  people: Member[];
  onInfo: (info: DocInfo) => void;
  /** Someone was given access: the list of people should be read again. */
  onMembersChanged?: () => void;
}

/**
 * The Share dialog's sharing controls, as Figma has them: what the link opens
 * (the file, or its prototype only), a password and an expiry for it, the
 * embed code and the sites that may embed the file, whether viewers may copy,
 * export and use Dev Mode, requests for access to answer, and handing the
 * file to another owner. Shown to owners and editors of a shared file.
 */
export function SharingControls({ api, info, role, linkAccess, origin, people, onInfo, onMembersChanged }: SharingControlsProps) {
  const sharing = sharingApi(api);
  const [settings, setSettings] = useState<SharingSettings | null>(null);
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [origins, setOrigins] = useState('');
  const [embedMode, setEmbedMode] = useState<EmbedMode>('prototype');
  const [transferTo, setTransferTo] = useState('');
  const [confirmTransfer, setConfirmTransfer] = useState(false);
  const manage = role === 'owner' || role === 'editor';

  useEffect(() => {
    if (!manage) return;
    let current = true;
    sharing
      .info(info.id)
      .then((result) => {
        if (!current || !result.settings) return;
        setSettings(result.settings);
        setOrigins(result.settings.embedOrigins.join('\n'));
      })
      // A server without these controls: the dialog is as it was.
      .catch(() => undefined);
    sharing
      .accessRequests(info.id)
      .then((list) => current && Array.isArray(list) && setRequests(list))
      .catch(() => undefined);
    return () => {
      current = false;
    };
    // The client is made anew each render; the file and role are what matter.
  }, [api, info.id, manage]);

  if (!manage || settings === null) return null;

  const save = (changes: SharingChanges, said?: string): void => {
    setError(null);
    setNote(null);
    void sharing
      .update(info.id, changes)
      .then((result) => {
        if (result.settings) setSettings(result.settings);
        if (said) setNote(said);
      })
      .catch((cause: unknown) => setError(errorMessage(cause)));
  };

  const answer = (request: AccessRequest, grant: boolean, grantRole?: Role): void => {
    setError(null);
    void (grant ? sharing.grant(request.id, grantRole) : sharing.deny(request.id))
      .then(() => {
        setRequests((list) => list.filter((item) => item.id !== request.id));
        if (grant) onMembersChanged?.();
      })
      .catch((cause: unknown) => setError(errorMessage(cause)));
  };

  const transfer = (): void => {
    setError(null);
    void sharing
      .transfer(info.id, transferTo)
      .then((updated) => {
        setConfirmTransfer(false);
        setTransferTo('');
        setNote(`${updated.owner.name} now owns this file.`);
        onInfo(updated);
      })
      .catch((cause: unknown) => setError(errorMessage(cause)));
  };

  const code = embedCode(origin, info.id, embedMode);
  const candidates = people.filter((person) => person.user.id !== info.owner.id);
  const linkOn = linkAccess !== 'none';

  return (
    <div className="flex flex-col gap-4" aria-label="Sharing settings">
      {error && (
        <p role="alert" className="m-0 rounded-[8px] bg-danger/10 px-3 py-2 text-danger ring-1 ring-danger/30 ring-inset">
          {error}
        </p>
      )}
      {note && (
        <p role="status" className="m-0 text-success">
          {note}
        </p>
      )}

      {requests.length > 0 && (
        <section aria-label="Requests for access" className="flex flex-col gap-1.5">
          <h3 className="ev-section-title">Requests for access</h3>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0">
            {requests.map((request) => (
              <RequestRow key={request.id} request={request} canMakeOwner={role === 'owner'} onAnswer={answer} />
            ))}
          </ul>
        </section>
      )}

      <section aria-label="Link settings" className="flex flex-col gap-2">
        <h3 className="ev-section-title">Link settings</h3>
        {!linkOn && <p className="m-0 text-[11px] text-dim">These apply once the link is on.</p>}
        <label className="flex items-center justify-between gap-2">
          <span>The link opens</span>
          <select
            aria-label="What the link opens"
            className="ev-field !h-7 !w-auto"
            value={settings.linkScope}
            disabled={linkAccess === 'edit'}
            onChange={(event) => save({ linkScope: event.target.value as 'file' | 'prototype' })}
          >
            <option value="file">The file</option>
            <option value="prototype">The prototype only</option>
          </select>
        </label>
        {linkAccess === 'edit' && <p className="m-0 text-[11px] text-dim">A link that lets anyone edit always opens the file.</p>}

        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!password) return;
            save({ password }, 'Password set. Anyone with the link gives it once.');
            setPassword('');
          }}
        >
          <Icon name="lock" size={14} />
          <input
            className="ev-field !h-7"
            type="password"
            aria-label="Link password"
            autoComplete="new-password"
            placeholder={settings.hasPassword ? 'Password set: type a new one' : 'Password (optional)'}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
          <button type="submit" className="ev-button !h-7 flex-none" disabled={password.length < 4}>
            {settings.hasPassword ? 'Change' : 'Set'}
          </button>
          {settings.hasPassword && (
            <button type="button" className="ev-button !h-7 flex-none" onClick={() => save({ password: null }, 'Password removed.')}>
              Remove
            </button>
          )}
        </form>

        <label className="flex items-center justify-between gap-2">
          <span>Link expires</span>
          <span className="flex items-center gap-1.5">
            <input
              className="ev-field !h-7 !w-auto"
              type="datetime-local"
              aria-label="Link expires at"
              value={toLocalInput(settings.expiresAt)}
              onChange={(event) => {
                const at = fromLocalInput(event.target.value);
                if (at) save({ expiresAt: at });
              }}
            />
            {settings.expiresAt && (
              <button type="button" className="ev-button !h-7 flex-none" onClick={() => save({ expiresAt: null })}>
                Never
              </button>
            )}
          </span>
        </label>
        {settings.expiresAt && Date.parse(settings.expiresAt) <= Date.now() && <p className="m-0 text-[11px] text-danger">The link has expired.</p>}

        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={settings.restrictViewers} onChange={(event) => save({ restrictViewers: event.target.checked })} />
          <span className="flex flex-col">
            <span>Viewers can’t copy, export or use Dev Mode</span>
            <span className="text-[11px] text-dim">Also kept from the developer API and from duplicating the file.</span>
          </span>
        </label>
      </section>

      <section aria-label="Embed" className="flex flex-col gap-2">
        <h3 className="ev-section-title">Embed</h3>
        <label className="flex items-center justify-between gap-2">
          <span>Sites that may embed it</span>
          <select aria-label="Who may embed" className="ev-field !h-7 !w-auto" value={settings.embed} onChange={(event) => save({ embed: event.target.value as SharingSettings['embed'] })}>
            <option value="off">None</option>
            <option value="listed">Only these sites</option>
            <option value="any">Any site</option>
          </select>
        </label>
        {settings.embed === 'listed' && (
          <div className="flex flex-col gap-1">
            <textarea
              className="ev-field !h-auto min-h-[52px] py-1.5"
              aria-label="Allowed sites"
              placeholder={'https://blog.example.com\nhttps://docs.example.com'}
              value={origins}
              onChange={(event) => setOrigins(event.target.value)}
            />
            <button
              type="button"
              className="ev-button !h-7 self-end"
              onClick={() => {
                const parsed = parseOrigins(origins);
                if (parsed.invalid.length > 0) {
                  setError(`Not a site address: ${parsed.invalid.join(', ')} (write it like https://example.com)`);
                  return;
                }
                save({ embedOrigins: parsed.origins }, 'Allowed sites saved.');
              }}
            >
              Save sites
            </button>
          </div>
        )}
        {settings.embed !== 'off' && (
          <>
            <div role="radiogroup" aria-label="Embed what" className="ev-segmented">
              {(['prototype', 'file'] as const).map((mode) => (
                <button key={mode} type="button" role="radio" aria-checked={embedMode === mode} className="ev-segment text-[11.5px]" onClick={() => setEmbedMode(mode)}>
                  {mode === 'prototype' ? 'Prototype' : 'File'}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5">
              <input className="ev-field !h-7 font-mono text-[11px] text-dim" readOnly aria-label="Embed code" value={code} onFocus={(event) => event.currentTarget.select()} />
              <button
                type="button"
                className="ev-button !h-7 flex-none"
                onClick={() => {
                  void copyText(code).then((done) => (done ? setNote('Embed code copied.') : setError('The browser did not allow copying. Select the code and copy it yourself.')));
                }}
              >
                Copy embed code
              </button>
            </div>
            {!linkOn && <p className="m-0 text-[11px] text-dim">An embed shows the file only while its link is on.</p>}
          </>
        )}
      </section>

      {role === 'owner' && (
        <section aria-label="Transfer ownership" className="flex flex-col gap-1.5">
          <h3 className="ev-section-title">Transfer ownership</h3>
          {candidates.length === 0 ? (
            <p className="m-0 text-[11px] text-dim">Invite someone to the file first; then it can be handed to them.</p>
          ) : (
            <div className="flex items-center gap-1.5">
              <select
                aria-label="New owner"
                className="ev-field !h-7"
                value={transferTo}
                onChange={(event) => {
                  setTransferTo(event.target.value);
                  setConfirmTransfer(false);
                }}
              >
                <option value="">Choose a person…</option>
                {candidates.map((person) => (
                  <option key={person.user.id} value={person.user.id}>
                    {person.user.name}
                    {person.user.email ? ` (${person.user.email})` : ''}
                  </option>
                ))}
              </select>
              {confirmTransfer ? (
                <button type="button" className="ev-button ev-button-primary !h-7 flex-none" onClick={transfer}>
                  Yes, transfer
                </button>
              ) : (
                <button type="button" className="ev-button !h-7 flex-none" disabled={!transferTo} onClick={() => setConfirmTransfer(true)}>
                  Transfer
                </button>
              )}
            </div>
          )}
          {confirmTransfer && <p className="m-0 text-[11px] text-dim">They become the file’s owner; you stay on it as an editor.</p>}
        </section>
      )}
    </div>
  );
}

function RequestRow({ request, canMakeOwner, onAnswer }: { request: AccessRequest; canMakeOwner: boolean; onAnswer: (request: AccessRequest, grant: boolean, role?: Role) => void }) {
  const [grantRole, setGrantRole] = useState<Role>(request.role);
  return (
    <li className="flex items-start gap-2">
      <Avatar name={request.user.name} color={request.user.color} picture={request.user.picture} size={24} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{request.user.name}</span>
        {request.user.email && <span className="truncate text-[11px] text-dim">{request.user.email}</span>}
        {request.message && <span className="text-[11px] text-dim">“{request.message}”</span>}
      </span>
      <RoleSelect label={`Role for ${request.user.name}`} value={grantRole} roles={canMakeOwner ? ['owner', 'editor', 'viewer'] : ['editor', 'viewer']} onChange={setGrantRole} />
      <button type="button" className="ev-button ev-button-primary !h-7 flex-none" onClick={() => onAnswer(request, true, grantRole)}>
        Grant
      </button>
      <button type="button" className="ev-button !h-7 flex-none" onClick={() => onAnswer(request, false)}>
        Deny
      </button>
    </li>
  );
}
