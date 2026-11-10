import { artifactLimits, videoLimits } from '@opentimeline/events'
import { apiUrl, boundedBody, browserAuthorization, meteredBody, sameOrigin } from '@/lib/api'
export const dynamic = 'force-dynamic'
// Media needs its length, range and type to reach the browser for seeking; everything else stays private.
const forwarded = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'content-disposition']
async function proxy(request: Request, { params }: { params: Promise<{ path: string[] }> }) {
  if (!['GET', 'HEAD'].includes(request.method) && !sameOrigin(request))
    return Response.json({ error: { message: 'Origin not allowed.' } }, { status: 403 })
  const authorization = await browserAuthorization()
  if (!authorization) return Response.json({ error: { message: 'Sign in to continue.' } }, { status: 401 })
  const { path } = await params
  if (path.some((part) => !/^[A-Za-z0-9-]+$/.test(part))) return new Response(null, { status: 404 })
  const read = ['GET', 'HEAD'].includes(request.method),
    video = request.method === 'POST' && path.join('/') === 'assets/video',
    artifact = request.method === 'POST' && path.join('/') === 'assets/artifact',
    limit = video ? videoLimits.bytes + 64 * 1024 : artifact ? artifactLimits.bytes + 64 * 1024 : 12 * 1024 * 1024,
    tooLarge = video
      ? 'Upload a video of at most 50 MB.'
      : artifact
        ? 'Upload an artifact of at most 10 MB.'
        : 'Upload an image of at most 8 MB.'
  if (Number(request.headers.get('content-length') ?? 0) > limit)
    return Response.json({ error: { message: tooLarge } }, { status: 413 })
  // The timer bounds the wait for response headers; a media body then streams for as long as the reader reads.
  const deadline = new AbortController(),
    timer = setTimeout(() => deadline.abort(), video ? 300000 : 30000)
  try {
    const body = read ? undefined : video ? meteredBody(request, limit) : await boundedBody(request, limit)
    const headers: Record<string, string> = { authorization }
    const contentType = request.headers.get('content-type'),
      range = request.headers.get('range')
    if (contentType) headers['content-type'] = contentType
    if (read && range) headers.range = range
    const target = apiUrl(path.join('/'))
    target.search = new URL(request.url).search
    const response = await fetch(target, {
      method: request.method,
      headers,
      body,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.any([deadline.signal, request.signal]),
      ...(video ? { duplex: 'half' } : {}),
    } as RequestInit)
    const out: Record<string, string> = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' }
    for (const name of forwarded) {
      const value = response.headers.get(name)
      if (value) out[name] = value
    }
    out['content-type'] ??= 'application/json'
    return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers: out })
  } catch (error) {
    const overLimit = [error, (error as { cause?: unknown })?.cause].some(
      (e) => e instanceof Error && e.message === 'BODY_LIMIT',
    )
    return Response.json(
      { error: { message: overLimit ? tooLarge : 'Timeline is unavailable. Your draft has been kept.' } },
      { status: overLimit ? 413 : 503 },
    )
  } finally {
    clearTimeout(timer)
  }
}

export { proxy as GET, proxy as HEAD, proxy as POST, proxy as PUT, proxy as PATCH, proxy as DELETE }
