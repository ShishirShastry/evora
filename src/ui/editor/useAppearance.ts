import { useEffect } from 'react';
import { loadPreferences, savePreferences } from '../../persistence/prefs';
import type { EditorStore } from '../../state/editorStore';
import { enhancedContrast, setViewModes, viewModes } from '../../state/viewModes';
import { applyContrast, systemTheme, systemWantsContrast, watchSystemAppearance } from '../theme';

/**
 * Keeps the editor's appearance in step with its preferences and the
 * operating system: the theme follows the system when asked to, enhanced
 * contrast comes on when chosen or when the system asks for more, and both
 * preferences are remembered on this device.
 */
export function useAppearance(store: EditorStore): void {
  useEffect(() => {
    const preferences = loadPreferences();
    setViewModes({ followSystemTheme: preferences.followSystemTheme, contrast: preferences.contrast, systemWantsContrast: systemWantsContrast() });
    const sync = (): void => {
      const modes = viewModes.getState();
      if (modes.followSystemTheme) store.getState().setTheme(systemTheme());
      applyContrast(enhancedContrast(modes));
    };
    sync();
    const stopSystem = watchSystemAppearance(() => {
      setViewModes({ systemWantsContrast: systemWantsContrast() });
      sync();
    });
    const stopModes = viewModes.subscribe((state, previous) => {
      if (state.followSystemTheme !== previous.followSystemTheme || state.contrast !== previous.contrast) {
        savePreferences({ followSystemTheme: state.followSystemTheme, contrast: state.contrast });
      }
      sync();
    });
    // Choosing a theme by hand stops following the system.
    const stopStore = store.subscribe((state, previous) => {
      if (state.theme !== previous.theme && viewModes.getState().followSystemTheme && state.theme !== systemTheme()) setViewModes({ followSystemTheme: false });
    });
    return () => {
      stopSystem();
      stopModes();
      stopStore();
      setViewModes({ hideUI: false, outline: false, simulation: 'NONE' });
    };
  }, [store]);
}
