import { pipeline } from 'node:stream/promises'
import { Id } from '@opentimeline/events'
import type { NextApiRequest, NextApiResponse } from 'next'
import { apiUrl, timelineAuthorization, timelineResponseHeaders } from '@/lib/timeline-request'

const assetId = new RegExp(Id.pattern ?? '(?!)')

export const config = { api: { bodyParser: false, responseLimit: false } }

export default async function asset(request: NextApiRequest, response: NextApiResponse): Promise<void> {
  response.setHeader('Cache-Control', 'no-store')
  response.setHeader('X-Content-Type-Options', 'nosniff')
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.setHeader('Allow', 'GET, HEAD')
    response.status(405).end()
    return
  }
  const authorization = timelineAuthorization((name) => request.cookies[name])
  if (!authorization) return response.status(401).json({ error: { message: 'Sign in to continue.' } })
  const { id } = request.query
  if (typeof id !== 'string' || !assetId.test(id)) {
    response.status(404).end()
    return
  }

  const target = apiUrl(`assets/${id}`)
  target.search = new URL(request.url ?? '/', 'http://localhost').search
  const headers: Record<string, string> = { authorization, 'accept-encoding': 'identity' }
  if (request.headers.range) headers.range = request.headers.range
  const controller = new AbortController()
  const disconnected = () => controller.abort()
  response.once('close', disconnected)
  const timer = setTimeout(disconnected, 30000)
  try {
    const upstream = await fetch(target, {
      method: request.method,
      headers,
      redirect: 'error',
      signal: controller.signal,
    })
    clearTimeout(timer)
    response.status(upstream.status)
    for (const name of timelineResponseHeaders) {
      // Fetch may decode an upstream body, making its encoded length unsuitable for framing.
      if (name === 'content-length' && upstream.headers.has('content-encoding')) continue
      const value = upstream.headers.get(name)
      if (value) response.setHeader(name, value)
    }
    if (request.method === 'HEAD' || !upstream.body) {
      response.end()
      return
    }
    await pipeline(upstream.body, response, { signal: controller.signal })
  } catch {
    if (response.destroyed) return
    if (response.headersSent) {
      response.destroy()
      return
    }
    for (const name of timelineResponseHeaders) response.removeHeader(name)
    return response.status(503).json({ error: { message: 'Timeline is unavailable. Try again shortly.' } })
  } finally {
    clearTimeout(timer)
    response.off('close', disconnected)
  }
}
