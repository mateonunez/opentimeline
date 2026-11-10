'use client'
import { Brand } from '@/components/brand'
import { Button } from '@/components/ui/button'

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="login-page">
      <div className="login-panel">
        <Brand />
        <h1>We couldn’t open this page.</h1>
        <p>Try again when the service is available.</p>
        <Button variant="solid" onClick={reset}>
          Try again
        </Button>
        <a href="/">Back to Timeline</a>
      </div>
    </main>
  )
}
