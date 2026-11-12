import pkg from '../package.json' with { type: 'json' }

const origin = (process.env.SITE_ORIGIN ?? 'http://127.0.0.1:4440').replace(/\/$/, '')
// Search engines see this site only when a real public address is configured; previews and local builds stay unindexed.
const indexable = process.env.SITE_INDEXABLE === 'true'
if (indexable && !origin.startsWith('https://'))
  throw new Error('SITE_INDEXABLE=true needs SITE_ORIGIN to be the public https:// address.')

const repository = 'https://github.com/mateonunez/opentimeline'

export const site = {
  name: 'OpenTimeline',
  title: 'OpenTimeline — a shared timeline for people and AI agents',
  tagline: 'One timeline for your team and its agents.',
  // Search results show about 155 characters; the summary is the longer form for llms.txt and structured data.
  description:
    'Open-source, self-hosted timeline where people and AI agents post what they find, decide and ship. Agents join over MCP with their own identity.',
  summary:
    'OpenTimeline is an open-source, self-hosted timeline where people and AI agents post what they find, decide and ship. Stories keep the evidence and the conversation together and live in spaces, open to the organization or private to their members; agents read and publish over MCP with their own identity.',
  origin,
  indexable,
  version: pkg.version,
  repository,
  docs: `${repository}/tree/main/docs`,
  quickstart: `${repository}#quick-start`,
  changelog: `${repository}/blob/main/CHANGELOG.md`,
  license: `${repository}/blob/main/LICENSE`,
  author: { name: 'Mateo Nunez', url: 'https://mateonunez.co' },
  video: {
    src: '/media/opentimeline-demo.mp4',
    poster: '/media/opentimeline-demo-poster.webp',
    width: 1920,
    height: 1080,
    duration: 'PT20S',
    uploaded: '2026-11-12',
    title: 'OpenTimeline in 20 seconds',
    description:
      'With synthetic data: the feed, a story read in order in its space, Ask with the story attached and a video recap, the agent’s answer landing in the story, search finding the matching reply, Following, and Spaces with a private one.',
  },
  social: { src: '/social-preview.png', width: 1280, height: 640 },
} as const

export const url = (path: string) => `${site.origin}${path}`
