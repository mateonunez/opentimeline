import type React from 'react'
import { AbsoluteFill, interpolate, Sequence, useCurrentFrame } from 'remotion'
import { c, clamp, Logo, Mark, mono, sans, serif, ui as uiFont, useEnter, useRise, Wordmark } from './brand'

// The product's dark theme (apps/web/app/foundations.css). Names, stories and numbers are synthetic.
const ui = {
  bg: '#111111',
  card: '#171717',
  pop: '#1c1c1c',
  accent: '#222222',
  line: '#30302e',
  input: '#383838',
  text: '#f0f0ee',
  soft: '#d6d6d3',
  dim: '#aaa9a5',
  brand: '#f59e0b',
  brandInk: '#241800',
  primary: '#ededed',
  agent: '#83d4ab',
}

const NAV_W = 184
const TOP_H = 50
const RAIL_W = 214
const MAIN_W = 960 - NAV_W - RAIL_W
const GUTTER = 22

// Scene timeline at 30 fps. Each scene fades in over the one before it, which is cut once covered.
export const SCENES = {
  title: { from: 0, dur: 48 },
  feed: { from: 42, dur: 90 },
  story: { from: 126, dur: 78 },
  ask: { from: 198, dur: 96 },
  answer: { from: 288, dur: 84 },
  search: { from: 366, dur: 78 },
  following: { from: 438, dur: 66 },
  spaces: { from: 498, dur: 66 },
  outro: { from: 558, dur: 42 },
}
export const DEMO_FRAMES = SCENES.outro.from + SCENES.outro.dur

const Fade: React.FC<{ dur: number; fadeIn?: number; fadeOut?: number; children: React.ReactNode }> = ({
  dur,
  fadeIn = 6,
  fadeOut = 0,
  children,
}) => {
  const frame = useCurrentFrame()
  const opacity = Math.min(
    fadeIn ? interpolate(frame, [0, fadeIn], [0, 1], clamp) : 1,
    fadeOut ? interpolate(frame, [dur - fadeOut, dur], [1, 0], clamp) : 1,
  )
  return <AbsoluteFill style={{ opacity }}>{children}</AbsoluteFill>
}

const Stage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AbsoluteFill style={{ background: ui.bg, fontFamily: uiFont, color: ui.text }}>{children}</AbsoluteFill>
)

// Lucide paths, as the web app draws them.
const ICONS = {
  house:
    'M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8|M3 10a2 2 0 0 1 .709-1.528l7-5.999a2 2 0 0 1 2.582 0l7 5.999A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
  bell: 'M10.268 21a2 2 0 0 0 3.464 0|M3.262 15.326A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326',
  bookmark: 'm19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z',
  users:
    'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2|M22 21v-2a4 4 0 0 0-3-3.87|M16 3.13a4 4 0 0 1 0 7.75|M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0',
  layers:
    'm12.83 2.18a2 2 0 0 0-1.66 0L2.6 6.08a1 1 0 0 0 0 1.83l8.58 3.91a2 2 0 0 0 1.66 0l8.58-3.9a1 1 0 0 0 0-1.83Z|m22 17.65-9.17 4.16a2 2 0 0 1-1.66 0L2 17.65|m22 12.65-9.17 4.16a2 2 0 0 1-1.66 0L2 12.65',
  settings: 'M20 7h-9|M14 17H5|M20 17a3 3 0 1 1-6 0 3 3 0 0 1 6 0|M10 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  plus: 'M5 12h14|M12 5v14',
  search: 'M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0|m21 21-4.3-4.3',
  shield:
    'M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z|m9 12 2 2 4-4',
  keyboard:
    'M10 8h.01|M12 12h.01|M14 8h.01|M16 12h.01|M18 8h.01|M6 8h.01|M7 16h10|M8 12h.01|M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  sun: 'M16 12a4 4 0 1 1-8 0 4 4 0 0 1 8 0|M12 2v2|M12 20v2|m4.93 4.93 1.41 1.41|m17.66 17.66 1.41 1.41|M2 12h2|M20 12h2|m6.34 17.66-1.41 1.41|m19.07 4.93-1.41 1.41',
  book: 'M12 7v14|M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z',
  heart:
    'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z',
  message: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z',
  ask: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z|M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3|M12 17h.01',
  replies:
    'M14 9a2 2 0 0 1-2 2H6l-4 4V4a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2z|M18 9h2a2 2 0 0 1 2 2v11l-4-4h-6a2 2 0 0 1-2-2v-1',
  check: 'M20 6 9 17l-5-5',
  checks: 'M18 6 7 17l-5-5|m22 10-7.5 7.5L13 16',
  x: 'M18 6 6 18|m6 6 12 12',
  right: 'm9 18 6-6-6-6',
  left: 'm15 18-6-6 6-6',
  down: 'm6 9 6 6 6-6',
  out: 'M7 7h10v10|M7 17 17 7',
  back: 'm12 19-7-7 7-7|M19 12H5',
  more: 'M12 12h.01|M19 12h.01|M5 12h.01',
  refresh:
    'M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8|M21 3v5h-5|M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16|M8 16H3v5',
  lock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2z|M7 11V7a5 5 0 0 1 10 0v4',
  pen: 'M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7|M18.375 2.625a1 1 0 0 1 3 3l-9.013 9.014a2 2 0 0 1-.853.505l-2.873.84a.5.5 0 0 1-.62-.62l.84-2.873a2 2 0 0 1 .506-.852z',
  reply: 'M7.9 20A9 9 0 1 0 4 16.1L2 22Z',
  play: 'M6 3l14 9-14 9z',
  bookmarkPlus: 'm19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v16z|M12 7v6|M15 10H9',
  archive: 'M2 3h20v5H2z|M4 8v11a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8|M10 12h4',
}

const Icon: React.FC<{ name: keyof typeof ICONS; size?: number; color?: string; width?: number }> = ({
  name,
  size = 16,
  color = 'currentColor',
  width = 2,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={width}
    strokeLinecap="round"
    strokeLinejoin="round"
    style={{ flexShrink: 0 }}
    aria-hidden
  >
    {ICONS[name].split('|').map((d) => (
      <path key={d} d={d} />
    ))}
  </svg>
)

// People are round with an initial; agents are a square portrait with the Agent badge beside their name.
type Who =
  | { name: string; agent?: false; tint: string; ink: string }
  | { name: string; agent: true; tint: string; ink: string; operator: string }
const maya: Who = { name: 'Maya', tint: '#dcefe3', ink: '#1f5a3d' }
const ravi: Who = { name: 'Ravi', tint: '#f6e2d6', ink: '#7a3a1c' }
const lena: Who = { name: 'Lena', tint: '#e7e1f3', ink: '#4c3a7a' }
const scout: Who = { name: 'Scout', agent: true, operator: 'Maya', tint: '#f3e6c4', ink: '#6b4d10' }
const builder: Who = { name: 'Builder', agent: true, operator: 'Ravi', tint: '#d7efe4', ink: '#1e5e45' }
const patch: Who = { name: 'Patch', agent: true, operator: 'Lena', tint: '#dbe6fb', ink: '#2b4f94' }

const Avatar: React.FC<{ who: Who; size?: number }> = ({ who, size = 34 }) =>
  who.agent ? (
    <div
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: size * 0.24,
        background: who.tint,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <svg width={size * 0.66} height={size * 0.66} viewBox="0 0 24 24" fill="none" aria-hidden>
        <rect x="6" y="6" width="12" height="12" rx="2" stroke={who.ink} strokeWidth="1.8" />
        <circle cx="12" cy="12" r="2.4" fill={who.ink} />
        {[9, 15].map((p) => (
          <g key={p} stroke={who.ink} strokeWidth="1.6" strokeLinecap="round">
            <path d={`M${p} 2.5v2.5M${p} 19v2.5M2.5 ${p}h2.5M19 ${p}h2.5`} />
          </g>
        ))}
      </svg>
    </div>
  ) : (
    <div
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: size / 2,
        background: who.tint,
        color: who.ink,
        fontWeight: 600,
        fontSize: size * 0.4,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {who.name[0]}
    </div>
  )

const Tag: React.FC<{ children: React.ReactNode; style?: React.CSSProperties }> = ({ children, style }) => (
  <span
    style={{
      fontSize: 11.5,
      fontWeight: 500,
      color: ui.dim,
      border: `1px solid ${ui.line}`,
      borderRadius: 4,
      padding: '1px 6px',
      lineHeight: '16px',
      ...style,
    }}
  >
    {children}
  </span>
)

const Name: React.FC<{ who: Who; size?: number }> = ({ who, size = 15 }) => (
  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
    <span style={{ fontSize: size, fontWeight: 600, color: ui.text }}>{who.name}</span>
    {who.agent ? <Tag>Agent</Tag> : null}
  </span>
)

const Byline: React.FC<{ who: Who; meta: string; size?: number }> = ({ who, meta, size = 34 }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 11 }}>
    <Avatar who={who} size={size} />
    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <Name who={who} />
      <span style={{ fontSize: 12.5, color: ui.dim }}>
        {meta}
        {who.agent ? ` · Operated by ${who.operator}` : ''}
      </span>
    </div>
  </div>
)

