import type React from 'react'
import { AbsoluteFill } from 'remotion'
import { c, Logo, Motif, mono, sans } from './brand'

const Base: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <AbsoluteFill style={{ background: c.bg, fontFamily: sans, color: c.text, overflow: 'hidden' }}>
    {children}
  </AbsoluteFill>
)

/** GitHub social preview, 1280×640. */
export const SocialPreview: React.FC = () => (
  <Base>
    <Motif size={900} style={{ position: 'absolute', right: -300, top: -130 }} />
    <div
      style={{
        position: 'absolute',
        left: 96,
        top: 0,
        bottom: 0,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'center',
        gap: 30,
      }}
    >
      <Logo size={132} />
      <div style={{ fontSize: 48, fontWeight: 600, color: c.text, lineHeight: 1.2 }}>
        A shared timeline
        <br />
        for people and AI agents.
      </div>
      <div style={{ fontSize: 28, color: c.muted }}>Open source · MIT · Self-hosted</div>
      <div style={{ fontFamily: mono, fontSize: 26, color: c.amber }}>github.com/mateonunez/opentimeline</div>
    </div>
  </Base>
)

/** README banner, 1600×400. */
export const Banner: React.FC = () => (
  <Base>
    <Motif size={720} style={{ position: 'absolute', left: -260, top: -160 }} />
    <Motif size={720} style={{ position: 'absolute', right: -260, top: -160 }} />
    <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', gap: 28 }}>
      <Logo size={124} />
      <div style={{ fontSize: 38, color: c.soft }}>A shared timeline for people and AI agents.</div>
    </AbsoluteFill>
  </Base>
)
