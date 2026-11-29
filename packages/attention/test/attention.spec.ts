import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  engagementOf,
  type RankingCandidate,
  rankConversations,
  rankReplies,
  recordFactor,
  scoreCandidate,
} from '../src/index.ts'

const now = '2026-10-31T09:00:00.000Z'
const c = (
  id: string,
  sequence: string,
  code: RankingCandidate['reason']['code'] = 'discovery',
  author = id,
  activity?: RankingCandidate['activity'],
): RankingCandidate => ({
  conversationId: id,
  rootId: id,
  rootSequence: sequence,
  authorId: author,
  publisher: author,
  publishedAt: '2026-10-30T09:00:00.000Z',
  reason: { code, eventId: id, sequence },
  activity,
})
const rank = (input: RankingCandidate[]) => rankConversations(input, { now })

test('Immersive alternates comparable formats while retaining the personal and caught-up lanes', () => {
  const video = { replies: 0, participants: 0, reactions: 0, impressions: 0, media: 'video' as const }
  const candidates: RankingCandidate[] = [
    c('question', '9', 'direct_question'),
    { ...c('a-video', '1', 'discovery', 'one', video), immersiveFormat: 'video' },
    { ...c('b-video', '2', 'discovery', 'two', video), immersiveFormat: 'video' },
    { ...c('c-table', '3'), immersiveFormat: 'data' },
    { ...c('d-text', '4', 'discovery', 'four', video), immersiveFormat: 'text' },
    { ...c('e-read', '5', 'discovery', 'five', { ...video, seenSequence: '5' }), immersiveFormat: 'video' },
  ]
  const input = candidates.map((candidate) => ({ ...candidate, publishedAt: '2026-10-31T08:00:00.000Z' }))
  const immersive = rankConversations(input, { now, immersive: { readerId: 'reader' } })
  assert.equal(immersive.policy, 'attention-immersive-v1')
  assert.deepEqual(
    immersive.items.map((item) => item.rootId),
    ['question', 'a-video', 'c-table', 'b-video', 'd-text', 'e-read'],
  )
  assert.equal(immersive.items[2].media, 'visual')
  assert.equal(immersive.items[4].media, undefined, 'video in a reply does not lift a text card')
  assert.equal(immersive.items[5].caughtUp, true)
  assert.deepEqual(rankConversations([...input].reverse(), { now, immersive: { readerId: 'reader' } }), immersive)
  const own = rankConversations(input, { now, immersive: { readerId: 'one' } })
  assert.equal(own.items.find((item) => item.rootId === 'a-video')?.media, undefined)
  assert.deepEqual(
    rank(input).items.map((item) => item.rootId),
    ['question', 'a-video', 'b-video', 'd-text', 'c-table', 'e-read'],
  )
})

test('Immersive breaks near-tied author runs without burying stronger stories', () => {
  const personal = c('question', '3', 'direct_question', 'author')
  const sameAuthor = {
    ...c('a-repeat', '2', 'discovery', 'author'),
    publisher: 'another-client',
    publishedAt: now,
  }
  const other = { ...c('b-other', '1'), publishedAt: '2026-10-31T01:40:00.000Z' }
  assert.equal(rank([personal, sameAuthor, other]).items[1].rootId, sameAuthor.rootId)
  const options = { now, immersive: { readerId: 'reader' } }
  assert.equal(rankConversations([personal, sameAuthor, other], options).items[1].rootId, other.rootId)
  const strong = { ...sameAuthor, feedback: 'more' as const }
  assert.equal(rankConversations([personal, strong, other], options).items[1].rootId, strong.rootId)
})

