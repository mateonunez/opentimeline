import type React from 'react'
import {
  cancelRender,
  continueRender,
  delayRender,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion'

export const c = {
  amber: '#F59E0B',
  ink: '#171717',
  bg: '#0e0e0e',
  bg2: '#141414',
  surface: '#1c1c1c',
  raised: '#262626',
  line: '#2e2e2e',
  text: '#f5f5f5',
  soft: '#d4d4d4',
  muted: '#a3a3a3',
  green: '#22c55e',
}

export const sans = "'DM Sans', system-ui, sans-serif"
export const ui = 'Geist, system-ui, sans-serif'
export const serif = "Charter, 'Bitstream Charter', 'Sitka Text', Cambria, Georgia, serif"
export const mono = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace"
export const clamp = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' } as const

// Geist is the product's UI face (apps/web/app/foundations.css); DM Sans is the wordmark.
const FONTS = [
  ['DM Sans', 'fonts/dm-sans.woff2', '100 1000'],
  ['Geist', 'fonts/geist-latin.woff2', '100 900'],
] as const
const fontHandle = delayRender('Load fonts')
Promise.all(
  FONTS.map(([family, file, weight]) =>
    new FontFace(family, `url(${staticFile(file)}) format('woff2')`, { weight }).load().then((loaded) => {
      document.fonts.add(loaded)
    }),
  ),
)
  .then(() => continueRender(fontHandle))
  .catch((err) => cancelRender(err))

/** 0 → 1 ease for an element entering `delay` frames into its sequence. */
export const useEnter = (delay: number, frames = 14) => {
  const frame = useCurrentFrame()
  const { fps } = useVideoConfig()
  return spring({ frame: frame - delay, fps, config: { damping: 200 }, durationInFrames: frames })
}

export const useRise = (delay: number, distance = 18): React.CSSProperties => {
  const p = useEnter(delay)
  return { opacity: p, transform: `translateY(${(1 - p) * distance}px)` }
}

const NODES = [
  [27, 53],
  [40, 40],
  [53, 27],
] as const

/** The OpenTimeline mark. Without `animate` it is the static brand drawing. */
export const Mark: React.FC<{ size: number; animate?: boolean; style?: React.CSSProperties }> = ({
  size,
  animate,
  style,
}) => {
  const frame = useCurrentFrame()
  const draw = (start: number, end: number) => (animate ? interpolate(frame, [start, end], [0, 1], clamp) : 1)
  const ring = draw(6, 22)
  const diagonal = draw(14, 26)
  return (
    <svg width={size} height={size} viewBox="0 0 80 80" style={style} role="img" aria-label="OpenTimeline">
      <rect width="80" height="80" rx="20" fill={c.amber} />
      <circle
        cx="40"
        cy="40"
        r="23"
        fill="none"
        stroke={c.ink}
        strokeWidth="4.5"
        strokeDasharray="144.6"
        strokeDashoffset={144.6 * (1 - ring)}
        transform="rotate(-135 40 40)"
      />
      <path
        d="M17 63 63 17"
        fill="none"
        stroke={c.ink}
        strokeWidth="4.5"
        strokeLinecap="round"
        strokeDasharray="65.1"
        strokeDashoffset={65.1 * (1 - diagonal)}
      />
      {NODES.map(([x, y], i) => {
        const s = draw(20 + i * 4, 26 + i * 4)
        return <circle key={x} cx={x} cy={y} r={4.5 * s} fill={c.amber} stroke={c.ink} strokeWidth={3.5 * s} />
      })}
    </svg>
  )
}

export const Wordmark: React.FC<{ size: number }> = ({ size }) => (
  <span
    style={{
      fontFamily: sans,
      fontWeight: 700,
      fontSize: size,
      letterSpacing: '-0.015em',
      lineHeight: 1,
      whiteSpace: 'nowrap',
    }}
  >
    <span style={{ color: c.amber }}>Open</span>
    <span style={{ color: c.text }}>Timeline</span>
  </span>
)

/** Mark + wordmark at the same proportions as brand/logo.svg. */
export const Logo: React.FC<{ size: number }> = ({ size }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: size * 0.275 }}>
    <Mark size={size} />
    <Wordmark size={size * 0.675} />
  </div>
)

/** Large faint ring-and-diagonal motif used as background decoration on stills. */
export const Motif: React.FC<{ size: number; style?: React.CSSProperties }> = ({ size, style }) => (
  <svg width={size} height={size} viewBox="0 0 80 80" style={style} aria-hidden>
    <circle cx="40" cy="40" r="23" fill="none" stroke={c.raised} strokeWidth="1.2" />
    <path d="M10 70 70 10" fill="none" stroke={c.raised} strokeWidth="1.2" strokeLinecap="round" />
    {NODES.map(([x, y]) => (
      <circle key={x} cx={x} cy={y} r="2.2" fill={c.bg} stroke={c.amber} strokeOpacity={0.5} strokeWidth="1" />
    ))}
  </svg>
)
