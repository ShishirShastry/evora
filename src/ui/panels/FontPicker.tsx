import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { fontFamiliesUsed, replaceFontFamily, type Document } from '../../core';
import { availableFonts, isFontAvailable } from '../../engine/text/measure';
import { canListInstalledFonts, embeddedFontFamilies, importFontFile, installedFonts, loadInstalledFonts, onFontListChange } from '../../engine/text/localFonts';
import {
  describeGoogleFamily,
  GOOGLE_CATEGORIES,
  googleFamily,
  googleFontList,
  googleFontsEnabled,
  googleFontStatus,
  loadGoogleFontList,
  onGoogleFontsChange,
  searchGoogleFonts,
  setGoogleFontsEnabled,
  type GoogleCategory,
  type GoogleFamily,
} from '../../engine/text/googleFonts';
import { Dialog } from '../components/Dialog';
import { MIXED, type Mixed } from '../components/Fields';
import { useEditor, useEditorContext } from '../editor/EditorContext';

/** How many families the list shows at once; the search narrows it. */
const SHOWN = 300;

let version = 0;
onFontListChange(() => {
  version++;
});
onGoogleFontsChange(() => {
  version++;
});
const subscribeFontLists = (callback: () => void): (() => void) => {
  const stopLocal = onFontListChange(callback);
  const stopGoogle = onGoogleFontsChange(callback);
  return () => {
    stopLocal();
    stopGoogle();
  };
};
const useFontListVersion = (): number => useSyncExternalStore(subscribeFontLists, () => version);

/** Whether a family can be drawn: bundled, installed, embedded in the file, found by measuring, or a Google font that can still be fetched. */
export function fontIsAvailable(family: string): boolean {
  if (embeddedFontFamilies().has(family) || (installedFonts()?.includes(family) ?? false) || isFontAvailable(family)) return true;
  return googleFontsEnabled() && googleFamily(family) !== null && googleFontStatus(family) !== 'failed';
}

export type FontChoice = { family: string; group: 'file' | 'machine' } | { family: string; group: 'google'; google: GoogleFamily };

/**
 * The families to offer, for a search: the file's own fonts first, then the ones on this machine, then Google Fonts
 * (when `google` is given: the bundled list, optionally one category).
 */
export function fontChoices(used: readonly string[], query: string, google: { families: readonly GoogleFamily[]; category?: GoogleCategory | null } | null = null): FontChoice[] {
  const q = query.trim().toLowerCase();
  const seen = new Set<string>();
  const out: FontChoice[] = [];
  const add = (family: string, group: 'file' | 'machine'): void => {
    if (seen.has(family) || (q && !family.toLowerCase().includes(q))) return;
    seen.add(family);
    out.push({ family, group });
  };
  for (const family of [...used].sort((a, b) => a.localeCompare(b))) add(family, 'file');
  for (const family of embeddedFontFamilies()) add(family, 'file');
  for (const family of availableFonts()) add(family, 'machine');
  for (const family of installedFonts() ?? []) add(family, 'machine');
  if (google) {
    for (const entry of searchGoogleFonts(google.families, query, google.category ?? null)) {
      if (seen.has(entry.family)) continue;
      seen.add(entry.family);
      out.push({ family: entry.family, group: 'google', google: entry });
    }
  }
  return out;
}

/**
 * The font family control: a searchable list with each family shown in its
 * own face. Fonts used in the file come first; the installed fonts of the
 * computer can be added (the browser asks once); a font file can be uploaded
 * and is then embedded in the document, so it opens the same everywhere. A
 * family that cannot be drawn here is marked missing, with a way to replace it
 * throughout the file.
 */
