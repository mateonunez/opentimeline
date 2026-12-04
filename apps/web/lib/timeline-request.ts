export const sessionCookie = 'timeline_access'

export function externalSessionCookie(env: Record<string, string | undefined> = process.env) {
  return env.TIMELINE_AUTH_MODE === 'jwt' ? env.TIMELINE_AUTH_COOKIE || undefined : undefined
}

export function timelineAuthorization(cookie: (name: string) => string | undefined) {
  const shared = externalSessionCookie()
  const token = cookie(sessionCookie) ?? (shared ? cookie(shared) : undefined)
  return token ? `Bearer ${token}` : undefined
}

export function apiUrl(path: string) {
  return new URL(`/v1/${path}`, process.env.TIMELINE_API_URL ?? 'http://127.0.0.1:4431')
}

export const timelineResponseHeaders = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'content-disposition',
]
