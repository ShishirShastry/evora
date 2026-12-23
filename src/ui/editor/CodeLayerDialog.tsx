import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CODE_MAX, codeOf, codePropsOf, isLayer, readComponent, sameCode, type LayerCode, type NodeId } from '../../core';
import { phrase } from '../../i18n/phrase';
import { translateMessage } from '../../i18n/translate';
import { addCodeLayer, CODE_LAYER_EVENT, NEW_CODE, saveCode, type CodePicture } from '../../state/codeLayers';
import { importImageFiles } from '../../state/images';
import { captureCode } from '../code/capture';
import { CodeDocument } from '../code/CodeFrames';
import { CODE_MESSAGE, codeHelper } from '../code/helper';
import { NEW_REACT_CODE } from '../code/newReact';
import { useCopyRestricted } from '../collab/useSharing';
import { Dialog } from '../components/Dialog';
import { useEditor, useEditorContext } from './EditorContext';

/**
 * A code layer's window: its HTML, CSS and JavaScript, and a preview beside
 * them. The preview runs only when Run is pressed, since the code may be
 * someone else's; saving runs it once more, unseen, for the layer's picture.
 */

/** Opens the window when asked (File ▸ Add code layer…, the Design tab, a double-click on the layer). */
export function CodeLayerMount() {
  const [target, setTarget] = useState<{ id: NodeId | null } | null>(null);
  const restricted = useCopyRestricted();
  useEffect(() => {
    const onOpen = (event: Event): void => setTarget({ id: (event as CustomEvent<NodeId | null>).detail });
    window.addEventListener(CODE_LAYER_EVENT, onOpen);
    return () => window.removeEventListener(CODE_LAYER_EVENT, onOpen);
  }, []);
  return target && !restricted ? <CodeLayerDialog key={target.id ?? 'new'} id={target.id} onClose={() => setTarget(null)} /> : null;
}

const PARTS = [
  ['html', 'HTML'],
  ['css', 'CSS'],
  ['js', 'JavaScript'],
] as const;
const REACT_PARTS = [
  ['js', 'Component'],
  ['css', 'CSS'],
] as const;

const NEW_SIZE = { width: 400, height: 300 };
const PREVIEW = { width: 420, height: 360 };

const atLine = (message: string, line: unknown): string => (typeof line === 'number' && Number.isInteger(line) && line > 0 ? phrase(`Line ${line}: ${message}`) : message);

