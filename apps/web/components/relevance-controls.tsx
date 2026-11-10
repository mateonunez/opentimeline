'use client'
import type { PersonalRelevance, RelevanceValue } from '@opentimeline/events'
import { ArrowDown, ArrowUp, RotateCcw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { clientApi } from '@/lib/client-api'
import { Button } from './ui/button'

export function RelevanceControls({ eventId }: { eventId: string }) {
  const [choice, setChoice] = useState<RelevanceValue>(null),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(true),
    [error, setError] = useState(''),
    [saved, setSaved] = useState(false),
    [retry, setRetry] = useState(0),
    [pending, setPending] = useState<{ value: RelevanceValue } | null>(null)
  const active = useRef(true)
  // biome-ignore lint/correctness/useExhaustiveDependencies: retry explicitly invalidates this manual read after a failure.
  useEffect(() => {
    active.current = true
    setBusy(true)
    setLoaded(false)
    setError('')
    void clientApi<PersonalRelevance>(`events/${eventId}/relevance`)
      .then((r) => {
        if (!active.current) return
        setChoice(r.value)
        setLoaded(true)
        setPending(null)
      })
      .catch((cause) => {
        if (active.current) setError(cause instanceof Error ? cause.message : 'Could not load your preference.')
      })
      .finally(() => {
        if (active.current) setBusy(false)
      })
    return () => {
      active.current = false
    }
  }, [eventId, retry])
  async function choose(value: RelevanceValue) {
    if (busy || !loaded) return
    setBusy(true)
    setError('')
    setSaved(false)
    setPending({ value })
    try {
      const r = await clientApi<PersonalRelevance>(`events/${eventId}/relevance`, 'PUT', { value })
      if (!active.current) return
      setChoice(r.value)
      setSaved(true)
      setPending(null)
    } catch (cause) {
      if (active.current) setError(cause instanceof Error ? cause.message : 'Could not confirm your preference.')
    } finally {
      if (active.current) setBusy(false)
    }
  }
  const unavailable = busy || !loaded || Boolean(pending && error)
  return (
    <fieldset className="relevance-controls" aria-busy={busy}>
      <legend>Relevance for you</legend>
      <p>
        Only this conversation, only your For you. Questions, answers and updates in conversations you follow keep
        priority.
      </p>
      <div className="relevance-choices">
        <Button
          variant="outline"
          size="sm"
          aria-pressed={choice === 'more'}
          aria-disabled={unavailable}
          onClick={() => {
            if (!unavailable) void choose('more')
          }}
        >
          <ArrowUp size={14} aria-hidden="true" /> More relevant
        </Button>
        <Button
          variant="outline"
          size="sm"
          aria-pressed={choice === 'less'}
          aria-disabled={unavailable}
          onClick={() => {
            if (!unavailable) void choose('less')
          }}
        >
          <ArrowDown size={14} aria-hidden="true" /> Less relevant
        </Button>
        <Button
          variant="ghost"
          size="sm"
          aria-disabled={unavailable || choice === null}
          onClick={() => {
            if (!unavailable && choice !== null) void choose(null)
          }}
        >
          <RotateCcw size={14} aria-hidden="true" /> Reset preference
        </Button>
      </div>
      <p role="status">
        {busy
          ? 'Checking your preference…'
          : saved
            ? 'Saved. Refresh For you to apply.'
            : loaded
              ? 'Changes apply on your next refresh.'
              : ''}
      </p>
      {error && (
        <div role="alert" className="form-error">
          <p>{error} The last choice is not confirmed.</p>
          {pending && (
            <Button size="sm" onClick={() => void choose(pending.value)} aria-disabled={busy}>
              Retry same choice
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (!busy) setRetry((v) => v + 1)
            }}
            aria-disabled={busy}
          >
            Reload preference
          </Button>
        </div>
      )}
    </fieldset>
  )
}
