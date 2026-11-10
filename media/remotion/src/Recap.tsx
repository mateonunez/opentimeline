import type React from 'react'
import { AbsoluteFill, type CalculateMetadataFunction, interpolate, Sequence, useCurrentFrame } from 'remotion'
import { c, clamp, Mark, sans, useEnter, useRise, Wordmark } from './brand'

import { CLOSE, OPEN, OVERLAP, type RecapProps, type RecapScene, recapTimeline } from './recap-data'

export type { RecapProps } from './recap-data'

const PAD = 72
const tones = { done: c.green, progress: c.amber, blocked: '#f87171', next: '#7dd3fc' }
const toneLabel = { done: 'Done', progress: 'In progress', blocked: 'Blocked', next: 'Next' }

export const recapMetadata: CalculateMetadataFunction<RecapProps> = ({ props }) => ({
  durationInFrames: recapTimeline(props).total,
})

const Fade: React.FC<{ dur: number; children: React.ReactNode }> = ({ dur, children }) => {
  const frame = useCurrentFrame()
  const opacity = Math.min(
    interpolate(frame, [0, OVERLAP], [0, 1], clamp),
    interpolate(frame, [dur - OVERLAP, dur], [1, 0], clamp),
  )
  return <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>
}

/** The story as a rail: one node per scene, lit up to the current one. */
const Rail: React.FC<{ count: number; index: number; dur: number }> = ({ count, index, dur }) => {
  const frame = useCurrentFrame()
  const width = 1280 - PAD * 2
  const step = count > 1 ? width / (count - 1) : 0
  const fill = Math.min(width, step * index + step * interpolate(frame, [0, dur], [0, 1], clamp))
  return (
    <svg width={width + 20} height={24} style={{ position: 'absolute', left: PAD - 10, bottom: 34 }} aria-hidden>
      <line x1={10} y1={12} x2={10 + width} y2={12} stroke={c.line} strokeWidth={3} strokeLinecap="round" />
      <line
        x1={10}
        y1={12}
        x2={10 + Math.max(0, fill)}
        y2={12}
        stroke={c.amber}
        strokeWidth={3}
        strokeLinecap="round"
      />
      {Array.from({ length: count }, (_, i) => ({ x: 10 + i * step, at: Math.sign(i - index) })).map(({ x, at }) => (
        <circle
          key={x}
          cx={x}
          cy={12}
          r={at === 0 ? 8 : 6}
          fill={at <= 0 ? c.amber : c.bg}
          stroke={at === 0 ? c.ink : c.amber}
          strokeWidth={at === 0 ? 3 : 2}
        />
      ))}
    </svg>
  )
}

