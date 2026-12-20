import type { KiwiObject, KiwiValue } from './kiwi';

/**
 * What Evora keeps in a `.fig` file that Figma's format has no field for
 * (spacing "around", the exact prototype device settings, width profiles,
 * whether a grid child was placed in order): stored as Figma stores a
 * plugin's data on a node (`pluginData`, entries of plugin ID, key and
 * value), under the plugin ID "evora", each value as JSON. Figma keeps such
 * data and shows nothing of it; Evora reads it back so its own files come
 * back the same.
 */
export const EVORA_PLUGIN_ID = 'evora';

/** A plugin data entry of Evora's. */
export function evoraEntry(key: string, value: unknown): KiwiObject {
  return { pluginID: EVORA_PLUGIN_ID, key, value: JSON.stringify(value) };
}

/** Evora's entries on a node, parsed; entries that are not valid JSON are left out. */
export function evoraData(change: KiwiObject): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const entries: KiwiValue[] = Array.isArray(change.pluginData) ? change.pluginData : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || entry instanceof Uint8Array) continue;
    const item = entry as KiwiObject;
    if (item.pluginID !== EVORA_PLUGIN_ID || typeof item.key !== 'string' || typeof item.value !== 'string') continue;
    try {
      out[item.key] = JSON.parse(item.value);
    } catch {
      // Not Evora's: ignored.
    }
  }
  return out;
}
