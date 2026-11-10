export class ClientApiError extends Error {
  readonly status: number
  readonly code?: string
  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ClientApiError'
    this.status = status
    this.code = code
  }
}
const inflight = new Map<string, Promise<unknown>>()
export function clientApi<T>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<T> {
  // The bell, Needs you and the page often read the same thing at once: one request, a private copy each.
  if (method !== 'GET' || body !== undefined || signal) return request<T>(path, method, body, signal)
  let pending = inflight.get(path)
  if (!pending) {
    pending = request(path, method).finally(() => inflight.delete(path))
    inflight.set(path, pending)
  }
  return pending.then((data) => structuredClone(data) as T)
}
async function request<T>(path: string, method: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let response: Response
  try {
    response = await fetch(`/api/timeline/${path}`, {
      method,
      headers: body instanceof FormData ? {} : body ? { 'content-type': 'application/json' } : {},
      body: body instanceof FormData ? body : body ? JSON.stringify(body) : undefined,
      signal: signal ?? AbortSignal.timeout(35000),
    })
  } catch {
    throw new Error('Could not reach Timeline. Check your connection and try again.')
  }
  let data: T & { error?: { message?: string; code?: string } }
  try {
    data = await response.json()
  } catch {
    throw new Error('Timeline could not complete this request. Try again.')
  }
  if (!response.ok)
    throw new ClientApiError(
      data.error?.message ?? 'The request could not be completed.',
      response.status,
      data.error?.code,
    )
  return data
}
