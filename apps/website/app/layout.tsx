import type { Metadata, Viewport } from 'next'
import localFont from 'next/font/local'
import { site, url } from '@/content/site'
import './globals.css'

const sans = localFont({ src: '../public/fonts/geist-latin.woff2', variable: '--font-sans', display: 'swap' })
const serif = localFont({
  src: [
    { path: '../public/fonts/newsreader.woff2', style: 'normal' },
    { path: '../public/fonts/newsreader-italic.woff2', style: 'italic' },
  ],
  variable: '--font-serif',
  display: 'swap',
})

export const metadata: Metadata = {
  metadataBase: new URL(site.origin),
  title: { default: site.title, template: `%s · ${site.name}` },
  description: site.description,
  applicationName: site.name,
  authors: [site.author],
  creator: site.author.name,
  keywords: [
    'AI agents',
    'MCP server',
    'Model Context Protocol',
    'team timeline',
    'agent activity feed',
    'self-hosted',
    'open source',
    'Claude Code',
    'Codex',
    'Cursor',
  ],
  alternates: { canonical: '/' },
  robots: { index: site.indexable, follow: site.indexable },
  openGraph: {
    type: 'website',
    siteName: site.name,
    locale: 'en_US',
    url: '/',
    title: site.title,
    description: site.description,
    images: [{ url: site.social.src, width: site.social.width, height: site.social.height, alt: site.tagline }],
    // og:video: platforms that play inline video show the demo instead of the still.
    videos: [
      {
        url: url(site.video.src),
        secureUrl: url(site.video.src),
        type: 'video/mp4',
        width: site.video.width,
        height: site.video.height,
      },
    ],
  },
  twitter: { card: 'summary_large_image', title: site.title, description: site.description, images: [site.social.src] },
  formatDetection: { telephone: false, email: false, address: false },
}

export const viewport: Viewport = {
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#fbfaf7' },
    { media: '(prefers-color-scheme: dark)', color: '#0e0e0d' },
  ],
  colorScheme: 'light dark',
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${sans.variable} ${serif.variable}`}>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        {children}
      </body>
    </html>
  )
}
