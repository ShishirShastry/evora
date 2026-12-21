import { useEffect, useRef, useState } from 'react';
import type { FigmaParameter } from '../../plugins/manifest';
import { Dialog } from '../components/Dialog';

/** What the plugin answers while a parameter is typed (figma.parameters "input"). */
export interface ParameterAnswer {
  suggestions: { name: string; data: unknown }[];
  error?: string;
  freeform?: boolean;
}

interface ParameterPromptProps {
  pluginName: string;
  commandName: string;
  parameters: FigmaParameter[];
  /** Asks the plugin for suggestions for a parameter, given what is typed and the parameters chosen so far. */
  query(key: string, text: string, given: Record<string, unknown>): Promise<ParameterAnswer>;
  onDone(values: Record<string, unknown>): void;
  onCancel(): void;
}

/**
 * A command's parameters, as Figma asks for them in its quick actions: one at
 * a time, with the plugin's suggestions for what is typed. Enter takes the
 * highlighted suggestion (or the text, where the parameter allows any text),
 * an optional parameter can be left empty, Escape stops the plugin.
 */
export function ParameterPrompt({ pluginName, commandName, parameters, query, onDone, onCancel }: ParameterPromptProps) {
  const [index, setIndex] = useState(0);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [text, setText] = useState('');
  const [answer, setAnswer] = useState<ParameterAnswer | null>(null);
  const [active, setActive] = useState(0);
  const asked = useRef(0);
  const parameter = parameters[index] as FigmaParameter;

  useEffect(() => {
    const ticket = ++asked.current;
    const timer = setTimeout(() => {
      query(parameter.key, text, values).then(
        (next) => {
          if (ticket !== asked.current) return;
          setAnswer(next);
          setActive(0);
        },
        (error: unknown) => {
          if (ticket === asked.current) setAnswer({ suggestions: [], error: error instanceof Error ? error.message : String(error) });
        },
      );
    }, 120);
    return () => clearTimeout(timer);
  }, [parameter, text, values, query]);

  const choose = (value: unknown): void => {
    const next = { ...values };
    if (value !== undefined) next[parameter.key] = value;
    if (index + 1 >= parameters.length) {
      onDone(next);
      return;
    }
    setValues(next);
    setIndex(index + 1);
    setText('');
    setAnswer(null);
  };

  const accept = (): void => {
    const suggestion = answer?.suggestions[active];
    if (suggestion && !answer?.error) choose(suggestion.data);
    else if (text === '' && parameter.optional) choose(undefined);
    else if (text !== '' && (parameter.allowFreeform || answer?.freeform) && !answer?.error) choose(text);
  };

  const suggestions = answer?.suggestions ?? [];
  return (
    <Dialog title={`${pluginName}: ${commandName}`} onClose={onCancel} width={420}>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap gap-1 text-[11px] text-dim" aria-label="Parameters">
          {parameters.map((p, i) => (
            <span key={p.key} className={i === index ? 'font-semibold text-ink' : ''}>
              {p.name}
              {i < index && values[p.key] !== undefined ? `: ${String((suggestions.find((s) => s.data === values[p.key])?.name ?? values[p.key]) as string)}` : ''}
              {i < parameters.length - 1 ? ' ›' : ''}
            </span>
          ))}
        </div>
        <input
          data-autofocus
          className="ev-field"
          aria-label={parameter.name}
          placeholder={parameter.description ?? parameter.name}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown') {
              event.preventDefault();
              setActive((a) => Math.min(a + 1, Math.max(0, suggestions.length - 1)));
            } else if (event.key === 'ArrowUp') {
              event.preventDefault();
              setActive((a) => Math.max(0, a - 1));
            } else if (event.key === 'Enter' || event.key === 'Tab') {
              event.preventDefault();
              accept();
            }
          }}
        />
        {answer?.error && (
          <p role="alert" className="m-0 text-[11px] text-danger">
            {answer.error}
          </p>
        )}
        {!answer && <p className="m-0 text-[11px] text-dim">Waiting for the plugin…</p>}
        {suggestions.length > 0 && (
          <ul role="listbox" aria-label={`Suggestions for ${parameter.name}`} className="m-0 flex max-h-[240px] list-none flex-col overflow-auto p-0">
            {suggestions.map((s, i) => (
              <li
                key={`${s.name}-${i}`}
                role="option"
                aria-selected={i === active}
                className={`cursor-pointer rounded-md px-2 py-1.5 ${i === active ? 'bg-accent text-white' : 'text-ink'}`}
                onPointerEnter={() => setActive(i)}
                onClick={() => choose(s.data)}
              >
                {s.name}
              </li>
            ))}
          </ul>
        )}
        {parameter.optional && <p className="m-0 text-[11px] text-dim">Optional: press Enter with nothing typed to leave it out.</p>}
      </div>
    </Dialog>
  );
}
