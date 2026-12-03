import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { after, before, test } from 'node:test'
import type { Publish, Role } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import { pruneUnusedAskContexts } from '@opentimeline/events/service'
import pg from 'pg'
import { buildApp } from '../apps/api/src/app.ts'

const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
assert.ok(url && ['localhost', '127.0.0.1', '[::1]'].includes(new URL(url).hostname))
const schema = `reading_${randomUUID().replaceAll('-', '')}`,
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
async function identity(org = randomUUID(), role: Role = 'owner') {
  const id = randomUUID(),
    token = `tln_${randomBytes(32).toString('base64url')}`
  await pool.query('INSERT INTO organizations(id,slug,name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING', [
    org,
    org,
    'Synthetic reading test',
  ])
  await pool.query("INSERT INTO actors VALUES($1,'Synthetic person','human')", [id])
  await pool.query('INSERT INTO memberships(organization_id,actor_id,role) VALUES($1,$2,$3)', [org, id, role])
  await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
    randomUUID(),
    org,
    id,
    createHash('sha256').update(token).digest('hex'),
  ])
  return { org, id, headers: { authorization: `Bearer ${token}` } }
}
type Identity = Awaited<ReturnType<typeof identity>>
async function call(
  who: Identity,
  path: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' = 'GET',
  payload?: object,
  status = 200,
) {
  const r = await app.inject({ url: `/v1/${path}`, headers: who.headers, method, payload })
  assert.equal(r.statusCode, status, r.body)
  return r.json()
}
async function publish(who: Identity, text: string, extra: Partial<Publish> = {}) {
  return (
    await call(
      who,
      'events',
      'POST',
      { id: randomUUID(), kind: 'post', content: [{ type: 'text', format: 'markdown', text }], ...extra },
      201,
    )
  ).event
}
async function responder(owner: Identity) {
  const a = await call(
    owner,
    'people',
    'POST',
    {
      name: 'Builder · synthetic',
      kind: 'agent',
      role: 'member',
      agent: { responsibleActorId: owner.id, client: 'fixture', instance: 'builder-reading', environment: 'local' },
    },
    201,
  )
  const { token } = await call(owner, `people/${a.id}/tokens`, 'POST', {}, 201)
  await call(owner, `people/${a.id}/ask`, 'PUT', { active: true })
  return { org: owner.org, id: a.id, headers: { authorization: `Bearer ${token}` } }
}

test('search finds exact replies/evidence with filters, pagination and live privacy checks', async () => {
  const owner = await identity(),
    writer = await identity(owner.org),
    reader = await identity(owner.org, 'reader'),
    other = await identity()
  const root = await publish(writer, 'Release overview with captured evidence'),
    reply = await publish(writer, 'The billingneedle evidence is in this reply.', {
      kind: 'reply',
      parentId: root.id,
      topics: ['Billing'],
    })
  const old = await publish(writer, 'billingneedle old finding')
  const corrected = await publish(writer, 'billingneedle corrected finding', {
    supersedesId: old.id,
    correctionReason: 'Correct the synthetic cohort',
  })
  await publish(other, 'billingneedle foreign')
  const page = await call(reader, 'search?q=billingneedle&limit=1')
  assert.equal(page.items[0].id, corrected.id)
  const next = await call(reader, `search?q=billingneedle&limit=1&cursor=${page.nextCursor}`)
  assert.equal(next.items[0].id, reply.id)
  assert.equal(next.nextCursor, null)
  const filtered = await call(reader, `search?q=billingneedle&authorId=${writer.id}&kind=reply&topic=billing`)
  assert.deepEqual(
    filtered.items.map((e: { id: string }) => e.id),
    [reply.id],
  )
  await call(reader, 'preferences', 'PUT', {
    notifications: 'participating',
    mutedActors: [],
    mutedTopics: ['Billing'],
  })
  assert.equal((await call(reader, 'search?q=billingneedle&kind=reply')).items.length, 0)
  await call(writer, `events/${corrected.id}`, 'DELETE')
  assert.equal((await call(owner, 'search?q=billingneedle')).items.length, 1)
  await call(owner, 'search?q=%20', 'GET', undefined, 400)
  await call(owner, 'search?q=test&cursor=9999999999999999999', 'GET', undefined, 400)
})

