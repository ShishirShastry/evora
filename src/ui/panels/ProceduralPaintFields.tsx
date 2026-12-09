import { useMemo } from 'react';
import {
  getChildIds,
  isLayer,
  PATTERN_ALIGNMENTS,
  PATTERN_TILE_TYPES,
  SHADER_CODE_LIMIT,
  SHADER_PRESETS,
  type Document,
  type NodeId,
  type PatternAlignment,
  type PatternPaint,
  type PatternTileType,
  type RGB,
  type ShaderPaint,
  type ShaderPreset,
} from '../../core';
import { CUSTOM_SHADER_TEMPLATE, shaderFillError } from '../../engine/render/shaders';
import { ColorField } from '../components/ColorField';
import { NumberField } from '../components/Fields';
import { Icon } from '../components/Icon';
import { useEditor } from '../editor/EditorContext';
import { Row, SelectField } from './panelParts';

const CHECK_ROW = 'flex min-h-6 cursor-pointer select-none items-center gap-2 text-[11px]';
const CHECKBOX = 'h-3.5 w-3.5 flex-none cursor-pointer accent-[var(--ev-accent)]';

const TILE_NAMES: Record<PatternTileType, string> = {
  RECTANGULAR: 'Grid',
  HORIZONTAL_HEXAGONAL: 'Brick rows',
  VERTICAL_HEXAGONAL: 'Brick columns',
};
const ALIGN_NAMES: Record<PatternAlignment, string> = { START: 'Start at left', CENTER: 'Centred', END: 'End at right' };
export const SHADER_NAMES: Record<ShaderPreset, string> = {
  MESH_GRADIENT: 'Mesh gradient',
  GRAIN_GRADIENT: 'Grain gradient',
  WAVES: 'Waves',
  NOISE: 'Clouds',
  PLASMA: 'Plasma',
  CUSTOM: 'Custom GLSL',
};

type Phase = 'live' | 'commit';

/**
 * The layers of a page a pattern can repeat: every layer on it except the
 * layers being filled and what is in them, which would show themselves.
 */
export function patternSources(doc: Document, pageId: NodeId, filled: readonly NodeId[]): { id: NodeId; name: string }[] {
  const excluded = new Set<NodeId>();
  const exclude = (id: NodeId): void => {
    excluded.add(id);
    for (const child of getChildIds(doc, id)) exclude(child);
  };
  for (const id of filled) exclude(id);
  const out: { id: NodeId; name: string }[] = [];
  const walk = (parentId: NodeId, depth: number): void => {
    for (const id of getChildIds(doc, parentId)) {
      const node = doc.nodes[id];
      if (!isLayer(node) || out.length >= 300) continue;
      if (!excluded.has(id)) out.push({ id, name: `${'  '.repeat(depth)}${node.name}` });
      walk(id, depth + 1);
    }
  };
  walk(pageId, 0);
  return out;
}

/** The pattern's source, its tiling, size, spacing and alignment. */
export function PatternFields({ name, paint, filled, onChange }: { name: string; paint: PatternPaint; filled: readonly NodeId[]; onChange: (paint: PatternPaint, label: string, phase?: Phase) => void }) {
  const nodes = useEditor((s) => s.doc.nodes);
  const pageId = useEditor((s) => s.pageId);
  const doc = useEditor((s) => s.doc);
  const sources = useMemo(() => patternSources(doc, pageId, filled), [nodes, pageId, filled.join(',')]); // eslint-disable-line react-hooks/exhaustive-deps
  const missing = !sources.some((source) => source.id === paint.sourceNodeId);
  const options: (readonly [string, string])[] = sources.map((source) => [source.id, source.name] as const);
  if (missing) options.unshift([paint.sourceNodeId, nodes[paint.sourceNodeId] && isLayer(nodes[paint.sourceNodeId]) ? `${nodes[paint.sourceNodeId]?.name} (another page)` : 'Choose a layer…']);
  return (
    <>
      <Row>
        <SelectField<string>
          label={`${name} pattern source`}
          value={paint.sourceNodeId}
          options={options}
          onChange={(sourceNodeId) => onChange({ ...paint, sourceNodeId }, 'Change pattern source')}
        />
      </Row>
      <Row>
        <SelectField<PatternTileType>
          label={`${name} tile arrangement`}
          value={paint.tileType}
          options={PATTERN_TILE_TYPES.map((type) => [type, TILE_NAMES[type]] as const)}
          onChange={(tileType) => onChange({ ...paint, tileType }, 'Change pattern tiling')}
        />
        <div className="w-[76px] flex-none">
          <NumberField
            label={`${name} tile size`}
            suffix="%"
            min={1}
            max={10000}
            value={Math.round(paint.scalingFactor * 100)}
            onCommit={(value) => onChange({ ...paint, scalingFactor: value / 100 }, 'Change pattern size')}
          />
        </div>
      </Row>
      <Row>
        <NumberField label={`${name} spacing across`} prefix="Gap X" value={paint.spacing.x} onCommit={(x) => onChange({ ...paint, spacing: { ...paint.spacing, x } }, 'Change pattern spacing')} />
        <NumberField label={`${name} spacing down`} prefix="Gap Y" value={paint.spacing.y} onCommit={(y) => onChange({ ...paint, spacing: { ...paint.spacing, y } }, 'Change pattern spacing')} />
      </Row>
      <Row>
        <SelectField<PatternAlignment>
          label={`${name} pattern alignment`}
          value={paint.horizontalAlignment}
          options={PATTERN_ALIGNMENTS.map((align) => [align, ALIGN_NAMES[align]] as const)}
          onChange={(horizontalAlignment) => onChange({ ...paint, horizontalAlignment }, 'Change pattern alignment')}
        />
      </Row>
    </>
  );
}

