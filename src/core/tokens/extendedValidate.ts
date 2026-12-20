import type { VariableCollection, VariableValue } from '../document/schema';

/**
 * What `validate.ts` keeps of an extended collection's optional fields
 * (`extends`, `overrides`): strings for IDs, and values of a known shape.
 * Whether an override fits its variable's type is checked where it is read.
 */

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function valueOf(value: unknown): VariableValue | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? Math.max(-1e6, Math.min(1e6, value)) : undefined;
  if (typeof value === 'string' || typeof value === 'boolean') return value;
  if (!isObject(value)) return undefined;
  if (typeof value.alias === 'string' && value.alias) return { alias: value.alias };
  const channel = (x: unknown): number => (typeof x === 'number' && Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);
  if ('r' in value || 'g' in value || 'b' in value) {
    const color: { r: number; g: number; b: number; a?: number } = { r: channel(value.r), g: channel(value.g), b: channel(value.b) };
    if (typeof value.a === 'number' && Number.isFinite(value.a)) color.a = channel(value.a);
    return color;
  }
  return undefined;
}

export function extensionOf(item: Record<string, unknown>, modes: VariableCollection['modes']): Pick<VariableCollection, 'extends' | 'overrides'> {
  const given = item.extends;
  if (!isObject(given) || typeof given.collectionId !== 'string' || !given.collectionId) return {};
  const own = new Set(modes.map((mode) => mode.id));
  const map: Record<string, string> = {};
  if (isObject(given.modes)) for (const key in given.modes) if (own.has(key) && typeof given.modes[key] === 'string') map[key] = given.modes[key] as string;
  const out: Pick<VariableCollection, 'extends' | 'overrides'> = { extends: { collectionId: given.collectionId, modes: map } };
  if (isObject(item.overrides)) {
    const overrides: Record<string, Record<string, VariableValue>> = {};
    for (const variableId in item.overrides) {
      const byMode = item.overrides[variableId];
      if (!isObject(byMode) || variableId === '__proto__') continue;
      const values: Record<string, VariableValue> = {};
      for (const modeId in byMode) {
        const value = own.has(modeId) ? valueOf(byMode[modeId]) : undefined;
        if (value !== undefined) values[modeId] = value;
      }
      if (Object.keys(values).length > 0) overrides[variableId] = values;
    }
    if (Object.keys(overrides).length > 0) out.overrides = overrides;
  }
  return out;
}