test('file retrieval includes images in replies and documents without words, retaining scope, privacy and cursor filters', async () => {
  const owner = await identity(),
    writer = await identity(owner.org),
    reader = await identity(owner.org, 'reader'),
    foreign = await identity()
  const image = async (who: Identity) =>
    call(
      who,
      'assets/base64',
      'POST',
      {
        filename: 'atlas.png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWM4YKtywFaFAUIBACIaBIW6cm71AAAAAElFTkSuQmCC',
      },
      201,
    )
  const picture = await image(owner),
    foreignPicture = await image(foreign)
  const root = await publish(owner, 'An unrelated session introduction')
  const illustrated = await publish(owner, 'atlasgallery generated sheets', {
    kind: 'reply',
    parentId: root.id,
    content: [
      { type: 'text', text: 'atlasgallery generated sheets' },
      { type: 'image', assetId: picture.id, alt: 'Review sheets of atlases 1 to 5' },
    ],
  })
  const artifact = await call(
    writer,
    'assets/artifact/base64',
    'POST',
    { filename: 'atlas.md', data: Buffer.from('# atlasgallery handoff').toString('base64') },
    201,
  )
  const document = await publish(writer, 'atlasgallery handoff', {
    content: [{ type: 'artifact', assetId: artifact.id, title: 'Atlas handoff', description: 'Generated map notes.' }],
  })
  await publish(writer, 'atlasgallery text-only status')
  await publish(foreign, 'atlasgallery foreign sheets', {
    content: [{ type: 'image', assetId: foreignPicture.id, alt: 'atlasgallery foreign sheets' }],
  })
  await call(owner, 'spaces', 'POST', { name: 'Vault', slug: 'vault', visibility: 'private' }, 201)
  await publish(owner, 'atlasgallery private sheets', {
    space: 'vault',
    content: [{ type: 'image', assetId: picture.id, alt: 'atlasgallery private sheets' }],
  })
  assert.deepEqual(
    (await call(reader, 'search?media=files&order=newest')).items.map((e: { id: string }) => e.id),
    [document.id, illustrated.id],
  )
  assert.deepEqual(
    (await call(reader, 'search?q=atlasgallery&media=image')).items.map((e: { id: string }) => e.id),
    [illustrated.id],
  )
  assert.deepEqual(
    (await call(reader, 'search?media=artifact')).items.map((e: { id: string }) => e.id),
    [document.id],
  )
  assert.equal((await call(reader, 'search?media=video')).items.length, 0)
  const ordinary = await call(reader, 'search?q=atlasgallery&order=relevance&limit=1')
  const legacyFingerprint = createHash('sha256')
    .update(JSON.stringify([reader.org, reader.id, 'atlasgallery', 'relevance', false, '', '', '', '', '', '', null]))
    .digest('hex')
    .slice(0, 16)
  assert.equal(
    ordinary.nextCursor.split(':')[3],
    legacyFingerprint,
    'unfiltered cursors retain their existing fingerprint',
  )
  const page = await call(reader, 'search?media=files&order=relevance&limit=1')
  assert.ok(page.nextCursor)
  const next = await call(reader, `search?media=files&order=relevance&limit=1&cursor=${page.nextCursor}`)
  assert.equal(next.items[0].id, illustrated.id)
  await call(reader, `search?media=image&order=relevance&limit=1&cursor=${page.nextCursor}`, 'GET', undefined, 400)
  await call(reader, 'search?media=html', 'GET', undefined, 400)
  await call(reader, 'preferences', 'PUT', { notifications: 'none', mutedActors: [owner.id], mutedTopics: [] })
  assert.deepEqual(
    (await call(reader, 'search?media=files')).items.map((e: { id: string }) => e.id),
    [document.id],
  )
})

test('catch-up freezes a grouped window and advances only an explicit personal checkpoint', async () => {
  const owner = await identity(),
    writer = await identity(owner.org),
    reader = await identity(owner.org, 'member'),
    other = await identity()
  const first = await publish(writer, 'First finding in a separate conversation'),
    root = await publish(writer, 'Second finding in a separate conversation')
  const reply = await publish(writer, 'Actual latest change', { kind: 'reply', parentId: root.id })
  await publish(reader, 'Own activity is excluded')
  const page = await call(reader, 'catch-up?limit=1')
  assert.equal(page.catchUp.since, '0')
  assert.equal(page.catchUp.checkpointAt, null)
  assert.equal(page.items[0].id, reply.id)
  const later = await publish(writer, 'Arrived after the snapshot', { kind: 'reply', parentId: first.id })
  const next = await call(
    reader,
    `catch-up?limit=1&since=${page.catchUp.since}&snapshot=${page.catchUp.snapshot}&cursor=${page.nextCursor}`,
  )
  assert.deepEqual(
    next.items.map((e: { id: string }) => e.id),
    [first.id],
  )
  assert.equal(next.nextCursor, null)
  assert.equal(
    (await pool.query('SELECT count(*)::int n FROM reading_checkpoints WHERE organization_id=$1', [reader.org])).rows[0]
      .n,
    0,
  )
  const stateBefore = await call(reader, `events/${root.id}/conversation`)
  await call(reader, 'catch-up/checkpoint', 'PUT', { through: page.catchUp.snapshot })
  assert.deepEqual(await call(reader, `events/${root.id}/conversation`), stateBefore)
  const fresh = await call(reader, 'catch-up')
  assert.deepEqual(
    fresh.items.map((e: { id: string }) => e.id),
    [later.id],
  )
  const saved = await call(reader, 'catch-up/checkpoint', 'PUT', { through: later.sequence })
  assert.equal((await call(reader, 'catch-up/checkpoint', 'PUT', { through: first.sequence })).sequence, saved.sequence)
  assert.equal((await call(reader, 'catch-up')).items.length, 0)
  assert.equal((await call(other, 'catch-up')).items.length, 0)
  await call(reader, 'catch-up?cursor=1', 'GET', undefined, 400)
  await call(reader, 'catch-up/checkpoint', 'PUT', { through: '9223372036854775807' }, 400)
})

