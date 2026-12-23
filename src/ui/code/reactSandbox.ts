/**
 * What a React component in a code layer runs on, inside the layer's frame
 * (never in the app's own page): React, and a few lines that start the
 * component, give it its props and tell where an error was. A Vite plugin
 * (scripts/reactSandbox.ts) builds this file with React into one script,
 * which the app loads only when a React layer runs or is published.
 */
import * as React from 'react';
import * as ReactDOM from 'react-dom';
import { createRoot } from 'react-dom/client';

type Props = Record<string, string | number | boolean>;
interface Start {
  props: Props;
  /** Where the component's source is in the page: the line before its first, and how many it has. */
  before: number;
  lines: number;
}
interface Sandbox {
  h: typeof React.createElement;
  Fragment: typeof React.Fragment;
  module(name: string): unknown;
  component?: unknown;
}

const TAG = 'evora-code';

/** What React's most common messages say, which its production build has only the numbers of. */
const MESSAGES: Record<string, string> = {
  31: 'An object cannot be shown as it is. Show one of its values, or use a list.',
  130: 'An element is of a type that does not exist: a component’s name may be misspelled or not defined.',
  152: 'The component returned nothing. Return an element, or null.',
  300: 'Fewer hooks ran than the time before. Hooks cannot be used in a condition or after an early return.',
  301: 'The component sets its state each time it is drawn, without an end.',
  310: 'More hooks ran than the time before. Hooks cannot be used in a condition or after an early return.',
  185: 'The component changes its state without an end, probably in an effect without a list of what it depends on.',
  321: 'A hook was used outside a component.',
};

(function start(global: Window & typeof globalThis & { __evoraReact?: unknown }) {
  // Components pasted from elsewhere often use React without importing it.
  Object.assign(global, { React, ReactDOM });
  const modules: Record<string, unknown> = { react: { ...React, default: React }, 'react-dom': { ...ReactDOM, default: ReactDOM } };

  // Two scripts call this one after the other: a component the browser cannot read never comes to run, and is told of all the same.
  global.__evoraReact = ({ props, before, lines }: Start): ((component: (sandbox: Sandbox) => void) => void) => {
    const told = new Set<string>();
    const report = (error: unknown, line?: number, guess?: number): void => {
      let message = error instanceof Error || (error !== null && typeof error === 'object' && 'message' in error) ? String((error as Error).message) : String(error);
      const number = /^Minified React error #(\d+)/.exec(message)?.[1];
      if (number) message = MESSAGES[number] ?? `React error ${number}.`;
      let at = line;
      if (at === undefined) {
        for (const found of String((error as Error | undefined)?.stack ?? '').matchAll(/:(\d+):\d+\)?$/gm)) {
          const candidate = Number(found[1]) - before;
          if (candidate >= 1 && candidate <= lines) {
            at = candidate;
            break;
          }
        }
      }
      at ??= guess;
      message = message.replace(/^Uncaught (?:\w*Error: )?/, '');
      const known = `${at}:${message}`;
      if (told.has(known)) return;
      told.add(known);
      parent.postMessage({ tag: TAG, type: 'error', message: message.slice(0, 500), ...(at !== undefined && at >= 1 && at <= lines ? { line: at } : {}) }, '*');
    };
    addEventListener('error', (event) => {
      event.stopImmediatePropagation();
      report(event.error ?? event.message, undefined, event.lineno - before);
    }, true);
    addEventListener('unhandledrejection', (event) => {
      event.stopImmediatePropagation();
      report(event.reason);
    }, true);

    return (component) => run(component, props, report);
  };

  const run = (component: (sandbox: Sandbox) => void, props: Props, report: (error: unknown, line?: number) => void): void => {
    const place = document.createElement('div');
    place.id = 'root';
    document.body.append(place);
    const sandbox: Sandbox = {
      h: React.createElement,
      Fragment: React.Fragment,
      module: (name) => modules[name],
    };
    try {
      component(sandbox);
    } catch (error) {
      report(error);
      return;
    }
    const type = sandbox.component as React.ComponentType<Props>;
    if (typeof type !== 'function' && (type === null || typeof type !== 'object')) {
      report('What is exported is not a component.', 1);
      return;
    }
    const root = createRoot(place, { onUncaughtError: (error) => report(error), onCaughtError: (error) => report(error) });
    const show = (next: Props): void => root.render(React.createElement(type, next));
    show(props);
    addEventListener('message', (event) => {
      const message = event.data as { tag?: unknown; type?: unknown; props?: Props } | null;
      if (event.source === parent && message?.tag === TAG && message.type === 'props' && message.props && typeof message.props === 'object') show(message.props);
    });
  };
})(window);
