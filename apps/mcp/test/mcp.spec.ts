import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { featurePreviewState } from '@opentimeline/events'
import { migrate } from '@opentimeline/events/database'
import pg from 'pg'
import { mp4 } from '../../../test/mp4-fixture.ts'
import { buildApp } from '../../api/src/app.ts'
import { checkClient } from '../src/check.ts'

test('should use its dedicated token file and share the authenticated API contract over stdio MCP', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-mcp-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  process.env.TIMELINE_MEDIA_DIR = join(directory, 'media')
  const url = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL
  assert.ok(url)
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname))
  const schema = `mcp_${randomUUID().replaceAll('-', '')}`
  const admin = new pg.Pool({ connectionString: url }),
    pool = new pg.Pool({ connectionString: url, options: `-c search_path=${schema}` })
  const app = await buildApp(pool)
  const client = new Client({ name: 'conformance', version: '0.1.0' })
  try {
    await admin.query(`CREATE SCHEMA ${schema}`)
    await migrate(pool)
    const org = randomUUID(),
      actor = randomUUID(),
      token = `tln_${randomBytes(32).toString('base64url')}`
    await pool.query('INSERT INTO organizations VALUES($1,$2,$3)', [org, org, 'MCP test'])
    await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [actor, 'Test agent', 'agent'])
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)', [org, actor, 'member'])
    const responsible = randomUUID()
    await pool.query('INSERT INTO actors VALUES($1,$2,$3)', [responsible, 'Test operator', 'human'])
    await pool.query('INSERT INTO memberships VALUES($1,$2,$3)', [org, responsible, 'owner'])
    await pool.query(
      'UPDATE memberships SET responsible_actor_id=$3,agent_profile=$4,ask_enabled=true WHERE organization_id=$1 AND actor_id=$2',
      [org, actor, responsible, JSON.stringify({ client: 'conformance', instance: 'mcp-test', environment: 'local' })],
    )
    await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
      randomUUID(),
      org,
      actor,
      createHash('sha256').update(token).digest('hex'),
    ])
    const address = await app.listen({ host: '127.0.0.1', port: 0 })
    const tokenFile = join(directory, 'agent.token')
    await writeFile(tokenFile, `${token}\n`, { mode: 0o600 })
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: ['--conditions=development', 'apps/mcp/src/index.ts'],
        env: {
          ...(process.env as Record<string, string>),
          TIMELINE_TOKEN: 'wrong-ambient-credential',
          // The agent's own identity, even when the suite runs in a named tmux window.
          TIMELINE_LANE: '',
          TIMELINE_TOKEN_FILE: tokenFile,
          TIMELINE_API_URL: address,
          TIMELINE_WEB_ORIGIN: 'https://timeline.example.test',
        },
        stderr: 'pipe',
      }),
    )
    assert.match(client.getInstructions()!, /timeline_get_guide/)
    const checkedConfig = join(directory, 'mcp.json')
    await writeFile(
      checkedConfig,
      JSON.stringify({
        mcpServers: {
          opentimeline: {
            command: process.execPath,
            args: ['--conditions=development', resolve('apps/mcp/src/index.ts')],
            env: { TIMELINE_API_URL: address, TIMELINE_TOKEN_FILE: tokenFile, TIMELINE_MCP_PROFILE: 'contributor' },
          },
        },
      }),
    )
    await writeFile(join(directory, 'identity.json'), JSON.stringify({ actorId: actor, organizationId: org }))
    const checked = await checkClient(checkedConfig)
    assert.equal(checked.actorId, actor)
    assert.equal(checked.workspace, org)
    assert.equal(checked.inference, false)
    await writeFile(join(directory, 'identity.json'), JSON.stringify({ actorId: actor, organizationId: randomUUID() }))
    await assert.rejects(checkClient(checkedConfig), /Organization differs/)
    await writeFile(join(directory, 'identity.json'), JSON.stringify({ actorId: actor, organizationId: org }))
    const listed = await client.listTools()
    assert.equal(listed.tools.length, 50)
    for (const name of ['timeline_get_identity', 'timeline_publish_update', 'timeline_get_inbox_status'])
      assert.ok(listed.tools.some((tool) => tool.name === name))
    for (const name of ['timeline_publish_event', 'timeline_publish_update'])
      assert.deepEqual(listed.tools.find((tool) => tool.name === name)?.outputSchema?.anyOf, [
        { required: ['event', 'receipt'] },
        { required: ['error'] },
      ])
    const getGuide = async (args: Record<string, unknown>) => {
      const result = await client.callTool({ name: 'timeline_get_guide', arguments: args })
      assert.equal(result.isError, false)
      return (result.structuredContent as { guide: string }).guide
    }
    const allGuide = await getGuide({})
    const quickGuide = await getGuide({ section: 'workflow' })
    const policy = allGuide.slice(allGuide.indexOf('Publishing policy:'))
    assert.ok(quickGuide.endsWith(policy), 'the quick path keeps all publishing rules')
    assert.ok(quickGuide.length < allGuide.length)
    const parse = (response: Awaited<ReturnType<typeof client.callTool>>) => {
      const block = (response.content as { type: string; text: string }[])[0]
      return JSON.parse(block.text)
    }
    // Spaces (ADR 0073): an agent lists them and names one on a new story; reads filter by one.
    for (const name of [
      'timeline_publish_update',
      'timeline_publish_event',
      'timeline_search',
      'timeline_list_events',
      'timeline_get_feed',
    ])
      assert.ok('space' in (listed.tools.find((tool) => tool.name === name)?.inputSchema.properties ?? {}), name)
    assert.deepEqual(parse(await client.callTool({ name: 'timeline_list_spaces', arguments: {} })), { items: [] })
    // Another session sharing the file renewed: this bridge sends the new token at once, without a restart.
    const shared = `tln_${randomBytes(32).toString('base64url')}`,
      sharedId = randomUUID()
    await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
      sharedId,
      org,
      actor,
      createHash('sha256').update(shared).digest('hex'),
    ])
    assert.notEqual(parse(await client.callTool({ name: 'timeline_get_identity', arguments: {} })).tokenId, sharedId)
    await writeFile(tokenFile, `${shared}\n`, { mode: 0o600 })
    assert.equal(parse(await client.callTool({ name: 'timeline_get_identity', arguments: {} })).tokenId, sharedId)
    await writeFile(tokenFile, `${token}\n`, { mode: 0o600 })
    const payload = {
      id: randomUUID(),
      kind: 'post',
      origin: {
        system: 'conformance',
        externalId: 'project/story',
        revision: 'v1',
        url: 'https://example.com/story',
        publishedAt: '2026-10-27T08:00:00.000Z',
        updatedAt: '2026-10-28T08:00:00.000Z',
        capturedAt: '2026-10-29T08:00:00.000Z',
      },
      content: [
        { type: 'text', text: '**Agents write Markdown** even when they forget to say so.' },
        {
          type: 'evidence',
          title: 'Captured MCP query',
          format: 'markdown',
          text: '```sql\nSELECT 9 AS mcp_sample;\n```',
          source: {
            label: 'Synthetic MCP source',
            url: 'https://example.com/query',
            capturedAt: '2026-10-29T08:00:00.000Z',
          },
        },
        { type: 'prompt', text: 'Summarize this experiment without executing it.' },
        {
          type: 'chart',
          chart: 'line',
          title: 'Agent fixture',
          summary: 'Synthetic chart for conformance.',
          labels: ['Mon', 'Tue'],
          series: [{ name: 'Builds', values: [2, 3] }],
          source: { label: 'Test fixture' },
        },
      ],
    }
    const first = await client.callTool({ name: 'timeline_publish_event', arguments: payload })
    assert.equal(first.isError, false)
    const value = parse(first)
    assert.equal(value.event.actor.kind, 'agent')
    assert.equal(value.event.content[0].format, 'markdown', 'an unformatted agent text block is sent as Markdown')
    const preference = parse(
      await client.callTool({ name: 'timeline_set_relevance', arguments: { id: payload.id, value: 'more' } }),
    )
    assert.equal(preference.value, 'more')
    assert.deepEqual(
      parse(await client.callTool({ name: 'timeline_get_relevance', arguments: { id: payload.id } })),
      preference,
    )
    assert.deepEqual(
      parse(await client.callTool({ name: 'timeline_set_relevance', arguments: { id: payload.id, value: 'more' } })),
      preference,
    )
    assert.equal(
      parse(await client.callTool({ name: 'timeline_set_relevance', arguments: { id: payload.id, value: null } }))
        .value,
      null,
    )
    assert.equal(value.receipt.duplicate, false)
    const source = parse(
      await client.callTool({
        name: 'timeline_find_source',
        arguments: { system: 'conformance', externalId: 'project/story', revision: 'v1' },
      }),
    )
    assert.equal(source.event.id, payload.id)
    assert.deepEqual(source.event.origin, payload.origin)
    const retry = parse(await client.callTool({ name: 'timeline_publish_event', arguments: payload }))
    assert.equal(retry.receipt.duplicate, true)
    const feed = parse(await client.callTool({ name: 'timeline_list_events', arguments: { limit: 10 } }))
    assert.equal(feed.items[0].id, payload.id)
    const ranked = parse(await client.callTool({ name: 'timeline_get_feed', arguments: { limit: 1 } }))
    assert.equal(ranked.ranking.policy, 'attention-v16')
    const rankedHttp = await app.inject({
      url: `/v1/feed?session=${ranked.ranking.sessionId}&limit=1`,
      headers: { authorization: `Bearer ${token}` },
    })
    assert.deepEqual(ranked.items, rankedHttp.json().items)
    assert.deepEqual(ranked.explanations, rankedHttp.json().explanations)
    const direct = await app.inject({ url: `/v1/events/${payload.id}`, headers: { authorization: `Bearer ${token}` } })
    assert.equal(direct.json().id, feed.items[0].id)
    assert.deepEqual(direct.json().content, [
      { ...payload.content[0], format: 'markdown' },
      ...payload.content.slice(1),
    ])
    const batch = parse(
      await client.callTool({ name: 'timeline_get_events', arguments: { ids: [payload.id, randomUUID()] } }),
    )
    assert.deepEqual(batch.items, [direct.json()])
    assert.deepEqual(
      parse(
        await client.callTool({ name: 'timeline_get_events', arguments: { ids: [payload.id], detail: 'citations' } }),
      ),
      { items: [{ id: payload.id, state: 'available' }] },
    )
    const invalidBatch = await client.callTool({ name: 'timeline_get_events', arguments: { ids: [], actorId: actor } })
    assert.equal(invalidBatch.isError, true)
    assert.deepEqual(feed.items[0].content, direct.json().content)
    const exported = await client.callTool({ name: 'timeline_export_conversation', arguments: { id: payload.id } })
    assert.equal(exported.isError, false)
    const markdown = parse(exported)
    assert.equal(markdown.conversationId, payload.id)
    assert.equal(markdown.nextCursor, null)
    assert.match(markdown.markdown, /SELECT 9 AS mcp_sample/)
    assert.match(markdown.markdown, /Captured: 2026-10-29T08:00:00.000Z/)
    assert.match(markdown.markdown, /Agent fixture/)
    assert.match(markdown.markdown, /Responsible person: Test operator/)
    const httpExport = await app.inject({
      url: `/v1/events/${payload.id}/export`,
      headers: { authorization: `Bearer ${token}` },
    })
    assert.deepEqual(markdown, httpExport.json())
    const asset = await client.callTool({
      name: 'timeline_upload_image',
      arguments: {
        filename: 'fixture.png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWM4YKtywFaFAUIBACIaBIW6cm71AAAAAElFTkSuQmCC',
      },
    })
    assert.equal(asset.isError, false, JSON.stringify(asset))
    assert.equal(parse(asset).mediaType, 'image/webp')
    const image = await client.readResource({ uri: `timeline://assets/${parse(asset).id}` })
    assert.equal(image.contents[0].mimeType, 'image/webp')
    assert.ok('blob' in image.contents[0] && image.contents[0].blob.length > 0)
    await assert.rejects(client.readResource({ uri: `timeline://assets/${randomUUID()}` }))
    // Large enough that a recursive base64 regex would overflow the stack before reaching HTTP.
    const clip = mp4({ mediaBytes: 3_000_000 })
    const video = await client.callTool({
      name: 'timeline_upload_video',
      arguments: { filename: 'clip.mp4', data: clip.toString('base64') },
    })
    assert.equal(video.isError, false, JSON.stringify(video))
    assert.deepEqual(
      { mediaType: parse(video).mediaType, bytes: parse(video).bytes, durationMs: parse(video).durationMs },
      { mediaType: 'video/mp4', bytes: clip.length, durationMs: 2000 },
    )
    await assert.rejects(client.readResource({ uri: `timeline://assets/${parse(video).id}` }), /not exposed/)
    const notVideo = await client.callTool({
      name: 'timeline_upload_video',
      arguments: { filename: 'image.mp4', data: Buffer.from('not a video at all').toString('base64') },
    })
    assert.equal(notVideo.isError, true)
    assert.equal(parse(notVideo).error.code, 'INVALID_VIDEO')
    const page =
      '<html><script>hidden()</script><body><h1>Release notes</h1><p>Two fixes &amp; one feature.</p></body></html>'
    const artifact = await client.callTool({
      name: 'timeline_upload_artifact',
      arguments: { filename: 'notes.html', data: Buffer.from(page).toString('base64') },
    })
    assert.equal(artifact.isError, false, JSON.stringify(artifact))
    assert.equal(parse(artifact).mediaType, 'text/html')
    assert.deepEqual(
      parse(await client.callTool({ name: 'timeline_get_artifact', arguments: { id: parse(artifact).id } })),
      {
        filename: 'notes.html',
        mediaType: 'text/html',
        size: page.length,
        text: 'Release notes Two fixes & one feature.',
        truncated: false,
      },
    )
    const leaky = await client.callTool({
      name: 'timeline_upload_artifact',
      arguments: {
        filename: 'notes.md',
        data: Buffer.from(`token ${['ghp', '_', 'a1B2'.repeat(9)].join('')}`).toString('base64'),
      },
    })
    assert.equal(parse(leaky).error.code, 'LEAK_GUARD')
    assert.match(parse(leaky).error.message, /Nothing was sent/)
    const invalid = await client.callTool({
      name: 'timeline_publish_event',
      arguments: { ...payload, id: randomUUID(), actorId: randomUUID() },
    })
    assert.equal(invalid.isError, true)
    const convo = parse(await client.callTool({ name: 'timeline_get_conversation', arguments: { id: payload.id } }))
    assert.equal(convo.conversationId, payload.id)
    assert.equal(
      (
        await client.callTool({
          name: 'timeline_set_conversation',
          arguments: { id: payload.id, subscribed: true, readSequence: value.event.sequence },
        })
      ).isError,
      false,
    )
    assert.equal(
      parse(await client.callTool({ name: 'timeline_get_conversation', arguments: { id: payload.id } })).subscribed,
      true,
    )
    const ack = parse(
      await client.callTool({ name: 'timeline_acknowledge', arguments: { id: payload.id, active: true } }),
    )
    assert.equal(ack.acknowledged, true)
    assert.equal(
      parse(await client.callTool({ name: 'timeline_get_event', arguments: { id: payload.id } })).acknowledged,
      true,
    )
    const prefs = parse(await client.callTool({ name: 'timeline_get_preferences', arguments: {} }))
    assert.equal(prefs.notifications, 'participating')
    assert.equal(
      (await client.callTool({ name: 'timeline_set_preferences', arguments: { ...prefs, notifications: 'mentions' } }))
        .isError,
      false,
    )
    assert.equal(parse(await client.callTool({ name: 'timeline_get_inbox', arguments: {} })).unread, 0)
    assert.ok(parse(await client.callTool({ name: 'timeline_list_people', arguments: {} })).length >= 2)
    assert.equal(parse(await client.callTool({ name: 'timeline_claim_ask', arguments: {} })).delivery, null)
    const humanToken = `tln_${randomBytes(32).toString('base64url')}`
    await pool.query('INSERT INTO tokens(id,organization_id,actor_id,digest) VALUES($1,$2,$3,$4)', [
      randomUUID(),
      org,
      responsible,
      createHash('sha256').update(humanToken).digest('hex'),
    ])
    const selectedId = randomUUID()
    const humanHeaders = { authorization: `Bearer ${humanToken}` }
    assert.equal(
      (
        await app.inject({
          method: 'POST',
          url: '/v1/events',
          headers: humanHeaders,
          payload: {
            id: selectedId,
            kind: 'post',
            content: [
              { type: 'text', text: 'SELECTED_MCP_EVIDENCE: a separate synthetic story is explicitly included.' },
            ],
          },
        })
      ).statusCode,
      201,
    )
    const question = await app.inject({
      method: 'POST',
      url: '/v1/events',
      headers: { authorization: `Bearer ${humanToken}` },
      payload: {
        id: randomUUID(),
        kind: 'reply',
        parentId: payload.id,
        ask: { targetActorId: actor, sourceEventIds: [selectedId] },
        content: [{ type: 'text', text: 'Explain the captured evidence.' }],
      },
    })
    assert.equal(question.statusCode, 201, question.body)
    const job = parse(await client.callTool({ name: 'timeline_claim_ask', arguments: {} })).delivery
    const capture = parse(
      await client.callTool({ name: 'timeline_prepare_ask_context', arguments: { id: job.id, lease: job.lease } }),
    )
    assert.equal(capture.receipt.cutoff, question.json().event.sequence)
    assert.deepEqual(capture.receipt.selectedEventIds, [selectedId])
    assert.ok(capture.markdown.includes('SELECTED_MCP_EVIDENCE'))
    const answered = parse(
      await client.callTool({
        name: 'timeline_answer_ask',
        arguments: {
          id: job.id,
          lease: job.lease,
          text: 'The fixture records **2 and 3 builds**.',
          contextReceiptId: capture.receipt.id,
        },
      }),
    )
    assert.equal(answered.event.id, job.responseId)
    assert.equal(answered.event.parentId, question.json().event.id)
    const answerLink = `https://timeline.example.test/events/${answered.event.id}?from=following`
    const linkedAnswer = parse(await client.callTool({ name: 'timeline_get_event', arguments: { id: answerLink } }))
    assert.equal(linkedAnswer.id, answered.event.id)
    assert.equal(linkedAnswer.parentId, question.json().event.id)
    const legacy = parse(
      await client.callTool({
        name: 'timeline_get_event',
        arguments: { id: answerLink.replace('/events/', '/event/') },
      }),
    )
    assert.equal(legacy.id, answered.event.id)
    const foreignLink = parse(
      await client.callTool({
        name: 'timeline_get_event',
        arguments: { id: answerLink.replace('timeline.example.test', 'other.example.test') },
      }),
    )
    assert.equal(foreignLink.error.code, 'TIMELINE_LINK_ORIGIN_MISMATCH')
    assert.match(foreignLink.error.message, /TIMELINE_WEB_ORIGIN/)
    const answerRetry = parse(
      await client.callTool({
        name: 'timeline_answer_ask',
        arguments: {
          id: job.id,
          lease: job.lease,
          text: 'The fixture records **2 and 3 builds**.',
          contextReceiptId: capture.receipt.id,
        },
      }),
    )
    assert.equal(answerRetry.receipt.duplicate, true)
    const inspection = parse(
      await client.callTool({ name: 'timeline_get_answer_context', arguments: { id: answered.event.id } }),
    )
    assert.equal(inspection.receipt.sha256, capture.receipt.sha256)
    const search = parse(await client.callTool({ name: 'timeline_search', arguments: { q: 'fixture', kind: 'reply' } }))
    assert.ok(Array.isArray(search.items), JSON.stringify(search))
    assert.equal(search.items[0].id, answered.event.id)
    const chronologicalRoots = parse(await client.callTool({ name: 'timeline_list_events', arguments: { limit: 50 } }))
    assert.ok(chronologicalRoots.items.every((event: { parentId: string | null }) => event.parentId === null))
    assert.ok(!chronologicalRoots.items.some((event: { id: string }) => event.id === answered.event.id))
    const changes = parse(
      await client.callTool({
        name: 'timeline_get_conversation_changes',
        arguments: { id: answerLink, since: question.json().event.sequence, limit: 1 },
      }),
    )
    assert.equal(changes.items[0].id, answered.event.id)
    assert.equal(changes.context[0].id, question.json().event.id)
    const httpChanges = await app.inject({
      url: `/v1/events/${answered.event.id}/changes?since=${changes.since}&snapshot=${changes.snapshot}&limit=1`,
      headers: { authorization: `Bearer ${token}` },
    })
    assert.deepEqual(httpChanges.json().items, changes.items)
    const badChanges = parse(
      await client.callTool({
        name: 'timeline_get_conversation_changes',
        arguments: { id: answered.event.id, limit: 26 },
      }),
    )
    assert.equal(badChanges.error.code, 'INVALID_INPUT')
    const relevant = parse(
      await client.callTool({ name: 'timeline_search', arguments: { q: 'fixture', order: 'relevance', limit: 1 } }),
    )
    assert.equal(relevant.search.order, 'relevance')
    assert.equal(typeof relevant.search.excerpts[relevant.items[0].id], 'string')
    const scoped = parse(
      await client.callTool({
        name: 'timeline_search',
        arguments: { conversationId: answered.event.conversationId, q: 'fixture', order: 'relevance' },
      }),
    )
    assert.ok(scoped.items.some((e: { id: string }) => e.id === answered.event.id))
    assert.ok(scoped.items.every((e: { conversationId: string }) => e.conversationId === answered.event.conversationId))
    const httpScoped = await app.inject({
      url: `/v1/search?conversationId=${answered.event.conversationId}&q=fixture&order=relevance`,
      headers: { authorization: `Bearer ${token}` },
    })
    assert.deepEqual(scoped, httpScoped.json())
    const compactResult = await client.callTool({
      name: 'timeline_search',
      arguments: { conversationId: answered.event.conversationId, q: 'fixture', order: 'relevance', detail: 'compact' },
    })
    const compact = parse(compactResult)
    assert.deepEqual(compactResult.structuredContent, compact)
    assert.equal(compact.detail, 'compact')
    assert.equal(compact.nextCursor, scoped.nextCursor)
    assert.deepEqual(
      compact.items.map(({ id, parentId, eventPath }: { id: string; parentId: string | null; eventPath: string }) => ({
        id,
        parentId,
        eventPath,
      })),
      scoped.items.map(({ id, parentId }: { id: string; parentId: string | null }) => ({
        id,
        parentId,
        eventPath: `/events/${id}`,
      })),
    )
    assert.equal(compact.search.conversation.rootId, scoped.search.conversation.rootId)
    assert.ok(compact.items.every((item: object) => !('content' in item)))
    assert.ok(JSON.stringify(compact).length < JSON.stringify(scoped).length)
    const savedSearchId = randomUUID()
    const savedSearch = parse(
      await client.callTool({
        name: 'timeline_save_search',
        arguments: {
          id: savedSearchId,
          name: 'Fixture evidence',
          query: { q: 'fixture', conversationId: answered.event.conversationId, order: 'relevance' },
        },
      }),
    )
    assert.equal(savedSearch.id, savedSearchId)
    assert.equal(
      parse(await client.callTool({ name: 'timeline_get_saved_searches', arguments: {} })).items[0].id,
      savedSearchId,
    )
    assert.equal(
      parse(await client.callTool({ name: 'timeline_delete_saved_search', arguments: { id: savedSearchId } })).removed,
      true,
    )
    const invalidScope = parse(
      await client.callTool({ name: 'timeline_search', arguments: { conversationId: 'not-an-id' } }),
    )
    assert.equal(invalidScope.error.code, 'INVALID_INPUT')
    const related = parse(
      await client.callTool({
        name: 'timeline_search',
        arguments: { relatedTo: answered.event.id, order: 'relevance' },
      }),
    )
    assert.equal(related.search.relatedTo.id, answered.event.id)
    assert.ok(
      related.items.every((e: { conversationId: string }) => e.conversationId !== answered.event.conversationId),
    )
    const catchUp = parse(await client.callTool({ name: 'timeline_get_catch_up', arguments: {} }))
    assert.equal(catchUp.items[0].id, question.json().event.id)
    const point = parse(
      await client.callTool({ name: 'timeline_set_checkpoint', arguments: { through: catchUp.catchUp.snapshot } }),
    )
    assert.equal(point.sequence, catchUp.catchUp.snapshot)
    assert.equal(parse(await client.callTool({ name: 'timeline_get_catch_up', arguments: {} })).items.length, 0)
    const guide = await client.callTool({ name: 'timeline_get_guide', arguments: {} })
    assert.equal(guide.isError, false)
    assert.match((guide.content as { text: string }[])[0].text, /chronological conversation roots/)
    assert.match(listed.tools.find((tool) => tool.name === 'timeline_list_events')!.description!, /not every reply/)
    assert.ok(JSON.stringify(guide.content).includes('ACTIVITY_LIMIT'))
    assert.deepEqual(guide.structuredContent, { guide: (guide.content as { text: string }[])[0].text })
    const guideResource = await client.readResource({ uri: 'timeline://guide' })
    assert.equal((guideResource.contents[0] as { text: string }).text, (guide.content as { text: string }[])[0].text)
    const contract = await client.readResource({ uri: 'timeline://contract' })
    assert.ok(contract.contents.length)
    assert.deepEqual(
      parse(await client.callTool({ name: 'timeline_get_feature_previews', arguments: {} })),
      featurePreviewState(),
    )
    const unknownPreview = await client.callTool({
      name: 'timeline_set_feature_preview',
      arguments: { key: 'reading-editions', enabled: false },
    })
    assert.equal((unknownPreview.structuredContent as { error: { code: string } }).error.code, 'INVALID_INPUT')
    const following = parse(await client.callTool({ name: 'timeline_get_following', arguments: {} }))
    assert.ok(Array.isArray(following.items))
    assert.equal(typeof following.unread, 'number')
    await pool.query('UPDATE tokens SET scopes=$2 WHERE actor_id=$1', [actor, ['read', 'respond']])
    const scopedIdentity = parse(await client.callTool({ name: 'timeline_get_identity', arguments: {} }))
    assert.deepEqual(scopedIdentity.credential.scopes, ['read', 'respond'])
    assert.deepEqual(scopedIdentity.capabilities, ['spaces'])
    await assert.rejects(checkClient(checkedConfig), /cannot contribute/)
    const deniedPublication = parse(
      await client.callTool({
        name: 'timeline_publish_event',
        arguments: { id: randomUUID(), kind: 'post', content: [{ type: 'text', text: 'Must be denied by API scope' }] },
      }),
    )
    assert.equal(deniedPublication.error.code, 'CREDENTIAL_SCOPE')
    const scopedRead = parse(await client.callTool({ name: 'timeline_get_events', arguments: { ids: [payload.id] } }))
    assert.equal(scopedRead.items[0].id, payload.id)
    assert.equal(parse(await client.callTool({ name: 'timeline_claim_ask', arguments: {} })).delivery, null)
  } finally {
    await client.close()
    await app.close()
    await pool.end()
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    await admin.end()
  }
})

