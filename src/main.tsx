import './fonts';
import './index.css';
import { loadLanguage } from './i18n/language';
import { loadPreferences } from './persistence/prefs';
import { applyTheme } from './ui/theme';

// The theme is a preference of this device: it is in place before anything is drawn.
applyTheme(loadPreferences().theme);

// So is the language, whose words are needed before the interface's modules are read.
void loadLanguage()
  .then(() => import('./start'))
  .then(({ start }) => start());