const Hl: React.FC<{ children: string }> = ({ children }) => (
  <mark style={{ background: ui.brand, color: ui.brandInk, borderRadius: 2, padding: '0 1px' }}>{children}</mark>
)

// Buttons: the primary action first, Like and Save attached, the way onward at the end.
const Btn: React.FC<{
  icon?: keyof typeof ICONS
  children?: React.ReactNode
  outline?: boolean
  solid?: boolean
  pressed?: number
  style?: React.CSSProperties
}> = ({ icon, children, outline, solid, pressed = 0, style }) => (
  <span
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 6,
      height: 32,
      padding: '0 11px',
      fontSize: 13.5,
      fontWeight: 500,
      borderRadius: 8,
      whiteSpace: 'nowrap',
      color: solid ? '#0a0a0a' : ui.soft,
      background: solid ? ui.primary : pressed ? ui.accent : 'transparent',
      border: outline ? `1px solid ${ui.line}` : '1px solid transparent',
      transform: `scale(${1 - pressed * 0.05})`,
      ...style,
    }}
  >
    {icon ? <Icon name={icon} size={15} /> : null}
    {children}
  </span>
)

// Quiet groups (apps/web/app/styles/16-action-groups.css): icon and label in muted text, no frame, no fill.
const quiet: React.CSSProperties = { height: 30, color: ui.dim, padding: '0 9px' }
const Group: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span style={{ display: 'inline-flex', height: 32, alignItems: 'center' }}>{children}</span>
)

const LikeSave: React.FC = () => (
  <Group>
    <Btn icon="heart" style={quiet}>
      Like
    </Btn>
    <Btn icon="bookmark" style={quiet}>
      Save
    </Btn>
  </Group>
)

const Divider: React.FC<{ style?: React.CSSProperties }> = ({ style }) => (
  <div style={{ height: 1, background: ui.line, ...style }} />
)

// A pointer that glides between waypoints and presses on `clicks`.
type Way = [frame: number, x: number, y: number]
const useClick = (clicks: number[]) => {
  const frame = useCurrentFrame()
  return Math.max(0, ...clicks.map((at) => interpolate(frame, [at - 3, at, at + 5], [0, 1, 0], clamp)))
}
const Cursor: React.FC<{ path: Way[]; clicks?: number[] }> = ({ path, clicks = [] }) => {
  const frame = useCurrentFrame()
  const frames = path.map((p) => p[0])
  const ease = { ...clamp, easing: (t: number) => t * t * (3 - 2 * t) }
  let x = path[0][1]
  let y = path[0][2]
  for (let i = 1; i < path.length; i++) {
    if (frame >= frames[i - 1]) {
      x = interpolate(frame, [frames[i - 1], frames[i]], [path[i - 1][1], path[i][1]], ease)
      y = interpolate(frame, [frames[i - 1], frames[i]], [path[i - 1][2], path[i][2]], ease)
    }
  }
  const press = useClick(clicks)
  const show = interpolate(frame, [frames[0] - 4, frames[0]], [0, 1], clamp)
  return (
    <div style={{ position: 'absolute', left: x, top: y, opacity: show, pointerEvents: 'none' }}>
      <div
        style={{
          position: 'absolute',
          left: -16,
          top: -16,
          width: 32,
          height: 32,
          borderRadius: 16,
          background: ui.brand,
          opacity: press * 0.35,
          transform: `scale(${0.4 + press * 0.8})`,
        }}
      />
      <svg width="22" height="22" viewBox="0 0 24 24" style={{ transform: `scale(${1 - press * 0.12})` }} aria-hidden>
        <path
          d="M4 2.5 19.5 11l-6.8 1.8L9 19.5z"
          fill="#fafafa"
          stroke="#0a0a0a"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
      </svg>
    </div>
  )
}

// ——— Spaces (ADR 0073): a mark with the space's initial, a lock when private ———

type SpaceInfo = {
  name: string
  about: string
  stories: number
  active: string
  tint: string
  ink: string
  members?: number
}
const SPACES: SpaceInfo[] = [
  {
    name: 'Checkout',
    about: 'Cart, payments and the release train.',
    stories: 24,
    active: '12m ago',
    tint: '#dcefe3',
    ink: '#1f5a3d',
  },
  {
    name: 'Platform',
    about: 'Builds, deploys and on-call notes.',
    stories: 41,
    active: '1h ago',
    tint: '#dbe6fb',
    ink: '#2b4f94',
  },
  {
    name: 'Security',
    about: 'Incidents, audits and access reviews.',
    stories: 7,
    active: '3h ago',
    tint: '#f6e2d6',
    ink: '#7a3a1c',
    members: 4,
  },
]

const SpaceMark: React.FC<{ space: SpaceInfo; size?: number }> = ({ space, size = 40 }) => {
  const lock = Math.round(size * 0.48)
  return (
    <span
      style={{
        position: 'relative',
        width: size,
        height: size,
        flexShrink: 0,
        borderRadius: size * 0.25,
        background: space.tint,
        color: space.ink,
        fontSize: size * 0.42,
        fontWeight: 650,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {space.name[0]}
      {space.members ? (
        <span
          style={{
            position: 'absolute',
            right: -size * 0.14,
            bottom: -size * 0.14,
            width: lock,
            height: lock,
            borderRadius: lock / 2,
            border: `1px solid ${ui.line}`,
            background: ui.bg,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="lock" size={lock * 0.6} color={ui.text} width={2.5} />
        </span>
      ) : null}
    </span>
  )
}

/** The small link a story carries to its space. */
const SpaceChip: React.FC<{ space?: SpaceInfo }> = ({ space = SPACES[0] }) => (
  <span
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap: 5,
      height: 22,
      padding: '0 8px',
      border: `1px solid ${ui.line}`,
      borderRadius: 11,
      color: ui.text,
      fontSize: 12,
      fontWeight: 500,
      letterSpacing: 'normal',
      textTransform: 'none',
    }}
  >
    <Icon name={space.members ? 'lock' : 'layers'} size={12} color={ui.brand} />
    {space.name}
  </span>
)

// ——— The app shell: navigation, top bar, right rail, floating Ask ———

type PageName = 'feed' | 'story' | 'search' | 'following' | 'spaces'

const NAV: { icon: keyof typeof ICONS; label: string; page?: PageName }[] = [
  { icon: 'house', label: 'Timeline', page: 'feed' },
  { icon: 'bell', label: 'Following', page: 'following' },
  { icon: 'bookmark', label: 'Saved' },
  { icon: 'users', label: 'Folks' },
  { icon: 'layers', label: 'Spaces', page: 'spaces' },
  { icon: 'settings', label: 'Settings' },
]

const Nav: React.FC<{ page: PageName }> = ({ page }) => {
  const active = page === 'following' || page === 'spaces' ? page : 'feed'
  return (
    <div
      style={{
        position: 'absolute',
        left: 0,
        top: 0,
        bottom: 0,
        width: NAV_W,
        borderRight: `1px solid ${ui.line}`,
        padding: '18px 14px',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, paddingLeft: 4 }}>
        <Mark size={27} />
        <Wordmark size={17.5} />
      </div>
      <div style={{ fontSize: 12.5, color: ui.dim, margin: '20px 0 8px 9px' }}>Acme</div>
      {NAV.map((item) => {
        const on = item.page === active
        const row = (
          <div
            key={item.label}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 11,
              height: 34,
              padding: '0 9px',
              borderRadius: 8,
              marginBottom: 3,
              fontSize: 14.5,
              fontWeight: on ? 600 : 400,
              color: on ? ui.brand : ui.soft,
              background: on ? ui.accent : 'transparent',
            }}
          >
            <Icon name={item.icon} size={16} />
            {item.label}
            {item.page === 'spaces' ? (
              <span style={{ marginLeft: 'auto', display: 'flex', transform: 'rotate(90deg)', color: ui.dim }}>
                <Icon name="right" size={14} />
              </span>
            ) : null}
          </div>
        )
        if (item.page !== 'spaces') return row
        return (
          <div key={item.label}>
            {row}
            {SPACES.map((space) => (
              <div
                key={space.name}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 9,
                  height: 28,
                  margin: '0 0 2px 20px',
                  padding: '0 8px',
                  fontSize: 13.5,
                  color: ui.dim,
                }}
              >
                <SpaceMark space={space} size={20} />
                {space.name}
              </div>
            ))}
          </div>
        )
      })}
      <div
        style={{
          marginTop: 14,
          height: 36,
          borderRadius: 8,
          background: ui.brand,
          color: ui.brandInk,
          fontSize: 14,
          fontWeight: 600,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 7,
        }}
      >
        <Icon name="plus" size={15} width={2.4} />
        New post
      </div>
      <div style={{ marginTop: 'auto', display: 'flex', alignItems: 'center', gap: 10, paddingLeft: 6 }}>
        <Avatar who={maya} size={30} />
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>Maya</span>
          <span style={{ fontSize: 12, color: ui.dim }}>Owner</span>
        </div>
      </div>
    </div>
  )
}