const Header: React.FC<{ title: string; position?: string }> = ({ title, position }) => (
  <div
    style={{
      position: 'absolute',
      left: PAD,
      right: PAD,
      top: 30,
      display: 'flex',
      alignItems: 'center',
      gap: 12,
      fontSize: 20,
      color: c.muted,
    }}
  >
    <Mark size={32} />
    <Wordmark size={21} />
    <span style={{ marginLeft: 'auto', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
      {title}
    </span>
    {position ? (
      <span style={{ color: c.soft, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{position}</span>
    ) : null}
  </div>
)

const Opening: React.FC<{ props: RecapProps; count: number }> = ({ props, count }) => {
  const pop = useEnter(0, 20)
  const title = useRise(10)
  const subtitle = useRise(18)
  return (
    <AbsoluteFill style={{ justifyContent: 'center', padding: `0 ${PAD}px`, gap: 28 }}>
      <div style={{ transform: `scale(${0.6 + 0.4 * pop})`, transformOrigin: 'left center', opacity: pop }}>
        <Mark size={88} animate />
      </div>
      <div style={{ fontSize: 68, fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.05, ...title }}>
        {props.title}
      </div>
      {props.subtitle ? (
        <div style={{ fontSize: 26, color: c.muted, maxWidth: 1000, lineHeight: 1.35, ...subtitle }}>
          {props.subtitle}
        </div>
      ) : null}
      <Rail count={count} index={0} dur={OPEN} />
    </AbsoluteFill>
  )
}

const Scene: React.FC<{ scene: RecapScene; title: string; index: number; count: number; dur: number }> = ({
  scene,
  title,
  index,
  count,
  dur,
}) => {
  const tone = scene.tone ?? 'done'
  const chars = scene.points.reduce((n, p) => n + p.length, 0)
  const size = chars > 520 ? 24 : chars > 360 ? 27 : 30
  return (
    <AbsoluteFill>
      <Header title={title} position={`${index} / ${count - 2}`} />
      <div
        style={{
          position: 'absolute',
          left: PAD,
          right: PAD,
          top: 92,
          bottom: 84,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, ...useRise(2, 10) }}>
          <span
            style={{
              fontSize: 20,
              fontWeight: 700,
              letterSpacing: '0.12em',
              textTransform: 'uppercase',
              color: c.amber,
            }}
          >
            {scene.kicker}
          </span>
          <span
            style={{
              fontSize: 16,
              fontWeight: 600,
              color: tones[tone],
              border: `1.5px solid ${tones[tone]}`,
              borderRadius: 999,
              padding: '3px 12px',
            }}
          >
            {toneLabel[tone]}
          </span>
        </div>
        <div
          style={{
            marginTop: 14,
            fontSize: 54,
            fontWeight: 700,
            letterSpacing: '-0.015em',
            lineHeight: 1.1,
            textWrap: 'balance',
            ...useRise(6),
          }}
        >
          {scene.title}
        </div>
        <div style={{ marginTop: 30, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {scene.points.map((point, i) => (
            <Point key={point} delay={14 + i * 7} size={size} color={tones[tone]}>
              {point}
            </Point>
          ))}
        </div>
      </div>
      <Rail count={count} index={index} dur={dur} />
    </AbsoluteFill>
  )
}

const Point: React.FC<{ delay: number; size: number; color: string; children: string }> = ({
  delay,
  size,
  color,
  children,
}) => (
  <div
    style={{
      display: 'flex',
      gap: 16,
      alignItems: 'flex-start',
      fontSize: size,
      lineHeight: 1.34,
      ...useRise(delay, 12),
    }}
  >
    <span
      style={{
        width: 12,
        height: 12,
        borderRadius: 6,
        border: `2.5px solid ${color}`,
        flexShrink: 0,
        marginTop: size * 0.42,
      }}
    />
    <span style={{ color: c.soft }}>{children}</span>
  </div>
)

const Closing: React.FC<{ props: RecapProps; count: number }> = ({ props, count }) => {
  const logo = useRise(0)
  const footer = useRise(8)
  return (
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', gap: 22 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 22, ...logo }}>
        <Mark size={72} />
        <Wordmark size={50} />
      </div>
      {props.footer ? (
        <div style={{ fontSize: 22, color: c.muted, maxWidth: 1000, textAlign: 'center', ...footer }}>
          {props.footer}
        </div>
      ) : null}
      <Rail count={count} index={count - 1} dur={CLOSE} />
    </AbsoluteFill>
  )
}

export const Recap: React.FC<RecapProps> = (props) => {
  const { scenes, close } = recapTimeline(props)
  const count = scenes.length + 2
  return (
    <AbsoluteFill style={{ background: c.bg, fontFamily: sans, color: c.text }}>
      <Sequence durationInFrames={OPEN}>
        <Fade dur={OPEN}>
          <Opening props={props} count={count} />
        </Fade>
      </Sequence>
      {scenes.map(({ scene, from, dur }, i) => (
        <Sequence key={from} from={from} durationInFrames={dur}>
          <Fade dur={dur}>
            <Scene scene={scene} title={props.title} index={i + 1} count={count} dur={dur} />
          </Fade>
        </Sequence>
      ))}
      <Sequence from={close} durationInFrames={CLOSE}>
        <Fade dur={CLOSE}>
          <Closing props={props} count={count} />
        </Fade>
      </Sequence>
    </AbsoluteFill>
  )
}

export const recapExample: RecapProps = {
  title: 'Standup · 3 Nov 2026',
  subtitle: 'A synthetic example of the recap an Ask job renders.',
  scenes: [
    {
      kicker: 'Releases',
      title: 'Version 1.3.4 reached internal testers',
      points: ['Release run green on both stores', 'Two pull requests held for the next build'],
      tone: 'done',
    },
    {
      kicker: 'Blockers',
      title: 'One build machine is off',
      points: ['It needs a person to power it on'],
      tone: 'blocked',
    },
  ],
  footer: 'Rendered by an Ask job from the captured conversation.',
}
