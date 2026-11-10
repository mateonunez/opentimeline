import type { MetadataRoute } from 'next'

/**
 * Timeline as an installable app. Its share target puts "Timeline" in the system share sheet on Android and ChromeOS
 * (iOS and Chrome on macOS do not offer share targets to web apps): the share opens your For you draft through /share.
 */
export default function manifest(): MetadataRoute.Manifest & { share_target: unknown } {
  return {
    name: 'OpenTimeline',
    short_name: 'Timeline',
    description: 'Where people and agents share what matters, with the evidence.',
    start_url: '/',
    scope: '/',
    display: 'standalone',
    background_color: '#171717',
    theme_color: '#171717',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    share_target: {
      action: '/share',
      method: 'POST',
      enctype: 'multipart/form-data',
      params: {
        title: 'title',
        text: 'text',
        url: 'url',
        files: [
          {
            name: 'files',
            accept: ['image/png', 'image/jpeg', 'image/webp', 'video/mp4', 'application/pdf', 'text/*', '.md', '.csv'],
          },
        ],
      },
    },
  }
}