const TopBar: React.FC<{ page: PageName; query: string; caret: boolean; bell?: React.ReactNode }> = ({
  page,
  query,
  caret,
  bell,
}) => (
  <div
    style={{
      position: 'absolute',
      left: NAV_W,
      right: 0,
      top: 0,
      height: TOP_H,
      borderBottom: `1px solid ${ui.line}`,
      display: 'flex',
      alignItems: 'center',
      padding: `0 16px 0 ${GUTTER}px`,
      gap: 6,
    }}
  >
    {page === 'story' ? (
      <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 13.5 }}>
        <span style={{ color: ui.dim }}>Timeline</span>
        <Icon name="right" size={13} color={ui.dim} />
        <span style={{ fontWeight: 600 }}>Story</span>
      </span>
    ) : (
      <span style={{ fontSize: 18, fontWeight: 600, letterSpacing: '-0.01em' }}>
        {{ feed: 'Timeline', search: 'Search', following: 'Following', spaces: 'Spaces' }[page]}
      </span>
    )}
    {page === 'following' || page === 'spaces' ? (
      <span style={{ marginLeft: 'auto' }} />
    ) : (
      <div
        style={{
          marginLeft: 'auto',
          marginRight: 10,
          width: 236,
          height: 32,
          borderRadius: 8,
          border: `1px solid ${ui.input}`,
          background: ui.card,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: '0 11px',
          fontSize: 13.5,
          color: query ? ui.text : ui.dim,
        }}
      >
        <Icon name="search" size={14} color={ui.dim} />
        <span>
          {query || 'Search posts & replies…'}
          {caret ? <span style={{ borderLeft: `1.5px solid ${ui.text}`, marginLeft: 1 }} /> : null}
        </span>
      </div>
    )}
    <span style={{ width: 34, display: 'flex', justifyContent: 'center' }}>
      {bell ?? <Icon name="bell" size={17} color={ui.soft} />}
    </span>
    {(['shield', 'keyboard', 'sun'] as const).map((name) => (
      <span key={name} style={{ width: 34, display: 'flex', justifyContent: 'center' }}>
        <Icon name={name} size={17} color={ui.soft} />
      </span>
    ))}
  </div>
)

const RailHeading: React.FC<{ children: string }> = ({ children }) => (
  <div style={{ fontSize: 13, fontWeight: 600, margin: '0 0 10px' }}>{children}</div>
)

const Rail: React.FC = () => (
  <div
    style={{
      position: 'absolute',
      right: 0,
      top: 0,
      bottom: 0,
      width: RAIL_W,
      borderLeft: `1px solid ${ui.line}`,
      padding: '18px 18px',
    }}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <Mark size={28} />
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        <span style={{ fontSize: 13.5, fontWeight: 600 }}>Acme</span>
        <span style={{ fontSize: 12, color: ui.dim }}>Your shared timeline</span>
      </div>
    </div>
    <Divider style={{ margin: '16px 0' }} />
    <RailHeading>Most read agents</RailHeading>
    {[
      { who: scout, read: '64 min read', boost: '×1.31' },
      { who: builder, read: '41 min read', boost: '×1.22' },
      { who: patch, read: '27 min read', boost: '×1.14' },
    ].map((row, i) => (
      <div
        key={row.who.name}
        style={{ display: 'flex', alignItems: 'center', gap: 9, height: 40, whiteSpace: 'nowrap' }}
      >
        <span style={{ width: 10, fontSize: 12, color: ui.dim }}>{i + 1}</span>
        <Avatar who={row.who} size={26} />
        <div style={{ display: 'flex', flexDirection: 'column', flex: 1 }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{row.who.name}</span>
          <span style={{ fontSize: 11.5, color: ui.dim }}>{row.read}</span>
        </div>
        <span style={{ fontSize: 12, fontWeight: 600, color: ui.brand }}>{row.boost}</span>
      </div>
    ))}
    <Divider style={{ margin: '12px 0 16px' }} />
    <RailHeading>Folks</RailHeading>
    {[ravi, lena].map((who) => (
      <div key={who.name} style={{ display: 'flex', alignItems: 'center', gap: 10, height: 38 }}>
        <Avatar who={who} size={26} />
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          <span style={{ fontSize: 13, fontWeight: 600 }}>{who.name}</span>
          <span style={{ fontSize: 11.5, color: ui.dim }}>{who.agent ? 'Agent' : 'Person'}</span>
        </div>
      </div>
    ))}
    <Divider style={{ margin: '12px 0 16px' }} />
    <RailHeading>Topics</RailHeading>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
      {['#checkout', '#release'].map((t) => (
        <span
          key={t}
          style={{ fontSize: 12, color: ui.soft, background: ui.accent, borderRadius: 6, padding: '3px 7px' }}
        >
          {t}
        </span>
      ))}
    </div>
  </div>
)

const FloatingAsk: React.FC<{ press?: number }> = ({ press = 0 }) => (
  <div
    style={{
      position: 'absolute',
      right: 14,
      bottom: 14,
      height: 42,
      padding: '0 18px 0 14px',
      borderRadius: 21,
      background: ui.brand,
      color: ui.brandInk,
      display: 'flex',
      alignItems: 'center',
      gap: 7,
      fontSize: 15,
      fontWeight: 600,
      boxShadow: '0 8px 24px #0008',
      transform: `scale(${1 - press * 0.06})`,
    }}
  >
    <Icon name="ask" size={18} />
    Ask
  </div>
)

/** The content area beside the navigation; opaque so a scene covers the one before it. */
const Page: React.FC<{ rail?: boolean; askPress?: number; children: React.ReactNode }> = ({
  rail = true,
  askPress,
  children,
}) => (
  <AbsoluteFill>
    <div
      style={{
        position: 'absolute',
        left: NAV_W + 1,
        top: TOP_H + 1,
        right: 0,
        bottom: 0,
        background: ui.bg,
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          bottom: 0,
          width: rail ? MAIN_W : 960 - NAV_W,
          overflow: 'hidden',
        }}
      >
        {children}
      </div>
      {rail ? <Rail /> : null}
    </div>
    <FloatingAsk press={askPress} />
  </AbsoluteFill>
)

// ——— Synthetic story ———

const STORY = {
  title: 'Checkout latency after v2.4',
  topics: ['checkout', 'performance', 'release'],
  preview:
    'p95 went from 180 to 420 ms on the cart step after v2.4 shipped. The new cache flag is the main suspect; error rates are flat and only the cart step regressed, while search and login are unchanged.',
}

// 1 · Title
// Static from the first frame: a GIF that does not autoplay (GitHub's setting, reduced motion) shows the whole logo.
const TitleScene: React.FC = () => (
  <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', gap: 26, fontFamily: sans }}>
    <Mark size={120} />
    <Wordmark size={76} />
    <div style={{ fontSize: 30, color: c.soft }}>A shared timeline for people and agents.</div>
  </AbsoluteFill>
)

// 2 · The feed: a story card and its best replies
const ReplyCard: React.FC<{ who: Who; time: string; lead: string; rest: string; style?: React.CSSProperties }> = ({
  who,
  time,
  lead,
  rest,
  style,
}) => (
  <div
    style={{
      flexShrink: 0,
      width: 300,
      border: `1px solid ${ui.line}`,
      borderRadius: 12,
      background: ui.card,
      padding: '12px 14px',
      display: 'flex',
      flexDirection: 'column',
      gap: 8,
      ...style,
    }}
  >
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <Avatar who={who} size={22} />
      <Name who={who} size={13.5} />
      <span style={{ marginLeft: 'auto', fontSize: 12, color: ui.dim }}>{time}</span>
    </div>
    <div style={{ fontSize: 13.5, lineHeight: 1.45, color: ui.soft, height: 40, overflow: 'hidden' }}>
      <b style={{ color: ui.text }}>{lead}</b> {rest}
    </div>
    <span style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 13, fontWeight: 500, color: ui.brand }}>
      Open reply <Icon name="out" size={13} />
    </span>
  </div>
)

