import type { AssetInfo, ImagePaint, VideoSettings } from '../../core';

/**
 * A video fill's settings in the Design tab: which video it is, how long it
 * plays, and how it plays in prototypes (on the canvas it shows its first
 * frame). Figma's own options: autoplay, loop, muted, controls.
 */

const OPTIONS: readonly (readonly [keyof Omit<VideoSettings, 'hash'>, string])[] = [
  ['autoplay', 'Autoplay'],
  ['loop', 'Loop'],
  ['muted', 'Muted'],
  ['controls', 'Show controls'],
];

/** "1:05" for 65 seconds. */
export function formatDuration(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  const minutes = Math.floor(whole / 60);
  return `${minutes}:${String(whole % 60).padStart(2, '0')}`;
}

export function VideoPaintFields({
  name,
  paint,
  video,
  assets,
  onChange,
}: {
  name: string;
  paint: ImagePaint;
  video: VideoSettings;
  assets: Readonly<Record<string, AssetInfo>>;
  onChange: (paint: ImagePaint, label: string) => void;
}) {
  const info = assets[video.hash];
  return (
    <div className="flex flex-col gap-0.5" aria-label={`${name} video`}>
      <p className="m-0 text-[11px] text-faint">
        Video{info ? ` · ${info.name}` : ' · missing'}
        {info?.duration ? ` · ${formatDuration(info.duration)}` : ''} · plays in prototypes
      </p>
      <div className="grid grid-cols-2 gap-x-2">
        {OPTIONS.map(([key, text]) => (
          <label key={key} className="flex h-6 cursor-pointer items-center gap-1.5 text-[11px]">
            <input
              type="checkbox"
              aria-label={`${name} video ${text.toLowerCase()}`}
              className="h-3.5 w-3.5 flex-none cursor-pointer"
              checked={video[key]}
              onChange={(event) => onChange({ ...paint, video: { ...video, [key]: event.currentTarget.checked } }, `Change video ${text.toLowerCase()}`)}
            />
            {text}
          </label>
        ))}
      </div>
    </div>
  );
}