test('answer context is bounded, lease scoped, exact on retry and redacted on source deletion', async () => {
  const owner = await identity(),
    agent = await responder(owner),
    other = await identity(),
    secondAgent = await responder(owner)
  const root = await publish(owner, 'Captured synthetic evidence: 7 players. https://example.com/source')
  const question = await publish(owner, 'What was the sample?', {
    kind: 'reply',
    parentId: root.id,
    ask: { targetActorId: agent.id },
  })
  const { delivery } = await call(agent, 'asks/claim', 'POST', {})
  await publish(owner, 'LATER_SECRET_NOT_IN_CONTEXT', { kind: 'reply', parentId: root.id })
  await call(owner, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease }, 404)
  await call(secondAgent, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease }, 404)
  const capture = await call(agent, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease })
  assert.equal(capture.receipt.cutoff, question.sequence)
  assert.equal(capture.receipt.sha256, createHash('sha256').update(capture.markdown).digest('hex'))
  assert.ok(capture.markdown.includes('7 players'))
  assert.ok(!capture.markdown.includes('LATER_SECRET_NOT_IN_CONTEXT'))
  assert.equal(
    (await call(agent, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease })).receipt.id,
    capture.receipt.id,
  )
  const payload = {
    lease: delivery.lease,
    text: 'The captured sample was 7 players.',
    contextReceiptId: capture.receipt.id,
  }
  await call(agent, `asks/${delivery.id}/answer`, 'POST', { ...payload, contextReceiptId: randomUUID() }, 409)
  const answer = await call(agent, `asks/${delivery.id}/answer`, 'POST', payload)
  assert.equal(answer.event.answerContextId, capture.receipt.id)
  assert.equal((await call(agent, `asks/${delivery.id}/answer`, 'POST', payload)).event.id, answer.event.id)
  assert.equal((await call(owner, `events/${answer.event.id}/answer-context`)).receipt.markdown, capture.markdown)
  await call(other, `events/${answer.event.id}/answer-context`, 'GET', undefined, 404)
  await call(owner, `events/${root.id}`, 'DELETE')
  const redacted = (await call(owner, `events/${answer.event.id}/answer-context`)).receipt
  assert.equal(redacted.redacted, true)
  assert.equal(redacted.markdown, null)
  assert.equal(redacted.sha256, capture.receipt.sha256)
  assert.equal(
    (await pool.query('SELECT markdown FROM ask_context_receipts WHERE id=$1', [capture.receipt.id])).rows[0].markdown,
    null,
  )
})

test('role-aware pilot permits discovery but denies reader publication, Ask and administration', async () => {
  const owner = await identity(),
    member = await identity(owner.org, 'member'),
    reader = await identity(owner.org, 'reader'),
    agent = await responder(owner)
  const root = await publish(member, 'A synthetic pilot finding')
  assert.equal((await call(reader, 'search?q=pilot')).items[0].id, root.id)
  await call(
    reader,
    'events',
    'POST',
    {
      id: randomUUID(),
      kind: 'reply',
      parentId: root.id,
      ask: { targetActorId: agent.id },
      content: [{ type: 'text', text: 'Reader cannot invoke an agent.' }],
    },
    403,
  )
  await call(member, `people/${reader.id}/role`, 'PATCH', { role: 'admin' }, 403)
  await call(
    member,
    `people/${agent.id}/identity`,
    'PATCH',
    { agent: { responsibleActorId: member.id, client: 'fixture', instance: 'builder-reading', environment: 'local' } },
    403,
  )
})

test('a long story is captured within budget, saying what was left out; cancelled leases create nothing', async () => {
  const owner = await identity(),
    agent = await responder(owner),
    root = await publish(owner, 'Bounded synthetic context')
  await pool.query(
    `INSERT INTO events(organization_id,id,actor_id,kind,parent_id,conversation_id,content,request_hash)
    SELECT $1,gen_random_uuid(),$2,'reply',$3,$3,'[{"type":"text","text":"Earlier synthetic source"}]',gen_random_uuid()::text FROM generate_series(1,49)`,
    [owner.org, owner.id, root.id],
  )
  await publish(owner, 'What can fit?', { kind: 'reply', parentId: root.id, ask: { targetActorId: agent.id } })
  const { delivery } = await call(agent, 'asks/claim', 'POST', {})
  const bounded = await call(agent, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease })
  assert.equal(bounded.receipt.eventIds.length, 50)
  assert.ok(bounded.receipt.eventIds.includes(root.id) && bounded.receipt.eventIds.includes(bounded.question.id))
  assert.match(bounded.markdown, /^# Bounded capture/)
  assert.match(
    bounded.markdown,
    /This story has 51 contributions up to the question\. This capture includes 50 of them/,
  )
  assert.match(bounded.markdown, /1 earlier contributions \(sequences \d+ to \d+\) are omitted, not summarized/)
  await call(owner, `asks/${delivery.id}`, 'DELETE')
  const cancelled = await call(agent, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease }, 409)
  assert.equal(cancelled.error.code, 'ASK_LEASE_LOST')
})

test('legacy tombstone writes erase stored context through the database retention trigger', async () => {
  const owner = await identity(),
    agent = await responder(owner),
    root = await publish(owner, 'Private synthetic source to erase')
  await publish(owner, 'Explain the source', { kind: 'reply', parentId: root.id, ask: { targetActorId: agent.id } })
  const { delivery } = await call(agent, 'asks/claim', 'POST', {})
  const capture = await call(agent, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease })
  await pool.query('UPDATE events SET deleted_at=now() WHERE organization_id=$1 AND id=$2', [owner.org, root.id])
  assert.equal(
    (await pool.query('SELECT markdown FROM ask_context_receipts WHERE id=$1', [capture.receipt.id])).rows[0].markdown,
    null,
  )
})