/** A lighter or darker tone of a colour, for a colour added to a shader. */
function toneOf(color: RGB, amount: number): RGB {
  const mix = (v: number): number => Math.min(1, Math.max(0, v + (amount > 0 ? (1 - v) * amount : v * amount)));
  return { r: mix(color.r), g: mix(color.g), b: mix(color.b) };
}

/** The shader, its colours, scale, seed and moment, whether it plays, and for a custom one its GLSL. */
export function ShaderFields({ name, paint, onChange }: { name: string; paint: ShaderPaint; onChange: (paint: ShaderPaint, label: string, phase?: Phase) => void }) {
  const error = paint.preset === 'CUSTOM' ? shaderFillError(paint) : null;
  return (
    <>
      <Row>
        <SelectField<ShaderPreset>
          label={`${name} shader`}
          value={paint.preset}
          options={SHADER_PRESETS.map((preset) => [preset, SHADER_NAMES[preset]] as const)}
          onChange={(preset) => onChange({ ...paint, preset, code: preset === 'CUSTOM' && !paint.code ? CUSTOM_SHADER_TEMPLATE : paint.code }, 'Change shader')}
        />
      </Row>
      {paint.colors.map((color, colorIndex) => (
        <div key={colorIndex} className="flex items-center gap-1.5">
          <ColorField
            label={`${name} shader colour ${colorIndex + 1}`}
            value={color}
            onChange={(next, phase) => onChange({ ...paint, colors: paint.colors.map((c, i) => (i === colorIndex ? next : c)) }, 'Change shader colour', phase)}
          />
          {paint.colors.length > 2 && (
            <button
              type="button"
              className="ev-icon-button"
              aria-label={`Remove ${name} shader colour ${colorIndex + 1}`}
              title="Remove colour"
              onClick={() => onChange({ ...paint, colors: paint.colors.filter((_, i) => i !== colorIndex) }, 'Remove shader colour')}
            >
              <Icon name="minus" size={14} />
            </button>
          )}
        </div>
      ))}
      {paint.colors.length < 4 && (
        <button
          type="button"
          className="ev-button !h-7 text-[11px]"
          aria-label={`Add colour to ${name}`}
          onClick={() => onChange({ ...paint, colors: [...paint.colors, toneOf(paint.colors[paint.colors.length - 1] ?? { r: 0.5, g: 0.5, b: 0.5 }, 0.5)] }, 'Add shader colour')}
        >
          + Colour
        </button>
      )}
      <Row>
        <NumberField label={`${name} shader scale`} prefix="Scale" suffix="%" min={5} max={2000} value={Math.round(paint.scale * 100)} onCommit={(value) => onChange({ ...paint, scale: value / 100 }, 'Change shader scale')} />
        <NumberField label={`${name} shader seed`} prefix="Seed" min={0} max={1000000} value={paint.seed} onCommit={(seed) => onChange({ ...paint, seed: Math.round(seed) }, 'Change shader seed')} />
      </Row>
      <Row>
        <NumberField label={`${name} shader moment`} prefix="Time" suffix="s" min={0} max={100000} value={paint.time} onCommit={(time) => onChange({ ...paint, time }, 'Change shader moment')} />
        {paint.animated && (
          <NumberField label={`${name} shader speed`} prefix="Speed" suffix="×" min={0} max={20} value={paint.speed} onCommit={(speed) => onChange({ ...paint, speed }, 'Change shader speed')} />
        )}
      </Row>
      <label className={CHECK_ROW}>
        <input
          type="checkbox"
          className={CHECKBOX}
          aria-label={`${name} plays in prototypes`}
          checked={paint.animated}
          onChange={(event) => onChange({ ...paint, animated: event.currentTarget.checked }, event.currentTarget.checked ? 'Play shader' : 'Stop shader')}
        />
        Play in prototypes
      </label>
      {paint.preset === 'CUSTOM' && (
        <>
          <textarea
            aria-label={`${name} GLSL`}
            className="ev-field !h-40 resize-y !py-1.5 font-mono text-[10.5px] leading-snug"
            spellCheck={false}
            maxLength={SHADER_CODE_LIMIT}
            defaultValue={paint.code || CUSTOM_SHADER_TEMPLATE}
            key={paint.code}
            onBlur={(event) => {
              const code = event.currentTarget.value;
              if (code !== paint.code) onChange({ ...paint, code }, 'Change shader code');
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              // Ctrl+Enter runs it without leaving the field.
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                const code = event.currentTarget.value;
                if (code !== paint.code) onChange({ ...paint, code }, 'Change shader code');
              }
            }}
          />
          {error ? (
            <p role="alert" className="m-0 whitespace-pre-wrap font-mono text-[10.5px] text-[var(--ev-danger,#ff6b6b)]">
              {error}
            </p>
          ) : (
            <p className="m-0 text-[11px] text-faint">Runs on the GPU. Ctrl+Enter to apply.</p>
          )}
        </>
      )}
    </>
  );
}
