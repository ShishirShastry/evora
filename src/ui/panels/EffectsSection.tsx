import {
  BLACK,
  BLEND_MODES,
  blurEffect,
  dropShadow,
  glassEffect,
  gradientAngle,
  gradientHandles,
  isBlur,
  isShadow,
  noiseEffect,
  NOISE_TYPES,
  patchNodes,
  textureEffect,
  type BlendMode,
  type BlurEffect,
  type Effect,
  type EffectType,
  type GlassEffect,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type NoiseEffect,
  type NoiseType,
  type ShadowEffect,
  type TextureEffect,
} from '../../core';
import { ColorField } from '../components/ColorField';
import { NumberField } from '../components/Fields';
import { Icon } from '../components/Icon';
import { useEditorContext } from '../editor/EditorContext';
import { applyLive, Row, sameList, Section, SelectField } from './panelParts';

const EFFECT_NAMES: readonly (readonly [EffectType, string])[] = [
  ['DROP_SHADOW', 'Drop shadow'],
  ['INNER_SHADOW', 'Inner shadow'],
  ['LAYER_BLUR', 'Layer blur'],
  ['BACKGROUND_BLUR', 'Background blur'],
  ['NOISE', 'Noise'],
  ['TEXTURE', 'Texture'],
  ['GLASS', 'Glass'],
];

const NOISE_NAMES: Record<NoiseType, string> = { MONOTONE: 'Mono', DUOTONE: 'Duo', MULTITONE: 'Multi' };
const BLEND_NAMES: readonly (readonly [BlendMode, string])[] = BLEND_MODES.map((mode) => [mode, mode.charAt(0) + mode.slice(1).toLowerCase().replace(/_/g, ' ')] as const);
const CHECK_ROW = 'flex min-h-6 cursor-pointer select-none items-center gap-2 text-[11px]';
const CHECKBOX = 'h-3.5 w-3.5 flex-none cursor-pointer accent-[var(--ev-accent)]';

/** How strong an effect is, as far as kinds have that in common: a shadow's blur, a blur's radius, glass's frost. */
function strengthOf(effect: Effect): number | null {
  if (isShadow(effect)) return effect.blur;
  if (isBlur(effect)) return effect.blurType === 'PROGRESSIVE' ? Math.max(effect.radius, effect.startRadius) : effect.radius;
  if (effect.type === 'GLASS') return effect.radius;
  return null;
}

/** Converts an effect to another kind, keeping what the two kinds have in common. */
export function convertEffect(effect: Effect, type: EffectType): Effect {
  if (effect.type === type) return effect;
  const strength = strengthOf(effect);
  const visible = effect.visible;
  if (type === 'DROP_SHADOW' || type === 'INNER_SHADOW') {
    if (isShadow(effect)) return { ...effect, type };
    return { ...dropShadow(), type, blur: strength ?? 8, visible };
  }
  if (type === 'LAYER_BLUR' || type === 'BACKGROUND_BLUR') {
    if (isBlur(effect)) return { ...effect, type };
    return { ...blurEffect(type, strength ?? 4), visible };
  }
  if (type === 'NOISE') return { ...noiseEffect(), visible };
  if (type === 'TEXTURE') return { ...textureEffect(), visible };
  return { ...glassEffect(), radius: strength ?? 4, visible };
}

