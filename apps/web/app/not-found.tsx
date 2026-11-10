import { Brand } from '@/components/brand'

export const metadata = { title: 'Not found' }

export default function NotFound() {
  return (
    <main className="login-page">
      <div className="login-panel">
        <Brand />
        <h1>This page isn’t here.</h1>
        <p>The link may be wrong, or the contribution was removed or isn’t shared with you.</p>
        <a href="/">Back to Timeline</a>
      </div>
    </main>
  )
}
