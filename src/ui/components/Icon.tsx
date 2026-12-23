import { useId, type ReactNode } from 'react';

export type IconName =
  | 'sticky'
  | 'connector'
  | 'stamp'
  | 'templates'
  | 'routeStraight'
  | 'routeCurved'
  | 'roundedRectangle'
  | 'component'
  | 'instance'
  | 'layoutRow'
  | 'layoutColumn'
  | 'move'
  | 'hand'
  | 'frame'
  | 'rectangle'
  | 'ellipse'
  | 'line'
  | 'polygon'
  | 'star'
  | 'eye'
  | 'eyeOff'
  | 'lock'
  | 'unlock'
  | 'chevronLeft'
  | 'chevronRight'
  | 'chevronDown'
  | 'plus'
  | 'minus'
  | 'undo'
  | 'redo'
  | 'menu'
  | 'trash'
  | 'pause'
  | 'stop'
  | 'timer'
  | 'vote'
  | 'sound'
  | 'soundOff'
  | 'microphone'
  | 'microphoneOff'
  | 'close'
  | 'file'
  | 'more'
  | 'check'
  | 'group'
  | 'alignLeft'
  | 'alignCenterX'
  | 'alignRight'
  | 'alignTop'
  | 'alignCenterY'
  | 'alignBottom'
  | 'distributeH'
  | 'distributeV'
  | 'text'
  | 'textLeft'
  | 'textCenter'
  | 'textRight'
  | 'textJustify'
  | 'textTop'
  | 'textMiddle'
  | 'textBottom'
  | 'corners'
  | 'code'
  | 'vector'
  | 'pen'
  | 'pencil'
  | 'brush'
  | 'shapeBuilder'
  | 'arrow'
  | 'bucket'
  | 'eraser'
  | 'cut'
  | 'scale'
  | 'union'
  | 'subtract'
  | 'intersect'
  | 'exclude'
  | 'mask'
  | 'handles'
  | 'play'
  | 'comment'
  | 'link'
  | 'bell'
  | 'mail'
  | 'users'
  | 'send'
  | 'device'
  | 'cloudOff'
  | 'slice'
  | 'section'
  | 'crop'
  | 'blend';

