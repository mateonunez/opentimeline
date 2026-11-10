import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const web = new URL(process.argv[2] ?? 'http://127.0.0.1:4430')
const api = new URL(process.argv[3] ?? process.env.TIMELINE_API_URL ?? 'http://127.0.0.1:4431')
for (const url of [web, api])
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname), 'Smoke checks only target loopback.')
const token = (
  await readFile(
    process.env.TIMELINE_TOKEN_FILE ?? `.local/${process.env.TIMELINE_ORG_SLUG ?? 'opentimeline'}-owner.token`,
    'utf8',
  )
).trim()
const bearer = { authorization: `Bearer ${token}` }
const denied = await fetch(new URL('/v1/events', api))
assert.equal(denied.status, 401)
const csrf = await fetch(new URL('/api/session', web), {
  method: 'POST',
  headers: { origin: 'https://untrusted.invalid', 'content-type': 'application/json' },
  body: '{}',
})
assert.equal(csrf.status, 403)
const login = await fetch(new URL('/api/session', web), {
  method: 'POST',
  headers: { origin: web.origin, 'content-type': 'application/json' },
  body: JSON.stringify({ token }),
})
assert.equal(login.status, 200)
const setCookie = login.headers.get('set-cookie')
assert.ok(setCookie)
assert.match(setCookie, /HttpOnly/i)
assert.match(setCookie, /SameSite=strict/i)
const cookie = setCookie.split(';')[0]
const page = await fetch(web, { headers: { cookie } })
assert.equal(page.status, 200)
const html = await page.text()
assert.match(html, /live-app/)
assert.ok(
  !html.includes('aria-label="Dismiss status"'),
  'A fresh page must not render a feedback toast before an action.',
)
assert.ok(!html.includes(token), 'The bearer must not enter SSR HTML.')
const feed = await (await fetch(new URL('/v1/events', api), { headers: bearer })).json()
if (feed.items[0])
  assert.ok(html.includes(`data-event-id="${feed.items[0].id}"`), 'The initial event must be server rendered.')
const image = feed.items.flatMap((event) => event.content).find((block) => block.type === 'image')
if (image) {
  const response = await fetch(new URL(`/api/timeline/assets/${image.assetId}`, web), { headers: { cookie } })
  assert.equal(response.status, 200)
  assert.match(response.headers.get('content-type'), /image\/webp/)
  assert.ok((await response.arrayBuffer()).byteLength > 0)
}
const deniedWrite = await fetch(new URL('/api/timeline/events', web), {
  method: 'POST',
  headers: { cookie, origin: 'https://untrusted.invalid', 'content-type': 'application/json' },
  body: '{}',
})
assert.equal(deniedWrite.status, 403)
const me = await fetch(new URL('/api/timeline/me', web), { headers: { cookie } })
assert.equal(me.status, 200)
const logout = await fetch(new URL('/api/session', web), { method: 'DELETE', headers: { cookie, origin: web.origin } })
assert.equal(logout.status, 200)
console.log(
  'PASS: authenticated SSR, private media, secret exclusion, session flags, CSRF rejection and API authorization.',
)
