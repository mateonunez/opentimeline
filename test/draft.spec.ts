import assert from 'node:assert/strict'
import { test } from 'node:test'
import { embedSource, type Publish } from '@opentimeline/events'
import { emptyTools } from '../apps/web/lib/compose-tools.ts'
import {
  composerDraftNotice,
  composerPublicationIssue,
  hasComposerDraft,
  moveComposerDraft,
  restoreAskSources,
  restoreBlocks,
  restorePublicationIntent,
} from '../apps/web/lib/composer-draft.ts'

test('moving a share preserves an existing reply draft, unfinished attachments and uncertain receipts', () => {
  const incoming = JSON.stringify({ text: 'Incoming share', blocks: [] })
  for (const saved of [
    { text: 'Existing reply' },
    { blocks: [{ type: 'image', alt: '' }] },
    { tools: { link: { url: 'https://example.com' } } },
    { mentions: ['a-person'] },
    { reason: 'Correction in progress' },
    { intent: 'receipt-id', lastPayload: '{}' },
    { uncertain: true },
    { futureField: 'Preserve unknown writing' },
    null,
    [],
    'malformed JSON',
  ]) {
    const original = typeof saved === 'string' ? saved : JSON.stringify(saved)
    const items = new Map([
      ['source', incoming],
      ['target', original],
    ])
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        items.set(key, value)
      },
      removeItem: (key: string) => {
        items.delete(key)
      },
    }
    assert.equal(moveComposerDraft(storage, 'source', 'target', incoming), 'occupied', original)
    assert.equal(items.get('source'), incoming)
    assert.equal(items.get('target'), original)
  }
})

test('empty reply shells accept a moved share and interrupted cleanup can retry without losing either draft', () => {
  const empty = { text: '', blocks: [], mentions: [], tools: emptyTools(), mode: 'markdown', askId: 'default-agent' }
  assert.equal(hasComposerDraft(empty), false)
  assert.equal(hasComposerDraft({ ...empty, summary: 'A summary' }), true)
  const incoming = JSON.stringify({ text: 'Incoming share' })
  for (const saved of [undefined, JSON.stringify(empty), incoming]) {
    const items = new Map([['source', incoming], ...(saved ? [['target', saved] as const] : [])])
    let failCleanup = true
    const storage = {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        items.set(key, value)
      },
      removeItem: (key: string) => {
        if (failCleanup) throw new Error('Storage unavailable')
        items.delete(key)
      },
    }
    assert.equal(moveComposerDraft(storage, 'source', 'target', incoming), 'unavailable')
    assert.equal(items.get('source'), incoming)
    assert.equal(items.get('target'), incoming)
    failCleanup = false
    assert.equal(moveComposerDraft(storage, 'source', 'target', incoming), 'moved')
    assert.equal(items.has('source'), false)
    assert.equal(items.get('target'), incoming)
  }
})

test('unavailable storage never deletes the source of a draft transfer', () => {
  for (const failure of ['read', 'write']) {
    const original = JSON.stringify({ text: 'Keep this writing' })
    const items = new Map([['source', original]])
    const storage = {
      getItem: (key: string) => {
        if (failure === 'read') throw new Error('Storage unavailable')
        return items.get(key) ?? null
      },
      setItem: (key: string, value: string) => {
        if (failure === 'write') throw new Error('Quota exceeded')
        items.set(key, value)
      },
      removeItem: (key: string) => {
        items.delete(key)
      },
    }
    assert.equal(moveComposerDraft(storage, 'source', 'target', original), 'unavailable')
    assert.equal(items.get('source'), original)
    assert.equal(items.has('target'), false)
  }
})

test('draft notices never promise recovery when browser storage failed, including an unknown send outcome', () => {
  for (const uncertain of [false, true])
    assert.equal(composerDraftNotice(false, uncertain), 'Draft not saved — keep this tab open')
  assert.equal(composerDraftNotice(true), 'Draft saved in this tab')
  assert.equal(
    composerDraftNotice(true, true),
    'The last send was not confirmed. Its exact content is saved in this tab.',
  )
})