const s = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Evora's own icon set: simple 16px line icons drawn for this project. */
const PATHS: Record<IconName, ReactNode> = {
  move: <path {...s} d="M3.5 2.5l9 4.6-3.7 1.2-1.3 3.7z" />,
  brush: <path {...s} d="M13.5 2.5L7.2 8.8M7.2 8.8c-1.6-.4-3 .6-3 2.2 0 1.2-.7 2-1.7 2.5 2.3.6 5.2.1 5.4-2.5l-.7-2.2z" />,
  shapeBuilder: (
    <>
      <circle {...s} cx="6" cy="8" r="3.8" />
      <circle {...s} cx="10" cy="8" r="3.8" />
      <path {...s} d="M8 5.2v5.6" strokeDasharray="1 1.4" />
    </>
  ),
  hand: <path {...s} d="M5.5 8V3.8a1 1 0 0 1 2 0V7m0-3.7a1 1 0 0 1 2 0V7m0-2.6a1 1 0 0 1 2 0V9.5c0 2.5-1.6 4-3.9 4-1.7 0-2.6-.7-3.5-2.1L3 9.6c-.5-.9.6-1.7 1.3-1l1.2 1.2" />,
  frame: <path {...s} d="M5 2v12M11 2v12M2 5h12M2 11h12" />,
  section: <path {...s} d="M2.5 2.5h5v3h6v8h-11zM2.5 5.5h5" />,
  slice: <path {...s} d="M3 13L13 3M2.5 2.5h3M10.5 13.5h3M2.5 2.5v3M13.5 10.5v3" />,
  crop: <path {...s} d="M4.5 1.5v10h10M1.5 4.5h10v10" />,
  blend: (
    <>
      <circle {...s} cx="6" cy="8" r="4" />
      <path d="M10 4a4 4 0 0 1 0 8 4 4 0 0 1 0-8z" fill="currentColor" opacity="0.5" />
      <circle {...s} cx="10" cy="8" r="4" />
    </>
  ),
  rectangle: <rect {...s} x="2.5" y="3.5" width="11" height="9" rx="1" />,
  sticky: <path {...s} d="M3.5 2.5h9a1 1 0 0 1 1 1v6l-4 4h-6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM13.5 9.5h-4v4" />,
  connector: <path {...s} d="M2.5 12.5H8v-9h5M10.8 1.3L13 3.5l-2.2 2.2" />,
  stamp: <path {...s} d="M6.2 9.5c.6-1.6-.2-2.5-.2-4a2 2 0 0 1 4 0c0 1.5-.8 2.4-.2 4H12a1.5 1.5 0 0 1 1.5 1.5v1h-11v-1A1.5 1.5 0 0 1 4 9.5zM3 14.3h10" />,
  templates: <path {...s} d="M2.5 3.5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v2h-11zM2.5 8h5v5.5h-4a1 1 0 0 1-1-1zM10 8h3.5v4.5a1 1 0 0 1-1 1H10z" />,
  routeStraight: <path {...s} d="M3 13L13 3M9 3h4v4" />,
  routeCurved: <path {...s} d="M2.5 12.5c6.5 0 4-9 10.5-9M10.8 1.3L13 3.5l-2.2 2.2" />,
  roundedRectangle: <rect {...s} x="2.5" y="3.5" width="11" height="9" rx="3" />,
  ellipse: <circle {...s} cx="8" cy="8" r="5.5" />,
  line: <path {...s} d="M3 13L13 3" />,
  arrow: <path {...s} d="M3 13L13 3M7.5 3H13v5.5" />,
  bucket: (
    <>
      <path {...s} d="M7 2.8l5.4 5.4-4.6 4.6a1.2 1.2 0 0 1-1.7 0L2.4 9.1a1.2 1.2 0 0 1 0-1.7zM2.2 8.2h10.1M5.2 1.5l2.6 2.6" />
      <path d="M13.6 10.2s1.2 1.6 1.2 2.4a1.2 1.2 0 0 1-2.4 0c0-.8 1.2-2.4 1.2-2.4z" fill="currentColor" />
    </>
  ),
  eraser: <path {...s} d="M9.2 2.9l3.9 3.9a1 1 0 0 1 0 1.4L8.3 13H5.6L2.9 10.3a1 1 0 0 1 0-1.4l5-6a1 1 0 0 1 1.3 0zM5.4 6l4.7 4.9M5.6 13h8" />,
  cut: (
    <>
      <circle {...s} cx="4" cy="4.4" r="1.8" />
      <circle {...s} cx="4" cy="11.6" r="1.8" />
      <path {...s} d="M5.5 5.4L13.5 11.5M5.5 10.6L13.5 4.5" />
    </>
  ),
  polygon: <path {...s} d="M8 2.8l5.6 9.7H2.4z" />,
  star: <path {...s} d="M8 2.2l1.7 3.7 4 .5-3 2.7.8 4L8 11.1l-3.5 2 .8-4-3-2.7 4-.5z" />,
  eye: (
    <>
      <path {...s} d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle {...s} cx="8" cy="8" r="1.8" />
    </>
  ),
  eyeOff: <path {...s} d="M2.5 2.5l11 11M6.3 4a6 6 0 0 1 1.7-.3c4 0 6.5 4.3 6.5 4.3a11 11 0 0 1-2 2.5M9.9 11.9A6 6 0 0 1 8 12.3C4 12.3 1.5 8 1.5 8a11 11 0 0 1 2.6-3" />,
  lock: (
    <>
      <rect {...s} x="3.5" y="7" width="9" height="6.5" rx="1.2" />
      <path {...s} d="M5.5 7V5a2.5 2.5 0 0 1 5 0v2" />
    </>
  ),
  unlock: (
    <>
      <rect {...s} x="3.5" y="7" width="9" height="6.5" rx="1.2" />
      <path {...s} d="M5.5 7V5a2.5 2.5 0 0 1 4.8-1" />
    </>
  ),
  chevronLeft: <path {...s} d="M10 3.5L5.5 8 10 12.5" />,
  chevronRight: <path {...s} d="M6 3.5L10.5 8 6 12.5" />,
  chevronDown: <path {...s} d="M3.5 6L8 10.5 12.5 6" />,
  plus: <path {...s} d="M8 3v10M3 8h10" />,
  minus: <path {...s} d="M3 8h10" />,
  play: <path d="M5 3.2v9.6a.6.6 0 0 0 .9.5l7.6-4.8a.6.6 0 0 0 0-1L5.9 2.7a.6.6 0 0 0-.9.5z" fill="currentColor" />,
  undo: <path {...s} d="M3 6.5h6.5a3.5 3.5 0 0 1 0 7H6M3 6.5L6 3.5M3 6.5l3 3" />,
  redo: <path {...s} d="M13 6.5H6.5a3.5 3.5 0 0 0 0 7H10M13 6.5l-3-3M13 6.5l-3 3" />,
  menu: <path {...s} d="M2.5 4.5h11M2.5 8h11M2.5 11.5h11" />,
  trash: <path {...s} d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5" />,
  pause: <path {...s} d="M5.5 3.5v9M10.5 3.5v9" />,
  stop: <rect {...s} x="4" y="4" width="8" height="8" rx="1" />,
  timer: (
    <>
      <circle {...s} cx="8" cy="9" r="5" />
      <path {...s} d="M8 9V6M6.5 1.8h3" />
    </>
  ),
  vote: (
    <>
      <circle {...s} cx="8" cy="8" r="5.5" />
      <path {...s} d="M5.6 8.2l1.7 1.7 3.1-3.6" />
    </>
  ),
  sound: <path {...s} d="M2.5 6.2v3.6h2.3L8 12.6V3.4L4.8 6.2zM10.3 6a2.8 2.8 0 0 1 0 4M12 4.2a5.4 5.4 0 0 1 0 7.6" />,
  soundOff: <path {...s} d="M2.5 6.2v3.6h2.3L8 12.6V3.4L4.8 6.2zM10.5 6.2l3.5 3.6M14 6.2l-3.5 3.6" />,
  microphone: <path {...s} d="M8 2a2 2 0 0 0-2 2v3.5a2 2 0 0 0 4 0V4a2 2 0 0 0-2-2zM3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2" />,
  microphoneOff: <path {...s} d="M6 5.8v1.7a2 2 0 0 0 3 1.7M10 7V4a2 2 0 0 0-3.8-.9M3.5 7.5a4.5 4.5 0 0 0 7 3.7M12.5 7.5a4.5 4.5 0 0 1-.4 1.8M8 12v2M2.5 2.5l11 11" />,
  close: <path {...s} d="M4 4l8 8M12 4l-8 8" />,
  file: <path {...s} d="M4 2.5h5l3 3v8H4zM9 2.5v3h3" />,
  more: (
    <>
      <circle cx="3.5" cy="8" r="1.1" fill="currentColor" />
      <circle cx="8" cy="8" r="1.1" fill="currentColor" />
      <circle cx="12.5" cy="8" r="1.1" fill="currentColor" />
    </>
  ),
  check: <path {...s} d="M3.5 8.5l3 3 6-7" />,
  group: <path {...s} strokeDasharray="2 2" d="M2.5 2.5h11v11h-11z" />,
  alignLeft: <path {...s} d="M2.5 2v12M5 4.5h7v2.5H5zM5 9h4.5v2.5H5z" />,
  alignCenterX: <path {...s} d="M8 2v12M4 4.5h8v2.5H4zM5.5 9h5v2.5h-5z" />,
  alignRight: <path {...s} d="M13.5 2v12M4 4.5h7v2.5H4zM6.5 9H11v2.5H6.5z" />,
  alignTop: <path {...s} d="M2 2.5h12M4.5 5v7H7V5zM9 5v4.5h2.5V5z" />,
  alignCenterY: <path {...s} d="M2 8h12M4.5 4v8H7V4zM9 5.5v5h2.5v-5z" />,
  alignBottom: <path {...s} d="M2 13.5h12M4.5 4v7H7V4zM9 6.5V11h2.5V6.5z" />,
  distributeH: <path {...s} d="M2.5 2v12M13.5 2v12M6.5 4.5h3v7h-3z" />,
  distributeV: <path {...s} d="M2 2.5h12M2 13.5h12M4.5 6.5h7v3h-7z" />,
  text: <path {...s} d="M3.5 5V3.5h9V5M8 3.5v9M6.2 12.5h3.6" />,
  textLeft: <path {...s} d="M2.5 4h11M2.5 8h7M2.5 12h9" />,
  textCenter: <path {...s} d="M2.5 4h11M4.5 8h7M3.5 12h9" />,
  textRight: <path {...s} d="M2.5 4h11M6.5 8h7M4.5 12h9" />,
  textJustify: <path {...s} d="M2.5 4h11M2.5 8h11M2.5 12h11" />,
  textTop: <path {...s} d="M2.5 2.5h11M8 13.5V6M5.5 8.5L8 6l2.5 2.5" />,
  textMiddle: <path {...s} d="M2.5 8h11M8 2v3.5M6.3 4L8 5.5 9.7 4M8 14v-3.5M6.3 12L8 10.5 9.7 12" />,
  textBottom: <path {...s} d="M2.5 13.5h11M8 2.5V10M5.5 7.5L8 10l2.5-2.5" />,
  code: <path {...s} d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3.5l-2 9" />,
  corners: <path {...s} d="M2.5 6V4.5a2 2 0 0 1 2-2H6M10 2.5h1.5a2 2 0 0 1 2 2V6M13.5 10v1.5a2 2 0 0 1-2 2H10M6 13.5H4.5a2 2 0 0 1-2-2V10" />,
  vector: (
    <>
      <path {...s} d="M3.5 11C3.5 5.5 12.5 10.5 12.5 5" />
      <rect {...s} x="2" y="11" width="3" height="3" />
      <rect {...s} x="11" y="2" width="3" height="3" />
    </>
  ),
  pen: <path {...s} d="M8 2l3.4 6.6-1.6 3.4H6.2L4.6 8.6zM8 2v5.6M5.5 14h5" />,
  scale: <path {...s} d="M2.5 13.5h6v-6h-6zM8.5 7.5l5-5M9.5 2.5h4v4" />,
  pencil: <path {...s} d="M2.8 13.2l.8-3.2 7.2-7.2 2.4 2.4L6 12.4zM9.4 4.2l2.4 2.4" />,
  union: <path {...s} d="M2.5 2.5h7V6h4v7.5H6V10H2.5z" />,
  subtract: (
    <>
      <path {...s} d="M2.5 2.5h7V6H6v4H2.5z" />
      <path {...s} strokeDasharray="1.5 1.8" d="M9.5 6h4v7.5H6V10" />
    </>
  ),
  intersect: (
    <>
      <path {...s} d="M6 6h3.5v4H6z" />
      <path {...s} strokeDasharray="1.5 1.8" d="M6 6V2.5H2.5V10H6M9.5 6h4v7.5H6V10" />
    </>
  ),
  handles: (
    <>
      <path {...s} d="M4.6 11.4l6.8-6.8" />
      <circle {...s} cx="3.5" cy="12.5" r="1.6" />
      <circle cx="12.5" cy="3.5" r="2" fill="currentColor" />
    </>
  ),
  component: <path {...s} d="M8 2.5L10 4.5 8 6.5 6 4.5zM8 9.5l2 2-2 2-2-2zM4.5 6l2 2-2 2-2-2zM11.5 6l2 2-2 2-2-2z" />,
  instance: <path {...s} d="M8 2.5L13.5 8 8 13.5 2.5 8z" />,
  layoutRow: <path {...s} d="M2.5 4h3v8h-3zM6.5 4h3v8h-3zM10.5 4h3v8h-3z" />,
  layoutColumn: <path {...s} d="M4 2.5h8v3H4zM4 6.5h8v3H4zM4 10.5h8v3H4z" />,
  mask: (
    <>
      <rect {...s} strokeDasharray="1.5 1.8" x="2.5" y="2.5" width="11" height="11" rx="1" />
      <circle cx="8" cy="8" r="3.2" fill="currentColor" />
    </>
  ),
  comment: <path {...s} d="M8 2.5a5.5 5.5 0 0 0-4.9 8l-.9 3 3-.9A5.5 5.5 0 1 0 8 2.5z" />,
  link: <path {...s} d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.1-2.1a2.6 2.6 0 0 0-3.7-3.7l-.8.8M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.4 8.9a2.6 2.6 0 0 0 3.7 3.7l.8-.8" />,
  bell: <path {...s} d="M4 11.5V7.2a4 4 0 0 1 8 0v4.3l1 1H3zM6.6 13.8a1.5 1.5 0 0 0 2.8 0" />,
  mail: (
    <>
      <rect {...s} x="2" y="3.5" width="12" height="9" rx="1.5" />
      <path {...s} d="M2.5 4.5L8 8.8l5.5-4.3" />
    </>
  ),
  users: (
    <>
      <circle {...s} cx="6" cy="5.5" r="2.3" />
      <path {...s} d="M1.8 13c.4-2.3 2.1-3.6 4.2-3.6s3.8 1.3 4.2 3.6M10.4 3.4a2.3 2.3 0 0 1 0 4.3M12 9.6c1.2.4 2 1.6 2.2 3.4" />
    </>
  ),
  send: <path {...s} d="M8 13V3.5M3.8 7.5L8 3.3l4.2 4.2" />,
  device: (
    <>
      <rect {...s} x="2" y="3" width="12" height="8" rx="1.2" />
      <path {...s} d="M5.5 13.5h5M8 11v2.5" />
    </>
  ),
  cloudOff: <path {...s} d="M2.5 2.5l11 11M6 4.4A4 4 0 0 1 11.7 7a2.8 2.8 0 0 1 2 3.8M11.3 12.5H4.6a3 3 0 0 1-.9-5.8" />,
  exclude: (
    <>
      <path {...s} d="M2.5 2.5h7V6H6v4H2.5z" />
      <path {...s} d="M9.5 6h4v7.5H6V10h3.5z" />
    </>
  ),
};