export function FontPicker({ value, onChange }: { value: string | Mixed; onChange: (family: string) => void }) {
  const { store, storage } = useEditorContext();
  const doc = useEditor((s) => s.doc);
  useFontListVersion();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [replacing, setReplacing] = useState(false);
  const [category, setCategory] = useState<GoogleCategory | null>(null);
  const googleOn = googleFontsEnabled();
  useEffect(() => {
    if (open && googleOn) void loadGoogleFontList();
  }, [open, googleOn]);
  const googleList = googleOn ? googleFontList() : null;
  const fileInput = useRef<HTMLInputElement>(null);
  const used = useMemo(() => [...fontFamiliesUsed(doc).keys()], [doc]);
  const choices = open ? fontChoices(used, query, googleList ? { families: googleList, category } : null).slice(0, SHOWN) : [];
  const missing = value !== MIXED && !fontIsAvailable(value);

  const upload = async (files: FileList | null): Promise<void> => {
    let family: string | null = null;
    for (const file of Array.from(files ?? [])) {
      const imported = await importFontFile(storage, file);
      if (!imported) continue;
      family ??= imported.info.font?.family ?? null;
      store.getState().apply('Embed font', (d) => ({ ...d, assets: { ...d.assets, [imported.hash]: imported.info } }));
    }
    if (family) onChange(family);
    setOpen(false);
  };

  return (
    <div className="relative flex min-w-0 flex-1 items-center gap-1">
      <button
        type="button"
        aria-label="Font family"
        aria-haspopup="listbox"
        aria-expanded={open}
        className="ev-field min-w-0 flex-1 truncate text-left"
        style={{ fontFamily: value === MIXED ? undefined : `"${value}", Inter, sans-serif` }}
        onClick={() => setOpen(!open)}
      >
        {value === MIXED ? 'Mixed' : value}
      </button>
      {missing && (
        <button type="button" className="ev-icon-button !w-auto px-1.5 text-[11px] text-[#e5a50a]" title={`${value} is not available here; text uses a fallback. Replace it…`} aria-label="Missing font: replace fonts" onClick={() => setReplacing(true)}>
          ⚠
        </button>
      )}
      {open && (
        <div role="listbox" aria-label="Fonts" className="absolute left-0 top-full z-50 mt-1 flex max-h-80 w-full min-w-[220px] flex-col rounded-md bg-panel p-1 shadow-lg ring-1 ring-black/20">
          <input
            autoFocus
            aria-label="Search fonts"
            className="ev-field mb-1"
            placeholder="Search fonts"
            value={query}
            onChange={(event) => setQuery(event.currentTarget.value)}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === 'Escape') setOpen(false);
              if (event.key === 'Enter' && choices[0]) {
                onChange(choices[0].family);
                setOpen(false);
              }
            }}
          />
          {googleOn && (
            <select aria-label="Google Fonts category" className="ev-field mb-1 text-[11px]" value={category ?? ''} onChange={(event) => setCategory((event.currentTarget.value || null) as GoogleCategory | null)}>
              <option value="">Google Fonts: all categories</option>
              {GOOGLE_CATEGORIES.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {choices.map((choice, index) => (
              <div key={choice.family}>
                {(index === 0 || choices[index - 1]?.group !== choice.group) && <div className="px-2 pt-1 text-[10px] uppercase text-dim">{choice.group === 'file' ? 'In this file' : choice.group === 'google' ? 'Google Fonts' : 'Fonts'}</div>}
                <button
                  type="button"
                  role="option"
                  aria-selected={choice.family === value}
                  className="flex w-full items-center justify-between rounded px-2 py-1 text-left text-[12px] hover:bg-hover"
                  style={{ fontFamily: `"${choice.family}", Inter, sans-serif` }}
                  onClick={() => {
                    onChange(choice.family);
                    setOpen(false);
                  }}
                >
                  <span className="truncate">{choice.family}</span>
                  {choice.group === 'google' ? (
                    <GoogleDetails family={choice.google} />
                  ) : (
                    !fontIsAvailable(choice.family) && <span className="ml-2 text-[10px] text-[#e5a50a]" style={{ fontFamily: 'Inter, sans-serif' }}>missing</span>
                  )}
                </button>
              </div>
            ))}
            {choices.length === 0 && <div className="px-2 py-1 text-[11px] text-dim">No fonts match</div>}
          </div>
          <div className="mt-1 flex gap-1 border-t border-black/10 pt-1">
            {canListInstalledFonts() && installedFonts() === null && (
              <button type="button" className="ev-icon-button !w-auto flex-1 px-2 text-[11px]" onClick={() => void loadInstalledFonts()}>
                Show installed fonts
              </button>
            )}
            <button type="button" className="ev-icon-button !w-auto flex-1 px-2 text-[11px]" title="Upload a font file; it is embedded in this document" onClick={() => fileInput.current?.click()}>
              Upload font…
            </button>
          </div>
          <label className="mt-1 flex items-center gap-1.5 px-1 text-[11px] text-dim" title="Offer and download Google Fonts (from fonts.googleapis.com and fonts.gstatic.com). Fonts already in a file keep working when off.">
            <input type="checkbox" aria-label="Use Google Fonts" checked={googleOn} onChange={(event) => setGoogleFontsEnabled(event.currentTarget.checked)} />
            Google Fonts
          </label>
          <input ref={fileInput} type="file" accept=".ttf,.otf,.woff,.woff2" multiple hidden onChange={(event) => void upload(event.currentTarget.files)} />
        </div>
      )}
      {replacing && <ReplaceFontsDialog doc={doc} onClose={() => setReplacing(false)} onApply={(from, to) => store.getState().apply('Replace fonts', (d) => replaceFontFamily(d, from, to))} />}
    </div>
  );
}