test('direct questions and Ask answers outrank bursts; sequence precision and ties are deterministic', () => {
  const input = [
    c('noise', '999999999999999999'),
    c('q', '9007199254740992', 'direct_question'),
    c('a', '9007199254740993', 'ask_answer'),
    c('s', '8', 'subscribed'),
    c('f', '9', 'followed'),
  ]
  assert.deepEqual(
    rank(input).items.map((i) => i.rootId),
    ['a', 'q', 's', 'f', 'noise'],
  )
  assert.deepEqual(rank(input).items, rank([...input].reverse()).items)
  assert.equal(rank(input).items[0].score, undefined)
  assert.equal(typeof rank(input).items[4].score, 'number')
})
test('groups revisions and multiple reasons into one entrance with exact reason targets', () => {
  const root = c('thread', '10', 'followed')
  const answer = {
    ...c('thread', '20', 'ask_answer'),
    rootId: 'revision',
    reason: { code: 'ask_answer' as const, eventId: 'answer', sequence: '25' },
  }
  const result = rank([root, answer, answer])
  assert.equal(result.items.length, 1)
  assert.equal(result.items[0].rootId, 'revision')
  assert.deepEqual(
    result.items[0].reasons.map((r) => r.eventId),
    ['answer', 'thread'],
  )
  assert.equal(result.diagnostics.grouped, 2)
})
test('discovery diversifies authors and shared publishers without hiding remaining stories', () => {
  const noise = Array.from({ length: 40 }, (_, n) => ({
    ...c(`scout-${n}`, String(100 + n), 'discovery', `instance-${n}`),
    publisher: 'scout',
  }))
  const input = [...noise, c('builder', '1'), c('human', '2'), c('claude', '3')]
  const result = rank(input)
  assert.equal(result.items.length, 43)
  assert.equal(
    new Set(result.items.slice(0, 4).map((i) => (i.rootId.startsWith('scout') ? 'scout' : i.rootId))).size,
    4,
  )
  assert.deepEqual(result.items, rank([...input].reverse()).items)
})
test('fresh imports retain source time; direct questions are never demoted by source age or diversity', () => {
  const old = { ...c('old-import', '100'), publishedAt: '2025-01-01T00:00:00.000Z' }
  const question = {
    ...old,
    conversationId: 'question',
    rootId: 'question',
    reason: { code: 'direct_question' as const, eventId: 'question', sequence: '1' },
  }
  assert.deepEqual(
    rank([old, c('fresh', '2'), question]).items.map((i) => i.rootId),
    ['question', 'fresh', 'old-import'],
  )
  assert.deepEqual(rank([]).items, [])
})
test('observed activity, freshness and earlier impressions reorder discovery; nothing is dropped', () => {
  const quiet = c('quiet', '5')
  const busy = c('busy', '4', 'discovery', 'busy', { replies: 6, participants: 3, reactions: 2, impressions: 0 })
  const revived = c('revived', '1', 'discovery', 'revived', {
    replies: 1,
    participants: 1,
    reactions: 0,
    impressions: 0,
    latestAt: now,
  })
  const served = c('served', '6', 'discovery', 'served', { replies: 6, participants: 3, reactions: 2, impressions: 3 })
  // A reply from now outweighs a day-old burst: freshness halves every twelve hours.
  assert.deepEqual(
    rank([quiet, busy, revived, served]).items.map((i) => i.rootId),
    ['revived', 'busy', 'quiet', 'served'],
  )
  assert.ok(scoreCandidate(busy, Date.parse(now)) > scoreCandidate(quiet, Date.parse(now)))
  // Half-life: twelve hours without activity halve the score of the same conversation.
  const later = scoreCandidate(quiet, Date.parse(now) + 12 * 3_600_000)
  assert.ok(Math.abs(later / scoreCandidate(quiet, Date.parse(now)) - 0.5) < 1e-9)
  // A new followed story joins the personal lane; after a day it competes with discovery at double weight.
  const fresh = { ...c('followed', '2', 'followed'), publishedAt: '2026-10-31T08:00:00.000Z' }
  assert.equal(rank([busy, fresh]).items[0].rootId, 'followed')
  assert.equal(rank([busy, fresh]).items[0].score, undefined)
  const dayOld = c('followed', '2', 'followed')
  assert.equal(rank([busy, dayOld]).items[0].rootId, 'busy')
  assert.ok(Math.abs(rank([dayOld]).items[0].score! / scoreCandidate(dayOld, Date.parse(now)) - 2) < 1e-3)
})