test('publication sequencing waits within its organization while another organization can publish', async () => {
  const owner = await identity(),
    other = await identity(),
    held = await pool.connect()
  try {
    await held.query('BEGIN')
    await held.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`publication:${owner.org}`])
    const pending = app.inject({
      method: 'POST',
      url: '/v1/events',
      headers: owner.headers,
      payload: { id: randomUUID(), kind: 'post', content: [{ type: 'text', text: 'Queued synthetic publication' }] },
    })
    let resolved = false
    const completion = pending.then((r) => {
      resolved = true
      return r
    })
    await publish(other, 'Another organization remains independent')
    assert.equal(resolved, false)
    await held.query('COMMIT')
    assert.equal((await completion).statusCode, 201)
  } finally {
    await held.query('ROLLBACK')
    held.release()
  }
})

test('maintenance prunes expired unused captures while retaining the accepted answer receipt', async () => {
  const owner = await identity(),
    agent = await responder(owner),
    root = await publish(owner, 'Synthetic retention fixture')
  const ids: string[] = []
  for (const accepted of [true, false]) {
    await publish(owner, 'Which source was provided?', {
      kind: 'reply',
      parentId: root.id,
      ask: { targetActorId: agent.id },
    })
    const { delivery } = await call(agent, 'asks/claim', 'POST', {})
    const capture = await call(agent, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease })
    ids.push(capture.receipt.id)
    if (accepted)
      await call(agent, `asks/${delivery.id}/answer`, 'POST', {
        lease: delivery.lease,
        text: 'Synthetic accepted answer',
        contextReceiptId: capture.receipt.id,
      })
  }
  await pool.query("UPDATE ask_context_receipts SET created_at=now()-interval '25 hours' WHERE organization_id=$1", [
    owner.org,
  ])
  await pool.query("UPDATE ask_requests SET expires_at=now()-interval '25 hours' WHERE organization_id=$1", [owner.org])
  const result = await pruneUnusedAskContexts(pool)
  assert.equal(result.ok, true)
  assert.equal(
    (await pool.query('SELECT id FROM ask_context_receipts WHERE organization_id=$1', [owner.org])).rows[0].id,
    ids[0],
  )
  assert.equal(
    (await pool.query('SELECT id FROM ask_context_receipts WHERE organization_id=$1', [owner.org])).rowCount,
    1,
  )
})

test('relevance finds an old title before a new body match, preserves exact keyset pages and returns safe excerpts', async () => {
  const owner = await identity(),
    reader = await identity(owner.org, 'reader'),
    other = await identity()
  const strong = await publish(owner, 'The root cause is in the renderer.', {
    presentation: { title: 'Aurora billing failure' },
  })
  const weak = await publish(
    owner,
    `${'Unrelated context. '.repeat(80)}Aurora billing failed <script>alert(1)</script>.`,
  )
  await publish(other, 'Aurora billing failure', { presentation: { title: 'Aurora billing failure' } })
  const query = 'q=aurora+billing&order=relevance&limit=1'
  const page = await call(reader, `search?${query}`)
  assert.equal(page.items[0].id, strong.id)
  assert.equal(page.search.order, 'relevance')
  assert.match(page.nextCursor, /^r2:/)
  const next = await call(reader, `search?${query}&cursor=${encodeURIComponent(page.nextCursor)}`)
  assert.equal(next.items[0].id, weak.id)
  assert.equal(next.nextCursor, null)
  assert.ok(next.search.excerpts[weak.id].includes('Aurora billing'))
  assert.ok(!next.search.excerpts[weak.id].includes('<script>'))
  assert.equal((await call(reader, 'search?q=aurora+billing&order=newest')).items[0].id, weak.id)
  for (const changed of ['q=renderer', 'q=aurora+billing&kind=reply'])
    await call(reader, `search?${changed}&order=relevance&cursor=${page.nextCursor}`, 'GET', undefined, 400)
  for (const cursor of [
    'bad',
    'r1:1:1:aaaaaaaaaaaaaaaa',
    'r2:99999999:1:aaaaaaaaaaaaaaaa:0:all',
    'r2:1:1:aaaaaaaaaaaaaaaa:0:some',
  ])
    await call(reader, `search?${query}&cursor=${cursor}`, 'GET', undefined, 400)
  assert.equal((await call(reader, 'search?q=%22aurora+billing%22')).items.length, 2)
  assert.equal((await call(reader, 'search?q=aurora+-renderer')).items[0].id, weak.id)
  assert.equal((await call(reader, 'search?q=renderer+OR+aurora')).items.length, 2)
  await call(owner, `events/${weak.id}`, 'DELETE')
  assert.equal((await call(reader, `search?${query}&cursor=${page.nextCursor}`)).items.length, 0)
})

