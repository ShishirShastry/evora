/** The website dialog (src/ui/editor/WebsiteDialog.tsx) opens on this event. */
export const WEBSITE_EVENT = 'evora:website';

export function openWebsite(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent(WEBSITE_EVENT));
}
