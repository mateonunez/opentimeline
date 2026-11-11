'use client'
import type { AttentionItem, Following, FollowingItem, Inbox, InboxStatus } from '@opentimeline/events'
import { Bell, Check, RefreshCw } from 'lucide-react'
import Link from 'next/link'
import { useCallback, useEffect, useRef, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { routes } from '@/lib/routes'
import { AutoLoadButton } from './auto-load'
import { EventTime } from './event-time'
import { attentionChanged, NeedsYou } from './needs-you'
import { PersonAvatar } from './person-avatar'
import { Button, ButtonGroup } from './ui/button'
import { Page, PageToolbar } from './ui/page'
import { EmptyState } from './ui/panel'

export const inboxChanged = 'timeline:inbox-changed'
export function InboxIndicator({ href }: { href: string }) {
  const [status, setStatus] = useState<InboxStatus | null>(null),
    [attention, setAttention] = useState(0),
    [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    let disposed = false,
      pending = false
    async function refresh() {
      if (disposed || pending || document.visibilityState !== 'visible') return
      pending = true
      try {
        const [result, needs] = await Promise.all([
          clientApi<InboxStatus>('inbox/status'),
          clientApi<{ items: AttentionItem[] }>('attention'),
        ])
        if (!disposed) {
          setStatus(result)
          setAttention(needs.items.length)
          setUnavailable(false)
        }
      } catch {
        if (!disposed) setUnavailable(true)
      } finally {
        pending = false
      }
    }
    void refresh()
    const timer = setInterval(() => void refresh(), 60000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('focus', refresh)
    window.addEventListener(inboxChanged, refresh)
    window.addEventListener(attentionChanged, refresh)
    return () => {
      disposed = true
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('focus', refresh)
      window.removeEventListener(inboxChanged, refresh)
      window.removeEventListener(attentionChanged, refresh)
    }
  }, [])
  const label = unavailable
    ? 'Following · could not refresh'
    : [
        'Following',
        attention ? `${attention} need${attention === 1 ? 's' : ''} you` : '',
        status?.unread ? `${status.capped ? '100 or more' : status.unread} new` : '',
      ]
        .filter(Boolean)
        .join(' · ')
  return (
    <a
      className="ui-button ui-button-ghost ui-button-icon inbox-indicator"
      href={href}
      aria-label={label}
      title={label}
    >
      <Bell size={18} aria-hidden="true" />
      {attention > 0 ? (
        <span className="inbox-count is-attention" aria-hidden="true">
          {attention > 9 ? '9+' : attention}
        </span>
      ) : (
        !!status?.unread && (
          <span className="inbox-count" aria-hidden="true">
            {status.capped || status.unread > 9 ? '9+' : status.unread}
          </span>
        )
      )}
      {unavailable && (
        <span className="inbox-offline" aria-hidden="true">
          !
        </span>
      )}
    </a>
  )
}

const why = { mention: 'Mentioned you', reply: 'Replied to you', following: 'In a story you follow' } as const
/** Why a row is here; a new story in a followed space (ADR 0075) names the space. */
const whyOf = (item: FollowingItem) =>
  item.why === 'space' ? `New in ${item.space?.name ?? 'a space you follow'}` : why[item.why]

/** The bell's page: one row per story that moved, from what you follow and what is addressed to you. */
export function InboxView() {
  const [list, setList] = useState<Following | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState('')
  const pending = useRef(false)
  const load = useCallback(async (cursor?: string) => {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const result = await clientApi<Following>(`following${cursor ? `?cursor=${cursor}` : ''}`)
      setList((old) =>
        cursor && old
          ? {
              ...result,
              items: [
                ...old.items,
                ...result.items.filter(
                  (item) => !old.items.some((known) => known.conversationId === item.conversationId),
                ),
              ],
            }
          : result,
      )
      setNotice(cursor ? `${result.items.length} older stories loaded.` : '')
      window.dispatchEvent(new Event(inboxChanged))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load what you follow.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  async function change(
    action: () => Promise<unknown>,
    update: (item: FollowingItem) => FollowingItem,
    id: string,
    done: string,
  ) {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await action()
      setList((old) => {
        const row = old?.items.find((item) => item.conversationId === id)
        if (!old || !row) return old
        const next = update(row)
        return {
          ...old,
          unread: old.unread - row.unread + next.unread,
          items: old.items.map((item) => (item.conversationId === id ? next : item)),
        }
      })
      setNotice(done)
      window.dispatchEvent(new Event(inboxChanged))
      requestAnimationFrame(() =>
        document.getElementById(`following-${id}`)?.querySelector<HTMLAnchorElement>('.inbox-story-title')?.focus(),
      )
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not update this story. Retry safely.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  async function markAllRead() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      const newest = (await clientApi<Inbox>('inbox')).items[0]
      if (newest) await clientApi('inbox/read', 'PUT', { through: newest.sequence })
      pending.current = false
      await load()
      setNotice('Everything marked read. Stories return here when something new arrives.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not mark everything read. Retry safely.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }
  return (
    <Page>
      <section className="inbox-page" aria-label="Following" aria-busy={busy}>
        <NeedsYou />
        <PageToolbar
          actions={
            <>
              <Button variant="ghost" size="sm" loading={busy} onClick={() => void load()}>
                <RefreshCw size={16} aria-hidden="true" />
                Refresh
              </Button>
              {!!list?.unread && (
                <Button variant="ghost" size="sm" disabled={busy} onClick={() => void markAllRead()}>
                  Mark all read
                </Button>
              )}
            </>
          }
        >
          <p className="result-count">
            {list
              ? list.unread
                ? `${list.unread >= 100 ? '100+' : list.unread} new across ${list.items.filter((item) => item.unread).length}${list.nextCursor ? '+' : ''} stories`
                : 'You are up to date'
              : 'Loading what moved…'}
          </p>
        </PageToolbar>
        <p className="inbox-notice" role="status">
          {notice}
        </p>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {list && !list.items.length && (
          <EmptyState
            icon={<Bell size={24} aria-hidden="true" />}
            title="Nothing has moved yet."
            action={<Link href={routes.settings('notifications')}>Notification preferences</Link>}
          >
            Stories you follow, mentions and replies to you appear here, one row per story.
          </EmptyState>
        )}
        <ul className="inbox-list">
          {list?.items.map((item) => (
            <li key={item.conversationId} id={`following-${item.conversationId}`} data-unread={item.unread > 0}>
              <PersonAvatar
                person={{ id: item.latest.actorId, name: item.latest.author, kind: item.latest.authorKind }}
              />
              <div className="inbox-story">
                <div className="inbox-story-meta">
                  <span>{whyOf(item)}</span>
                  <span className={`inbox-state${item.unread ? ' is-unread' : ''}`}>
                    {item.unread ? `${item.unread} new` : 'Read'}
                  </span>
                  <EventTime value={item.latest.at} />
                </div>
                <Link
                  className="inbox-story-title"
                  href={routes.event(item.latest.eventId)}
                  onClick={() => {
                    if (!item.unread) return
                    // Opening a story reads its notifications; its reading place stays where the reader left it.
                    setList(
                      (old) =>
                        old && {
                          ...old,
                          unread: old.unread - item.unread,
                          items: old.items.map((row) =>
                            row.conversationId === item.conversationId ? { ...row, unread: 0 } : row,
                          ),
                        },
                    )
                    void clientApi('inbox/read', 'PUT', { through: item.position, conversationId: item.conversationId })
                      .then(() => window.dispatchEvent(new Event(inboxChanged)))
                      .catch(() => {})
                  }}
                >
                  {item.title}
                </Link>
                <p className="inbox-story-detail">
                  <span>{(item.contributors.length ? item.contributors : [item.latest.author]).join(', ')}</span>
                </p>
                <ButtonGroup className="inbox-story-actions" aria-label={`Actions for ${item.title}`}>
                  {item.unread > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={busy}
                      onClick={() =>
                        void change(
                          () =>
                            clientApi(`events/${item.conversationId}/conversation`, 'PUT', {
                              readSequence: item.latest.sequence,
                            }),
                          (row) => ({ ...row, unread: 0 }),
                          item.conversationId,
                          'Marked read. This story comes back when something new arrives.',
                        )
                      }
                    >
                      <Check size={14} aria-hidden="true" />
                      Mark read<span className="visually-hidden">: {item.title}</span>
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    aria-pressed={item.subscribed}
                    onClick={() =>
                      void change(
                        () =>
                          clientApi(`events/${item.conversationId}/conversation`, 'PUT', {
                            subscribed: !item.subscribed,
                          }),
                        (row) => ({ ...row, subscribed: !row.subscribed }),
                        item.conversationId,
                        item.subscribed
                          ? 'Unfollowed. Mentions and replies to you still arrive.'
                          : 'Following again. New contributions will appear here.',
                      )
                    }
                  >
                    {item.subscribed ? 'Unfollow' : 'Follow'}
                    <span className="visually-hidden">: {item.title}</span>
                  </Button>
                </ButtonGroup>
              </div>
            </li>
          ))}
        </ul>
        {list?.nextCursor && (
          <AutoLoadButton
            page={list.nextCursor}
            paused={Boolean(error)}
            loading={busy}
            onLoad={() => void load(list.nextCursor ?? undefined)}
          >
            Older stories
          </AutoLoadButton>
        )}
        <p className="field-help">
          Only in Timeline. Marking read does not acknowledge work or invoke an agent.{' '}
          <Link href={routes.settings('notifications')}>Preferences</Link>
        </p>
      </section>
    </Page>
  )
}
