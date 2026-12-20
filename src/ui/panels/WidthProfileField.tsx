import { patchNodes, WIDTH_PROFILES, type LayerNode, type LayerPatch, type NodeId, type WidthPoint } from '../../core';
import { useEditorContext } from '../editor/EditorContext';
import { Row, SelectField } from './panelParts';

const CUSTOM = 'Custom';

/** The name of a profile among the presets, or "Custom" (one a pen drew). */
export function profileName(profile: readonly WidthPoint[] | null | undefined): string {
  if (!profile) return 'Uniform';
  for (const [name, preset] of Object.entries(WIDTH_PROFILES)) if (preset && JSON.stringify(preset) === JSON.stringify(profile)) return name;
  return CUSTOM;
}

/** A small picture of a profile: the stroke's half-width along its length, mirrored. */
function ProfilePreview({ profile }: { profile: readonly WidthPoint[] | null }) {
  const points = profile ?? [
    { position: 0, width: 1 },
    { position: 1, width: 1 },
  ];
  const max = Math.max(1, ...points.map((p) => p.width));
  const top = points.map((p) => `${4 + p.position * 52},${10 - (p.width / max) * 6}`);
  const bottom = [...points].reverse().map((p) => `${4 + p.position * 52},${10 + (p.width / max) * 6}`);
  return (
    <svg width="60" height="20" viewBox="0 0 60 20" aria-hidden="true" className="flex-none">
      <polygon points={[...top, ...bottom].join(' ')} fill="currentColor" />
    </svg>
  );
}

/**
 * Width profile for strokes of vectors: a taper, a bulge, a brush-like
 * stroke, or the pressure a pen drew with (shown as Custom). Figma offers
 * width profiles too; here they also work on branching networks.
 */
export function WidthProfileField({ layers }: { layers: readonly LayerNode[] }) {
  const { store } = useEditorContext();
  const vectors = layers.filter((l) => l.type === 'VECTOR');
  if (vectors.length === 0 || vectors.length !== layers.length) return null;
  const names = vectors.map((l) => profileName(l.type === 'VECTOR' ? l.strokeWidthProfile : null));
  const value = names.every((n) => n === names[0]) ? (names[0] as string) : 'Mixed';
  const first = vectors[0];
  const options: (readonly [string, string])[] = Object.keys(WIDTH_PROFILES).map((name) => [name, name] as const);
  if (value === CUSTOM) options.push([CUSTOM, 'Custom (pen pressure)']);
  return (
    <Row>
      <SelectField<string>
        label="Width profile"
        value={value as never}
        options={options}
        onChange={(name) => {
          if (name === CUSTOM || name === 'Mixed') return;
          const profile = WIDTH_PROFILES[name] ?? null;
          const patches: Record<NodeId, LayerPatch> = {};
          for (const l of vectors) patches[l.id] = { strokeWidthProfile: profile ? profile.map((p) => ({ ...p })) : null };
          store.getState().apply('Change width profile', (doc) => patchNodes(doc, patches));
        }}
      />
      <ProfilePreview profile={value === 'Mixed' || !first || first.type !== 'VECTOR' ? null : first.strokeWidthProfile ?? null} />
    </Row>
  );
}
