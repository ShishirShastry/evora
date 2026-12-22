import { useEffect, useState } from 'react';
import { reportUrl } from './listFormat';
import type { PublicList } from './publicList';

/** A number that changes when the public list does, or is turned on or off: what shows it asks again then. */
export function usePublicList(list: PublicList | undefined): number {
  const [version, setVersion] = useState(0);
  useEffect(() => list?.onChange(() => setVersion((n) => n + 1)), [list]);
  return version;
}

/** Turns the public list on or off on this device. */
export function PublicListSetting({ list }: { list: PublicList | undefined }) {
  usePublicList(list);
  if (!list) return null;
  return (
    <label className="mt-4 flex items-start gap-2 text-[11.5px] leading-relaxed text-dim">
      <input type="checkbox" className="mt-[3px]" checked={list.enabled()} onChange={(event) => list.setEnabled(event.currentTarget.checked)} />
      <span>Show the public list: what people offer to everyone, read from GitHub (raw.githubusercontent.com) when you open this page.</span>
    </label>
  );
}

/** Reports an entry of the public list, on GitHub. */
export function ReportLink({ entry }: { entry: { title: string; issue: number } }) {
  return (
    <a className="text-dim underline hover:text-ink" href={reportUrl(entry)} target="_blank" rel="noreferrer noopener">
      Report on GitHub…
    </a>
  );
}
