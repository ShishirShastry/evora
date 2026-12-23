import type { LayerCode } from '../../core';

/** The script React layers run on (src/ui/code/reactSandbox.ts), loaded the first time one runs. */
let script: string | null = null;
let loading: Promise<string> | null = null;

export const reactScriptNow = (): string | null => script;

export function loadReactScript(): Promise<string> {
  loading ??= import('virtual:evora-react-sandbox').then(
    (module) => (script = module.default),
    (error: unknown) => {
      // Tried again the next time.
      loading = null;
      throw error;
    },
  );
  return loading;
}

/** The script for this code: none for code that is not React. */
export const scriptFor = (code: LayerCode): Promise<string | undefined> => (code.react ? loadReactScript() : Promise.resolve(undefined));