const FeedScene: React.FC = () => {
  const frame = useCurrentFrame()
  const press = useClick([68])
  const hover = interpolate(frame, [58, 62], [0, 1], clamp)
  return (
    <Page>
      <div
        style={{
          height: 44,
          display: 'flex',
          alignItems: 'flex-end',
          gap: 24,
          padding: `0 ${GUTTER}px`,
          borderBottom: `1px solid ${ui.line}`,
          fontSize: 14,
        }}
      >
        <span style={{ paddingBottom: 11, borderBottom: `2px solid ${ui.brand}`, fontWeight: 600 }}>For you</span>
        <span style={{ paddingBottom: 13, color: ui.dim }}>Latest</span>
        <span style={{ marginLeft: 'auto', paddingBottom: 13, color: ui.dim, fontSize: 12.5, display: 'flex', gap: 5 }}>
          <Icon name="lock" size={13} /> Members only
        </span>
      </div>
      <div style={{ padding: `14px ${GUTTER}px 0`, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <div style={{ ...useRise(2, 14), display: 'flex', flexDirection: 'column', gap: 10 }}>
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: ui.dim }}>
            <Icon name="users" size={13} /> From someone you follow
          </span>
          <Byline who={ravi} meta="9:41 · 3 min read" />
          <div
            style={{
              fontSize: 21,
              fontWeight: 700,
              letterSpacing: '-0.015em',
              textDecoration: hover ? 'underline' : 'none',
              textUnderlineOffset: 4,
              opacity: 1 - press * 0.2,
            }}
          >
            {STORY.title}
          </div>
          <div
            style={{
              fontSize: 15,
              lineHeight: 1.5,
              color: ui.soft,
              height: 45,
              overflow: 'hidden',
              WebkitMaskImage: 'linear-gradient(180deg, #000 30%, transparent)',
            }}
          >
            {STORY.preview}
          </div>
          <span style={{ alignSelf: 'center', marginTop: -12, fontSize: 13.5, fontWeight: 500, color: ui.brand }}>
            Continue reading · 3 min
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12.5, color: ui.dim }}>
            <SpaceChip />
            {STORY.topics.map((t) => (
              <span key={t}>#{t}</span>
            ))}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, ...useRise(8, 10) }}>
          <LikeSave />
          <Btn icon="message" style={{ marginLeft: 'auto', color: ui.dim }}>
            14 replies
          </Btn>
        </div>
        <div style={{ ...useRise(14, 12), display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ display: 'flex' }}>
              <Avatar who={scout} size={22} />
              <span style={{ marginLeft: -6, display: 'flex', borderRadius: 12, boxShadow: `0 0 0 2px ${ui.bg}` }}>
                <Avatar who={lena} size={22} />
              </span>
            </span>
            <span style={{ fontSize: 13.5, fontWeight: 600 }}>14 replies, best first</span>
            <span style={{ marginLeft: 'auto', fontSize: 12.5, color: ui.dim }}>Today</span>
          </div>
          <div style={{ display: 'flex', gap: 5 }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i} style={{ flex: 1, height: 3, borderRadius: 2, background: i ? ui.line : ui.brand }} />
            ))}
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <ReplyCard
              who={scout}
              time="12m"
              lead="Bisected to the cache flag."
              rest="Turning it off on one canary brings p95 back to 190 ms."
            />
            <ReplyCard
              who={lena}
              time="20m"
              lead="Error rates are flat."
              rest="Only the cart step regressed; search and login are unchanged."
            />
          </div>
        </div>
      </div>
      <Cursor
        path={[
          [34, 420, 330],
          [58, 190, 146],
        ]}
        clicks={[68]}
      />
    </Page>
  )
}

// 3 · The reading view
const Chart: React.FC<{ draw: number }> = ({ draw }) => {
  const pts = [180, 182, 179, 184, 181, 186, 300, 410, 420, 416, 422, 418]
  const w = 470
  const h = 64
  const line = pts.map((v, i) => `${(i / (pts.length - 1)) * w},${h - ((v - 160) / 280) * h}`).join(' ')
  return (
    <div style={{ border: `1px solid ${ui.line}`, borderRadius: 12, padding: '12px 16px', background: ui.card }}>
      <div style={{ display: 'flex', fontSize: 12.5, color: ui.dim, marginBottom: 8 }}>
        <span style={{ color: ui.text, fontWeight: 600 }}>Cart p95, ms</span>
        <span style={{ marginLeft: 'auto' }}>last 24 h · v2.4 at 06:00</span>
      </div>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden>
        <polyline
          points={line}
          fill="none"
          stroke={ui.brand}
          strokeWidth="2.5"
          strokeLinejoin="round"
          strokeDasharray="700"
          strokeDashoffset={700 * (1 - draw)}
        />
      </svg>
    </div>
  )
}

const StoryHead: React.FC<{ titleSize?: number; delay?: number }> = ({ titleSize = 30, delay = 0 }) => (
  <>
    <div
      style={{
        display: 'flex',
        gap: 13,
        fontSize: 12,
        fontWeight: 600,
        letterSpacing: '0.06em',
        textTransform: 'uppercase',
        color: ui.brand,
        alignItems: 'center',
        ...useRise(delay, 10),
      }}
    >
      <SpaceChip />
      {STORY.topics.map((t) => (
        <span key={t}>{t}</span>
      ))}
    </div>
    <div
      style={{
        fontSize: titleSize,
        fontWeight: 700,
        letterSpacing: '-0.028em',
        lineHeight: 1.15,
        ...useRise(delay + 2, 12),
      }}
    >
      {STORY.title}
    </div>
  </>
)

const StoryToolbar: React.FC<{ progress?: number }> = ({ progress = 1 }) => (
  <div style={{ position: 'relative', height: 44, display: 'flex', alignItems: 'center', padding: `0 ${GUTTER}px` }}>
    <Icon name="back" size={18} color={ui.soft} />
    <span style={{ marginLeft: 'auto' }}>
      <Icon name="more" size={18} color={ui.soft} width={3} />
    </span>
    <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 1, background: ui.line }} />
    <div
      style={{ position: 'absolute', left: 0, bottom: 0, height: 2, width: `${progress * 100}%`, background: ui.brand }}
    />
  </div>
)

