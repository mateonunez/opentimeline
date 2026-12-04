import 'server-only'
import { cookies } from 'next/headers'
import { apiUrl, timelineAuthorization } from './timeline-request'

export { apiUrl, sessionCookie } from './timeline-request'
export async function browserAuthorization() {
  const jar = await cookies()
  return timelineAuthorization((name) => jar.get(name)?.value)
}
export async function serverApi(path: string, method = 'GET', body?: unknown) {
  const authorization = await browserAuthorization()
  return fetch(apiUrl(path), {
    method,
    headers: { ...(authorization ? { authorization } : {}), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    signal: AbortSignal.timeout(10000),
    redirect: 'error',
  })
}
export { sameOrigin } from './origin'
export async function boundedBody(request: Request, limit: number) {
  const reader = request.body?.getReader()
  if (!reader) return new Uint8Array()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > limit) {
        await reader.cancel()
        throw new Error('BODY_LIMIT')
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.length
  }
  return body
}
/** Streams an upload onward while refusing it as soon as it exceeds the limit, without buffering it. */
export function meteredBody(request: Request, limit: number) {
  let size = 0
  return request.body?.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        size += chunk.length
        if (size > limit) controller.error(new Error('BODY_LIMIT'))
        else controller.enqueue(chunk)
      },
    }),
  )
}
