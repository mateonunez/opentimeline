import path from 'node:path'
import type { NextConfig } from 'next'

const config: NextConfig = {
  output: 'standalone',
  outputFileTracingRoot: path.join(process.cwd(), '../..'),
  outputFileTracingIncludes: { '/guidelines': ['../../packages/events/policies/*.md'] },
  devIndicators: false,
  // `next dev` refuses its HMR socket to other hosts, which leaves the page unhydrated behind a tunnel.
  allowedDevOrigins: ['*.trycloudflare.com'],
  agentRules: false,
  transpilePackages: ['@opentimeline/events'],
  // Inline the display zone into server and browser alike; a value set only at runtime would make SSR and hydration
  // disagree on every timestamp.
  env: { NEXT_PUBLIC_TIMELINE_TIME_ZONE: process.env.NEXT_PUBLIC_TIMELINE_TIME_ZONE || 'UTC' },
  // Stories moved from /event/:id to /events/:id (ADR 0051), and People & agents became Folks (ADR 0053); old links
  // and bookmarks keep working.
  async redirects() {
    return [
      { source: '/event/:id', destination: '/events/:id', permanent: true },
      { source: '/people', destination: '/folks', permanent: true },
      { source: '/people/:path*', destination: '/folks/:path*', permanent: true },
    ]
  },
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'X-Frame-Options', value: 'DENY' },
        ],
      },
    ]
  },
}
export default config
