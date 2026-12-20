import type { ComponentProp } from '../document/schema';
import type { KiwiObject, KiwiValue } from './kiwi';

const asObject = (value: KiwiValue | undefined): KiwiObject => (value && typeof value === 'object' && !Array.isArray(value) && !(value instanceof Uint8Array) ? (value as KiwiObject) : {});

/**
 * What a Figma component property definition says beyond its name and type:
 * its default (`initialValue`), its description, and preferred values. The
 * defaults of boolean and text properties and the description are kept;
 * preferred values name components by library key, which a file does not
 * carry, so they are reported as not imported rather than dropped silently.
 */
export function figPropExtras(prop: ComponentProp, definition: KiwiObject, miss: (what: string) => void): ComponentProp {
  const out: ComponentProp = { ...prop };
  const initial = asObject(definition.initialValue);
  if (prop.type === 'BOOLEAN' && typeof initial.boolValue === 'boolean') out.defaultValue = initial.boolValue;
  if (prop.type === 'TEXT') {
    const characters = asObject(initial.textValue).characters;
    if (typeof characters === 'string') out.defaultValue = characters;
  }
  if (typeof definition.description === 'string' && definition.description) out.description = definition.description;
  const preferred = asObject(definition.preferredValues);
  if (Array.isArray(preferred.instanceSwapValues) && preferred.instanceSwapValues.length > 0) miss('Preferred values of instance swap properties');
  return out;
}
