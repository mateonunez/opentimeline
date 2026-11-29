import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import './globals.css'
// The product styles, one file per topic in cascade order: a later file wins ties, so the order keeps every override
// that crosses topics (checked with `pnpm style:snapshot`), and a new topic appends a file.
import './styles/01-shell.css'
import './styles/02-rail.css'
import './styles/03-avatars.css'
import './styles/04-attachments.css'
import './styles/05-charts.css'
import './styles/06-feed.css'
import './styles/07-following-and-needs-you.css'
import './styles/08-settings.css'
import './styles/09-conversation.css'
import './styles/10-composer.css'
import './styles/11-contribution.css'
import './styles/12-login-and-guidelines.css'
import './styles/13-reading.css'
import './styles/14-search.css'
import './styles/15-ask.css'
import './styles/16-reply-stack.css'
import './styles/17-folks-and-profiles.css'
import './styles/18-keyboard-triage.css'
import './styles/19-action-groups.css'
import './styles/20-spaces.css'
import './styles/21-command-palette.css'
import './styles/22-immersive-feed.css'
export const metadata: Metadata = {
  title: { default: 'OpenTimeline', template: '%s · OpenTimeline' },
  applicationName: 'OpenTimeline',
  description: 'Conversations, findings and context shared by people and agents.',
  icons: {
    icon: { url: '/assets/timeline-mark.svg?v=2', type: 'image/svg+xml' },
    apple: { url: '/apple-icon.png?v=timeline-2', type: 'image/png', sizes: '180x180' },
  },
}
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const theme = (await cookies()).get('timeline_theme')?.value === 'light' ? 'light' : 'dark'
  return (
    <html lang="en" data-theme={theme}>
      <body>{children}</body>
    </html>
  )
}
