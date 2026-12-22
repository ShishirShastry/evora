import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { IndexedDbStorage } from './persistence/indexedDbStorage';
import { App } from './ui/App';
import { LanguageMount } from './ui/LanguageDialog';
import { DesktopMount } from './ui/desktop/DesktopMount';

/** Draws the application. Loaded by `main.tsx` once the interface's language is known. */
export function start(): void {
  const root = document.getElementById('root');
  if (!root) throw new Error('Missing #root element');

  const storage = new IndexedDbStorage();

  createRoot(root).render(
    <StrictMode>
      <App storage={storage} />
      {/* The desktop app's files, menus and settings (Phase 10); nothing in a browser. */}
      <DesktopMount storage={storage} />
      <LanguageMount />
    </StrictMode>,
  );
}
