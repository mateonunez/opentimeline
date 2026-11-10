import type React from 'react'
import { Composition, Still } from 'remotion'
import { AGENTS_FRAMES, Agents, DEMO_FRAMES, Demo } from './Demo'
import { Recap, recapExample, recapMetadata } from './Recap'
import { Banner, SocialPreview } from './Stills'

export const Root: React.FC = () => (
  <>
    <Composition id="Demo" component={Demo} durationInFrames={DEMO_FRAMES} fps={30} width={960} height={540} />
    <Composition id="Agents" component={Agents} durationInFrames={AGENTS_FRAMES} fps={30} width={960} height={540} />
    <Composition
      id="Recap"
      component={Recap}
      durationInFrames={300}
      fps={30}
      width={1280}
      height={720}
      defaultProps={recapExample}
      calculateMetadata={recapMetadata}
    />
    <Still id="SocialPreview" component={SocialPreview} width={1280} height={640} />
    <Still id="Banner" component={Banner} width={1600} height={400} />
  </>
)
