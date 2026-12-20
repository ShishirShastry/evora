import type { MediaCommand } from '../../core';
import type { VideoControlState } from '../../engine/media/playback';
import { formatDuration } from '../panels/VideoPaintFields';

/**
 * The controls over a video in a prototype whose fill asks for them: play
 * or pause, mute, and a timeline to jump along, at the foot of the video.
 */
export function VideoControls({ controls, scale, onCommand }: { controls: readonly VideoControlState[]; scale: number; onCommand: (command: MediaCommand) => void }) {
  return (
    <>
      {controls.map((video) => {
        const { bounds } = video;
        const command = (action: MediaCommand['action'], time = 0): void => onCommand({ nodeId: video.nodeId, action, time });
        return (
          <div
            key={video.nodeId}
            data-video-controls={video.nodeId}
            className="absolute flex items-center gap-1.5 px-2 text-[11px] text-white"
            style={{ left: bounds.x * scale, top: (bounds.y + bounds.height) * scale - 32, width: bounds.width * scale, height: 32, background: 'linear-gradient(transparent, rgba(0,0,0,0.55))' }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <button type="button" className="flex h-6 w-6 flex-none items-center justify-center rounded" aria-label={video.playing ? 'Pause video' : 'Play video'} onClick={() => command('TOGGLE_PLAY')}>
              {video.playing ? '❚❚' : '▶'}
            </button>
            <input
              type="range"
              aria-label="Video time"
              className="min-w-0 flex-1"
              min={0}
              max={Math.max(0.01, video.duration)}
              step={0.01}
              value={Math.min(video.time, video.duration || video.time)}
              onChange={(event) => command('JUMP_TO', Number(event.currentTarget.value))}
            />
            <span className="flex-none tabular-nums">{formatDuration(video.time)}</span>
            <button type="button" className="flex h-6 flex-none items-center justify-center rounded px-1" aria-label={video.muted ? 'Unmute video' : 'Mute video'} onClick={() => command(video.muted ? 'UNMUTE' : 'MUTE')}>
              {video.muted ? 'Unmute' : 'Mute'}
            </button>
          </div>
        );
      })}
    </>
  );
}

/** Whether two lists of control states would show the same (to the tenth of a second). */
export function sameControls(a: readonly VideoControlState[], b: readonly VideoControlState[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i] as VideoControlState;
    return (
      x.nodeId === y.nodeId &&
      x.playing === y.playing &&
      x.muted === y.muted &&
      Math.round(x.time * 10) === Math.round(y.time * 10) &&
      Math.round(x.duration * 10) === Math.round(y.duration * 10) &&
      x.bounds.x === y.bounds.x &&
      x.bounds.y === y.bounds.y &&
      x.bounds.width === y.bounds.width &&
      x.bounds.height === y.bounds.height
    );
  });
}