/** The effect stack of the selected layers: shadows and blurs, each editable, hideable and removable. */
export function EffectsSection({ layers }: { layers: LayerNode[] }) {
  const { store } = useEditorContext();
  const ids = layers.map((layer) => layer.id);
  const mixed = !sameList(layers, 'effects');
  const effects = mixed ? [] : (layers[0] as LayerNode).effects;

  const setEffects = (label: string, next: Effect[], phase: 'live' | 'commit' = 'commit'): void => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const id of ids) patches[id] = { effects: next };
    applyLive(store, label, phase, (doc) => patchNodes(doc, patches));
  };
  const replace = (index: number, effect: Effect, label: string, phase: 'live' | 'commit' = 'commit'): void =>
    setEffects(label, effects.map((other, i) => (i === index ? effect : other)), phase);

  return (
    <Section
      title="Effects"
      action={
        <button
          type="button"
          className="ev-icon-button -my-0.5"
          aria-label="Add effect"
          title="Add effect"
          onClick={() => setEffects('Add effect', [...effects, dropShadow()])}
        >
          <Icon name="plus" size={14} />
        </button>
      }
    >
      {mixed && <p className="m-0 text-[11px] text-dim">The selected layers have different effects. Add one to replace them.</p>}
      {!mixed && effects.length === 0 && <p className="m-0 text-[11px] text-faint">No effects</p>}
      {effects.map((effect, index) => {
        const name = `Effect ${index + 1}`;
        const setShadow = (patch: Partial<ShadowEffect>, label: string, phase: 'live' | 'commit' = 'commit'): void => {
          if (isShadow(effect)) replace(index, { ...effect, ...patch }, label, phase);
        };
        return (
          // Each effect after the first stands a little apart, so its rows read as one.
          <div key={index} role="group" aria-label={name} className={`flex flex-col gap-1.5 ${index > 0 ? 'mt-1' : ''}`}>
            <Row>
              <SelectField<EffectType>
                label={`${name} type`}
                value={effect.type}
                options={EFFECT_NAMES}
                onChange={(type) => {
                  // A layer is one pane of glass.
                  if (type === 'GLASS' && effects.some((other, i) => i !== index && other.type === 'GLASS')) return;
                  replace(index, convertEffect(effect, type), 'Change effect type');
                }}
              />
              {/* Show and remove, kept together at the end of the row. */}
              <div className="flex flex-none items-center">
                <button
                  type="button"
                  className="ev-icon-button"
                  aria-label={effect.visible ? `Hide effect ${index + 1}` : `Show effect ${index + 1}`}
                  title={effect.visible ? 'Hide' : 'Show'}
                  onClick={() => replace(index, { ...effect, visible: !effect.visible }, effect.visible ? 'Hide effect' : 'Show effect')}
                >
                  <Icon name={effect.visible ? 'eye' : 'eyeOff'} size={14} />
                </button>
                <button
                  type="button"
                  className="ev-icon-button"
                  aria-label={`Remove effect ${index + 1}`}
                  title="Remove"
                  onClick={() => setEffects('Remove effect', effects.filter((_, i) => i !== index))}
                >
                  <Icon name="minus" size={14} />
                </button>
              </div>
            </Row>
            {isShadow(effect) ? (
              <>
                <Row>
                  <NumberField label={`${name} X offset`} prefix="X" value={effect.offsetX} onCommit={(offsetX) => setShadow({ offsetX }, 'Change shadow offset')} />
                  <NumberField label={`${name} Y offset`} prefix="Y" value={effect.offsetY} onCommit={(offsetY) => setShadow({ offsetY }, 'Change shadow offset')} />
                </Row>
                <Row>
                  <NumberField label={`${name} blur`} prefix="Blur" min={0} max={1000} value={effect.blur} onCommit={(blur) => setShadow({ blur }, 'Change shadow blur')} />
                  <NumberField
                    label={`${name} spread`}
                    prefix="Spread"
                    min={-1000}
                    max={1000}
                    value={effect.spread}
                    onCommit={(spread) => setShadow({ spread }, 'Change shadow spread')}
                  />
                </Row>
                <Row>
                  <ColorField
                    label={`${name} colour`}
                    value={effect.color ?? BLACK}
                    onChange={(color, phase) => setShadow({ color }, 'Change shadow colour', phase)}
                  />
                  <div className="w-16 flex-none">
                    <NumberField
                      label={`${name} opacity`}
                      suffix="%"
                      min={0}
                      max={100}
                      value={Math.round(effect.opacity * 100)}
                      onCommit={(value) => setShadow({ opacity: value / 100 }, 'Change shadow opacity')}
                    />
                  </div>
                </Row>
              </>
            ) : isBlur(effect) ? (
              <BlurFields name={name} effect={effect} onChange={(next, label) => replace(index, next, label)} />
            ) : effect.type === 'NOISE' ? (
              <NoiseFields name={name} effect={effect} onChange={(next, label, phase) => replace(index, next, label, phase)} />
            ) : effect.type === 'TEXTURE' ? (
              <TextureFields name={name} effect={effect} onChange={(next, label) => replace(index, next, label)} />
            ) : (
              <GlassFields name={name} effect={effect} onChange={(next, label) => replace(index, next, label)} />
            )}
          </div>
        );
      })}
    </Section>
  );
}

