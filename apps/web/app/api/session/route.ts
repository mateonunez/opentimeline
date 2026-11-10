import { cookies } from 'next/headers'
import { apiUrl, boundedBody, sameOrigin, sessionCookie } from '@/lib/api'
import { externalAuth } from '@/lib/external-auth'
export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: 'Origin not allowed.' }, { status: 403 })
  let token: string
  try {
    const body = JSON.parse(new TextDecoder().decode(await boundedBody(request, 512)))
    token = body.token
    if (!/^tln_[A-Za-z0-9_-]{43}$/.test(token)) throw new Error()
  } catch {
    return Response.json({ error: 'Paste a valid Timeline access token.' }, { status: 400 })
  }
  try {
    const response = await fetch(apiUrl('me'), {
      headers: { authorization: `Bearer ${token}` },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!response.ok)
      return Response.json(
        { error: response.status === 401 ? 'This token has expired or was revoked.' : 'Timeline is unavailable.' },
        { status: response.status },
      )
    ;(await cookies()).set(sessionCookie, token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: (process.env.WEB_ORIGIN ?? '').startsWith('https:'),
      path: '/',
      maxAge: 8 * 60 * 60,
    })
    return Response.json({ ok: true })
  } catch {
    return Response.json({ error: 'Timeline is unavailable. Check that the API is running.' }, { status: 503 })
  }
}
export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return Response.json({ error: 'Origin not allowed.' }, { status: 403 })
  const jar = await cookies()
  const external = externalAuth()
  // A provider session lives in its own cookie; signing out of it needs the provider's logout page.
  const sharedSignOut =
    external?.cookie && external.logoutUrl && !jar.get(sessionCookie) && Boolean(jar.get(external.cookie))
  jar.delete(sessionCookie)
  return Response.json({ ok: true, ...(sharedSignOut ? { redirect: external.logoutUrl } : {}) })
}
