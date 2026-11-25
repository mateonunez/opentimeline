/** WEB_ORIGIN, plus the exact origins in WEB_ALLOWED_ORIGINS (comma-separated), such as a tunnel to reach it from a phone. */
export function sameOrigin(request: Request) {
  const origin = request.headers.get('origin')
  const extra = (process.env.WEB_ALLOWED_ORIGINS ?? '').split(',').map((o) => o.trim())
  if (!origin) return false
  return origin === (process.env.WEB_ORIGIN ?? 'http://127.0.0.1:4430') || extra.includes(origin)
}
