import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ClientApiError, clientApi } from '../apps/web/lib/client-api.ts'

test('client failures are actionable and never silently retry an uncertain publication', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError('Failed to fetch')
  })
  await assert.rejects(clientApi('events', 'POST', { id: 'same-intent' }), /Check your connection/)
  assert.equal(fetch.mock.callCount(), 1)
  fetch.mock.mockImplementation(async () => new Response('<html>Unavailable</html>', { status: 502 }))
  await assert.rejects(clientApi('events'), /could not complete this request/)
  fetch.mock.mockImplementation(async () =>
    Response.json({ error: { message: 'Describe every image.' } }, { status: 400 }),
  )
  await assert.rejects(clientApi('events'), /Describe every image/)
  fetch.mock.mockImplementation(async () => Response.json({ id: 'accepted' }))
  assert.deepEqual(await clientApi('events'), { id: 'accepted' })
})

test('feed session failures preserve stable error codes for a local restart action', async (t) => {
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ error: { code: 'FEED_SESSION_EXPIRED', message: 'Refresh For you.' } }, { status: 410 }),
  )
  await assert.rejects(
    clientApi('feed?session=old'),
    (e) => e instanceof ClientApiError && e.status === 410 && e.code === 'FEED_SESSION_EXPIRED',
  )
})

test('identical reads that start together share one request, and each caller gets its own copy', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ items: [1] }))
  const [a, b] = await Promise.all([
    clientApi<{ items: number[] }>('attention'),
    clientApi<{ items: number[] }>('attention'),
  ])
  assert.equal(fetch.mock.callCount(), 1)
  a.items.push(2)
  assert.deepEqual(b.items, [1])
  await clientApi('attention')
  assert.equal(fetch.mock.callCount(), 2, 'a later read asks again')
  await Promise.all([clientApi('events', 'POST', { id: 'x' }), clientApi('events', 'POST', { id: 'x' })])
  assert.equal(fetch.mock.callCount(), 4, 'writes are never shared')
})

test('a signaled contribution read does not wait for or reuse a pre-deletion refresh', async (t) => {
  let finishRefresh!: (response: Response) => void
  const pending = new Promise<Response>((resolve) => {
    finishRefresh = resolve
  })
  const fetch = t.mock.method(globalThis, 'fetch', () => pending)
  const path = 'events/stale-reply'
  const refresh = clientApi(path)
  fetch.mock.mockImplementation(async () => Response.json({ deleted: true }))

  try {
    const copy = clientApi(path, 'GET', undefined, AbortSignal.timeout(100))
    assert.equal(fetch.mock.callCount(), 2)
    assert.deepEqual(await copy, { deleted: true })
  } finally {
    finishRefresh(Response.json({ deleted: false }))
    await refresh
  }
})