type Phase = 'live' | 'commit';

/** An even blur's radius, or a progressive blur's radius at each end and its direction. */
function BlurFields({ name, effect, onChange }: { name: string; effect: BlurEffect; onChange: (effect: BlurEffect, label: string) => void }) {
  const progressive = effect.blurType === 'PROGRESSIVE';
  const ends = { from: effect.startOffset, to: effect.endOffset };
  return (
    <>
      <Row>
        <SelectField<BlurEffect['blurType']>
          label={`${name} blur kind`}
          value={effect.blurType}
          options={[
            ['NORMAL', 'Even'],
            ['PROGRESSIVE', 'Progressive'],
          ]}
          onChange={(blurType) => onChange({ ...effect, blurType, startRadius: blurType === 'PROGRESSIVE' && effect.startRadius === 0 && effect.radius === 0 ? 0 : effect.startRadius, radius: effect.radius || 16 }, 'Change blur kind')}
        />
      </Row>
      {progressive ? (
        <>
          <Row>
            <NumberField label={`${name} start radius`} prefix="From" min={0} max={1000} value={effect.startRadius} onCommit={(startRadius) => onChange({ ...effect, startRadius }, 'Change blur radius')} />
            <NumberField label={`${name} end radius`} prefix="To" min={0} max={1000} value={effect.radius} onCommit={(radius) => onChange({ ...effect, radius }, 'Change blur radius')} />
          </Row>
          <Row>
            <NumberField
              label={`${name} direction`}
              prefix="Angle"
              suffix="°"
              min={0}
              max={360}
              value={gradientAngle(ends)}
              onCommit={(angle) => {
                const handles = gradientHandles(angle);
                onChange({ ...effect, startOffset: handles.from, endOffset: handles.to }, 'Change blur direction');
              }}
            />
          </Row>
        </>
      ) : (
        <Row>
          <NumberField label={`${name} radius`} prefix="Radius" min={0} max={1000} value={effect.radius} onCommit={(radius) => onChange({ ...effect, radius }, 'Change blur radius')} />
        </Row>
      )}
    </>
  );
}

/** Noise: one colour, two, or many; the grain's size and how many grains are inked. */
function NoiseFields({ name, effect, onChange }: { name: string; effect: NoiseEffect; onChange: (effect: NoiseEffect, label: string, phase?: Phase) => void }) {
  return (
    <>
      <Row>
        <SelectField<NoiseType>
          label={`${name} noise kind`}
          value={effect.noiseType}
          options={NOISE_TYPES.map((type) => [type, NOISE_NAMES[type]] as const)}
          onChange={(noiseType) => onChange({ ...effect, noiseType }, 'Change noise kind')}
        />
        <SelectField<BlendMode> label={`${name} noise blend`} value={effect.blendMode} options={BLEND_NAMES} onChange={(blendMode) => onChange({ ...effect, blendMode }, 'Change noise blend')} />
      </Row>
      <Row>
        <NumberField label={`${name} grain size`} prefix="Size" min={0.1} max={1000} value={effect.noiseSize} onCommit={(noiseSize) => onChange({ ...effect, noiseSize }, 'Change noise size')} />
        <NumberField
          label={`${name} density`}
          prefix="Density"
          suffix="%"
          min={0}
          max={100}
          value={Math.round(effect.density * 100)}
          onCommit={(value) => onChange({ ...effect, density: value / 100 }, 'Change noise density')}
        />
      </Row>
      {effect.noiseType === 'MULTITONE' ? (
        <Row>
          <NumberField label={`${name} noise opacity`} prefix="Opacity" suffix="%" min={0} max={100} value={Math.round(effect.opacity * 100)} onCommit={(value) => onChange({ ...effect, opacity: value / 100 }, 'Change noise opacity')} />
        </Row>
      ) : (
        <Row>
          <ColorField label={`${name} noise colour`} value={effect.color} onChange={(color, phase) => onChange({ ...effect, color }, 'Change noise colour', phase)} />
          <div className="w-16 flex-none">
            <NumberField label={`${name} noise opacity`} suffix="%" min={0} max={100} value={Math.round(effect.opacity * 100)} onCommit={(value) => onChange({ ...effect, opacity: value / 100 }, 'Change noise opacity')} />
          </div>
        </Row>
      )}
      {effect.noiseType === 'DUOTONE' && (
        <Row>
          <ColorField label={`${name} second noise colour`} value={effect.secondaryColor} onChange={(secondaryColor, phase) => onChange({ ...effect, secondaryColor }, 'Change noise colour', phase)} />
          <div className="w-16 flex-none">
            <NumberField
              label={`${name} second noise opacity`}
              suffix="%"
              min={0}
              max={100}
              value={Math.round(effect.secondaryOpacity * 100)}
              onCommit={(value) => onChange({ ...effect, secondaryOpacity: value / 100 }, 'Change noise opacity')}
            />
          </div>
        </Row>
      )}
    </>
  );
}

