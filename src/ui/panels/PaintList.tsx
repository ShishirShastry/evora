import { useState, type ReactNode } from 'react';
import {
  gradientAngle,
  gradientHandles,
  gradientPaint,
  imagePaint,
  isGradient,
  paintColor,
  patchNodes,
  patternPaint,
  shaderPaint,
  solidPaint,
  WHITE,
  type GradientPaint,
  type GradientStop,
  type GradientType,
  type ImagePaint,
  type ImageScaleMode,
  type LayerNode,
  type LayerPatch,
  type NodeId,
  type Paint,
  type RGB,
} from '../../core';
import { ColorField } from '../components/ColorField';
import { NumberField } from '../components/Fields';
import { Icon } from '../components/Icon';
import { useEditor, useEditorContext } from '../editor/EditorContext';
import { applyLive, Row, sameList, Section, SelectField } from './panelParts';
import { patternSources, PatternFields, ShaderFields } from './ProceduralPaintFields';
import { VideoPaintFields } from './VideoPaintFields';
import { BlendButton, BlendRow, blendShown, CropButton } from './PaintExtras';

type PaintType = Paint['type'];

const COLOUR_TYPES: readonly (readonly [PaintType, string])[] = [
  ['SOLID', 'Solid'],
  ['GRADIENT_LINEAR', 'Linear'],
  ['GRADIENT_RADIAL', 'Radial'],
  ['GRADIENT_ANGULAR', 'Angular'],
  ['GRADIENT_DIAMOND', 'Diamond'],
];
const PROCEDURAL_TYPES: readonly (readonly [PaintType, string])[] = [
  ['PATTERN', 'Pattern'],
  ['SHADER', 'Shader'],
];
const TYPES_WITHOUT_IMAGE: readonly (readonly [PaintType, string])[] = [...COLOUR_TYPES, ...PROCEDURAL_TYPES];
const TYPES_WITH_IMAGE: readonly (readonly [PaintType, string])[] = [...COLOUR_TYPES, ['IMAGE', 'Image'], ...PROCEDURAL_TYPES];

const SCALE_MODES: readonly (readonly [ImageScaleMode, string])[] = [
  ['FILL', 'Fill'],
  ['FIT', 'Fit'],
  ['CROP', 'Crop'],
  ['TILE', 'Tile'],
];

/**
 * Converts a paint to a solid colour or a gradient, keeping as much of it as
 * makes sense. (Converting to an image needs a file and is done by the panel.)
 */
export function convertPaint(paint: Paint, type: Exclude<PaintType, 'IMAGE' | 'PATTERN'>): Paint {
  if (paint.type === type) return paint;
  if (type === 'SHADER') {
    // A shader takes a gradient's colours; from anything else it starts with its own, since one colour makes a dull shader.
    const fresh = shaderPaint();
    const colours = isGradient(paint) ? paint.stops.slice(0, 4).map((stop) => ({ ...stop.color })) : fresh.colors;
    return { ...fresh, colors: colours, opacity: paint.opacity, visible: paint.visible };
  }
  if (type === 'SOLID') return { ...solidPaint(paintColor(paint), paint.opacity), visible: paint.visible };
  if (isGradient(paint)) {
    // Between gradient kinds the stops carry over; the handles are reset to that kind's natural default.
    const fresh = gradientPaint(type as GradientType, WHITE, WHITE, type === 'GRADIENT_LINEAR' ? gradientAngle(paint) : 0);
    return { ...fresh, stops: paint.stops, opacity: paint.opacity, visible: paint.visible };
  }
  // Solid (or image) to gradient: from its colour to the same colour fully transparent.
  const color = paintColor(paint);
  const gradient = gradientPaint(type as GradientType, color, color);
  const last = gradient.stops[1] as GradientStop;
  return { ...gradient, stops: [gradient.stops[0] as GradientStop, { ...last, opacity: 0 }], opacity: paint.opacity, visible: paint.visible };
}

/** Rotates a gradient's handles to an angle, keeping its centre and length. */
function withAngle(paint: GradientPaint, angle: number): GradientPaint {
  if (paint.type === 'GRADIENT_LINEAR') return { ...paint, ...gradientHandles(angle) };
  const length = Math.hypot(paint.to.x - paint.from.x, paint.to.y - paint.from.y) || 0.5;
  const r = (angle * Math.PI) / 180;
  const tidy = (v: number): number => Math.round(v * 1e6) / 1e6;
  return { ...paint, to: { x: tidy(paint.from.x + Math.cos(r) * length), y: tidy(paint.from.y + Math.sin(r) * length) } };
}

