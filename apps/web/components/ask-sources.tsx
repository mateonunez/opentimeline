'use client'
import type { Feed, TimelineEvent } from '@opentimeline/events'
import { Search, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { basketLimit } from '@/lib/ask-basket'
import { clientApi } from '@/lib/client-api'
import { highlightPreview } from '@/lib/feed-state'
import { routes } from '@/lib/routes'
import { EventTime } from './event-time'
import { PersonAvatar } from './person-avatar'
import { Button } from './ui/button'
import { Input } from './ui/input'

export function AskSources({
  value,
  onChange,
  disabled = false,
}: {
  value: string[]
  onChange: (ids: string[]) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <details className="ask-sources" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        Additional sources{value.length ? ` · ${value.length}/${basketLimit} selected` : ' from other stories'}
      </summary>
      {open && <SourceChoices value={value} onChange={onChange} disabled={disabled} />}
    </details>
  )
}
function SourceChoices({
  value,
  onChange,
  disabled,
}: {
  value: string[]
  onChange: (ids: string[]) => void
  disabled: boolean
}) {
  const inputId = useId()
  const [query, setQuery] = useState(''),
    [page, setPage] = useState<Feed | null>(null),
    [searched, setSearched] = useState(''),
    [selected, setSelected] = useState<TimelineEvent[]>([]),
    [loading, setLoading] = useState(false),
    [error, setError] = useState(''),
    [retry, setRetry] = useState(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry explicitly repeats the current selection read
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    if (!value.length) {
      setSelected([])
      return
    }
    void clientApi<Feed>('events/read', 'POST', { ids: value }, controller.signal)
      .then((result) => {
        setSelected(result.items)
        if (result.items.length !== value.length || result.items.some((item) => item.deleted))
          setError('A selected source is unavailable. Remove it or review its original contribution before sending.')
      })
      .catch((cause) => {
        if (!controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : 'Could not read selected sources.')
      })
    return () => controller.abort()
  }, [value, retry])
  async function search(more = false) {
    if (loading) return
    setLoading(true)
    setError('')
    const q = more ? searched : query.trim()
    try {
      const next = await clientApi<Feed>(
        `search?${new URLSearchParams({ q, order: 'relevance', limit: '5', ...(more && page?.nextCursor ? { cursor: page.nextCursor } : {}) })}`,
      )
      setSearched(q)
      setPage(
        more && page
          ? {
              ...next,
              items: [
                ...page.items,
                ...next.items.filter((item) => !page.items.some((existing) => existing.id === item.id)),
              ],
            }
          : next,
      )
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not search for sources.')
    } finally {
      setLoading(false)
    }
  }
  function title(event: TimelineEvent) {
    return event.deleted
      ? 'Deleted contribution'
      : (event.presentation?.title ?? (highlightPreview(event).text.slice(0, 180) || 'Contribution'))
  }
  return (
    <div className="ask-source-picker">
      <p className="field-help">
        The conversation up to your question is already included. Add up to fifteen exact contributions; their complete
        histories and any later updates stay outside the capture. Total context remains limited to 50 contributions / 64
        KB.
      </p>
      {value.length > 0 && (
        <ul className="ask-selected-list" aria-label="Selected additional sources">
          {value.map((id) => {
            const event = selected.find((item) => item.id === id)
            return (
              <li key={id}>
                <a href={routes.event(id)} target="_blank" rel="noreferrer">
                  {event ? title(event) : `Source ${id.slice(0, 8)}…`}
                </a>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={disabled}
                  aria-label={`Remove source ${event ? title(event) : id}`}
                  onClick={() => onChange(value.filter((source) => source !== id))}
                >
                  <X size={14} aria-hidden="true" />
                </Button>
              </li>
            )
          })}
        </ul>
      )}
      <fieldset disabled={disabled} className="ask-source-search">
        <legend className="sr-only">Search additional evidence</legend>
        <label htmlFor={inputId}>Search contributions in this workspace</label>
        <div>
          <Input
            id={inputId}
            maxLength={120}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && query.trim()) {
                event.preventDefault()
                void search()
              }
            }}
            placeholder="A project, finding or question…"
          />
          <Button
            size="icon"
            variant="outline"
            disabled={!query.trim()}
            loading={loading}
            aria-label="Search additional sources"
            onClick={() => void search()}
          >
            <Search size={16} aria-hidden="true" />
          </Button>
        </div>
        {page && (
          <>
            <p className="field-help" role="status">
              {page.items.length} results for “{searched}”{page.nextCursor ? ' · more available' : ''}. Choose original
              contributions.
            </p>
            <ul className="ask-source-results" aria-label="Source search results">
              {page.items.map((event) => (
                <li key={event.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={value.includes(event.id)}
                      disabled={!value.includes(event.id) && value.length >= basketLimit}
                      onChange={(change) =>
                        onChange(change.target.checked ? [...value, event.id] : value.filter((id) => id !== event.id))
                      }
                    />
                    <span>
                      <span className="ask-source-author">
                        <PersonAvatar person={event.actor} />
                        <strong>{event.actor.name}</strong>
                        <EventTime value={event.time} />
                      </span>
                      <span>{title(event)}</span>
                    </span>
                  </label>
                  <a href={routes.event(event.id)} target="_blank" rel="noreferrer">
                    Open source
                  </a>
                </li>
              ))}
            </ul>
            {page.nextCursor && page.items.length < 30 && (
              <Button size="sm" variant="ghost" loading={loading} onClick={() => void search(true)}>
                More results
              </Button>
            )}
            {page.nextCursor && page.items.length >= 30 && (
              <p className="field-help">Refine your search to find another contribution.</p>
            )}
          </>
        )}
      </fieldset>
      {error && (
        <div role="alert" className="form-error">
          {error}{' '}
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              setError('')
              setRetry((n) => n + 1)
            }}
          >
            Reload selections
          </Button>
        </div>
      )}
    </div>
  )
}