/** Texture: the grain's size, how far it moves things, and whether it stays inside the layer. */
function TextureFields({ name, effect, onChange }: { name: string; effect: TextureEffect; onChange: (effect: TextureEffect, label: string) => void }) {
  return (
    <>
      <Row>
        <NumberField label={`${name} grain size`} prefix="Size" min={0.1} max={1000} value={effect.noiseSize} onCommit={(noiseSize) => onChange({ ...effect, noiseSize }, 'Change texture size')} />
        <NumberField label={`${name} texture radius`} prefix="Radius" min={0} max={1000} value={effect.radius} onCommit={(radius) => onChange({ ...effect, radius }, 'Change texture radius')} />
      </Row>
      <label className={CHECK_ROW}>
        <input
          type="checkbox"
          className={CHECKBOX}
          aria-label={`${name} clip to shape`}
          checked={effect.clipToShape}
          onChange={(event) => onChange({ ...effect, clipToShape: event.currentTarget.checked }, 'Change texture clipping')}
        />
        Keep inside the layer
      </label>
    </>
  );
}

/** Glass: frost, how far in it bends and how strongly, the colour split, and the light. */
function GlassFields({ name, effect, onChange }: { name: string; effect: GlassEffect; onChange: (effect: GlassEffect, label: string) => void }) {
  const percent = (key: 'refraction' | 'dispersion' | 'lightIntensity', prefix: string, word: string) => (
    <NumberField
      label={`${name} ${word}`}
      prefix={prefix}
      suffix="%"
      min={0}
      max={100}
      value={Math.round(effect[key] * 100)}
      onCommit={(value) => onChange({ ...effect, [key]: value / 100 }, `Change glass ${word}`)}
    />
  );
  return (
    <>
      <Row>
        <NumberField label={`${name} frost`} prefix="Frost" min={0} max={1000} value={effect.radius} onCommit={(radius) => onChange({ ...effect, radius }, 'Change glass frost')} />
        <NumberField label={`${name} depth`} prefix="Depth" min={1} max={1000} value={effect.depth} onCommit={(depth) => onChange({ ...effect, depth: Math.max(1, depth) }, 'Change glass depth')} />
      </Row>
      <Row>
        {percent('refraction', 'Bend', 'refraction')}
        {percent('dispersion', 'Split', 'dispersion')}
      </Row>
      <Row>
        <NumberField label={`${name} light angle`} prefix="Light" suffix="°" min={-360} max={360} value={effect.lightAngle} onCommit={(lightAngle) => onChange({ ...effect, lightAngle }, 'Change glass light')} />
        {percent('lightIntensity', 'Shine', 'light intensity')}
      </Row>
    </>
  );
}
