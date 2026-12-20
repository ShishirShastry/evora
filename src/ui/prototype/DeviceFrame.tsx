import type { ReactNode } from 'react';
import type { DeviceArtwork } from '../../core/prototype/devices';

/**
 * A device drawn round the presented screen (1.1): the vector body under
 * it, the screen (the prototype's canvas) in its place with the screen's
 * rounded corners, and the camera over it. Everything scales together.
 */
export function DeviceFrame({ art, scale, device, children }: { art: DeviceArtwork; scale: number; device: string; children: ReactNode }) {
  const url = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  const { screen } = art;
  return (
    <div className="relative m-auto flex-none" style={{ width: art.width * scale, height: art.height * scale, filter: 'drop-shadow(0 30px 60px rgba(0,0,0,0.45))' }} data-device={device} data-device-frame="">
      <img alt="" aria-hidden="true" draggable={false} src={url(art.svg)} className="pointer-events-none absolute inset-0 h-full w-full select-none" />
      <div className="absolute overflow-hidden" style={{ left: screen.x * scale, top: screen.y * scale, width: screen.width * scale, height: screen.height * scale, borderRadius: screen.radius * scale }}>
        {children}
      </div>
      <img alt="" aria-hidden="true" draggable={false} src={url(art.overlay)} className="pointer-events-none absolute inset-0 h-full w-full select-none" />
    </div>
  );
}
