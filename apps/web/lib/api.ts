import 'server-only'
import { cookies } from 'next/headers'
import { externalAuth } from './external-auth'
export const sessionCookie = 'timeline_access'
export async function browserAuthorization() {
  const jar = await cookies()
  const shared = externalAuth()?.cookie
  const token = jar.get(sessionCookie)?.value ?? (shared ? jar.get(shared)?.value : undefined)
  return token ? `Bearer ${token}` : undefined
}
export function apiUrl(path: string) {
  return new URL(`/v1/${path}`, process.env.TIMELINE_API_URL ?? 'http://127.0.0.1:4431')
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
export function sameOrigin(request: Request) {
  return request.headers.get('origin') === (process.env.WEB_ORIGIN ?? 'http://127.0.0.1:4430')
}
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
