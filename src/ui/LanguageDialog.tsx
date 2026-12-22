import { useEffect, useState } from 'react';
import { LANGUAGE_EVENT, openLanguageDialog, saveLanguage, savedLanguage } from '../i18n/language';
import { LANGUAGES, type Language } from '../i18n/languages';
import { desktopBridge } from '../persistence/desktop';
import { Dialog } from './components/Dialog';
import { editorsSettled } from './tabs/editorCache';

/** Opens the language dialog when asked (View ▸ Language…, or the button of the file browser). */
export function LanguageMount() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onOpen = (): void => setOpen(true);
    window.addEventListener(LANGUAGE_EVENT, onOpen);
    return () => window.removeEventListener(LANGUAGE_EVENT, onOpen);
  }, []);
  return open ? <LanguageDialog onClose={() => setOpen(false)} /> : null;
}

/** The language in use, as a button that opens the dialog. */
export function LanguageButton() {
  const tag = savedLanguage();
  return (
    <button type="button" className="ev-button flex-none !px-2.5" aria-label="Language" title="Language" onClick={openLanguageDialog}>
      <span aria-hidden="true">{tag.slice(0, 2).toUpperCase()}</span>
    </button>
  );
}

/** Leaves the open editor, so that what it holds is saved, and then loads the page again at the same address. */
async function reloadSaved(): Promise<void> {
  const address = window.location.hash;
  window.location.hash = '#/';
  // The editor saves as it goes: wait until it is gone, then for its writing to end.
  await new Promise((resolve) => setTimeout(resolve, 50));
  await editorsSettled();
  window.history.replaceState(null, '', address || '#/');
  window.location.reload();
}

/** Chooses the interface's language, on this device. Each language is listed by its own name. */
export function LanguageDialog({ onClose, reload = reloadSaved }: { onClose: () => void; reload?: () => Promise<void> }) {
  const [chosen, setChosen] = useState<Language>(savedLanguage);
  const [busy, setBusy] = useState(false);
  const apply = (): void => {
    if (chosen === savedLanguage()) return onClose();
    setBusy(true);
    saveLanguage(chosen);
    // The desktop app's menus follow at once.
    void desktopBridge()?.setSettings({ language: chosen });
    void reload();
  };
  return (
    <Dialog
      title="Language"
      onClose={onClose}
      width={360}
      footer={
        <>
          <button type="button" className="ev-button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="ev-button ev-button-primary" disabled={busy} onClick={apply}>
            Change language
          </button>
        </>
      }
    >
      <fieldset className="m-0 flex flex-col gap-0.5 border-0 p-0">
        <legend className="sr-only">Language</legend>
        {LANGUAGES.map(({ tag, name }) => (
          <label key={tag} lang={tag} className="flex h-8 cursor-pointer items-center gap-2.5 rounded-[6px] px-2 hover:bg-hover">
            <input type="radio" name="language" value={tag} checked={chosen === tag} data-autofocus={chosen === tag ? true : undefined} onChange={() => setChosen(tag)} />
            {name}
          </label>
        ))}
      </fieldset>
      <p className="m-0 mt-3 text-[11px] leading-relaxed text-dim">Evora saves your work and reloads to change its language. Your designs stay as they are. Texts without a translation are shown in English.</p>
    </Dialog>
  );
}