/** A Google family's category and styles or axes, and whether it is downloading or could not be fetched. */
function GoogleDetails({ family }: { family: GoogleFamily }) {
  const status = googleFontStatus(family.family);
  const category = GOOGLE_CATEGORIES.find((entry) => entry.id === family.category)?.label ?? family.category;
  const details = describeGoogleFamily(family);
  return (
    <span className="ml-2 shrink-0 text-[10px] text-dim" style={{ fontFamily: 'Inter, sans-serif' }} title={`${category} · ${details}`}>
      {status === 'loading' ? 'downloading…' : status === 'failed' ? <span className="text-[#e5a50a]">offline</span> : family.axes.some((axis) => axis.tag !== 'ital') ? 'variable' : category.toLowerCase()}
    </span>
  );
}

/** Lists the fonts of the file that cannot be drawn here, each with a replacement to choose; applies them throughout the file in one undo step each. */
export function ReplaceFontsDialog({ doc, onClose, onApply }: { doc: Document; onClose: () => void; onApply: (from: string, to: string) => void }) {
  const used = fontFamiliesUsed(doc);
  const missing = [...used.keys()].filter((family) => !fontIsAvailable(family));
  const offered = availableFonts();
  const [choice, setChoice] = useState<Record<string, string>>({});
  useEffect(() => {
    if (missing.length === 0) onClose();
  }, [missing.length, onClose]);
  return (
    <Dialog
      title="Replace fonts"
      onClose={onClose}
      footer={
        <button
          type="button"
          className="ev-button"
          onClick={() => {
            for (const family of missing) onApply(family, choice[family] ?? offered[0] ?? 'Inter');
            onClose();
          }}
        >
          Replace
        </button>
      }
    >
      <p className="mb-2 text-[12px] text-dim">These fonts are used in this file but are not available here. Text in them is drawn in a fallback.</p>
      {missing.map((family) => (
        <div key={family} className="mb-1 flex items-center gap-2 text-[12px]">
          <span className="flex-1 truncate">
            {family} <span className="text-dim">({used.get(family)} layers)</span>
          </span>
          →
          <select aria-label={`Replacement for ${family}`} className="ev-field flex-1" value={choice[family] ?? offered[0]} onChange={(event) => setChoice({ ...choice, [family]: event.currentTarget.value })}>
            {offered.map((font) => (
              <option key={font} value={font} style={{ fontFamily: font }}>
                {font}
              </option>
            ))}
          </select>
        </div>
      ))}
    </Dialog>
  );
}
