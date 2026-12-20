/**
 * Which codegen plugin's language Inspect shows (null for a built-in one),
 * kept on this device, and a counter per plugin that its
 * `evora.codegen.refresh()` and a changed preference turn, so that Inspect
 * asks for the code again. See `src/plugins/codegen.ts`.
 */
import { createStore } from 'zustand/vanilla';

export interface CodegenChoice {
  pluginId: string;
  value: string;
}

export interface CodegenUiState {
  choice: CodegenChoice | null;
  refresh: Record<string, number>;
}

const CHOICE_KEY = 'evora.codegen.language';

function readChoice(): CodegenChoice | null {
  try {
    const raw = globalThis.localStorage?.getItem(CHOICE_KEY);
    const value = raw ? (JSON.parse(raw) as Partial<CodegenChoice>) : null;
    return value && typeof value.pluginId === 'string' && typeof value.value === 'string' ? { pluginId: value.pluginId, value: value.value } : null;
  } catch {
    return null;
  }
}

export const codegenStore = createStore<CodegenUiState>()(() => ({ choice: readChoice(), refresh: {} }));

export function setCodegenChoice(choice: CodegenChoice | null): void {
  codegenStore.setState({ choice });
  try {
    if (choice) globalThis.localStorage?.setItem(CHOICE_KEY, JSON.stringify(choice));
    else globalThis.localStorage?.removeItem(CHOICE_KEY);
  } catch {
    // Not kept: the choice lasts until the editor closes.
  }
}

/** Asks Inspect to get a plugin's code again. */
export function bumpCodegen(pluginId: string): void {
  codegenStore.setState((s) => ({ refresh: { ...s.refresh, [pluginId]: (s.refresh[pluginId] ?? 0) + 1 } }));
}