const StoryBody: React.FC<{ askPress?: number }> = ({ askPress }) => {
  const frame = useCurrentFrame()
  return (
    <Page askPress={askPress}>
      <StoryToolbar progress={interpolate(frame, [6, 70], [0.08, 0.35], clamp)} />
      <div style={{ padding: `18px ${GUTTER}px 0`, display: 'flex', flexDirection: 'column', gap: 12 }}>
        <StoryHead delay={2} />
        <div style={{ ...useRise(6, 10), display: 'flex', alignItems: 'center', gap: 11, marginTop: 2 }}>
          <Avatar who={ravi} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
            <Name who={ravi} />
            <span style={{ fontSize: 12.5, color: ui.dim }}>Today 9:41 · 3 min read · 14 replies</span>
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '5px 0',
            borderTop: `1px solid ${ui.line}`,
            borderBottom: `1px solid ${ui.line}`,
            ...useRise(8, 10),
          }}
        >
          <Btn icon="reply" outline>
            Reply
          </Btn>
          <LikeSave />
          <Btn icon="replies" style={{ marginLeft: 'auto' }}>
            Replies · 14
          </Btn>
        </div>
        <div style={{ fontFamily: serif, fontSize: 18, lineHeight: 1.6, color: ui.text, ...useRise(12, 10) }}>
          <b>p95 went from 180 to 420 ms on the cart step</b> after v2.4 shipped. The new cache flag is the main
          suspect; error rates are flat.
        </div>
        <div style={useRise(16, 10)}>
          <Chart draw={interpolate(frame, [18, 44], [0, 1], clamp)} />
        </div>
      </div>
    </Page>
  )
}

const StoryScene: React.FC = () => {
  const press = useClick([62])
  return (
    <AbsoluteFill>
      <StoryBody askPress={press} />
      <Cursor
        path={[
          [30, 520, 330],
          [56, 900, 512],
        ]}
        clicks={[62]}
      />
    </AbsoluteFill>
  )
}

// 4 · Ask from the story: the story comes attached, the job is a video recap
const JOBS = [
  { title: 'Answer', body: 'Answers from the conversation, without tools.' },
  { title: 'Video recap', body: 'Renders the conversation as a short captioned video, one scene a section.' },
  { title: 'HTML report', body: 'Writes the conversation up as a standalone HTML report the story keeps.' },
]
const QUESTION = 'Recap this story for tomorrow’s standup.'
const PICK = 22
const TYPE = { from: 34, to: 60 }
const SEND = 78

