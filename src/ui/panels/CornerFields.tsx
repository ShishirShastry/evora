import { hasCornerRadius, patchNodes, type LayerNode, type LayerPatch, type NodeId } from '../../core';
import { IOS_SMOOTHING } from '../../core/vector/corners';
import { MIXED, NumberField } from '../components/Fields';
import { Icon } from '../components/Icon';
import { useEditorContext } from '../editor/EditorContext';
import { Row, shared } from './panelParts';

const SHAPE_RADIUS_TYPES = new Set(['POLYGON', 'STAR', 'VECTOR']);
const CORNER_LABELS = ['TL', 'TR', 'BR', 'BL'];

type WithCorners = LayerNode & { cornerRadius?: number; cornerSmoothing?: number | number[] };

/**
 * Corner radius for polygons, stars and vectors (Figma has it; Evora had it
 * for boxes only), and corner smoothing for every layer that has rounded
 * corners, with Figma's iOS preset. Evora goes further: smoothing can be set
 * for each corner of a box.
 */
export function CornerFields({ layers }: { layers: readonly LayerNode[] }) {
  const { store } = useEditorContext();
  const shapes = layers.filter((layer) => SHAPE_RADIUS_TYPES.has(layer.type)) as WithCorners[];
  const rounded = layers.filter((layer) => hasCornerRadius(layer) || SHAPE_RADIUS_TYPES.has(layer.type)) as WithCorners[];
  if (rounded.length !== layers.length || layers.length === 0) return null;

  const setEach = (label: string, make: (layer: WithCorners) => LayerPatch): void => {
    const patches: Record<NodeId, LayerPatch> = {};
    for (const layer of rounded) patches[layer.id] = make(layer);
    store.getState().apply(label, (doc) => patchNodes(doc, patches));
  };
  const smoothingOf = (layer: WithCorners): number => (Array.isArray(layer.cornerSmoothing) ? Math.max(...layer.cornerSmoothing) : (layer.cornerSmoothing ?? 0));
  const perCorner = rounded.every((layer) => Array.isArray(layer.cornerSmoothing)) && rounded.every((layer) => hasCornerRadius(layer));
  const smoothing = perCorner ? MIXED : shared(rounded, (layer) => Math.round(smoothingOf(layer as WithCorners) * 100));

  return (
    <>
      {shapes.length === layers.length && (
        <Row>
          <NumberField
            label="Corner radius"
            prefix="R"
            min={0}
            value={shared(shapes, (layer) => (layer as WithCorners).cornerRadius ?? 0)}
            onCommit={(cornerRadius) => setEach('Change corner radius', () => ({ cornerRadius }) as LayerPatch)}
            onCommitEach={(f) => setEach('Change corner radius', (layer) => ({ cornerRadius: f(layer.cornerRadius ?? 0) }) as LayerPatch)}
          />
          <div className="flex-1" />
        </Row>
      )}
      <Row>
        <NumberField
          label="Corner smoothing"
          prefix="Smooth"
          suffix="%"
          min={0}
          max={100}
          disabled={perCorner}
          value={smoothing}
          onCommit={(value) => setEach('Change corner smoothing', () => ({ cornerSmoothing: value / 100 }) as LayerPatch)}
        />
        <button
          type="button"
          className="ev-button !px-2 text-[11px]"
          title="iOS corner smoothing (60%)"
          aria-label="iOS corner smoothing"
          onClick={() => setEach('Change corner smoothing', () => ({ cornerSmoothing: IOS_SMOOTHING }) as LayerPatch)}
        >
          iOS
        </button>
        {rounded.every((layer) => hasCornerRadius(layer)) && (
          <button
            type="button"
            className="ev-icon-button"
            aria-label="Separate corner smoothing"
            aria-pressed={perCorner}
            title="Smooth each corner separately"
            onClick={() =>
              setEach('Change corner smoothing', (layer) => {
                const value = smoothingOf(layer);
                return { cornerSmoothing: perCorner ? value : [value, value, value, value] } as LayerPatch;
              })
            }
          >
            <Icon name="corners" size={14} />
          </button>
        )}
      </Row>
      {perCorner && (
        <div className="grid grid-cols-2 gap-2">
          {[0, 1, 3, 2].map((corner) => (
            <NumberField
              key={corner}
              label={`${CORNER_LABELS[corner]} smoothing`}
              prefix={CORNER_LABELS[corner]}
              suffix="%"
              min={0}
              max={100}
              value={shared(rounded, (layer) => Math.round((((layer as WithCorners).cornerSmoothing as number[])[corner] ?? 0) * 100))}
              onCommit={(value) =>
                setEach('Change corner smoothing', (layer) => {
                  const list = [...((layer.cornerSmoothing as number[]) ?? [0, 0, 0, 0])];
                  list[corner] = value / 100;
                  return { cornerSmoothing: list } as LayerPatch;
                })
              }
            />
          ))}
        </div>
      )}
    </>
  );
}