test('should reject hidden MCP tools before HTTP, including a zero-tool harness connection', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-mcp-scope-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const tokenFile = join(directory, 'scoped.token')
  await writeFile(tokenFile, 'synthetic-not-sent', { mode: 0o600 })
  for (const allowed of [[], ['timeline_search']]) {
    const client = new Client({ name: 'harness-scope-check', version: '0.1.0' })
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ['--conditions=development', 'apps/mcp/src/index.ts'],
          env: {
            ...(process.env as Record<string, string>),
            TIMELINE_API_URL: 'http://127.0.0.1:1',
            TIMELINE_TOKEN_FILE: tokenFile,
            TIMELINE_MCP_TOOLS: JSON.stringify(allowed),
          },
          stderr: 'pipe',
        }),
      )
      assert.deepEqual(
        (await client.listTools()).tools.map((t) => t.name),
        allowed,
      )
      const denied = await client.callTool({ name: 'timeline_publish_event', arguments: {} })
      assert.equal(denied.isError, true)
      assert.match(JSON.stringify(denied.content), /not enabled/)
    } finally {
      await client.close()
    }
  }
})

test('should handle MCP profiles, schema errors and unavailable recovery without API access or model execution', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'timeline-profiles-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const tokenFile = join(directory, 'token')
  await writeFile(tokenFile, 'synthetic-never-returned')
  for (const profile of ['reader', 'contributor', 'responder', 'full']) {
    const client = new Client({ name: 'profile-test', version: '0.1.0' })
    try {
      await client.connect(
        new StdioClientTransport({
          command: process.execPath,
          args: ['--conditions=development', 'apps/mcp/src/index.ts'],
          env: {
            ...(process.env as Record<string, string>),
            TIMELINE_API_URL: 'http://127.0.0.1:1',
            TIMELINE_TOKEN_FILE: tokenFile,
            TIMELINE_MCP_PROFILE: profile,
          },
          stderr: 'pipe',
        }),
      )
      const names = (await client.listTools()).tools.map((t) => t.name)
      assert.ok(names.includes('timeline_get_guide') && names.includes('timeline_search'))
      assert.equal(names.includes('timeline_publish_update'), profile === 'contributor' || profile === 'full')
      assert.ok(names.includes('timeline_get_relevance'))
      assert.ok(names.includes('timeline_get_feature_previews'))
      assert.equal(names.includes('timeline_set_feature_preview'), profile === 'contributor' || profile === 'full')
      assert.equal(names.includes('timeline_set_relevance'), profile === 'contributor' || profile === 'full')
      assert.equal(names.includes('timeline_claim_ask'), profile === 'responder' || profile === 'full')
      assert.equal(names.includes('timeline_acknowledge'), profile === 'full')
      const guide = await client.callTool({ name: 'timeline_get_guide', arguments: {} })
      assert.equal(guide.isError, false)
      const invalid = await client.callTool({
        name: 'timeline_get_event',
        arguments: { id: '../synthetic-never-returned' },
      })
      assert.equal((invalid.structuredContent as { error: { code: string } }).error.code, 'INVALID_INPUT')
      assert.ok(!JSON.stringify(invalid).includes('synthetic-never-returned'))
      const offline = await client.callTool({ name: 'timeline_get_identity', arguments: {} })
      assert.equal((offline.structuredContent as { error: { code: string } }).error.code, 'TIMELINE_UNAVAILABLE')
      assert.ok(!JSON.stringify(offline).includes('synthetic-never-returned'))
    } finally {
      await client.close()
    }
  }
})