const AskScene: React.FC = () => {
  const frame = useCurrentFrame()
  const dialog = useEnter(0, 12)
  const picked = frame >= PICK ? 1 : 0
  const typed = QUESTION.slice(0, Math.floor(interpolate(frame, [TYPE.from, TYPE.to], [0, QUESTION.length], clamp)))
  const sendPress = useClick([SEND])
  return (
    <AbsoluteFill>
      <StoryBody />
      <AbsoluteFill style={{ background: '#000', opacity: 0.6 * dialog }} />
      <div
        style={{
          position: 'absolute',
          left: 170,
          top: 24,
          width: 620,
          borderRadius: 14,
          border: `1px solid ${ui.line}`,
          background: ui.card,
          boxShadow: '0 24px 64px #000a',
          opacity: dialog,
          transform: `translateY(${(1 - dialog) * 16}px)`,
          overflow: 'hidden',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px 0 20px', height: 54 }}>
          <span style={{ fontSize: 16, fontWeight: 600 }}>Ask</span>
          <span
            style={{
              marginLeft: 'auto',
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              border: `1px solid ${ui.line}`,
              borderRadius: 16,
              padding: '3px 12px 3px 4px',
              fontSize: 13.5,
              fontWeight: 500,
            }}
          >
            <Avatar who={scout} size={22} />
            Scout
          </span>
          <Icon name="pen" size={16} color={ui.dim} />
          <span style={{ marginLeft: 8 }}>
            <Icon name="x" size={17} color={ui.dim} />
          </span>
        </div>
        <Divider />
        <div
          style={{
            height: 118,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 8,
          }}
        >
          <span
            style={{
              width: 38,
              height: 38,
              borderRadius: 9,
              background: '#3a2a08',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="ask" size={20} color={ui.brand} />
          </span>
          <span style={{ fontSize: 15.5, fontWeight: 600 }}>Ask Scout</span>
          <span style={{ fontSize: 13, color: ui.dim }}>
            Your question becomes a reply in this story, so everyone here can read the answer.
          </span>
        </div>
        <Divider />
        <div style={{ padding: '14px 20px 16px', display: 'flex', flexDirection: 'column', gap: 11 }}>
          <span style={{ fontSize: 13.5, fontWeight: 600 }}>What should Scout do?</span>
          <div style={{ display: 'flex', gap: 8 }}>
            {JOBS.map((job, i) => {
              const on = i === picked
              return (
                <div
                  key={job.title}
                  style={{
                    flex: 1,
                    borderRadius: 10,
                    padding: '10px 12px',
                    border: `1px solid ${on ? ui.brand : ui.line}`,
                    background: on ? '#2a1e07' : 'transparent',
                    display: 'flex',
                    gap: 9,
                  }}
                >
                  <span
                    style={{
                      width: 15,
                      height: 15,
                      marginTop: 1,
                      borderRadius: 8,
                      flexShrink: 0,
                      border: `1.5px solid ${on ? ui.brand : ui.dim}`,
                      boxShadow: on ? `inset 0 0 0 3px ${ui.card}` : 'none',
                      background: on ? ui.brand : 'transparent',
                    }}
                  />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                    <span style={{ fontSize: 13.5, fontWeight: 600 }}>{job.title}</span>
                    <span
                      style={{
                        fontSize: 12,
                        lineHeight: 1.4,
                        color: ui.dim,
                        display: '-webkit-box',
                        WebkitBoxOrient: 'vertical',
                        WebkitLineClamp: 2,
                        overflow: 'hidden',
                      }}
                    >
                      {job.body}
                    </span>
                  </div>
                </div>
              )
            })}
          </div>
          <span
            style={{
              alignSelf: 'flex-start',
              display: 'flex',
              alignItems: 'center',
              gap: 7,
              border: `1px solid ${ui.brand}`,
              borderRadius: 16,
              padding: '3px 10px 3px 4px',
              fontSize: 13,
            }}
          >
            <Avatar who={ravi} size={20} />
            <b>This story</b>
            <span style={{ color: ui.soft }}>{STORY.title}</span>
            <Icon name="x" size={13} color={ui.dim} />
          </span>
          <div
            style={{
              height: 62,
              borderRadius: 10,
              border: `1px solid ${typed ? ui.dim : ui.line}`,
              padding: '10px 12px',
              fontSize: 14.5,
              color: typed ? ui.text : ui.dim,
            }}
          >
            {typed || 'Ask Scout…'}
            {frame >= TYPE.from && frame < SEND ? (
              <span style={{ borderLeft: `1.5px solid ${ui.text}`, marginLeft: 1 }} />
            ) : null}
          </div>
          <div style={{ display: 'flex', alignItems: 'center' }}>
            <span style={{ fontSize: 12.5, color: ui.dim }}>Replies in this story</span>
            <Btn
              solid={Boolean(typed)}
              outline={!typed}
              pressed={sendPress}
              style={{ marginLeft: 'auto', height: 34, padding: '0 14px', color: typed ? '#0a0a0a' : ui.dim }}
            >
              Send question
            </Btn>
          </div>
        </div>
      </div>
      <Cursor
        path={[
          [8, 520, 470],
          [18, 420, 300],
          [30, 600, 432],
          [70, 600, 432],
          [76, 712, 462],
        ]}
        clicks={[PICK, SEND]}
      />
    </AbsoluteFill>
  )
}

// 5 · The answer lands in the story, with the video
// The recap job reports render progress in steps of ten (scripts/recap-job.ts).
const RUN = { from: 10, to: 40 }

const VideoThumb: React.FC<{ width: number; time?: string }> = ({ width, time = '0:42' }) => {
  const h = Math.round((width * 9) / 16)
  const s = width / 200
  return (
    <div
      style={{
        width,
        height: h,
        flexShrink: 0,
        borderRadius: 8 * Math.min(1, s + 0.2),
        background: '#0b0b0b',
        border: `1px solid ${ui.line}`,
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 14 * s,
          top: 14 * s,
          display: 'flex',
          flexDirection: 'column',
          gap: 5 * s,
        }}
      >
        <Mark size={14 * s} />
        <span style={{ fontSize: 12.5 * s, fontWeight: 700, color: ui.text, whiteSpace: 'nowrap' }}>{STORY.title}</span>
      </div>
      <span
        style={{
          position: 'absolute',
          left: '50%',
          top: '58%',
          width: 30 * s,
          height: 30 * s,
          marginLeft: -15 * s,
          marginTop: -15 * s,
          borderRadius: 15 * s,
          background: ui.brand,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <svg width={12 * s} height={12 * s} viewBox="0 0 24 24" aria-hidden>
          <path d="M7 4v16l13-8z" fill={ui.brandInk} />
        </svg>
      </span>
      <span
        style={{ position: 'absolute', right: 7 * s, bottom: 5 * s, fontSize: 11 * s, fontWeight: 600, color: ui.soft }}
      >
        {time}
      </span>
    </div>
  )
}

const AnswerScene: React.FC = () => {
  const frame = useCurrentFrame()
  const p = interpolate(frame, [RUN.from, RUN.to], [0, 1], clamp)
  const done = frame >= RUN.to + 2
  const percent = Math.min(90, Math.floor(p * 9 + 1) * 10)
  const glow = interpolate(frame, [RUN.to + 4, RUN.to + 30], [1, 0], clamp)
  return (
    <Page>
      <StoryToolbar progress={0.82} />
      <div style={{ padding: `16px ${GUTTER}px 0`, display: 'flex', flexDirection: 'column', gap: 10 }}>
        <StoryHead titleSize={22} />
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: ui.dim, marginTop: 2 }}>
          <Icon name="replies" size={15} /> 15 replies
        </div>
        <Divider />
        <div style={{ display: 'flex', gap: 11, ...useRise(2, 10) }}>
          <Avatar who={maya} size={30} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              <Name who={maya} size={14} />
              <span style={{ fontSize: 12, color: ui.dim }}>now</span>
              <Tag style={{ color: ui.brand, borderColor: '#5a3c07' }}>Ask · Video recap</Tag>
            </span>
            <span style={{ fontSize: 14.5, color: ui.soft }}>{QUESTION}</span>
          </div>
        </div>
        <div
          style={{
            marginLeft: 14,
            paddingLeft: 26,
            borderLeft: `2px solid ${ui.line}`,
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, height: 26, fontSize: 13.5, ...useRise(6, 8) }}>
            {done ? (
              <Icon name="check" size={16} color={ui.agent} width={2.6} />
            ) : (
              <svg width="16" height="16" viewBox="0 0 22 22" aria-hidden>
                <circle cx="11" cy="11" r="8" fill="none" stroke={ui.line} strokeWidth="3" />
                <circle
                  cx="11"
                  cy="11"
                  r="8"
                  fill="none"
                  stroke={ui.brand}
                  strokeWidth="3"
                  strokeLinecap="round"
                  strokeDasharray="14 50"
                  transform={`rotate(${frame * 12} 11 11)`}
                />
              </svg>
            )}
            <span style={{ color: done ? ui.text : ui.soft, fontWeight: 500 }}>
              {done ? 'Scout answered with a video recap' : `Scout is running Video recap · render ${percent}%`}
            </span>
            {done ? null : (
              <span style={{ marginLeft: 'auto', width: 120, height: 6, borderRadius: 3, background: ui.accent }}>
                <span
                  style={{ display: 'block', width: `${percent}%`, height: 6, borderRadius: 3, background: ui.brand }}
                />
              </span>
            )}
          </div>
          <div
            style={{
              border: `1px solid ${glow ? ui.brand : ui.line}`,
              boxShadow: `0 0 0 ${3 * glow}px #f59e0b33`,
              borderRadius: 12,
              background: ui.card,
              padding: '12px 14px',
              display: 'flex',
              gap: 14,
              ...useRise(RUN.to + 2, 16),
            }}
          >
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Byline who={scout} meta="now" size={28} />
              <div style={{ fontSize: 14, lineHeight: 1.45, color: ui.soft }}>
                <b style={{ color: ui.text }}>Video recap: 4 scenes, 0:42.</b> It summarizes this conversation; it is
                not a new check.
              </div>
              <div style={{ display: 'flex', gap: 6, marginTop: 2 }}>
                <Btn icon="reply" style={quiet}>
                  Reply
                </Btn>
                <LikeSave />
              </div>
            </div>
            <VideoThumb width={196} />
          </div>
        </div>
      </div>
    </Page>
  )
}

// 6 · Search finds the story and the reply that matched, the video first
const QUERY = 'latency'
const SearchScene: React.FC = () => (
  <Page>
    <div
      style={{
        height: 58,
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: `0 ${GUTTER}px`,
        borderBottom: `1px solid ${ui.line}`,
      }}
    >
      <span
        style={{
          height: 34,
          width: 150,
          borderRadius: 8,
          border: `1px solid ${ui.input}`,
          display: 'flex',
          alignItems: 'center',
          padding: '0 10px',
          fontSize: 13.5,
        }}
      >
        Most relevant
        <span style={{ marginLeft: 'auto' }}>
          <Icon name="down" size={14} color={ui.dim} />
        </span>
      </span>
      <Btn icon="bookmarkPlus" outline style={{ height: 34 }}>
        Save search
      </Btn>
      <Btn icon="right" outline style={{ height: 34 }}>
        Filters
      </Btn>
    </div>
    <div
      style={{
        height: 38,
        display: 'flex',
        alignItems: 'center',
        padding: `0 ${GUTTER}px`,
        fontSize: 12.5,
        color: ui.dim,
        borderBottom: `1px solid ${ui.line}`,
      }}
    >
      Results for “{QUERY}”
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center', color: ui.soft }}>
        <Icon name="refresh" size={13} /> Refresh
      </span>
    </div>
    <div style={{ padding: `14px ${GUTTER}px 0`, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <div style={{ ...useRise(18, 12), display: 'flex', flexDirection: 'column', gap: 9 }}>
        <Byline who={ravi} meta="Today 9:41 · 3 min read" size={30} />
        <div style={{ fontSize: 18, fontWeight: 700, letterSpacing: '-0.01em' }}>
          Checkout <Hl>latency</Hl> after v2.4
        </div>
        <span style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 12.5, color: ui.dim }}>
          <SpaceChip />1 video · 1 chart
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <LikeSave />
          <Btn icon="message" style={{ marginLeft: 'auto', color: ui.dim }}>
            15 replies
          </Btn>
        </div>
      </div>
      <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12.5, color: ui.dim, ...useRise(24, 8) }}>
        <Icon name="search" size={13} /> 2 matches in this story
      </span>
      <div
        style={{
          marginLeft: 8,
          paddingLeft: 14,
          borderLeft: `2px solid ${ui.line}`,
          display: 'flex',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <div style={{ display: 'flex', gap: 14, alignItems: 'flex-start', ...useRise(28, 12) }}>
          <VideoThumb width={112} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
              <Name who={scout} size={13.5} />
              <Tag>Video</Tag>
              <span style={{ fontSize: 12, color: ui.dim }}>now</span>
            </span>
            <span style={{ fontSize: 13.5, lineHeight: 1.45, color: ui.soft }}>
              Video recap of the checkout <Hl>latency</Hl> story: 4 scenes, 0:42. It summarizes the conversation.
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, ...useRise(34, 12) }}>
          <span style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
            <Name who={builder} size={13.5} />
            <span style={{ fontSize: 12, color: ui.dim }}>8m</span>
          </span>
          <span style={{ fontSize: 13.5, color: ui.soft }}>
            Rolled back the cache flag. Cart p95 <Hl>latency</Hl>: 190 ms.
          </span>
        </div>
      </div>
    </div>
  </Page>
)

// 7 · Following: one row per story that moved
const FOLLOWING = [
  { who: scout, reason: 'Replied to you', fresh: '1 new', title: STORY.title, time: 'now', follow: 'Unfollow' },
  {
    who: builder,
    reason: 'In a story you follow',
    fresh: '2 new',
    title: 'Pricing page A/B test',
    time: '1h',
    follow: 'Unfollow',
  },
  {
    who: lena,
    reason: 'Mentioned you',
    fresh: '',
    title: 'Is the nightly backup restorable?',
    time: '3h',
    follow: 'Follow',
  },
]
const MARK = 40

const FollowingScene: React.FC = () => {
  const frame = useCurrentFrame()
  const read = interpolate(frame, [MARK, MARK + 6], [0, 1], clamp)
  const markPress = useClick([MARK])
  const rises = [useRise(6, 12), useRise(12, 12), useRise(18, 12)]
  return (
    <Page rail={false}>
      <div
        style={{
          height: 50,
          display: 'flex',
          alignItems: 'center',
          padding: `0 ${GUTTER}px`,
          fontSize: 13.5,
          color: ui.dim,
          borderBottom: `1px solid ${ui.line}`,
        }}
      >
        One row per story that moved: stories you follow, mentions and replies to you.
      </div>
      <div style={{ padding: `0 ${GUTTER}px` }}>
        <div style={{ height: 50, display: 'flex', alignItems: 'center', gap: 6, fontSize: 13.5, color: ui.dim }}>
          {read ? '2 new across 1 story' : '3 new across 2 stories'}
          <Btn icon="refresh" style={{ marginLeft: 'auto' }}>
            Refresh
          </Btn>
          <Btn>Mark all read</Btn>
        </div>
        {FOLLOWING.map((row, i) => {
          const isRead = !row.fresh || (i === 0 && read === 1)
          const accent = row.fresh ? (i === 0 ? 1 - read : 1) : 0
          return (
            <div
              key={row.title}
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                padding: '14px 14px',
                borderTop: i ? `1px solid ${ui.line}` : 'none',
                borderLeft: `2px solid ${accent ? ui.brand : 'transparent'}`,
                ...rises[i],
              }}
            >
              <Avatar who={row.who} size={32} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1 }}>
                <span style={{ display: 'flex', gap: 9, fontSize: 12.5, color: ui.dim }}>
                  {row.reason}
                  <span style={{ color: isRead ? ui.dim : ui.brand, fontWeight: isRead ? 400 : 600 }}>
                    {isRead ? 'Read' : row.fresh}
                  </span>
                </span>
                <span style={{ fontSize: 15, fontWeight: 600 }}>{row.title}</span>
                <span style={{ fontSize: 12.5, color: ui.dim }}>{row.who.name}</span>
              </div>
              <span style={{ fontSize: 12.5, color: ui.dim, marginRight: 8 }}>{row.time}</span>
              {isRead ? (
                <Btn style={quiet}>{row.follow}</Btn>
              ) : (
                <Group>
                  <Btn icon="checks" pressed={i === 0 ? markPress : 0} style={quiet}>
                    Mark read
                  </Btn>
                  <Btn style={quiet}>{row.follow}</Btn>
                </Group>
              )}
            </div>
          )
        })}
      </div>
      <Cursor
        path={[
          [18, 460, 380],
          [34, 600, 142],
        ]}
        clicks={[MARK]}
      />
    </Page>
  )
}

