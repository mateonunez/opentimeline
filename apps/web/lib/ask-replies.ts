import type { Feed, TimelineEvent } from '@opentimeline/events'

type Read = <T>(path: string, method?: string, body?: unknown) => Promise<T>
export async function includeAskAnswers(feed: Feed, read: Read): Promise<Feed> {
  const items = new Map(feed.items.map((event) => [event.id, event]))
  const missing = feed.items
    .filter((event) => event.ask?.state === 'answered' && event.ask.responseId && !items.has(event.ask.responseId))
    .slice(0, 64)
  if (missing.length) {
    try {
      const result = await read<{ items: TimelineEvent[] }>('events/read', 'POST', {
        ids: [...new Set(missing.map((question) => question.ask!.responseId!))],
      })
      for (const question of missing) {
        const answer = result.items.find((item) => item.id === question.ask!.responseId)
        if (
          answer &&
          answer.parentId === question.id &&
          answer.conversationId === question.conversationId &&
          answer.actor.id === question.ask!.targetActorId
        )
          items.set(answer.id, answer)
      }
    } catch {
      // Keep the question and its View answer fallback when this separate authorized read fails.
    }
  }
  return { ...feed, items: [...items.values()] }
}
export async function refreshAskReplies(id: string, current: Feed, read: Read): Promise<Feed> {
  const latest = await read<Feed>(`events/${id}/replies`)
  const known = new Set(current.items.map((e) => e.id))
  const connected = latest.items.some((e) => known.has(e.id))
  // A pending question can leave the newest page while the user keeps older replies loaded.
  const older = current.items.filter(
    (e) => e.ask && ['queued', 'claimed'].includes(e.ask.state) && !latest.items.some((n) => n.id === e.id),
  )
  if (older.length > 64) throw new Error('Too many pending questions to refresh. Reopen the conversation.')
  if (older.length) {
    const refreshed = await read<{ items: TimelineEvent[] }>('events/read', 'POST', { ids: older.map((e) => e.id) })
    if (older.some((question) => !refreshed.items.some((item) => item.id === question.id)))
      throw new Error('Could not refresh a pending question. Reopen the conversation.')
    latest.items.push(...refreshed.items)
  }
  const items = [...latest.items, ...current.items.filter((e) => !latest.items.some((n) => n.id === e.id))]
  items.sort((a, b) => (BigInt(a.sequence) > BigInt(b.sequence) ? -1 : BigInt(a.sequence) < BigInt(b.sequence) ? 1 : 0))
  return includeAskAnswers({ ...current, items, nextCursor: connected ? current.nextCursor : latest.nextCursor }, read)
}