/** A gradient's stops as a CSS gradient, left to right, for the strip drawn above them. */
function stopsCss(stops: readonly GradientStop[]): string {
  const channel = (v: number): number => Math.round(Math.min(1, Math.max(0, v)) * 255);
  const parts = [...stops]
    .sort((a, b) => a.position - b.position)
    .map((stop) => `rgba(${channel(stop.color.r)}, ${channel(stop.color.g)}, ${channel(stop.color.b)}, ${stop.opacity}) ${Math.round(stop.position * 1000) / 10}%`);
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

/** The checkerboard that shows through transparent colours. */
const CHECKERS = 'repeating-conic-gradient(rgba(128, 128, 128, 0.35) 0% 25%, transparent 0% 50%) 0 0 / 8px 8px';

function sortStops(stops: GradientStop[]): GradientStop[] {
  return stops
    .map((stop, index) => ({ stop, index }))
    .sort((a, b) => a.stop.position - b.stop.position || a.index - b.index)
    .map((entry) => entry.stop);
}

/** A new stop in the widest gap, with the colour halfway between its neighbours. */
function addStop(stops: GradientStop[]): GradientStop[] {
  let at = 0;
  for (let i = 1; i < stops.length - 1; i++) {
    const gap = (stops[i + 1] as GradientStop).position - (stops[i] as GradientStop).position;
    if (gap > (stops[at + 1] as GradientStop).position - (stops[at] as GradientStop).position) at = i;
  }
  const a = stops[at] as GradientStop;
  const b = stops[at + 1] as GradientStop;
  const mix = (x: number, y: number): number => (x + y) / 2;
  const middle: GradientStop = {
    position: Math.round(mix(a.position, b.position) * 100) / 100,
    color: { r: mix(a.color.r, b.color.r), g: mix(a.color.g, b.color.g), b: mix(a.color.b, b.color.b) },
    opacity: mix(a.opacity, b.opacity),
  };
  return [...stops.slice(0, at + 1), middle, ...stops.slice(at + 1)];
}

/** Changes one side of an image's crop, keeping the crop inside the image. */
export function withCrop(paint: ImagePaint, patch: Partial<ImagePaint['crop']>): ImagePaint {
  const clamp = (v: number, min: number, max: number): number => Math.min(max, Math.max(min, v));
  const x = clamp(patch.x ?? paint.crop.x, 0, 0.99);
  const y = clamp(patch.y ?? paint.crop.y, 0, 0.99);
  const tidy = (v: number): number => Math.round(v * 1e4) / 1e4;
  return {
    ...paint,
    crop: {
      x: tidy(x),
      y: tidy(y),
      width: tidy(clamp(patch.width ?? paint.crop.width, 0.01, 1 - x)),
      height: tidy(clamp(patch.height ?? paint.crop.height, 0.01, 1 - y)),
    },
  };
}

interface PaintListProps {
  title: string;
  paintKey: 'fills' | 'strokes';
  layers: LayerNode[];
  defaultColor: RGB;
  /** Offer "Image" as a paint type (fills, strokes and text all take one). */
  allowImage?: boolean;
  children?: ReactNode;
}

/** Editable stack of paints (fills or strokes) for the selected layers: solid colours, gradients and images. */
export function PaintList({ title, paintKey, layers, defaultColor, allowImage = false, children }: PaintListProps) {
  const context = useEditorContext();
  const { store } = context;
  const assets = useEditor((s) => s.doc.assets);
  const pageId = useEditor((s) => s.pageId);
  const paintEdit = useEditor((s) => s.paintEdit);
  const ids = layers.map((layer) => layer.id);
  const mixed = !sameList(layers, paintKey);
  const paints = mixed ? [] : (layers[0] as LayerNode)[paintKey];
  const isFill = paintKey === 'fills';
  /** For the names of undo steps. The labels are written out whole, so that they can be translated. */
  const noun = isFill ? 'fill' : 'stroke';
  // The paints whose Blend row was opened (it also shows while a paint has a blend mode).
  const [blendOpen, setBlendOpen] = useState<readonly number[]>([]);

  const setPaints = (label: string, next: Paint[], phase: 'live' | 'commit' = 'commit'): void => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const id of ids) patches[id] = { [paintKey]: next };
    applyLive(store, label, phase, (doc) => patchNodes(doc, patches));
  };
  const replace = (index: number, paint: Paint, label: string, phase: 'live' | 'commit' = 'commit'): void =>
    setPaints(label, paints.map((other, i) => (i === index ? paint : other)), phase);

  /** Lets the user choose an image file and makes this paint an image fill showing it. */
  const chooseImage = async (index: number, current: Paint): Promise<void> => {
    const hash = await context.pickImage();
    if (!hash) return;
    const base = current.type === 'IMAGE' ? current : imagePaint(hash);
    // Read the paints again: choosing a file takes time and the selection may have been edited meanwhile.
    const latest = (store.getState().doc.nodes[ids[0] as NodeId] as LayerNode | undefined)?.[paintKey] ?? [];
    // Replacing the picture of a video fill makes it an image fill.
    const next = latest.map((other, i) => (i === index ? { ...base, imageHash: hash, video: undefined, opacity: current.opacity, visible: current.visible } : other));
    const patches: Record<NodeId, LayerPatch> = {};
    for (const id of ids) patches[id] = { [paintKey]: next };
    store.getState().apply(current.type === 'IMAGE' ? 'Replace image' : `Change ${noun} type`, (doc) => patchNodes(doc, patches));
  };

  return (
    <Section
      title={title}
      action={
        <button
          type="button"
          className="ev-icon-button -my-0.5"
          aria-label={isFill ? 'Add fill' : 'Add stroke'}
          title={isFill ? 'Add fill' : 'Add stroke'}
          onClick={() => setPaints(`Add ${noun}`, [...paints, solidPaint(defaultColor)])}
        >
          <Icon name="plus" size={14} />
        </button>
      }
    >
      {mixed && <p className="m-0 text-[11px] text-dim">{isFill ? 'The selected layers have different fills. Add one to replace them.' : 'The selected layers have different strokes. Add one to replace them.'}</p>}
      {!mixed && paints.length === 0 && <p className="m-0 text-[11px] text-faint">{isFill ? 'No fill' : 'No stroke'}</p>}
      {paints.map((paint, index) => {
        const name = `${title} ${index + 1}`;
        return (
          // Each paint after the first stands a little apart, so its rows read as one.
          <div
            key={index}
            role="group"
            aria-label={name}
            className={`flex flex-col gap-1.5 ${index > 0 ? 'mt-1' : ''}`}
          >
            <Row>
              <SelectField<PaintType>
                label={`${name} type`}
                value={paint.type}
                options={allowImage || paint.type === 'IMAGE' ? TYPES_WITH_IMAGE : TYPES_WITHOUT_IMAGE}
                onChange={(type) => {
                  if (type === 'IMAGE') void chooseImage(index, paint);
                  else if (type === 'PATTERN') {
                    // The pattern starts with the first layer on the page it can repeat; the panel then offers the others.
                    const sources = patternSources(store.getState().doc, pageId, ids);
                    const source = sources[0]?.id ?? (ids[0] as NodeId);
                    replace(index, { ...patternPaint(source), opacity: paint.opacity, visible: paint.visible }, `Change ${noun} type`);
                  } else replace(index, convertPaint(paint, type), `Change ${noun} type`);
                }}
              />
              <div className="w-16 flex-none">
                <NumberField
                  label={`${name} opacity`}
                  suffix="%"
                  value={Math.round(paint.opacity * 100)}
                  min={0}
                  max={100}
                  onCommit={(value) => replace(index, { ...paint, opacity: value / 100 }, `Change ${noun} opacity`)}
                />
              </div>
              {/* Blend, show and remove, kept together at the end of the row. */}
              <div className="flex flex-none items-center">
                <BlendButton name={name} paint={paint} open={blendOpen.includes(index)} onToggle={(open) => setBlendOpen(open ? [...blendOpen, index] : blendOpen.filter((i) => i !== index))} />
                <button
                  type="button"
                  className="ev-icon-button"
                  aria-label={`${paint.visible ? 'Hide' : 'Show'} ${isFill ? 'fill' : 'stroke'} ${index + 1}`}
                  title={paint.visible ? 'Hide' : 'Show'}
                  onClick={() => replace(index, { ...paint, visible: !paint.visible }, paint.visible ? `Hide ${noun}` : `Show ${noun}`)}
                >
                  <Icon name={paint.visible ? 'eye' : 'eyeOff'} size={14} />
                </button>
                <button
                  type="button"
                  className="ev-icon-button"
                  aria-label={`Remove ${isFill ? 'fill' : 'stroke'} ${index + 1}`}
                  title="Remove"
                  onClick={() => setPaints(`Remove ${noun}`, paints.filter((_, i) => i !== index))}
                >
                  <Icon name="minus" size={14} />
                </button>
              </div>
            </Row>

            {blendShown(paint, blendOpen.includes(index)) && <BlendRow name={name} paint={paint} onChange={(next) => replace(index, next, `Change ${noun} blend mode`)} />}

            {paint.type === 'SOLID' && (
              <Row>
                <ColorField
                  label={`${name} colour`}
                  value={paint.color}
                  onChange={(color, phase) => replace(index, { ...paint, color }, `Change ${noun} colour`, phase)}
                />
              </Row>
            )}

            {paint.type === 'PATTERN' && <PatternFields name={name} paint={paint} filled={ids} onChange={(next, label, phase) => replace(index, next, label, phase)} />}

            {paint.type === 'SHADER' && <ShaderFields name={name} paint={paint} onChange={(next, label, phase) => replace(index, next, label, phase)} />}

            {paint.type === 'IMAGE' && (
              <>
                <Row>
                  <span className="min-w-0 flex-1 truncate text-[11px] text-dim" title={assets[paint.imageHash]?.name}>
                    {assets[paint.imageHash]?.name ?? 'Missing image'}
                  </span>
                  <button
                    type="button"
                    className="ev-button !h-7 flex-none !px-2.5 text-[11px]"
                    aria-label={`Replace image in ${name}`}
                    onClick={() => void chooseImage(index, paint)}
                  >
                    Replace…
                  </button>
                </Row>
                {paint.video && <VideoPaintFields name={name} paint={paint} video={paint.video} assets={assets} onChange={(next, label) => replace(index, next, label)} />}
                <Row>
                  <SelectField<ImageScaleMode>
                    label={`${name} image fit`}
                    value={paint.scaleMode}
                    options={SCALE_MODES}
                    onChange={(scaleMode) => replace(index, { ...paint, scaleMode }, 'Change image fit')}
                  />
                  {layers.length === 1 && <CropButton name={name} id={ids[0] as NodeId} paintKey={paintKey} index={index} tiled={paint.scaleMode === 'TILE'} />}
                  {paint.scaleMode === 'TILE' && (
                    <div className="w-[84px] flex-none">
                      <NumberField
                        label={`${name} tile size`}
                        suffix="%"
                        min={1}
                        max={10000}
                        value={Math.round(paint.tileScale * 100)}
                        onCommit={(value) => replace(index, { ...paint, tileScale: value / 100 }, 'Change tile size')}
                      />
                    </div>
                  )}
                </Row>
                {paint.scaleMode === 'CROP' && (
                  <div className="grid grid-cols-2 gap-2">
                    {(
                      [
                        ['x', 'left', 'X'],
                        ['y', 'top', 'Y'],
                        ['width', 'width', 'W'],
                        ['height', 'height', 'H'],
                      ] as const
                    ).map(([key, word, prefix]) => (
                      <NumberField
                        key={key}
                        label={`${name} crop ${word}`}
                        prefix={prefix}
                        suffix="%"
                        min={key === 'x' || key === 'y' ? 0 : 1}
                        max={key === 'x' || key === 'y' ? 99 : 100}
                        value={Math.round(paint.crop[key] * 10000) / 100}
                        onCommit={(value) => replace(index, withCrop(paint, { [key]: value / 100 }), 'Crop image')}
                      />
                    ))}
                  </div>
                )}
                {paint.scaleMode === 'CROP' &&
                  layers.length === 1 &&
                  (() => {
                    const id = ids[0] as NodeId;
                    const active = paintEdit !== null && paintEdit.id === id && paintEdit.key === paintKey && paintEdit.index === index;
                    return (
                      <button
                        type="button"
                        className={`ev-button !h-7 text-[11px] ${active ? 'ev-button-primary' : ''}`}
                        aria-label={`Position ${name} on the canvas`}
                        aria-pressed={active}
                        onClick={() => store.getState().setPaintEdit(active ? null : { id, key: paintKey, index })}
                      >
                        {active ? 'Done positioning' : 'Drag the image to position it'}
                      </button>
                    );
                  })()}
                {paint.scaleMode !== 'TILE' && (
                  <Row>
                    <NumberField
                      label={`${name} rotation`}
                      prefix="Turn"
                      suffix="°"
                      min={-360}
                      max={360}
                      value={Math.round((paint.rotation ?? 0) * 10) / 10}
                      onCommit={(value) => replace(index, { ...paint, rotation: value % 360 }, 'Turn image')}
                    />
                    <button
                      type="button"
                      className="ev-button !h-7 text-[11px]"
                      aria-label={`Rotate ${name} 90 degrees`}
                      onClick={() => replace(index, { ...paint, rotation: (((paint.rotation ?? 0) + 90) % 360) }, 'Turn image')}
                    >
                      Rotate 90°
                    </button>
                  </Row>
                )}
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      ['exposure', 'Exposure', 'Exp'],
                      ['contrast', 'Contrast', 'Con'],
                      ['saturation', 'Saturation', 'Sat'],
                      ['temperature', 'Temperature', 'Tmp'],
                      ['tint', 'Tint', 'Tint'],
                      ['highlights', 'Highlights', 'Hi'],
                      ['shadows', 'Shadows', 'Sh'],
                    ] as const
                  ).map(([key, word, prefix]) => (
                    <NumberField
                      key={key}
                      label={`${name} ${word.toLowerCase()}`}
                      prefix={prefix}
                      min={-100}
                      max={100}
                      value={Math.round((paint[key] ?? 0) * 100)}
                      onCommit={(value) => replace(index, { ...paint, [key]: value / 100 }, `Change image ${word.toLowerCase()}`)}
                    />
                  ))}
                </div>
              </>
            )}

            {isGradient(paint) && (
              <>
                <Row>
                  <NumberField
                    label={`${name} angle`}
                    prefix="Angle"
                    suffix="°"
                    min={0}
                    max={360}
                    value={gradientAngle(paint)}
                    onCommit={(angle) => replace(index, withAngle(paint, angle), 'Change gradient angle')}
                  />
                  {layers.length === 1 &&
                    (() => {
                      const id = ids[0] as NodeId;
                      const active = paintEdit !== null && paintEdit.id === id && paintEdit.key === paintKey && paintEdit.index === index;
                      return (
                        <button
                          type="button"
                          className="ev-icon-button"
                          aria-label={`Edit ${name} on the canvas`}
                          aria-pressed={active}
                          title="Show this gradient's handles on the canvas"
                          onClick={() => store.getState().setPaintEdit(active ? null : { id, key: paintKey, index })}
                        >
                          <Icon name="handles" size={14} />
                        </button>
                      );
                    })()}
                  <button
                    type="button"
                    className="ev-button !h-7 flex-none !px-2.5 text-[11px]"
                    aria-label={`Add stop to ${name}`}
                    title="Add a colour stop"
                    onClick={() => replace(index, { ...paint, stops: addStop(paint.stops) }, 'Add gradient stop')}
                  >
                    + Stop
                  </button>
                </Row>
                {/* The ramp the stops below make, over a checkerboard where it is transparent. */}
                <div
                  aria-hidden="true"
                  className="relative h-3 overflow-hidden rounded-full"
                  style={{ background: CHECKERS }}
                >
                  <div className="absolute inset-0" style={{ background: stopsCss(paint.stops) }} />
                  <div className="pointer-events-none absolute inset-0 rounded-full shadow-[var(--ev-sunk)]" />
                </div>
                {paint.stops.map((stop, stopIndex) => {
                  const stopName = `${name} stop ${stopIndex + 1}`;
                  const setStop = (patch: Partial<GradientStop>, label: string, phase: 'live' | 'commit' = 'commit'): void => {
                    const stops = paint.stops.map((s, i) => (i === stopIndex ? { ...s, ...patch } : s));
                    // Stops are kept in position order, except while a colour is being dragged.
                    replace(index, { ...paint, stops: phase === 'live' ? stops : sortStops(stops) }, label, phase);
                  };
                  return (
                    <div key={stopIndex} className="flex items-center gap-1.5">
                      <ColorField label={`${stopName} colour`} value={stop.color} onChange={(color, phase) => setStop({ color }, 'Change stop colour', phase)} />
                      <div className="w-[54px] flex-none">
                        <NumberField
                          label={`${stopName} position`}
                          suffix="%"
                          min={0}
                          max={100}
                          value={Math.round(stop.position * 100)}
                          onCommit={(value) => setStop({ position: value / 100 }, 'Move gradient stop')}
                        />
                      </div>
                      <div className="w-[54px] flex-none">
                        <NumberField
                          label={`${stopName} opacity`}
                          suffix="%"
                          min={0}
                          max={100}
                          value={Math.round(stop.opacity * 100)}
                          onCommit={(value) => setStop({ opacity: value / 100 }, 'Change stop opacity')}
                        />
                      </div>
                      <button
                        type="button"
                        className="ev-icon-button"
                        aria-label={`Remove ${stopName}`}
                        title="Remove stop"
                        disabled={paint.stops.length <= 2}
                        onClick={() => replace(index, { ...paint, stops: paint.stops.filter((_, i) => i !== stopIndex) }, 'Remove gradient stop')}
                      >
                        <Icon name="minus" size={14} />
                      </button>
                    </div>
                  );
                })}
              </>
            )}
          </div>
        );
      })}
      {!mixed && paints.length > 0 && children}
    </Section>
  );
}
