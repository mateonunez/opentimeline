import type { TimelineEvent } from '@opentimeline/events'

export type FeedEntry =
  | { kind: 'event'; event: TimelineEvent }
  | { kind: 'replies'; conversationId: string; root?: TimelineEvent; replies: TimelineEvent[] }

/** One entry per story at its newest item: two or more listed replies become one group, under the story's own post
 * when that is listed too. A single reply, or a story without listed replies, keeps its ordinary card. */
export function groupReplies(items: readonly TimelineEvent[]): FeedEntry[] {
  const replies = new Map<string, TimelineEvent[]>()
  for (const e of items) if (e.parentId) replies.set(e.conversationId, [...(replies.get(e.conversationId) ?? []), e])
  const placed = new Set<string>()
  const entries: FeedEntry[] = []
  for (const e of items) {
    const group = replies.get(e.conversationId) ?? []
    if (group.length < 2) entries.push({ kind: 'event', event: e })
    else if (!placed.has(e.conversationId)) {
      placed.add(e.conversationId)
      const root = items.find((r) => !r.parentId && r.conversationId === e.conversationId)
      entries.push({ kind: 'replies', conversationId: e.conversationId, ...(root ? { root } : {}), replies: group })
    }
  }
  return entries
}