test('conversation search finds exact nested evidence without mixing stories or advancing saved state', async () => {
  const owner = await identity(),
    writer = await identity(owner.org),
    reader = await identity(owner.org, 'reader'),
    other = await identity()
  const root = await publish(owner, 'Storyneedle original evidence', { presentation: { title: 'Original story' } })
  const reply = await publish(writer, 'Storyneedle answer with the exact evidence.', {
    kind: 'reply',
    parentId: root.id,
  })
  const nested = await publish(writer, 'Storyneedle nested clarification.', { kind: 'reply', parentId: reply.id })
  const unrelated = await publish(owner, 'Storyneedle unrelated story with identical terms.')
  const corrected = await publish(owner, 'Storyneedle corrected evidence.', {
    supersedesId: root.id,
    correctionReason: 'The measured window changed.',
    presentation: { title: 'Corrected story' },
  })
  await publish(other, 'Storyneedle foreign story.')
  const before = await call(reader, `events/${root.id}/conversation`)
  const query = `q=storyneedle&conversationId=${root.id}&order=relevance&limit=1`
  const first = await call(reader, `search?${query}`)
  assert.deepEqual(first.search.conversation, { id: root.id, rootId: corrected.id, title: 'Corrected story' })
  const seen = [...first.items]
  let cursor = first.nextCursor
  while (cursor) {
    const page = await call(reader, `search?${query}&cursor=${encodeURIComponent(cursor)}`)
    seen.push(...page.items)
    cursor = page.nextCursor
  }
  assert.deepEqual(new Set(seen.map((e: { id: string }) => e.id)), new Set([corrected.id, reply.id, nested.id]))
  assert.ok(!seen.some((e: { id: string }) => e.id === unrelated.id || e.id === root.id))
  assert.deepEqual(await call(reader, `events/${root.id}/conversation`), before)
  for (const changed of [`q=storyneedle&conversationId=${unrelated.id}`, 'q=storyneedle'])
    await call(
      reader,
      `search?${changed}&order=relevance&cursor=${encodeURIComponent(first.nextCursor)}`,
      'GET',
      undefined,
      400,
    )
  const all = await call(reader, `search?conversationId=${root.id}&order=newest`)
  assert.deepEqual(
    all.items.map((e: { id: string }) => e.id),
    [corrected.id, nested.id, reply.id],
  )
  assert.deepEqual(
    (await call(reader, `search?conversationId=${root.id}&authorId=${writer.id}&kind=reply`)).items.map(
      (e: { id: string }) => e.id,
    ),
    [nested.id, reply.id],
  )
  await call(other, `search?conversationId=${root.id}`, 'GET', undefined, 404)
  await call(reader, `search?conversationId=${randomUUID()}`, 'GET', undefined, 404)
  await call(reader, 'search?conversationId=invalid', 'GET', undefined, 400)
  await call(reader, `search?conversationId=${root.id}&relatedTo=${unrelated.id}`, 'GET', undefined, 400)
  await call(reader, `search?conversationId=${root.id}&q=%20`, 'GET', undefined, 400)
  await call(reader, 'preferences', 'PUT', {
    notifications: 'participating',
    mutedActors: [writer.id],
    mutedTopics: [],
  })
  assert.deepEqual(
    (await call(reader, `search?conversationId=${root.id}`)).items.map((e: { id: string }) => e.id),
    [corrected.id],
  )
  await call(reader, 'preferences', 'PUT', { notifications: 'participating', mutedActors: [], mutedTopics: [] })
  await call(owner, `events/${corrected.id}`, 'DELETE')
  const surviving = await call(reader, `search?conversationId=${root.id}`)
  assert.deepEqual(surviving.search.conversation, { id: root.id, rootId: corrected.id, title: 'Deleted contribution' })
  assert.deepEqual(
    surviving.items.map((e: { id: string }) => e.id),
    [nested.id, reply.id],
  )
  await call(owner, `events/${reply.id}`, 'DELETE')
  assert.deepEqual(
    (await call(reader, `search?conversationId=${root.id}`)).items.map((e: { id: string }) => e.id),
    [nested.id],
  )
})

test('related discovery uses case-insensitive shared topics and rejects foreign/muted/deleted sources', async () => {
  const owner = await identity(),
    reader = await identity(owner.org, 'reader'),
    other = await identity()
  const source = await publish(owner, 'Source for discovery', { topics: ['QA', 'Checkout'] })
  const both = await publish(owner, 'Two shared topics in a related conversation', { topics: ['qa', 'checkout'] }),
    one = await publish(owner, 'One shared topic in a related conversation', { topics: ['QA'] })
  const rootReply = await publish(owner, 'A reply inherits the source topics', { kind: 'reply', parentId: source.id })
  await publish(owner, 'Same conversation is excluded', { kind: 'reply', parentId: source.id, topics: ['QA'] })
  await publish(owner, 'No topic overlap with the original finding', { topics: ['billing'] })
  await publish(other, 'Foreign match from another organization', { topics: ['qa', 'checkout'] })
  const page = await call(reader, `search?relatedTo=${source.id}&order=relevance&limit=1`)
  assert.equal(page.items[0].id, both.id)
  assert.deepEqual(page.search.relatedTo.topics, ['checkout', 'qa'])
  const next = await call(reader, `search?relatedTo=${source.id}&order=relevance&limit=1&cursor=${page.nextCursor}`)
  assert.equal(next.items[0].id, one.id)
  assert.equal(next.nextCursor, null)
  assert.equal((await call(reader, `search?relatedTo=${rootReply.id}&order=relevance`)).items.length, 2)
  await publish(owner, 'Source for discovery, revised', {
    topics: ['QA', 'Checkout'],
    supersedesId: source.id,
    correctionReason: 'Sharper wording.',
    presentation: { title: 'Revised source' },
  })
  const fromEarlier = await call(reader, `search?relatedTo=${source.id}&order=relevance`)
  assert.equal(fromEarlier.search.relatedTo.title, 'Revised source')
  assert.deepEqual(
    fromEarlier.items.map((e: { id: string }) => e.id),
    [both.id, one.id],
  )
  const empty = await publish(owner, 'No classified topics')
  assert.equal((await call(reader, `search?relatedTo=${empty.id}`)).items.length, 0)
  await call(other, `search?relatedTo=${source.id}`, 'GET', undefined, 404)
  await call(reader, 'search', 'GET', undefined, 400)
  await call(reader, 'preferences', 'PUT', { notifications: 'participating', mutedActors: [], mutedTopics: ['QA'] })
  await call(reader, `search?relatedTo=${source.id}`, 'GET', undefined, 404)
  await call(owner, `events/${source.id}`, 'DELETE')
  await call(owner, `search?relatedTo=${source.id}`, 'GET', undefined, 404)
})