export function CodeLayerDialog({ id, onClose }: { id: NodeId | null; onClose: () => void }) {
  const { store, storage, images } = useEditorContext();
  const readOnly = useEditor((s) => s.readOnly);
  const [layer] = useState(() => (id === null ? undefined : store.getState().doc.nodes[id]));
  const [saved] = useState<LayerCode>(() => codeOf(layer) ?? NEW_CODE);
  const [code, setCode] = useState<LayerCode>(saved);
  const [part, setPart] = useState<'html' | 'css' | 'js'>(saved.react ? 'js' : 'html');
  /** What was written of the other kind of new layer, for when the person goes back to it. */
  const [other, setOther] = useState<LayerCode>(NEW_REACT_CODE);
  const parts = code.react ? REACT_PARTS : PARTS;
  const props = useMemo(() => codePropsOf(isLayer(layer) && layer.type === 'RECTANGLE' ? { ...layer, code } : undefined, code), [layer, code]);
  /** What the preview runs, with a number of its own for each press of Run. */
  const [run, setRun] = useState<{ code: LayerCode; key: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  const size = isLayer(layer) ? { width: Math.max(1, Math.round(layer.width)), height: Math.max(1, Math.round(layer.height)) } : NEW_SIZE;
  const changed = !sameCode(code, saved) && !(id === null && sameCode(code, NEW_REACT_CODE));
  const scale = Math.min(1, PREVIEW.width / size.width, PREVIEW.height / size.height);

  const start = (): void => {
    const error = code.react ? readComponent(code.js).error : null;
    setErrors(error ? [atLine(error.message, error.line)] : []);
    if (error) {
      setRun(null);
      return;
    }
    setRun({ code, key: (run?.key ?? 0) + 1 });
  };
  // The sandbox has no translations: it says things in English.
  const onMessage = useCallback((data: unknown) => {
    const message = data as { tag?: unknown; type?: unknown; message?: unknown; line?: unknown } | null;
    if (message?.tag !== CODE_MESSAGE || message.type !== 'error' || typeof message.message !== 'string') return;
    const text = atLine(translateMessage(message.message.slice(0, 500)), message.line);
    setErrors((current) => (current.includes(text) || current.length >= 5 ? current : [...current, text]));
  }, []);

  const save = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setProblem(null);
    // One at a time: a preview caught in a loop would hold up the picture.
    setRun(null);
    // Code that cannot be read is kept as it is, with the picture there was.
    const bytes = code.react && readComponent(code.js).error ? null : await captureCode(code, size, { props });
    let picture: CodePicture | null = null;
    if (bytes) {
      const { imported } = await importImageFiles(storage, images, [new File([bytes as unknown as BlobPart], 'Code.png', { type: 'image/png' })]);
      if (imported[0]) picture = { hash: imported[0].hash, info: imported[0].info };
    }
    if (!open.current) return;
    if (id === null ? addCodeLayer(store, code, size, picture) !== null : saveCode(store, id, code, picture)) {
      onClose();
      return;
    }
    setBusy(false);
    setProblem(id === null || store.getState().readOnly ? 'This file cannot be changed now.' : 'This layer has been deleted. Copy the code to keep it.');
  };
  const leave = (): void => {
    if (changed && !readOnly) setLeaving(true);
    else onClose();
  };

  return (
    <Dialog
      title={id === null ? 'Add code layer' : isLayer(layer) ? layer.name : 'Code layer'}
      width={940}
      onClose={leave}
      footer={
        leaving ? (
          <>
            <p role="alert" className="m-0 mr-auto self-center text-[12px]">
              Your changes to the code are not saved.
            </p>
            <button type="button" className="ev-button" onClick={() => setLeaving(false)}>
              Keep editing
            </button>
            <button type="button" className="ev-button" onClick={onClose}>
              Discard changes
            </button>
          </>
        ) : (
          <>
            {(problem || busy) && (
              <p role="status" className={`m-0 mr-auto self-center text-[12px] ${problem ? 'text-danger' : 'text-dim'}`}>
                {problem ?? 'Making the picture of the layer…'}
              </p>
            )}
            <button type="button" className="ev-button" onClick={leave}>
              {readOnly ? 'Close' : 'Cancel'}
            </button>
            {!readOnly && (
              <button type="button" className="ev-button ev-button-primary" disabled={busy} onClick={() => void save()}>
                {id === null ? 'Add to canvas' : 'Save'}
              </button>
            )}
          </>
        )
      }
    >
      <div className="flex gap-4 text-[12px]">
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {id === null && (
            <select
              aria-label="Kind of code"
              className="ev-field"
              value={code.react ? 'react' : 'page'}
              disabled={busy}
              onChange={(event) => {
                if ((event.currentTarget.value === 'react') === (code.react === true)) return;
                setOther(code);
                setCode(other);
                setPart(other.react ? 'js' : 'html');
                setRun(null);
                setErrors([]);
              }}
            >
              <option value="page">HTML, CSS and JavaScript</option>
              <option value="react">React component</option>
            </select>
          )}
          <div role="tablist" aria-label="Parts of the code" className="flex gap-1">
            {parts.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                id={`code-tab-${key}`}
                aria-selected={part === key}
                aria-controls="code-text"
                className={`h-7 rounded-[7px] border-0 px-3 text-[12px] ${part === key ? 'bg-selected font-medium text-ink' : 'bg-transparent text-dim hover:bg-hover'}`}
                onClick={() => setPart(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <textarea
            id="code-text"
            key={part}
            data-autofocus
            aria-label={parts.find(([key]) => key === part)?.[1]}
            className="w-full resize-none rounded-[8px] border border-line bg-field p-3 text-[12px] leading-[1.5] text-ink outline-none focus:border-accent"
            style={{ height: PREVIEW.height - (id === null ? 36 : 0), tabSize: 2, fontFamily: 'ui-monospace, SFMono-Regular, Consolas, Menlo, monospace' }}
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            wrap="off"
            readOnly={readOnly || busy}
            maxLength={CODE_MAX}
            value={code[part]}
            onChange={(event) => {
              const text = event.currentTarget.value;
              setCode((current) => ({ ...current, [part]: text }));
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
                event.preventDefault();
                start();
              }
            }}
          />
        </div>
        <div className="flex flex-none flex-col gap-2" style={{ width: PREVIEW.width }}>
          <div className="flex h-7 items-center gap-2">
            <span className="flex-1 text-dim">
              Preview {size.width} × {size.height}
            </span>
            {run && (
              <button type="button" className="ev-button" onClick={() => setRun(null)}>
                Stop
              </button>
            )}
            <button type="button" className="ev-button" title="Ctrl+Enter" disabled={busy} onClick={start}>
              {run ? 'Run again' : 'Run'}
            </button>
          </div>
          <div className="relative flex items-center justify-center overflow-hidden rounded-[8px] border border-line bg-field" style={{ height: PREVIEW.height }}>
            {run ? (
              <div className="relative overflow-hidden" style={{ width: size.width * scale, height: size.height * scale }}>
                <CodeDocument
                  key={run.key}
                  title="Code preview"
                  code={run.code}
                  props={props}
                  helper={codeHelper()}
                  onMessage={onMessage}
                  className="absolute left-0 top-0 border-0 bg-white"
                  style={{ width: size.width, height: size.height, transform: `scale(${scale})`, transformOrigin: '0 0' }}
                />
              </div>
            ) : (
              <p className="m-0 px-8 text-center text-dim">Press Run to try the code. It runs apart from Evora: it cannot see your files or account, or use the internet.</p>
            )}
          </div>
          {errors.length > 0 && (
            <ul role="alert" className="m-0 flex max-h-24 list-none flex-col gap-1 overflow-auto p-0 text-[11.5px] text-danger">
              {errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Dialog>
  );
}
