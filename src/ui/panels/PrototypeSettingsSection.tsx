import { DEVICE_FAMILY_LABELS, DEVICE_PRESETS, devicePreset, settingsFromDevice, type DeviceFamily } from '../../core/prototype/devices';
import type { DeviceScaling, PrototypeSettings } from '../../core/document/motionTypes';
import { patchNodes, type PageNode } from '../../core';
import { ColorField } from '../components/ColorField';
import { NumberField } from '../components/Fields';
import { useEditorContext } from '../editor/EditorContext';
import { Row, Section } from './panelParts';

/**
 * Prototype settings > Device (1.1), as in Figma: the device model (phones,
 * tablets, laptops, a desktop, watches, or a custom size), its orientation
 * and colour, the background behind it and how it is scaled. Kept on the
 * page; the presentation draws the model's frame round the screen.
 */

const SCALING_LABELS: Record<DeviceScaling, string> = { FIT: 'Fit to window', FILL: 'Fill window', ACTUAL: 'Actual size', RESPONSIVE: 'Responsive (no device)' };
const FAMILIES: DeviceFamily[] = ['PHONE', 'TABLET', 'LAPTOP', 'DESKTOP', 'WATCH'];
const label = 'w-14 flex-none text-dim';

export function PrototypeSettingsSection({ page }: { page: PageNode }) {
  const { store } = useEditorContext();
  const settings: PrototypeSettings = page.prototypeSettings ?? settingsFromDevice(page.prototypeDevice);
  const preset = devicePreset(settings.device);
  const set = (patch: Partial<PrototypeSettings>, title = 'Change prototype settings'): void => {
    const next: PrototypeSettings = { ...settings, ...patch };
    store.getState().apply(title, (d) => patchNodes(d, { [page.id]: { prototypeSettings: next } }));
  };
  const chooseDevice = (device: string): void => {
    const chosen = devicePreset(device);
    if (device === 'CUSTOM') set({ device, width: settings.width ?? 390, height: settings.height ?? 844 }, 'Change prototype device');
    else set({ device, model: chosen?.colors[0]?.id ?? '', width: undefined, height: undefined }, 'Change prototype device');
  };
  const wide = preset && (preset.family === 'LAPTOP' || preset.family === 'DESKTOP');
  return (
    <Section title="Prototype settings">
      <Row>
        <span className={label}>Model</span>
        <select aria-label="Device model" className="ev-field min-w-0 flex-1" value={settings.device} onChange={(event) => chooseDevice(event.currentTarget.value)}>
          <option value="NONE">None: as big as the frame</option>
          {FAMILIES.map((family) => (
            <optgroup key={family} label={DEVICE_FAMILY_LABELS[family]}>
              {DEVICE_PRESETS.filter((entry) => entry.family === family).map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label} ({entry.width} × {entry.height})
                </option>
              ))}
            </optgroup>
          ))}
          <option value="CUSTOM">Custom size</option>
        </select>
      </Row>
      {settings.device === 'CUSTOM' && (
        <Row>
          <NumberField label="Custom device width" prefix="W" value={settings.width ?? 390} min={1} max={10000} onCommit={(width) => set({ width: Math.round(width) })} />
          <NumberField label="Custom device height" prefix="H" value={settings.height ?? 844} min={1} max={10000} onCommit={(height) => set({ height: Math.round(height) })} />
        </Row>
      )}
      {preset && !wide && (
        <Row>
          <span className={label}>Turned</span>
          <select aria-label="Device orientation" className="ev-field min-w-0 flex-1" value={settings.orientation} onChange={(event) => set({ orientation: event.currentTarget.value === 'LANDSCAPE' ? 'LANDSCAPE' : 'PORTRAIT' })}>
            <option value="PORTRAIT">Portrait</option>
            <option value="LANDSCAPE">Landscape</option>
          </select>
        </Row>
      )}
      {preset && (
        <Row>
          <span className={label}>Colour</span>
          <div role="radiogroup" aria-label="Device colour" className="flex flex-1 flex-wrap gap-1.5">
            {preset.colors.map((color) => (
              <button
                key={color.id}
                type="button"
                role="radio"
                aria-checked={(settings.model || preset.colors[0]?.id) === color.id}
                aria-label={color.label}
                title={color.label}
                className={`h-5 w-5 rounded-full border ${(settings.model || preset.colors[0]?.id) === color.id ? 'border-accent ring-2 ring-accent/40' : 'border-line'}`}
                style={{ background: color.body }}
                onClick={() => set({ model: color.id })}
              />
            ))}
          </div>
        </Row>
      )}
      <Row>
        <span className={label}>Scaling</span>
        <select aria-label="Device scaling" className="ev-field min-w-0 flex-1" value={settings.scaling} onChange={(event) => set({ scaling: event.currentTarget.value as DeviceScaling })}>
          {(Object.keys(SCALING_LABELS) as DeviceScaling[]).map((entry) => (
            <option key={entry} value={entry}>
              {SCALING_LABELS[entry]}
            </option>
          ))}
        </select>
      </Row>
      <Row>
        <span className={label}>Behind</span>
        {settings.background ? (
          <>
            <div className="min-w-0 flex-1">
              <ColorField label="Presentation background" value={settings.background} onChange={(background, phase) => phase === 'commit' && set({ background })} />
            </div>
            <button type="button" className="ev-button !h-6 flex-none !px-2 text-[11px]" onClick={() => set({ background: null })}>
              Default
            </button>
          </>
        ) : (
          <button type="button" className="ev-button !h-7 flex-1" onClick={() => set({ background: { r: 0.12, g: 0.12, b: 0.13 } })}>
            Set background colour
          </button>
        )}
      </Row>
    </Section>
  );
}