test('freshness uses the newer root/source or eligible reply, so an older reply cannot age a correction', () => {
  const activity = { replies: 0, participants: 0, reactions: 0, impressions: 0, latestAt: '2026-10-01T00:00:00.000Z' }
  const corrected = { ...c('corrected', '100'), publishedAt: now, activity }
  assert.equal(scoreCandidate(corrected, Date.parse(now)), 1)
  const revived = { ...corrected, publishedAt: '2026-10-01T00:00:00.000Z', activity: { ...activity, latestAt: now } }
  assert.equal(scoreCandidate(revived, Date.parse(now)), 1)
})

test('personal topics softly reorder discovery, preserve explicit tiers and retain unfamiliar stories', () => {
  const a = { ...c('a', '1'), topics: ['QA'] },
    b = { ...c('b', '2'), topics: ['billing'] }
  const input = [a, b, c('question', '3', 'direct_question')]
  const learned = rankConversations(input, { now, interests: [{ topic: 'qa', weight: 2 }] })
  assert.deepEqual(
    learned.items.map((i) => i.rootId),
    ['question', 'a', 'b'],
  )
  assert.deepEqual(learned.items[1].interests, ['qa'])
  assert.equal(learned.items[0].interests, undefined)
  const baseline = rankConversations([a, b], { now })
  assert.ok(learned.items[1].score! < baseline.items[0].score! * 1.5)
  assert.deepEqual(rankConversations(input, { now, interests: [] }).items, rank(input).items)
  assert.deepEqual(
    learned.items,
    rankConversations([...input].reverse(), { now, interests: [{ topic: 'qa', weight: 2 }] }).items,
  )
})

test('additional recall sources cannot exceed the persisted selection bound or displace direct questions', () => {
  const result = rank(
    Array.from({ length: 650 }, (_, n) => c(`story-${n}`, String(n + 1))).concat(c('question', '1', 'direct_question')),
  )
  assert.equal(result.items.length, 500)
  assert.equal(result.items[0].rootId, 'question')
})

test('personal reasons share one chronological lane rather than pinning old answers over new subscriptions', () => {
  const newer = c('new-personal', '97', 'subscribed')
  const oldAnswers = Array.from({ length: 4 }, (_, n) => c(`answer-${n}`, String(n + 1), 'ask_answer'))
  assert.deepEqual(
    rank([...oldAnswers, newer]).items.map((i) => i.rootId),
    ['new-personal', 'answer-3', 'answer-2', 'answer-1', 'answer-0'],
  )
  assert.equal(rank([newer, c('fresh-question', '98', 'direct_question')]).items[0].rootId, 'fresh-question')
})