test('restored attachment drafts reject executable links and unknown blocks', () => {
  assert.deepEqual(
    restoreBlocks([
      { type: 'link', url: 'javascript:alert(1)' },
      { type: 'embed', url: 'https://example.com/embed', title: 'No' },
      { type: 'html', html: '<script/>' },
    ]),
    [],
  )
  const draft = { type: 'image', assetId: '673b792a-871a-4fcf-913b-9650923f6603', alt: '' }
  assert.deepEqual(restoreBlocks([draft]), [draft])
  assert.deepEqual(restoreBlocks(Array.from({ length: 20 }, () => draft)), [])
})
test('video embeds have exact supported hosts and paths', () => {
  assert.equal(
    embedSource('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
  )
  for (const url of [
    'https://youtube.com.evil.test/watch?v=dQw4w9WgXcQ',
    'http://youtube.com/watch?v=dQw4w9WgXcQ',
    'https://user@youtube.com/watch?v=dQw4w9WgXcQ',
  ])
    assert.equal(embedSource(url), null)
})
test('restored Markdown attachments preserve their explicit format', () => {
  const block = { type: 'text', format: 'markdown', text: '## Done\n\n- **Evidence:** local.' }
  assert.deepEqual(restoreBlocks([block]), [block])
  assert.deepEqual(restoreBlocks([{ ...block, format: 'html' }]), [])
})

test('unknown publication outcomes only restore a valid exact intent in the original composer', () => {
  const id = '673b792a-871a-4fcf-913b-9650923f6603',
    parentId = '673b792a-871a-4fcf-913b-9650923f6604'
  const payload = {
    kind: 'reply',
    parentId,
    content: [{ type: 'text', format: 'markdown', text: '**Retain this exact draft.**' }],
  }
  const saved = { intent: id, lastPayload: JSON.stringify(payload) }
  assert.deepEqual(restorePublicationIntent(saved, parentId), { id, payload })
  assert.equal(restorePublicationIntent(saved), null)
  assert.equal(restorePublicationIntent({ ...saved, lastPayload: saved.lastPayload.slice(0, -2) }, parentId), null)
  assert.equal(restorePublicationIntent({ ...saved, intent: 'new-uuid' }, parentId), null)
  assert.equal(
    restorePublicationIntent({ ...saved, lastPayload: JSON.stringify({ ...payload, actorId: id }) }, parentId),
    null,
  )
  assert.equal(restorePublicationIntent({ ...saved, lastPayload: JSON.stringify({ ...payload, id }) }, parentId), null)
  const ask = { ...payload, ask: { targetActorId: '673b792a-871a-4fcf-913b-9650923f6605' } }
  assert.deepEqual(restorePublicationIntent({ ...saved, lastPayload: JSON.stringify(ask) }, parentId), {
    id,
    payload: ask,
  })
  const rootAsk = { kind: 'post', content: payload.content, ask: ask.ask }
  assert.equal(restorePublicationIntent({ ...saved, lastPayload: JSON.stringify(rootAsk) }), null)
})

test('composer preflight rejects the reported empty correction before issuing a publication intent', () => {
  const payload: Publish = {
    id: 'def87fd4-b82e-44d0-9f76-6aad990724c3',
    kind: 'post',
    content: [{ type: 'text', text: 'Ciao, come stai?', format: 'markdown' }],
    presentation: { title: 'Hey there' },
    supersedesId: 'cdd76b7e-4e30-43fe-b686-40a47b003764',
    correctionReason: '',
    topics: [],
  }
  assert.deepEqual(composerPublicationIssue(payload), {
    field: 'correction',
    message: 'Explain what changed before publishing this correction.',
  })
  assert.equal(composerPublicationIssue({ ...payload, correctionReason: '  ' })?.field, 'correction')
  assert.equal(composerPublicationIssue({ ...payload, correctionReason: 'Clarify the greeting.' })?.field, 'content')
  assert.equal(
    composerPublicationIssue({
      ...payload,
      correctionReason: 'Clarify the greeting.',
      content: [{ type: 'text', text: 'Hello, how are you doing today?' }],
    }),
    null,
  )
})
test('composer preflight covers reply shapes, topic limits, combined bytes and invalid attachments', () => {
  const base: Publish = {
    id: '673b792a-871a-4fcf-913b-9650923f6603',
    kind: 'post',
    content: [{ type: 'text', format: 'markdown', text: 'A useful finding with verified evidence.' }],
  }
  assert.equal(composerPublicationIssue(base), null)
  assert.equal(composerPublicationIssue({ ...base, kind: 'reply', parentId: base.id }), null)
  assert.equal(composerPublicationIssue({ ...base, topics: ['a', 'b', 'c', 'd', 'e', 'f'] })?.field, 'details')
  assert.equal(composerPublicationIssue({ ...base, topics: ['x'.repeat(49)] })?.field, 'details')
  assert.equal(composerPublicationIssue({ ...base, presentation: { previewBlock: 4 } })?.field, 'details')
  assert.match(
    composerPublicationIssue({
      ...base,
      content: Array.from({ length: 5 }, () => ({ type: 'text', text: 'x'.repeat(8000) })),
    })?.message ?? '',
    /32 KB/,
  )
  for (const content of [
    [{ type: 'link', url: 'javascript:alert(1)' }],
    [{ type: 'embed', url: 'https://example.com', title: 'No' }],
    [{ type: 'code', text: '   ' }],
    [{ type: 'image', assetId: base.id, alt: '' }],
  ] as Publish['content'][])
    assert.equal(composerPublicationIssue({ ...base, content })?.field, 'content')
})

test('selected Ask context survives exact draft retry and rejects invalid, duplicate or excessive source choices', () => {
  const source = '673b792a-871a-4fcf-913b-9650923f6603',
    parentId = '673b792a-871a-4fcf-913b-9650923f6604'
  assert.deepEqual(restoreAskSources(undefined), [])
  assert.deepEqual(restoreAskSources([source.toUpperCase()]), [source])
  for (const value of [null, ['other'], [source, source.toUpperCase()], Array(9).fill(source)])
    assert.equal(restoreAskSources(value), null)
  const payload = {
    kind: 'reply',
    parentId,
    content: [{ type: 'text', text: 'Which source supports this conclusion?' }],
    ask: { targetActorId: source, sourceEventIds: [source] },
  }
  assert.deepEqual(restorePublicationIntent({ intent: source, lastPayload: JSON.stringify(payload) }, parentId), {
    id: source,
    payload,
  })
})
