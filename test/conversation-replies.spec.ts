import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AskState } from '@opentimeline/events'
import { orderReplies } from '../apps/web/lib/conversation-replies.ts'

const item = (id: string, sequence: number, parentId: string | null = 'root', ask?: AskState) => ({
  id,
  sequence: String(sequence),
  parentId,
  conversationId: 'root',
  ask,
})
const root = item('root', 1, null)
test('an Ask question precedes its attributed answer regardless of newest-first transport order', () => {
  const ask: AskState = {
    id: 'request',
    targetActorId: 'builder',
    requesterActorId: 'person',
    state: 'answered',
    responseId: 'answer',
    errorCode: null,
  }
  const question = item('question', 2, 'root', ask),
    answer = item('answer', 3, 'question')
  const rows = orderReplies([answer, question], root)
  assert.deepEqual(
    rows.map((r) => r.event.id),
    ['question', 'answer'],
  )
  assert.deepEqual(
    rows.map((r) => r.depth),
    [0, 1],
  )
  assert.equal(rows[1].isAskAnswer, true)
  assert.equal(rows[1].parent?.id, 'question')
  assert.equal(orderReplies([answer], question)[0].isAskAnswer, true)
})
test('nested follow-ups stay with their parent; missing parents remain explicit until another page loads', () => {
  const question = item('question', 2),
    answer = item('answer', 3, 'question'),
    followup = item('followup', 5, 'answer'),
    other = item('other', 4)
  const rows = orderReplies([followup, other, answer, question], root)
  assert.deepEqual(
    rows.map((r) => r.event.id),
    ['other', 'question', 'answer', 'followup'],
  )
  assert.deepEqual(
    rows.map((r) => r.depth),
    [0, 0, 1, 2],
  )
  const orphan = orderReplies([answer], root)[0]
  assert.equal(orphan.missingParent, true)
  assert.equal(orderReplies([question, answer], root)[1].missingParent, false)
})
test('deep and malformed chains do not recurse or duplicate loaded messages', () => {
  const chain = Array.from({ length: 1000 }, (_, i) => item(`message-${i}`, i + 2, i ? `message-${i - 1}` : 'root'))
  const rows = orderReplies(chain.reverse(), root)
  assert.equal(rows.length, 1000)
  assert.ok(rows.every((r) => r.depth <= 2))
  const cycle = orderReplies([item('a', 2, 'b'), item('b', 3, 'a'), item('a', 2, 'b')], root)
  assert.equal(cycle.length, 2)
})

test('a delegated run hides its permission requests and the replies that recorded a choice', async () => {
  const { withoutRunNoise } = await import('../apps/web/lib/conversation-replies.ts')
  const { permissionCommand, permissionAllowed } = await import('../apps/web/lib/ask-target.ts')
  const e = (id: string, parentId: string | null, ask?: object) =>
    ({ id, parentId, sequence: String(id.length), conversationId: 'c', ask }) as never
  const question = e('q', 'root', {
    job: 'fix',
    state: 'claimed',
    permissions: [{ questionId: 'p1' }, { questionId: 'p2' }],
  })
  const items = [
    e('p1', 'q', { options: ['Allow once', 'Deny'], choice: 'Allow once', responseId: 'a1' }),
    e('a1', 'p1'),
    e('p2', 'q', { options: ['Allow edit', 'Deny'] }),
    e('talk', 'p2'),
    e('other', 'q'),
  ]
  assert.deepEqual(
    withoutRunNoise(items, question).map((x: { id: string }) => x.id),
    ['p2', 'talk', 'other'],
    'p2 stays because someone replied to it',
  )
  assert.equal(
    permissionCommand(
      "**Permission to run a script**\n\n```sh\ncd ~/qa \\\n  && sed -n '1,2p' a.ts\n```\n\n**Allow once** runs it.",
    ),
    "cd ~/qa && sed -n '1,2p' a.ts",
  )
  assert.equal(permissionCommand('May I run **Approve edit: /w/a.ts**? Choose one.'), 'Approve edit: /w/a.ts')
  assert.equal(permissionCommand('May I run **Approve edit: /Users/maya/src/a.ts**?'), 'Approve edit: ~/src/a.ts')
  assert.deepEqual(
    [permissionAllowed('Allow edit'), permissionAllowed('Deny'), permissionAllowed(null)],
    [true, false, false],
  )
})

test("an author's follow-ups to their own message read as one flat thread; another voice still steps in", () => {
  const by = (id: string, sequence: number, parentId: string, actor: string) => ({
    ...item(id, sequence, parentId),
    actor: { id: actor },
  })
  const first = by('first', 2, 'root', 'agent'),
    second = by('second', 3, 'first', 'agent'),
    third = by('third', 4, 'second', 'agent'),
    human = by('human', 5, 'third', 'person'),
    back = by('back', 6, 'human', 'agent')
  const rows = orderReplies([back, human, third, second, first], root)
  assert.deepEqual(
    rows.map((r) => [r.event.id, r.depth, r.continues]),
    [
      ['first', 0, false],
      ['second', 0, true],
      ['third', 0, true],
      ['human', 1, false],
      ['back', 2, false],
    ],
  )
  // A follow-up to an earlier message of the same author stays on the thread's level, marked as not adjacent.
  const later = by('later', 7, 'first', 'agent')
  const split = orderReplies([later, second, first], root)
  assert.deepEqual(
    split.map((r) => [r.event.id, r.depth, r.selfReply, r.continues]),
    [
      ['first', 0, false, false],
      ['second', 0, true, true],
      ['later', 0, true, false],
    ],
  )
})
