'use client'
import type { AttentionAsk, AttentionItem, Signal } from '@opentimeline/events'
import { Check, ExternalLink } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { openFor } from '@/lib/date'
import { routes } from '@/lib/routes'
import { AskChoices } from './ask'
import { EventTime } from './event-time'
import { PersonAvatar } from './person-avatar'
import { Button } from './ui/button'

export const attentionChanged = 'timeline:attention-changed'
/**
 * Needs you: open conditions reported by systems you are responsible for (ADR 0031) and agents' Asks waiting on your
 * answer (ADR 0039). Hidden when nothing needs you.
 */
export function NeedsYou() {
  const [items, setItems] = useState<AttentionItem[] | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(''),
    [notice, setNotice] = useState('')
  const load = useCallback(async () => {
    try {
      setItems((await clientApi<{ items: AttentionItem[] }>('attention')).items)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load what needs you.')
    }
  }, [])
  useEffect(() => {
    void load()
    const timer = setInterval(() => void load(), 30000)
    return () => clearInterval(timer)
  }, [load])
  async function acknowledge(signal: Signal) {
    const key = `${signal.system.id}:${signal.kind}:${signal.subject}`
    setBusy(key)
    try {
      await clientApi('attention/ack', 'PUT', {
        systemId: signal.system.id,
        kind: signal.kind,
        subject: signal.subject,
        through: signal.sequence,
      })
      setItems((old) => old?.filter((item) => !('signal' in item) || item.signal.id !== signal.id) ?? null)
      setNotice(`Acknowledged: ${signal.summary}. It comes back if it needs you again.`)
      window.dispatchEvent(new Event(attentionChanged))
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not acknowledge. Retry safely.')
    } finally {
      setBusy('')
    }
  }
  function answered(ask: AttentionAsk, choice: string) {
    setItems((old) => old?.filter((item) => !('ask' in item) || item.ask.id !== ask.id) ?? null)
    setNotice(`Answered ${ask.requester.name}: ${choice}.`)
    window.dispatchEvent(new Event(attentionChanged))
  }
  // After the last answer the section stays long enough to confirm it.
  if (!items?.length && !error && !notice) return null
  return (
    <section className="needs-you" aria-labelledby="needs-you-title">
      <h2 id="needs-you-title">
        Needs you{items?.length ? <span className="needs-you-count">{items.length}</span> : null}
      </h2>
      <p className="inbox-notice" role="status">
        {notice}
      </p>
      {error && (
        <p role="alert" className="form-error">
          {error}
        </p>
      )}
      <ul className="inbox-list">
        {items?.map((item) => {
          if ('ask' in item) {
            const { ask } = item
            return (
              <li key={ask.id} data-attention="ask">
                <PersonAvatar person={ask.requester} />
                <div className="inbox-story">
                  <div className="inbox-story-meta">
                    <span>{ask.requester.name}</span>
                    <span className="inbox-state is-unread">Asks you</span>
                    <EventTime value={ask.createdAt} />
                  </div>
                  <p className="inbox-story-title">{ask.question}</p>
                  <p className="inbox-story-detail">
                    <span>Open for {openFor(ask.expiresAt)}</span>
                  </p>
                  {ask.options.length > 0 && (
                    <AskChoices askId={ask.id} options={ask.options} onAnswered={(choice) => answered(ask, choice)} />
                  )}
                  <div className="inbox-story-actions">
                    <a className="ui-button ui-button-ghost ui-button-sm" href={routes.event(ask.questionId)}>
                      <ExternalLink size={14} aria-hidden="true" />
                      {ask.options.length ? 'Reply in the conversation' : 'Answer in the conversation'}
                      <span className="visually-hidden">: {ask.question}</span>
                    </a>
                  </div>
                </div>
              </li>
            )
          }
          const { signal } = item
          const key = `${signal.system.id}:${signal.kind}:${signal.subject}`
          return (
            <li key={key} data-attention={signal.attention}>
              <PersonAvatar person={{ id: signal.system.id, name: signal.system.name, kind: 'agent' }} />
              <div className="inbox-story">
                <div className="inbox-story-meta">
                  <span>{signal.system.name}</span>
                  <span className={`inbox-state is-unread${signal.attention === 'urgent' ? ' is-urgent' : ''}`}>
                    {signal.attention === 'urgent' ? 'Urgent' : 'Needs you'}
                  </span>
                  <EventTime value={signal.occurredAt} />
                </div>
                <p className="inbox-story-title">{signal.summary}</p>
                <p className="inbox-story-detail">
                  <span>{signal.subject}</span>
                  {signal.state && <span>{signal.state}</span>}
                  {item.pending > 1 && <span>{item.pending} since you last looked</span>}
                </p>
                <div className="inbox-story-actions">
                  {signal.url && (
                    <a
                      className="ui-button ui-button-ghost ui-button-sm"
                      href={signal.url}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <ExternalLink size={14} aria-hidden="true" />
                      Open<span className="visually-hidden">: {signal.summary}</span>
                    </a>
                  )}
                  <Button variant="ghost" size="sm" loading={busy === key} onClick={() => void acknowledge(signal)}>
                    <Check size={14} aria-hidden="true" />
                    Acknowledge<span className="visually-hidden">: {signal.summary}</span>
                  </Button>
                </div>
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
