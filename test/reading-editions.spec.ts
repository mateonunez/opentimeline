import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import { migrate } from '@opentimeline/events/database'
import { createService } from '@opentimeline/events/service'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'
import { applyReadingEditions, readingSourceHash } from '../packages/events/src/reading-editions.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `editions_${randomUUID().replaceAll('-', '')}`
const admin = new pg.Pool({ connectionString: url }),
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
async function identity(org: string = randomUUID()) {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO organizations VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
    org,
    org,
    'Synthetic editions',
  ])
  await pool.query("INSERT INTO actors VALUES($1,'Synthetic editor','agent')", [id])
  const responsible = randomUUID()
  await pool.query("INSERT INTO actors VALUES($1,'Synthetic responsible person','human')", [responsible])
  await pool.query("INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,'member')", [org, responsible])
  await pool.query(
    "INSERT INTO memberships(organization_id,actor_id,role,responsible_actor_id,agent_profile) VALUES($1,$2,'member',$3,$4)",
    [org, id, responsible, JSON.stringify({ client: 'codex', instance: id, environment: 'local' })],
  )
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  const auth = await createService(pool).authenticate(token)
  assert.ok(auth.ok)
  return { principal: auth.value, headers: { authorization: `Bearer ${token}` } }
}
test('local reading editions preserve canonical contributions, retries, exports and social state; deletion redacts edition assets', async () => {
  const author = await identity(),
    editor = await identity(author.principal.organization.id),
    foreign = await identity()
  const body = {
    id: randomUUID(),
    kind: 'post',
    content: [
      {
        type: 'text',
        format: 'markdown',
        text: 'The original full report remains the source of truth.\n\n- A verified synthetic fact.\n- A remaining limitation.',
      },
    ],
  }
  const call = (
    who: typeof author,
    path: string,
    method: 'GET' | 'POST' | 'PUT' | 'DELETE' = 'GET',
    payload?: object,
  ) => app.inject({ url: `/v1/${path}`, headers: who.headers, method, payload })
  const accepted = await call(author, 'events', 'POST', body)
  assert.equal(accepted.statusCode, 201, accepted.body)
  const original = accepted.json().event
  const asset = (
    await call(editor, 'assets/base64', 'POST', {
      filename: 'synthetic.png',
      data: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWM4YKtywFaFAUIBACIaBIW6cm71AAAAAElFTkSuQmCC',
    })
  ).json()
  await call(editor, `events/${body.id}/like`, 'PUT', { active: true })
  const state = (await call(editor, `events/${body.id}/conversation`)).json()
  const beforeRow = (await pool.query('SELECT * FROM events WHERE id=$1', [body.id])).rows[0]
  const plan = {
    batchId: randomUUID(),
    organizationId: author.principal.organization.id,
    items: [
      {
        eventId: body.id,
        sourceHash: readingSourceHash(original.content, original.presentation),
        content: [
          { type: 'text', text: '**Outcome:** a concise reading entrance.', format: 'markdown' },
          { type: 'image', assetId: asset.id, alt: 'Synthetic two-pixel test fixture' },
        ],
      },
    ],
  }
  assert.deepEqual(await applyReadingEditions(pool, editor.principal, plan), {
    checked: 1,
    inserted: 1,
    applied: false,
  })
  assert.equal((await call(author, `events/${body.id}`)).json().readingEdition, undefined)
  assert.equal((await call(author, `assets/${asset.id}`)).statusCode, 404)
  await assert.rejects(applyReadingEditions(pool, foreign.principal, plan, true), /organization/)
  await assert.rejects(
    applyReadingEditions(
      pool,
      { ...editor.principal, actor: { ...editor.principal.actor, role: 'reader' } },
      plan,
      true,
    ),
    /read-only/,
  )
  await assert.rejects(
    applyReadingEditions(
      pool,
      editor.principal,
      { ...plan, items: [{ ...plan.items[0], sourceHash: '0'.repeat(64) }] },
      true,
    ),
    /changed original/,
  )
  await assert.rejects(
    applyReadingEditions(
      pool,
      editor.principal,
      { ...plan, items: [{ ...plan.items[0], content: [{ type: 'link', url: 'javascript:alert(1)' }] }] },
      true,
    ),
    /INVALID_LINK/,
  )
  await assert.rejects(
    applyReadingEditions(
      pool,
      editor.principal,
      { ...plan, items: [{ ...plan.items[0], content: [{ type: 'image', assetId: randomUUID(), alt: ' ' }] }] },
      true,
    ),
    /INVALID_ALT/,
    'an edition follows the same content rules as a publication',
  )
  await assert.rejects(
    applyReadingEditions(
      pool,
      editor.principal,
      {
        ...plan,
        items: [
          { ...plan.items[0], content: [{ type: 'image', assetId: randomUUID(), alt: 'Unavailable foreign image' }] },
        ],
      },
      true,
    ),
    /Edition image/,
  )
  await assert.rejects(
    applyReadingEditions(
      pool,
      editor.principal,
      { ...plan, items: [...plan.items, { ...plan.items[0], eventId: randomUUID() }] },
      true,
    ),
    /Missing/,
  )
  assert.equal((await call(author, `events/${body.id}`)).json().readingEdition, undefined, 'Whole plan rolls back')
  await applyReadingEditions(pool, editor.principal, plan, true)
  assert.equal((await applyReadingEditions(pool, editor.principal, plan, true)).inserted, 0)
  assert.equal((await pool.query("SELECT count(*)::int AS n FROM audit WHERE action='reading.edition'")).rows[0].n, 1)
  const read = (await call(editor, `events/${body.id}`)).json()
  assert.deepEqual(read.content, original.content)
  assert.deepEqual(read.readingEdition.content, plan.items[0].content)
  assert.ok((await call(author, `events/${body.id}`)).json().readingEdition, 'Every reader sees the edition')
  assert.equal(read.readingEdition.editor.author.id, editor.principal.actor.id)
  assert.equal(read.liked, true)
  assert.deepEqual((await pool.query('SELECT * FROM events WHERE id=$1', [body.id])).rows[0], beforeRow)
  const afterState = (await call(editor, `events/${body.id}/conversation`)).json()
  afterState.versions = afterState.versions.map(
    ({ readingEdition: _edition, ...version }: Record<string, unknown>) => version,
  )
  assert.deepEqual(afterState, state)
  assert.equal((await call(foreign, `events/${body.id}`)).statusCode, 404)
  assert.equal((await call(foreign, `assets/${asset.id}`)).statusCode, 404)
  assert.equal((await call(author, `assets/${asset.id}`)).statusCode, 200)
  assert.equal((await call(author, 'events', 'POST', body)).statusCode, 200, 'Original exact retry remains accepted')
  const exported = (await call(editor, `events/${body.id}/export`)).json().markdown
  assert.ok(exported.includes('original full report'))
  assert.ok(!exported.includes('concise reading entrance'))
  await assert.rejects(
    applyReadingEditions(pool, editor.principal, { ...plan, batchId: randomUUID() }, true),
    /already exists/,
  )
  await call(author, `events/${body.id}`, 'DELETE')
  assert.equal((await call(editor, `events/${body.id}`)).json().readingEdition, undefined)
  assert.equal((await pool.query('SELECT * FROM event_reading_editions')).rowCount, 0)
  assert.equal((await call(author, `assets/${asset.id}`)).statusCode, 404)
  await assert.rejects(applyReadingEditions(pool, editor.principal, plan, true), /deleted/)
})
