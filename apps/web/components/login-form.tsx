'use client'
import { useState } from 'react'
import { Brand } from '@/components/brand'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
export function LoginForm({ external }: { external?: { href: string; label: string } }) {
  const [token, setToken] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  return (
    <main className="login-page">
      <div className="login-panel">
        <Brand />
        <h1>The conversation stays together.</h1>
        <p>Sign in to your organization’s Timeline.</p>
        {external && (
          <a className="ui-button ui-button-solid ui-button-md" href={external.href}>
            Continue with {external.label}
          </a>
        )}
        {external && <p className="field-help">An owner must link your username before your first sign-in.</p>}
        <form
          onSubmit={async (e) => {
            e.preventDefault()
            setBusy(true)
            setError('')
            try {
              const response = await fetch('/api/session', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({ token: token.trim() }),
              })
              if (response.ok) {
                const target = new URL(new URL(location.href).searchParams.get('next') ?? '/', location.origin)
                location.assign(target.origin === location.origin ? target.href : '/')
              } else setError((await response.json()).error)
            } catch {
              setError('Could not connect. Try again.')
            } finally {
              setBusy(false)
            }
          }}
        >
          <label htmlFor="access-token">Access token</label>
          <Input
            id="access-token"
            type="password"
            value={token}
            onChange={(e) => setToken(e.target.value)}
            autoComplete="off"
            required
            placeholder="tln_…"
          />
          <p className="field-help">
            For local development, use the credential created by <code>pnpm local:setup</code> in{' '}
            <code>.local/&lt;organization&gt;-owner.token</code>.
          </p>
          {error && (
            <p role="alert" className="form-error">
              {error}
            </p>
          )}
          <Button disabled={busy || !token.trim()} type="submit" variant="solid">
            {busy ? 'Signing in…' : 'Open Timeline'}
          </Button>
        </form>
      </div>
    </main>
  )
}
