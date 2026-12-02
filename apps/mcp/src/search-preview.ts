import { type SearchFeed, type TimelineEvent, textTitle } from '@opentimeline/events'

const bounded = (value: string | undefined, length: number) =>
  value
    ? Array.from(value)
        .slice(0, length)
        .join('')
        .replace(/[\uD800-\uDFFF]/gu, '\uFFFD')
    : undefined

export function compactSearch(page: SearchFeed) {
  const { search } = page
  const preview = (event: TimelineEvent) => ({
    id: event.id,
    conversationId: event.conversationId,
    parentId: event.parentId,
    rootId: event.parentId ? search.conversation?.rootId : event.id,
    eventPath: `/events/${event.id}`,
    kind: event.kind,
    time: event.time,
    author: bounded(event.actor.name, 100),
    title: bounded(event.presentation?.title ?? textTitle(event.content), 160),
    storyTitle: bounded(page.stories?.[event.conversationId], 160),
    excerpt: bounded(
      search.excerpts?.[event.id] || event.presentation?.summary || event.content.find((b) => b.type === 'text')?.text,
      320,
    ),
    evidenceTypes: [...new Set(event.content.map((block) => block.type).filter((type) => type !== 'text'))],
  })
  return {
    detail: 'compact',
    items: page.items.map((event) => ({
      ...preview(event),
      storyMatchCount: search.storyMatches?.[event.id],
      alsoMatches: search.storyReplies?.[event.id]?.map(preview),
    })),
    nextCursor: page.nextCursor,
    search: {
      order: search.order,
      mode: search.mode,
      conversation: search.conversation && {
        ...search.conversation,
        title: bounded(search.conversation.title, 160),
      },
      relatedTo: search.relatedTo && {
        ...search.relatedTo,
        title: bounded(search.relatedTo.title, 160),
      },
    },
  }
}
