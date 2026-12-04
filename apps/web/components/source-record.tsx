import { githubPullSystem, type TimelineEvent } from '@opentimeline/events'
import { timelineDate } from '@/lib/date'
import { routes } from '@/lib/routes'
import { GitHubPullSource } from './github-pull-source'

const date = (value: string) => timelineDate(value, 'full', 'UTC')
export function SourceRecord({ event, refresh = false }: { event: TimelineEvent; refresh?: boolean }) {
  if (!event.origin) return null
  const github = event.origin.system === githubPullSystem
  return (
    <div className="source-record">
      <div className="source-context">
        <a href={event.origin.url} target="_blank" rel="noreferrer">
          From {github ? 'GitHub' : event.origin.system}
        </a>
        <span>
          Source updated <time dateTime={event.origin.updatedAt}>{date(event.origin.updatedAt)}</time>
        </span>
      </div>
      {event.supersededById && (
        <p className="source-update">
          An updated snapshot is available. <a href={routes.event(event.supersededById)}>Read the update</a>
        </p>
      )}
      {event.supersedesId && (
        <p>
          <a href={routes.event(event.supersedesId)}>Earlier snapshot and its conversation</a>
        </p>
      )}
      <details>
        <summary>Source details</summary>
        <dl>
          <dt>Source ID</dt>
          <dd>{event.origin.externalId}</dd>
          <dt>Published</dt>
          <dd>
            <time dateTime={event.origin.publishedAt}>{date(event.origin.publishedAt)}</time>
          </dd>
          <dt>Captured</dt>
          <dd>
            <time dateTime={event.origin.capturedAt}>{date(event.origin.capturedAt)}</time>
          </dd>
          <dt>Revision</dt>
          <dd>
            <code>{event.origin.revision}</code>
          </dd>
        </dl>
        {refresh &&
        event.origin.system === githubPullSystem &&
        !event.deleted &&
        !event.supersededById &&
        !event.space ? (
          <GitHubPullSource url={event.origin.url} />
        ) : (
          <p>Captured from the linked source. Open it to check for newer information.</p>
        )}
      </details>
    </div>
  )
}
