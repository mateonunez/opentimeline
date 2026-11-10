import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { renewTokenFile } from '@opentimeline/events/credential'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { renewalNote } from '../scripts/local-runtime.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `renewal_${randomUUID().replaceAll('-', '')}`,
  admin = new pg.Pool({ connectionString: url }),
  pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` }),
  app = await buildApp(pool)
before(async () => {
  await admin.query(`CREATE SCHEMA ${schema}`)
  await migrate(pool)
})
after(async () => {
  await app.close()
  await pool.end()
  await admin.query(`DROP SCHEMA ${schema} CASCADE`)
  await admin.end()
})
const bearer = (token: string) => ({ authorization: `Bearer ${token}` })
async function call(token: string, path: string, method: 'GET' | 'POST' = 'GET', payload?: object, status = 200) {
  const response = await app.inject({ url: `/v1/${path}`, method, headers: bearer(token), payload })
  assert.equal(response.statusCode, status, response.body)
  return response.json()
}
async function owner() {
  const org = randomUUID(),
    id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO organizations VALUES($1,$2,$3)', [org, org, 'Synthetic renewal'])
  await pool.query("INSERT INTO actors VALUES($1,'Owner','human')", [id])
  await pool.query("INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,'owner')", [org, id])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  return { org, id, token }
}
async function agent(human: Awaited<ReturnType<typeof owner>>, scopes: string[] = ['read', 'respond'], days = 7) {
  const person = await call(
    human.token,
    'people',
    'POST',
    {
      name: 'Synthetic responder',
      kind: 'agent',
      role: 'member',
      agent: { responsibleActorId: human.id, client: 'codex', instance: randomUUID(), environment: 'local' },
    },
    201,
  )
  const issued = await call(human.token, `people/${person.id}/tokens`, 'POST', { label: 'worker', scopes, days }, 201)
  return { id: person.id as string, tokenId: issued.id as string, token: issued.token as string }
}
// Let time pass for a seven-day credential: the same lifetime, with `days` left.
const expireIn = (tokenId: string, days: number) =>
  pool.query(
    `UPDATE tokens SET created_at=now()-(7-$2)*interval '1 day',expires_at=now()+$2*interval '1 day' WHERE id=$1`,
    [tokenId, days],
  )

test('an agent renews its own credential near expiry with the same scopes and lifetime; the old one lapses', async () => {
  const human = await owner(),
    worker = await agent(human)
  const early = await call(worker.token, 'me/credential', 'POST', undefined, 409)
  assert.equal(early.error.code, 'RENEWAL_NOT_DUE', 'A fresh seven-day credential is not due yet')
  await expireIn(worker.tokenId, 2)
  const renewed = await call(worker.token, 'me/credential', 'POST', undefined, 201)
  assert.match(renewed.token, /^tln_[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(renewed.scopes, ['read', 'respond'])
  const days = (Date.parse(renewed.expiresAt) - Date.now()) / 86400000
  assert.ok(days > 6.9 && days <= 7, `Same lifetime as issued, got ${days}`)
  const me = await call(renewed.token, 'me')
  assert.equal(me.actor.id, worker.id)
  assert.deepEqual(me.credential.scopes, ['read', 'respond'])
  const old = (await pool.query('SELECT expires_at,label FROM tokens WHERE id=$1', [worker.tokenId])).rows[0]
  assert.ok(
    old.expires_at.getTime() <= Date.now() + 15 * 60000 + 1000,
    'The replaced credential lapses after the grace',
  )
  const fresh = (await pool.query('SELECT label FROM tokens WHERE id=$1', [renewed.id])).rows[0]
  assert.equal(fresh.label, 'worker')
  assert.equal(
    (
      await pool.query("SELECT count(*)::int AS n FROM audit WHERE action='token.renewed' AND target_id=$1", [
        renewed.id,
      ])
    ).rows[0].n,
    1,
  )
  await call(renewed.token, 'me/credential', 'POST', undefined, 409)
  const again = await call(worker.token, 'me/credential', 'POST', undefined, 409)
  assert.equal(again.error.code, 'RENEWAL_CLOSED', 'a replaced credential cannot mint another one during its grace')
  assert.equal(
    (
      await pool.query(
        "SELECT count(*)::int AS n FROM tokens WHERE actor_id=$1 AND expires_at>now()+interval '1 day'",
        [worker.id],
      )
    ).rows[0].n,
    1,
  )
})

test('people, revoked and expired credentials cannot self-renew', async () => {
  const human = await owner(),
    worker = await agent(human)
  assert.equal((await call(human.token, 'me/credential', 'POST', undefined, 403)).error.code, 'FORBIDDEN')
  await expireIn(worker.tokenId, 1)
  await pool.query('UPDATE tokens SET revoked_at=now() WHERE id=$1', [worker.tokenId])
  await call(worker.token, 'me/credential', 'POST', undefined, 401)
  const other = await agent(human)
  await pool.query("UPDATE tokens SET expires_at=now()-interval '1 minute' WHERE id=$1", [other.tokenId])
  await call(other.token, 'me/credential', 'POST', undefined, 401)
})

test('the token-file helper renews when due, swaps the file privately and keeps the token otherwise', async () => {
  const human = await owner(),
    worker = await agent(human)
  await app.listen({ port: 0, host: '127.0.0.1' })
  const apiUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const directory = await mkdtemp(join(tmpdir(), 'renewal-'))
  try {
    const tokenFile = join(directory, 'token')
    await writeFile(tokenFile, `${worker.token}\n`, { mode: 0o600 })
    const notDue = await renewTokenFile({ apiUrl, tokenFile })
    assert.equal(notDue.renewed, false)
    assert.equal(notDue.token, worker.token)
    await expireIn(worker.tokenId, 3)
    const due = await renewTokenFile({ apiUrl, tokenFile })
    assert.equal(due.renewed, true)
    assert.notEqual(due.token, worker.token)
    assert.equal((await readFile(tokenFile, 'utf8')).trim(), due.token)
    assert.equal((await stat(tokenFile)).mode & 0o777, 0o600)
    const offline = await renewTokenFile({ apiUrl: 'http://127.0.0.1:1', tokenFile })
    assert.equal(offline.renewed, false)
    assert.equal(offline.token, due.token, 'A failed renewal keeps the working token')
    // Two sessions share the file: one started with the old token while the other renewed and saved the new one.
    await writeFile(tokenFile, `${worker.token}\n`, { mode: 0o600 })
    const original = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      if (String(input).endsWith('/v1/me/credential')) await writeFile(tokenFile, `${due.token}\n`, { mode: 0o600 })
      return original(input, init)
    }
    try {
      const late = await renewTokenFile({ apiUrl, tokenFile })
      assert.equal(late.code, 'RENEWAL_CLOSED')
      assert.equal(late.token, due.token, 'the late session picks up the renewed token')
    } finally {
      globalThis.fetch = original
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('status says whether a credential renews itself, when renewal opens, or that it expired', () => {
  const now = Date.parse('2026-11-03T12:00:00Z')
  assert.match(renewalNote('2026-11-07T12:00:00Z', now), /renews automatically/)
  assert.match(renewalNote('2026-11-20T12:00:00Z', now), /renewal opens in 10 days/)
  assert.match(renewalNote('2026-11-02T12:00:00Z', now), /EXPIRED/)
})

test('the server says when renewal opens, so a short credential is not asked to renew too early', async () => {
  const human = await owner(),
    worker = await agent(human)
  await expireIn(worker.tokenId, 5)
  const me = await call(worker.token, 'me', 'GET', undefined, 200)
  const half = (Date.parse(me.credential.expiresAt) - Date.parse(me.credential.renewAfter)) / 86400000
  assert.ok(
    Math.abs(half - 3.5) < 0.01,
    `a seven-day credential opens at half its life (got ${half} days before expiry)`,
  )
  assert.equal((await call(human.token, 'me', 'GET', undefined, 200)).credential.renewAfter, undefined)
  await app.listen({ port: 0, host: '127.0.0.1' }).catch(() => {})
  const apiUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  const directory = await mkdtemp(join(tmpdir(), 'renewal-'))
  try {
    const tokenFile = join(directory, 'token')
    await writeFile(tokenFile, `${worker.token}\n`, { mode: 0o600 })
    // Five days left is inside the generic week but before this credential's window: no refused request.
    assert.deepEqual(await renewTokenFile({ apiUrl, tokenFile }), {
      token: worker.token,
      renewed: false,
      expiresAt: me.credential.expiresAt,
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
  const now = Date.parse('2026-11-04T12:00:00Z')
  assert.match(renewalNote('2026-11-09T12:00:00Z', now, '2026-11-07T12:00:00Z'), /renewal opens in 3 days/)
  assert.match(renewalNote('2026-11-09T12:00:00Z', now, '2026-11-04T00:00:00Z'), /renews automatically/)
})
