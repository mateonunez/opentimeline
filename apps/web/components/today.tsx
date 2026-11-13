'use client'
import type { Today, TodayStory } from '@opentimeline/events'
import { CalendarCheck, RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { recordPreviewUse } from '@/lib/preview-usage'
import { routes } from '@/lib/routes'
import { EventTime } from './event-time'
import { NeedsYou } from './needs-you'
import { PersonAvatar } from './person-avatar'
import { Button } from './ui/button'
import { Page, PageToolbar } from './ui/page'
import { EmptyState } from './ui/panel'

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const needs = { mention: 'Mentions you', question: 'Asks a question', blocker: 'Blocked' } as const

function Story({ story }: { story: TodayStory }) {
  const [latest] = story.changes
  return (
    <li data-unread="true" data-needs={story.needsYou}>
      <PersonAvatar person={latest.author} />
      <div className="inbox-story">
        <div className="inbox-story-meta">
          <span className="inbox-state is-unread">
            {story.opened ? `${story.updates} new since you read` : 'New story'}
          </span>
          {story.needsYou && <span className="today-flag">{needs[story.needsYou]}</span>}
          <span>{story.minutes} min</span>
          {story.visual && <span>Has something to look at</span>}
          <EventTime value={story.latestAt} />
        </div>
        <Link className="inbox-story-title" href={routes.event(story.conversationId)}>
          {story.title}
        </Link>
        <ul className="today-changes">
          {story.changes.map((change) => (
            <li key={change.eventId}>
              {change.milestone && <span className={`today-milestone is-${change.milestone}`}>{change.milestone}</span>}
              <Link href={routes.event(change.eventId)}>{change.summary}</Link>
              <span>
                {change.author.name} · <EventTime value={change.at} />
              </span>
            </li>
          ))}
          {story.updates > story.changes.length && (
            <li className="today-more">and {count(story.updates - story.changes.length, 'earlier update')}</li>
          )}
        </ul>
      </div>
    </li>
  )
}

/**
 * Today (the `today` preview, ADR 0082): the stories that changed since the reader last read them, grouped by
 * project or space, each new contribution in its author's own one line. Reading it marks nothing as read.
 */
export function TodayView() {
  const [today, setToday] = useState<Today | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const load = useCallback(async () => {
    setBusy(true)
    try {
      setToday(await clientApi<Today>('today'))
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load what changed.')
    } finally {
      setBusy(false)
    }
  }, [])
  useEffect(() => {
    recordPreviewUse('today')
    void load()
  }, [load])
  const waiting = today?.groups.flatMap((group) => group.stories.filter((story) => story.needsYou)) ?? []
  const nav = today?.groups.length
    ? [
        {
          label: 'Today',
          items: [
            ...(waiting.length ? [{ href: '#today-waiting', label: `Waiting on you · ${waiting.length}` }] : []),
            ...today.groups.map((group) => ({
              href: `#today-${group.key}`,
              label: `${group.name} · ${group.stories.length}`,
            })),
          ],
        },
      ]
    : undefined
  return (
    <Page nav={nav} navLabel="Today's groups">
      <section className="today-page" aria-label="Today" aria-busy={busy}>
        <NeedsYou />
        <PageToolbar
          actions={
            <Button variant="ghost" size="sm" loading={busy} onClick={() => void load()}>
              <RefreshCw size={16} aria-hidden="true" />
              Refresh
            </Button>
          }
        >
          <p className="result-count">
            {today
              ? today.stories
                ? `${count(today.stories, 'story', 'stories')} changed since you read them · ${count(today.updates, 'contribution')} · about ${today.minutes} min`
                : 'You are up to date'
              : 'Loading what changed…'}
          </p>
        </PageToolbar>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {today && !today.stories && (
          <EmptyState
            icon={<CalendarCheck size={24} aria-hidden="true" />}
            title="Nothing changed since you last read."
          >
            Stories other people and agents add to in the last {today.days} days appear here, grouped by project.
          </EmptyState>
        )}
        {waiting.length > 0 && (
          <section className="today-group is-waiting" id="today-waiting" aria-labelledby="today-waiting-title">
            <h2 id="today-waiting-title">
              Waiting on you <span>a mention, a question or a blocker</span>
            </h2>
            <ul className="inbox-list">
              {waiting.map((story) => (
                <Story key={story.conversationId} story={story} />
              ))}
            </ul>
          </section>
        )}
        {today?.groups.map((group) => (
          <section
            className="today-group"
            key={group.key}
            id={`today-${group.key}`}
            aria-labelledby={`today-${group.key}-title`}
          >
            <h2 id={`today-${group.key}-title`}>
              {group.name}{' '}
              <span>
                {count(group.stories.length, 'story', 'stories')} · {count(group.updates, 'contribution')} ·{' '}
                {group.minutes} min
              </span>
            </h2>
            <ul className="inbox-list">
              {group.stories.map((story) => (
                <Story key={story.conversationId} story={story} />
              ))}
            </ul>
          </section>
        ))}
      </section>
    </Page>
  )
}