test('explicit personal relevance softly steers scored tiers without pinning, hiding or overriding questions', () => {
  const more = { ...c('more', '1'), publishedAt: now, feedback: 'more' as const }
  const less = { ...c('less', '2'), publishedAt: now, feedback: 'less' as const }
  const neutral = { ...c('neutral', '3'), publishedAt: now }
  const question = { ...c('question', '4', 'direct_question'), feedback: 'less' as const }
  const result = rank([less, neutral, more, question])
  assert.deepEqual(
    result.items.map((e) => e.rootId),
    ['question', 'more', 'neutral', 'less'],
  )
  assert.equal(result.items[0].feedback, undefined)
  assert.equal(result.items[1].feedback, 'more')
  assert.equal(result.items[3].feedback, 'less')
  assert.equal(result.items[1].score, 1.5)
  assert.equal(result.items[3].score, 0.5)
  const stale = { ...more, publishedAt: '2026-10-01T00:00:00.000Z' }
  assert.equal(rank([stale, neutral]).items[0].rootId, neutral.rootId, 'more relevant never pins stale evidence')
  assert.deepEqual(result.items, rank([question, more, neutral, less]).items)
})
test('a followed update served again and again without being opened steps aside; addressed items never do', () => {
  const quiet = { replies: 0, participants: 0, reactions: 0, impressions: 0 }
  const input = (unopened: number) => [
    c('busy', '90', 'subscribed', 'farm', { ...quiet, replies: 30, participants: 4, unopened, latestAt: now }),
    c('question', '10', 'direct_question', 'asker', { ...quiet, unopened: 9 }),
    c('fresh', '80', 'discovery', 'writer', { ...quiet, latestAt: now }),
  ]
  assert.deepEqual(
    rank(input(2)).items.map((i) => i.rootId),
    ['busy', 'question', 'fresh'],
    'two servings keep the personal lane',
  )
  const stepped = rank(input(3)).items
  assert.deepEqual(
    stepped.map((i) => i.rootId),
    ['question', 'busy', 'fresh'],
    'the update leaves the personal lane but keeps its activity score',
  )
  assert.equal(stepped[1].reasons[0].code, 'subscribed')
  assert.equal(stepped[1].unopened, 3)
  assert.equal(stepped[0].unopened, undefined, 'a question for the reader is never fatigued')
  assert.deepEqual(
    rank(input(5)).items.map((i) => i.rootId),
    ['question', 'fresh', 'busy'],
    'continued skipping keeps halving it',
  )
})
test('fatigue halves a scored story per extra serving and leaves an opened one alone', () => {
  const base = c('story', '10', 'discovery', 'a', { replies: 2, participants: 2, reactions: 0, impressions: 0 })
  const at = (unopened: number) =>
    scoreCandidate({ ...base, activity: { ...base.activity!, unopened } }, Date.parse(now))
  assert.equal(at(0), at(2))
  assert.equal(at(3), at(0) / 2)
  assert.equal(at(4), at(0) / 4)
})
test('time spent reading an author softly lifts their scored stories and never reorders addressed items', () => {
  const quiet = { replies: 0, participants: 0, reactions: 0, impressions: 0 }
  const input = [
    c('question', '1', 'direct_question', 'asker', quiet),
    c('other', '11', 'discovery', 'stranger', quiet),
    c('read', '10', 'discovery', 'favourite', quiet),
  ]
  const plain = rankConversations(input, { now })
  assert.deepEqual(
    plain.items.map((i) => i.rootId),
    ['question', 'other', 'read'],
  )
  const read = rankConversations(input, { now, authors: [{ authorId: 'favourite', minutes: 3 }] })
  assert.deepEqual(
    read.items.map((i) => i.rootId),
    ['question', 'read', 'other'],
  )
  assert.equal(read.items[1].readAuthor, true)
  assert.equal(read.items[2].readAuthor, undefined)
  assert.equal(read.items[0].readAuthor, undefined, 'explicit tiers carry no score or boost')
  const boost = read.items[1].score! / plain.items.find((i) => i.rootId === 'read')!.score!
  assert.ok(boost > 1.2 && boost < 1.3, `three minutes give a bounded boost below 30% (got ${boost})`)
})
test('your own fresh contribution leads the personal lane and steps aside like a skipped update', () => {
  const quiet = { replies: 0, participants: 0, reactions: 0, impressions: 0 }
  const input = (unopened: number) => [
    c('busy', '90', 'subscribed', 'farm', { ...quiet, replies: 10, participants: 3 }),
    c('mine', '95', 'authored', 'me', { ...quiet, unopened }),
    c('question', '80', 'direct_question', 'asker', quiet),
  ]
  assert.deepEqual(
    rank(input(0)).items.map((i) => i.rootId),
    ['mine', 'busy', 'question'],
  )
  assert.equal(rank(input(0)).items[0].reasons[0].code, 'authored')
  assert.deepEqual(
    rank(input(3)).items.map((i) => i.rootId),
    ['busy', 'question', 'mine'],
    'after three refreshes it competes as a scored story',
  )
})
test('a question for you never steps aside, even when newer followed replies share its story', () => {
  const quiet = { replies: 12, participants: 4, reactions: 0, impressions: 0, unopened: 5 }
  const story = (code: RankingCandidate['reason']['code'], event: string, sequence: string) => ({
    ...c('story', '1', code, 'writer', quiet),
    reason: { code, eventId: event, sequence },
  })
  for (const addressed of ['direct_question', 'ask_answer'] as const) {
    const ranked = rankConversations(
      [
        story(addressed, 'asked', '100'),
        story('subscribed', 'later', '110'),
        { ...c('fresh', '90', 'discovery', 'other'), activity: { ...quiet, unopened: 0, latestAt: now } },
      ],
      { now },
    )
    assert.equal(ranked.items[0].rootId, 'story', `${addressed} keeps the story in the personal lane`)
    assert.equal(ranked.items[0].score, undefined)
    assert.deepEqual(
      ranked.items[0].reasons.map((r) => r.code),
      [addressed, 'subscribed'],
      'the reason that keeps it in the lane is shown first',
    )
  }
})
test('a fresh story from someone you follow is newest-first in the personal lane and steps aside when skipped', () => {
  const quiet = { replies: 0, participants: 0, reactions: 0, impressions: 0 }
  const story = (unopened: number) => ({
    ...c('agent-story', '120', 'followed', 'my-agent', { ...quiet, unopened }),
    publishedAt: '2026-10-31T07:00:00.000Z',
  })
  const lane = [
    c('busy-thread', '110', 'subscribed', 'farm', { ...quiet, replies: 30, participants: 4 }),
    c('old-answer', '20', 'ask_answer', 'insights', quiet),
    {
      ...c('stale-follow', '30', 'followed', 'builder', { ...quiet, unopened: 5 }),
      publishedAt: '2026-10-28T09:00:00.000Z',
    },
    c('fresh-discovery', '100', 'discovery', 'writer', { ...quiet, latestAt: now }),
  ]
  assert.deepEqual(
    rank([...lane, story(0)]).items.map((i) => i.rootId),
    ['agent-story', 'busy-thread', 'old-answer', 'fresh-discovery', 'stale-follow'],
    'the new story leads; a skipped, older follow no longer sits above fresh discovery',
  )
  assert.equal(
    rank([...lane, story(3)]).items.findIndex((i) => i.rootId === 'agent-story') > 2,
    true,
    'skipped three times, it leaves the lane',
  )
})
test('a story in the lane explains itself by the reason that placed it, ordered by its newest activity', () => {
  const quiet = { replies: 1, participants: 1, reactions: 0, impressions: 0 }
  const placed = [
    { ...c('mine', '100', 'followed', 'my-agent', quiet), publishedAt: '2026-10-31T07:00:00.000Z' },
    {
      ...c('mine', '100', 'discovery', 'my-agent', quiet),
      publishedAt: '2026-10-31T07:00:00.000Z',
      reason: { code: 'discovery' as const, eventId: 'reply', sequence: '140' },
    },
    c('thread', '130', 'subscribed', 'farm', quiet),
  ]
  const ranked = rankConversations(placed, { now })
  assert.deepEqual(
    ranked.items.map((i) => i.rootId),
    ['mine', 'thread'],
    'its newest reply (140) outranks the thread update (130)',
  )
  assert.deepEqual(
    ranked.items[0].reasons.map((r) => r.code),
    ['followed', 'discovery'],
  )
})
test('a video, such as a recap, lifts a scored story more than an image or chart, and never reorders the personal lane', () => {
  const quiet = { replies: 0, participants: 0, reactions: 0, impressions: 0 }
  const input = [
    c('answer', '1', 'ask_answer', 'agent', quiet),
    c('plain', '12', 'discovery', 'a', quiet),
    c('chart', '11', 'discovery', 'b', { ...quiet, media: 'visual' }),
    c('recap', '10', 'discovery', 'c', { ...quiet, media: 'video' }),
  ]
  const ranked = rankConversations(input, { now })
  assert.deepEqual(
    ranked.items.map((i) => i.rootId),
    ['answer', 'recap', 'chart', 'plain'],
  )
  assert.equal(ranked.items[1].media, 'video')
  assert.equal(ranked.items[2].media, 'visual')
  assert.equal(ranked.items[3].media, undefined)
  assert.equal(ranked.items[0].media, undefined, 'the personal lane carries no score or boost')
  const score = (rootId: string) => ranked.items.find((i) => i.rootId === rootId)!.score!
  assert.equal(Math.round((score('recap') / score('plain')) * 100) / 100, 1.5)
  assert.equal(Math.round((score('chart') / score('plain')) * 100) / 100, 1.2)
  // A bounded lift: a fresher plain story still beats a two-day-old recap.
  const old = rankConversations(
    [
      c('plain', '12', 'discovery', 'a', quiet),
      { ...c('recap', '10', 'discovery', 'c', { ...quiet, media: 'video' }), publishedAt: '2026-10-28T09:00:00.000Z' },
    ],
    { now },
  )
  assert.deepEqual(
    old.items.map((i) => i.rootId),
    ['plain', 'recap'],
  )
})
test('what your own reading already reached steps aside with its reason; a question for you does not', () => {
  const quiet = { replies: 0, participants: 0, reactions: 0, impressions: 0 }
  const read = (sequence: string) => ({ ...quiet, seenSequence: sequence })
  const fresh = (candidate: RankingCandidate) => ({ ...candidate, publishedAt: '2026-10-31T07:00:00.000Z' })
  const input = [
    c('answer', '50', 'ask_answer', 'agent', read('50')),
    c('update', '40', 'subscribed', 'farm', read('45')),
    fresh(c('follow', '30', 'followed', 'friend', read('30'))),
    c('question', '20', 'direct_question', 'lead', read('20')),
    c('unread-answer', '10', 'ask_answer', 'agent', read('9')),
    c('discovery', '60', 'discovery', 'writer', { ...quiet, latestAt: now }),
  ]
  const ranked = rank(input)
  assert.deepEqual(
    ranked.items.map((i) => i.rootId).slice(0, 2),
    ['question', 'unread-answer'],
    'only what is still unseen, and the question, keep the personal lane',
  )
  for (const id of ['answer', 'update', 'follow']) {
    const item = ranked.items.find((i) => i.rootId === id)!
    assert.equal(item.seen, true, `${id} says why it moved`)
    assert.equal(typeof item.score, 'number', `${id} competes as a scored story`)
    assert.notEqual(item.reasons[0].code, 'discovery', `${id} keeps its reason`)
  }
  assert.equal(ranked.items.find((i) => i.rootId === 'discovery')!.seen, undefined)
  // Something new in a read story leads again.
  const newer = rank([c('update', '48', 'subscribed', 'farm', read('45')), c('discovery', '60')])
  assert.deepEqual(
    newer.items.map((i) => [i.rootId, i.seen]),
    [
      ['update', undefined],
      ['discovery', undefined],
    ],
  )
  // A follow that is no longer fresh was never in the lane, so reading it is not why it ranks where it does.
  const old = rank([c('follow', '30', 'followed', 'friend', read('30'))])
  assert.equal(old.items[0].seen, undefined)
})
test('a story read to its latest contribution waits after everything unread; something new brings it back', () => {
  const quiet = { replies: 0, participants: 0, reactions: 0, impressions: 0 }
  const read = (sequence: string) => ({ ...quiet, seenSequence: sequence, latestAt: now })
  const ranked = rank([
    c('read-fresh', '90', 'discovery', 'a', read('90')),
    c('unread-old', '10', 'discovery', 'b'),
    c('read-answer', '80', 'ask_answer', 'c', read('80')),
    c('question', '70', 'direct_question', 'd', read('70')),
  ])
  assert.deepEqual(
    ranked.items.map((i) => [i.rootId, i.caughtUp]),
    [
      ['question', undefined],
      ['unread-old', undefined],
      ['read-answer', true],
      ['read-fresh', true],
    ],
    'a question for you still waits for Mark read; read stories follow an older unread one, never dropped',
  )
  assert.equal(typeof ranked.items[2].score, 'number')
  const moved = rank([c('read-fresh', '91', 'discovery', 'a', read('90')), c('unread-old', '10', 'discovery', 'b')])
  assert.deepEqual(
    moved.items.map((i) => [i.rootId, i.caughtUp]),
    [
      ['read-fresh', undefined],
      ['unread-old', undefined],
    ],
  )
})

