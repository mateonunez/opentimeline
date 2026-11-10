import type { TimelineEvent } from '@opentimeline/events'
import { routes } from '@/lib/routes'
import { balancedExcerpt, searchExcerptParts } from '@/lib/search-excerpt'
import { ContributorName } from './attribution'
import { EventTime } from './event-time'

/** The first words of a reply's text, without Markdown marks, for a one-line preview. */
export function replySnippet(event: TimelineEvent, length = 160) {
  const text = event.content.find((b) => b.type === 'text')?.text ?? ''
  const plain = balancedExcerpt(text.replace(/\s+/g, ' ').replace(/\*\*|__|`/g, '')).trim()
  return plain.length > length ? `${plain.slice(0, length - 1).trimEnd()}…` : plain
}

/** The first picture a reply carries: an image, or a video's poster or first frame. */
function Thumbnail({ event }: { event: TimelineEvent }) {
  for (const block of event.content) {
    if (block.type === 'image')
      // biome-ignore lint/performance/noImgElement: authenticated asset bytes go through the Timeline proxy, not next/image
      return <img src={`/api/timeline/assets/${block.assetId}`} alt="" loading="lazy" className="search-reply-thumb" />
    if (block.type === 'video')
      return block.posterAssetId ? (
        // biome-ignore lint/performance/noImgElement: authenticated asset bytes go through the Timeline proxy, not next/image
        <img src={`/api/timeline/assets/${block.posterAssetId}`} alt="" loading="lazy" className="search-reply-thumb" />
      ) : (
        <span aria-hidden="true" className="search-reply-thumb">
          <video
            src={`/api/timeline/assets/${block.assetId}#t=0.1`}
            muted
            playsInline
            preload="metadata"
            tabIndex={-1}
          />
        </span>
      )
  }
  return null
}

/**
 * Matching replies a collapsed search result would otherwise hide (search.storyReplies): a video or image first, so a
 * story's outcome is one click away from its card.
 */
export function SearchStoryReplies({ replies, query }: { replies: TimelineEvent[]; query: string }) {
  if (!replies.length) return null
  return (
    <ul className="search-story-replies" aria-label="Matching replies in this story">
      {replies.map((reply) => {
        const video = reply.content.some((b) => b.type === 'video')
        return (
          <li key={reply.id}>
            <a href={routes.event(reply.id)}>
              <Thumbnail event={reply} />
              <span className="search-reply-text">
                <span className="search-reply-meta">
                  <ContributorName person={reply.actor} />
                  {video && <span className="search-reply-kind">Video</span>}
                  <EventTime value={reply.time} />
                </span>
                <span className="search-reply-snippet search-excerpt">
                  {searchExcerptParts(replySnippet(reply), query).map((part, i) =>
                    part.match ? (
                      // biome-ignore lint/suspicious/noArrayIndexKey: parts are a stable split of one string
                      <mark key={i}>{part.text}</mark>
                    ) : (
                      part.text
                    ),
                  )}
                </span>
              </span>
            </a>
          </li>
        )
      })}
    </ul>
  )
}
