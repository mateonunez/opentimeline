import type { NextConfig } from 'next'

// A static site: `next build` writes `out/`, which any static host can serve.
const config: NextConfig = {
  output: 'export',
  images: { unoptimized: true },
  devIndicators: false,
  agentRules: false,
  poweredByHeader: false,
}

export default config
