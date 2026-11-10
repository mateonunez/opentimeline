'use client'
import type { AnswerContext, TimelineEvent } from '@opentimeline/events'
import { FileCheck2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { timelineDate } from '@/lib/date'
import { highlightPreview } from '@/lib/feed-state'
import { routes } from '@/lib/routes'
import { EventTime } from './event-time'
import { MarkdownText } from './markdown'
import { PersonAvatar } from './person-avatar'
import { Button } from './ui/button'
import { Dialog } from './ui/dialog'
import { Textarea } from './ui/input'

export function hasAnswerContext(event: TimelineEvent) {
  return !event.deleted && Boolean(event.answerContextId || event.ask?.state === 'answered')
}

export function AnswerContextButton({ event }: { event: TimelineEvent }) {
  const [open, setOpen] = useState(false)
  if (!hasAnswerContext(event)) return null
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="answer-context-trigger"
        onClick={(e) => {
          e.currentTarget.focus({ preventScroll: true })
          setOpen(true)
        }}
      >
        <FileCheck2 size={16} aria-hidden="true" /> Answer context
      </Button>
      {open && <AnswerContextDialog event={event} onClose={() => setOpen(false)} />}
    </>
  )
}

export function AnswerContextDialog({ event, onClose }: { event: TimelineEvent; onClose: () => void }) {
  const [receipt, setReceipt] = useState<AnswerContext | null>(null),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [copied, setCopied] = useState(false),
    [manual, setManual] = useState(false),
    [sources, setSources] = useState<TimelineEvent[]>([])
  const manualInput = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    if (manual) {
      manualInput.current?.focus()
      manualInput.current?.select()
    }
  }, [manual])
  const load = useCallback(async () => {
    setBusy(true)
    setError('')
    setReceipt(null)
    setSources([])
    setCopied(false)
    setManual(false)
    try {
      const result = await clientApi<{ receipt: AnswerContext | null; items: TimelineEvent[] }>(
        `events/${event.id}/answer-context`,
      )
      setReceipt(result.receipt)
      setSources(result.items)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not load the context receipt.')
    } finally {
      setBusy(false)
    }
  }, [event.id])
  useEffect(() => {
    void load()
  }, [load])
  return (
    <Dialog open onClose={onClose} title="Context provided to the responder" className="answer-context-dialog">
      <p className="field-help">
        A dated capture of the conversation and any contributions explicitly selected for this answer.
      </p>
      {busy && <p role="status">Loading the context receipt…</p>}
      {error && (
        <div role="alert">
          <p>{error}</p>
          <Button variant="outline" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      )}
      {!busy && !error && !receipt && <p>No Timeline export receipt was attached to this answer.</p>}
      {receipt && (
        <>
          <dl className="context-facts">
            <div>
              <dt>Captured</dt>
              <dd>{timelineDate(receipt.capturedAt, 'full')}</dd>
            </div>
            <div>
              <dt>Window</dt>
              <dd>Published up to the question</dd>
            </div>
            <div>
              <dt>Contributions</dt>
              <dd>
                {receipt.eventIds.length} · <a href={routes.event(receipt.questionId)}>Open question</a>
              </dd>
            </div>
          </dl>
          {Boolean(receipt.selectedEventIds?.length) && (
            <p className="field-help">
              {receipt.selectedEventIds!.length} additional contributions were explicitly selected by the requester.
              Their full story histories were not included.
            </p>
          )}
          {receipt.redacted ? (
            <p role="status">
              A contribution in this capture was deleted. The captured text has been removed; its receipt remains.
            </p>
          ) : (
            receipt.markdown && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(receipt.markdown!)
                      setCopied(true)
                    } catch {
                      setManual(true)
                    }
                  }}
                >
                  {copied ? 'Copied' : 'Copy context as Markdown'}
                </Button>
                {manual && (
                  <div className="context-manual-copy">
                    <p role="status">Clipboard access is unavailable. Copy the selected Markdown below.</p>
                    <label>
                      Context as Markdown
                      <Textarea
                        ref={manualInput}
                        readOnly
                        value={receipt.markdown}
                        rows={8}
                        onFocus={(e) => e.currentTarget.select()}
                      />
                    </label>
                  </div>
                )}
                <ol className="context-source-list" aria-label="Contributions provided to the responder">
                  {sources.map((source) => {
                    const preview = highlightPreview(source)
                    return (
                      <li key={source.id}>
                        {receipt.selectedEventIds?.includes(source.id) && (
                          <span className="context-selected-label">Selected by requester</span>
                        )}
                        <div className="context-source-author">
                          <PersonAvatar person={source.actor} />
                          <span>
                            <strong>{source.actor.name}</strong>
                            <EventTime value={source.time} />
                          </span>
                        </div>
                        {source.presentation?.title && (
                          <h3>
                            <a href={routes.event(source.id)}>{source.presentation.title}</a>
                          </h3>
                        )}
                        <div className="context-source-excerpt">
                          {preview.markdown ? <MarkdownText text={preview.text} /> : <p>{preview.text}</p>}
                        </div>
                        <a href={routes.event(source.id)}>
                          Open {source.id === receipt.questionId ? 'original question' : 'contribution'}
                        </a>
                      </li>
                    )
                  })}
                </ol>
                <details className="context-raw">
                  <summary>Exact export supplied</summary>
                  <div className="context-export">
                    <MarkdownText text={receipt.markdown} />
                  </div>
                </details>
              </>
            )
          )}
          <details className="context-contributions">
            <summary>Included contributions · {receipt.eventIds.length}</summary>
            <ol>
              {receipt.eventIds.map((id, index) => (
                <li key={id}>
                  <a href={routes.event(id)}>
                    Contribution {index + 1}
                    {id === receipt.questionId ? ' · Original question' : ''}
                  </a>
                </li>
              ))}
            </ol>
          </details>
          <details className="context-digest">
            <summary>Receipt details</summary>
            <dl>
              <dt>Publication cutoff</dt>
              <dd>{receipt.cutoff}</dd>
              <dt>Receipt ID</dt>
              <dd>{receipt.id}</dd>
              <dt>SHA-256 of the supplied Markdown</dt>
              <dd>{receipt.sha256}</dd>
            </dl>
          </details>
          <p className="field-help">
            This receipt records context provided by Timeline; it does not verify the answer.
          </p>
          <span className="sr-only" role="status">
            {copied ? 'Context copied as Markdown.' : ''}
          </span>
        </>
      )}
    </Dialog>
  )
}