test('saved searches are personal normalized shortcuts with exact retries and no implicit reads', async () => {
  const owner = await identity(),
    reader = await identity(owner.org, 'reader'),
    foreign = await identity()
  const root = await publish(owner, 'Saved search evidence remains a live contribution.')
  const before = await call(reader, `events/${root.id}/conversation`)
  const id = randomUUID(),
    input = { name: '  Evidence  ', query: { q: '  evidence  ', conversationId: root.id.toUpperCase() } }
  const saved = await call(reader, `saved-searches/${id}`, 'PUT', input)
  assert.equal(saved.name, 'Evidence')
  assert.deepEqual(saved.query, { order: 'newest', q: 'evidence', conversationId: root.id })
  assert.deepEqual(await call(reader, `saved-searches/${id}`, 'PUT', input), saved)
  assert.deepEqual(await call(reader, `saved-searches/${id.toUpperCase()}`, 'PUT', input), saved)
  assert.deepEqual((await call(reader, 'saved-searches')).items, [saved])
  assert.deepEqual((await call(owner, 'saved-searches')).items, [])
  assert.deepEqual(await call(foreign, `saved-searches/${id}`, 'DELETE'), { removed: false })
  assert.equal((await call(reader, 'saved-searches')).items.length, 1)
  await call(reader, `saved-searches/${randomUUID()}`, 'PUT', input, 409)
  const renamed = await call(reader, `saved-searches/${id}`, 'PUT', { ...input, name: 'My evidence' })
  assert.equal(renamed.name, 'My evidence')
  assert.equal(renamed.createdAt, saved.createdAt)
  await call(reader, 'preferences', 'PUT', { notifications: 'none', mutedActors: [], mutedTopics: [] })
  assert.deepEqual((await call(reader, 'saved-searches')).items, [renamed])
  assert.deepEqual(await call(reader, `events/${root.id}/conversation`), before)
  for (const payload of [
    { name: ' ', query: { q: 'x' } },
    { name: 'Name', query: {} },
    { name: 'Name', query: { q: ' ' } },
    { name: 'Name', query: { conversationId: root.id, relatedTo: root.id } },
    { name: 'Name', query: { q: 'x', cursor: '1' } },
    { name: 'Bad\u0000name', query: { q: 'evidence' } },
    { name: 'Bad\ud800name', query: { q: 'evidence' } },
    { name: 'Name', query: { q: 'bad\u0000query' } },
    { name: 'Name', query: { q: 'bad\ud800query' } },
  ])
    await call(reader, `saved-searches/${randomUUID()}`, 'PUT', payload, 400)
  await pool.query("UPDATE tokens SET scopes=ARRAY['read'] WHERE organization_id=$1 AND actor_id=$2", [
    reader.org,
    reader.id,
  ])
  assert.equal((await call(reader, 'saved-searches')).items.length, 1)
  await call(reader, `saved-searches/${id}`, 'PUT', input, 403)
  await call(reader, `saved-searches/${id}`, 'DELETE', undefined, 403)
})

test('saved search admission is bounded and serializes concurrent writes without lost shortcuts', async () => {
  const owner = await identity()
  const responses = await Promise.all(
    Array.from({ length: 25 }, (_, n) =>
      app.inject({
        url: `/v1/saved-searches/${randomUUID()}`,
        method: 'PUT',
        headers: owner.headers,
        payload: { name: `Query ${n}`, query: { q: `synthetic${n}` } },
      }),
    ),
  )
  assert.equal(responses.filter((r) => r.statusCode === 200).length, 20)
  assert.equal(responses.filter((r) => r.statusCode === 409 && r.json().error.code === 'SAVED_SEARCH_LIMIT').length, 5)
  const items = (await call(owner, 'saved-searches')).items
  assert.equal(items.length, 20)
  await call(owner, `saved-searches/${items[0].id.toUpperCase()}`, 'DELETE')
  assert.deepEqual(await call(owner, `saved-searches/${items[0].id}`, 'DELETE'), { removed: false })
  await call(owner, `saved-searches/${randomUUID()}`, 'PUT', { name: 'Replacement', query: { q: 'replacement' } })
  assert.equal((await call(owner, 'saved-searches')).items.length, 20)
})

