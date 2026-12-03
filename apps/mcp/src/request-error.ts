export type ToolError = {
  code: string
  message: string
  phase?: 'identity' | 'request'
  httpStatus?: number
  requestId?: string
  retryAt?: string
  publicationState?: 'not_attempted' | 'refused' | 'unknown'
}

export class McpRequestError extends Error {
  readonly details: ToolError
  constructor(details: ToolError) {
    super(details.message)
    this.details = details
  }
}

/** Transport and proxy failures use fixed messages. Typed API refusals carry their original code and guidance. */
export async function timelineJson(url: URL, init: RequestInit, phase: 'identity' | 'request') {
  const unavailable =
    phase === 'identity'
      ? 'Timeline could not verify your identity right now. Check API availability and try again.'
      : 'Timeline could not confirm this request. Check API availability and try again.'
  const response = await fetch(url, init).catch(() => {
    throw new McpRequestError({ code: 'TIMELINE_UNAVAILABLE', message: unavailable, phase })
  })
  const data = await response.json().catch(() => undefined)
  if (response.ok && data !== undefined) return data

  const status = response.status
  const error = data?.error
  const typed = typeof error?.code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(error.code)
  const header = response.headers.get('retry-after')
  const retryMs =
    typeof error?.retryAt === 'string' && Number.isFinite(Date.parse(error.retryAt))
      ? Date.parse(error.retryAt)
      : !header
        ? NaN
        : /^\d{1,9}$/.test(header)
          ? Date.now() + Number(header) * 1000
          : Date.parse(header)
  const rejected = phase === 'identity' && (status === 401 || status === 403)
  const refused = phase === 'request' && status >= 400 && status < 500 && (typed || status === 429)
  throw new McpRequestError({
    code: rejected
      ? 'MCP_IDENTITY_MISMATCH'
      : refused && typed
        ? error.code
        : status === 429
          ? 'RATE_LIMITED'
          : 'TIMELINE_UNAVAILABLE',
    message: rejected
      ? 'Timeline rejected this credential. Check that the selected agent is a member of this workspace and that its dedicated credential is current, then reconnect this host.'
      : refused && typed && typeof error.message === 'string'
        ? error.message.slice(0, 800)
        : status === 429
          ? 'Timeline is rate limiting this connection. Wait until the indicated retry time if present.'
          : unavailable,
    phase,
    httpStatus: status,
    ...(typeof error?.requestId === 'string' &&
      /^[a-zA-Z0-9_-]{1,128}$/.test(error.requestId) && { requestId: error.requestId }),
    ...(Number.isFinite(retryMs) && { retryAt: new Date(retryMs).toISOString() }),
    ...(refused && { publicationState: 'refused' }),
  })
}
