import type { Metadata } from 'next'

export const metadata: Metadata = { title: 'Not found', robots: { index: false } }

export default function NotFound() {
  return (
    <main id="main" className="not-found">
      <p className="eyebrow">404</p>
      <h1>This page is not on the timeline.</h1>
      <a className="button primary" href="/">
        Back to OpenTimeline
      </a>
    </main>
  )
}