export function Icon({ name, size = 16 }: { name: IconName; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      {PATHS[name]}
    </svg>
  );
}

/**
 * Evora's mark, the owner's logo (2026-11-17): two rounded ribbons that meet at
 * the left in a "<", the upper one running from violet through magenta to
 * peach, the lower one from indigo through blue to cyan. Drawn here as a
 * vector, so it is sharp at every size; every place the mark appears uses
 * this. Each mark has gradients of its own (by `useId`), so several on one
 * page do not share them.
 */
export function Logo({ size = 22 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="-21.5 -7 328 328" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={`${id}-top`} gradientUnits="userSpaceOnUse" x1="2" y1="115" x2="283" y2="38">
          <stop offset="0" stopColor="#5b34ff" />
          <stop offset="0.42" stopColor="#a63cff" />
          <stop offset="0.74" stopColor="#ef67a8" />
          <stop offset="1" stopColor="#ff9d5c" />
        </linearGradient>
        <linearGradient id={`${id}-bottom`} gradientUnits="userSpaceOnUse" x1="2" y1="191" x2="283" y2="276">
          <stop offset="0" stopColor="#3a1cf0" />
          <stop offset="0.5" stopColor="#2a62ff" />
          <stop offset="1" stopColor="#00e4ff" />
        </linearGradient>
        <linearGradient id={`${id}-fold`} gradientUnits="userSpaceOnUse" x1="0" y1="115" x2="0" y2="191">
          <stop offset="0" stopColor="#7a3dff" />
          <stop offset="1" stopColor="#3a1cf0" />
        </linearGradient>
      </defs>
      {/* The fold that joins the two ribbons at the left. */}
      <rect x="2" y="115" width="38" height="76" fill={`url(#${id}-fold)`} />
      <line x1="40" y1="115" x2="245" y2="38" stroke={`url(#${id}-top)`} strokeWidth="76" strokeLinecap="round" />
      {/* The lower ribbon passes in front of the fold. */}
      <line x1="40" y1="191" x2="245" y2="276" stroke={`url(#${id}-bottom)`} strokeWidth="76" strokeLinecap="round" />
    </svg>
  );
}

/**
 * The mark with the name beside it, as the owner's logo sets it: "EVORA" in
 * capitals, the A drawn without its bar (a Λ). Read out as "Evora".
 */
export function Wordmark({ size = 26 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <Logo size={size} />
      <span aria-hidden="true" className="text-[15px] font-bold leading-none tracking-[0.1em] text-ink">
        EVORΛ
      </span>
      <span className="sr-only">Evora</span>
    </span>
  );
}
