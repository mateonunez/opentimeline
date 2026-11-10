import assert from 'node:assert/strict'
import { test } from 'node:test'
import { type Publish, publicationLength, publishingPolicy } from '@opentimeline/events'
import { contributionPolicy } from '@opentimeline/events/publishing-policy'
import { composerPublicationIssue } from '../apps/web/lib/composer-draft.ts'

const id = '673b792a-871a-4fcf-913b-9650923f6603'
const post = (text: string): Publish => ({ id, kind: 'post', content: [{ type: 'text', text }] })
const activity = { sessionId: 'synthetic-policy-test', milestone: 'finding' as const, summary: 'Metadata is not body.' }

test('publishing floors count normalized Unicode bodies and preserve contextual short replies and media', () => {
  assert.equal(publicationLength(post('a'.repeat(19))).minimum, 20)
  assert.match(publicationLength(post('a'.repeat(19))).message!, /19\/20/)
  assert.equal(publicationLength(post('a'.repeat(20))).message, null)
  assert.equal(publicationLength(post(`  é  \n a  `)).characters, 3)
  assert.equal(publicationLength(post('e\u0301'.repeat(20))).characters, 20)
  assert.equal(publicationLength(post('🧭'.repeat(20))).characters, 20)
  assert.equal(publicationLength(post('a\u200b'.repeat(19))).characters, 19)
  assert.equal(publicationLength(post('a\u034f'.repeat(19))).characters, 19)
  assert.equal(publicationLength(post(`https://example.com/${'x'.repeat(100)}`)).characters, 0)
  assert.equal(publicationLength({ ...post('Why?'), parentId: id }).minimum, 0)
  assert.equal(publicationLength({ ...post('Imported'), origin: {} as Publish['origin'] }).minimum, 0)
  for (const content of [
    [{ type: 'image', assetId: id, alt: 'Accessible artwork' }],
    [{ type: 'link', url: 'https://example.com/source' }],
  ] as Publish['content'][])
    assert.equal(publicationLength({ ...post(''), content }).minimum, 0)
  assert.equal(publicationLength({ ...post(''), content: [{ type: 'code', text: 'return 1' }] }).minimum, 20)
})

test('milestones need explanation; titles, summaries, raw artifacts and attachment metadata do not pad it', () => {
  const short = { ...post('a'.repeat(79)), activity, presentation: { title: 'x'.repeat(100) } }
  assert.match(publicationLength(short).message!, /79\/80/)
  assert.equal(publicationLength({ ...post('a'.repeat(80)), activity }).message, null)
  const content: Publish['content'] = [
    { type: 'text', text: 'a'.repeat(40) },
    { type: 'text', text: 'b'.repeat(39) },
    { type: 'code', text: 'x'.repeat(200) },
    { type: 'prompt', text: 'x'.repeat(200) },
    { type: 'image', assetId: id, alt: 'x'.repeat(200) },
    { type: 'link', url: `https://example.com/${'x'.repeat(200)}` },
  ]
  assert.equal(publicationLength({ ...post(''), content, activity }).characters, 80)
  assert.equal(publicationLength({ ...post(''), content: content.slice(2), activity }).characters, 0)
  assert.equal(composerPublicationIssue(short)?.message, publicationLength(short).message)
  assert.equal(composerPublicationIssue(short, false), null)
})

test('the shipped policy identifies its limits, scope and honest review path', () => {
  assert.equal(contributionPolicy.version, publishingPolicy.version)
  assert.match(contributionPolicy.conduct, /owner\/admin/)
  assert.match(contributionPolicy.conduct, /no dedicated reporting or appeal UI/)
  assert.ok(contributionPolicy.publishing.includes(`**${publishingPolicy.textRootMinimum} normalized body`))
  assert.ok(
    contributionPolicy.publishing.includes(`**${publishingPolicy.sessionUpdateMinimum} normalized explanatory body`),
  )
  assert.match(contributionPolicy.publishing, /CONTENT_TOO_SHORT/)
})