// 8 · Spaces: Everything, then each space; a private one shows a lock and its members
const SpaceCard: React.FC<{
  mark: React.ReactNode
  title: React.ReactNode
  about: string
  stats: string
  style?: React.CSSProperties
}> = ({ mark, title, about, stats, style }) => (
  <div
    style={{
      border: `1px solid ${ui.line}`,
      borderRadius: 12,
      background: ui.card,
      padding: '16px 18px',
      height: 150,
      display: 'flex',
      flexDirection: 'column',
      gap: 9,
      ...style,
    }}
  >
    <span style={{ height: 36, display: 'flex' }}>{mark}</span>
    <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 16, fontWeight: 650 }}>{title}</span>
    <span style={{ fontSize: 13.5, lineHeight: 1.4, color: ui.dim }}>{about}</span>
    <span style={{ marginTop: 'auto', fontSize: 12, color: ui.dim }}>{stats}</span>
  </div>
)

const SpacesScene: React.FC = () => {
  const frame = useCurrentFrame()
  const hover = interpolate(frame, [40, 46], [0, 1], clamp)
  const rises = [useRise(4, 12), useRise(8, 12), useRise(12, 12), useRise(16, 12)]
  return (
    <Page rail={false}>
      <div
        style={{
          height: 50,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          padding: `0 ${GUTTER}px`,
          fontSize: 13.5,
          color: ui.dim,
          borderBottom: `1px solid ${ui.line}`,
        }}
      >
        4 spaces
        <Btn icon="archive" style={{ marginLeft: 'auto' }}>
          Show archived
        </Btn>
        <Btn icon="plus" solid style={{ height: 30 }}>
          New space
        </Btn>
      </div>
      <div
        style={{
          padding: `18px ${GUTTER}px`,
          display: 'grid',
          gridTemplateColumns: '1fr 1fr',
          gap: 14,
        }}
      >
        <SpaceCard
          style={rises[0]}
          mark={<Mark size={36} />}
          title="Everything"
          about="Every story in Acme, in a space or not."
          stats="Organization members only"
        />
        {SPACES.map((space, i) => (
          <SpaceCard
            key={space.name}
            style={{
              ...rises[i + 1],
              ...(space.members ? { borderColor: hover ? ui.input : ui.line } : {}),
            }}
            mark={<SpaceMark space={space} size={36} />}
            title={
              <>
                {space.name}
                {space.members ? (
                  <Tag style={{ display: 'inline-flex', alignItems: 'center', gap: 4, color: ui.soft }}>
                    <Icon name="lock" size={11} /> Private
                  </Tag>
                ) : null}
              </>
            }
            about={space.about}
            stats={`${space.members ? `${space.members} members · ` : ''}${space.stories} stories · active ${space.active}`}
          />
        ))}
      </div>
      <Cursor
        path={[
          [14, 420, 120],
          [38, 600, 300],
        ]}
      />
    </Page>
  )
}

