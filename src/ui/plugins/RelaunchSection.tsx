import { useStore } from 'zustand';
import type { LayerNode } from '../../core';
import { Section } from '../panels/panelParts';
import { pluginsStore } from './state';

/**
 * Buttons a plugin written for Figma left on the selected layers
 * (`node.setRelaunchData`), as Figma shows them in its properties panel: each
 * runs the plugin's command again. Shown when every selected layer has it.
 */
export function RelaunchSection({ layers }: { layers: readonly LayerNode[] }) {
  const installed = useStore(pluginsStore, (s) => s.installed);
  const actions = useStore(pluginsStore, (s) => s.actions);
  if (layers.length === 0) return null;
  const buttons: { key: string; label: string; description: string; run(): void }[] = [];
  for (const record of installed) {
    const figma = record.bundle.manifest.figma;
    if (!record.enabled || !figma?.relaunchButtons) continue;
    const owner = `relaunch:${record.id}`;
    for (const button of figma.relaunchButtons) {
      if (layers.length > 1 && !button.multipleSelection) continue;
      const descriptions = layers.map((layer) => layer.pluginData?.[owner]?.[button.command]);
      if (descriptions.some((text) => text === undefined)) continue;
      const command = figma.commands.find((entry) => entry.command === button.command);
      if (!command) continue;
      buttons.push({
        key: `${record.id}:${button.command}`,
        label: button.name,
        description: layers.length === 1 ? (descriptions[0] ?? '').trim() : '',
        run: () => actions?.run(record.id, command.id),
      });
    }
  }
  if (buttons.length === 0) return null;
  return (
    <Section title="Plugins">
      <div className="flex flex-col gap-1.5">
        {buttons.map((button) => (
          <button key={button.key} type="button" className="ev-button !h-auto min-h-7 !justify-start !px-2.5 !py-1 text-left" disabled={!actions} onClick={button.run}>
            <span className="flex flex-col">
              <span>{button.label}</span>
              {button.description && <span className="text-[11px] text-dim">{button.description}</span>}
            </span>
          </button>
        ))}
      </div>
    </Section>
  );
}
