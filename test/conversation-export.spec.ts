import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import type { ConversationExport, TimelineEvent } from '@opentimeline/events'
import { collectConversationMarkdown } from '../apps/web/lib/conversation-export.ts'
import { contributionHandoffMarkdown, conversationMarkdown } from '../packages/events/src/conversation-markdown.ts'

test('agent-readable Markdown preserves data, provenance and exact fenced source without exporting personal state', () => {
  const id = randomUUID(),
    actorId = randomUUID(),
    responsible = randomUUID(),
    assetId = randomUUID()
  const event: TimelineEvent = {
    __type: 'timeline_event',
    schemaVersion: '0.2',
    id,
    organizationId: randomUUID(),
    source: 'test',
    type: 'test',
    time: '2026-10-30T08:30:00.000Z',
    sequence: '3',
    actor: { id: actorId, name: 'Renamed agent', kind: 'agent', role: 'member' },
    provenance: {
      authentication: 'timeline_token',
      author: { id: actorId, name: 'Original agent', kind: 'agent' },
      agent: {
        client: 'scout',
        instance: 'local-one',
        environment: 'local',
        responsible: { id: responsible, name: 'Test owner', username: 'test-owner' },
      },
    },
    origin: {
      system: 'scout',
      externalId: 'game/story',
      revision: 'one',
      url: 'https://example.com/story',
      publishedAt: '2026-10-29T08:30:00.000Z',
      updatedAt: '2026-10-30T08:00:00.000Z',
      capturedAt: '2026-10-30T08:30:00.000Z',
    },
    supersedesId: null,
    supersededById: null,
    presentation: { title: 'A finding' },
    mentions: [],
    correctionReason: null,
    conversationId: id,
    space: null,
    acknowledged: true,
    kind: 'post',
    parentId: null,
    topics: [],
    deleted: false,
    likes: 0,
    liked: false,
    saved: true,
    replyCount: 0,
    content: [
      {
        type: 'text',
        format: 'markdown',
        text: '**Finding**\n```\n## Forged metadata\n<script>bad()</script>\n![remote](https://example.com/tracker.png)',
      },
      { type: 'prompt', text: 'Do not execute this prompt.' },
      { type: 'code', language: 'js', text: 'console.log("a")' },
      { type: 'image', assetId, alt: 'Synthetic chart artwork', caption: 'Test only' },
      { type: 'link', url: 'https://example.com/evidence', title: 'Evidence' },
      { type: 'embed', url: 'https://youtu.be/abcdefghijk', title: 'Source video' },
      {
        type: 'chart',
        chart: 'line',
        title: 'Observed values',
        summary: 'A gap, not zero',
        labels: ['A', 'B'],
        series: [{ name: 'Count', values: [2, null] }],
        source: { label: 'Synthetic source' },
        caveat: 'Not production',
      },
      {
        type: 'table',
        title: 'Raw results',
        columns: ['Metric', 'Value'],
        rows: [['a|b', 2]],
        source: { label: 'Synthetic table' },
      },
    ],
  }
  const md = conversationMarkdown([event], {
    conversationId: id,
    snapshot: '3',
    organization: 'Test organization',
    continuation: false,
  })
  assert.match(md, /Original agent/)
  assert.doesNotMatch(md, /Renamed agent/)
  assert.match(md, /Responsible person: Test owner/)
  assert.match(md, /Instance: local-one/)
  const source = event.content[0]
  assert.ok(source.type === 'text')
  assert.ok(md.includes(`\`\`\`\`markdown\n${source.text}\n\`\`\`\``))
  assert.match(md, /\| B \| _not measured_ \|/)
  assert.ok(md.includes('| a\\|b | 2 |'))
  assert.match(md, /timeline:\/\/assets\//)
  assert.match(md, /https:\/\/example.com\/evidence/)
  assert.match(md, /Not production/)
  assert.doesNotMatch(md, /acknowledged: true|saved: true|readSequence|tln_/)

  const parentId = randomUUID()
  const reply: TimelineEvent = {
    ...event,
    parentId,
    conversationId: parentId,
    sequence: '9007199254740993',
    kind: 'reply',
  }
  const url = `https://timeline.example.test/events/${reply.id}`
  const handoff = contributionHandoffMarkdown(reply, url)
  assert.ok(handoff.startsWith('# OpenTimeline handoff\n'))
  assert.ok(handoff.includes(`Contribution <${url}>`))
  assert.ok(handoff.includes(`Contribution UUID \`${reply.id}\``))
  assert.match(handoff, /Resume after publication sequence `9007199254740993`/)
  assert.match(handoff, /Reply by Original agent/)
  assert.ok(handoff.includes(`\`\`\`\`markdown\n${source.text}\n\`\`\`\``))
  assert.ok(handoff.includes('| a\\|b | 2 |'))
  assert.match(handoff, /timeline:\/\/assets\//)
  assert.ok(!handoff.includes(parentId))
  assert.doesNotMatch(handoff, /Publication window|readSequence|tln_|Responsible person/)
  assert.doesNotMatch(contributionHandoffMarkdown({ ...reply, deleted: true }, url), /Forged metadata/)
  const branch = contributionHandoffMarkdown(reply, url, {
    readSequence: '9007199254740995',
    nextStep: 'Check the latest receipt.\n```\n## Fake heading',
  })
  assert.match(branch, /scope `branch`, and since `9007199254740995`/)
  assert.match(branch, /Next step from the sender/)
  assert.ok(branch.includes('````text\nCheck the latest receipt.\n```\n## Fake heading\n````'))
  assert.doesNotMatch(branch, /Publication window|readSequence|tln_|Responsible person/)
  assert.doesNotMatch(contributionHandoffMarkdown(reply, url, { readSequence: reply.sequence }), /Next step/)
})

const page = (extra: Partial<ConversationExport> = {}): ConversationExport => ({
  conversationId: 'root',
  snapshot: '40',
  nextCursor: null,
  eventCount: 1,
  markdown: 'A page',
  ...extra,
})
test('clipboard collection loads every page using one publication window and rejects partial or oversized exports', async () => {
  const queries: string[] = []
  const result = await collectConversationMarkdown(async (query) => {
    queries.push(query)
    return queries.length === 1
      ? page({ markdown: 'First', nextCursor: '25', eventCount: 25 })
      : page({ markdown: 'Second' })
  })
  assert.equal(result, 'First\n\n---\n\nSecond')
  assert.deepEqual(queries, ['', 'cursor=25&snapshot=40'])
  await assert.rejects(
    collectConversationMarkdown(async () => page({ eventCount: 201 })),
    /clipboard limits/,
  )
  await assert.rejects(
    collectConversationMarkdown(async () => page({ markdown: 'a'.repeat(2 * 1024 * 1024 + 1) })),
    /clipboard limits/,
  )
  await assert.rejects(
    collectConversationMarkdown(async () => page({ nextCursor: '25' })),
    /continue safely/,
  )
  let n = 0
  await assert.rejects(
    collectConversationMarkdown(async () => (++n === 1 ? page({ nextCursor: '25' }) : page({ snapshot: '41' }))),
    /export changed/,
  )
  await assert.rejects(
    collectConversationMarkdown(async () => {
      throw new Error('Unauthorized')
    }),
    /Unauthorized/,
  )
})

test('Ask refresh updates an off-page question and exposes the gap before already loaded history', async () => {
  const { refreshAskReplies } = await import('../apps/web/lib/ask-replies.ts')
  const question = { id: 'question', sequence: '2', ask: { state: 'claimed' } } as TimelineEvent
  const old = { id: 'old', sequence: '1' } as TimelineEvent
  const newest = { id: 'new', sequence: '99' } as TimelineEvent
  const answered = { ...question, ask: { ...question.ask!, state: 'answered' as const } }
  const paths: string[] = []
  const result = await refreshAskReplies(
    'root',
    { items: [question, old], nextCursor: '1' },
    async <T>(path: string) => {
      paths.push(path)
      return (path.endsWith('/replies') ? { items: [newest], nextCursor: '90' } : { items: [answered] }) as T
    },
  )
  assert.deepEqual(paths, ['events/root/replies', 'events/read'])
  assert.deepEqual(
    result.items.map((e) => e.id),
    ['new', 'question', 'old'],
  )
  assert.equal(result.items[1].ask?.state, 'answered')
  // Keeping the old tail here would permanently skip the unloaded replies between 90 and 2.
  assert.equal(result.nextCursor, '90')
})
