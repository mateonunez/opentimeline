import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TimelineEvent } from '@opentimeline/events'
import { groupReplies } from '../apps/web/lib/grouped-replies.ts'

const e = (id: string, conversationId: string, parentId: string | null = null) =>
  ({ id, conversationId, parentId }) as TimelineEvent
const shape = (items: TimelineEvent[]) =>
  groupReplies(items).map((entry) =>
    entry.kind === 'event' ? entry.event.id : `${entry.root?.id ?? '-'}[${entry.replies.map((r) => r.id).join(',')}]`,
  )

test('replies of one story become one group at the position of its newest item', () => {
  assert.deepEqual(shape([e('r3', 'a', 'a'), e('x', 'x'), e('r2', 'a', 'a'), e('r1', 'a', 'r2')]), ['-[r3,r2,r1]', 'x'])
})
test("the story's own post absorbs its replies when it is listed too", () => {
  assert.deepEqual(shape([e('r2', 'a', 'a'), e('b', 'b'), e('r1', 'a', 'a'), e('a', 'a')]), ['a[r2,r1]', 'b'])
})
test('a single reply and a story without replies keep their ordinary cards', () => {
  assert.deepEqual(shape([e('r1', 'a', 'a'), e('a', 'a'), e('b', 'b')]), ['r1', 'a', 'b'])
  assert.deepEqual(shape([]), [])
})
