// 아이콘(인라인 SVG, 20 격자, 선 1.5). 색은 currentColor
import type { ReactNode } from 'react'

const dot = (cx: number, cy: number, r = 1.3): ReactNode => <circle cx={cx} cy={cy} r={r} fill="currentColor" stroke="none" />

const ICONS = {
  open: <path d="M3 6.5A1.5 1.5 0 0 1 4.5 5h3L9 6.5h6.5A1.5 1.5 0 0 1 17 8v6.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 3 14.5z" />,
  undo: <path d="M7.5 4.5 4 8l3.5 3.5M4 8h7.5a4 4 0 0 1 0 8H8" />,
  redo: <path d="M12.5 4.5 16 8l-3.5 3.5M16 8H8.5a4 4 0 0 0 0 8H12" />,
  compare: (
    <>
      <path d="M3.5 4.5h13v11h-13zM10 2.5v15" />
      <path d="M10 4.5h6.5v11H10z" fill="currentColor" fillOpacity="0.28" stroke="none" />
    </>
  ),
  split: <path d="M10 3v14M6.5 7.5 4 10l2.5 2.5M13.5 7.5 16 10l-2.5 2.5" />,
  clip: <path d="M10 3.5 17.5 16h-15zM10 8.5v3.5M10 14v.4" />,
  reset: <path d="M4.5 10a5.5 5.5 0 1 0 1.8-4.1M4 3.5v3h3" />,
  rotateCcw: <path d="M4.5 10a5.5 5.5 0 1 0 1.8-4.1M4 3.5v3h3" />,
  rotateCw: <path d="M15.5 10a5.5 5.5 0 1 1-1.8-4.1M16 3.5v3h-3" />,
  copy: <path d="M7 7h9v9H7zM4 13V4h9" />,
  paste: <path d="M7.5 4.5H6a1 1 0 0 0-1 1V16a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5.5a1 1 0 0 0-1-1h-1.5M7.5 3.5h5v2.5h-5z" />,
  preset: <path d="M6 3.5h8v13l-4-3-4 3z" />,
  export: <path d="M10 12.5V3M6.5 6.5 10 3l3.5 3.5M4 12v3.5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V12" />,
  install: <path d="M10 3v9.5M6.5 9 10 12.5 13.5 9M4 12v3.5a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V12" />,
  keyboard: <path d="M2.5 6h15v8.5h-15zM5.2 8.8h.6M8.1 8.8h.6M11 8.8h.6M14 8.8h.6M6.5 11.7h7" />,
  more: (
    <>
      {dot(4.5, 10)}
      {dot(10, 10)}
      {dot(15.5, 10)}
    </>
  ),
  close: <path d="M5 5l10 10M15 5 5 15" />,
  chevron: <path d="M7.5 5 12.5 10l-5 5" />,
  eye: (
    <>
      <path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z" />
      <circle cx="10" cy="10" r="2.2" />
    </>
  ),
  eyeOff: (
    <>
      <path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5z" opacity="0.45" />
      <path d="M4 4l12 12" />
    </>
  ),
  auto: <path d="M3.5 16.5 11.5 8.5M13.5 6.5 14.5 5.5M14 2.5v2M13 3.5h2M17 8v2M16 9h2M7 3v2M6 4h2" />,
  looks: (
    <>
      <circle cx="7.5" cy="8" r="4.3" />
      <circle cx="12.5" cy="8" r="4.3" />
      <circle cx="10" cy="12.5" r="4.3" />
    </>
  ),
  adjust: (
    <>
      <path d="M3 5.5h14M3 10h14M3 14.5h14" />
      {dot(7, 5.5, 1.9)}
      {dot(13, 10, 1.9)}
      {dot(8.5, 14.5, 1.9)}
    </>
  ),
  crop: <path d="M6 2.5V14h11.5M2.5 6H14v11.5" />,
  mask: (
    <>
      <circle cx="10" cy="10" r="6.5" strokeDasharray="2.2 2.2" />
      <circle cx="10" cy="10" r="2.6" />
    </>
  ),
  radial: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <circle cx="10" cy="10" r="2.6" />
    </>
  ),
  linear: <path d="M3.5 4.5h13v11h-13zM3.5 8h13M3.5 11.5h13" />,
  flipH: <path d="M10 3v14M7.5 6.5 3.5 10l4 3.5zM12.5 6.5l4 3.5-4 3.5z" />,
  flipV: <path d="M3 10h14M6.5 7.5 10 3.5l3.5 4zM6.5 12.5l3.5 4 3.5-4z" />,
  plus: <path d="M10 4v12M4 10h12" />,
  minus: <path d="M4 10h12" />,
  trash: <path d="M4.5 6h11M8 6V4.5h4V6M6 6l.7 10.5h6.6L14 6" />,
  check: <path d="M4.5 10.5 8.5 14.5 15.5 6" />,
  dropper: <path d="M14 3l3 3-2.2 2.2-3-3zM11.5 7.5 5 14v2h2l6.5-6.5" />,
  fit: <path d="M3.5 7V3.5H7M13 3.5h3.5V7M16.5 13v3.5H13M7 16.5H3.5V13" />,
  globe: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M3.5 10h13M10 3.5c2.6 2.5 2.6 10.5 0 13M10 3.5c-2.6 2.5-2.6 10.5 0 13" />
    </>
  ),
  image: (
    <>
      <path d="M3.5 4.5h13v11h-13zM3.5 13.5 7 10l3 3 2.5-2.5 4 4" />
      {dot(7, 7.8, 1.1)}
    </>
  ),
  sync: <path d="M4.5 8a5.5 5.5 0 0 1 9.6-2.5L16 7M16 3.5V7h-3.5M15.5 12a5.5 5.5 0 0 1-9.6 2.5L4 13M4 16.5V13h3.5" />,
  info: (
    <>
      <circle cx="10" cy="10" r="6.5" />
      <path d="M10 9.2v4.3M10 6.5v.4" />
    </>
  ),
  histogram: <path d="M3 16.5h14M5.5 16.5v-4M8.5 16.5V7M11.5 16.5v-6M14.5 16.5V4.5" />,
} satisfies Record<string, ReactNode>

export type IconName = keyof typeof ICONS

export const ICON_NAMES = Object.keys(ICONS) as IconName[]

export function Icon({ name, size, className }: { name: IconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ? `icon ${className}` : 'icon'}
      viewBox="0 0 20 20"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {ICONS[name]}
    </svg>
  )
}
