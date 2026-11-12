import type { Feed, RankedFeed, SearchFeed, StoryState, TimelineEvent } from '@opentimeline/events'
export type TimelineFeed = Feed | RankedFeed | SearchFeed

/** Access to a private space does not put its work in global views, including restored client snapshots. */
export function timelineFeed<T extends Feed>(feed: T, space?: string, conversationId?: string, status?: StoryState): T {
  const excluded = new Set(
    feed.items
      .filter((event) => status && !event.parentId && (event.status?.state ?? 'open') !== status)
      .map((event) => event.conversationId),
  )
  const items = feed.items.filter(
    (event) =>
      !excluded.has(event.conversationId) &&
      (event.space?.visibility !== 'private' ||
        (Boolean(space) && (event.space.id === space || event.space.slug === space)) ||
        (Boolean(conversationId) && event.conversationId === conversationId)),
  )
  return items.length === feed.items.length ? feed : { ...feed, items }
}

/** A continuation belongs to the session and ordinal that requested it. */
export function appendFeedPage(
  current: TimelineFeed,
  next: TimelineFeed,
  expected: { session?: string; cursor: string },
): TimelineFeed {
  if (current.nextCursor !== expected.cursor) return current
  if ('ranking' in current) {
    if (
      current.ranking.sessionId !== expected.session ||
      !('ranking' in next) ||
      next.ranking.sessionId !== expected.session ||
      next.ranking.policy !== current.ranking.policy
    )
      return current
  } else if (expected.session || 'ranking' in next) return current
  return {
    ...current,
    items: [...current.items, ...next.items.filter((e) => !current.items.some((p) => p.id === e.id))],
    nextCursor: next.nextCursor,
    ...(next.stories ? { stories: { ...current.stories, ...next.stories } } : {}),
    ...('search' in current && 'search' in next
      ? {
          search: {
            ...current.search,
            excerpts: { ...current.search.excerpts, ...next.search.excerpts },
            ...(next.search.storyMatches
              ? { storyMatches: { ...current.search.storyMatches, ...next.search.storyMatches } }
              : {}),
            ...(next.search.storyReplies
              ? { storyReplies: { ...current.search.storyReplies, ...next.search.storyReplies } }
              : {}),
          },
        }
      : {}),
    ...('ranking' in current && 'ranking' in next
      ? {
          explanations: { ...current.explanations, ...next.explanations },
          highlights: { ...current.highlights, ...next.highlights },
        }
      : {}),
  }
}

/** Reflect an explicit local mutation immediately, including a recommendation's separate highlight. */
export function applyFeedEvent(current: TimelineFeed, event: TimelineEvent): TimelineFeed {
  const items = current.items.map((p) => (p.id === event.id ? event : p))
  if (!('ranking' in current)) return { ...current, items }
  const kept = items.filter(
    (root) =>
      !event.deleted ||
      (root.id !== event.id &&
        current.explanations[root.id]?.reasons[0]?.eventId !== event.id &&
        current.highlights[root.id]?.parentId !== event.id),
  )
  const ids = new Set(kept.map((e) => e.id))
  return {
    ...current,
    items: kept,
    explanations: Object.fromEntries(
      Object.entries(current.explanations)
        .filter(([id]) => ids.has(id))
        .map(([id, explanation]) => [
          id,
          { ...explanation, reasons: explanation.reasons.filter((r) => !event.deleted || r.eventId !== event.id) },
        ]),
    ),
    highlights: Object.fromEntries(
      Object.entries(current.highlights)
        .filter(([id]) => ids.has(id))
        .map(([id, highlight]) => [id, highlight.id === event.id ? event : highlight]),
    ),
  }
}

/** Hide a newly muted contributor without reordering the remaining selection. */
export function muteFeedActor(current: TimelineFeed, actorId: string): TimelineFeed {
  const hidden = current.items.filter(
    (e) => e.actor.id === actorId || ('ranking' in current && current.highlights[e.id]?.actor.id === actorId),
  )
  const ids = new Set(hidden.map((e) => e.id))
  return {
    ...current,
    items: current.items.filter((e) => !ids.has(e.id)),
    ...('ranking' in current
      ? {
          explanations: Object.fromEntries(Object.entries(current.explanations).filter(([id]) => !ids.has(id))),
          highlights: Object.fromEntries(Object.entries(current.highlights).filter(([id]) => !ids.has(id))),
        }
      : {}),
  }
}
export function highlightPreview(event: TimelineEvent): { text: string; markdown: boolean } {
  const block = (event.readingEdition?.content ?? event.content).find((b) => b.type === 'text')
  if (block) return { text: block.text, markdown: block.format === 'markdown' }
  return {
    text:
      event.presentation?.summary ?? event.presentation?.title ?? 'A new attachment was added to this conversation.',
    markdown: false,
  }
}

/** Like X, a post you just published leads For you at once; the next refreshed selection keeps it there for an hour. */
export function prependOwnPost(current: TimelineFeed, event: TimelineEvent): TimelineFeed {
  const items = [event, ...current.items.filter((p) => p.id !== event.id)]
  if (!('ranking' in current)) return { ...current, items }
  return {
    ...current,
    items,
    explanations: {
      ...current.explanations,
      [event.id]: {
        conversationId: event.conversationId,
        rootId: event.id,
        reasons: [{ code: 'authored', eventId: event.id, sequence: event.sequence }],
      },
    },
  }
}