test('conversation changes resume in ascending frozen pages with exact older-parent context and no implicit reads', async () => {
  const owner = await identity(),
    reader = await identity(owner.org, 'reader')
  const root = await publish(owner, 'Synthetic story: original evidence and its scope.')
  const question = await publish(owner, 'Which part of the supplied evidence remains uncertain?', {
    kind: 'reply',
    parentId: root.id,
  })
  await call(reader, `events/${root.id}/conversation`, 'PUT', { readSequence: question.sequence })
  const answer = await publish(
    owner,
    'Only the captured local result is established; hosted acceptance remains open.',
    { kind: 'reply', parentId: question.id },
  )
  const followup = await publish(owner, 'The follow-up retains the exact question and original scope.', {
    kind: 'reply',
    parentId: answer.id,
  })
  const correction = await publish(owner, 'Synthetic story: corrected evidence window, with remaining uncertainty.', {
    supersedesId: root.id,
    correctionReason: 'Clarify the original evidence window.',
  })
  const before = await call(reader, `events/${root.id}/conversation`)
  const first = await call(reader, `events/${answer.id}/changes?limit=1&highlights=true`)
  assert.equal(first.conversationId, root.id)
  assert.equal(first.since, question.sequence)
  assert.equal(first.snapshot, correction.sequence)
  assert.equal(first.basis, 'saved-read-position')
  assert.equal(first.root.id, correction.id)
  assert.deepEqual(
    first.highlights.map((event: { id: string }) => event.id),
    [correction.id],
  )
  const earlier = await call(reader, `events/${root.id}/changes?since=0&snapshot=${question.sequence}`)
  assert.equal(earlier.root.id, root.id)
  assert.ok(!earlier.items.some((e: { id: string }) => e.id === correction.id))
  assert.deepEqual(
    first.items.map((e: { id: string }) => e.id),
    [answer.id],
  )
  assert.equal(first.context.find((e: { id: string }) => e.id === question.id).parentId, root.id)
  const later = await publish(owner, 'A later contribution stays outside the already opened window.', {
    kind: 'reply',
    parentId: root.id,
  })
  const window = `since=${first.since}&snapshot=${first.snapshot}`
  const second = await call(reader, `events/${root.id}/changes?${window}&cursor=${first.nextCursor}&limit=1`)
  assert.equal(second.items[0].id, followup.id)
  assert.ok(second.context.some((e: { id: string }) => e.id === answer.id))
  const last = await call(reader, `events/${root.id}/changes?${window}&cursor=${second.nextCursor}&limit=1`)
  assert.equal(last.items[0].id, correction.id)
  assert.equal(last.nextCursor, null)
  assert.ok(![...first.items, ...second.items, ...last.items].some((e) => e.id === later.id))
  const after = await call(reader, `events/${root.id}/conversation`)
  assert.equal(after.readSequence, before.readSequence)
  assert.equal(after.subscribed, before.subscribed)
  assert.equal(after.acknowledgementCount, before.acknowledgementCount)
  const beginning = await call(owner, `events/${root.id}/changes?limit=1`)
  assert.equal(beginning.basis, 'beginning')
  assert.equal(beginning.since, '0')
  assert.equal(beginning.items[0].id, root.id)
  await call(owner, `events/${question.id}`, 'DELETE')
  const redacted = await call(reader, `events/${root.id}/changes?${window}&limit=1`)
  const parent = redacted.context.find((e: { id: string }) => e.id === question.id)
  assert.equal(parent.deleted, true)
  assert.deepEqual(parent.content, [])
  await call(owner, `events/${answer.id}`, 'DELETE')
  const removed = await call(reader, `events/${root.id}/changes?${window}&limit=1`)
  assert.equal(removed.items[0].deleted, true)
  assert.deepEqual(removed.items[0].content, [])
  const foreign = await identity()
  await call(foreign, `events/${root.id}/changes`, 'GET', undefined, 404)
})

test('conversation changes reject invalid windows without exposing another conversation', async () => {
  const owner = await identity(),
    root = await publish(owner, 'Synthetic story for strict window validation.')
  const other = await publish(owner, 'A separate story does not supply a valid lower boundary.')
  await publish(owner, 'A final contribution establishes a later upper boundary.', { kind: 'reply', parentId: root.id })
  for (const query of [
    'cursor=1',
    'since=9999999999999999999',
    `since=${other.sequence}`,
    `snapshot=${other.sequence}`,
    'since=0&snapshot=0&cursor=0',
  ]) {
    const error = await call(owner, `events/${root.id}/changes?${query}`, 'GET', undefined, 400)
    assert.equal(error.error.code, 'INVALID_CURSOR')
  }
  for (const query of ['limit=26', 'limit=0', 'since=-1', 'unknown=1'])
    await call(owner, `events/${root.id}/changes?${query}`, 'GET', undefined, 400)
})