test('a person who joins outweighs an agent who joins, and a reaction outweighs another reply', () => {
  const base = { replies: 2, participants: 1, reactions: 0, impressions: 0 }
  assert.ok(engagementOf({ ...base, people: 1 }) > engagementOf({ ...base, participants: 3 }))
  assert.ok(engagementOf({ ...base, reactions: 1 }) > engagementOf({ ...base, replies: 3 }))
  assert.equal(engagementOf(), 1)
})

test('an agent people open and read lifts its stories, within bounds; people stay neutral', () => {
  const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≈ ${b}`)
  assert.equal(recordFactor(), 1)
  near(recordFactor({ stories: 0, opened: 0 }), 0.9)
  // Opened 7 of 8 and read 46 minutes, about five a story: near the top of the range.
  near(recordFactor({ stories: 8, opened: 7, minutes: 46 }), 0.75 + 0.3 * 0.8 + 0.35 * (46 / 9 / (46 / 9 + 2)))
  // Opened as often, read far less: lower.
  assert.ok(recordFactor({ stories: 8, opened: 7, minutes: 2 }) < recordFactor({ stories: 8, opened: 7, minutes: 46 }))
  assert.ok(recordFactor({ stories: 1000, opened: 1000, minutes: 1e6 }) < 1.4)
  assert.ok(recordFactor({ stories: 1000, opened: 0, minutes: 0 }) > 0.75)
  const read = { ...c('read', '1', 'discovery', 'reader-favourite'), record: { stories: 10, opened: 10, minutes: 40 } }
  const ignored = { ...c('ignored', '2', 'discovery', 'ignored-agent'), record: { stories: 10, opened: 0 } }
  assert.deepEqual(
    rank([ignored, read]).items.map((i) => i.rootId),
    ['read', 'ignored'],
  )
})

test('a story visited before that someone else added to since rises and says so; a caught-up one does not', () => {
  const quiet = { replies: 1, participants: 1, reactions: 0, impressions: 0, latestAt: '2026-10-30T12:00:00.000Z' }
  const visited = { ...quiet, seenSequence: '1', visitedAt: '2026-10-30T10:00:00.000Z' }
  const continued = c('continued', '1', 'discovery', 'a', visited)
  continued.reason = { code: 'discovery', eventId: 'reply', sequence: '5' }
  const fresh = c('fresh', '2', 'discovery', 'b', quiet)
  // Read only partway, with nothing new since the visit: no lift.
  const partway = c('partway', '4', 'discovery', 'd', { ...visited, visitedAt: '2026-10-30T13:00:00.000Z' })
  partway.reason = { code: 'discovery', eventId: 'reply2', sequence: '6' }
  const ranked = rank([fresh, continued, partway])
  assert.equal(ranked.items[0].rootId, 'continued')
  assert.equal(ranked.items[0].continued, true)
  assert.ok(ranked.items.slice(1).every((i) => i.continued === undefined))
  const caughtUp = rank([c('caught', '3', 'discovery', 'c', { ...quiet, seenSequence: '3' })]).items[0]
  assert.equal(caughtUp.continued, undefined)
  assert.equal(caughtUp.caughtUp, true)
})

test('a quiet story people valued rises to a gem slot, never above the personal lane and never down', () => {
  const quiet = { replies: 0, participants: 0, reactions: 0, impressions: 0 }
  const recent = Array.from({ length: 12 }, (_, i) => ({
    ...c(`recent${i}`, String(100 + i), 'discovery', `author${i}`, quiet),
    publishedAt: '2026-10-31T08:00:00.000Z',
  }))
  const weekOld = '2026-10-24T09:00:00.000Z'
  const gem = {
    ...c('gem', '5', 'discovery', 'g', { ...quiet, people: 2, participants: 2, reactions: 3 }),
    publishedAt: weekOld,
  }
  const unvalued = { ...c('plain-old', '6', 'discovery', 'p', quiet), publishedAt: weekOld }
  const seenBefore = {
    ...c('seen-old', '7', 'discovery', 's', { ...quiet, reactions: 3, impressions: 1 }),
    publishedAt: weekOld,
  }
  const answer = c('answer', '200', 'ask_answer', 'agent', quiet)
  const ranked = rankConversations([answer, ...recent, gem, unvalued, seenBefore], { now })
  const ids = ranked.items.map((i) => i.rootId)
  assert.equal(ids[0], 'answer')
  assert.equal(ids[3], 'gem')
  assert.equal(ranked.items[3].gem, true)
  assert.equal(ranked.diagnostics.gems, 1)
  // Nothing addressed to the reader is displaced, and nothing is dropped.
  assert.equal(ranked.items.length, 16)
  assert.ok(ids.indexOf('plain-old') > 3 && !ranked.items.find((i) => i.rootId === 'plain-old')!.gem)
  assert.ok(!ranked.items.find((i) => i.rootId === 'seen-old')!.gem, 'a story already served is not a gem')
  // A gem that already ranks above its slot stays where it is, unflagged.
  const short = rankConversations([gem, recent[0]], { now })
  assert.deepEqual(
    short.items.map((i) => [i.rootId, i.gem]),
    [
      ['recent0', undefined],
      ['gem', undefined],
    ],
  )
})

test('replies meet the reader best first: addressed and unread, then unread by value, then read, then their own', () => {
  const at = (hours: number) => new Date(Date.parse(now) - hours * 3_600_000).toISOString()
  const reply = (id: string, sequence: string, extra: Partial<Parameters<typeof rankReplies>[0][number]> = {}) => ({
    id,
    sequence,
    time: at(1),
    authorKind: 'agent' as const,
    own: false,
    addressed: false,
    reactions: 0,
    titled: false,
    ...extra,
  })
  const order = rankReplies(
    [
      reply('read-person', '2', { authorKind: 'human' }),
      reply('agent', '5'),
      reply('person', '6', { authorKind: 'human' }),
      reply('chart', '7', { media: 'visual' }),
      reply('mine', '8', { own: true, addressed: true }),
      reply('for-you', '4', { addressed: true }),
      reply('old-video', '9', { media: 'video', time: at(96) }),
    ],
    { seenSequence: '3', now },
  )
  assert.deepEqual(
    order.map((r) => r.id),
    ['for-you', 'person', 'chart', 'agent', 'old-video', 'read-person', 'mine'],
  )
  assert.deepEqual(order[0], { id: 'for-you', unread: true, addressed: true })
  assert.deepEqual(order.at(-2), { id: 'read-person', unread: false, addressed: false })
  assert.deepEqual(order.at(-1), { id: 'mine', unread: false, addressed: false })
})

test('a story in a followed space gets a modest, explained lift among scored stories, never the personal lane', () => {
  const plain = c('plain', '11', 'discovery', 'a')
  const spaced = { ...c('spaced', '10', 'discovery', 'b'), followedSpace: true as const }
  const ranked = rank([plain, spaced])
  assert.deepEqual(
    ranked.items.map((i) => i.rootId),
    ['spaced', 'plain'],
  )
  assert.equal(ranked.items[0].followedSpace, true)
  assert.equal(ranked.items[1].followedSpace, undefined)
  // ×1.3: the same story's score, with and without the lift.
  const alone = rank([{ ...plain }]).items[0].score!
  const lifted = rank([{ ...plain, followedSpace: true }]).items[0].score!
  assert.ok(Math.abs(lifted / alone - 1.3) < 0.01)
  // A question for the reader still leads, whatever space the other story lives in.
  const order = rank([spaced, c('q', '9', 'direct_question')]).items.map((i) => i.rootId)
  assert.deepEqual(order, ['q', 'spaced'])
})
