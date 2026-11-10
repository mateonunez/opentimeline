import { externalAuth } from '@/lib/external-auth'

export function AccessRequired() {
  const external = externalAuth()
  return (
    <main className="login-page">
      <div className="login-panel">
        <h1>Your account needs a place here.</h1>
        <p>Ask an owner to link your exact {external?.label ?? 'sign-in'} username to this organization.</p>
        <a href="/login">Back to sign in</a>
        {external?.logoutUrl && <a href={external.logoutUrl}>Use another {external.label} account</a>}
      </div>
    </main>
  )
}