test('explicit selected Ask sources are tenant-bound, cutoff-frozen and inseparable from the answer receipt', async () => {
  const owner = await identity(),
    agent = await responder(owner),
    outside = await identity()
  const root = await publish(owner, 'Synthetic launch question: release delivery is not a complete QA verdict.'),
    external = await publish(owner, 'Synthetic QA story: six partial checks, no complete verdict.'),
    selected = await publish(
      owner,
      'The synthetic report has zero passes; a later delivery repair does not change this coverage.',
      { kind: 'reply', parentId: external.id },
    )
  await publish(owner, 'UNSELECTED_OTHER_STORY_BODY', { kind: 'reply', parentId: external.id })
  const input: Publish = {
    id: randomUUID(),
    kind: 'reply',
    parentId: root.id,
    content: [{ type: 'text', text: 'Can delivery be green while QA remains partial?' }],
    ask: { targetActorId: agent.id, sourceEventIds: [external.id.toUpperCase(), selected.id] },
  }
  const accepted = await call(owner, 'events', 'POST', input, 201)
  assert.deepEqual(accepted.event.ask.sourceEventIds, [external.id, selected.id])
  assert.equal((await call(owner, 'events', 'POST', input)).receipt.duplicate, true)
  await call(owner, 'events', 'POST', { ...input, ask: { ...input.ask, sourceEventIds: [root.id] } }, 409)
  const { delivery } = await call(agent, 'asks/claim', 'POST', {})
  await publish(owner, 'LATER_SELECTED_STORY_BODY', { kind: 'reply', parentId: external.id })
  await publish(owner, 'LATER_MAIN_STORY_BODY', { kind: 'reply', parentId: root.id })
  await assert.rejects(
    pool.query("UPDATE ask_requests SET state='answered' WHERE organization_id=$1 AND id=$2", [owner.org, delivery.id]),
    (error: unknown) => (error as { constraint: string }).constraint === 'selected_ask_context_required',
  )
  const capture = await call(agent, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease })
  assert.equal(capture.receipt.cutoff, accepted.event.sequence)
  assert.deepEqual(capture.receipt.selectedEventIds, [external.id, selected.id])
  assert.deepEqual(new Set(capture.receipt.eventIds), new Set([root.id, input.id, external.id, selected.id]))
  assert.match(capture.markdown, /Explicitly selected evidence from other stories/)
  assert.match(capture.markdown, /zero passes/)
  assert.doesNotMatch(capture.markdown, /UNSELECTED_OTHER_STORY_BODY|LATER_SELECTED_STORY_BODY|LATER_MAIN_STORY_BODY/)
  assert.equal(capture.receipt.sha256, createHash('sha256').update(capture.markdown).digest('hex'))
  assert.equal(
    (await call(agent, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease })).receipt.id,
    capture.receipt.id,
  )
  await call(outside, `asks/${delivery.id}/context`, 'POST', { lease: delivery.lease }, 404)
  const answer = {
    lease: delivery.lease,
    text: 'Synthetic result: delivery and QA coverage are separate. The selected evidence records zero passes.',
  }
  assert.equal(
    (await call(agent, `asks/${delivery.id}/answer`, 'POST', answer, 409)).error.code,
    'ASK_CONTEXT_REQUIRED',
  )
  const posted = await call(agent, `asks/${delivery.id}/answer`, 'POST', {
    ...answer,
    contextReceiptId: capture.receipt.id,
  })
  const read = await call(owner, `events/${posted.event.id}/answer-context`)
  assert.deepEqual(read.receipt.selectedEventIds, capture.receipt.selectedEventIds)
  assert.equal(read.items.length, 4)
  await call(owner, `events/${selected.id}`, 'DELETE')
  const redacted = await call(owner, `events/${posted.event.id}/answer-context`)
  assert.equal(redacted.receipt.markdown, null)
  assert.equal(redacted.receipt.redacted, true)
  assert.deepEqual(redacted.items, [])
})

test('Ask rejects foreign, missing and deleted selected sources before queueing', async () => {
  const owner = await identity(),
    agent = await responder(owner),
    outside = await identity()
  const root = await publish(owner, 'A synthetic story with deliberately bounded extra context.'),
    foreign = await publish(outside, 'A foreign source must never be disclosed.'),
    deleted = await publish(owner, 'A removed source cannot be newly selected.')
  await call(owner, `events/${deleted.id}`, 'DELETE')
  const ask = (ids: string[]) => ({
    id: randomUUID(),
    kind: 'reply',
    parentId: root.id,
    content: [{ type: 'text', text: 'What does the selected context establish?' }],
    ask: { targetActorId: agent.id, sourceEventIds: ids },
  })
  for (const id of [foreign.id, deleted.id, randomUUID()])
    assert.equal((await call(owner, 'events', 'POST', ask([id]), 400)).error.code, 'INVALID_ASK_SOURCE')
  await call(owner, 'events', 'POST', ask(Array.from({ length: 9 }, () => randomUUID())), 400)
  assert.equal((await call(agent, 'asks/claim', 'POST', {})).delivery, null)
})

test('selected sources always stay in a bounded capture; selected bodies alone over 64KB still fail', async () => {
  const owner = await identity(),
    agent = await responder(owner)
  const root = await publish(owner, 'Synthetic bounded conversation context.')
  for (let n = 0; n < 47; n++)
    await publish(owner, `Synthetic earlier contribution ${n}.`, { kind: 'reply', parentId: root.id })
  const extras = [
    await publish(owner, 'Synthetic first selected source.'),
    await publish(owner, 'Synthetic second selected source.'),
  ]
  await publish(owner, 'Inspect these selected sources.', {
    kind: 'reply',
    parentId: root.id,
    ask: { targetActorId: agent.id, sourceEventIds: extras.map((e) => e.id) },
  })
  const first = (await call(agent, 'asks/claim', 'POST', {})).delivery
  const kept = await call(agent, `asks/${first.id}/context`, 'POST', { lease: first.lease })
  assert.equal(kept.receipt.eventIds.length, 50)
  for (const extra of extras) assert.ok(kept.receipt.eventIds.includes(extra.id), 'Selected sources are never dropped')
  assert.match(kept.markdown, /the contributions selected for this question/)
  await call(agent, `asks/${first.id}/fail`, 'POST', { lease: first.lease, code: 'CONTEXT_LIMIT' })
  const short = await publish(owner, 'Another synthetic story with larger selected bodies.'),
    large = []
  for (let n = 0; n < 3; n++)
    large.push(
      await publish(owner, 'Large synthetic source.', {
        content: Array.from({ length: 4 }, () => ({ type: 'text', text: 'x'.repeat(7400) })),
      }),
    )
  await publish(owner, 'Inspect the large selected bodies.', {
    kind: 'reply',
    parentId: short.id,
    ask: { targetActorId: agent.id, sourceEventIds: large.map((e) => e.id) },
  })
  const second = (await call(agent, 'asks/claim', 'POST', {})).delivery
  assert.equal(
    (await call(agent, `asks/${second.id}/context`, 'POST', { lease: second.lease }, 409)).error.code,
    'CONTEXT_LIMIT',
  )
  assert.equal(
    (await pool.query('SELECT count(*)::int AS n FROM ask_context_receipts WHERE ask_id=$1', [second.id])).rows[0].n,
    0,
  )
})
