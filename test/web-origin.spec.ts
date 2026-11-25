import assert from 'node:assert/strict'
import { test } from 'node:test'
import { sameOrigin } from '../apps/web/lib/origin.ts'

test('browser writes come from WEB_ORIGIN or an exact allowed origin, never a missing one', () => {
  const from = (origin?: string) =>
    new Request('http://127.0.0.1:4430/api/session', { headers: origin ? { origin } : {} })
  const saved = { web: process.env.WEB_ORIGIN, allowed: process.env.WEB_ALLOWED_ORIGINS }
  try {
    delete process.env.WEB_ORIGIN
    process.env.WEB_ALLOWED_ORIGINS = ' https://phone.trycloudflare.com ,'
    assert.equal(sameOrigin(from('http://127.0.0.1:4430')), true)
    assert.equal(sameOrigin(from('https://phone.trycloudflare.com')), true)
    assert.equal(sameOrigin(from('https://other.trycloudflare.com')), false, 'exact origins only')
    assert.equal(sameOrigin(from()), false, 'an empty list entry admits no request without an origin')
    delete process.env.WEB_ALLOWED_ORIGINS
    assert.equal(sameOrigin(from('https://phone.trycloudflare.com')), false)
  } finally {
    for (const [key, value] of [
      ['WEB_ORIGIN', saved.web],
      ['WEB_ALLOWED_ORIGINS', saved.allowed],
    ] as const)
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
  }
})