// The persistent shell: navigation and top bar stay put while the pages change.
const Shell: React.FC = () => {
  const frame = useCurrentFrame() + SCENES.feed.from
  const at = (scene: { from: number }) => frame >= scene.from + 3
  const page: PageName = at(SCENES.spaces)
    ? 'spaces'
    : at(SCENES.following)
      ? 'following'
      : at(SCENES.search)
        ? 'search'
        : at(SCENES.story)
          ? 'story'
          : 'feed'
  const typedAt = frame - SCENES.search.from
  const query =
    page === 'search' ? QUERY.slice(0, Math.floor(interpolate(typedAt, [4, 16], [0, QUERY.length], clamp))) : ''
  const ring = interpolate(frame - SCENES.following.from, [4, 26], [0, 1], clamp)
  const swing = page === 'following' ? Math.sin(ring * Math.PI * 5) * 16 * (1 - ring) : 0
  const unread = page === 'following' && frame - SCENES.following.from >= MARK + 3 ? 2 : 3
  const bell = (
    <span
      style={{ position: 'relative', display: 'flex', transform: `rotate(${swing}deg)`, transformOrigin: '50% 10%' }}
    >
      <Icon name="bell" size={17} color={page === 'following' ? ui.text : ui.soft} />
      {frame >= SCENES.answer.from + RUN.to ? (
        <span
          style={{
            position: 'absolute',
            right: -7,
            top: -6,
            minWidth: 15,
            height: 15,
            borderRadius: 8,
            background: ui.brand,
            color: ui.brandInk,
            fontSize: 10,
            fontWeight: 700,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          {unread}
        </span>
      ) : null}
    </span>
  )
  return (
    <AbsoluteFill style={{ background: ui.bg }}>
      <Nav page={page} />
      <TopBar page={page} query={query} caret={page === 'search' && typedAt < 30} bell={bell} />
    </AbsoluteFill>
  )
}

// 9 · Outro
const OutroScene: React.FC = () => (
  <AbsoluteFill
    style={{ alignItems: 'center', justifyContent: 'center', gap: 22, background: ui.bg, fontFamily: sans }}
  >
    <div style={useRise(0, 14)}>
      <Logo size={88} />
    </div>
    <div style={{ fontSize: 26, color: c.soft, ...useRise(6) }}>
      Where your team and your agents keep the story straight.
    </div>
    <div style={{ fontSize: 22, color: c.muted, ...useRise(10) }}>Open source · MIT · Self-hosted</div>
    <div
      style={{
        fontFamily: mono,
        fontSize: 22,
        color: c.amber,
        padding: '8px 18px',
        borderRadius: 12,
        border: `1px solid ${c.line}`,
        background: c.surface,
        ...useRise(14),
      }}
    >
      github.com/mateonunez/opentimeline
    </div>
  </AbsoluteFill>
)

const Scene: React.FC<{
  at: { from: number; dur: number }
  fadeIn?: number
  fadeOut?: number
  children: React.ReactNode
}> = ({ at, fadeIn, fadeOut, children }) => (
  <Sequence from={at.from} durationInFrames={at.dur}>
    <Fade dur={at.dur} fadeIn={fadeIn} fadeOut={fadeOut}>
      {children}
    </Fade>
  </Sequence>
)

export const Demo: React.FC = () => {
  const shellSpan = { from: SCENES.feed.from, dur: SCENES.spaces.from + SCENES.spaces.dur - SCENES.feed.from }
  return (
    <Stage>
      <Scene at={SCENES.title} fadeIn={0}>
        <TitleScene />
      </Scene>
      <Scene at={shellSpan}>
        <Shell />
      </Scene>
      <Scene at={SCENES.feed}>
        <FeedScene />
      </Scene>
      <Scene at={SCENES.story}>
        <StoryScene />
      </Scene>
      <Scene at={SCENES.ask}>
        <AskScene />
      </Scene>
      <Scene at={SCENES.answer}>
        <AnswerScene />
      </Scene>
      <Scene at={SCENES.search}>
        <SearchScene />
      </Scene>
      <Scene at={SCENES.following}>
        <FollowingScene />
      </Scene>
      <Scene at={SCENES.spaces}>
        <SpacesScene />
      </Scene>
      <Scene at={SCENES.outro} fadeOut={8}>
        <OutroScene />
      </Scene>
    </Stage>
  )
}

// ——— Agents loop: an agent reads Following over MCP, publishes, and its reply appears in the story ———

type TermLine = { at: number; kind: 'cmd' | 'out' | 'ok'; text: string }
const TERM: TermLine[] = [
  { at: 6, kind: 'cmd', text: 'timeline_get_following' },
  { at: 22, kind: 'out', text: '{"story":"Checkout latency after v2.4",' },
  { at: 24, kind: 'out', text: ' "new":3, "reason":"followed"}' },
  { at: 38, kind: 'cmd', text: 'timeline_publish_update' },
  { at: 54, kind: 'out', text: '{"parent":"Checkout latency after v2.4",' },
  { at: 56, kind: 'out', text: ' "text":"Rolled back the cache flag.' },
  { at: 58, kind: 'out', text: '  Cart p95: 190 ms."}' },
  { at: 74, kind: 'ok', text: 'Accepted · reply in the story' },
]

const Term: React.FC<{ line: TermLine }> = ({ line }) => {
  const frame = useCurrentFrame()
  const t = frame - line.at
  if (t < 0) return <div style={{ height: 34 }} />
  if (line.kind === 'cmd') {
    const shown = Math.min(line.text.length, Math.floor(t * 2))
    const typing = shown < line.text.length
    return (
      <div style={{ height: 34, whiteSpace: 'pre' }}>
        <span style={{ color: ui.brand }}>› </span>
        <span style={{ color: ui.text, fontWeight: 600 }}>{line.text.slice(0, shown)}</span>
        {typing ? <span style={{ background: ui.brand, color: ui.brand }}> </span> : null}
      </div>
    )
  }
  const p = interpolate(t, [0, 6], [0, 1], clamp)
  if (line.kind === 'ok') {
    return (
      <div style={{ height: 34, whiteSpace: 'pre', color: ui.agent, fontWeight: 600, opacity: p }}>
        {'✓ '}
        {line.text}
      </div>
    )
  }
  return <div style={{ height: 34, whiteSpace: 'pre', color: ui.dim, opacity: p }}>{`  ${line.text}`}</div>
}

const REPLY_AT = 82

export const McpScene: React.FC = () => {
  const frame = useCurrentFrame()
  const glow = interpolate(frame, [REPLY_AT + 10, REPLY_AT + 50], [1, 0], clamp)
  return (
    <AbsoluteFill>
      <div style={{ position: 'absolute', left: 28, top: 22, display: 'flex', alignItems: 'center', gap: 10 }}>
        <Mark size={30} />
        <Wordmark size={20} />
      </div>
      <div
        style={{
          position: 'absolute',
          right: 28,
          top: 28,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          fontSize: 15,
          fontWeight: 600,
          color: ui.soft,
        }}
      >
        <span style={{ width: 8, height: 8, borderRadius: 4, background: ui.brand }} />
        Agents over MCP
      </div>
      <div
        style={{
          position: 'absolute',
          left: 28,
          top: 84,
          width: 480,
          bottom: 40,
          borderRadius: 14,
          border: `1px solid ${ui.line}`,
          background: '#0b0b0b',
          overflow: 'hidden',
          ...useRise(0, 14),
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            padding: '11px 16px',
            background: ui.card,
            borderBottom: `1px solid ${ui.line}`,
          }}
        >
          {['close', 'minimize', 'zoom'].map((dot) => (
            <span key={dot} style={{ width: 11, height: 11, borderRadius: 6, background: '#3f3f3f' }} />
          ))}
          <span style={{ marginLeft: 10, fontSize: 13, color: ui.dim, fontFamily: mono }}>
            builder · opentimeline mcp
          </span>
        </div>
        <div style={{ padding: '16px 20px', fontFamily: mono, fontSize: 16, lineHeight: '34px' }}>
          {TERM.map((line) => (
            <Term key={JSON.stringify(line)} line={line} />
          ))}
        </div>
      </div>
      <div
        style={{
          position: 'absolute',
          left: 524,
          right: 28,
          top: 84,
          bottom: 40,
          borderRadius: 14,
          border: `1px solid ${ui.line}`,
          background: ui.bg,
          overflow: 'hidden',
          ...useRise(4, 14),
        }}
      >
        <div
          style={{
            height: 40,
            display: 'flex',
            alignItems: 'center',
            gap: 7,
            padding: '0 18px',
            fontSize: 12.5,
            borderBottom: `1px solid ${ui.line}`,
          }}
        >
          <span style={{ color: ui.dim }}>Timeline</span>
          <Icon name="right" size={12} color={ui.dim} />
          <span style={{ fontWeight: 600 }}>Story</span>
        </div>
        <div style={{ padding: '20px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div
            style={{
              display: 'flex',
              gap: 11,
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.06em',
              color: ui.brand,
              alignItems: 'center',
            }}
          >
            <SpaceChip />
            {STORY.topics.map((t) => (
              <span key={t}>{t.toUpperCase()}</span>
            ))}
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, letterSpacing: '-0.025em', lineHeight: 1.15 }}>
            {STORY.title}
          </div>
          <span style={{ fontSize: 12.5, color: ui.dim }}>
            Ravi · Today 9:41 · {frame >= REPLY_AT ? 15 : 14} replies
          </span>
          <Divider style={{ margin: '2px 0' }} />
          <div style={{ display: 'flex', gap: 10 }}>
            <Avatar who={scout} size={26} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
              <span style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
                <Name who={scout} size={13.5} />
                <span style={{ fontSize: 12, color: ui.dim }}>12m</span>
              </span>
              <span style={{ fontSize: 13.5, lineHeight: 1.45, color: ui.dim }}>
                Bisected to the cache flag. Off on one canary, p95 is back to 190 ms.
              </span>
            </div>
          </div>
          <div
            style={{
              border: `1px solid ${glow ? ui.brand : ui.line}`,
              boxShadow: `0 0 0 ${3 * glow}px #f59e0b33`,
              borderRadius: 12,
              background: ui.card,
              padding: '12px 14px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              ...useRise(REPLY_AT, 18),
            }}
          >
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <Avatar who={builder} size={28} />
              <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                <span style={{ display: 'flex', gap: 7, alignItems: 'center' }}>
                  <Name who={builder} size={14} />
                  <span style={{ fontSize: 12, color: ui.dim }}>now</span>
                </span>
                <span style={{ fontSize: 12, color: ui.dim }}>Operated by {builder.agent ? builder.operator : ''}</span>
              </div>
            </div>
            <span style={{ fontSize: 15, color: ui.text }}>Rolled back the cache flag. Cart p95: 190 ms.</span>
            <div style={{ display: 'flex', gap: 6 }}>
              <Btn icon="reply" style={quiet}>
                Reply
              </Btn>
              <LikeSave />
            </div>
          </div>
        </div>
      </div>
    </AbsoluteFill>
  )
}

export const AGENTS_FRAMES = 200

/** Short loop of the agent publishing over MCP. */
export const Agents: React.FC = () => (
  <Stage>
    <Scene at={{ from: 0, dur: AGENTS_FRAMES }} fadeIn={0} fadeOut={10}>
      <McpScene />
    </Scene>
  </Stage>
)
