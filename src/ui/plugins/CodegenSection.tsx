/**
 * Codegen plugins in Dev Mode's Inspect: their languages in the language
 * menu (a "Plugins" group beside the built-in languages), and, when one is
 * chosen, the sections of code the plugin writes for the selected layer with
 * its preferences under them. The plugin runs in its own sandbox (started by
 * `PluginsMount`, see `src/plugins/codegen.ts`).
 */
import { useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import { loadSavedPreferences, pluginLanguages, preferencesFor, resolvePreferences, saveSavedPreferences, type CodegenResult, type PluginLanguage } from '../../plugins/codegen';
import { useEditor } from '../editor/EditorContext';
import { CodeBlock, EMPTY, NOTE } from '../panels/inspectParts';
import { codegenStore, bumpCodegen, setCodegenChoice } from './codegenState';
import { pluginsStore } from './state';

/** The languages of the installed, enabled codegen plugins. */
export function usePluginLanguages(): PluginLanguage[] {
  const installed = useStore(pluginsStore, (s) => s.installed);
  return useMemo(() => pluginLanguages(installed), [installed]);
}

/** The plugin language Inspect shows, if one is chosen and its plugin is still installed and on. */
export function useActivePluginLanguage(): PluginLanguage | null {
  const languages = usePluginLanguages();
  const choice = useStore(codegenStore, (s) => s.choice);
  return choice ? (languages.find((l) => l.pluginId === choice.pluginId && l.value === choice.value) ?? null) : null;
}

/** The options of the language menu for plugin languages: nothing when no codegen plugin is installed. */
export function PluginLanguageOptions({ languages }: { languages: PluginLanguage[] }) {
  if (languages.length === 0) return null;
  return (
    <optgroup label="Plugins">
      {languages.map((language) => (
        <option key={language.key} value={language.key}>
          {language.label}
        </option>
      ))}
    </optgroup>
  );
}

/** Chooses a language from the menu's value: a plugin's (its key) or, with null, a built-in one. */
export function choosePluginLanguage(language: PluginLanguage | null): void {
  setCodegenChoice(language ? { pluginId: language.pluginId, value: language.value } : null);
}

type Output = { status: 'loading' } | { status: 'done'; results: CodegenResult[] } | { status: 'error'; message: string };

/** The code a plugin writes for a layer, and its preferences. */
export function CodegenOutput({ layerId, language }: { layerId: string; language: PluginLanguage }) {
  const doc = useEditor((s) => s.doc);
  const actions = useStore(pluginsStore, (s) => s.actions);
  const record = useStore(pluginsStore, (s) => s.installed.find((r) => r.id === language.pluginId));
  const refresh = useStore(codegenStore, (s) => s.refresh[language.pluginId] ?? 0);
  const [output, setOutput] = useState<Output>({ status: 'loading' });

  useEffect(() => {
    if (!actions?.codegen) {
      setOutput({ status: 'error', message: 'Plugins are not available here.' });
      return;
    }
    let live = true;
    setOutput((previous) => (previous.status === 'done' ? previous : { status: 'loading' }));
    // A short wait, so that a drag or typing asks once when it stops.
    const timer = setTimeout(() => {
      actions.codegen!(language.pluginId, layerId, language.value).then(
        (results) => live && setOutput({ status: 'done', results }),
        (error: unknown) => live && setOutput({ status: 'error', message: error instanceof Error ? error.message : String(error) }),
      );
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [actions, doc, layerId, language.pluginId, language.value, refresh]);

  const manifest = record?.bundle.manifest;
  return (
    <>
      {output.status === 'loading' && <p className={NOTE}>Asking {language.pluginName}…</p>}
      {output.status === 'error' && (
        <p role="alert" className="m-0 leading-[1.45] text-danger">
          {language.pluginName}: {output.message}
        </p>
      )}
      {output.status === 'done' && output.results.length === 0 && <p className={EMPTY}>{language.pluginName} wrote no code for this layer.</p>}
      {output.status === 'done' && output.results.map((result, index) => <CodeBlock key={`${index}:${result.title}`} label={`${result.title} (${language.label})`} code={result.code} />)}
      {manifest && <CodegenPreferencesView pluginId={language.pluginId} language={language.value} manifest={manifest} />}
      <p className={NOTE}>Written by the plugin {language.pluginName}.</p>
    </>
  );
}

function CodegenPreferencesView({ pluginId, language, manifest }: { pluginId: string; language: string; manifest: Parameters<typeof preferencesFor>[0] }) {
  const items = preferencesFor(manifest, language);
  const [saved, setSaved] = useState(() => loadSavedPreferences(pluginId));
  const actions = useStore(pluginsStore, (s) => s.actions);
  if (items.length === 0) return null;
  const resolved = resolvePreferences(manifest, language, saved);
  const update = (next: typeof saved): void => {
    setSaved(next);
    saveSavedPreferences(pluginId, next);
    bumpCodegen(pluginId);
  };
  return (
    <div className="flex flex-col gap-1.5" aria-label="Plugin code settings" role="group">
      {items.map((item) => {
        if (item.itemType === 'unit') {
          return (
            <div key="unit" className="flex items-center gap-2">
              <span className="w-[84px] flex-none text-dim">Unit</span>
              <select
                aria-label="Plugin code unit"
                className="ev-field min-w-0 flex-1"
                value={resolved.unit}
                onChange={(event) => update({ ...saved, units: { ...saved.units, [language]: { unit: event.currentTarget.value as 'PIXEL' | 'SCALED', scaleFactor: resolved.scaleFactor } } })}
              >
                <option value="PIXEL">Pixels</option>
                <option value="SCALED">{item.scaledUnit}</option>
              </select>
              {resolved.unit === 'SCALED' && (
                <input
                  aria-label={`Pixels per ${item.scaledUnit}`}
                  className="ev-field w-14"
                  type="number"
                  min={0.01}
                  step="any"
                  defaultValue={resolved.scaleFactor}
                  onBlur={(event) => {
                    const value = Number(event.currentTarget.value);
                    if (Number.isFinite(value) && value > 0) update({ ...saved, units: { ...saved.units, [language]: { unit: 'SCALED', scaleFactor: value } } });
                  }}
                />
              )}
            </div>
          );
        }
        if (item.itemType === 'select') {
          return (
            <div key={item.propertyName} className="flex items-center gap-2">
              <span className="w-[84px] flex-none truncate text-dim">{item.label}</span>
              <select aria-label={item.label} className="ev-field min-w-0 flex-1" value={resolved.customSettings[item.propertyName]} onChange={(event) => update({ ...saved, custom: { ...saved.custom, [item.propertyName]: event.currentTarget.value } })}>
                {item.options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>
          );
        }
        return (
          <button key={item.propertyName} type="button" className="ev-button !h-7 !px-2" onClick={() => void actions?.codegenAction?.(pluginId, language, item.propertyName).catch(() => undefined)}>
            {item.label}
          </button>
        );
      })}
    </div>
  );
}
